package com.medipal.emergency

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat

/**
 * MEDIPAL · Smart Emergency SOS · foreground monitoring service.
 *
 * Samples the accelerometer (and gyroscope) and feeds them into the ported
 * detector. When detection produces a *suspected* event it raises the countdown
 * screen. It never places a call and never claims an accident happened — it only
 * ever surfaces a "possible" event for the user to confirm.
 *
 * Start/stop is driven entirely by [Intent] actions so the UI stays in control.
 */
class EmergencyMonitorService : Service(), SensorEventListener {

    private lateinit var sensorManager: SensorManager
    private lateinit var notificationManager: NotificationManager
    private lateinit var detector: MotionDetector
    private var accelerometer: Sensor? = null
    private var gyroscope: Sensor? = null
    private var wakeLock: PowerManager.WakeLock? = null

    private var running = false
    private var calibrating = false
    private var calibrationStartAt = 0L
    private val calibrationSamples = ArrayList<MotionSample>()
    private var lastAccelerationBroadcastAt = 0L
    private var lastAlertAt = 0L

    override fun onCreate() {
        super.onCreate()
        sensorManager = getSystemService(Context.SENSOR_SERVICE) as SensorManager
        notificationManager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        accelerometer = sensorManager.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)
        gyroscope = sensorManager.getDefaultSensor(Sensor.TYPE_GYROSCOPE)
        detector = MotionDetector(SHAKE_SENSITIVITY, ACCIDENT_SENSITIVITY, SystemClock)
        createNotificationChannels()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_START -> startMonitoring()
            ACTION_STOP -> {
                stopMonitoring()
                stopSelf()
                return START_NOT_STICKY
            }
        }
        return START_STICKY
    }

    private fun startMonitoring() {
        if (running) return
        running = true

        // Must be foreground with a valid type. The "health" type only exists on
        // API 34+, so it is passed only there; older platforms get no specific type.
        val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            ServiceInfo.FOREGROUND_SERVICE_TYPE_HEALTH
        } else {
            0
        }
        ServiceCompat.startForeground(this, NOTIFICATION_ID, buildMonitoringNotification(), type)

        acquireWakeLock()

        calibrating = true
        calibrationSamples.clear()
        calibrationStartAt = SystemClock.nowMillis()

        accelerometer?.let {
            sensorManager.registerListener(this, it, SensorManager.SENSOR_DELAY_GAME)
        }
        gyroscope?.let {
            sensorManager.registerListener(this, it, SensorManager.SENSOR_DELAY_GAME)
        }

        broadcastStatus(true)
    }

    private fun stopMonitoring() {
        if (!running) return
        running = false
        sensorManager.unregisterListener(this)
        releaseWakeLock()
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        notificationManager.cancel(ALERT_NOTIFICATION_ID)
        broadcastStatus(false)
    }

    override fun onDestroy() {
        sensorManager.unregisterListener(this)
        releaseWakeLock()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    // ---- sensors --------------------------------------------------------------

    override fun onSensorChanged(event: SensorEvent) {
        // The ported heuristic is accelerometer-based; the gyroscope is sampled so
        // it is available and its listener requirement is met, but it does not
        // change the detection result.
        if (event.sensor.type != Sensor.TYPE_ACCELEROMETER) return

        val sample = MotionSample(
            x = event.values[0].toDouble(),
            y = event.values[1].toDouble(),
            z = event.values[2].toDouble(),
            at = SystemClock.nowMillis(),
        )

        if (calibrating) {
            calibrationSamples.add(sample)
            if (sample.at - calibrationStartAt >= CALIBRATION_MS) {
                detector.calibrate(calibrationSamples)
                calibrationSamples.clear()
                calibrating = false
            }
            return
        }

        broadcastAcceleration(sample)

        val detected = detector.push(sample) ?: return
        // Cool down so one physical episode cannot raise a burst of alerts.
        if (sample.at - lastAlertAt < ALERT_COOLDOWN_MS) return
        lastAlertAt = sample.at
        raiseAlert(detected)
    }

    override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) = Unit

    // ---- alert ----------------------------------------------------------------

    private fun raiseAlert(event: MotionEvent) {
        val trigger = when (event.type) {
            MotionEvent.Type.SHAKE_SUSPECTED -> TRIGGER_SHAKE
            MotionEvent.Type.ACCIDENT_SUSPECTED -> TRIGGER_ACCIDENT
        }

        val alertIntent = Intent(this, EmergencyAlertActivity::class.java).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            putExtra(EmergencyAlertActivity.EXTRA_TRIGGER, trigger)
            event.risk?.let { putExtra(EmergencyAlertActivity.EXTRA_RISK, it) }
        }

        // Try to show the countdown immediately (works while the app is visible).
        // If the OS blocks a background activity start, the full-screen-intent
        // notification below is the fallback the platform uses instead.
        runCatching { startActivity(alertIntent) }

        val fullScreenIntent = PendingIntent.getActivity(
            this,
            REQUEST_ALERT,
            alertIntent,
            pendingIntentFlags(),
        )
        val notification = NotificationCompat.Builder(this, ALERT_CHANNEL_ID)
            .setContentTitle(getString(R.string.alert_notification_title))
            .setContentText(getString(R.string.alert_notification_text))
            .setSmallIcon(R.drawable.ic_launcher)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setAutoCancel(true)
            .setFullScreenIntent(fullScreenIntent, true)
            .build()
        runCatching { notificationManager.notify(ALERT_NOTIFICATION_ID, notification) }

        broadcastDetection(trigger, event.risk)
    }

    // ---- notifications --------------------------------------------------------

    private fun createNotificationChannels() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return

        val monitor = NotificationChannel(
            MONITOR_CHANNEL_ID,
            getString(R.string.notification_monitor_channel_name),
            NotificationManager.IMPORTANCE_LOW,
        ).apply {
            description = getString(R.string.notification_monitor_channel_description)
        }
        val alert = NotificationChannel(
            ALERT_CHANNEL_ID,
            getString(R.string.notification_alert_channel_name),
            NotificationManager.IMPORTANCE_HIGH,
        ).apply {
            description = getString(R.string.notification_alert_channel_description)
        }
        notificationManager.createNotificationChannels(listOf(monitor, alert))
    }

    private fun buildMonitoringNotification(): Notification {
        val contentIntent = PendingIntent.getActivity(
            this,
            REQUEST_OPEN,
            Intent(this, MainActivity::class.java).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            },
            pendingIntentFlags(),
        )
        return NotificationCompat.Builder(this, MONITOR_CHANNEL_ID)
            .setContentTitle(getString(R.string.notification_monitor_title))
            .setContentText(getString(R.string.notification_monitor_text))
            .setSmallIcon(R.drawable.ic_launcher)
            .setOngoing(true)
            .setContentIntent(contentIntent)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build()
    }

    // ---- broadcasts (internal to the app) -------------------------------------

    private fun broadcastStatus(isRunning: Boolean) {
        sendLocal(Intent(ACTION_STATUS).putExtra(EXTRA_RUNNING, isRunning))
    }

    private fun broadcastAcceleration(sample: MotionSample) {
        // Throttle: the UI only needs a human-readable live readout.
        if (sample.at - lastAccelerationBroadcastAt < ACCELERATION_BROADCAST_MS) return
        lastAccelerationBroadcastAt = sample.at
        val magnitude = rawMagnitude(sample.x, sample.y, sample.z)
        val dynamic = magnitude - detector.calibratedGravity
        sendLocal(
            Intent(ACTION_ACCELERATION)
                .putExtra(EXTRA_MAGNITUDE, magnitude)
                .putExtra(EXTRA_DYNAMIC, dynamic),
        )
    }

    private fun broadcastDetection(trigger: String, risk: Double?) {
        val intent = Intent(ACTION_DETECTION).putExtra(EXTRA_TRIGGER, trigger)
        risk?.let { intent.putExtra(EXTRA_RISK, it) }
        sendLocal(intent)
    }

    private fun sendLocal(intent: Intent) {
        intent.setPackage(packageName)
        sendBroadcast(intent)
    }

    // ---- wake lock ------------------------------------------------------------

    private fun acquireWakeLock() {
        if (wakeLock?.isHeld == true) return
        val power = getSystemService(Context.POWER_SERVICE) as PowerManager
        wakeLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, WAKE_LOCK_TAG).apply {
            setReferenceCounted(false)
            acquire()
        }
    }

    private fun releaseWakeLock() {
        wakeLock?.let { if (it.isHeld) it.release() }
        wakeLock = null
    }

    private fun pendingIntentFlags(): Int =
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE

    companion object {
        const val ACTION_START = "com.medipal.emergency.action.START"
        const val ACTION_STOP = "com.medipal.emergency.action.STOP"
        const val ACTION_ACCELERATION = "com.medipal.emergency.action.ACCELERATION"
        const val ACTION_DETECTION = "com.medipal.emergency.action.DETECTION"
        const val ACTION_STATUS = "com.medipal.emergency.action.STATUS"

        const val EXTRA_RUNNING = "extra_running"
        const val EXTRA_MAGNITUDE = "extra_magnitude"
        const val EXTRA_DYNAMIC = "extra_dynamic"
        const val EXTRA_TRIGGER = "extra_trigger"
        const val EXTRA_RISK = "extra_risk"

        private const val MONITOR_CHANNEL_ID = "medipal_emergency_monitor"
        private const val ALERT_CHANNEL_ID = "medipal_emergency_alert"
        private const val NOTIFICATION_ID = 4711
        private const val ALERT_NOTIFICATION_ID = 4712
        private const val REQUEST_OPEN = 2000
        private const val REQUEST_ALERT = 2001

        // Sensitivity 1..10. 6 is a moderate default for both heuristics.
        private const val SHAKE_SENSITIVITY = 6
        private const val ACCIDENT_SENSITIVITY = 6
        private const val CALIBRATION_MS = 1_000L
        private const val ACCELERATION_BROADCAST_MS = 200L
        private const val ALERT_COOLDOWN_MS = 10_000L
        private const val WAKE_LOCK_TAG = "medipal:emergency-monitor"

        /** Starts monitoring from anywhere in the app. */
        fun start(context: Context) {
            val intent = Intent(context, EmergencyMonitorService::class.java).setAction(ACTION_START)
            ContextCompat.startForegroundService(context, intent)
        }

        /** Stops monitoring. */
        fun stop(context: Context) {
            val intent = Intent(context, EmergencyMonitorService::class.java).setAction(ACTION_STOP)
            runCatching { context.startService(intent) }
        }
    }
}
