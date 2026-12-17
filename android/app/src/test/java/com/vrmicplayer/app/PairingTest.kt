package com.vrmicplayer.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PairingTest {

    @Test
    fun codesUseOnlyUnambiguousCharacters() {
        repeat(50) {
            val code = Pairing.newCode()
            assertEquals(6, code.length)
            assertTrue(code.all { it in "ABCDEFGHJKLMNPQRSTUVWXYZ23456789" })
        }
    }

    @Test
    fun normalizationAcceptsSpacesDashesAndLowercase() {
        assertEquals("ABC234", Pairing.normalize(" ab-c 234 "))
        assertEquals("ABC234", Pairing.normalize("abc234extra"))
        assertTrue(Pairing.matches("ABC234", "abc-234"))
        assertFalse(Pairing.matches("ABC234", "ABC235"))
        assertFalse(Pairing.matches("ABC234", "ABC23"))
        assertFalse(Pairing.matches("ABC234", null))
    }

    @Test
    fun pcmPacketValidationMatchesTheBrowserFormat() {
        val valid = ByteArray(PcmPacket.PACKET_BYTES)
        assertTrue(PcmPacket.isValid(valid))
        assertFalse(PcmPacket.isValid(ByteArray(4)))
        assertFalse(PcmPacket.isValid(ByteArray(7)))
        assertFalse(PcmPacket.isValid(ByteArray(PcmPacket.MAX_BYTES + 4)))

        valid[0] = 0x01
        valid[1] = 0x02
        valid[2] = 0x03
        valid[3] = 0x04
        assertEquals(0x01020304L, PcmPacket.sequence(valid))
    }
}
