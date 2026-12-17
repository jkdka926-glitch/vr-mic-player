package com.vrmicplayer.app

import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.Closeable
import java.io.InputStream
import java.io.OutputStream
import java.net.HttpURLConnection
import java.net.Proxy
import java.net.ServerSocket
import java.net.Socket
import java.net.URL
import java.util.Base64
import java.util.concurrent.CopyOnWriteArrayList

class RelayServerTest {

    @Before
    fun resetHub() {
        StreamHub.markDisconnected()
    }

    @After
    fun clearHub() {
        StreamHub.markDisconnected()
    }

    private fun freePort(): Int = ServerSocket(0).use { it.localPort }

    @Test
    fun servesHealthAndAssets() = runBlocking {
        val port = freePort()
        val assets = mapOf(
            "index.html" to "<!doctype html><html><body>VR Mic Player</body></html>".toByteArray(),
            "styles.css" to "body{color:white}".toByteArray(),
            "js/app.js" to "console.log('ok')".toByteArray(),
        )
        StreamHub.markInitializing(port, "ABC234", 0.8f, false, emptyList())
        val server = RelayServer(port, { assets[it] }, {}, "ABC234", "Test Quest")
        server.start()
        try {
            val health = httpGet(port, "/api/health")
            assertEquals(200, health.status)
            assertTrue(health.body.contains("\"embedded\":true"))
            assertTrue(health.headers["content-type"].orEmpty().startsWith("application/json"))

            val index = httpGet(port, "/")
            assertEquals(200, index.status)
            assertEquals("text/html; charset=utf-8", index.headers["content-type"])
            assertEquals("no-store", index.headers["cache-control"])
            assertTrue(index.body.contains("VR Mic Player"))

            val css = httpGet(port, "/styles.css")
            assertEquals(200, css.status)
            assertEquals("text/css; charset=utf-8", css.headers["content-type"])

            assertEquals(200, httpGet(port, "/js/app.js?v=1").status)
            assertEquals(404, httpGet(port, "/missing.js").status)
            assertEquals(403, httpGet(port, "/%2e%2e/secret.txt").status)
            assertEquals(405, request(port, "POST", "/api/health").status)
            assertTrue(server.isHealthy())
        } finally {
            server.stop()
        }
        assertFalse(server.isHealthy())
    }

    @Test
    fun rejectsWrongPairingCodeWithCloseCode4003() = runBlocking {
        val port = freePort()
        val server = RelayServer(port, { null }, {}, "ABC234", "Test Quest")
        server.start()
        try {
            val ws = openWebSocket(port, "role=controller&code=WRONG9")
            try {
                val errorFrame = ws.readFrame()!!
                assertEquals(OPCODE_TEXT, errorFrame.opcode)
                val error = JSONObject(String(errorFrame.payload))
                assertEquals("error", error.getString("type"))
                assertEquals("bad_code", error.getString("code"))

                val closeFrame = ws.readFrame()!!
                assertEquals(OPCODE_CLOSE, closeFrame.opcode)
                assertEquals(4003, closeCode(closeFrame.payload))
            } finally {
                ws.close()
            }
        } finally {
            server.stop()
        }
    }

