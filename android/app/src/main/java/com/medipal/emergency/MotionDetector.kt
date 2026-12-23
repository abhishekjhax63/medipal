package com.medipal.emergency

import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.roundToLong
import kotlin.math.sign
import kotlin.math.sqrt

/**
 * MEDIPAL · Smart Emergency SOS · on-device detection engine (Kotlin port).
 *
 * This is a faithful port of the web heuristic in
 * `src/services/emergency/detection.ts`. Both heuristics are deliberately
 * modest:
 *
 *  - [ShakeDetector] recognises a deliberate shake gesture: it is calibrated
 *    against the device's resting gravity, requires several direction reversals
 *    inside a short window, and then rests for a cooldown so one shake cannot
 *    raise a second alert.
 *  - [AccidentDetector] produces a *risk score* from an impact spike, a preceding
 *    free-fall and a sharp orientation change. The score is a heuristic number
 *    between 0 and 1. It is NOT a crash-detection guarantee and the UI must never
 *    present it as one; a value above the threshold is only ever a *suspected*
 *    event.
 *
 * Everything here is pure and takes an injectable [Clock] so the behaviour can be
 * tested without a real accelerometer or real time.
 */

/** Millisecond clock, injected so detection logic is testable. */
interface Clock {
    fun nowMillis(): Long
}

/** Default clock backed by the system wall clock. */
object SystemClock : Clock {
    override fun nowMillis(): Long = System.currentTimeMillis()
}

/** A single raw accelerometer sample, in m/s² including gravity. */
data class MotionSample(val x: Double, val y: Double, val z: Double, val at: Long)

/** A reading with derived magnitudes. */
data class MotionReading(
    val x: Double,
    val y: Double,
    val z: Double,
    /** |a| including gravity. At rest this is ≈ 9.81. */
    val magnitude: Double,
    /** |a| with the resting gravity baseline removed. At rest this is ≈ 0. */
    val dynamic: Double,
    val at: Long,
)

data class ShakeResult(
    val shaken: Boolean,
    val dynamic: Double,
    val jolts: Int,
    val reason: String,
)

data class AccidentResult(
    /** Heuristic risk between 0 and 1. Not an accuracy figure. */
    val risk: Double,
    val suspected: Boolean,
    val impact: Double,
    val freefall: Boolean,
    val orientationChange: Double,
    val reason: String,
)

const val STANDARD_GRAVITY: Double = 9.80665

fun rawMagnitude(x: Double, y: Double, z: Double): Double = sqrt(x * x + y * y + z * z)

fun clamp(value: Double, min: Double, max: Double): Double = minOf(max, maxOf(min, value))

/** A shake is harder to trigger at low sensitivity, easier at high sensitivity. */
fun shakeThresholdFor(sensitivity: Int): Double {
    val clamped = clamp(sensitivity.toDouble(), 1.0, 10.0)
    // sensitivity 10 → 5.5 m/s², sensitivity 1 → 19.3 m/s².
    return 21.0 - clamped * 1.55
}

/** Jolts required inside the window before a shake is accepted. */
fun shakesRequiredFor(sensitivity: Int): Int {
    val clamped = clamp(sensitivity.toDouble(), 1.0, 10.0)
    // Higher sensitivity needs fewer reversals.
    return when {
        clamped >= 8 -> 2
        clamped >= 4 -> 3
        else -> 4
    }
}

/**
 * The direction of a jolt, taken from the strongest axis of the raw acceleration.
 * Comparing this sign is what separates a genuine shake — which reverses
 * direction — from a steady push or a constant vibration, which never does.
 */
private fun dominantSign(sample: MotionSample): Double {
    val ax = abs(sample.x)
    val ay = abs(sample.y)
    val az = abs(sample.z)
    if (ax >= ay && ax >= az) return sign(sample.x)
    if (ay >= az) return sign(sample.y)
    return sign(sample.z)
}

private fun round3(value: Double): Double {
    val factor = 1000.0
    return (value * factor).roundToLong() / factor
}

/**
 * Stateful shake detector. Feed it samples with [push]; it answers with a boolean.
 * The first calibrate() call seeds the gravity baseline unless one was supplied.
 */
