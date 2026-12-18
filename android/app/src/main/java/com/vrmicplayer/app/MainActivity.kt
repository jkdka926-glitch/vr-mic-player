package com.vrmicplayer.app

import android.Manifest
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.pm.PackageManager
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.text.Editable
import android.text.TextUtils
import android.text.TextWatcher
import android.util.TypedValue
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.view.animation.DecelerateInterpolator
import android.view.inputmethod.EditorInfo
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ProgressBar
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
import java.util.Locale
import kotlin.math.abs
import kotlin.math.roundToInt

class MainActivity : AppCompatActivity() {

    // Shell
    private lateinit var statusPill: TextView
    private lateinit var screens: Map<String, View>
    private lateinit var navButtons: Map<String, MaterialButton>
    private var currentScreen = "home"
    private var screenShown = false

    // Home
    private lateinit var heroTitle: TextView
    private lateinit var heroSubtitle: TextView
    private lateinit var homePrimaryButton: MaterialButton
    private lateinit var homeDisconnectButton: MaterialButton
    private lateinit var homeErrorText: TextView
    private lateinit var homeQrFrame: FrameLayout
    private lateinit var qrImage: ImageView
    private lateinit var homeUrlText: TextView
    private lateinit var homeIpValue: TextView
    private lateinit var homePortValue: TextView
    private lateinit var homeCodeText: TextView
    private lateinit var homeCopyButton: MaterialButton
    private lateinit var homeRefreshButton: MaterialButton
    private lateinit var controllerDot: View
    private lateinit var controllerText: TextView
    private lateinit var statsText: TextView
    private lateinit var trackText: TextView
    private lateinit var transportText: TextView
    private lateinit var homeProgress: ProgressBar
    private lateinit var homeTimeText: TextView
    private lateinit var homeToggleButton: MaterialButton
    private lateinit var homeStopButton: MaterialButton
    private lateinit var volumeSlider: Slider
    private lateinit var volumeValue: TextView
    private lateinit var muteButton: MaterialButton

    // Soundboard
    private lateinit var vrStopAllButton: MaterialButton
    private lateinit var vrPadSearch: EditText
    private lateinit var vrCategoryAll: MaterialButton
    private lateinit var vrCategoryFavorites: MaterialButton
    private lateinit var vrCategoryBuiltin: MaterialButton
    private lateinit var vrCategoryCustom: MaterialButton
    private lateinit var vrPadHint: TextView
    private lateinit var vrPadGrid: LinearLayout
    private lateinit var vrPadEmpty: LinearLayout
    private lateinit var vrPadEmptyTitle: TextView
    private lateinit var vrPadEmptyText: TextView

    // Music
    private lateinit var musicTrackText: TextView
    private lateinit var musicMetaText: TextView
    private lateinit var musicProgress: ProgressBar
    private lateinit var musicTimeText: TextView
    private lateinit var musicPrevButton: MaterialButton
    private lateinit var musicNextButton: MaterialButton
    private lateinit var musicPlayPauseButton: MaterialButton
    private lateinit var musicStopButton: MaterialButton
    private lateinit var musicLoopButton: MaterialButton
    private lateinit var musicOfflineHint: TextView

    // Connections
    private lateinit var connectionsStatusText: TextView
    private lateinit var connectionsDeviceText: TextView
    private lateinit var connectionsDeviceDetail: TextView
    private lateinit var toggleServerButton: MaterialButton
    private lateinit var connectionsDisconnectButton: MaterialButton
    private lateinit var errorText: TextView
    private lateinit var codeText: TextView
    private lateinit var codeUrl: TextView
    private lateinit var copyLinkButton: MaterialButton
    private lateinit var qrFrame: FrameLayout
    private lateinit var qrImageLarge: ImageView
    private lateinit var networkText: TextView

    // Settings
    private lateinit var portInput: EditText
    private lateinit var applyPortButton: MaterialButton
    private lateinit var newCodeButton: MaterialButton
    private lateinit var versionText: TextView

    private var lastQrUrl = ""
    private var lastStatus = ""
    private var lastPadSignature = ""
    private var lastGridWidth = 0
    private var padSearch = ""
    private var padCategory = "all"
    private val favoritePads = mutableSetOf<String>()
    private lateinit var prefs: android.content.SharedPreferences

    private val notificationPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        setContentView(R.layout.activity_main)
        prefs = getSharedPreferences("vrmic", Context.MODE_PRIVATE)
        favoritePads.addAll(prefs.getStringSet(KEY_FAVORITES, emptySet()).orEmpty())

        bindViews()
        setupNavigation()
        setupListeners()

        portInput.setText(prefs.getInt("port", StreamHub.DEFAULT_PORT).toString())
        versionText.text = "VR Mic Player ${appVersionName()} · MIT License"

        vrPadGrid.addOnLayoutChangeListener { _, left, _, right, _, _, _, _, _ ->
            val width = right - left
            if (width > 0 && abs(width - lastGridWidth) >= dp(24)) {
                lastGridWidth = width
                if (currentScreen == "soundboard") renderSoundboard(StreamHub.state.value, force = true)
            }
        }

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