    @Test
    fun pairsControllerAndRelaysAudioAndCommands() = runBlocking {
        val port = freePort()
        val code = "ABC234"
        val audio = CopyOnWriteArrayList<ByteArray>()
        StreamHub.markWaiting("127.0.0.1", port, code)
        val server = RelayServer(port, { null }, { audio.add(it) }, code, "Living Room Quest")
        server.start()
        try {
            val ws = openWebSocket(port, "role=controller&code=$code")
            val welcome = JSONObject(String(ws.readFrame()!!.payload))
            assertEquals("welcome", welcome.getString("type"))
            assertEquals(1, welcome.getInt("protocol"))
            assertEquals(code, welcome.getJSONObject("session").getString("code"))
            assertEquals("Living Room Quest", welcome.getJSONObject("session").getJSONObject("vr").getString("name"))
            awaitUntil { StreamHub.state.value.controllerConnected }

            ws.sendText("""{"type":"hello","name":"Test PC"}""")
            awaitUntil { StreamHub.state.value.controllerName == "Test PC" }

            ws.sendText("""{"type":"ping","t":42}""")
            val pong = JSONObject(String(ws.readFrame()!!.payload))
            assertEquals("pong", pong.getString("type"))
            assertEquals(42, pong.getInt("t"))

            val packet = ByteArray(PcmPacket.PACKET_BYTES)
            packet[3] = 7
            ws.sendBinary(packet)
            awaitUntil { audio.size == 1 }
            assertArrayEquals(packet, audio[0])

            ws.sendText("""{"type":"command","action":"volume","value":0.35}""")
            awaitUntil { kotlin.math.abs(StreamHub.state.value.volume - 0.35f) < 0.001f }

            ws.sendText("""{"type":"status","transport":"playing","track":"Test song","loop":true,"positionMs":1200,"durationMs":42000}""")
            awaitUntil { StreamHub.state.value.track == "Test song" && StreamHub.state.value.transport == "playing" }

            ws.sendText("""{"type":"soundboard","pads":[{"id":"pad1","label":"Airhorn","emoji":"📣","color":2,"kind":"builtin"}]}""")
            awaitUntil { StreamHub.state.value.pads.size == 1 && StreamHub.state.value.pads[0].label == "Airhorn" }

            assertTrue(server.sendCommand("pause"))
            val command = JSONObject(String(ws.readFrame()!!.payload))
            assertEquals("command", command.getString("type"))
            assertEquals("pause", command.getString("action"))

            // A new controller replaces the old one.
            val ws2 = openWebSocket(port, "role=controller&code=$code")
            try {
                val closeFrame = ws.readFrame()!!
                assertEquals(OPCODE_CLOSE, closeFrame.opcode)
                assertEquals(4001, closeCode(closeFrame.payload))

                val welcome2 = JSONObject(String(ws2.readFrame()!!.payload))
                assertEquals("welcome", welcome2.getString("type"))
                assertEquals(code, welcome2.getJSONObject("session").getString("code"))
                awaitUntil { StreamHub.state.value.phase == ServerPhase.CONNECTED }
            } finally {
                ws2.close()
                ws.close()
            }
            awaitUntil { StreamHub.state.value.phase == ServerPhase.WAITING }
        } finally {
            server.stop()
        }
    }

    @Test
    fun fragmentedTextAndClientCloseWork() = runBlocking {
        val port = freePort()
        val code = "XYZ789"
        StreamHub.markWaiting("127.0.0.1", port, code)
        val server = RelayServer(port, { null }, {}, code, "Test Quest")
        server.start()
        try {
            val ws = openWebSocket(port, "role=controller&code=$code")
            ws.readFrame() // welcome
            val json = """{"type":"hello","name":"Fragmented PC"}""".toByteArray()
            val first = json.copyOfRange(0, 10)
            val second = json.copyOfRange(10, json.size)
            ws.sendFrame(0x1, first, fin = false)
            ws.sendFrame(0x0, second, fin = true)
            awaitUntil { StreamHub.state.value.controllerName == "Fragmented PC" }

            ws.sendFrame(OPCODE_PING, "hi".toByteArray(), fin = true)
            val pong = ws.readFrame()!!
            assertEquals(OPCODE_PONG, pong.opcode)
            assertArrayEquals("hi".toByteArray(), pong.payload)

            ws.sendFrame(OPCODE_CLOSE, byteArrayOf(0x03, 0xE8.toByte()), fin = true)
            val closeFrame = ws.readFrame()!!
            assertEquals(OPCODE_CLOSE, closeFrame.opcode)
            assertEquals(1000, closeCode(closeFrame.payload))
            ws.close()
            awaitUntil { StreamHub.state.value.phase == ServerPhase.WAITING }
        } finally {
            server.stop()
        }
    }

    private suspend fun awaitUntil(timeoutMs: Long = 4000, condition: () -> Boolean) {
        val deadline = System.currentTimeMillis() + timeoutMs
        while (System.currentTimeMillis() < deadline) {
            if (condition()) return
            kotlinx.coroutines.delay(20)
        }
        assertTrue("Condition was not met in ${timeoutMs}ms", condition())
    }

    private data class HttpResult(val status: Int, val headers: Map<String, String>, val body: String)

    private fun httpGet(port: Int, path: String): HttpResult = request(port, "GET", path)

    private fun request(port: Int, method: String, path: String): HttpResult {
        val connection = URL("http://127.0.0.1:$port$path").openConnection(Proxy.NO_PROXY) as HttpURLConnection
        connection.requestMethod = method
        connection.connectTimeout = 3000
        connection.readTimeout = 3000
        connection.instanceFollowRedirects = false
        connection.useCaches = false
        try {
            val status = connection.responseCode
            val stream = if (status in 200..399) connection.inputStream else connection.errorStream
            val body = stream?.bufferedReader()?.use { it.readText() }.orEmpty()
            val headers = HashMap<String, String>()
            for ((name, values) in connection.headerFields) {
                if (name != null && values != null && values.isNotEmpty()) headers[name.lowercase()] = values.joinToString(", ")
            }
            return HttpResult(status, headers, body)
        } finally {
            connection.disconnect()
        }
    }

