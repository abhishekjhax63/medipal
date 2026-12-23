package com.medipal.emergency

import android.Manifest
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.widget.Button
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * MEDIPAL · Smart Emergency SOS · main screen.
 *
 * A Start/Stop monitoring toggle, live sensor readout, a feed of *suspected*
 * events, the runtime-permission flow, battery-optimisation guidance, and the
 * emergency-number call buttons.
 *
 * The app never dials by itself. The call buttons below are `ACTION_DIAL`
 * intents: they open the dialer pre-filled, and only the user's own tap can place
 * a call.
 */
class MainActivity : AppCompatActivity() {

    private lateinit var statusText: TextView
    private lateinit var liveText: TextView
    private lateinit var feedText: TextView
    private lateinit var permissionText: TextView
    private lateinit var monitorButton: Button
    private lateinit var voiceButton: Button
    private lateinit var voiceStatus: TextView
    private lateinit var voiceHeard: TextView

    private var monitoring = false
    private val timeFormat = SimpleDateFormat("HH:mm:ss", Locale.US)

    /** §8 — the optional on-device wake word. Foreground-only; see MediVoiceWake. */
    private lateinit var wake: MediVoiceWake

    /** True once the user has asked for the wake word but the mic was declined. */
    private var voiceAttempted = false

    /** Set while a RECORD_AUDIO prompt is in flight so the result can start it. */
    private var pendingVoiceEnable = false

