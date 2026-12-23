/**
 * MEDIPAL · Smart Emergency SOS · on-device detection engine.
 *
 * Two heuristics live here, and both are deliberately modest:
 *
 *  - `ShakeDetector` — recognises a deliberate shake gesture. It is calibrated
 *    against the device's own resting gravity, requires several direction
 *    reversals inside a short window, and then rests for a cooldown so one shake
 *    cannot raise a second alert.
 *  - `AccidentDetector` — produces a *risk score* from an impact spike, a
 *    preceding free-fall and a sharp change in device orientation. The score is
 *    a heuristic number between 0 and 1. It is NOT a crash-detection guarantee
 *    and the UI must never present it as one; a value above the threshold is
 *    always labelled "possible" and stored as `suspected`.
 *
 * Everything here is pure and takes an injectable clock so the behaviour can be
 * tested without a real accelerometer or real time.
 */

export type MotionSample = {
  x: number;
  y: number;
  z: number;
  /** Millisecond timestamp. */
  at: number;
};

export type MotionReading = {
  /** Raw acceleration including gravity, in m/s². */
  x: number;
  y: number;
  z: number;
  /** |a| including gravity. At rest this is ≈ 9.81. */
  magnitude: number;
  /** |a| with the resting gravity baseline removed. At rest this is ≈ 0. */
  dynamic: number;
  at: number;
};

export const STANDARD_GRAVITY = 9.80665;

export function rawMagnitude(x: number, y: number, z: number): number {
  return Math.sqrt(x * x + y * y + z * z);
}

/** A shake is harder to trigger at low sensitivity, easier at high sensitivity. */
export function shakeThresholdFor(sensitivity: number): number {
  const clamped = clamp(sensitivity, 1, 10);
  // sensitivity 10 → 5.5 m/s², sensitivity 1 → 19.3 m/s².
  return 21 - clamped * 1.55;
}