    private class Frame(val opcode: Int, val payload: ByteArray)

    private class TestWebSocket(
        private val socket: Socket,
        private val input: BufferedInputStream,
        private val output: OutputStream,
    ) : Closeable {
        fun readFrame(): Frame? {
            val header = ByteArray(2)
            if (!readFully(header, 2)) return null
            val opcode = header[0].toInt() and 0x0F
            var length = (header[1].toInt() and 0x7F).toLong()
            if (length == 126L) {
                val ext = ByteArray(2)
                if (!readFully(ext, 2)) return null
                length = ((ext[0].toLong() and 0xFF) shl 8) or (ext[1].toLong() and 0xFF)
            } else if (length == 127L) {
                val ext = ByteArray(8)
                if (!readFully(ext, 8)) return null
                var value = 0L
                for (byte in ext) value = (value shl 8) or (byte.toLong() and 0xFF)
                length = value
            }
            val payload = ByteArray(length.toInt())
            if (!readFully(payload, payload.size)) return null
            return Frame(opcode, payload)
        }

        fun sendText(text: String) = sendFrame(0x1, text.toByteArray())

        fun sendBinary(bytes: ByteArray) = sendFrame(0x2, bytes)

        fun sendFrame(opcode: Int, payload: ByteArray, fin: Boolean = true) {
            val mask = byteArrayOf(0x12, 0x34, 0x56, 0x78)
            val header = ByteArrayOutputStream()
            header.write((if (fin) 0x80 else 0x00) or (opcode and 0x0F))
            val size = payload.size
            when {
                size <= 125 -> header.write(0x80 or size)
                size <= 65535 -> {
                    header.write(0x80 or 126)
                    header.write((size shr 8) and 0xFF)
                    header.write(size and 0xFF)
                }
                else -> {
                    header.write(0x80 or 127)
                    for (shift in 56 downTo 0 step 8) header.write(((size.toLong() shr shift) and 0xFF).toInt())
                }
            }
            header.write(mask)
            val masked = ByteArray(size) { (payload[it].toInt() xor mask[it and 3].toInt()).toByte() }
            synchronized(output) {
                output.write(header.toByteArray())
                if (masked.isNotEmpty()) output.write(masked)
                output.flush()
            }
        }

        private fun readFully(buffer: ByteArray, length: Int): Boolean {
            var offset = 0
            while (offset < length) {
                val read = input.read(buffer, offset, length - offset)
                if (read < 0) return false
                offset += read
            }
            return true
        }

        override fun close() {
            runCatching { socket.close() }
        }
    }

    private fun openWebSocket(port: Int, query: String): TestWebSocket {
        val socket = Socket("127.0.0.1", port)
        socket.soTimeout = 4000
        socket.tcpNoDelay = true
        val output = socket.getOutputStream()
        val key = Base64.getEncoder().encodeToString("test-websocket-k".toByteArray())
        val handshake = "GET /ws?$query HTTP/1.1\r\n" +
            "Host: 127.0.0.1:$port\r\n" +
            "Upgrade: websocket\r\n" +
            "Connection: Upgrade\r\n" +
            "Sec-WebSocket-Key: $key\r\n" +
            "Sec-WebSocket-Version: 13\r\n\r\n"
        output.write(handshake.toByteArray(Charsets.US_ASCII))
        output.flush()
        val input = BufferedInputStream(socket.getInputStream())
        val head = readHttpHead(input)
        assertTrue("Expected 101, got: $head", head.startsWith("HTTP/1.1 101"))
        return TestWebSocket(socket, input, output)
    }

    private fun readHttpHead(input: InputStream): String {
        val bytes = ByteArrayOutputStream()
        var matched = 0
        while (bytes.size() < 8192) {
            val next = input.read()
            if (next < 0) break
            bytes.write(next)
            val c = next.toChar()
            matched = when {
                c == '\r' && (matched == 0 || matched == 2) -> matched + 1
                c == '\n' && (matched == 1 || matched == 3) -> matched + 1
                else -> 0
            }
            if (matched == 4) break
        }
        return String(bytes.toByteArray(), Charsets.ISO_8859_1)
    }

    private fun closeCode(payload: ByteArray): Int {
        if (payload.size < 2) return -1
        return ((payload[0].toInt() and 0xFF) shl 8) or (payload[1].toInt() and 0xFF)
    }

    companion object {
        private const val OPCODE_TEXT = 0x1
        private const val OPCODE_CLOSE = 0x8
        private const val OPCODE_PING = 0x9
        private const val OPCODE_PONG = 0xA
    }
}
