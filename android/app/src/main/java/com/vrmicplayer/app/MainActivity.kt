package com.vrmicplayer.app

import android.Manifest
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.pm.PackageManager
import android.content.res.ColorStateList
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.view.View
import android.view.WindowManager
import android.view.inputmethod.EditorInfo
import android.widget.EditText
import android.widget.ImageView
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import com.google.android.material.button.MaterialButton
import com.google.android.material.slider.Slider
import kotlinx.coroutines.launch
import kotlin.math.abs
import kotlin.math.roundToInt

class MainActivity : AppCompatActivity() {

    private lateinit var statusPill: TextView
    private lateinit var codeText: TextView
    private lateinit var codeUrl: TextView
    private lateinit var qrImage: ImageView
    private lateinit var controllerDot: View
    private lateinit var controllerText: TextView
    private lateinit var toggleServerButton: MaterialButton
    private lateinit var copyLinkButton: MaterialButton
    private lateinit var errorText: TextView
    private lateinit var trackText: TextView
    private lateinit var muteButton: MaterialButton
    private lateinit var volumeSlider: Slider
    private lateinit var volumeValue: TextView
    private lateinit var statsText: TextView
    private lateinit var portInput: EditText
    private lateinit var applyPortButton: MaterialButton
    private lateinit var newCodeButton: MaterialButton

    private var lastQrUrl = ""
    private var lastStatus: String = ""

    private val notificationPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // A VR 2D panel should stay awake while the user plays.
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        setContentView(R.layout.activity_main)
        bindViews()
        setupListeners()

