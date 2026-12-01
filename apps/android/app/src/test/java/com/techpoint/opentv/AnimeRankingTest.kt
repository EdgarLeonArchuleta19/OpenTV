package com.techpoint.opentv

import com.techpoint.opentv.core.model.MediaItem
import com.techpoint.opentv.core.model.SourcePrefs
import com.techpoint.opentv.core.model.StreamSource
import com.techpoint.opentv.service.DeviceMediaCaps
import com.techpoint.opentv.core.ranking.SourceRanker
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Same cases as `anime ranking (owner rule)` in sourceRanker.test.ts (PC). */
class AnimeRankingTest {
    private val caps = DeviceMediaCaps(hevc = true, hevc10 = true, uhd = true, hdr = true, eac3 = true)
    private val prefs = SourcePrefs()

    private fun t(id: String, title: String) = StreamSource(
        id = id, addonId = "t", addonName = "T", title = "$title\n👤 200 💾 1.1 GB", infoHash = id + "0".repeat(39),
    )

    private val sources = listOf(
        t("lat", "Frieren - 01 1080p WEB-DL Latino"),
        t("ensub", "Frieren - 01 1080p WEB-DL [Eng Sub]"),
        t("essub", "[Erai-raws] Frieren - 01 [1080p][MultiSub]\nMulti Subs / 🇬🇧 / 🇲🇽 / 🇪🇸 / 🇷🇺"),
        t("raw", "Frieren - 01 1080p WEB-DL"),
    )

    @Test
    fun animePrefersOriginalWithSpanishSubsThenEnglishSubsThenLatinoDub() {
        val ranked = SourceRanker.rank(sources, prefs.copy(anime = true), caps, isEpisode = true, runtimeMin = 24)
        assertEquals(listOf("essub", "ensub", "lat", "raw"), ranked.map { it.id })
    }

    @Test
    fun onlyAnimeTitlesUseThatOrder() {
        assertTrue(SourceRanker.forTitle(prefs, MediaItem(id = "tt1", type = "series", title = "x", isAnime = true)).anime)
        assertTrue(SourceRanker.forTitle(prefs, MediaItem(id = "kitsu:123", type = "series", title = "x")).anime)
        assertFalse(SourceRanker.forTitle(prefs, MediaItem(id = "tt1", type = "series", title = "x")).anime)
        assertEquals("lat", SourceRanker.rank(sources, prefs, caps, isEpisode = true, runtimeMin = 24).first().id)
    }
}
