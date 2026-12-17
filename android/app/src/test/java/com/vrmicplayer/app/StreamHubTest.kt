package com.vrmicplayer.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class StreamHubTest {

    private fun reset() {
        StreamHub.markInitializing(
            port = 8765,
            code = "ABC234",
            volume = 0.8f,
            muted = false,
            pads = emptyList(),
        )
    }

    @Test
    fun phasesCoverEveryRequiredConnectionState() {
        val labels = ServerPhase.values().map { it.label }
        assertEquals(
            listOf(
                "Initializing",
                "Starting server…",
                "Waiting for connection",
                "Connected",
                "Disconnected",
                "Connection failed",
            ),
            labels,
        )
    }

    @Test
    fun startFlowShowsRealUrlOnlyWhenServerIsRunning() {
        reset()
        assertEquals(ServerPhase.INITIALIZING, StreamHub.state.value.phase)
        assertTrue(StreamHub.state.value.serverStarting)
        assertFalse(StreamHub.state.value.serverRunning)
        assertEquals("", StreamHub.state.value.shareUrl)

        StreamHub.markStarting(8765, "ABC234")
        assertEquals(ServerPhase.STARTING, StreamHub.state.value.phase)
        assertTrue(StreamHub.state.value.serverStarting)
        assertEquals("", StreamHub.state.value.shareUrl)

        StreamHub.markWaiting("192.168.1.50", 8765, "ABC234")
        val waiting = StreamHub.state.value
        assertEquals(ServerPhase.WAITING, waiting.phase)
        assertFalse(waiting.serverStarting)
        assertTrue(waiting.serverRunning)
        assertEquals("http://192.168.1.50:8765/?code=ABC234", waiting.shareUrl)

        StreamHub.setIp("192.168.1.77")
        assertEquals("192.168.1.77", StreamHub.state.value.ip)
        assertEquals("http://192.168.1.77:8765/?code=ABC234", StreamHub.state.value.shareUrl)
    }

    @Test
    fun failedStartLeavesStartingStateWithAClearError() {
        reset()
        StreamHub.markStarting(8765, "ABC234")
        StreamHub.markFailed("Port 8765 is already in use by another app.")
        val failed = StreamHub.state.value
        assertEquals(ServerPhase.FAILED, failed.phase)
        assertFalse(failed.serverStarting)
        assertFalse(failed.serverRunning)
        assertEquals("Port 8765 is already in use by another app.", failed.error)
        assertEquals("", failed.shareUrl)

        // A failed server must not show an old or guessed address.
        StreamHub.setIp("192.168.1.50")
        assertEquals("", StreamHub.state.value.ip)
        assertEquals("", StreamHub.state.value.shareUrl)

        StreamHub.markDisconnected()
        assertEquals(ServerPhase.DISCONNECTED, StreamHub.state.value.phase)
        assertNull(StreamHub.state.value.error)
        assertEquals("", StreamHub.state.value.shareUrl)
    }

    @Test
    fun waitingWithoutWifiKeepsCodeButDoesNotFakeAnAddress() {
        reset()
        StreamHub.markWaiting("", 8765, "ABC234")
        val waiting = StreamHub.state.value
        assertEquals(ServerPhase.WAITING, waiting.phase)
        assertTrue(waiting.serverRunning)
        assertEquals("ABC234", waiting.code)
        assertEquals("", waiting.ip)
        assertEquals("", waiting.shareUrl)
    }

    @Test
    fun controllerConnectionAndDisconnectUpdateThePhase() {
        reset()
        StreamHub.markStarting(8765, "ABC234")
        StreamHub.markWaiting("192.168.1.50", 8765, "ABC234")

        StreamHub.controllerRenamed("Chrome on Windows")
        val connected = StreamHub.state.value
        assertEquals(ServerPhase.CONNECTED, connected.phase)
        assertTrue(connected.controllerConnected)
        assertEquals("Chrome on Windows", connected.controllerName)

        StreamHub.connectionRemoved()
        val waiting = StreamHub.state.value
        assertEquals(ServerPhase.WAITING, waiting.phase)
        assertFalse(waiting.controllerConnected)
        assertNull(waiting.controllerName)
        assertTrue(waiting.serverRunning)
        assertEquals("http://192.168.1.50:8765/?code=ABC234", waiting.shareUrl)
    }

    @Test
    fun warningDoesNotReplaceTheServerPhase() {
        reset()
        StreamHub.markWaiting("192.168.1.50", 8765, "ABC234")
        StreamHub.setWarning("Audio warning: device busy")
        assertEquals(ServerPhase.WAITING, StreamHub.state.value.phase)
        assertNotNull(StreamHub.state.value.error)
        StreamHub.setWarning(null)
        assertNull(StreamHub.state.value.error)
    }
}
