package com.techpoint.opentv.core.data

import com.techpoint.opentv.core.addons.TmdbDetail
import com.techpoint.opentv.core.model.Episode
import com.techpoint.opentv.core.model.MediaItem
import com.techpoint.opentv.core.model.WatchProgress
import com.techpoint.opentv.service.RustServiceBridge
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.util.Calendar
import java.util.TimeZone

/** One recently aired, unseen episode from a followed series or anime. */
data class NewEpisodeAlert(
    val item: MediaItem,
    val season: Int,
    val episode: Int,
    val episodeTitle: String,
    val still: String,
    val airDate: String,
)

/**
 * Checks followed series & anime (from Continue Watching and My List) against TMDB air dates
 * via the local Rust core and returns recently aired unseen episodes.
 */
object NewEpisodes {
    private const val RECENT_DAYS = 21
    private const val MAX_TRACKED_SHOWS = 10
    private const val CACHE_TTL_MS = 30 * 60_000L

    @Volatile private var cachedKey: String = ""
    @Volatile private var cachedAt: Long = 0L
    @Volatile private var cachedAlerts: List<NewEpisodeAlert> = emptyList()

    fun localIsoDate(nowMs: Long = System.currentTimeMillis()): String {
        val cal = Calendar.getInstance()
        cal.timeInMillis = nowMs
        return "%04d-%02d-%02d".format(
            java.util.Locale.US,
            cal.get(Calendar.YEAR),
            cal.get(Calendar.MONTH) + 1,
            cal.get(Calendar.DAY_OF_MONTH),
        )
    }

    private fun parseIsoDayMs(iso: String): Long? {
        val parts = iso.trim().split('-')
        if (parts.size != 3) return null
        val y = parts[0].toIntOrNull() ?: return null
        val m = parts[1].toIntOrNull() ?: return null
        val d = parts[2].toIntOrNull() ?: return null
        val cal = Calendar.getInstance(TimeZone.getTimeZone("UTC"))
        cal.clear()
        cal.set(y, m - 1, d, 0, 0, 0)
        return cal.timeInMillis
    }

    /**
     * Pure check: newest episode aired in the last [recentDays] days strictly after the viewer's
     * furthest started/watched episode for this show (or unseen if only in My List).
     */
    fun pickNewEpisode(
        item: MediaItem,
        episodes: List<Episode>,
        watchProgress: List<WatchProgress>,
        todayIso: String,
        recentDays: Int = RECENT_DAYS,
    ): NewEpisodeAlert? {
        val todayMs = parseIsoDayMs(todayIso) ?: return null
        if (episodes.isEmpty()) return null
        val minMs = todayMs - recentDays * 86_400_000L

        val progressForShow = watchProgress.filter { it.itemId == item.id && it.season > 0 && it.episode > 0 }
        val startedKeys = progressForShow.mapTo(HashSet()) { "${it.season}:${it.episode}" }
        var maxS = 0
        var maxE = 0
        for (w in progressForShow) {
            if (w.season > maxS || (w.season == maxS && w.episode > maxE)) {
                maxS = w.season
                maxE = w.episode
            }
        }

        var best: Pair<Episode, Long>? = null
        for (ep in episodes) {
            if (ep.season <= 0 || ep.number <= 0 || ep.released.isBlank()) continue
            val airMs = parseIsoDayMs(ep.released) ?: continue
            if (airMs > todayMs || airMs < minMs) continue
            if ("${ep.season}:${ep.number}" in startedKeys) continue
            // Never flag the last watched/started episode or any earlier episode as "Nuevo".
            if (maxS > 0 && (ep.season < maxS || (ep.season == maxS && ep.number <= maxE))) continue
            val cur = best
            if (
                cur == null ||
                airMs > cur.second ||
                (airMs == cur.second && (ep.season > cur.first.season || (ep.season == cur.first.season && ep.number > cur.first.number)))
            ) {
                best = ep to airMs
            }
        }
        val winner = best?.first ?: return null
        return NewEpisodeAlert(
            item = item,
            season = winner.season,
            episode = winner.number,
            episodeTitle = winner.title.ifBlank { "Episodio ${winner.number}" },
            still = winner.thumbnail.ifBlank { item.backdrop.ifBlank { item.poster } },
            airDate = winner.released,
        )
    }

    fun collectTrackedShows(watchProgress: List<WatchProgress>, myList: List<MediaItem>): List<MediaItem> {
        val seen = HashSet<String>()
        val out = ArrayList<MediaItem>(MAX_TRACKED_SHOWS)
        for (w in watchProgress.sortedByDescending { it.updatedAt }) {
            if (w.type == "movie" || !seen.add(w.itemId)) continue
            val item = MediaItem(
                id = w.itemId,
                type = w.type,
                title = w.title,
                poster = w.poster,
                backdrop = w.backdrop,
                isAnime = w.type == "anime",
            )
            if (!item.imdbId.startsWith("tt")) continue
            out.add(item)
            if (out.size >= MAX_TRACKED_SHOWS) return out
        }
        for (it in myList) {
            if (it.type == "movie" || !seen.add(it.id)) continue
            if (!it.imdbId.startsWith("tt")) continue
            out.add(it)
            if (out.size >= MAX_TRACKED_SHOWS) return out
        }
        return out
    }

    suspend fun load(watchProgress: List<WatchProgress>, myList: List<MediaItem>): List<NewEpisodeAlert> {
        val shows = collectTrackedShows(watchProgress, myList)
        if (shows.isEmpty()) return emptyList()

        val todayIso = localIsoDate()
        val progressSig = watchProgress
            .asSequence()
            .filter { it.season > 0 && it.episode > 0 }
            .map { "${it.itemId}:${it.season}:${it.episode}" }
            .sorted()
            .joinToString(";")
        val key = "$todayIso|${shows.joinToString(",") { it.id }}|$progressSig"
        if (key == cachedKey && System.currentTimeMillis() - cachedAt < CACHE_TTL_MS) {
            return cachedAlerts
        }

        val alerts = coroutineScope {
            shows.map { show ->
                async {
                    runCatching {
                        val imdb = show.imdbId
                        val res = RustServiceBridge.callRpc("tmdb", buildJsonObject { put("list", "detail:$imdb") })
                        val parsed = TmdbDetail.parseDetail(res, show) ?: return@runCatching null
                        if (!parsed.item.isSeries || parsed.tmdbId.isBlank() || parsed.seasons.isEmpty()) return@runCatching null
                        val latestSeason = parsed.seasons.last()
                        val epRes = RustServiceBridge.callRpc(
                            "tmdb",
                            buildJsonObject { put("list", "episodes:${parsed.tmdbId}:$latestSeason") },
                        )
                        val eps = TmdbDetail.parseEpisodes(
                            res = epRes,
                            imdbId = imdb,
                            season = latestSeason,
                            fallbackThumb = parsed.item.backdrop,
                        )
                        pickNewEpisode(parsed.item, eps, watchProgress, todayIso)
                    }.getOrNull()
                }
            }.awaitAll()
        }.filterNotNull().sortedByDescending { it.airDate }

        cachedKey = key
        cachedAt = System.currentTimeMillis()
        cachedAlerts = alerts
        return alerts
    }
}
