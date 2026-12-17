package com.vrmicplayer.app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.Network
import android.net.wifi.WifiManager
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.net.Inet4Address
import java.net.NetworkInterface
import java.util.Collections
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference

/**
 * Keeps the relay server and the monitor player alive while the user plays
 * another app. It runs as a mediaPlayback foreground service.
 *
 * Every server start has a hard timeout, a health check, and a watchdog state
 * update, so the UI can never stay on "Starting" forever.
 */
class StreamService : Service() {

    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val relayMutex = Mutex()
    private var relay: RelayServer? = null
    private var player: PcmPlayer? = null
    private var relayBusy = false
    private val currentCode = AtomicReference(Pairing.newCode())
    private var currentPort = StreamHub.DEFAULT_PORT
    private var deviceName = "VR headset"
    private var discovery: DiscoveryResponder? = null
    private var lastNotificationText = ""
    private lateinit var prefs: SharedPreferences
    private val startAttempt = AtomicLong(0)
    private var networkCallbackRegistered = false

    private val networkCallback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) {
            serviceScope.launch(Dispatchers.IO) {
                delay(250)
                refreshIpOnly()
            }
        }

        override fun onLost(network: Network) {
            serviceScope.launch(Dispatchers.IO) {
                delay(900)
                refreshIpOnly()
            }
        }
    }

    override fun onCreate() {
        super.onCreate()
        prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
        currentPort = prefs.getInt(KEY_PORT, StreamHub.DEFAULT_PORT).coerceIn(1024, 65535)
        deviceName = "${Build.MANUFACTURER} ${Build.MODEL}".trim().ifEmpty { "VR headset" }

        createNotificationChannel()
        startForegroundCompat("Initializing connection…")

        val savedVolume = prefs.getFloat(KEY_VOLUME, 0.8f).coerceIn(0f, 1f)
        val savedMuted = prefs.getBoolean(KEY_MUTED, false)
        val savedPads = runCatching { PadCodec.decodePads(prefs.getString(KEY_PADS, null)) }.getOrDefault(emptyList())
        StreamHub.markInitializing(
            port = currentPort,
            code = currentCode.get(),
            volume = savedVolume,
            muted = savedMuted,
            pads = savedPads,
        )

        val pcmPlayer = PcmPlayer(
            onStats = { frames, dropped, active -> StreamHub.updateStats(frames, dropped, active) },
            onError = { message -> StreamHub.setWarning("Audio warning: $message") },
        )
        pcmPlayer.setVolume(savedVolume)
        pcmPlayer.setMuted(savedMuted)
        player = pcmPlayer

        StreamHub.volumeListener = { value ->
            pcmPlayer.setVolume(value)
            prefs.edit().putFloat(KEY_VOLUME, value).apply()
        }
        StreamHub.muteListener = { value ->
            pcmPlayer.setMuted(value)
            prefs.edit().putBoolean(KEY_MUTED, value).apply()
        }

        serviceScope.launch(Dispatchers.IO) { restartRelay(currentPort) }

        // Wi-Fi addresses can change while the service runs. Refresh the link quickly.
        serviceScope.launch(Dispatchers.IO) {
            while (isActive) {
                delay(IP_REFRESH_MS)
                refreshIpOnly()
            }
        }

        serviceScope.launch {
            StreamHub.state.collectLatest { state -> updateNotification(notificationText(state)) }
        }

        registerNetworkCallback()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> serviceScope.launch(Dispatchers.IO) { stopRelay() }
            ACTION_START -> serviceScope.launch(Dispatchers.IO) {
                if (!relayBusy && relay == null) restartRelay(currentPort)
            }
            ACTION_REFRESH -> serviceScope.launch(Dispatchers.IO) {
                if (!relayBusy) refreshConnection()
            }
            ACTION_DISCONNECT -> relay?.disconnectController()
            ACTION_COMMAND -> {
                val action = intent.getStringExtra(EXTRA_ACTION)
                if (!action.isNullOrBlank()) {
                    relay?.sendCommand(
                        action = action,
                        padId = intent.getStringExtra(EXTRA_PAD_ID),
                        loop = if (intent.hasExtra(EXTRA_LOOP)) intent.getBooleanExtra(EXTRA_LOOP, false) else null,
                    )
                }
            }
            ACTION_NEW_CODE -> {
                val newCode = Pairing.newCode()
                currentCode.set(newCode)
                val currentRelay = relay
                if (currentRelay != null) {
                    currentRelay.updateCode(newCode)
                    StreamHub.update {
                        it.copy(code = newCode, controllerConnected = false, controllerName = null)
                    }
                } else {
                    StreamHub.update { it.copy(code = newCode) }
                }
            }
            ACTION_SET_PORT -> {
                val requested = intent.getIntExtra(EXTRA_PORT, currentPort)
                if (requested in 1024..65535) {
                    currentPort = requested
                    prefs.edit().putInt(KEY_PORT, requested).apply()
                    serviceScope.launch(Dispatchers.IO) { restartRelay(requested) }
                }
            }
        }
        return START_STICKY
    }

    private suspend fun restartRelay(port: Int) {
        relayMutex.withLock {
            relayBusy = true
            val attempt = startAttempt.incrementAndGet()
            // Watchdog: even if something unexpected blocks a lower layer, the UI gets a real error.
            serviceScope.launch {
                delay(START_WATCHDOG_MS)
                if (startAttempt.get() == attempt && StreamHub.state.value.serverStarting) {
                    StreamHub.markFailed(
                        "The server did not finish starting in time. Tap Try again or Refresh info. " +
                            "If it still fails, open Settings and choose a different port.",
                    )
                }
            }
            val previous = relay
            relay = null
            stopDiscovery()
            try {
                runCatching { previous?.stop() }
                StreamHub.markStarting(port, currentCode.get())
                val pcmPlayer = player ?: throw IllegalStateException("The audio player is not ready.")

                val assets = applicationContext.assets
                val assetLoader = { path: String ->
                    runCatching { assets.open(path).use { it.readBytes() } }.getOrNull()
                }
                // If the chosen port is busy, try the next 9 ports so one busy port cannot block the app.
                var newRelay: RelayServer? = null
                var activePort = port
                var lastError: Throwable? = null
                val lastCandidate = minOf(port + 9, 65535)
                for (candidate in port..lastCandidate) {
                    val attemptRelay = RelayServer(
                        port = candidate,
                        assetLoader = assetLoader,
                        onAudioFrame = { packet -> pcmPlayer.submit(packet) },
                        initialCode = currentCode.get(),
                        deviceName = deviceName,
                        onPadsChanged = { pads ->
                            prefs.edit().putString(KEY_PADS, PadCodec.encodePads(pads)).apply()
                        },
                    )
                    try {
                        attemptRelay.start()
                        newRelay = attemptRelay
                        activePort = candidate
                        break
                    } catch (error: Throwable) {
                        lastError = error
                        if (!isPortBusy(error) || candidate == lastCandidate) throw error
                    }
                }
                val started = newRelay ?: throw (lastError ?: IllegalStateException("Port $port is not available."))
                try {
                    if (startAttempt.get() != attempt) {
                        runCatching { started.stop() }
                        return@withLock
                    }
                    if (activePort != port) {
                        currentPort = activePort
                        prefs.edit().putInt(KEY_PORT, activePort).apply()
                    }
                    relay = started
                    startDiscovery()
                    val ip = withTimeoutOrNull(IP_TIMEOUT_MS) {
                        withContext(Dispatchers.IO) { findLocalIpv4() }
                    } ?: ""
                    if (startAttempt.get() != attempt) {
                        if (relay === started) relay = null
                        stopDiscovery()
                        runCatching { started.stop() }
                        return@withLock
                    }
                    StreamHub.markWaiting(ip = ip, port = activePort, code = started.code)
                } catch (cancelled: CancellationException) {
                    if (relay === newRelay) relay = null
                    stopDiscovery()
                    runCatching { newRelay.stop() }
                    throw cancelled
                } catch (error: Throwable) {
                    if (relay === started) relay = null
                    stopDiscovery()
                    runCatching { started.stop() }
                    StreamHub.markFailed(serverErrorMessage(activePort, error))
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Throwable) {
                StreamHub.markFailed(serverErrorMessage(port, error))
            } finally {
                relayBusy = false
            }
        }
    }

    private fun isPortBusy(error: Throwable): Boolean {
        val raw = error.message?.trim().orEmpty()
        return raw.contains("EADDRINUSE", true) || raw.contains("Address already in use", true)
    }

    private fun serverErrorMessage(port: Int, error: Throwable): String {
        val raw = error.message?.trim().orEmpty()
        val reason = when {
            raw.contains("EADDRINUSE", true) ||
                raw.contains("Address already in use", true) ->
                "Port $port is already in use by another app."
            raw.contains("EACCES", true) || raw.contains("Permission denied", true) ->
                "Android blocked the server from using port $port."
            raw.contains("did not answer", true) || raw.contains("No response after", true) ->
                raw
            raw.isNotEmpty() -> "The server could not start on port $port: $raw"
            else -> "The server could not start on port $port."
        }
        return "$reason Tap Try again. If it fails again, open Settings and choose another port (1024 to 65535)."
    }

    private suspend fun stopRelay() {
        relayMutex.withLock {
            relayBusy = true
            startAttempt.incrementAndGet()
            val previous = relay
            relay = null
            stopDiscovery()
            try {
                runCatching { previous?.stop() }
                StreamHub.connectionRemoved()
                StreamHub.markDisconnected()
            } finally {
                relayBusy = false
            }
        }
    }

    /** Re-check the Wi-Fi address and confirm the server still answers. Restarts it when needed. */
    private suspend fun refreshConnection() {
        val current = relay
        if (current == null) {
            restartRelay(currentPort)
            return
        }
        val ip = withTimeoutOrNull(IP_TIMEOUT_MS) {
            withContext(Dispatchers.IO) { findLocalIpv4() }
        } ?: ""
        if (ip.isNotEmpty() && ip != StreamHub.state.value.ip) StreamHub.setIp(ip)
        if (current.isHealthy()) {
            if (ip.isEmpty()) StreamHub.setIp("")
            return
        }
        restartRelay(currentPort)
    }

    private suspend fun refreshIpOnly() {
        if (relayBusy || relay == null) return
        val state = StreamHub.state.value
        if (!state.serverRunning) return
        val ip = withTimeoutOrNull(IP_TIMEOUT_MS) {
            withContext(Dispatchers.IO) { findLocalIpv4() }
        } ?: ""
        if (ip != state.ip) StreamHub.setIp(ip)
    }

    private fun registerNetworkCallback() {
        if (networkCallbackRegistered) return
        try {
            val manager = getSystemService(ConnectivityManager::class.java) ?: return
            manager.registerDefaultNetworkCallback(networkCallback)
            networkCallbackRegistered = true
        } catch (_: Throwable) {
            // The periodic refresh loop still handles Wi-Fi changes.
        }
    }

    private fun unregisterNetworkCallback() {
        if (!networkCallbackRegistered) return
        networkCallbackRegistered = false
        runCatching {
            getSystemService(ConnectivityManager::class.java)?.unregisterNetworkCallback(networkCallback)
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun startDiscovery() {
        stopDiscovery()
        val responder = DiscoveryResponder({ deviceName }, { currentPort })
        responder.start(applicationContext)
        discovery = responder
    }

    private fun stopDiscovery() {
        runCatching { discovery?.stop() }
        discovery = null
    }

    override fun onDestroy() {
        unregisterNetworkCallback()
        StreamHub.volumeListener = null
        StreamHub.muteListener = null
        startAttempt.incrementAndGet()
        stopDiscovery()
        val currentRelay = relay
        relay = null
        runBlocking {
            withTimeoutOrNull(1200) { runCatching { currentRelay?.stop() } }
        }
        player?.stop()
        player = null
        serviceScope.cancel()
        StreamHub.connectionRemoved()
        StreamHub.markDisconnected()
        super.onDestroy()
    }

    // ---------- Notification ----------

    private fun notificationText(state: UiState): String = when (state.phase) {
        ServerPhase.INITIALIZING -> "Initializing connection…"
        ServerPhase.STARTING -> "Starting server on port ${state.port}…"
        ServerPhase.WAITING -> if (state.code.isBlank()) "Waiting for connection" else "Waiting for connection · Code ${state.code}"
        ServerPhase.CONNECTED -> "Connected: ${state.controllerName ?: "controller"} · Code ${state.code}"
        ServerPhase.DISCONNECTED -> "Disconnected · Pairing stopped"
        ServerPhase.FAILED -> "Connection failed: ${state.error?.take(90) ?: "Check the app"}"
    }

    private fun createNotificationChannel() {
        val manager = getSystemService(NotificationManager::class.java)
        if (manager.getNotificationChannel(CHANNEL_ID) == null) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                getString(R.string.notification_channel_name),
                NotificationManager.IMPORTANCE_LOW,
            ).apply {
                description = getString(R.string.notification_channel_description)
                setShowBadge(false)
            }
            manager.createNotificationChannel(channel)
        }
    }

    private fun buildNotification(text: String): Notification {
        val intent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val pendingIntent = PendingIntent.getActivity(
            this,
            0,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_audio)
            .setContentTitle("VR Mic Player")
            .setContentText(text)
            .setContentIntent(pendingIntent)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build()
    }

    private fun startForegroundCompat(text: String) {
        lastNotificationText = text
        val notification = buildNotification(text)
        ServiceCompat.startForeground(
            this,
            NOTIFICATION_ID,
            notification,
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK else 0,
        )
    }

    private fun updateNotification(text: String) {
        if (text == lastNotificationText) return
        lastNotificationText = text
        runCatching {
            val manager = getSystemService(NotificationManager::class.java)
            manager.notify(NOTIFICATION_ID, buildNotification(text))
        }
    }

    // ---------- Wi-Fi address ----------

    private fun findLocalIpv4(): String {
        return try {
            val fromInterfaces = ipv4FromInterfaces()
            if (fromInterfaces.isNotEmpty()) return fromInterfaces
            val fromConnectivity = ipv4FromConnectivityManager()
            if (fromConnectivity.isNotEmpty()) return fromConnectivity
            wifiIpv4() ?: ""
        } catch (_: Throwable) {
            ""
        }
    }

    private fun ipv4FromInterfaces(): String {
        val interfaces = Collections.list(NetworkInterface.getNetworkInterfaces())
            .filter { it.isUp && !it.isLoopback }
            .sortedBy { nif ->
                val name = nif.name.lowercase()
                when {
                    name.startsWith("wlan") -> 0
                    name.startsWith("eth") -> 1
                    name.startsWith("rmnet") || name.startsWith("tun") || name.startsWith("ppp") -> 3
                    else -> 2
                }
            }
        var fallback = ""
        for (nif in interfaces) {
            for (address in Collections.list(nif.inetAddresses)) {
                if (address is Inet4Address && !address.isLoopbackAddress && !address.isLinkLocalAddress) {
                    val host = address.hostAddress ?: continue
                    if (isPrivateIpv4(host)) return host
                    if (fallback.isEmpty()) fallback = host
                }
            }
        }
        return fallback
    }

    private fun ipv4FromConnectivityManager(): String {
        return try {
            val manager = getSystemService(ConnectivityManager::class.java) ?: return ""
            val network = manager.activeNetwork ?: return ""
            val properties = manager.getLinkProperties(network) ?: return ""
            var fallback = ""
            for (linkAddress in properties.linkAddresses) {
                val address = linkAddress.address as? Inet4Address ?: continue
                if (address.isLoopbackAddress || address.isLinkLocalAddress) continue
                val host = address.hostAddress ?: continue
                if (isPrivateIpv4(host)) return host
                if (fallback.isEmpty()) fallback = host
            }
            fallback
        } catch (_: Throwable) {
            ""
        }
    }

    private fun isPrivateIpv4(host: String): Boolean {
        if (host.startsWith("192.168.") || host.startsWith("10.")) return true
        val second = host.split('.').getOrNull(1)?.toIntOrNull() ?: return false
        return host.startsWith("172.") && second in 16..31
    }

    @Suppress("DEPRECATION")
    private fun wifiIpv4(): String? {
        return try {
            val wifi = applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager ?: return null
            val ip = wifi.connectionInfo?.ipAddress ?: return null
            if (ip == 0) return null
            val bytes = byteArrayOf(
                (ip and 0xFF).toByte(),
                ((ip shr 8) and 0xFF).toByte(),
                ((ip shr 16) and 0xFF).toByte(),
                ((ip shr 24) and 0xFF).toByte(),
            )
            bytes.joinToString(".") { (it.toInt() and 0xFF).toString() }
        } catch (_: Throwable) {
            null
        }
    }

    companion object {
        const val ACTION_START = "com.vrmicplayer.app.action.START"
        const val ACTION_STOP = "com.vrmicplayer.app.action.STOP"
        const val ACTION_REFRESH = "com.vrmicplayer.app.action.REFRESH"
        const val ACTION_NEW_CODE = "com.vrmicplayer.app.action.NEW_CODE"
        const val ACTION_SET_PORT = "com.vrmicplayer.app.action.SET_PORT"
        const val ACTION_DISCONNECT = "com.vrmicplayer.app.action.DISCONNECT"
        const val ACTION_COMMAND = "com.vrmicplayer.app.action.COMMAND"
        const val EXTRA_PORT = "port"
        const val EXTRA_ACTION = "actionName"
        const val EXTRA_PAD_ID = "padId"
        const val EXTRA_LOOP = "loopValue"
        private const val CHANNEL_ID = "vrmic_stream"
        private const val NOTIFICATION_ID = 1001
        private const val PREFS_NAME = "vrmic"
        private const val KEY_PORT = "port"
        private const val KEY_VOLUME = "volume"
        private const val KEY_MUTED = "muted"
        private const val KEY_PADS = "pads"
        private const val IP_REFRESH_MS = 3_000L
        private const val IP_TIMEOUT_MS = 2_500L
        private const val START_WATCHDOG_MS = 12_000L

        fun start(context: Context) {
            val intent = Intent(context, StreamService::class.java).setAction(ACTION_START)
            ContextCompat.startForegroundService(context, intent)
        }

        fun stop(context: Context) {
            val intent = Intent(context, StreamService::class.java).setAction(ACTION_STOP)
            ContextCompat.startForegroundService(context, intent)
        }

        fun refresh(context: Context) {
            val intent = Intent(context, StreamService::class.java).setAction(ACTION_REFRESH)
            ContextCompat.startForegroundService(context, intent)
        }

        fun newCode(context: Context) {
            val intent = Intent(context, StreamService::class.java).setAction(ACTION_NEW_CODE)
            ContextCompat.startForegroundService(context, intent)
        }

        fun setPort(context: Context, port: Int) {
            val intent = Intent(context, StreamService::class.java)
                .setAction(ACTION_SET_PORT)
                .putExtra(EXTRA_PORT, port)
            ContextCompat.startForegroundService(context, intent)
        }

        fun disconnectController(context: Context) {
            val intent = Intent(context, StreamService::class.java).setAction(ACTION_DISCONNECT)
            ContextCompat.startForegroundService(context, intent)
        }

        fun sendCommand(context: Context, action: String, padId: String? = null, loop: Boolean? = null) {
            val intent = Intent(context, StreamService::class.java)
                .setAction(ACTION_COMMAND)
                .putExtra(EXTRA_ACTION, action)
            if (padId != null) intent.putExtra(EXTRA_PAD_ID, padId)
            if (loop != null) intent.putExtra(EXTRA_LOOP, loop)
            ContextCompat.startForegroundService(context, intent)
        }
    }
}
