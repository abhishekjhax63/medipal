package com.medipal.emergency

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.location.LocationManager
import android.os.Build
import android.os.Bundle
import android.os.CountDownTimer
import android.os.Handler
import android.os.Looper
import android.view.View
import android.widget.Button
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import java.util.UUID

/**
 * MEDIPAL · Smart Emergency SOS · countdown / confirmation screen.
 *
 * Mirrors the web `CountdownOverlay`. It is deliberately hard to miss and easy
 * to dismiss: an accidental trigger must be cancellable in one tap. It never
 * places a phone call — the only way to dial is for the user to tap a `tel:`
 * link elsewhere in the app.
 *
 * Behaviour:
 *  - "I'M SAFE" cancels immediately and sends nothing.
 *  - "SEND SOS NOW" posts the incident straight away.
 *  - If the countdown reaches zero, the emergency is submitted (matching the web
 *    client, where a non-cancelled countdown proceeds).
 */
class EmergencyAlertActivity : AppCompatActivity() {

    private lateinit var primaryStatus: TextView
    private lateinit var countdownLabel: TextView
    private lateinit var riskLabel: TextView
    private lateinit var sendButton: Button
    private lateinit var safeButton: Button

    private var countdownTimer: CountDownTimer? = null
    private var submitted = false
    private var trigger: String = TRIGGER_ACCIDENT
    private var riskScore: Double? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_alert)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true)
            setTurnScreenOn(true)
        }

        trigger = intent.getStringExtra(EXTRA_TRIGGER)?.takeIf { it.isNotBlank() } ?: TRIGGER_ACCIDENT
        riskScore = intent.let {
            if (it.hasExtra(EXTRA_RISK)) it.getDoubleExtra(EXTRA_RISK, 0.0) else null
        }

        primaryStatus = findViewById(R.id.alert_status)
        countdownLabel = findViewById(R.id.alert_countdown)
        riskLabel = findViewById(R.id.alert_risk)
        sendButton = findViewById(R.id.alert_send)
        safeButton = findViewById(R.id.alert_safe)

        bindTriggerCopy()
        bindRisk()

        sendButton.setOnClickListener { confirmAndSubmit() }
        safeButton.setOnClickListener { markSafe() }

        startCountdown()
    }

    private fun bindTriggerCopy() {
        val titleRes: Int
        val bodyRes: Int
        when (trigger) {
            TRIGGER_SHAKE -> {
                titleRes = R.string.alert_reason_shake_title
                bodyRes = R.string.alert_reason_shake_body
            }
            // A voice-triggered or manually triggered SOS is the user's own
            // request, not a sensor guess, so it must not borrow the
            // "possible accident" wording.
            TRIGGER_MANUAL -> {
                titleRes = R.string.alert_reason_manual_title
                bodyRes = R.string.alert_reason_manual_body
            }
            else -> {
                titleRes = R.string.alert_reason_accident_title
                bodyRes = R.string.alert_reason_accident_body
            }
        }
        findViewById<TextView>(R.id.alert_title).text = getString(titleRes)
        findViewById<TextView>(R.id.alert_body).text = getString(bodyRes)
    }

    private fun bindRisk() {
        // The risk estimate is shown only as a heuristic, never as an accuracy figure.
        if (riskScore != null) {
            riskLabel.text = getString(R.string.alert_risk, ((riskScore ?: 0.0) * 100).toInt())
            riskLabel.visibility = View.VISIBLE
        } else {
            riskLabel.visibility = View.GONE
        }
    }

    private fun startCountdown() {
        countdownTimer = object : CountDownTimer(COUNTDOWN_SECONDS * 1000L, 1000L) {
            override fun onTick(millisUntilFinished: Long) {
                val seconds = ((millisUntilFinished + 999) / 1000).toInt()
                countdownLabel.text = seconds.toString()
            }

            override fun onFinish() {
                countdownLabel.text = "0"
                // Non-cancelled countdown proceeds, matching the web client.
                confirmAndSubmit()
            }
        }.start()
    }

    /** "I'M SAFE": cancel and send nothing. */
    private fun markSafe() {
        countdownTimer?.cancel()
        Toast.makeText(this, getString(R.string.alert_cancelled), Toast.LENGTH_SHORT).show()
        finish()
    }

    private fun confirmAndSubmit() {
        if (submitted) return
        submitted = true
        countdownTimer?.cancel()
        countdownLabel.text = getString(R.string.alert_sending_short)
        sendButton.isEnabled = false
        safeButton.isEnabled = false
        primaryStatus.text = getString(R.string.alert_sending)

        val request = buildRequest()
        val payloadJson = EmergencyApi.encode(request)
        val baseUrl = BuildConfig.MEDIPAL_BASE_URL

        // Network on a background thread; UI updates back on the main thread.
        Thread {
            val outcome = EmergencyApi.post(baseUrl, payloadJson)
            Handler(Looper.getMainLooper()).post { renderOutcome(outcome, payloadJson) }
        }.start()
    }

    private fun buildRequest(): IncidentRequest {
        val ownerRef = OwnerIdentity.get(this)
        // Idempotency key so a retry cannot create a duplicate incident.
        val idempotencyKey = "android-" + trigger + "-" + UUID.randomUUID().toString().take(8)
        return IncidentRequest(
            ownerRef = ownerRef,
            trigger = trigger,
            platform = PLATFORM_ANDROID,
            idempotencyKey = idempotencyKey,
            riskScore = riskScore,
            location = lastKnownLocation(),
        )
    }

    private fun renderOutcome(outcome: IncidentOutcome, payloadJson: String) {
        when (outcome) {
            is IncidentOutcome.Sent -> {
                val ref = outcome.publicRef ?: getString(R.string.alert_reference_unknown)
                primaryStatus.text = if (outcome.duplicate) {
                    getString(R.string.alert_sent_duplicate, ref)
                } else {
                    getString(R.string.alert_sent, ref)
                }
                sendButton.isEnabled = false
                sendButton.visibility = View.GONE
                safeButton.isEnabled = true
                safeButton.text = getString(R.string.alert_button_dismiss)
                safeButton.setOnClickListener { finish() }
            }

            is IncidentOutcome.Failed -> {
                // Never show success. Queue it and say plainly that it was NOT sent.
                PendingIncidentStore.enqueue(this, payloadJson)
                primaryStatus.text = getString(R.string.alert_not_sent, outcome.message)
                sendButton.isEnabled = true
                sendButton.text = getString(R.string.alert_button_retry)
                safeButton.isEnabled = true
                safeButton.text = getString(R.string.alert_button_dismiss)
                safeButton.setOnClickListener { finish() }
            }
        }
    }

    /**
     * Last known fix, only when the user has granted a location permission. No
     * active fix is requested here, and a missing location never blocks the SOS.
     */
    private fun lastKnownLocation(): EmergencyLocation? {
        val fineGranted = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) ==
            PackageManager.PERMISSION_GRANTED
        val coarseGranted = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) ==
            PackageManager.PERMISSION_GRANTED
        if (!fineGranted && !coarseGranted) return null

        return runCatching {
            val manager = getSystemService(Context.LOCATION_SERVICE) as LocationManager
            val providers = listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER)
            // Lower accuracy value = more precise fix; prefer the most precise one.
            val best = providers
                .mapNotNull { provider -> runCatching { manager.getLastKnownLocation(provider) }.getOrNull() }
                .minByOrNull { it.accuracy }
            best?.let {
                EmergencyLocation(
                    latitude = it.latitude,
                    longitude = it.longitude,
                    accuracyMeters = if (it.hasAccuracy()) it.accuracy.toInt() else null,
                    source = "last_known",
                )
            }
        }.getOrNull()
    }

    override fun onDestroy() {
        countdownTimer?.cancel()
        super.onDestroy()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        // A second detection while this is showing: refresh the cause if provided.
        intent.getStringExtra(EXTRA_TRIGGER)?.let { updated ->
            if (updated != trigger) {
                trigger = updated
                bindTriggerCopy()
            }
        }
    }

    companion object {
        const val EXTRA_TRIGGER = "extra_trigger"
        const val EXTRA_RISK = "extra_risk"
        private const val COUNTDOWN_SECONDS = 30
    }
}
