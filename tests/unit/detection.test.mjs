/**
 * §3B / §3C — the on-device detection engine's honesty invariants.
 *
 * Two rules this file exists to protect:
 *
 *   1. A sensor reading can never be presented as a certainty. A shake requires
 *      several direction reversals inside a window, and an accident score is a
 *      heuristic `risk` between 0 and 1 — never an accuracy figure and never
 *      `confirmed`.
 *   2. A single bump must not fire. The accident detector only raises a
 *      suspicion when an impact is corroborated by a preceding free-fall or a
 *      sharp orientation change.
 *
 * Both detectors take an injected clock through the sample's `at`, so every
 * assertion is deterministic — no real accelerometer and no real time.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  STANDARD_GRAVITY,
  rawMagnitude,
  shakeThresholdFor,
  shakesRequiredFor,
  clamp,
  ShakeDetector,
  AccidentDetector,
} from "../../src/services/emergency/detection.ts";

/** A sample giving an explicit magnitude vector along +X at time `at`. */
const sample = (x, y, z, at) => ({ x, y, z, at });

/** A resting sample: raw magnitude ≈ standard gravity. */
const rest = (at) => sample(0, 0, STANDARD_GRAVITY, at);

describe("detection primitives (§3B, §3C)", () => {
  it("computes the raw magnitude of an acceleration vector", () => {
    assert.equal(rawMagnitude(3, 4, 0), 5);
    assert.equal(Number(rawMagnitude(0, 0, STANDARD_GRAVITY).toFixed(4)), Number(STANDARD_GRAVITY.toFixed(4)));
  });

  it("clamps a value into a closed range", () => {
    assert.equal(clamp(5, 1, 10), 5);
    assert.equal(clamp(0, 1, 10), 1);
    assert.equal(clamp(99, 1, 10), 10);
  });

  it("lowers the shake threshold as sensitivity rises, but never below a floor", () => {
    const low = shakeThresholdFor(1);
    const high = shakeThresholdFor(10);
    assert.ok(high < low, "a higher sensitivity must be easier to trigger");
    // sensitivity 1 → 19.45 m/s², sensitivity 10 → 5.5 m/s².
    assert.ok(Math.abs(low - 19.45) < 1e-9);
    assert.equal(Number(high.toFixed(1)), 5.5);
    // Out-of-range sensitivity is clamped rather than extrapolated.
    assert.equal(shakeThresholdFor(0), shakeThresholdFor(1));
    assert.equal(shakeThresholdFor(50), shakeThresholdFor(10));
  });

  it("requires fewer reversals as sensitivity rises", () => {
    assert.equal(shakesRequiredFor(1), 4);
    assert.equal(shakesRequiredFor(5), 3);
    assert.equal(shakesRequiredFor(9), 2);
  });
});

describe("ShakeDetector (§3B)", () => {
  it("does not fire on a single jolt", () => {
    const detector = new ShakeDetector({ sensitivity: 6 });
    // One strong jolt well past the threshold.
    const result = detector.push(sample(20, 0, STANDARD_GRAVITY, 1000));
    assert.equal(result.shaken, false);
    assert.equal(result.reason, "below_threshold");
  });

  it("does not fire on a steady push that never reverses direction", () => {
    const detector = new ShakeDetector({ sensitivity: 6, windowMs: 1200 });
    let last = { shaken: false };
    // The same direction, repeated beyond the minimum gap — not a reversal.
    for (let i = 0; i < 10; i += 1) {
      last = detector.push(sample(20, 0, STANDARD_GRAVITY, 1000 + i * 120));
    }
    assert.equal(last.shaken, false);
  });

  it("fires on several alternating jolts inside the window", () => {
    const detector = new ShakeDetector({ sensitivity: 9, windowMs: 1200, minJoltGapMs: 50 });
    let fired = null;
    const directions = [1, -1, 1, -1];
    let at = 1000;
    for (const dir of directions) {
      at += 120;
      const result = detector.push(sample(dir * 20, 0, STANDARD_GRAVITY, at));
      if (result.shaken) fired = result;
    }
    assert.ok(fired, "four alternating jolts at high sensitivity must fire");
    assert.equal(fired.reason, "shake_detected");
    assert.equal(fired.jolts, shakesRequiredFor(9));
  });

  it("ignores a jolt that is closer than the minimum gap", () => {
    // Three reversing jolts 100 ms apart under a 300 ms minimum gap: only the
    // first is spaced far enough to count, so three jolts cannot reach the bar.
    const detector = new ShakeDetector({ sensitivity: 5, windowMs: 1200, minJoltGapMs: 300 });
    let last = null;
    for (let i = 0; i < 3; i += 1) {
      const dir = i % 2 === 0 ? 1 : -1;
      last = detector.push(sample(dir * 22, 0, STANDARD_GRAVITY, 1000 + i * 100));
    }
    assert.equal(last.shaken, false, "jolts closer than the gap must not accumulate");
    assert.ok(last.jolts <= 1, "only the first jolt was spaced far enough to count");
  });

  it("rests for the cooldown so one shake cannot raise a second alert", () => {
    const detector = new ShakeDetector({ sensitivity: 9, windowMs: 1200, cooldownMs: 8000, minJoltGapMs: 50 });
    let fired = false;
    let at = 1000;
    for (const dir of [1, -1, 1, -1]) {
      at += 120;
      fired = detector.push(sample(dir * 20, 0, STANDARD_GRAVITY, at)).shaken || fired;
    }
    assert.equal(fired, true);

    assert.equal(detector.isCoolingDown(at + 100), true);
    const during = detector.push(sample(-20, 0, STANDARD_GRAVITY, at + 120));
    assert.equal(during.shaken, false);
    assert.equal(during.reason, "cooldown");

    assert.equal(detector.isCoolingDown(at + 9000), false);
  });

  it("learns a plausible resting gravity during calibration but ignores a mid-shake sample", () => {
    const detector = new ShakeDetector({ sensitivity: 6 });
    detector.calibrate([rest(1), rest(2), rest(3)]);
    assert.equal(Number(detector.calibratedGravity.toFixed(2)), Number(STANDARD_GRAVITY.toFixed(2)));

    detector.calibrate([sample(40, 40, 40, 4)]);
    assert.equal(
      Number(detector.calibratedGravity.toFixed(2)),
      Number(STANDARD_GRAVITY.toFixed(2)),
      "a 69 m/s² sample is not a resting baseline",
    );
  });
});