        val prefs = getSharedPreferences("vrmic", Context.MODE_PRIVATE)
        portInput.setText(prefs.getInt("port", StreamHub.DEFAULT_PORT).toString())

        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                StreamHub.state.collect { state -> render(state) }
            }
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            notificationPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
        }

        StreamService.start(this)
    }

    private fun bindViews() {
        statusPill = findViewById(R.id.statusPill)
        codeText = findViewById(R.id.codeText)
        codeUrl = findViewById(R.id.codeUrl)
        qrImage = findViewById(R.id.qrImage)
        controllerDot = findViewById(R.id.controllerDot)
        controllerText = findViewById(R.id.controllerText)
        toggleServerButton = findViewById(R.id.toggleServerButton)
        copyLinkButton = findViewById(R.id.copyLinkButton)
        errorText = findViewById(R.id.errorText)
        trackText = findViewById(R.id.trackText)
        muteButton = findViewById(R.id.muteButton)
        volumeSlider = findViewById(R.id.volumeSlider)
        volumeValue = findViewById(R.id.volumeValue)
        statsText = findViewById(R.id.statsText)
        portInput = findViewById(R.id.portInput)
        applyPortButton = findViewById(R.id.applyPortButton)
        newCodeButton = findViewById(R.id.newCodeButton)
    }

    private fun setupListeners() {
        toggleServerButton.setOnClickListener {
            val state = StreamHub.state.value
            if (state.serverRunning || state.serverStarting) {
                StreamService.stop(this)
            } else {
                StreamService.start(this)
            }
        }

        copyLinkButton.setOnClickListener {
            val url = StreamHub.state.value.shareUrl
            if (url.isNotEmpty()) {
                val clipboard = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                clipboard.setPrimaryClip(ClipData.newPlainText("VR Mic Player link", url))
                toast("Controller link copied.")
            }
        }

        muteButton.setOnClickListener {
            StreamHub.toggleMute()
        }

        volumeSlider.addOnChangeListener { _, value, fromUser ->
            if (fromUser) StreamHub.setVolume(value / 100f)
        }

        applyPortButton.setOnClickListener {
            val port = portInput.text.toString().trim().toIntOrNull()
            if (port == null || port !in 1024..65535) {
                toast("Enter a port from 1024 to 65535.")
                portInput.requestFocus()
            } else {
                portInput.clearFocus()
                applyPortButton.isEnabled = false
                StreamService.setPort(this, port)
                toast("Restarting the server on port $port…")
            }
        }

        portInput.setOnEditorActionListener { _, actionId, _ ->
            if (actionId == EditorInfo.IME_ACTION_DONE) {
                applyPortButton.performClick()
                true
            } else {
                false
            }
        }

        newCodeButton.setOnClickListener {
            StreamService.newCode(this)
            toast("New pairing code made. Old links no longer work.")
        }
    }

    private fun render(state: UiState) {
        val status = when {
            state.error != null -> "Error"
            state.serverStarting -> "Starting…"
            state.serverRunning && state.controllerConnected -> "Controller connected"
            state.serverRunning -> "Waiting for controller"
            else -> "Sharing stopped"
        }
        if (status != lastStatus) {
            lastStatus = status
            statusPill.text = status
            val (background, foreground) = when {
                state.error != null -> Color.parseColor("#33FB7185") to Color.parseColor("#FFD0D8")
                state.serverStarting -> Color.parseColor("#33FBBF24") to Color.parseColor("#FDE5A7")
                state.serverRunning && state.controllerConnected -> Color.parseColor("#2E34D399") to Color.parseColor("#C9F8E3")
                state.serverRunning -> Color.parseColor("#227C5CFF") to Color.parseColor("#D9D0FF")
                else -> Color.parseColor("#22FFFFFF") to Color.parseColor("#C5CEDF")
            }
            statusPill.backgroundTintList = ColorStateList.valueOf(background)
            statusPill.setTextColor(foreground)
        }

        codeText.text = state.code.ifEmpty { "------" }

        val url = state.shareUrl
        codeUrl.text = when {
            url.isNotEmpty() -> url
            state.serverStarting -> "Waiting for a Wi-Fi address…"
            state.error != null -> "Server is not running. Check the message below."
            else -> "No Wi-Fi address found. Connect the headset to Wi-Fi, then start sharing."
        }
        copyLinkButton.isEnabled = url.isNotEmpty()

        if (url != lastQrUrl) {
            lastQrUrl = url
            if (url.isNotEmpty()) {
                qrImage.setImageBitmap(QrCode.create(url))
                qrImage.contentDescription = "Pairing QR code for $url"
            } else {
                qrImage.setImageDrawable(null)
                qrImage.contentDescription = "No pairing QR code yet"
            }
        }

        toggleServerButton.text = if (state.serverRunning || state.serverStarting) "Stop sharing" else "Start sharing"
        toggleServerButton.isEnabled = !state.serverStarting
        applyPortButton.isEnabled = !state.serverStarting

        controllerText.text = when {
            state.controllerConnected -> "Connected: ${state.controllerName ?: "Browser controller"}"
            state.serverRunning -> "Waiting for a controller…"
            state.serverStarting -> "Starting the server…"
            else -> "Sharing is stopped"
        }
        controllerDot.backgroundTintList = ColorStateList.valueOf(
            when {
                state.controllerConnected -> Color.parseColor("#34D399")
                state.serverRunning -> Color.parseColor("#FBBF24")
                else -> Color.parseColor("#8E99B0")
            },
        )

        errorText.text = state.error ?: ""
        errorText.visibility = if (state.error != null) View.VISIBLE else View.GONE

        val targetVolume = (state.volume * 100f).roundToInt().coerceIn(0, 100)
        if (abs(volumeSlider.value - targetVolume) >= 0.5f && !volumeSlider.isPressed) {
            volumeSlider.value = targetVolume.toFloat()
        }
        volumeValue.text = "$targetVolume%"
        muteButton.text = if (state.muted) "Unmute" else "Mute"

        trackText.text = when {
            state.track != null && state.active -> "Playing: ${state.track}"
            state.track != null -> "Last sound: ${state.track}"
            state.active -> "Soundboard audio is playing."
            else -> "No audio playing yet."
        }
        statsText.text = "${state.framesReceived} frames received · ${state.framesDropped} dropped"

        if (!portInput.hasFocus() && portInput.text.toString().toIntOrNull() != state.port) {
            portInput.setText(state.port.toString())
        }
    }

    private fun toast(message: String) {
        Toast.makeText(this, message, Toast.LENGTH_SHORT).show()
    }
}