        // Start automatically when the app opens. The service has a timeout and health check.
        StreamService.start(this)
    }

    /** Physical keyboard on the headset: keys 1-9 and 0 play the first 10 pads. */
    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0 &&
            !event.isCtrlPressed && !event.isAltPressed && !event.isMetaPressed
        ) {
            val slot = PadKeybinds.slotForKey(event.keyCode)
            if (slot != null && currentFocus !is EditText) {
                if (triggerPadSlot(slot)) return true
            }
        }
        return super.dispatchKeyEvent(event)
    }

    private fun triggerPadSlot(slot: Int): Boolean {
        val state = StreamHub.state.value
        val pad = state.pads.getOrNull(slot) ?: return false
        if (!state.controllerConnected) {
            toast("Connect a controller first.")
            return true
        }
        if (pad.kind == "missing") {
            toast("\"${pad.label}\" has no sound. Fix it on the controller.")
            return true
        }
        StreamService.sendCommand(this, "trigger_pad", padId = pad.id)
        toast("Playing \"${pad.label}\"")
        return true
    }

    private fun appVersionName(): String = try {
        packageManager.getPackageInfo(packageName, 0).versionName ?: "1.2.2"
    } catch (_: Throwable) {
        "1.2.2"
    }

    private fun bindViews() {
        statusPill = findViewById(R.id.statusPill)
        screens = mapOf(
            "home" to findViewById(R.id.screenHome),
            "soundboard" to findViewById(R.id.screenSoundboard),
            "music" to findViewById(R.id.screenMusic),
            "connections" to findViewById(R.id.screenConnections),
            "settings" to findViewById(R.id.screenSettings),
        )
        navButtons = mapOf(
            "home" to findViewById(R.id.navHome),
            "soundboard" to findViewById(R.id.navSoundboard),
            "music" to findViewById(R.id.navMusic),
            "connections" to findViewById(R.id.navConnections),
            "settings" to findViewById(R.id.navSettings),
        )
        screens.forEach { (name, view) -> view.visibility = if (name == "home") View.VISIBLE else View.GONE }

        heroTitle = findViewById(R.id.heroTitle)
        heroSubtitle = findViewById(R.id.heroSubtitle)
        homePrimaryButton = findViewById(R.id.homePrimaryButton)
        homeDisconnectButton = findViewById(R.id.homeDisconnectButton)
        homeErrorText = findViewById(R.id.homeErrorText)
        homeQrFrame = findViewById(R.id.homeQrFrame)
        qrImage = findViewById(R.id.qrImage)
        homeUrlText = findViewById(R.id.homeUrlText)
        homeIpValue = findViewById(R.id.homeIpValue)
        homePortValue = findViewById(R.id.homePortValue)
        homeCodeText = findViewById(R.id.homeCodeText)
        homeCopyButton = findViewById(R.id.homeCopyButton)
        homeRefreshButton = findViewById(R.id.homeRefreshButton)
        controllerDot = findViewById(R.id.controllerDot)
        controllerText = findViewById(R.id.controllerText)
        statsText = findViewById(R.id.statsText)
        trackText = findViewById(R.id.trackText)
        transportText = findViewById(R.id.transportText)
        homeProgress = findViewById(R.id.homeProgress)
        homeTimeText = findViewById(R.id.homeTimeText)
        homeToggleButton = findViewById(R.id.homeToggleButton)
        homeStopButton = findViewById(R.id.homeStopButton)
        volumeSlider = findViewById(R.id.volumeSlider)
        volumeValue = findViewById(R.id.volumeValue)
        muteButton = findViewById(R.id.muteButton)

        vrStopAllButton = findViewById(R.id.vrStopAllButton)
        vrPadSearch = findViewById(R.id.vrPadSearch)
        vrCategoryAll = findViewById(R.id.vrCategoryAll)
        vrCategoryFavorites = findViewById(R.id.vrCategoryFavorites)
        vrCategoryBuiltin = findViewById(R.id.vrCategoryBuiltin)
        vrCategoryCustom = findViewById(R.id.vrCategoryCustom)
        vrPadHint = findViewById(R.id.vrPadHint)
        vrPadGrid = findViewById(R.id.vrPadGrid)
        vrPadEmpty = findViewById(R.id.vrPadEmpty)
        vrPadEmptyTitle = findViewById(R.id.vrPadEmptyTitle)
        vrPadEmptyText = findViewById(R.id.vrPadEmptyText)

        musicTrackText = findViewById(R.id.musicTrackText)
        musicMetaText = findViewById(R.id.musicMetaText)
        musicProgress = findViewById(R.id.musicProgress)
        musicTimeText = findViewById(R.id.musicTimeText)
        musicPrevButton = findViewById(R.id.musicPrevButton)
        musicNextButton = findViewById(R.id.musicNextButton)
        musicPlayPauseButton = findViewById(R.id.musicPlayPauseButton)
        musicStopButton = findViewById(R.id.musicStopButton)
        musicLoopButton = findViewById(R.id.musicLoopButton)
        musicOfflineHint = findViewById(R.id.musicOfflineHint)

        connectionsStatusText = findViewById(R.id.connectionsStatusText)
        connectionsDeviceText = findViewById(R.id.connectionsDeviceText)
        connectionsDeviceDetail = findViewById(R.id.connectionsDeviceDetail)
        toggleServerButton = findViewById(R.id.toggleServerButton)
        connectionsDisconnectButton = findViewById(R.id.connectionsDisconnectButton)
        errorText = findViewById(R.id.errorText)
        codeText = findViewById(R.id.codeText)
        codeUrl = findViewById(R.id.codeUrl)
        copyLinkButton = findViewById(R.id.copyLinkButton)
        qrFrame = findViewById(R.id.qrFrame)
        qrImageLarge = findViewById(R.id.qrImageLarge)
        networkText = findViewById(R.id.networkText)

        portInput = findViewById(R.id.portInput)
        applyPortButton = findViewById(R.id.applyPortButton)
        newCodeButton = findViewById(R.id.newCodeButton)
        versionText = findViewById(R.id.versionText)
    }

    private fun setupNavigation() {
        navButtons.forEach { (name, button) ->
            button.setOnClickListener { showScreen(name) }
        }
        updateNavStyles()
    }

    private fun showScreen(name: String) {
        if (name !in screens) return
        val animate = screenShown
        currentScreen = name
        screenShown = true
        for ((key, view) in screens) {
            view.animate().cancel()
            if (key == name) {
                view.visibility = View.VISIBLE
                if (animate) {
                    view.alpha = 0f
                    view.translationY = dp(8).toFloat()
                    view.animate()
                        .alpha(1f)
                        .translationY(0f)
                        .setDuration(160)
                        .setInterpolator(DecelerateInterpolator())
                        .start()
                } else {
                    view.alpha = 1f
                    view.translationY = 0f
                }
            } else {
                view.visibility = View.GONE
                view.alpha = 1f
                view.translationY = 0f
            }
        }
        updateNavStyles()
        if (name == "soundboard") renderSoundboard(StreamHub.state.value)
    }

    private fun updateNavStyles() {
        val accent = Color.parseColor("#4C7DFF")
        val navText = Color.parseColor("#B9C1D0")
        val navBg = Color.parseColor("#12FFFFFF")
        val navStroke = Color.parseColor("#26FFFFFF")
        val white = Color.WHITE
        navButtons.forEach { (name, button) ->
            val selected = name == currentScreen
            button.backgroundTintList = ColorStateList.valueOf(if (selected) accent else navBg)
            button.setTextColor(if (selected) white else navText)
            button.setIconTint(ColorStateList.valueOf(if (selected) white else navText))
            button.setStrokeColor(ColorStateList.valueOf(if (selected) accent else navStroke))
            button.strokeWidth = dp(1)
        }
    }

    private fun setupListeners() {
        homePrimaryButton.setOnClickListener { toggleServer() }
        toggleServerButton.setOnClickListener { toggleServer() }
        homeDisconnectButton.setOnClickListener { disconnectController() }
        connectionsDisconnectButton.setOnClickListener { disconnectController() }
        homeCopyButton.setOnClickListener { copyLink() }
        copyLinkButton.setOnClickListener { copyLink() }
        homeRefreshButton.setOnClickListener {
            StreamService.refresh(this)
            toast("Refreshing connection…")
        }

        muteButton.setOnClickListener { StreamHub.toggleMute() }
        volumeSlider.addOnChangeListener { _, value, fromUser ->
            if (fromUser) StreamHub.setVolume(value / 100f)
        }

        homeToggleButton.setOnClickListener {
            val state = StreamHub.state.value
            sendCommand(if (state.transport == "playing") "pause" else "resume")
        }
        homeStopButton.setOnClickListener { sendCommand("stop") }

        musicPlayPauseButton.setOnClickListener {
            val state = StreamHub.state.value
            sendCommand(if (state.transport == "playing") "pause" else "resume")
        }
        musicPrevButton.setOnClickListener { sendCommand("prev") }
        musicNextButton.setOnClickListener { sendCommand("next") }
        musicStopButton.setOnClickListener { sendCommand("stop") }
        musicLoopButton.setOnClickListener {
            sendCommand("loop", loop = !StreamHub.state.value.loop)
        }

        vrStopAllButton.setOnClickListener { sendCommand("stop") }
        vrCategoryAll.setOnClickListener { selectCategory("all") }
        vrCategoryFavorites.setOnClickListener { selectCategory("favorites") }
        vrCategoryBuiltin.setOnClickListener { selectCategory("builtin") }
        vrCategoryCustom.setOnClickListener { selectCategory("custom") }
        vrPadSearch.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
            override fun afterTextChanged(s: Editable?) {
                padSearch = s?.toString().orEmpty()
                renderSoundboard(StreamHub.state.value)
            }
        })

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

    private fun toggleServer() {
        val state = StreamHub.state.value
        if (state.serverRunning || state.serverStarting) {
            StreamService.stop(this)
        } else {
            StreamService.start(this)
        }
    }

    private fun primaryActionLabel(state: UiState): String = when (state.phase) {
        ServerPhase.INITIALIZING, ServerPhase.STARTING -> "Cancel"
        ServerPhase.WAITING, ServerPhase.CONNECTED -> "Stop server"
        ServerPhase.DISCONNECTED -> "Start server"
        ServerPhase.FAILED -> "Try again"
    }

    private fun primaryActionIcon(state: UiState): Int = when (state.phase) {
        ServerPhase.INITIALIZING, ServerPhase.STARTING -> R.drawable.ic_stop
        ServerPhase.FAILED -> R.drawable.ic_refresh
        ServerPhase.DISCONNECTED -> R.drawable.ic_link
        else -> R.drawable.ic_stop
    }

    private fun disconnectController() {
        if (StreamHub.state.value.controllerConnected) {
            StreamService.disconnectController(this)
        } else {
            toast("No controller is connected.")
        }
    }

    private fun copyLink() {
        val url = StreamHub.state.value.shareUrl
        if (url.isNotEmpty()) {
            val clipboard = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
            clipboard.setPrimaryClip(ClipData.newPlainText("VR Mic Player link", url))
            toast("Controller link copied.")
        } else {
            toast("No link yet. Wait for the server to start.")
        }
    }

    private fun sendCommand(action: String, padId: String? = null, loop: Boolean? = null): Boolean {
        val state = StreamHub.state.value
        if (!state.controllerConnected) {
            toast("Connect a controller first.")
            return false
        }
        StreamService.sendCommand(this, action, padId, loop)
        return true
    }

    private fun selectCategory(category: String) {
        padCategory = category
        renderSoundboard(StreamHub.state.value)
    }

    // ---------- Render ----------
    private fun render(state: UiState) {
        renderStatus(state)
        renderHome(state)
        renderConnections(state)
        renderMusic(state)
        renderSoundboard(state)
        renderQr(state.shareUrl)

        val targetVolume = (state.volume * 100f).roundToInt().coerceIn(0, 100)
        if (abs(volumeSlider.value - targetVolume) >= 0.5f && !volumeSlider.isPressed) {
            volumeSlider.value = targetVolume.toFloat()
        }
        volumeValue.text = "$targetVolume%"
        muteButton.text = if (state.muted) "Muted · Tap to unmute" else "Mute"
        val muteFg = Color.parseColor(if (state.muted) "#FFD7DB" else "#F2F4F7")
        muteButton.backgroundTintList = ColorStateList.valueOf(Color.parseColor(if (state.muted) "#3AF2737F" else "#232834"))
        muteButton.setTextColor(muteFg)
        muteButton.setIconTint(ColorStateList.valueOf(muteFg))

        applyPortButton.isEnabled = !state.serverStarting
        if (!portInput.hasFocus() && portInput.text.toString().toIntOrNull() != state.port) {
            portInput.setText(state.port.toString())
        }
    }

    private fun renderStatus(state: UiState) {
        val label = state.phase.pill
        if (label != lastStatus) {
            lastStatus = label
            statusPill.text = label
            val (background, foreground) = when (state.phase) {
                ServerPhase.FAILED -> Color.parseColor("#3AF2737F") to Color.parseColor("#FFD7DB")
                ServerPhase.INITIALIZING, ServerPhase.STARTING -> Color.parseColor("#33E6B450") to Color.parseColor("#F3D9A4")
                ServerPhase.CONNECTED -> Color.parseColor("#2E3DD68C") to Color.parseColor("#B9F2D7")
                ServerPhase.WAITING -> Color.parseColor("#334C7DFF") to Color.parseColor("#DCE6FF")
                ServerPhase.DISCONNECTED -> Color.parseColor("#1E2430") to Color.parseColor("#C7CDD8")
            }
            statusPill.backgroundTintList = ColorStateList.valueOf(background)
            statusPill.setTextColor(foreground)
        }
    }

    private fun renderHome(state: UiState) {
        val phase = state.phase

        heroTitle.text = phase.label
        heroSubtitle.text = when (phase) {
            ServerPhase.INITIALIZING -> "Preparing the connection service and audio output."
            ServerPhase.STARTING -> "Starting the web server on port ${state.port} and checking that it answers."
            ServerPhase.WAITING -> if (state.ip.isBlank()) {
                "The server is running, but the headset has no Wi-Fi address. Connect to Wi-Fi, then tap Refresh info."
            } else {
                "Open the website below on your PC, or scan the QR code with your phone. Both devices must use the same Wi-Fi."
            }
            ServerPhase.CONNECTED -> "${state.controllerName ?: "Controller"} is connected. Tap a pad or a track to play it."
            ServerPhase.DISCONNECTED -> "The pairing server is stopped. Tap Start server to connect a controller."
            ServerPhase.FAILED -> "The server could not start. Read the error below, then try again."
        }

        homePrimaryButton.text = primaryActionLabel(state)
        homePrimaryButton.setIconResource(primaryActionIcon(state))
        homePrimaryButton.isEnabled = true
        homeDisconnectButton.visibility = if (state.controllerConnected) View.VISIBLE else View.GONE
        homeDisconnectButton.isEnabled = state.controllerConnected

        val error = state.error
        homeErrorText.text = error ?: ""
        homeErrorText.visibility = if (!error.isNullOrBlank()) View.VISIBLE else View.GONE

        val url = state.shareUrl
        homeUrlText.text = when {
            url.isNotEmpty() -> url
            phase == ServerPhase.INITIALIZING || phase == ServerPhase.STARTING -> "Starting the server on port ${state.port}…"
            phase == ServerPhase.DISCONNECTED -> "Server stopped. Tap Start server to get a website address."
            phase == ServerPhase.FAILED -> "No website address. Fix the error above, then tap Try again."
            state.ip.isBlank() -> "No Wi-Fi address. Connect the headset to Wi-Fi, then tap Refresh info."
            else -> "Starting the server…"
        }
        homeIpValue.text = state.ip.ifBlank { if (state.serverRunning) "Not connected" else "—" }
        homePortValue.text = state.port.toString()
        homeCodeText.text = state.code.ifBlank { "------" }
        homeCopyButton.isEnabled = url.isNotEmpty()
        homeRefreshButton.isEnabled = phase != ServerPhase.INITIALIZING && phase != ServerPhase.STARTING

        controllerText.text = when (phase) {
            ServerPhase.CONNECTED -> state.controllerName ?: "Browser controller"
            ServerPhase.WAITING -> if (state.ip.isBlank()) "Waiting for Wi-Fi" else "Waiting for a controller"
            ServerPhase.INITIALIZING, ServerPhase.STARTING -> "Starting…"
            ServerPhase.FAILED -> "Connection failed"
            ServerPhase.DISCONNECTED -> "Server stopped"
        }
        statsText.text = when (phase) {
            ServerPhase.CONNECTED -> "${state.framesReceived} frames received · ${state.framesDropped} dropped · ${state.framesReceived * 20 / 1000}s audio"
            ServerPhase.WAITING -> if (state.ip.isBlank()) {
                "Connect the headset to Wi-Fi, then tap Refresh info."
            } else {
                "Website and QR are ready. Use Refresh info if your Wi-Fi changes."
            }
            ServerPhase.INITIALIZING -> "The server starts automatically when you open the app."
            ServerPhase.STARTING -> "Starting the web server on port ${state.port}…"
            ServerPhase.FAILED -> "Tap Try again. If it keeps failing, change the port in Settings."
            ServerPhase.DISCONNECTED -> "Tap Start server to connect a controller."
        }
        controllerDot.backgroundTintList = ColorStateList.valueOf(
            when (phase) {
                ServerPhase.CONNECTED -> Color.parseColor("#3DD68C")
                ServerPhase.WAITING -> Color.parseColor("#E6B450")
                ServerPhase.FAILED -> Color.parseColor("#F2737F")
                else -> Color.parseColor("#6C7585")
            },
        )

        val playbackLabel = playbackLabel(state)
        trackText.text = state.track ?: "Nothing playing"
        transportText.text = playbackLabel
        val ratio = if (state.durationMs > 0L) {
            ((state.positionMs * 1000L) / state.durationMs).toInt().coerceIn(0, 1000)
        } else {
            0
        }
        homeProgress.setProgress(ratio, true)
        homeTimeText.text = timeLabel(state)

        val playing = state.transport == "playing"
        homeToggleButton.text = if (playing) "Pause" else if (state.track != null) "Resume" else "Play"
        homeToggleButton.setIconResource(if (playing) R.drawable.ic_pause else R.drawable.ic_play)
        setEnabledState(homeToggleButton, state.controllerConnected)
        val canStop = state.controllerConnected && (state.track != null || state.active || state.transport != "stopped")
        setEnabledState(homeStopButton, canStop)
    }

    private fun renderConnections(state: UiState) {
        val phase = state.phase
        connectionsStatusText.text = phase.label
        connectionsStatusText.setTextColor(
            when (phase) {
                ServerPhase.FAILED -> Color.parseColor("#FFD7DB")
                ServerPhase.CONNECTED -> Color.parseColor("#B9F2D7")
                ServerPhase.INITIALIZING, ServerPhase.STARTING -> Color.parseColor("#F3D9A4")
                ServerPhase.WAITING -> Color.parseColor("#DCE6FF")
                ServerPhase.DISCONNECTED -> Color.parseColor("#C7CDD8")
            },
        )

        connectionsDeviceText.text = when (phase) {
            ServerPhase.CONNECTED -> state.controllerName ?: "Browser controller"
            ServerPhase.WAITING -> if (state.ip.isBlank()) "Waiting for Wi-Fi" else "Waiting for a controller…"
            ServerPhase.INITIALIZING, ServerPhase.STARTING -> "Starting the server…"
            ServerPhase.FAILED -> "Connection failed"
            ServerPhase.DISCONNECTED -> "Server stopped"
        }
        connectionsDeviceDetail.text = when (phase) {
            ServerPhase.CONNECTED -> "${state.framesReceived} audio frames received · ${state.framesDropped} dropped"
            ServerPhase.WAITING -> "Open the website below on your PC, or let the PC page scan Wi-Fi in Connection Settings."
            ServerPhase.INITIALIZING, ServerPhase.STARTING -> "Starting the web server on port ${state.port} and checking that it answers."
            ServerPhase.FAILED -> "Read the error below. Tap Try again, or open Settings and choose another port."
            ServerPhase.DISCONNECTED -> "Tap Start server to accept a controller."
        }

        toggleServerButton.text = primaryActionLabel(state)
        toggleServerButton.setIconResource(primaryActionIcon(state))
        toggleServerButton.isEnabled = true
        setEnabledState(connectionsDisconnectButton, state.controllerConnected)

        val error = state.error
        errorText.text = error ?: ""
        errorText.visibility = if (!error.isNullOrBlank()) View.VISIBLE else View.GONE

        val url = state.shareUrl
        codeText.text = state.code.ifBlank { "------" }
        codeUrl.text = when {
            url.isNotEmpty() -> url
            phase == ServerPhase.INITIALIZING || phase == ServerPhase.STARTING -> "Starting the server on port ${state.port}…"
            phase == ServerPhase.DISCONNECTED -> "Server stopped. Tap Start server."
            phase == ServerPhase.FAILED -> "No website address. Fix the error above."
            state.ip.isBlank() -> "No Wi-Fi address yet. Connect the headset to Wi-Fi, then tap Refresh info on Home."
            else -> "Waiting for the server…"
        }
        copyLinkButton.isEnabled = url.isNotEmpty()

        networkText.text = when {
            state.serverRunning -> "This headset: ${state.ip.ifBlank { "no Wi-Fi address" }}:${state.port} · Discovery UDP ${DiscoveryProtocol.PORT}"
            phase == ServerPhase.FAILED -> "Connection failed"
            phase == ServerPhase.DISCONNECTED -> "Server stopped"
            else -> "Starting server on port ${state.port}…"
        }
    }

    private fun renderQr(url: String) {
        if (url == lastQrUrl) return
        lastQrUrl = url
        if (url.isNotEmpty()) {
            val bitmap = QrCode.create(url)
            qrImage.setImageBitmap(bitmap)
            qrImageLarge.setImageBitmap(bitmap)
            qrImage.contentDescription = "Pairing QR code for $url"
            qrImageLarge.contentDescription = "Pairing QR code for $url"
            qrImage.imageAlpha = 255
            qrImageLarge.imageAlpha = 255
            homeQrFrame.setBackgroundResource(R.drawable.bg_qr)
            qrFrame.setBackgroundResource(R.drawable.bg_qr)
        } else {
            qrImage.setImageDrawable(null)
            qrImageLarge.setImageDrawable(null)
            qrImage.contentDescription = "No pairing QR code yet"
            qrImageLarge.contentDescription = "No pairing QR code yet"
            homeQrFrame.setBackgroundResource(R.drawable.bg_panel_soft)
            qrFrame.setBackgroundResource(R.drawable.bg_panel_soft)
        }
    }

    private fun renderMusic(state: UiState) {
        musicTrackText.text = state.track ?: "Nothing playing"
        musicMetaText.text = when {
            state.track == null && state.active -> "Soundboard audio is playing."
            state.track == null -> if (state.controllerConnected) "Play a track or pad from the controller." else "Connect a controller to start."
            else -> playbackLabel(state)
        }
        val ratio = if (state.durationMs > 0L) {
            ((state.positionMs * 1000L) / state.durationMs).toInt().coerceIn(0, 1000)
        } else {
            0
        }
        musicProgress.setProgress(ratio, true)
        musicTimeText.text = timeLabel(state)

        val connected = state.controllerConnected
        val playing = state.transport == "playing"
        musicPlayPauseButton.text = if (playing) "Pause" else if (state.track != null) "Resume" else "Play"
        musicPlayPauseButton.setIconResource(if (playing) R.drawable.ic_pause else R.drawable.ic_play)
        musicLoopButton.text = if (state.loop) "Loop on" else "Loop off"
        val loopBg = Color.parseColor(if (state.loop) "#334C7DFF" else "#14FFFFFF")
        val loopStroke = Color.parseColor(if (state.loop) "#804C7DFF" else "#2EFFFFFF")
        val loopFg = Color.parseColor(if (state.loop) "#DCE6FF" else "#F2F4F7")
        musicLoopButton.backgroundTintList = ColorStateList.valueOf(loopBg)
        musicLoopButton.setStrokeColor(ColorStateList.valueOf(loopStroke))
        musicLoopButton.setTextColor(loopFg)
        musicLoopButton.setIconTint(ColorStateList.valueOf(loopFg))

        listOf(musicPrevButton, musicNextButton, musicPlayPauseButton, musicStopButton, musicLoopButton).forEach {
            setEnabledState(it, connected)
        }
        musicOfflineHint.visibility = if (connected) View.GONE else View.VISIBLE
    }

    private fun renderSoundboard(state: UiState, force: Boolean = false) {
        styleCategory(vrCategoryAll, padCategory == "all")
        styleCategory(vrCategoryFavorites, padCategory == "favorites")
        styleCategory(vrCategoryBuiltin, padCategory == "builtin")
        styleCategory(vrCategoryCustom, padCategory == "custom")

        val signature = buildString {
            append(state.controllerConnected).append('|')
            append(padCategory).append('|')
            append(padSearch).append('|')
            append(lastGridWidth).append('|')
            append(favoritePads.sorted().joinToString(",")).append('|')
            for (pad in state.pads) {
                append(pad.id).append(':').append(pad.label).append(':').append(pad.emoji)
                    .append(':').append(pad.color).append(':').append(pad.kind).append(';')
            }
        }
        if (!force && signature == lastPadSignature) return
        lastPadSignature = signature

        vrPadHint.text = if (state.controllerConnected) {
            "Tap a pad to play. Long-press to favorite. Keys 1–9 and 0 play the first ten pads."
        } else {
            "Connect a controller to play pads. You can still favorite pads while offline."
        }
        setEnabledState(vrStopAllButton, state.controllerConnected)

        val query = padSearch.trim().lowercase(Locale.ROOT)
        val filtered = state.pads.filter { pad ->
            val inCategory = when (padCategory) {
                "favorites" -> pad.id in favoritePads
                "builtin" -> pad.kind == "builtin"
                "custom" -> pad.kind != "builtin"
                else -> true
            }
            val matchesQuery = query.isEmpty() ||
                pad.label.lowercase(Locale.ROOT).contains(query) ||
                pad.emoji.contains(query)
            inCategory && matchesQuery
        }

        vrPadGrid.removeAllViews()
        if (filtered.isEmpty()) {
            vrPadGrid.visibility = View.GONE
            vrPadEmpty.visibility = View.VISIBLE
            vrPadEmptyTitle.text = when {
                state.pads.isEmpty() -> "No pads yet"
                padCategory == "favorites" && query.isEmpty() -> "No favorites yet"
                else -> "No pads found"
            }
            vrPadEmptyText.text = when {
                state.pads.isEmpty() && state.controllerConnected -> "Open the Soundboard page on your controller. Its pads appear here, ready for one-tap play."
                state.pads.isEmpty() -> "Connect the controller and open its Soundboard page. Your pads load here."
                padCategory == "favorites" && query.isEmpty() -> "Long-press a pad to add it to your favorites. Long-press it again to remove it."
                else -> "Try another search word or choose a different category."
            }
            return
        }

        vrPadGrid.visibility = View.VISIBLE
        vrPadEmpty.visibility = View.GONE

        // Adaptive columns: never squeeze pad labels into vertical letters on narrow panels.
        val availableWidth = if (vrPadGrid.width > 0) vrPadGrid.width else resources.displayMetrics.widthPixels - dp(40)
        val columns = (availableWidth / dp(132)).coerceIn(2, 6)
        var row: LinearLayout? = null
        filtered.forEachIndexed { index, pad ->
            if (index % columns == 0) {
                row = LinearLayout(this).apply {
                    orientation = LinearLayout.HORIZONTAL
                    layoutParams = LinearLayout.LayoutParams(
                        LinearLayout.LayoutParams.MATCH_PARENT,
                        LinearLayout.LayoutParams.WRAP_CONTENT,
                    )
                }
                vrPadGrid.addView(row)
            }
            val slot = state.pads.indexOfFirst { it.id == pad.id }
            row?.addView(createPadView(pad, state.controllerConnected, PadKeybinds.labelForSlot(slot)))
        }
        // Fill the last row so columns keep equal widths.
        val remainder = filtered.size % columns
        if (remainder != 0) {
            repeat(columns - remainder) {
                row?.addView(View(this).apply {
                    layoutParams = LinearLayout.LayoutParams(0, dp(110), 1f).apply {
                        setMargins(dp(4), dp(4), dp(4), dp(4))
                    }
                    visibility = View.INVISIBLE
                })
            }
        }
    }

    private fun createPadView(pad: VrPad, connected: Boolean, keyLabel: String? = null): View {
        val padView = FrameLayout(this)
        val lp = LinearLayout.LayoutParams(0, dp(110), 1f)
        lp.setMargins(dp(4), dp(4), dp(4), dp(4))
        padView.layoutParams = lp
        padView.background = padBackground(pad.color)
        val selectable = TypedValue()
        if (theme.resolveAttribute(android.R.attr.selectableItemBackground, selectable, true)) {
            padView.foreground = ContextCompat.getDrawable(this, selectable.resourceId)
        }
        padView.isClickable = true
        padView.isFocusable = true
        padView.contentDescription = if (keyLabel != null) "Play pad: ${pad.label}, key $keyLabel" else "Play pad: ${pad.label}"
        padView.alpha = if (connected) 1f else 0.55f

        val inner = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT,
            )
            setPadding(dp(8), dp(10), dp(8), dp(10))
        }
        val emoji = TextView(this).apply {
            text = pad.emoji.ifBlank { "✨" }
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 28f)
            gravity = Gravity.CENTER
            setTextColor(Color.WHITE)
            maxLines = 1
        }
        val label = TextView(this).apply {
            text = pad.label
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            setTypeface(typeface, android.graphics.Typeface.BOLD)
            gravity = Gravity.CENTER
            setTextColor(Color.WHITE)
            // One horizontal line only. It shrinks to fit and then ellipsizes; letters never stack.
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
            setAutoSizeTextTypeUniformWithConfiguration(9, 13, 1, TypedValue.COMPLEX_UNIT_SP)
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            ).apply { topMargin = dp(4) }
        }
        inner.addView(emoji)
        inner.addView(label)
        padView.addView(inner)

        if (pad.id in favoritePads) {
            val star = TextView(this).apply {
                text = "★"
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
                setTextColor(Color.parseColor("#FFD166"))
                layoutParams = FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.WRAP_CONTENT,
                    FrameLayout.LayoutParams.WRAP_CONTENT,
                    Gravity.TOP or Gravity.END,
                ).apply { setMargins(0, dp(7), dp(8), 0) }
            }
            padView.addView(star)
        }

        if (keyLabel != null) {
            val keyBadge = TextView(this).apply {
                text = keyLabel
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
                setTypeface(typeface, android.graphics.Typeface.BOLD)
                gravity = Gravity.CENTER
                setTextColor(Color.WHITE)
                background = GradientDrawable().apply {
                    shape = GradientDrawable.RECTANGLE
                    setColor(Color.argb(92, 0, 0, 0))
                    cornerRadius = dp(6).toFloat()
                    setStroke(dp(1), Color.argb(64, 255, 255, 255))
                }
                layoutParams = FrameLayout.LayoutParams(dp(24), dp(24), Gravity.TOP or Gravity.START).apply {
                    setMargins(dp(6), dp(6), 0, 0)
                }
            }
            padView.addView(keyBadge)
        }

        if (pad.kind == "missing") padView.alpha = 0.48f

        padView.setOnTouchListener { view, event ->
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> view.animate().scaleX(0.96f).scaleY(0.96f).setDuration(70).start()
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> view.animate().scaleX(1f).scaleY(1f).setDuration(100).start()
            }
            false
        }
        padView.setOnClickListener {
            if (!StreamHub.state.value.controllerConnected) {
                toast("Connect a controller first.")
                return@setOnClickListener
            }
            if (pad.kind == "missing") {
                toast("This pad has no sound. Fix it on the controller.")
                return@setOnClickListener
            }
            StreamService.sendCommand(this, "trigger_pad", padId = pad.id)
            it.animate().scaleX(0.96f).scaleY(0.96f).setDuration(70).withEndAction {
                it.animate().scaleX(1f).scaleY(1f).setDuration(110).start()
            }.start()
        }
        padView.setOnLongClickListener {
            it.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS)
            val nowFavorite = if (pad.id in favoritePads) {
                favoritePads.remove(pad.id)
                false
            } else {
                favoritePads.add(pad.id)
                true
            }
            prefs.edit().putStringSet(KEY_FAVORITES, favoritePads.toSet()).apply()
            toast(if (nowFavorite) "Added \"${pad.label}\" to favorites." else "Removed \"${pad.label}\" from favorites.")
            renderSoundboard(StreamHub.state.value, force = true)
            true
        }
        return padView
    }

    private fun padBackground(color: Int): GradientDrawable {
        val palette = intArrayOf(
            0xFF4C7DFF.toInt(),
            0xFFD9577A.toInt(),
            0xFFC18B2E.toInt(),
            0xFF2F9E77.toInt(),
            0xFF2F8FD0.toInt(),
            0xFFC85E30.toInt(),
            0xFF9B56BC.toInt(),
            0xFF5D6B84.toInt(),
        )
        val fill = palette[Math.floorMod(color, palette.size)]
        return GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            setColor(fill)
            cornerRadius = dp(10).toFloat()
            setStroke(dp(1), Color.argb(42, 255, 255, 255))
        }
    }

    private fun styleCategory(button: MaterialButton, selected: Boolean) {
        val bg = Color.parseColor(if (selected) "#334C7DFF" else "#12FFFFFF")
        val stroke = Color.parseColor(if (selected) "#804C7DFF" else "#26FFFFFF")
        val fg = Color.parseColor(if (selected) "#DCE6FF" else "#98A2B3")
        button.backgroundTintList = ColorStateList.valueOf(bg)
        button.setStrokeColor(ColorStateList.valueOf(stroke))
        button.strokeWidth = dp(1)
        button.setTextColor(fg)
    }

    private fun playbackLabel(state: UiState): String = when {
        state.track == null && state.active -> "Soundboard audio is playing"
        state.track != null && state.transport == "playing" -> "Playing"
        state.track != null && state.transport == "paused" -> if (state.active) "Paused · soundboard audio active" else "Paused"
        state.track != null -> if (state.active) "Soundboard audio is playing" else "Stopped"
        state.controllerConnected -> "Idle — tap a pad or play a track on the controller"
        else -> "Idle — connect a controller to play audio"
    }

    private fun timeLabel(state: UiState): String {
        val duration = if (state.durationMs > 0L) state.durationMs else 0L
        val position = if (duration > 0L) state.positionMs.coerceIn(0L, duration) else 0L
        return "${formatMs(position)} / ${formatMs(duration)}"
    }

    private fun formatMs(ms: Long): String {
        val totalSeconds = (ms / 1000L).coerceAtLeast(0L)
        val hours = totalSeconds / 3600
        val minutes = (totalSeconds % 3600) / 60
        val seconds = totalSeconds % 60
        return if (hours > 0) String.format(Locale.US, "%d:%02d:%02d", hours, minutes, seconds)
        else String.format(Locale.US, "%d:%02d", minutes, seconds)
    }

    private fun setEnabledState(button: MaterialButton, enabled: Boolean) {
        button.isEnabled = enabled
        button.alpha = if (enabled) 1f else 0.45f
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).roundToInt()

    private fun toast(message: String) {
        Toast.makeText(this, message, Toast.LENGTH_SHORT).show()
    }

    companion object {
        private const val KEY_FAVORITES = "favorite_pads"
    }
}