/** Jolts required inside the window before a shake is accepted. */
export function shakesRequiredFor(sensitivity: number): number {
  const clamped = clamp(sensitivity, 1, 10);
  // Higher sensitivity needs fewer reversals.
  return clamped >= 8 ? 2 : clamped >= 4 ? 3 : 4;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * The direction of a jolt, taken from the strongest axis of the raw
 * acceleration. Comparing this sign is what separates a genuine shake — which
 * reverses direction — from a steady push or a constant vibration, which never
 * does. The scalar `dynamic` magnitude is always positive, so it cannot be used
 * for this on its own.
 */
function dominantSign(sample: MotionSample): number {
  const ax = Math.abs(sample.x);
  const ay = Math.abs(sample.y);
  const az = Math.abs(sample.z);
  if (ax >= ay && ax >= az) return Math.sign(sample.x);
  if (ay >= az) return Math.sign(sample.y);
  return Math.sign(sample.z);
}

function round(value: number, places = 3): number {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
}

export type ShakeResult = {
  shaken: boolean;
  dynamic: number;
  jolts: number;
  reason: string;
};

export type ShakeDetectorOptions = {
  /** 1 (least sensitive) … 10 (most sensitive). */
  sensitivity: number;
  /** Rolling window in which the jolts must occur. */
  windowMs?: number;
  /** Rest period after a trigger before another can fire. */
  cooldownMs?: number;
  /** Resting gravity magnitude measured during calibration. */
  gravity?: number;
  /** Minimum milliseconds between two jolts for them to count as a reversal. */
  minJoltGapMs?: number;
};

/**
 * Stateful shake detector. Feed it samples with `push()`; it answers with a
 * boolean. The first sample is used to seed the gravity baseline unless one was
 * supplied through calibration.
 */
export class ShakeDetector {
  private readonly sensitivity: number;
  private readonly windowMs: number;
  private readonly cooldownMs: number;
  private readonly minJoltGapMs: number;
  private gravity: number;
  private joltTimes: number[] = [];
  private lastJoltSign = 0;
  private cooldownUntil = 0;

  constructor(options: ShakeDetectorOptions) {
    this.sensitivity = clamp(options.sensitivity, 1, 10);
    this.windowMs = options.windowMs ?? 1200;
    this.cooldownMs = options.cooldownMs ?? 8000;
    this.minJoltGapMs = options.minJoltGapMs ?? 80;
    this.gravity = options.gravity ?? STANDARD_GRAVITY;
  }

  /** Learns the resting gravity from a quiet set of samples. */
  calibrate(samples: MotionSample[]): number {
    const usable = samples.filter((s) => Number.isFinite(s.x) && Number.isFinite(s.y) && Number.isFinite(s.z));
    if (usable.length === 0) return this.gravity;
    const mean = usable.reduce((sum, s) => sum + rawMagnitude(s.x, s.y, s.z), 0) / usable.length;
    // Only accept a plausible resting gravity; a sample taken mid-shake is ignored.
    if (mean > 6 && mean < 14) this.gravity = mean;
    return this.gravity;
  }

  get calibratedGravity(): number {
    return this.gravity;
  }

  isCoolingDown(at: number): boolean {
    return this.cooldownUntil > 0 && at < this.cooldownUntil;
  }

  push(sample: MotionSample): ShakeResult {
    const magnitude = rawMagnitude(sample.x, sample.y, sample.z);
    const dynamic = magnitude - this.gravity;
    const threshold = shakeThresholdFor(this.sensitivity);

    if (this.cooldownUntil && sample.at < this.cooldownUntil) {
      return { shaken: false, dynamic: round(dynamic), jolts: this.joltTimes.length, reason: "cooldown" };
    }

    const sign = dominantSign(sample);
    if (Math.abs(dynamic) >= threshold) {
      const last = this.joltTimes[this.joltTimes.length - 1] ?? 0;
      // Count a jolt only if it reverses direction and is suitably spaced out,
      // which is what distinguishes a shake from a steady vibration.
      if (sign !== 0 && sign !== this.lastJoltSign && sample.at - last >= this.minJoltGapMs) {
        this.joltTimes.push(sample.at);
        this.lastJoltSign = sign;
      }
    }

    this.joltTimes = this.joltTimes.filter((t) => sample.at - t <= this.windowMs);

    const required = shakesRequiredFor(this.sensitivity);
    if (this.joltTimes.length >= required) {
      this.joltTimes = [];
      this.lastJoltSign = 0;
      this.cooldownUntil = sample.at + this.cooldownMs;
      return { shaken: true, dynamic: round(dynamic), jolts: required, reason: "shake_detected" };
    }

    return { shaken: false, dynamic: round(dynamic), jolts: this.joltTimes.length, reason: "below_threshold" };
  }
}

export type AccidentResult = {
  /** Heuristic risk between 0 and 1. Not an accuracy figure. */
  risk: number;
  suspected: boolean;
  impact: number;
  freefall: boolean;
  orientationChange: number;
  reason: string;
};

export type AccidentDetectorOptions = {
  /** 1 (least sensitive) … 10 (most sensitive). */
  sensitivity: number;
  /** Resting gravity magnitude. */
  gravity?: number;
  /** Risk at or above which the event is reported as a possible accident. */
  riskThreshold?: number;
  /** Window in which a free-fall must precede the impact. */
  freefallWindowMs?: number;
  /** Window over which orientation change is measured. */
  orientationWindowMs?: number;
  cooldownMs?: number;
};

type OrientationSample = { pitch: number; roll: number; at: number };

/**
 * Impact + free-fall + orientation heuristic. Still heuristic, still labelled
 * "possible" in the UI, but it refuses to fire on a single bump: an impact must
 * coincide with a preceding free-fall or a sharp orientation change.
 */
export class AccidentDetector {
  private readonly sensitivity: number;
  private readonly gravity: number;
  private readonly riskThreshold: number;
  private readonly freefallWindowMs: number;
  private readonly orientationWindowMs: number;
  private readonly cooldownMs: number;

  private lastFreefallAt = 0;
  private lastImpactAt = 0;
  private history: OrientationSample[] = [];
  private cooldownUntil = 0;

  constructor(options: AccidentDetectorOptions) {
    this.sensitivity = clamp(options.sensitivity, 1, 10);
    this.gravity = options.gravity ?? STANDARD_GRAVITY;
    // Higher sensitivity → lower bar.
    this.riskThreshold = options.riskThreshold ?? clamp(0.72 - (this.sensitivity - 1) * 0.018, 0.55, 0.72);
    this.freefallWindowMs = options.freefallWindowMs ?? 2500;
    this.orientationWindowMs = options.orientationWindowMs ?? 2000;
    this.cooldownMs = options.cooldownMs ?? 30_000;
  }

  private impactFrom(magnitude: number): number {
    // 18 m/s² is a firm knock; 45 m/s² and up saturates the impact term.
    return clamp((magnitude - 18) / (45 - 18), 0, 1);
  }

  push(sample: MotionSample): AccidentResult {
    const magnitude = rawMagnitude(sample.x, sample.y, sample.z);
    // Angle of the gravity vector — a proxy for how the device is held.
    const pitch = Math.atan2(sample.y, sample.z);
    const roll = Math.atan2(sample.x, Math.sqrt(sample.y * sample.y + sample.z * sample.z));

    if (this.cooldownUntil && sample.at < this.cooldownUntil) {
      return {
        risk: 0,
        suspected: false,
        impact: 0,
        freefall: false,
        orientationChange: 0,
        reason: "cooldown",
      };
    }

    // Free-fall: the device is briefly almost weightless.
    const isFreefall = magnitude < this.gravity * 0.35;
    if (isFreefall) this.lastFreefallAt = sample.at;

    const impact = this.impactFrom(magnitude);
    if (impact > 0) this.lastImpactAt = sample.at;

    this.history.push({ pitch, roll, at: sample.at });
    this.history = this.history.filter((h) => sample.at - h.at <= this.orientationWindowMs);
    const orientationChange = this.orientationDeltaDegrees();

    const freefallBeforeImpact =
      this.lastFreefallAt > 0 &&
      this.lastImpactAt > 0 &&
      this.lastImpactAt - this.lastFreefallAt >= 0 &&
      this.lastImpactAt - this.lastFreefallAt <= this.freefallWindowMs;

    // A lone bump must not fire: require either a preceding free-fall or a
    // substantial orientation change alongside the impact.
    const corroborated = freefallBeforeImpact || orientationChange >= 45;

    const risk = round(
      clamp(
        impact * 0.55 +
          (freefallBeforeImpact ? 0.2 : 0) +
          clamp(orientationChange / 90, 0, 1) * 0.25,
        0,
        1,
      ),
    );

    const suspected = corroborated && risk >= this.riskThreshold;
    if (suspected) {
      this.cooldownUntil = sample.at + this.cooldownMs;
      this.lastFreefallAt = 0;
      this.lastImpactAt = 0;
      this.history = [];
    }

    const reason = suspected
      ? "possible_accident"
      : impact === 0
        ? "no_impact"
        : corroborated
          ? "below_risk_threshold"
          : "impact_only";

    return { risk, suspected, impact: round(impact), freefall: freefallBeforeImpact, orientationChange: round(orientationChange), reason };
  }

  private orientationDeltaDegrees(): number {
    if (this.history.length < 2) return 0;
    const first = this.history[0];
    const last = this.history[this.history.length - 1];
    const dp = last.pitch - first.pitch;
    const dr = last.roll - first.roll;
    return Math.abs((dp + dr) * (180 / Math.PI));
  }
}
