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
import java.util.concurrent.atomic.AtomicReference

/**
 * Keeps the relay server and the monitor player alive while the user plays
 * another app. It runs as a mediaPlayback foreground service.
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

    override fun onCreate() {
        super.onCreate()
        prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
        currentPort = prefs.getInt(KEY_PORT, StreamHub.DEFAULT_PORT).coerceIn(1024, 65535)
        deviceName = "${Build.MANUFACTURER} ${Build.MODEL}".trim().ifEmpty { "VR headset" }

        createNotificationChannel()
        startForegroundCompat("Starting the audio server…")

        val savedVolume = prefs.getFloat(KEY_VOLUME, 0.8f).coerceIn(0f, 1f)
        val savedMuted = prefs.getBoolean(KEY_MUTED, false)
        StreamHub.update {
            it.copy(
                serverStarting = true,
                serverRunning = false,
                ip = "",
                port = currentPort,
                code = "",
                volume = savedVolume,
                muted = savedMuted,
                framesReceived = 0,
                framesDropped = 0,
                active = false,
                pads = PadCodec.decodePads(prefs.getString(KEY_PADS, null)),
                error = null,
            )
        }

        val pcmPlayer = PcmPlayer(
            onStats = { frames, dropped, active -> StreamHub.updateStats(frames, dropped, active) },
            onError = { message -> StreamHub.update { it.copy(error = message) } },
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

        serviceScope.launch { restartRelay(currentPort) }

        // Wi-Fi addresses can change while the service runs. Refresh the pairing link.
        serviceScope.launch {
            while (isActive) {
                delay(5_000)
                if (!relayBusy && relay != null) {
                    val refreshed = withContext(Dispatchers.IO) { findLocalIpv4() }
                    if (refreshed.isNotEmpty() && refreshed != StreamHub.state.value.ip) {
                        StreamHub.update { it.copy(ip = refreshed) }
                    }
                }
            }
        }

        serviceScope.launch {
            StreamHub.state.collectLatest { state ->
                val text = when {
                    state.error != null -> "Server error: ${state.error}"
                    state.serverStarting -> "Starting the audio server…"
                    !state.serverRunning -> "Sharing is stopped"
                    state.controllerConnected -> "Streaming from ${state.controllerName ?: "controller"} · Code ${state.code}"
                    else -> "Waiting for a controller · Code ${state.code}"
                }
                updateNotification(text)
            }
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> serviceScope.launch { stopRelay() }
            ACTION_START -> serviceScope.launch {
                if (!relayBusy && relay == null) restartRelay(currentPort)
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
                    StreamHub.update { it.copy(code = newCode, controllerConnected = false, controllerName = null) }
                } else {
                    StreamHub.update { it.copy(code = newCode) }
                }
            }
            ACTION_SET_PORT -> {
                val requested = intent.getIntExtra(EXTRA_PORT, currentPort)
                if (requested in 1024..65535) {
                    currentPort = requested
                    prefs.edit().putInt(KEY_PORT, requested).apply()
                    serviceScope.launch { restartRelay(requested) }
                }
            }
        }
        return START_STICKY
    }

    private suspend fun restartRelay(port: Int) {
        relayMutex.withLock {
            relayBusy = true
            val previous = relay
            relay = null
            stopDiscovery()
            try {
                runCatching { previous?.stop() }
                StreamHub.connectionRemoved()
                StreamHub.update {
                    it.copy(
                        serverStarting = true,
                        serverRunning = false,
                        ip = "",
                        port = port,
                        code = currentCode.get(),
                        error = null,
                    )
                }
                val pcmPlayer = player
                if (pcmPlayer == null) {
                    StreamHub.update { it.copy(serverStarting = false, error = "Audio player is not ready.") }
                    return@withLock
                }
                val newRelay = RelayServer(
                    context = applicationContext,
                    player = pcmPlayer,
                    port = port,
                    initialCode = currentCode.get(),
                    deviceName = deviceName,
                    onPadsChanged = { pads ->
                        prefs.edit().putString(KEY_PADS, PadCodec.encodePads(pads)).apply()
                    },
                )
                try {
                    newRelay.start()
                    relay = newRelay
                    startDiscovery()
                    val ip = withContext(Dispatchers.IO) { findLocalIpv4() }
                    StreamHub.update {
                        it.copy(
                            serverStarting = false,
                            serverRunning = true,
                            ip = ip,
                            port = port,
                            code = newRelay.code,
                            error = null,
                        )
                    }
                } catch (cancelled: CancellationException) {
                    runCatching { newRelay.stop() }
                    throw cancelled
                } catch (error: Throwable) {
                    runCatching { newRelay.stop() }
                    StreamHub.update {
                        it.copy(
                            serverStarting = false,
                            serverRunning = false,
                            ip = "",
                            port = port,
                            code = currentCode.get(),
                            error = "Could not start the server on port $port. ${error.message ?: "The port may be in use."}",
                        )
                    }
                }
            } finally {
                relayBusy = false
            }
        }
    }

    private suspend fun stopRelay() {
        relayMutex.withLock {
            relayBusy = true
            val previous = relay
            relay = null
            stopDiscovery()
            try {
                runCatching { previous?.stop() }
                StreamHub.connectionRemoved()
                StreamHub.update {
                    it.copy(
                        serverStarting = false,
                        serverRunning = false,
                        ip = "",
                        code = currentCode.get(),
                        error = null,
                    )
                }
            } finally {
                relayBusy = false
            }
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
        StreamHub.volumeListener = null
        StreamHub.muteListener = null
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
        StreamHub.update {
            it.copy(serverRunning = false, serverStarting = false, ip = "", controllerConnected = false, controllerName = null)
        }
        super.onDestroy()
    }

    // ---------- Notification ----------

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
        val manager = getSystemService(NotificationManager::class.java)
        manager.notify(NOTIFICATION_ID, buildNotification(text))
    }

    // ---------- Wi-Fi address ----------

    private fun findLocalIpv4(): String {
        return try {
            val interfaces = Collections.list(NetworkInterface.getNetworkInterfaces())
                .filter { it.isUp && !it.isLoopback }
                .sortedBy { nif ->
                    when {
                        nif.name.startsWith("wlan") -> 0
                        nif.name.startsWith("eth") -> 1
                        else -> 2
                    }
                }
            var fallback = ""
            for (nif in interfaces) {
                val addresses = Collections.list(nif.inetAddresses)
                // On Android, Wi-Fi is usually handled by the Wi-Fi stack, not NetworkInterface,
                // so this list can be empty on some builds. The fallback below covers that case.
                for (address in addresses) {
                    if (address is Inet4Address && !address.isLoopbackAddress && !address.isLinkLocalAddress) {
                        val host = address.hostAddress ?: continue
                        if (host.startsWith("192.168.") || host.startsWith("10.") || isPrivate172(host)) return host
                        if (fallback.isEmpty()) fallback = host
                    }
                }
            }
            if (fallback.isNotEmpty()) return fallback
            wifiIpv4() ?: ""
        } catch (_: Throwable) {
            ""
        }
    }

    private fun isPrivate172(host: String): Boolean {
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

        fun start(context: Context) {
            val intent = Intent(context, StreamService::class.java).setAction(ACTION_START)
            ContextCompat.startForegroundService(context, intent)
        }

        fun stop(context: Context) {
            val intent = Intent(context, StreamService::class.java).setAction(ACTION_STOP)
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