class ShakeDetector(
    sensitivity: Int,
    private val clock: Clock = SystemClock,
    private val windowMs: Long = 1_200L,
    private val cooldownMs: Long = 8_000L,
    private val minJoltGapMs: Long = 80L,
    gravity: Double = STANDARD_GRAVITY,
) {
    private val sensitivityLevel: Int = clamp(sensitivity.toDouble(), 1.0, 10.0).toInt()
    private var restingGravity: Double = gravity
    private val joltTimes = ArrayList<Long>()
    private var lastJoltSign = 0.0
    private var cooldownUntil = 0L

    /** Learns the resting gravity from a quiet set of samples. */
    fun calibrate(samples: List<MotionSample>): Double {
        val usable = samples.filter { it.x.isFinite() && it.y.isFinite() && it.z.isFinite() }
        if (usable.isEmpty()) return restingGravity
        val mean = usable.sumOf { rawMagnitude(it.x, it.y, it.z) } / usable.size
        // Only accept a plausible resting gravity; a sample taken mid-shake is ignored.
        if (mean > 6 && mean < 14) restingGravity = mean
        return restingGravity
    }

    val calibratedGravity: Double get() = restingGravity

    fun isCoolingDown(at: Long): Boolean = cooldownUntil > 0 && at < cooldownUntil

    /** Feeds one sample using the injected clock for its timestamp. */
    fun push(x: Double, y: Double, z: Double): ShakeResult =
        push(MotionSample(x, y, z, clock.nowMillis()))

    fun push(sample: MotionSample): ShakeResult {
        val magnitude = rawMagnitude(sample.x, sample.y, sample.z)
        val dynamic = magnitude - restingGravity
        val threshold = shakeThresholdFor(sensitivityLevel)

        if (cooldownUntil != 0L && sample.at < cooldownUntil) {
            return ShakeResult(false, round3(dynamic), joltTimes.size, "cooldown")
        }

        val sign = dominantSign(sample)
        if (abs(dynamic) >= threshold) {
            val last = joltTimes.lastOrNull() ?: 0L
            // Count a jolt only if it reverses direction and is suitably spaced out,
            // which is what distinguishes a shake from a steady vibration.
            if (sign != 0.0 && sign != lastJoltSign && sample.at - last >= minJoltGapMs) {
                joltTimes.add(sample.at)
                lastJoltSign = sign
            }
        }

        joltTimes.removeAll { sample.at - it > windowMs }

        val required = shakesRequiredFor(sensitivityLevel)
        if (joltTimes.size >= required) {
            joltTimes.clear()
            lastJoltSign = 0.0
            cooldownUntil = sample.at + cooldownMs
            return ShakeResult(true, round3(dynamic), required, "shake_detected")
        }

        return ShakeResult(false, round3(dynamic), joltTimes.size, "below_threshold")
    }
}

/**
 * Impact + free-fall + orientation heuristic. Still heuristic, still labelled
 * "possible" in the UI, but it refuses to fire on a single bump: an impact must
 * coincide with a preceding free-fall or a sharp orientation change.
 */
