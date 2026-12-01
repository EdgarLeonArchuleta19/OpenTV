package com.techpoint.opentv

import com.techpoint.opentv.core.model.StreamSource
import com.techpoint.opentv.core.ranking.SourceRanker
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

/** Same real Fool Night releases as `flag languages by role` in sourceRanker.test.ts (PC). */
class FlagRolesTest {
    private fun src(name: String, title: String) =
        SourceRanker.enrich(StreamSource(id = "x", addonId = "a", addonName = "A", name = name, title = title, infoHash = "h"))

    @Test
    fun torrentioLongFlagListNextToMultiSubsIsSubtitlesNotLatinoAudio() {
        val s = src(
            "Torrentio\n1080p",
            "[Erai-raws] Fool Night - 01 ~ 12 [1080p NF WEB-DL HEVC EAC3][MultiSub] [BATCH]\n👤 455 💾 401.44 MB ⚙️ EXT\nMulti Subs / 🇬🇧 / 🇷🇺 / 🇲🇽 / 🇪🇸 / 🇧🇷",
        )
        assertEquals(emptyList<String>(), s.langs)
        assertEquals("Idioma original", SourceRanker.plainLanguageLabel(s))
        assertEquals("Latino · Español · Inglés", SourceRanker.subtitleLangsLabel(s))
    }

    @Test
    fun torrentClawAudioAndSubtitleFlagsKeepTheirRoles() {
        val s = src("🌐 1080p", "🔵 60/100 · 👤 94\n🔊 eac3 · 5.1 · 🇺🇸🇯🇵\n💬 🇸🇦🇨🇿🇩🇰🇩🇪 +26\n💾 1.1 GB")
        assertEquals(listOf("en", "ja"), s.langs)
        assertFalse(s.isMulti)
        assertEquals("Varios idiomas", SourceRanker.subtitleLangsLabel(s))
    }

    @Test
    fun shortBareFlagListIsStillTheAudio() {
        val s = src("Peerflix 1080p", "Fool Night [HDTV 1080p][Cap.101]\n🇪🇸 🇯🇵\n👤 17 💾 501.38 MB")
        assertEquals("Castellano + Japonés", SourceRanker.plainLanguageLabel(s))
        assertEquals(emptyList<String>(), s.subLangs)
    }

    private fun tor(id: String, title: String) = SourceRanker.enrich(
        StreamSource(id = id, addonId = "t", addonName = "T", title = "$title\n👤 50", infoHash = id + "0".repeat(39)),
    )

    @Test
    fun raceNeverSwapsASubtitledReleaseForOneWithoutThoseSubtitles() {
        val chosen = tor("a", "Fool Night S01E01 1080p NF WEB-DL\nMulti Subs / 🇬🇧 / 🇲🇽 / 🇪🇸 / 🇷🇺")
        val noSubs = tor("b", "Fool Night S01E01 1080p HEVC x265-MeGusta")
        val withSubs = tor("c", "[Erai-raws] Fool Night - 01 [1080p][MultiSub]\nMulti Subs / 🇬🇧 / 🇲🇽 / 🇪🇸 / 🇫🇷")
        assertEquals(listOf("c"), SourceRanker.torrentRaceAlternatives(chosen, listOf(chosen, noSubs, withSubs), 3).map { it.id })
    }

    @Test
    fun originalAudioNeverRacesADubbedRelease() {
        val chosen = tor("a", "Fool Night S01E01 1080p WEB H264-SUGOI")
        val rus = tor("b", "Fool Night - 01 [1080p][Rus]")
        val orig = tor("c", "Fool Night S01E01 1080p HEVC x265-MeGusta")
        assertEquals(listOf("c"), SourceRanker.torrentRaceAlternatives(chosen, listOf(chosen, rus, orig), 3).map { it.id })
    }
}
