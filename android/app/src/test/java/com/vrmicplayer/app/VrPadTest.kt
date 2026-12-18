package com.vrmicplayer.app

import org.json.JSONArray
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class VrPadTest {
    @Test
    fun discoveryProtocolRequestAndReplyRoundTrip() {
        assertTrue(DiscoveryProtocol.isRequest("VRMIC_DISCOVER_V1"))
        assertTrue(DiscoveryProtocol.isRequest("  VRMIC_DISCOVER_V1\n"))
        assertFalse(DiscoveryProtocol.isRequest("VRMIC_HERE_V1\tQuest\t8765"))

        val reply = DiscoveryProtocol.reply("Meta\tQuest\n3", 8765)
        val parsed = DiscoveryProtocol.parseReply(reply)
        assertEquals("VRMIC_HERE_V1", parsed?.first)
        assertEquals("Meta Quest 3", parsed?.second)
        assertEquals(8765, parsed?.third)
        assertNull(DiscoveryProtocol.parseReply("VRMIC_HERE_V1\tQuest\t99999"))
        assertNull(DiscoveryProtocol.parseReply("wrong\tQuest\t8765"))
    }

    @Test
    fun parserSanitizesAndLimitsPads() {
        val input = JSONArray()
            .put(org.json.JSONObject().put("id", "p1").put("label", " Air Horn ").put("emoji", "📣").put("color", 3).put("kind", "builtin"))
            .put(org.json.JSONObject().put("id", "p1").put("label", "Duplicate"))
            .put(org.json.JSONObject().put("id", "p2").put("label", "").put("emoji", "").put("color", 42).put("kind", "weird"))
            .put(org.json.JSONObject().put("label", "No id"))
        val pads = PadCodec.parsePads(input)
        assertEquals(2, pads.size)
        assertEquals("p1", pads[0].id)
        assertEquals("Air Horn", pads[0].label)
        assertEquals("builtin", pads[0].kind)
        assertEquals(3, pads[0].color)
        assertEquals("Pad", pads[1].label)
        assertEquals("✨", pads[1].emoji)
        assertEquals(7, pads[1].color)
        assertEquals("custom", pads[1].kind)
    }

    @Test
    fun encodeAndDecodeRoundTrip() {
        val pads = listOf(
            VrPad("builtin-ding", "Ding", "🔔", 4, "builtin"),
            VrPad("pad-1", "Meme", "😂", 1, "custom"),
        )
        val raw = PadCodec.encodePads(pads)
        assertEquals(pads, PadCodec.decodePads(raw))
        assertEquals(emptyList<VrPad>(), PadCodec.decodePads(null))
        assertEquals(emptyList<VrPad>(), PadCodec.decodePads("not json"))
    }

    @Test
    fun padKeybindsMapDigitsAndNumpadToTenSlots() {
        assertEquals(0, PadKeybinds.slotForKey(8))
        assertEquals(8, PadKeybinds.slotForKey(16))
        assertEquals(9, PadKeybinds.slotForKey(7))
        assertEquals(0, PadKeybinds.slotForKey(145))
        assertEquals(8, PadKeybinds.slotForKey(153))
        assertEquals(9, PadKeybinds.slotForKey(144))
        assertNull(PadKeybinds.slotForKey(29))
        assertNull(PadKeybinds.slotForKey(66))
        assertEquals("1", PadKeybinds.labelForSlot(0))
        assertEquals("0", PadKeybinds.labelForSlot(9))
        assertNull(PadKeybinds.labelForSlot(10))
        assertNull(PadKeybinds.labelForSlot(-1))
    }

    @Test
    fun parserCapsTheNumberOfPads() {
        val array = JSONArray()
        repeat(80) { index -> array.put(org.json.JSONObject().put("id", "p$index").put("label", "Pad $index")) }
        assertEquals(PadCodec.MAX_PADS, PadCodec.parsePads(array).size)
    }
}
