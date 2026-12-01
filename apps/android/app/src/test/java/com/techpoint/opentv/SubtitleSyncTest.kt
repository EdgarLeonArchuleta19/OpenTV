package com.techpoint.opentv

import com.techpoint.opentv.ui.player.SubtitleCue
import com.techpoint.opentv.ui.player.SubtitleSync
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class SubtitleSyncTest {

    @Test
    fun `parses SRT and looks up active cues`() {
        val srt = """
            1
            00:00:01,000 --> 00:00:03,500
            <i>Hola mundo</i>

            2
            00:00:05,000 --> 00:00:07,000
            Segunda línea
        """.trimIndent()
        val cues = SubtitleSync.parseCues(srt)
        assertEquals(2, cues.size)
        assertEquals(listOf("Hola mundo"), SubtitleSync.cueLinesAt(cues, 2_000L))
        assertEquals(emptyList<String>(), SubtitleSync.cueLinesAt(cues, 4_000L))
    }

    @Test
    fun `1-tap sync aligns early and late cues and ignores distant gaps`() {
        val cues = listOf(
            SubtitleCue(10_000L, 12_000L, "Hola"),
            SubtitleCue(25_000L, 27_500L, "Adiós"),
            SubtitleCue(80_000L, 82_000L, "Lejos"),
        )
        assertEquals(3_200L, SubtitleSync.computeOneTapDelayMs(cues, 13_200L, 0L))
        assertEquals(-2_300L, SubtitleSync.computeOneTapDelayMs(cues, 22_700L, 0L))
        assertEquals(1_100L, SubtitleSync.computeOneTapDelayMs(cues, 11_120L, 0L))
        assertNull(SubtitleSync.computeOneTapDelayMs(cues, 55_000L, 0L))
    }

    @Test
    fun `formats subtitle delay clearly`() {
        assertEquals("+1.5 s", SubtitleSync.formatDelay(1_500L))
        assertEquals("-0.5 s", SubtitleSync.formatDelay(-500L))
        assertEquals("0.0 s", SubtitleSync.formatDelay(0L))
    }
}