class AccidentDetector(
    sensitivity: Int,
    private val clock: Clock = SystemClock,
    gravity: Double = STANDARD_GRAVITY,
    riskThresholdOverride: Double? = null,
    private val freefallWindowMs: Long = 2_500L,
    private val orientationWindowMs: Long = 2_000L,
    private val cooldownMs: Long = 30_000L,
) {
    private val sensitivityLevel: Int = clamp(sensitivity.toDouble(), 1.0, 10.0).toInt()
    private val restingGravity: Double = gravity
    // Higher sensitivity → lower bar.
    private val riskThreshold: Double =
        riskThresholdOverride ?: clamp(0.72 - (sensitivityLevel - 1) * 0.018, 0.55, 0.72)

    private var lastFreefallAt = 0L
    private var lastImpactAt = 0L
    private val history = ArrayList<OrientationSample>()
    private var cooldownUntil = 0L

    private data class OrientationSample(val pitch: Double, val roll: Double, val at: Long)

    private fun impactFrom(magnitude: Double): Double =
        clamp((magnitude - 18.0) / (45.0 - 18.0), 0.0, 1.0)

    /** Feeds one sample using the injected clock for its timestamp. */
    fun push(x: Double, y: Double, z: Double): AccidentResult =
        push(MotionSample(x, y, z, clock.nowMillis()))

    fun push(sample: MotionSample): AccidentResult {
        val magnitude = rawMagnitude(sample.x, sample.y, sample.z)
        // Angle of the gravity vector — a proxy for how the device is held.
        val pitch = atan2(sample.y, sample.z)
        val roll = atan2(sample.x, sqrt(sample.y * sample.y + sample.z * sample.z))

        if (cooldownUntil != 0L && sample.at < cooldownUntil) {
            return AccidentResult(0.0, false, 0.0, false, 0.0, "cooldown")
        }

        // Free-fall: the device is briefly almost weightless.
        val isFreefall = magnitude < restingGravity * 0.35
        if (isFreefall) lastFreefallAt = sample.at

        val impact = impactFrom(magnitude)
        if (impact > 0) lastImpactAt = sample.at

        history.add(OrientationSample(pitch, roll, sample.at))
        history.removeAll { sample.at - it.at > orientationWindowMs }
        val orientationChange = orientationDeltaDegrees()

        val freefallBeforeImpact =
            lastFreefallAt > 0 &&
                lastImpactAt > 0 &&
                lastImpactAt - lastFreefallAt >= 0 &&
                lastImpactAt - lastFreefallAt <= freefallWindowMs

        // A lone bump must not fire: require either a preceding free-fall or a
        // substantial orientation change alongside the impact.
        val corroborated = freefallBeforeImpact || orientationChange >= 45

        val risk = round3(
            clamp(
                impact * 0.55 +
                    (if (freefallBeforeImpact) 0.2 else 0.0) +
                    clamp(orientationChange / 90, 0.0, 1.0) * 0.25,
                0.0,
                1.0,
            ),
        )

        val suspected = corroborated && risk >= riskThreshold
        if (suspected) {
            cooldownUntil = sample.at + cooldownMs
            lastFreefallAt = 0
            lastImpactAt = 0
            history.clear()
        }

        val reason = when {
            suspected -> "possible_accident"
            impact == 0.0 -> "no_impact"
            corroborated -> "below_risk_threshold"
            else -> "impact_only"
        }

        return AccidentResult(
            risk = risk,
            suspected = suspected,
            impact = round3(impact),
            freefall = freefallBeforeImpact,
            orientationChange = round3(orientationChange),
            reason = reason,
        )
    }

    private fun orientationDeltaDegrees(): Double {
        if (history.size < 2) return 0.0
        val first = history.first()
        val last = history.last()
        val dp = last.pitch - first.pitch
        val dr = last.roll - first.roll
        return abs((dp + dr) * (180.0 / Math.PI))
    }
}

/** A suspected motion event. Never a confirmed accident. */
data class MotionEvent(
    val type: Type,
    /** Risk estimate in 0..1 for an accident; null for a shake. Not an accuracy figure. */
    val risk: Double?,
    val at: Long,
) {
    enum class Type { SHAKE_SUSPECTED, ACCIDENT_SUSPECTED }
}

/**
 * Convenience façade combining both detectors for the monitoring service. It
 * runs the accident heuristic first because an accident is the more serious of
 * the two suspected events.
 */
class MotionDetector(
    shakeSensitivity: Int,
    accidentSensitivity: Int,
    clock: Clock = SystemClock,
) {
    private val shakeDetector = ShakeDetector(shakeSensitivity, clock)
    private val accidentDetector = AccidentDetector(accidentSensitivity, clock)

    val calibratedGravity: Double get() = shakeDetector.calibratedGravity

    fun calibrate(samples: List<MotionSample>) {
        shakeDetector.calibrate(samples)
    }

    /** Feeds one sample; returns the suspected event it produced, or null. */
    fun push(sample: MotionSample): MotionEvent? {
        val accident = accidentDetector.push(sample)
        if (accident.suspected) {
            return MotionEvent(MotionEvent.Type.ACCIDENT_SUSPECTED, accident.risk, sample.at)
        }
        val shake = shakeDetector.push(sample)
        if (shake.shaken) {
            return MotionEvent(MotionEvent.Type.SHAKE_SUSPECTED, null, sample.at)
        }
        return null
    }
}
