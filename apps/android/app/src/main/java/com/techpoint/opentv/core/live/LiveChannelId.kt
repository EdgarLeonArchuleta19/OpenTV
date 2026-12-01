package com.techpoint.opentv.core.live

/**
 * Stable id for a plugin live channel: 32-bit FNV-1a over the UTF-16 units of the stream
 * URL, so favorites survive a page reordering its streams. Same hash as `liveChannelId`
 * in liveTv.ts (PC) and `fnv1a` in live_sources.rs.
 */
fun liveChannelId(pluginId: String, url: String): String {
    var h = 0x811c9dc5.toInt()
    for (ch in url) {
        h = h xor ch.code
        h *= 0x01000193
    }
    return "${pluginId}_" + Integer.toHexString(h).padStart(8, '0')
}
