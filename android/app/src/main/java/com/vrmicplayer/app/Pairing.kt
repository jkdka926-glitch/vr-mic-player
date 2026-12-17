package com.vrmicplayer.app

import java.security.SecureRandom

/** Pairing code rules shared with the browser controller. */
object Pairing {
    const val CODE_LENGTH = 6
    private const val ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    private val random = SecureRandom()

    fun newCode(): String {
        val builder = StringBuilder(CODE_LENGTH)
        repeat(CODE_LENGTH) { builder.append(ALPHABET[random.nextInt(ALPHABET.length)]) }
        return builder.toString()
    }

    fun normalize(raw: String?): String = (raw ?: "")
        .uppercase()
        .filter { it in 'A'..'Z' || it in '0'..'9' }
        .take(CODE_LENGTH)

    /** Constant-time comparison of two 6-character codes. */
    fun matches(expected: String, supplied: String?): Boolean {
        val a = normalize(expected)
        val b = normalize(supplied)
        if (a.length != CODE_LENGTH || b.length != CODE_LENGTH) return false
        var diff = 0
        for (i in a.indices) {
            if (a[i] != b[i]) diff = diff or 1
        }
        return diff == 0
    }
}

/** Audio packet rules: 4-byte sequence header + s16le stereo 48 kHz PCM. */
object PcmPacket {
    const val SAMPLE_RATE = 48000
    const val CHANNELS = 2
    const val HEADER_BYTES = 4
    const val PAYLOAD_BYTES = 3840
    const val PACKET_BYTES = HEADER_BYTES + PAYLOAD_BYTES
    const val MAX_BYTES = 64 * 1024

    fun isValid(packet: ByteArray): Boolean {
        if (packet.size <= HEADER_BYTES || packet.size > MAX_BYTES) return false
        val payload = packet.size - HEADER_BYTES
        return payload % (CHANNELS * 2) == 0
    }

    fun sequence(packet: ByteArray): Long {
        if (packet.size < HEADER_BYTES) return -1
        return ((packet[0].toLong() and 0xFF) shl 24) or
            ((packet[1].toLong() and 0xFF) shl 16) or
            ((packet[2].toLong() and 0xFF) shl 8) or
            (packet[3].toLong() and 0xFF)
    }
}
