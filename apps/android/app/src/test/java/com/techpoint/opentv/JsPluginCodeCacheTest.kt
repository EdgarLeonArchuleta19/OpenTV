package com.techpoint.opentv

import com.techpoint.opentv.core.jsplugins.JsPluginCodeCache
import com.techpoint.opentv.core.jsplugins.JsPluginCodeCache.CachedFile
import com.techpoint.opentv.core.jsplugins.JsPluginSecurity
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class JsPluginCodeCacheTest {
    @get:Rule
    val tmp = TemporaryFolder()

    private val base = "https://raw.githubusercontent.com/a/b/HEAD"
    private fun obj(raw: String) = Json.parseToJsonElement(raw).jsonObject
    private val empty = JsonObject(emptyMap())

    @Test
    fun `entry script must be safe`() {
        assertEquals("dist/main.js", JsPluginCodeCache.entryOf(obj("""{"entry":"dist/main.js"}""")))
        assertEquals("plugin.js", JsPluginCodeCache.entryOf(obj("""{"entry":"../evil.js"}""")))
        assertEquals("plugin.js", JsPluginCodeCache.entryOf(empty))
    }

    @Test
    fun `round trips and verifies the stored code`() {
        val cache = JsPluginCodeCache(tmp.root)
        cache.write(base, "$base/plugin.js", "export function resolve(){}", obj("""{"name":"A"}"""))
        val entry = cache.read(base)
        assertNotNull(entry)
        assertEquals("export function resolve(){}", entry!!.code)
        assertEquals("$base/plugin.js", entry.codeUrl)
        assertNull(cache.read("https://other"))
    }

    @Test
    fun `tampered records are rejected and deleted`() {
        val cache = JsPluginCodeCache(tmp.root)
        cache.write(base, "$base/plugin.js", "good()", empty)
        val file = tmp.root.listFiles()!!.single { it.name.endsWith(".json") }
        file.writeText(file.readText().replace("good()", "evil()"))
        assertNull(cache.read(base))
        assertFalse(file.exists())
    }

    @Test
    fun `rejects code urls outside the base or not matching the manifest`() {
        val code = "x()"
        val hash = JsPluginSecurity.sha256Hex(code)
        assertTrue(JsPluginCodeCache.isValid(base, base, "$base/plugin.js", code, empty, hash))
        assertFalse(JsPluginCodeCache.isValid(base, base, "https://evil/plugin.js", code, empty, hash))
        assertFalse(JsPluginCodeCache.isValid(base, base, "$base/plugin.js", code, obj("""{"entry":"main.js"}"""), hash))
        assertFalse(JsPluginCodeCache.isValid(base, "https://other", "$base/plugin.js", code, empty, hash))
        // Writing an off-base code URL is a no-op.
        val cache = JsPluginCodeCache(tmp.root)
        cache.write(base, "https://evil/plugin.js", code, empty)
        assertNull(cache.read(base))
    }

    @Test
    fun `evicts the oldest files beyond the cap but never the new one`() {
        val files = listOf(CachedFile("a", 400, 1), CachedFile("b", 400, 3), CachedFile("c", 400, 2), CachedFile("d", 300, 4))
        assertEquals(listOf("a", "c"), JsPluginCodeCache.planEviction(files, "d", 1000))
        assertEquals(emptyList<String>(), JsPluginCodeCache.planEviction(files, "d", 5000))
        assertEquals(listOf("a", "c", "b"), JsPluginCodeCache.planEviction(files, "d", 100))
    }

    @Test
    fun `size cap applies on write`() {
        var clock = 1_000_000L
        val cache = JsPluginCodeCache(tmp.root, maxTotalBytes = 600, now = { clock })
        cache.write("https://a", "https://a/plugin.js", "a".repeat(300), empty)
        clock += 10_000
        cache.write("https://b", "https://b/plugin.js", "b".repeat(300), empty)
        assertNull(cache.read("https://a"))
        assertNotNull(cache.read("https://b"))
    }
}
