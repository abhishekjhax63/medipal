/**
 * The full-screen confirmation countdown (spec §3D).
 *
 * Shown when a sensor suspects a shake or a possible accident, or when the SOS
 * button is tapped. It shows "POTENTIAL EMERGENCY DETECTED", counts down, and
 * offers two unambiguous choices: "I'M SAFE" and "SEND SOS NOW".
 *
 * It is deliberately hard to miss and easy to dismiss — an accidental trigger
 * must be cancellable in one tap, and the alarm stops the moment it is.
 */

import { useEffect } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { AlertTriangle, PhoneCall, ShieldCheck, Siren } from "lucide-react";
import { useEmergency } from "@/context/EmergencyContext";
import { startAlarm, startVibration } from "@/lib/emergency/alarm";
import { EMERGENCY_DIAL_NUMBERS } from "@/lib/emergency/constants";

const REASON_COPY: Record<string, { title: string; body: string }> = {
  shake: {
    title: "Possible shake detected",
    body: "Your device sensed a shake. If you are safe, tap I'M SAFE. Nothing has been sent yet.",
  },
  accident: {
    title: "Possible accident detected",
    body: "Your device sensed a possible impact. This is a guess, not a certainty. If you are safe, tap I'M SAFE.",
  },
  manual: {
    title: "Emergency SOS",
    body: "You asked to raise an emergency. Your chosen contacts will be notified when the countdown ends.",
  },
};

export function CountdownOverlay() {
  const { countdown, cancelCountdown, confirmCountdown, settings } = useEmergency();

  // Alarm + vibration while the countdown is running.
  useEffect(() => {
    if (!countdown.active) return;
    const alarm = settings.alarmEnabled ? startAlarm() : null;
    const stopVibration = settings.vibrationEnabled ? startVibration() : () => undefined;
    return () => {
      alarm?.stop();
      stopVibration();
    };
  }, [countdown.active, settings.alarmEnabled, settings.vibrationEnabled]);

  // Escape cancels, so a keyboard user is never trapped.
  useEffect(() => {
    if (!countdown.active) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") cancelCountdown();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [countdown.active, cancelCountdown]);

  const copy = countdown.reason ? REASON_COPY[countdown.reason] : REASON_COPY.manual;
  const progress = countdown.totalSeconds > 0 ? countdown.secondsLeft / countdown.totalSeconds : 0;

  return (
    <AnimatePresence>
      {countdown.active && (
        <motion.div
          key="sos-countdown"
          role="alertdialog"
          aria-modal="true"
          aria-label="Emergency countdown. Confirm or cancel the alert."
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[120] flex items-center justify-center overflow-y-auto bg-[radial-gradient(120%_120%_at_50%_0%,rgba(240,68,82,0.97),rgba(194,24,58,0.98)_58%,rgba(76,16,40,0.99))] p-5 backdrop-blur-xl"
        >
          <motion.div
            initial={{ scale: 0.94, y: 16 }}
            animate={{ scale: 1, y: 0 }}
            transition={{ type: "spring", stiffness: 320, damping: 30 }}
            className="relative w-full max-w-lg rounded-[2rem] border border-white/25 bg-white/10 p-6 text-center text-white shadow-2xl backdrop-blur-2xl sm:p-9"
          >
            <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-white/15 ring-1 ring-white/30">
              <Siren className="h-8 w-8" aria-hidden />
            </span>

            <p className="mt-5 font-manrope text-[0.66rem] font-semibold uppercase tracking-[0.36em] text-white/80">
              Potential emergency detected
            </p>
            <h2 className="mt-2 font-display text-2xl font-semibold sm:text-3xl">{copy.title}</h2>
            <p className="mx-auto mt-3 max-w-md text-sm leading-relaxed text-white/85">{copy.body}</p>

            {/* Countdown dial. */}
            <div className="relative mx-auto mt-7 flex h-40 w-40 items-center justify-center">
              <svg aria-hidden className="absolute inset-0 h-full w-full -rotate-90" viewBox="0 0 100 100">
                <circle cx="50" cy="50" r="45" fill="none" stroke="rgba(255,255,255,0.22)" strokeWidth="4" />
                <circle
                  cx="50"
                  cy="50"
                  r="45"
                  fill="none"
                  stroke="#ffffff"
                  strokeWidth="4"
                  strokeLinecap="round"
                  strokeDasharray={2 * Math.PI * 45}
                  strokeDashoffset={2 * Math.PI * 45 * (1 - progress)}
                  style={{ transition: "stroke-dashoffset 0.9s linear" }}
                />
              </svg>
              <span
                className="font-display text-6xl font-bold tabular-nums"
                aria-live="polite"
                aria-atomic="true"
              >
                {countdown.secondsLeft}
              </span>
            </div>

            {countdown.riskScore !== null && (
              <p className="mt-4 inline-flex items-center gap-2 rounded-full bg-white/12 px-3 py-1.5 text-[0.7rem] text-white/85">
                <AlertTriangle className="h-3.5 w-3.5" aria-hidden />
                Detection confidence: a possible event, risk estimate {Math.round(countdown.riskScore * 100)}%. Not a confirmed crash.
              </p>
            )}

            <div className="mt-7 flex flex-col gap-3 sm:flex-row">
              <button
                type="button"
                onClick={() => void confirmCountdown()}
                className="inline-flex flex-1 items-center justify-center gap-2 rounded-full bg-white px-6 py-3.5 font-semibold text-crimson-soft shadow-lg transition-transform duration-300 ease-smooth hover:-translate-y-0.5"
              >
                <Siren className="h-4 w-4" aria-hidden />
                SEND SOS NOW
              </button>
              <button
                type="button"
                onClick={cancelCountdown}
                className="inline-flex flex-1 items-center justify-center gap-2 rounded-full border border-white/50 bg-white/10 px-6 py-3.5 font-semibold text-white transition-colors duration-300 hover:bg-white/20"
              >
                <ShieldCheck className="h-4 w-4" aria-hidden />
                I&apos;M SAFE
              </button>
            </div>

            {/* Always give a way to dial a real emergency line yourself. */}
            <a
              href={`tel:${EMERGENCY_DIAL_NUMBERS[0].number}`}
              className="mt-4 inline-flex items-center gap-2 text-sm font-medium text-white/90 underline decoration-white/40 underline-offset-4 hover:text-white"
            >
              <PhoneCall className="h-4 w-4" aria-hidden />
              Or call {EMERGENCY_DIAL_NUMBERS[0].number} now
            </a>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