describe("AccidentDetector (§3C)", () => {
  /** A crash trace: free-fall, then a hard impact, then a tumble. */
  function crash(detector, startAt) {
    let at = startAt;
    let last = null;
    // Free-fall: near weightless.
    for (let i = 0; i < 5; i += 1) {
      at += 100;
      last = detector.push(sample(0, 0, 1, at));
    }
    // Impact: a hard spike.
    at += 100;
    last = detector.push(sample(0, 0, 50, at));
    return { last, at };
  }

  it("never reports an accuracy figure — the risk is a 0…1 heuristic", () => {
    const detector = new AccidentDetector({ sensitivity: 8 });
    const { last } = crash(detector, 1000);
    assert.ok(last.risk >= 0 && last.risk <= 1, "the risk score stays inside 0…1");
    assert.equal(typeof last.suspected, "boolean");
  });

  it("refuses to fire on a lone bump with no corroboration", () => {
    const detector = new AccidentDetector({ sensitivity: 8 });
    // A single hard knock from a resting hold, no free-fall, no turn.
    const result = detector.push(sample(0, 0, 50, 1000));
    assert.equal(result.suspected, false);
    assert.equal(result.reason, "impact_only");
  });

  it("raises a suspicion when an impact follows a free-fall", () => {
    const detector = new AccidentDetector({ sensitivity: 8 });
    const { last } = crash(detector, 1000);
    assert.equal(last.freefall, true);
    assert.equal(last.suspected, true);
    assert.equal(last.reason, "possible_accident");
  });

  it("rests for a long cooldown after a suspected accident", () => {
    const detector = new AccidentDetector({ sensitivity: 8, cooldownMs: 30_000 });
    const { at } = crash(detector, 1000);
    const during = detector.push(sample(0, 0, 50, at + 200));
    assert.equal(during.suspected, false);
    assert.equal(during.reason, "cooldown");
  });

  it("is harder to trip at low sensitivity than at high sensitivity", () => {
    // A corroborated event whose risk lands between the two thresholds: a short
    // free-fall into a firm knock (magnitude 40) with no orientation change.
    //   risk = impact·0.55 + 0.2 = (40−18)/27·0.55 + 0.2 ≈ 0.648
    // Sensitivity 10 bars at 0.558 (fires); sensitivity 1 bars at 0.72 (does not).
    function trace(detector) {
      let at = 1000;
      at += 100; detector.push(sample(0, 0, 1, at)); // brief near-weightlessness
      at += 100; return detector.push(sample(0, 0, 40, at)); // firm impact
    }

    const highResult = trace(new AccidentDetector({ sensitivity: 10 }));
    const lowResult = trace(new AccidentDetector({ sensitivity: 1 }));

    assert.equal(highResult.risk, lowResult.risk, "the same trace yields the same heuristic risk");
    assert.equal(highResult.suspected, true, "high sensitivity crosses the lower bar");
    assert.equal(lowResult.suspected, false, "low sensitivity keeps the higher bar and holds back");
  });

  it("reports no impact when the device is merely resting", () => {
    const detector = new AccidentDetector({ sensitivity: 5 });
    const result = detector.push(rest(1000));
    assert.equal(result.impact, 0);
    assert.equal(result.suspected, false);
    assert.equal(result.reason, "no_impact");
  });
});
