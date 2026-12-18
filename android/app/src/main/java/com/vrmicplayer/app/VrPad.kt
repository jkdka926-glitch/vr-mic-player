package com.vrmicplayer.app

import org.json.JSONArray
import org.json.JSONObject

/** A soundboard button shown on the headset and played by the browser controller. */
data class VrPad(
    val id: String,
    val label: String,
    val emoji: String,
    val color: Int,
    val kind: String,
)

/**
 * Hardware-keyboard shortcuts for the first 10 soundboard pads on the headset.
 * Keys 1-9 play pads 1-9 and key 0 plays pad 10.
 */
object PadKeybinds {
    const val MAX_BOUND = 10
    private val LABELS = listOf("1", "2", "3", "4", "5", "6", "7", "8", "9", "0")

    // Android KeyEvent key codes for the digit row and numeric keypad.
    private const val KEYCODE_0 = 7
    private const val KEYCODE_1 = 8
    private const val KEYCODE_9 = 16
    private const val KEYCODE_NUMPAD_0 = 144
    private const val KEYCODE_NUMPAD_1 = 145
    private const val KEYCODE_NUMPAD_9 = 153

    /** Zero-based pad slot for a key code, or null when the key is not a bind. */
    fun slotForKey(keyCode: Int): Int? = when {
        keyCode in KEYCODE_1..KEYCODE_9 -> keyCode - KEYCODE_1
        keyCode == KEYCODE_0 -> LABELS.lastIndex
        keyCode in KEYCODE_NUMPAD_1..KEYCODE_NUMPAD_9 -> keyCode - KEYCODE_NUMPAD_1
        keyCode == KEYCODE_NUMPAD_0 -> LABELS.lastIndex
        else -> null
    }

    /** Label shown on a pad for its slot, for example "1". Null when the slot has no key. */
    fun labelForSlot(slot: Int): String? = LABELS.getOrNull(slot)
}

object PadCodec {
    const val MAX_PADS = 64

    fun parsePads(array: JSONArray): List<VrPad> {
        val result = ArrayList<VrPad>()
        val count = minOf(array.length(), MAX_PADS)
        for (i in 0 until count) {
            val item = array.optJSONObject(i) ?: continue
            val id = item.optString("id").trim().take(64)
            if (id.isEmpty() || result.any { it.id == id }) continue
            val label = item.optString("label").trim().take(40).ifEmpty { "Pad" }
            val emoji = item.optString("emoji").trim().take(8).ifEmpty { "✨" }
            val color = item.optInt("color", 0).coerceIn(0, 7)
            val kind = when (item.optString("kind")) {
                "builtin" -> "builtin"
                "missing" -> "missing"
                else -> "custom"
            }
            result.add(VrPad(id, label, emoji, color, kind))
        }
        return result
    }

    fun encodePads(pads: List<VrPad>): String {
        val array = JSONArray()
        for (pad in pads.take(MAX_PADS)) {
            array.put(
                JSONObject()
                    .put("id", pad.id)
                    .put("label", pad.label)
                    .put("emoji", pad.emoji)
                    .put("color", pad.color)
                    .put("kind", pad.kind),
            )
        }
        return array.toString()
    }

    fun decodePads(raw: String?): List<VrPad> {
        if (raw.isNullOrBlank()) return emptyList()
        return runCatching { parsePads(JSONArray(raw)) }.getOrDefault(emptyList())
    }
}

/**
 * Tiny UDP discovery protocol used on the local Wi-Fi.
 * Request:  VRMIC_DISCOVER_V1
 * Reply:    VRMIC_HERE_V1<TAB>Device name<TAB>Port
 * The reply carries no pairing code.
 */
object DiscoveryProtocol {
    const val PORT = 41234
    const val REQUEST = "VRMIC_DISCOVER_V1"
    private const val REPLY_PREFIX = "VRMIC_HERE_V1"

    fun isRequest(text: String): Boolean = text.trim() == REQUEST

    fun reply(name: String, port: Int): String {
        val clean = name.replace('\t', ' ').replace('\n', ' ').replace('\r', ' ').trim().take(80).ifEmpty { "VR headset" }
        return "$REPLY_PREFIX\t$clean\t${port.coerceIn(1, 65535)}"
    }

    fun parseReply(text: String): Triple<String, String, Int>? {
        val parts = text.trim().split('\t')
        if (parts.size < 3 || parts[0] != REPLY_PREFIX) return null
        val name = parts[1].trim().take(80).ifEmpty { "VR headset" }
        val port = parts[2].trim().toIntOrNull()?.takeIf { it in 1..65535 } ?: return null
        return Triple(parts[0], name, port)
    }
}
