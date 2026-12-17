package com.vrmicplayer.app

import android.content.Context
import android.content.res.AssetManager
import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.server.application.Application
import io.ktor.server.application.ApplicationCall
import io.ktor.server.application.call
import io.ktor.server.application.install
import io.ktor.server.cio.CIO
import io.ktor.server.engine.ApplicationEngine
import io.ktor.server.engine.embeddedServer
import io.ktor.server.request.uri
import io.ktor.server.response.header
import io.ktor.server.response.respondBytes
import io.ktor.server.response.respondText
import io.ktor.server.routing.get
import io.ktor.server.routing.routing
import io.ktor.server.websocket.DefaultWebSocketServerSession
import io.ktor.server.websocket.WebSockets
import io.ktor.server.websocket.webSocket
import io.ktor.websocket.CloseReason
import io.ktor.websocket.Frame
import io.ktor.websocket.close
import io.ktor.websocket.readText
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference

/**
 * Embedded HTTP + WebSocket server. It serves the controller web app from
 * assets (/web in the repository), accepts one paired controller, receives
 * PCM audio from it and passes the packets to [PcmPlayer].
 *
 * Protocol matches server/relay.js and web/js/app.js.
 */
class RelayServer(
    context: Context,
    private val player: PcmPlayer,
    private val port: Int,
    initialCode: String,
    private val deviceName: String,
    private val onPadsChanged: (List<VrPad>) -> Unit = {},
) {
    private val assets: AssetManager = context.applicationContext.assets
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val controller = AtomicReference<ControllerConnection?>(null)
    private val connectionIds = AtomicLong(0)
    private var engine: ApplicationEngine? = null

    @Volatile
    var code: String = initialCode
        private set

    suspend fun start() = withContext(Dispatchers.IO) {
        val server = embeddedServer(CIO, port = port, host = "0.0.0.0") { module() }
        val failure = AtomicReference<Throwable?>(null)
        val ready = CountDownLatch(1)
        val starter = Thread({
            try {
                server.start(wait = false)
            } catch (error: Throwable) {
                failure.set(error)
            } finally {
                ready.countDown()
            }
        }, "vrmic-server-start").apply {
            isDaemon = true
            start()
        }
        if (!ready.await(START_TIMEOUT_MS, TimeUnit.MILLISECONDS)) {
            runCatching { server.stop(0L, 0L) }
            throw IllegalStateException(
                "No response after ${START_TIMEOUT_MS / 1000} seconds. The port may be blocked or busy.",
            )
        }
        failure.get()?.let { throw it }
        if (!awaitHealthy()) {
            runCatching { server.stop(100L, 300L) }
            throw IllegalStateException("The server started but its health check did not answer on port $port.")
        }
        engine = server
    }

    fun isHealthy(): Boolean = awaitHealthy()

    private fun awaitHealthy(): Boolean {
        val deadline = System.currentTimeMillis() + HEALTH_TIMEOUT_MS
        while (System.currentTimeMillis() < deadline) {
            var connection: HttpURLConnection? = null
            try {
                connection = URL("http://127.0.0.1:$port/api/health").openConnection() as HttpURLConnection
                connection.connectTimeout = 1200
                connection.readTimeout = 1200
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
            runCatching { Thread.sleep(120) }
        }
        return false
    }

    suspend fun stop() = withContext(Dispatchers.IO) {
        val current = controller.getAndSet(null)
        if (current != null) {
            withTimeoutOrNull(500) { runCatching { current.close(4002, "Server stopped") } }
        }
        StreamHub.connectionRemoved()
        val server = engine
        engine = null
        if (server != null) {
            runCatching { server.stop(100L, 400L) }
        }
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

    private inner class ControllerConnection(val id: Long, private val session: DefaultWebSocketServerSession) {
        private val sendMutex = Mutex()

        suspend fun sendText(text: String) {
            sendMutex.withLock {
                runCatching { session.send(Frame.Text(text)) }
            }
        }

        suspend fun close(closeCode: Short, reason: String) {
            runCatching { session.close(CloseReason(closeCode, reason)) }
        }
    }

    private fun Application.module() {
        install(WebSockets) {
            pingPeriodMillis = 15_000
            timeoutMillis = 30_000
            maxFrameSize = 64L * 1024
            masking = false
        }
        routing {
            get("/api/health") {
                call.respondText(
                    """{"ok":true,"service":"vr-mic-player-embedded","protocol":1,"embedded":true,"discoveryPort":${DiscoveryProtocol.PORT}}""",
                    ContentType.Application.Json,
                )
            }
            webSocket("/ws") { handleSocket() }
            get("/") { serveAsset(call, "index.html") }
            get("/{path...}") {
                val path = call.parameters.getAll("path")?.joinToString("/") ?: ""
                serveAsset(call, path)
            }
        }
    }

    private suspend fun serveAsset(call: ApplicationCall, rawPath: String) {
        val path = rawPath.trimStart('/').ifEmpty { "index.html" }
        val segments = path.split('/')
        if (path.contains('\\') || path.contains('\u0000') || segments.any { it == ".." || it == "." }) {
            call.respondText("Forbidden", status = HttpStatusCode.Forbidden)
            return
        }
        val bytes = try {
            assets.open(path).use { it.readBytes() }
        } catch (error: IOException) {
            null
        }
        if (bytes == null) {
            call.respondText("Not found", status = HttpStatusCode.NotFound)
            return
        }
        val noStore = path.endsWith(".html") || path.endsWith(".js") || path.endsWith(".css")
        call.response.header(HttpHeaders.CacheControl, if (noStore) "no-store" else "public, max-age=3600")
        call.response.header("X-Content-Type-Options", "nosniff")
        call.response.header("Referrer-Policy", "no-referrer")
        call.respondBytes(bytes, contentTypeFor(path), HttpStatusCode.OK)
    }

    private fun contentTypeFor(path: String): ContentType = when (path.substringAfterLast('.', "").lowercase()) {
        "html" -> ContentType.Text.Html.withParameter("charset", "utf-8")
        "js", "mjs" -> ContentType.Text.JavaScript.withParameter("charset", "utf-8")
        "css" -> ContentType.Text.CSS.withParameter("charset", "utf-8")
        "json" -> ContentType.Application.Json.withParameter("charset", "utf-8")
        "svg" -> ContentType.Image.SVG
        "png" -> ContentType.Image.PNG
        "jpg", "jpeg" -> ContentType.Image.JPEG
        "ico" -> ContentType.Image.XIcon
        "wav" -> ContentType("audio", "wav")
        "mp3" -> ContentType("audio", "mpeg")
        "ogg" -> ContentType("audio", "ogg")
        "webmanifest" -> ContentType.Application.Json
        else -> ContentType.Application.OctetStream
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

    private suspend fun DefaultWebSocketServerSession.handleSocket() {
        val role = call.request.queryParameters["role"] ?: "controller"
        val suppliedCode = call.request.queryParameters["code"]
        if (role != "controller" || !Pairing.matches(code, suppliedCode)) {
            val errorCode = if (role != "controller") "bad_role" else "bad_code"
            val message = if (role != "controller") "Only browser controllers can connect." else "Invalid pairing code."
            val error = JSONObject().put("type", "error").put("code", errorCode).put("message", message).toString()
            runCatching { send(Frame.Text(error)) }
            runCatching { close(CloseReason(4003, "Invalid pairing code")) }
            return
        }

        val connection = ControllerConnection(connectionIds.incrementAndGet(), this)
        val previous = controller.getAndSet(connection)
        if (previous != null) {
            scope.launch { withTimeoutOrNull(500) { runCatching { previous.close(4001, "Replaced by a new controller") } } }
        }
        connection.sendText(welcomeJson())
        StreamHub.controllerRenamed("Browser controller")

        try {
            for (frame in incoming) {
                if (controller.get() !== connection) continue
                when (frame) {
                    is Frame.Text -> handleControllerText(connection, frame.readText())
                    is Frame.Binary -> player.submit(frame.data)
                    else -> Unit
                }
            }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Throwable) {
            // Socket dropped; the finally block updates the shared state.
        } finally {
            if (controller.compareAndSet(connection, null)) StreamHub.connectionRemoved()
        }
    }

    private suspend fun handleControllerText(connection: ControllerConnection, text: String) {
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
        private const val START_TIMEOUT_MS = 7000L
        private const val HEALTH_TIMEOUT_MS = 2500L
    }
}
