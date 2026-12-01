package com.techpoint.opentv.core.model

/** Episode the Detail page offers to resume; [next] = it follows a finished episode. */
data class ResumeTarget(val episode: Episode, val next: Boolean)

/**
 * Same rule as `resumeEpisodeOf` on PC (continueWatching.ts): the episode played last
 * (whatever its number), or the next one in play order when that episode was finished.
 * Null when nothing was played yet or the finished episode has no loaded successor.
 */
fun resumeEpisodeOf(entries: List<WatchProgress>, itemId: String, episodes: List<Episode>): ResumeTarget? {
    val last = entries.filter { it.itemId == itemId }.maxByOrNull { it.updatedAt } ?: return null
    if (last.season <= 0) return null
    val ordered = episodes.sortedWith(compareBy<Episode>({ it.season }, { it.number }))
    val idx = ordered.indexOfFirst { it.season == last.season && it.number == last.episode }
    if (idx < 0) return null
    if (!last.isFinished) return ResumeTarget(ordered[idx], next = false)
    return ordered.getOrNull(idx + 1)?.let { ResumeTarget(it, next = true) }
}
