package com.techpoint.opentv

import com.techpoint.opentv.core.model.Episode
import com.techpoint.opentv.core.model.WatchProgress
import com.techpoint.opentv.core.model.continueWatchingRow
import com.techpoint.opentv.core.model.resumeEpisodeOf
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Same cases as `resumeEpisodeOf` in continueWatching.test.ts (PC). */
class ResumeEpisodeTest {
    private val eps = listOf(
        Episode("s2e1", 2, 1, "d"),
        Episode("s1e1", 1, 1, "a"),
        Episode("s1e2", 1, 2, "b"),
        Episode("s1e3", 1, 3, "c"),
    )

    private fun wp(season: Int, episode: Int, updatedAt: Long, ratio: Double) =
        WatchProgress(
            itemId = "a", type = "series", title = "a", season = season, episode = episode,
            positionMs = (ratio * 3_000_000).toLong(), durationMs = 3_000_000L, updatedAt = updatedAt,
        )

    @Test
    fun picksEpisodePlayedLastEvenIfAnEarlierOneIsUnfinished() {
        val r = resumeEpisodeOf(listOf(wp(1, 1, 10, 0.4), wp(1, 2, 20, 0.05)), "a", eps)
        assertEquals("s1e2", r?.episode?.id)
        assertEquals(false, r?.next)
    }

    @Test
    fun offersNextEpisodeCrossingSeasonsWhenLastWasFinished() {
        assertEquals("s1e3", resumeEpisodeOf(listOf(wp(1, 2, 20, 0.95)), "a", eps)?.episode?.id)
        val r = resumeEpisodeOf(listOf(wp(1, 3, 20, 0.99)), "a", eps)
        assertEquals("s2e1", r?.episode?.id)
        assertEquals(true, r?.next)
    }

    @Test
    fun continueRowOffersNextEpisodeAfterAFinishedOneLikePc() {
        val done = wp(1, 3, 20, 0.97).copy(nextSeason = 2, nextEpisode = 1, nextEpisodeTitle = "Piloto")
        val card = listOf(done, wp(1, 1, 10, 0.4)).continueWatchingRow().single()
        assertEquals(2, card.season)
        assertEquals(1, card.episode)
        assertEquals("Piloto", card.episodeTitle)
        assertEquals(0L, card.positionMs)
        assertEquals(true, card.upNext)
        // Finished finale (no next episode saved): the title leaves the row.
        assertEquals(emptyList<WatchProgress>(), listOf(wp(2, 1, 30, 0.99)).continueWatchingRow())
    }

    @Test
    fun nullWhenNothingPlayedOrFinaleFinished() {
        assertNull(resumeEpisodeOf(emptyList(), "a", eps))
        assertNull(resumeEpisodeOf(listOf(wp(2, 1, 20, 0.99)), "a", eps))
    }
}
