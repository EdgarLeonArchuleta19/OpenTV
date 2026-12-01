package com.techpoint.opentv

import com.techpoint.opentv.core.live.liveChannelId
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Test

class LiveChannelIdTest {
    @Test
    fun matchesFnvReferenceValuesSharedWithRustAndPc() {
        assertEquals("p_811c9dc5", liveChannelId("p", ""))
        assertEquals("p_e40c292c", liveChannelId("p", "a"))
    }

    @Test
    fun dependsOnUrlNotPosition() {
        val a = liveChannelId("web", "https://cdn.example/a.m3u8")
        assertNotEquals(a, liveChannelId("web", "https://cdn.example/b.m3u8"))
        assertEquals(a, liveChannelId("web", "https://cdn.example/a.m3u8"))
    }
}
