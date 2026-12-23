package com.medipal.emergency

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Unit tests for the ported detection heuristic. The detectors take an injectable
 * clock / explicit sample timestamps, so these run without any Android runtime.
 */
class MotionDetectorTest {

    // ---- helpers --------------------------------------------------------------

    private fun sample(x: Double, y: Double, z: Double, at: Long) = MotionSample(x, y, z, at)

    // ---- pure helpers ---------------------------------------------------------

    @Test
    fun shakeThreshold_matchesWebFormula() {
        assertEquals(19.45, shakeThresholdFor(1), 1e-9)
        assertEquals(5.5, shakeThresholdFor(10), 1e-9)
        // Out-of-range values are clamped.
        assertEquals(shakeThresholdFor(1), shakeThresholdFor(0), 1e-9)
        assertEquals(shakeThresholdFor(10), shakeThresholdFor(11), 1e-9)
    }

    @Test
    fun shakesRequired_matchesWebFormula() {
        assertEquals(4, shakesRequiredFor(1))
        assertEquals(3, shakesRequiredFor(5))
        assertEquals(2, shakesRequiredFor(8))
        assertEquals(2, shakesRequiredFor(10))
    }

    // ---- shake ----------------------------------------------------------------

    @Test
    fun alternatingJolts_triggerShake() {
        val detector = ShakeDetector(sensitivity = 6)
        assertFalse(detector.push(sample(25.0, 0.0, 0.0, 1000)).shaken)
        assertFalse(detector.push(sample(-25.0, 0.0, 0.0, 1100)).shaken)
        val result = detector.push(sample(25.0, 0.0, 0.0, 1200))
        assertTrue(result.shaken)
        assertEquals("shake_detected", result.reason)
        assertEquals(3, result.jolts)
    }

    @Test
    fun steadyPush_doesNotTriggerShake() {
        val detector = ShakeDetector(sensitivity = 6)
        var shaken = false
        for (t in 0 until 10) {
            shaken = shaken || detector.push(sample(25.0, 0.0, 0.0, 1000L + t * 100L)).shaken
        }
        assertFalse("A constant push must never count as a shake", shaken)
    }

    @Test
    fun singleJolt_doesNotTriggerShake() {
        val detector = ShakeDetector(sensitivity = 6)
        assertFalse(detector.push(sample(25.0, 0.0, 0.0, 1000)).shaken)
    }

    @Test
    fun cooldown_blocksImmediateRepeat() {
        val detector = ShakeDetector(sensitivity = 6)
        detector.push(sample(25.0, 0.0, 0.0, 1000))
        detector.push(sample(-25.0, 0.0, 0.0, 1100))
        assertTrue(detector.push(sample(25.0, 0.0, 0.0, 1200)).shaken)
        assertTrue(detector.isCoolingDown(1300))

        val blocked = detector.push(sample(-25.0, 0.0, 0.0, 1300))
        assertFalse(blocked.shaken)
        assertEquals("cooldown", blocked.reason)
    }

    @Test
    fun calibrate_learnsPlausibleRestingGravity() {
        val detector = ShakeDetector(sensitivity = 6)
        val gravity = detector.calibrate(
            listOf(
                sample(0.0, 0.0, 9.7, 0),
                sample(0.0, 0.2, 9.8, 10),
                sample(0.1, 0.0, 9.9, 20),
            ),
        )
        assertTrue(gravity in 6.0..14.0)
        assertEquals(gravity, detector.calibratedGravity, 1e-9)
    }

    @Test
    fun calibrate_ignoresImplausibleGravity() {
        val detector = ShakeDetector(sensitivity = 6)
        val gravity = detector.calibrate(listOf(sample(0.0, 0.0, 40.0, 0)))
        assertEquals(STANDARD_GRAVITY, gravity, 1e-9)
    }

    // ---- accident -------------------------------------------------------------

    @Test
    fun freefallThenImpact_isSuspected() {
        val detector = AccidentDetector(sensitivity = 6)
        // Free-fall: near-weightless.
        assertFalse(detector.push(sample(0.0, 0.0, 0.0, 1000)).suspected)
        // Impact shortly after.
        val result = detector.push(sample(0.0, 0.0, 40.0, 1200))
        assertTrue(result.suspected)
        assertTrue(result.freefall)
        assertTrue(result.risk >= 0.63)
        assertEquals("possible_accident", result.reason)
    }

    @Test
    fun loneBump_isNotSuspected() {
        val detector = AccidentDetector(sensitivity = 6)
        val result = detector.push(sample(0.0, 0.0, 40.0, 1000))
        assertFalse("A lone bump must not be reported as an accident", result.suspected)
        assertEquals("impact_only", result.reason)
    }

    @Test
    fun accidentCooldown_blocksRepeat() {
        val detector = AccidentDetector(sensitivity = 6)
        detector.push(sample(0.0, 0.0, 0.0, 1000))
        assertTrue(detector.push(sample(0.0, 0.0, 40.0, 1200)).suspected)

        val blocked = detector.push(sample(0.0, 0.0, 0.0, 1300))
        assertFalse(blocked.suspected)
        assertEquals("cooldown", blocked.reason)
    }

    @Test
    fun risk_isRoundedToThreeDecimals() {
        val detector = AccidentDetector(sensitivity = 6)
        detector.push(sample(0.0, 0.0, 0.0, 1000))
        val result = detector.push(sample(0.0, 0.0, 40.0, 1200))
        // 0.648... → 0.648 after the web's 3-decimal rounding.
        assertEquals(0.648, result.risk, 1e-9)
    }

    // ---- façade ---------------------------------------------------------------

    @Test
    fun facade_reportsAccident() {
        val detector = MotionDetector(shakeSensitivity = 6, accidentSensitivity = 6)
        detector.push(sample(0.0, 0.0, 0.0, 1000))
        val event = detector.push(sample(0.0, 0.0, 40.0, 1200))
        assertEquals(MotionEvent.Type.ACCIDENT_SUSPECTED, event?.type)
    }

    @Test
    fun facade_quietSamples_produceNoEvent() {
        val detector = MotionDetector(shakeSensitivity = 6, accidentSensitivity = 6)
        // At-rest magnitude ≈ gravity: neither free-fall, impact nor shake.
        assertNull(detector.push(sample(0.0, 0.0, 9.80665, 1000)))
    }
}
