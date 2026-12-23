/**
 * MEDIPAL · Smart Emergency SOS · device-motion monitoring hook.
 *
 * Honesty notes baked into this hook:
 *
 *  - A browser can only observe motion while the page is *foreground and open*.
 *    There is no way for a web page to watch the accelerometer once the tab is
 *    backgrounded, the phone is locked, or the browser is closed. The UI built on
 *    top of this hook must say so; this hook reports `capability` accordingly and
 *    never implies background monitoring.
 *  - On iOS the motion permission must be requested from a user gesture; a denial
 *    is surfaced, never swallowed.
 *  - Detection is heuristic. What is emitted is a *possible* shake or a risk
 *    score, never a confirmed accident.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AccidentDetector,
  ShakeDetector,
  rawMagnitude,
  STANDARD_GRAVITY,
  type MotionSample,
} from "@/services/emergency/detection";

export type MotionPermission = "unsupported" | "prompt" | "granted" | "denied";

export type MotionEvent =
  | { kind: "shake"; at: number; strength: number }
  | { kind: "accident"; at: number; risk: number; impact: number; orientationChange: number };

export type MonitoringStatus = "off" | "calibrating" | "monitoring";

type MotionEventConstructor = {
  requestPermission?: () => Promise<"granted" | "denied">;
};

function deviceMotionConstructor(): MotionEventConstructor | null {
  if (typeof window === "undefined") return null;
  return (window as unknown as { DeviceMotionEvent?: MotionEventConstructor }).DeviceMotionEvent ?? null;
}

export function motionSupported(): boolean {
  const ctor = deviceMotionConstructor();
  return Boolean(ctor);
}

export type UseMotionMonitoringOptions = {
  /** Whether the user has switched monitoring on. */
  enabled: boolean;
  shakeSensitivity: number;
  accidentSensitivity: number;
  /** Called on each confirmed (heuristic) shake. */
  onShake?: (event: Extract<MotionEvent, { kind: "shake" }>) => void;
  /** Called on each possible accident. */
  onAccident?: (event: Extract<MotionEvent, { kind: "accident" }>) => void;
};

export type UseMotionMonitoringResult = {
  supported: boolean;
  permission: MotionPermission;
  status: MonitoringStatus;
  /** Live |a| including gravity, for a calibration read-out. */
  magnitude: number;
  /** Number of samples seen since monitoring started. */
  samples: number;
  /** The resting gravity learned during calibration. */
  gravity: number;
  lastEvent: MotionEvent | null;
  /** Requests the iOS motion permission. Must be called from a user gesture. */
  requestPermission: () => Promise<MotionPermission>;
  /** Relearns the resting gravity from the current reading. */
  calibrate: () => void;
};

export function useMotionMonitoring(options: UseMotionMonitoringOptions): UseMotionMonitoringResult {
  const { enabled, shakeSensitivity, accidentSensitivity, onShake, onAccident } = options;

  const [permission, setPermission] = useState<MotionPermission>(() =>
    motionSupported() ? "prompt" : "unsupported",
  );
  const [status, setStatus] = useState<MonitoringStatus>("off");
  const [magnitude, setMagnitude] = useState(0);
  const [samples, setSamples] = useState(0);
  const [gravity, setGravity] = useState(STANDARD_GRAVITY);
  const [lastEvent, setLastEvent] = useState<MotionEvent | null>(null);

  const shakeRef = useRef(new ShakeDetector({ sensitivity: shakeSensitivity }));
  const accidentRef = useRef(new AccidentDetector({ sensitivity: accidentSensitivity }));
  const calibratingRef = useRef(false);
  const calibrationSamplesRef = useRef<MotionSample[]>([]);

  const onShakeRef = useRef(onShake);
  const onAccidentRef = useRef(onAccident);
  onShakeRef.current = onShake;
  onAccidentRef.current = onAccident;

  // Rebuild detectors when sensitivity changes so a slider takes effect at once.
  useEffect(() => {
    shakeRef.current = new ShakeDetector({ sensitivity: shakeSensitivity });
  }, [shakeSensitivity]);
  useEffect(() => {
    accidentRef.current = new AccidentDetector({ sensitivity: accidentSensitivity });
  }, [accidentSensitivity]);

  const requestPermission = useCallback(async (): Promise<MotionPermission> => {
    const ctor = deviceMotionConstructor();
    if (!ctor) {
      setPermission("unsupported");
      return "unsupported";
    }
    if (typeof ctor.requestPermission !== "function") {
      setPermission("granted");
      return "granted";
    }
    try {
      const result = await ctor.requestPermission();
      setPermission(result);
      return result;
    } catch {
      setPermission("denied");
      return "denied";
    }
  }, []);

  const calibrate = useCallback(() => {
    calibratingRef.current = true;
    calibrationSamplesRef.current = [];
    setStatus("calibrating");
  }, []);

  useEffect(() => {
    if (!enabled || !motionSupported()) {
      setStatus("off");
      return;
    }

    // Enter calibration for the first moments so the resting gravity is learned
    // from the device itself rather than assumed.
    if (status !== "monitoring") calibrate();

    const handleMotion = (event: DeviceMotionEvent) => {
      const acc = event.accelerationIncludingGravity;
      const x = acc?.x ?? null;
      const y = acc?.y ?? null;
      const z = acc?.z ?? null;
      if (x === null || y === null || z === null) return;

      const at = typeof event.timeStamp === "number" && event.timeStamp > 0 ? event.timeStamp : Date.now();
      const sample: MotionSample = { x, y, z, at };
      setMagnitude(rawMagnitude(x, y, z));
      setSamples((n) => n + 1);

      if (calibratingRef.current) {
        calibrationSamplesRef.current.push(sample);
        if (calibrationSamplesRef.current.length >= 25) {
          const learned = shakeRef.current.calibrate(calibrationSamplesRef.current);
          accidentRef.current = new AccidentDetector({ sensitivity: accidentSensitivity, gravity: learned });
          setGravity(learned);
          calibratingRef.current = false;
          setStatus("monitoring");
        }
        return;
      }

      const shake = shakeRef.current.push(sample);
      if (shake.shaken) {
        const detected: MotionEvent = { kind: "shake", at, strength: Math.abs(shake.dynamic) };
        setLastEvent(detected);
        onShakeRef.current?.(detected);
        return;
      }

      const accident = accidentRef.current.push(sample);
      if (accident.suspected) {
        const detected: MotionEvent = {
          kind: "accident",
          at,
          risk: accident.risk,
          impact: accident.impact,
          orientationChange: accident.orientationChange,
        };
        setLastEvent(detected);
        onAccidentRef.current?.(detected);
      }
    };

    window.addEventListener("devicemotion", handleMotion);
    return () => window.removeEventListener("devicemotion", handleMotion);
    // `status` intentionally omitted: re-running on status change would restart calibration.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, accidentSensitivity, calibrate]);

  return {
    supported: motionSupported(),
    permission,
    status: enabled ? status : "off",
    magnitude,
    samples,
    gravity,
    lastEvent,
    requestPermission,
    calibrate,
  };
}
