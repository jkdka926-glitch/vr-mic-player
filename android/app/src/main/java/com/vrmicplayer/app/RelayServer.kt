package com.vrmicplayer.app

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedOutputStream
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.io.OutputStream
import java.net.HttpURLConnection
import java.net.InetSocketAddress
import java.net.Proxy
import java.net.ServerSocket
import java.net.Socket
import java.net.URL
import java.security.MessageDigest
import java.util.Base64
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference

/**
 * Embedded HTTP + WebSocket server. It serves the controller web app from
 * the asset loader (/web in the repository), accepts one paired controller,
 * receives PCM audio from it and passes the packets to [onAudioFrame].
 *
 * This uses only standard java.net sockets, so it has no Ktor/SLF4J runtime
 * and no desktop-only Java API calls. Protocol matches server/relay.js and
 * web/js/app.js.
 */
class RelayServer(
    private val port: Int,
    private val assetLoader: (String) -> ByteArray?,
    private val onAudioFrame: (ByteArray) -> Unit,
    initialCode: String,
    private val deviceName: String,
    private val onPadsChanged: (List<VrPad>) -> Unit = {},
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val controller = AtomicReference<ControllerConnection?>(null)
    private val connectionIds = AtomicLong(0)

    @Volatile
    private var serverSocket: ServerSocket? = null

    @Volatile
    private var acceptThread: Thread? = null

    @Volatile
    private var running = false

    @Volatile
    var code: String = initialCode
        private set

    suspend fun start() = withContext(Dispatchers.IO) {
        if (running) return@withContext
        val socket = ServerSocket()
        try {
            socket.reuseAddress = true
            socket.bind(InetSocketAddress("0.0.0.0", port), 64)
        } catch (error: Throwable) {
            runCatching { socket.close() }
            throw error
        }
        serverSocket = socket
        running = true
        try {
            acceptThread = Thread({ acceptLoop(socket) }, "vrmic-http-accept").apply {
                isDaemon = true
                start()
            }
        } catch (error: Throwable) {
            running = false
            serverSocket = null
            runCatching { socket.close() }
            throw error
        }
    }

    /** Check the loopback health endpoint. Returns true only when the server answers. */
    fun isHealthy(): Boolean {
        if (!running) return false
        val deadline = System.currentTimeMillis() + HEALTH_TIMEOUT_MS
        while (System.currentTimeMillis() < deadline) {
            var connection: HttpURLConnection? = null
            try {
                connection = URL("http://127.0.0.1:$port/api/health").openConnection(Proxy.NO_PROXY) as HttpURLConnection
                connection.connectTimeout = 600
                connection.readTimeout = 600
                connection.useCaches = false
                if (connection.responseCode == 200) {
                    val body = connection.inputStream.bufferedReader().use { it.readText() }
                    if (body.contains("\"embedded\":true")) return true
                }
            } catch (_: Throwable) {
                // Retry until the deadline.
            } finally {
                runCatching { connection?.disconnect() }
            }
            if (System.currentTimeMillis() < deadline) runCatching { Thread.sleep(100) }
        }
        return false
    }

    suspend fun stop() = withContext(Dispatchers.IO) {
        running = false
        val socket = serverSocket
        serverSocket = null
        runCatching { socket?.close() }
        acceptThread?.interrupt()
        acceptThread = null
        val current = controller.getAndSet(null)
        if (current != null) {
            withTimeoutOrNull(500) { runCatching { current.close(4002, "Server stopped") } }
        }
        StreamHub.connectionRemoved()
        scope.cancel()
    }

    /** Make a new pairing code and drop the old controller. */
    fun updateCode(newCode: String) {
        code = newCode
        closeController(4002, "Pairing code changed")
    }

    /** Drop the active controller (the headset's Disconnect action or Stop sharing). */
    fun disconnectController() {
        closeController(4002, "Disconnected by headset")
    }

    /**
     * Send a remote-control action from the headset to the paired browser.
     * Returns false when no controller is connected.
     */
    fun sendCommand(action: String, padId: String? = null, loop: Boolean? = null): Boolean {
        val connection = controller.get() ?: return false
        val message = JSONObject().put("type", "command").put("action", action)
        if (padId != null) message.put("padId", padId.take(64))
        if (loop != null) message.put("value", loop)
        scope.launch { connection.sendText(message.toString()) }
        return true
    }

    private fun closeController(closeCode: Short, reason: String) {
        val current = controller.getAndSet(null) ?: return
        scope.launch { withTimeoutOrNull(500) { runCatching { current.close(closeCode, reason) } } }
        StreamHub.connectionRemoved()
    }

    // ---------- Accept loop and HTTP ----------

    private fun acceptLoop(socket: ServerSocket) {
        while (running) {
            val client = try {
                socket.accept()
            } catch (_: Throwable) {
                if (running) {
                    runCatching { Thread.sleep(40) }
                    continue
                }
                break
            }
            if (!running) {
                runCatching { client.close() }
                break
            }
            try {
                Thread({ handleClient(client) }, "vrmic-http-${connectionIds.incrementAndGet()}").apply {
                    isDaemon = true
                    start()
                }
            } catch (_: Throwable) {
                runCatching { client.close() }
            }
        }
    }

    private data class HttpRequest(
        val method: String,
        val target: String,
        val headers: Map<String, String>,
    )

    private fun handleClient(client: Socket) {
        try {
            client.tcpNoDelay = true
            val input = client.getInputStream()
            val output = BufferedOutputStream(client.getOutputStream())
            val request = readRequest(input, client) ?: return
            val separator = request.target.indexOf('?')
            val rawPath = if (separator >= 0) request.target.substring(0, separator) else request.target
            val rawQuery = if (separator >= 0) request.target.substring(separator + 1) else ""
            val path = percentDecode(rawPath)
            val headers = request.headers
            val wantsWebSocket = (headers["upgrade"]?.contains("websocket", ignoreCase = true) == true) &&
                (headers["connection"]?.contains("upgrade", ignoreCase = true) == true)
            val method = request.method.uppercase()

            if (wantsWebSocket) {
                if (method != "GET" || path != "/ws") {
                    respondHttp(output, 404, "Not Found", "text/plain; charset=utf-8", "Not found".toByteArray(), method != "HEAD", true)
                    return
                }
                val key = headers["sec-websocket-key"]?.trim().orEmpty()
                if (key.isEmpty()) {
                    respondHttp(output, 400, "Bad Request", "text/plain; charset=utf-8", "Bad WebSocket request".toByteArray(), true, true)
                    return
                }
                val accept = Base64.getEncoder().encodeToString(
                    MessageDigest.getInstance("SHA-1").digest((key + WS_GUID).toByteArray(Charsets.US_ASCII)),
                )
                val handshake = "HTTP/1.1 101 Switching Protocols\r\n" +
                    "Upgrade: websocket\r\n" +
                    "Connection: Upgrade\r\n" +
                    "Sec-WebSocket-Accept: $accept\r\n\r\n"
                output.write(handshake.toByteArray(Charsets.US_ASCII))
                output.flush()
                handleWebSocket(client, input, output, parseQuery(rawQuery))
                return
            }

            if (method != "GET" && method != "HEAD") {
                respondHttp(
                    output, 405, "Method Not Allowed", "text/plain; charset=utf-8", "Method not allowed".toByteArray(),
                    true, true, mapOf("Allow" to "GET, HEAD"),
                )
                return
            }
            val includeBody = method != "HEAD"
            if (path == "/api/health") {
                respondHttp(output, 200, "OK", "application/json; charset=utf-8", healthJson().toByteArray(Charsets.UTF_8), includeBody, true)
                return
            }
            val assetPath = path.trimStart('/').ifEmpty { "index.html" }
            val segments = assetPath.split('/')
            if (path.contains('\\') || path.contains('\u0000') || segments.any { it == ".." || it == "." || it.isEmpty() }) {
                respondHttp(output, 403, "Forbidden", "text/plain; charset=utf-8", "Forbidden".toByteArray(), includeBody, true)
                return
            }
            val bytes = runCatching { assetLoader(assetPath) }.getOrNull()
            if (bytes == null) {
                respondHttp(output, 404, "Not Found", "text/plain; charset=utf-8", "Not found".toByteArray(), includeBody, true)
                return
            }
            val noStore = assetPath.endsWith(".html") || assetPath.endsWith(".js") || assetPath.endsWith(".css")
            respondHttp(output, 200, "OK", contentTypeFor(assetPath), bytes, includeBody, noStore)
        } catch (_: Throwable) {
            // A broken client must never stop the server.
        } finally {
            runCatching { client.close() }
        }
    }

    private fun readRequest(input: InputStream, client: Socket): HttpRequest? {
        client.soTimeout = REQUEST_TIMEOUT_MS
        val bytes = ByteArrayOutputStream(1024)
        var state = 0
        while (bytes.size() < MAX_HEADER_BYTES) {
            val next = input.read()
            if (next < 0) return null
            bytes.write(next)
            state = when {
                next == '\r'.code && (state == 0 || state == 2) -> state + 1
                next == '\n'.code && (state == 1 || state == 3) -> state + 1
                next == '\r'.code && state == 1 -> 1
                else -> 0
            }
            if (state == 4) break
        }
        if (state != 4) return null
        val text = String(bytes.toByteArray(), Charsets.ISO_8859_1)
        val lines = text.split("\r\n")
        val requestLine = lines.firstOrNull()?.trim().orEmpty()
        val parts = requestLine.split(' ')
        if (parts.size < 3) return null
        val headers = HashMap<String, String>()
        for (line in lines.drop(1)) {
            if (line.isEmpty()) break
            val colon = line.indexOf(':')
            if (colon <= 0) continue
            val name = line.substring(0, colon).trim().lowercase()
            val value = line.substring(colon + 1).trim()
            headers[name] = headers[name]?.let { "$it, $value" } ?: value
        }
        return HttpRequest(parts[0], parts[1], headers)
    }

    private fun respondHttp(
        output: OutputStream,
        status: Int,
        statusText: String,
        contentType: String,
        body: ByteArray,
        includeBody: Boolean,
        noStore: Boolean,
        extraHeaders: Map<String, String> = emptyMap(),
    ) {
        val head = StringBuilder()
        head.append("HTTP/1.1 ").append(status).append(' ').append(statusText).append("\r\n")
        head.append("Content-Type: ").append(contentType).append("\r\n")
        head.append("Content-Length: ").append(body.size).append("\r\n")
        head.append("Cache-Control: ").append(if (noStore) "no-store" else "public, max-age=3600").append("\r\n")
        head.append("X-Content-Type-Options: nosniff\r\n")
        head.append("Referrer-Policy: no-referrer\r\n")
        for ((name, value) in extraHeaders) head.append(name).append(": ").append(value).append("\r\n")
        head.append("Connection: close\r\n\r\n")
        output.write(head.toString().toByteArray(Charsets.US_ASCII))
        if (includeBody && body.isNotEmpty()) output.write(body)
        output.flush()
    }

    private fun healthJson(): String =
        """{"ok":true,"service":"vr-mic-player-embedded","protocol":1,"embedded":true,"discoveryPort":${DiscoveryProtocol.PORT}}"""

    private fun contentTypeFor(path: String): String = when (path.substringAfterLast('.', "").lowercase()) {
        "html" -> "text/html; charset=utf-8"
        "js", "mjs" -> "text/javascript; charset=utf-8"
        "css" -> "text/css; charset=utf-8"
        "json" -> "application/json; charset=utf-8"
        "svg" -> "image/svg+xml"
        "png" -> "image/png"
        "jpg", "jpeg" -> "image/jpeg"
        "ico" -> "image/x-icon"
        "wav" -> "audio/wav"
        "mp3" -> "audio/mpeg"
        "ogg" -> "audio/ogg"
        "webmanifest" -> "application/json; charset=utf-8"
        else -> "application/octet-stream"
    }

    private fun parseQuery(raw: String): Map<String, String> {
        if (raw.isEmpty()) return emptyMap()
        val result = HashMap<String, String>()
        for (part in raw.split('&')) {
            if (part.isEmpty()) continue
            val key = percentDecode(part.substringBefore('=')).replace('+', ' ')
            val value = percentDecode(part.substringAfter('=', "")).replace('+', ' ')
            result[key] = value
        }
        return result
    }

    private fun percentDecode(value: String): String {
        if ('%' !in value) return value
        val out = ByteArrayOutputStream(value.length)
        var i = 0
        while (i < value.length) {
            val c = value[i]
            if (c == '%' && i + 2 < value.length) {
                val hex = value.substring(i + 1, i + 3).toIntOrNull(16)
                if (hex != null) {
                    out.write(hex)
                    i += 3
                    continue
                }
            }
            if (c.code < 0x80) out.write(c.code) else out.write(c.toString().toByteArray(Charsets.UTF_8))
            i++
        }
        return String(out.toByteArray(), Charsets.UTF_8)
    }

    // ---------- WebSocket ----------

    private inner class ControllerConnection(
        val id: Long,
        private val socket: Socket,
        private val output: OutputStream,
    ) {
        private val writeLock = Any()

        @Volatile
        private var closed = false

        fun sendText(text: String) {
            synchronized(writeLock) { writeLocked(OPCODE_TEXT, text.toByteArray(Charsets.UTF_8)) }
        }

        fun sendPong(payload: ByteArray) {
            synchronized(writeLock) { writeLocked(OPCODE_PONG, payload) }
        }

        fun close(closeCode: Short, reason: String) {
            val reasonBytes = reason.toByteArray(Charsets.UTF_8)
            val trimmed = if (reasonBytes.size > 123) reasonBytes.copyOf(123) else reasonBytes
            val payload = ByteArray(2 + trimmed.size)
            payload[0] = ((closeCode.toInt() shr 8) and 0xFF).toByte()
            payload[1] = (closeCode.toInt() and 0xFF).toByte()
            System.arraycopy(trimmed, 0, payload, 2, trimmed.size)
            synchronized(writeLock) {
                if (closed) return
                writeLocked(OPCODE_CLOSE, payload)
                closed = true
            }
            runCatching { socket.close() }
        }

        fun markClosed() {
            closed = true
        }

        private fun writeLocked(opcode: Int, payload: ByteArray) {
            if (closed) return
            try {
                val header = ByteArrayOutputStream(10)
                header.write(0x80 or (opcode and 0x0F))
                val size = payload.size
                when {
                    size <= 125 -> header.write(size)
                    size <= 65535 -> {
                        header.write(126)
                        header.write((size shr 8) and 0xFF)
                        header.write(size and 0xFF)
                    }
                    else -> {
                        header.write(127)
                        for (shift in 56 downTo 0 step 8) header.write(((size.toLong() shr shift) and 0xFF).toInt())
                    }
                }
                output.write(header.toByteArray())
                if (payload.isNotEmpty()) output.write(payload)
                output.flush()
            } catch (_: Throwable) {
                closed = true
            }
        }
    }

    private fun handleWebSocket(
        client: Socket,
        input: InputStream,
        output: OutputStream,
        query: Map<String, String>,
    ) {
        client.soTimeout = 0
        val connection = ControllerConnection(connectionIds.incrementAndGet(), client, output)
        val role = query["role"] ?: "controller"
        val suppliedCode = query["code"]
        if (role != "controller" || !Pairing.matches(code, suppliedCode)) {
            val errorCode = if (role != "controller") "bad_role" else "bad_code"
            val message = if (role != "controller") "Only browser controllers can connect." else "Invalid pairing code."
            val error = JSONObject().put("type", "error").put("code", errorCode).put("message", message).toString()
            connection.sendText(error)
            connection.close(4003, "Invalid pairing code")
            return
        }

        val previous = controller.getAndSet(connection)
        if (previous != null) previous.close(4001, "Replaced by a new controller")
        connection.sendText(welcomeJson())
        StreamHub.controllerRenamed("Browser controller")

        try {
            val header = ByteArray(2)
            var fragmentOpcode = -1
            var fragments: ByteArrayOutputStream? = null
            frameLoop@ while (true) {
                if (!readFully(input, header, 2)) break
                val b0 = header[0].toInt() and 0xFF
                val b1 = header[1].toInt() and 0xFF
                val fin = (b0 and 0x80) != 0
                if ((b0 and 0x70) != 0) {
                    connection.close(1002, "Unsupported extension")
                    break
                }
                val opcode = b0 and 0x0F
                val masked = (b1 and 0x80) != 0
                var length = (b1 and 0x7F).toLong()
                if (length == 126L) {
                    val ext = ByteArray(2)
                    if (!readFully(input, ext, 2)) break
                    length = ((ext[0].toLong() and 0xFF) shl 8) or (ext[1].toLong() and 0xFF)
                } else if (length == 127L) {
                    val ext = ByteArray(8)
                    if (!readFully(input, ext, 8)) break
                    var value = 0L
                    for (byte in ext) value = (value shl 8) or (byte.toLong() and 0xFF)
                    length = value
                }
                val isControl = opcode >= 0x8
                if (isControl && (length > 125 || !fin)) {
                    connection.close(1002, "Bad control frame")
                    break
                }
                if (!masked) {
                    connection.close(1002, "Client frames must be masked")
                    break
                }
                if (length < 0 || length > MAX_FRAME_BYTES) {
                    connection.close(1009, "Frame too large")
                    break
                }
                val mask = ByteArray(4)
                if (!readFully(input, mask, 4)) break
                val payload = ByteArray(length.toInt())
                if (!readFully(input, payload, payload.size)) break
                for (i in payload.indices) payload[i] = (payload[i].toInt() xor mask[i and 3].toInt()).toByte()

                when (opcode) {
                    OPCODE_CLOSE -> {
                        val closeCode = if (payload.size >= 2) {
                            (((payload[0].toInt() and 0xFF) shl 8) or (payload[1].toInt() and 0xFF)).toShort()
                        } else {
                            1000.toShort()
                        }
                        val answerCode = if (closeCode == 1005.toShort() || closeCode == 1006.toShort() || closeCode == 1015.toShort()) {
                            1000.toShort()
                        } else {
                            closeCode
                        }
                        connection.close(answerCode, "")
                        break@frameLoop
                    }
                    OPCODE_PING -> connection.sendPong(payload)
                    OPCODE_PONG -> Unit
                    OPCODE_TEXT, OPCODE_BINARY -> {
                        if (fragmentOpcode != -1) {
                            connection.close(1002, "Bad fragment")
                            break@frameLoop
                        }
                        if (fin) {
                            deliver(opcode, payload, connection)
                        } else {
                            fragmentOpcode = opcode
                            fragments = ByteArrayOutputStream().also { it.write(payload) }
                        }
                    }
                    OPCODE_CONTINUATION -> {
                        val current = fragments
                        if (fragmentOpcode == -1 || current == null) {
                            connection.close(1002, "Bad continuation")
                            break@frameLoop
                        }
                        if (current.size().toLong() + payload.size > MAX_MESSAGE_BYTES) {
                            connection.close(1009, "Message too large")
                            break@frameLoop
                        }
                        current.write(payload)
                        if (fin) {
                            val message = current.toByteArray()
                            val messageOpcode = fragmentOpcode
                            fragmentOpcode = -1
                            fragments = null
                            deliver(messageOpcode, message, connection)
                        }
                    }
                    else -> {
                        connection.close(1002, "Unknown opcode")
                        break@frameLoop
                    }
                }
            }
        } catch (_: Throwable) {
            // Socket dropped; the finally block updates the shared state.
        } finally {
            connection.markClosed()
            if (controller.compareAndSet(connection, null)) StreamHub.connectionRemoved()
            runCatching { client.close() }
        }
    }

    private fun deliver(opcode: Int, payload: ByteArray, connection: ControllerConnection) {
        if (controller.get() !== connection) return
        if (opcode == OPCODE_TEXT) {
            handleControllerText(connection, String(payload, Charsets.UTF_8))
        } else {
            onAudioFrame(payload)
        }
    }

    private fun readFully(input: InputStream, buffer: ByteArray, length: Int): Boolean {
        var offset = 0
        while (offset < length) {
            val read = input.read(buffer, offset, length - offset)
            if (read < 0) return false
            offset += read
        }
        return true
    }

    private fun welcomeJson(): String {
        val snapshot = StreamHub.state.value
        val vr = JSONObject().put("name", deviceName).put("connected", true)
        val session = JSONObject().put("code", code).put("vr", vr)
        val state = JSONObject()
            .put("volume", snapshot.volume.toDouble())
            .put("muted", snapshot.muted)
            .put("transport", snapshot.transport)
            .put("track", snapshot.track ?: JSONObject.NULL)
            .put("loop", snapshot.loop)
            .put("positionMs", snapshot.positionMs)
            .put("durationMs", snapshot.durationMs)
        return JSONObject()
            .put("type", "welcome")
            .put("protocol", 1)
            .put("session", session)
            .put("state", state)
            .toString()
    }

    private fun handleControllerText(connection: ControllerConnection, text: String) {
        if (controller.get() !== connection) return
        val message = try {
            JSONObject(text)
        } catch (_: Throwable) {
            return
        }
        when (message.optString("type")) {
            "hello" -> {
                val name = message.optString("name").trim().take(80).ifEmpty { "Browser controller" }
                if (controller.get() === connection) StreamHub.controllerRenamed(name)
            }
            "command" -> when (message.optString("action")) {
                "volume" -> {
                    val value = message.optDouble("value", Double.NaN)
                    if (!value.isNaN()) StreamHub.setVolume(value.toFloat())
                }
                "mute" -> StreamHub.setMuted(message.optBoolean("value", false))
            }
            "status" -> {
                val transport = message.optString("transport").takeIf { it == "playing" || it == "paused" || it == "stopped" } ?: "stopped"
                val track = if (message.isNull("track")) null else message.optString("track").take(200).ifEmpty { null }
                val loop = message.optBoolean("loop", false)
                val positionMs = message.optDouble("positionMs", 0.0).takeIf { it.isFinite() }?.toLong()?.coerceAtLeast(0L) ?: 0L
                val durationMs = message.optDouble("durationMs", 0.0).takeIf { it.isFinite() }?.toLong()?.coerceAtLeast(0L) ?: 0L
                StreamHub.update {
                    it.copy(
                        transport = transport,
                        track = track,
                        loop = loop,
                        positionMs = positionMs,
                        durationMs = durationMs,
                    )
                }
            }
            "soundboard" -> {
                val rawPads: JSONArray = message.optJSONArray("pads") ?: JSONArray()
                val pads = PadCodec.parsePads(rawPads)
                StreamHub.update { it.copy(pads = pads) }
                runCatching { onPadsChanged(pads) }
            }
            "ping" -> {
                val pong = JSONObject().put("type", "pong")
                if (message.has("t")) pong.put("t", message.opt("t"))
                connection.sendText(pong.toString())
            }
        }
    }

    companion object {
        private const val WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
        private const val OPCODE_CONTINUATION = 0x0
        private const val OPCODE_TEXT = 0x1
        private const val OPCODE_BINARY = 0x2
        private const val OPCODE_CLOSE = 0x8
        private const val OPCODE_PING = 0x9
        private const val OPCODE_PONG = 0xA
        private const val MAX_HEADER_BYTES = 16 * 1024
        private const val MAX_FRAME_BYTES = 256 * 1024
        private const val MAX_MESSAGE_BYTES = 1024 * 1024
        private const val REQUEST_TIMEOUT_MS = 8000
        private const val HEALTH_TIMEOUT_MS = 1500L
    }
}
