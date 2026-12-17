package com.vrmicplayer.app

import android.content.Context
import android.net.wifi.WifiManager
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetSocketAddress
import java.net.SocketTimeoutException

/**
 * Answers local-network discovery requests from the PC controller page.
 * Runs only while the pairing server is running.
 */
class DiscoveryResponder(
    private val nameProvider: () -> String,
    private val portProvider: () -> Int,
) {
    private var socket: DatagramSocket? = null
    private var thread: Thread? = null
    private var multicastLock: WifiManager.MulticastLock? = null

    @Volatile
    private var running = false

    fun start(context: Context) {
        if (running) return
        running = true
        try {
            val wifi = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
            multicastLock = wifi?.createMulticastLock("vrmic_discovery")?.apply {
                setReferenceCounted(false)
                runCatching { acquire() }
            }
            val udp = DatagramSocket(null).apply {
                reuseAddress = true
                broadcast = true
                bind(InetSocketAddress(DiscoveryProtocol.PORT))
                soTimeout = 1000
            }
            socket = udp
            thread = Thread({ listen(udp) }, "vrmic-discovery").apply {
                isDaemon = true
                start()
            }
        } catch (_: Throwable) {
            stop()
        }
    }

    private fun listen(udp: DatagramSocket) {
        val buffer = ByteArray(512)
        while (running) {
            try {
                val packet = DatagramPacket(buffer, buffer.size)
                udp.receive(packet)
                val text = String(packet.data, packet.offset, packet.length, Charsets.UTF_8)
                if (!DiscoveryProtocol.isRequest(text)) continue
                val payload = DiscoveryProtocol.reply(nameProvider(), portProvider()).toByteArray(Charsets.UTF_8)
                udp.send(DatagramPacket(payload, payload.size, packet.address, packet.port))
            } catch (_: SocketTimeoutException) {
                // Check the running flag and keep waiting.
            } catch (_: Throwable) {
                if (running) {
                    runCatching { Thread.sleep(250) }
                }
            }
        }
    }

    fun stop() {
        running = false
        runCatching { socket?.close() }
        socket = null
        thread?.interrupt()
        thread = null
        runCatching { multicastLock?.release() }
        multicastLock = null
    }
}
