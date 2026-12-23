/**
 * Global SOS action, available on every route.
 *
 * A short tap opens the emergency screen (so the user sees what will happen);
 * a press-and-hold fires the confirmation countdown immediately from wherever
 * they are. It is never hidden behind a menu.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Siren } from "lucide-react";
import { useEmergency } from "@/context/EmergencyContext";
import { cn } from "@/lib/cn";

const HOLD_MS = 1200;

export function SosFab() {
  const { beginCountdown, pendingQueueCount } = useEmergency();
  const navigate = useNavigate();
  const location = useLocation();
  const [holding, setHolding] = useState(false);
  const [progress, setProgress] = useState(0);
  const startedAt = useRef(0);
  const frame = useRef(0);
  const firedRef = useRef(false);

  const stop = useCallback(() => {
    if (frame.current) window.cancelAnimationFrame(frame.current);
    frame.current = 0;
    setHolding(false);
    setProgress(0);
  }, []);

  useEffect(() => () => stop(), [stop]);

  const tick = useCallback(() => {
    const ratio = Math.min(1, (performance.now() - startedAt.current) / HOLD_MS);
    setProgress(ratio);
    if (ratio >= 1) {
      if (!firedRef.current) {
        firedRef.current = true;
        stop();
        beginCountdown({ reason: "manual", trigger: "manual_button" });
      }
      return;
    }
    frame.current = window.requestAnimationFrame(tick);
  }, [beginCountdown, stop]);

  const begin = () => {
    firedRef.current = false;
    startedAt.current = performance.now();
    setHolding(true);
    frame.current = window.requestAnimationFrame(tick);
  };

  const end = () => {
    if (!holding) return;
    const fired = firedRef.current;
    stop();
    if (!fired) {
      if (location.pathname.startsWith("/sos")) {
        beginCountdown({ reason: "manual", trigger: "manual_button" });
      } else {
        navigate("/sos");
      }
    }
  };

  return (
    <button
      type="button"
      aria-label="Emergency SOS — tap to open, hold to send"
      onPointerDown={begin}
      onPointerUp={end}
      onPointerLeave={end}
      onPointerCancel={end}
      className={cn(
        "no-print fixed bottom-5 right-4 z-40 flex h-16 w-16 touch-none select-none items-center justify-center rounded-full text-white shadow-glow-red transition-transform duration-300 ease-smooth sm:bottom-6 sm:right-6",
        holding ? "scale-95" : "hover:scale-105",
      )}
      style={{ background: "radial-gradient(120% 120% at 50% 20%, #f04452 0%, #e91e4d 46%, #c2183a 100%)" }}
    >
      <svg aria-hidden className="absolute inset-0 h-full w-full -rotate-90" viewBox="0 0 64 64">
        <circle cx="32" cy="32" r="29" fill="none" stroke="rgba(255,255,255,0.28)" strokeWidth="3" />
        <circle
          cx="32"
          cy="32"
          r="29"
          fill="none"
          stroke="#fff"
          strokeWidth="3"
          strokeLinecap="round"
          strokeDasharray={2 * Math.PI * 29}
          strokeDashoffset={2 * Math.PI * 29 * (1 - progress)}
        />
      </svg>
      <Siren className="h-7 w-7" aria-hidden />
      {pendingQueueCount > 0 && (
        <span className="absolute -right-1 -top-1 flex h-6 min-w-6 items-center justify-center rounded-full bg-ink px-1.5 text-[0.65rem] font-bold text-white">
          {pendingQueueCount}
        </span>
      )}
    </button>
  );
}
