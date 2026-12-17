package com.vrmicplayer.app

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/** Everything the headset UI and the menu-bar notification need to show. */
data class UiState(
    val serverStarting: Boolean = true,
    val serverRunning: Boolean = false,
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
    val shareUrl: String
        get() = if (ip.isBlank() || code.isBlank()) "" else "http://$ip:$port/?code=$code"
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

    fun controllerRenamed(name: String) {
        _state.update { it.copy(controllerConnected = true, controllerName = name) }
    }

    fun connectionRemoved() {
        _state.update {
            it.copy(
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
