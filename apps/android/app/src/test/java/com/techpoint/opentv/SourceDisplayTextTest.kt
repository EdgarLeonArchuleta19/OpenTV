package com.techpoint.opentv

import com.techpoint.opentv.core.model.StreamSource
import com.techpoint.opentv.core.ranking.SourceRanker
import org.junit.Assert.assertEquals
import org.junit.Test

/** Same cases as `sourceDisplayText` in sourceRanker.test.ts (PC). */
class SourceDisplayTextTest {
    @Test
    fun fileNameFirstAndShortLabelsJoined() {
        val t = SourceRanker.sourceDisplayText(
            StreamSource(
                id = "x", addonId = "t", addonName = "T",
                name = "Torrentio\n1080p",
                title = "[Erai-raws] Fool Night - 01 ~ 12 [1080p NF WEB-DL HEVC EAC3][MultiSub] [BATCH]\n👤 455 💾 401.44 MB ⚙️ EXT\nMulti Subs / 🇬🇧 / 🇲🇽",
                filename = "[Erai-raws] Fool Night - 01 [1080p NF WEB-DL HEVC EAC3][MultiSub][23DA25A3].mkv",
            ),
        )
        assertEquals("[Erai-raws] Fool Night - 01 [1080p NF WEB-DL HEVC EAC3][MultiSub][23DA25A3].mkv", t.main)
        assertEquals(
            listOf(
                "Torrentio · 1080p",
                "[Erai-raws] Fool Night - 01 ~ 12 [1080p NF WEB-DL HEVC EAC3][MultiSub] [BATCH]",
                "👤 455 💾 401.44 MB ⚙️ EXT",
                "Multi Subs / 🇬🇧 / 🇲🇽",
            ),
            t.details,
        )
    }

    @Test
    fun firstReleaseLineWhenNoFileName() {
        val t = SourceRanker.sourceDisplayText(
            StreamSource(id = "x", addonId = "c", addonName = "C", name = "🌐 1080p", title = "Fool Night S01E01 1080p WEB H264-SUGOI\n👤 103"),
        )
        assertEquals("Fool Night S01E01 1080p WEB H264-SUGOI", t.main)
        assertEquals(listOf("🌐 1080p · 👤 103"), t.details)
    }
}