    private val permissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions(),
    ) {
        renderPermissionState()
        onPermissionsResult()
    }

    private val receiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            when (intent.action) {
                EmergencyMonitorService.ACTION_STATUS -> {
                    monitoring = intent.getBooleanExtra(EmergencyMonitorService.EXTRA_RUNNING, false)
                    renderMonitoringState()
                }
                EmergencyMonitorService.ACTION_ACCELERATION -> {
                    val magnitude = intent.getDoubleExtra(EmergencyMonitorService.EXTRA_MAGNITUDE, 0.0)
                    val dynamic = intent.getDoubleExtra(EmergencyMonitorService.EXTRA_DYNAMIC, 0.0)
                    liveText.text = getString(R.string.main_live_value, magnitude, dynamic)
                }
                EmergencyMonitorService.ACTION_DETECTION -> {
                    val trigger = intent.getStringExtra(EmergencyMonitorService.EXTRA_TRIGGER)
                    val risk = if (intent.hasExtra(EmergencyMonitorService.EXTRA_RISK)) {
                        intent.getDoubleExtra(EmergencyMonitorService.EXTRA_RISK, 0.0)
                    } else {
                        null
                    }
                    appendFeed(trigger, risk)
                }
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        statusText = findViewById(R.id.main_status)
        liveText = findViewById(R.id.main_live)
        feedText = findViewById(R.id.main_feed)
        permissionText = findViewById(R.id.main_permissions)
        monitorButton = findViewById(R.id.main_monitor_button)
        voiceButton = findViewById(R.id.main_voice_button)
        voiceStatus = findViewById(R.id.main_voice_status)
        voiceHeard = findViewById(R.id.main_voice_heard)

        monitorButton.setOnClickListener { toggleMonitoring() }

        // The wake word reports what it heard; all decisions stay here in the
        // activity. It never acts on its own and never sends anything.
        wake = MediVoiceWake(
            context = this,
            onWakeWord = {
                voiceHeard.text = getString(R.string.main_voice_heard_wake)
                renderVoiceState()
            },
            onCommand = { spoken -> handleSpokenCommand(spoken) },
        )
        voiceButton.setOnClickListener { toggleVoice() }

        findViewById<Button>(R.id.main_grant_button).setOnClickListener { requestPermissions() }
        findViewById<Button>(R.id.main_battery_button).setOnClickListener {
            val opened = runCatching {
                startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
            }.isSuccess
            if (!opened) {
                Toast.makeText(this, getString(R.string.main_battery_unavailable), Toast.LENGTH_SHORT).show()
            }
        }

        findViewById<Button>(R.id.main_call_112).setOnClickListener { dial("112") }
        findViewById<Button>(R.id.main_call_108).setOnClickListener { dial("108") }

        renderMonitoringState()
        renderPermissionState()
        renderVoiceState()
        liveText.text = getString(R.string.main_live_idle)
        feedText.text = getString(R.string.main_feed_empty)
    }

    override fun onStart() {
        super.onStart()
        val filter = IntentFilter().apply {
            addAction(EmergencyMonitorService.ACTION_STATUS)
            addAction(EmergencyMonitorService.ACTION_ACCELERATION)
            addAction(EmergencyMonitorService.ACTION_DETECTION)
        }
        ContextCompat.registerReceiver(this, receiver, filter, ContextCompat.RECEIVER_NOT_EXPORTED)
        // Back on screen: resume the wake word if the user had switched it on.
        wake.resume()
        renderVoiceState()
    }

    override fun onStop() {
        // Leaving the screen releases the microphone immediately. The wake word
        // cannot listen in the background or while the phone is locked.
        wake.pause()
        runCatching { unregisterReceiver(receiver) }
        super.onStop()
    }

    // ---- monitoring -----------------------------------------------------------

    private fun toggleMonitoring() {
        if (monitoring) {
            EmergencyMonitorService.stop(this)
        } else {
            EmergencyMonitorService.start(this)
        }
    }

    private fun renderMonitoringState() {
        statusText.text = getString(if (monitoring) R.string.main_status_on else R.string.main_status_off)
        monitorButton.text = getString(
            if (monitoring) R.string.main_button_stop else R.string.main_button_start,
        )
    }

    private fun appendFeed(trigger: String?, risk: Double?) {
        val label = when (trigger) {
            TRIGGER_SHAKE -> getString(R.string.feed_shake)
            TRIGGER_ACCIDENT -> getString(R.string.feed_accident)
            else -> getString(R.string.feed_event)
        }
        val riskSuffix = risk?.let { getString(R.string.feed_risk, (it * 100).toInt()) }.orEmpty()
        val line = "${timeFormat.format(Date())}  $label$riskSuffix"
        if (feedText.text == getString(R.string.main_feed_empty)) {
            feedText.text = line
        } else {
            feedText.text = "$line\n${feedText.text}"
        }
    }

    // ---- permissions ----------------------------------------------------------

    private fun requiredPermissions(): List<String> {
        val permissions = mutableListOf<String>()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            permissions.add(Manifest.permission.ACTIVITY_RECOGNITION)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            permissions.add(Manifest.permission.POST_NOTIFICATIONS)
        }
        // Location is optional but requested so a confirmed SOS can carry a fix.
        permissions.add(Manifest.permission.ACCESS_FINE_LOCATION)
        permissions.add(Manifest.permission.ACCESS_COARSE_LOCATION)
        return permissions
    }

    private fun requestPermissions() {
        val needed = requiredPermissions().filter { !isGranted(it) }
        if (needed.isEmpty()) {
            Toast.makeText(this, getString(R.string.main_permissions_all_granted), Toast.LENGTH_SHORT).show()
            renderPermissionState()
            return
        }
        permissionLauncher.launch(needed.toTypedArray())
    }

    private fun isGranted(permission: String): Boolean =
        ContextCompat.checkSelfPermission(this, permission) == PackageManager.PERMISSION_GRANTED

    private fun renderPermissionState() {
        val lines = mutableListOf<String>()
        for (permission in requiredPermissions()) {
            val state = if (isGranted(permission)) {
                getString(R.string.main_permission_granted)
            } else {
                getString(R.string.main_permission_denied)
            }
            lines.add("\u2022 ${permission.substringAfterLast('.')}: $state")
        }
        permissionText.text = lines.joinToString("\n")
    }

    /** Runs after a runtime-permission prompt returns, including the mic prompt. */
    private fun onPermissionsResult() {
        if (!pendingVoiceEnable) return
        pendingVoiceEnable = false
        if (isGranted(Manifest.permission.RECORD_AUDIO)) {
            wake.start()
        } else {
            Toast.makeText(this, getString(R.string.main_voice_status_no_permission), Toast.LENGTH_LONG).show()
        }
        renderVoiceState()
    }

    // ---- optional wake word (user-initiated, foreground only) -----------------

    private fun toggleVoice() {
        if (!wake.isAvailable) {
            renderVoiceState()
            return
        }
        if (wake.isEnabled) {
            wake.stop()
            renderVoiceState()
            return
        }
        voiceAttempted = true
        if (!isGranted(Manifest.permission.RECORD_AUDIO)) {
            // Explicit, just-in-time microphone consent — never asked for by the
            // general "Grant permissions" button and never requested in advance.
            pendingVoiceEnable = true
            permissionLauncher.launch(arrayOf(Manifest.permission.RECORD_AUDIO))
            return
        }
        wake.start()
        renderVoiceState()
    }

    private fun renderVoiceState() {
        val granted = isGranted(Manifest.permission.RECORD_AUDIO)
        val status = when {
            !wake.isAvailable -> getString(R.string.main_voice_status_unsupported)
            wake.isListening -> getString(R.string.main_voice_status_listening)
            wake.isEnabled -> getString(R.string.main_voice_status_paused)
            voiceAttempted && !granted -> getString(R.string.main_voice_status_no_permission)
            else -> getString(R.string.main_voice_status_off)
        }
        voiceStatus.text = status
        voiceButton.text = getString(
            if (wake.isEnabled) R.string.main_voice_button_off else R.string.main_voice_button_on,
        )
        voiceButton.isEnabled = wake.isAvailable
        voiceButton.alpha = if (wake.isAvailable) 1f else 0.5f
    }

    /**
     * A spoken command from the wake word. Matched on the device itself, with no
     * network call, so this works with the AI provider unreachable. Only an
     * emergency phrase opens the SOS screen — and even then nothing is sent until
     * the user confirms in the countdown.
     */
    private fun handleSpokenCommand(spoken: String) {
        val intent = detectEmergencyIntent(spoken)
        if (intent.emergency) {
            voiceHeard.text = getString(R.string.main_voice_emergency)
            openEmergencyCountdown()
        } else {
            voiceHeard.text = getString(R.string.main_voice_no_match, spoken)
        }
        renderVoiceState()
    }

    private fun openEmergencyCountdown() {
        // The same confirmation screen the sensor path uses. There is no direct
        // send: MEDIPAL never contacts anyone without the user's confirmation.
        val intent = Intent(this, EmergencyAlertActivity::class.java).apply {
            putExtra(EmergencyAlertActivity.EXTRA_TRIGGER, TRIGGER_MANUAL)
        }
        val opened = runCatching { startActivity(intent) }.isSuccess
        if (!opened) {
            Toast.makeText(this, getString(R.string.main_voice_emergency), Toast.LENGTH_LONG).show()
        }
    }

    // ---- calling (user-initiated only) ----------------------------------------

    private fun dial(number: String) {
        // ACTION_DIAL opens the dialer pre-filled. The app never places the call;
        // the user must tap the dial button themselves.
        val intent = Intent(Intent.ACTION_DIAL, Uri.parse("tel:$number"))
        val opened = runCatching { startActivity(intent) }.isSuccess
        if (!opened) {
            Toast.makeText(this, getString(R.string.main_no_dialer, number), Toast.LENGTH_LONG).show()
        }
    }
}
