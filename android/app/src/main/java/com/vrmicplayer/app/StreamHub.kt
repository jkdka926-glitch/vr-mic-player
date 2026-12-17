package com.vrmicplayer.app

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/** Real connection phases shown in the UI. No "starting" phase can stay forever without an error. */
enum class ServerPhase(val label: String, val pill: String) {
    INITIALIZING("Initializing", "Initializing"),
    STARTING("Starting server…", "Starting…"),
    WAITING("Waiting for connection", "Waiting"),
    CONNECTED("Connected", "Connected"),
    DISCONNECTED("Disconnected", "Stopped"),
    FAILED("Connection failed", "Failed"),
}

/** Everything the headset UI and the notification need to show. */
data class UiState(
    val phase: ServerPhase = ServerPhase.INITIALIZING,
    val ip: String = "",
    val port: Int = StreamHub.DEFAULT_PORT,
    val code: String = "",
    val controllerConnected: Boolean = false,
    val controllerName: String? = null,
    val volume: Float = 0.8f,
    val muted: Boolean = false,
    val framesReceived: Long = 0L,
    val framesDropped: Long = 0L,
    val active: Boolean = false,
    val transport: String = "stopped",
    val track: String? = null,
    val loop: Boolean = false,
    val positionMs: Long = 0L,
    val durationMs: Long = 0L,
    val pads: List<VrPad> = emptyList(),
    val error: String? = null,
) {
    val serverStarting: Boolean
        get() = phase == ServerPhase.INITIALIZING || phase == ServerPhase.STARTING

    val serverRunning: Boolean
        get() = phase == ServerPhase.WAITING || phase == ServerPhase.CONNECTED

    val shareUrl: String
        get() = if (serverRunning && ip.isNotBlank() && code.isNotBlank()) {
            "http://$ip:$port/?code=$code"
        } else {
            ""
        }
}

/**
 * Single source of truth shared by the Activity, the foreground service,
 * the relay server and the audio player. All updates are thread-safe.
 */
object StreamHub {
    const val DEFAULT_PORT = 8765

    private val _state = MutableStateFlow(UiState())
    val state: StateFlow<UiState> = _state.asStateFlow()

    @Volatile
    var volumeListener: ((Float) -> Unit)? = null

    @Volatile
    var muteListener: ((Boolean) -> Unit)? = null

    fun update(transform: (UiState) -> UiState) {
        _state.update(transform)
    }

    fun setVolume(value: Float) {
        val clean = value.coerceIn(0f, 1f)
        _state.update { if (it.volume == clean) it else it.copy(volume = clean) }
        volumeListener?.invoke(clean)
    }

    fun setMuted(value: Boolean) {
        if (_state.value.muted == value) return
        _state.update { it.copy(muted = value) }
        muteListener?.invoke(value)
    }

    fun toggleMute() = setMuted(!_state.value.muted)

    fun markInitializing(
        port: Int,
        code: String,
        volume: Float,
        muted: Boolean,
        pads: List<VrPad>,
    ) {
        _state.update {
            it.copy(
                phase = ServerPhase.INITIALIZING,
                ip = "",
                port = port,
                code = code,
                controllerConnected = false,
                controllerName = null,
                volume = volume,
                muted = muted,
                framesReceived = 0L,
                framesDropped = 0L,
                active = false,
                transport = "stopped",
                track = null,
                loop = false,
                positionMs = 0L,
                durationMs = 0L,
                pads = pads,
                error = null,
            )
        }
    }

    fun markStarting(port: Int, code: String) {
        _state.update {
            it.copy(
                phase = ServerPhase.STARTING,
                ip = "",
                port = port,
                code = code,
                controllerConnected = false,
                controllerName = null,
                framesReceived = 0L,
                framesDropped = 0L,
                active = false,
                transport = "stopped",
                track = null,
                loop = false,
                positionMs = 0L,
                durationMs = 0L,
                error = null,
            )
        }
    }

    fun markWaiting(ip: String, port: Int, code: String) {
        _state.update {
            it.copy(
                phase = ServerPhase.WAITING,
                ip = ip,
                port = port,
                code = code,
                controllerConnected = false,
                controllerName = null,
                error = null,
            )
        }
    }

    fun markDisconnected() {
        _state.update {
            it.copy(
                phase = ServerPhase.DISCONNECTED,
                ip = "",
                controllerConnected = false,
                controllerName = null,
                active = false,
                transport = "stopped",
                track = null,
                loop = false,
                positionMs = 0L,
                durationMs = 0L,
                error = null,
            )
        }
    }

    fun markFailed(message: String) {
        _state.update {
            it.copy(
                phase = ServerPhase.FAILED,
                ip = "",
                controllerConnected = false,
                controllerName = null,
                active = false,
                transport = "stopped",
                track = null,
                loop = false,
                positionMs = 0L,
                durationMs = 0L,
                error = message,
            )
        }
    }

    /** Refresh only the Wi-Fi address of a running server. */
    fun setIp(ip: String) {
        _state.update {
            if (it.serverRunning && it.ip != ip) it.copy(ip = ip) else it
        }
    }

    /** A non-fatal problem such as audio output failing after the server started. */
    fun setWarning(message: String?) {
        _state.update {
            if (it.phase == ServerPhase.FAILED) it else it.copy(error = message)
        }
    }

    fun controllerRenamed(name: String) {
        _state.update {
            it.copy(
                phase = ServerPhase.CONNECTED,
                controllerConnected = true,
                controllerName = name,
            )
        }
    }

    fun connectionRemoved() {
        _state.update { current ->
            val nextPhase = if (current.phase == ServerPhase.CONNECTED) ServerPhase.WAITING else current.phase
            current.copy(
                phase = nextPhase,
                controllerConnected = false,
                controllerName = null,
                active = false,
                transport = "stopped",
                track = null,
                loop = false,
                positionMs = 0L,
                durationMs = 0L,
            )
        }
    }

    fun updateStats(frames: Long, dropped: Long, active: Boolean) {
        _state.update {
            if (it.framesReceived == frames && it.framesDropped == dropped && it.active == active) it
            else it.copy(framesReceived = frames, framesDropped = dropped, active = active)
        }
    }
}
