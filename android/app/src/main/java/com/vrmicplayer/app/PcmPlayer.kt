package com.vrmicplayer.app

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import android.os.SystemClock
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.util.concurrent.atomic.AtomicLong

/**
 * Low-latency monitor player. Receives 20 ms PCM packets from the controller
 * and writes them to a streaming AudioTrack. The queue is tiny on purpose:
 * a late packet is dropped instead of adding delay.
 *
 * This outputs through the headset's normal media path. It is not a virtual
 * microphone; see README.md, "Microphone routing".
 */
class PcmPlayer(
    private val onStats: (frames: Long, dropped: Long, active: Boolean) -> Unit,
    private val onError: (String) -> Unit,
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val queue = Channel<ByteArray>(capacity = 3)
    private val received = AtomicLong(0)
    private val dropped = AtomicLong(0)

    @Volatile
    private var volume = 0.8f

    @Volatile
    private var muted = false

    @Volatile
    private var running = false

    @Volatile
    private var lastFrameAt = 0L

    @Volatile
    private var track: AudioTrack? = null

    private val playerJob = scope.launch { playLoop() }

    private val statsJob = scope.launch {
        while (isActive) {
            delay(250)
            val active = running && SystemClock.elapsedRealtime() - lastFrameAt < 650L
            onStats(received.get(), dropped.get(), active)
        }
    }

    fun submit(packet: ByteArray) {
        if (!PcmPacket.isValid(packet)) return
        val result = queue.trySend(packet)
        if (result.isFailure) dropped.incrementAndGet()
    }

    fun setVolume(value: Float) {
        volume = value.coerceIn(0f, 1f)
        applyVolume()
    }

    fun setMuted(value: Boolean) {
        muted = value
        applyVolume()
    }

    private fun effectiveGain(): Float = if (muted) 0f else volume

    private fun applyVolume() {
        val current = track ?: return
        runCatching { current.setVolume(effectiveGain()) }
    }

    private suspend fun playLoop() {
        try {
            val minBuffer = AudioTrack.getMinBufferSize(
                PcmPacket.SAMPLE_RATE,
                AudioFormat.CHANNEL_OUT_STEREO,
                AudioFormat.ENCODING_PCM_16BIT,
            )
            // Two packets (40 ms) keeps latency low while covering normal Wi-Fi jitter.
            val bufferBytes = maxOf(if (minBuffer > 0) minBuffer else PcmPacket.PAYLOAD_BYTES, PcmPacket.PAYLOAD_BYTES * 2)

            val attributes = AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_MEDIA)
                .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                .build()
            val format = AudioFormat.Builder()
                .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                .setSampleRate(PcmPacket.SAMPLE_RATE)
                .setChannelMask(AudioFormat.CHANNEL_OUT_STEREO)
                .build()

            val audioTrack = AudioTrack.Builder()
                .setAudioAttributes(attributes)
                .setAudioFormat(format)
                .setBufferSizeInBytes(bufferBytes)
                .setTransferMode(AudioTrack.MODE_STREAM)
                .setPerformanceMode(AudioTrack.PERFORMANCE_MODE_LOW_LATENCY)
                .build()

            track = audioTrack
            audioTrack.setVolume(effectiveGain())
            audioTrack.play()
            running = true

            for (packet in queue) {
                val offset = PcmPacket.HEADER_BYTES
                val length = packet.size - offset
                var writtenTotal = 0
                while (writtenTotal < length) {
                    val written = audioTrack.write(packet, offset + writtenTotal, length - writtenTotal, AudioTrack.WRITE_BLOCKING)
                    if (written <= 0) break
                    writtenTotal += written
                }
                received.incrementAndGet()
                lastFrameAt = SystemClock.elapsedRealtime()
            }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Throwable) {
            running = false
            onError("Audio output failed: ${error.message ?: "unknown error"}")
        }
    }

    fun stop() {
        running = false
        queue.close()
        scope.cancel()
        val current = track
        track = null
        runCatching {
            current?.pause()
            current?.flush()
            current?.release()
        }
    }
}
