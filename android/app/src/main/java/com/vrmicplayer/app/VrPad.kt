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
