/**
 * The Smart Emergency SOS button.
 *
 * Two deliberate ways to raise an alert (spec §3A):
 *   - a quick tap, which opens the confirmation countdown, and
 *   - a press-and-hold, which fires immediately because holding is already an act
 *     of intent.
 *
 * The button never hides what will happen: the label states the hold duration,
 * and pressing it never itself places a call or claims one was placed.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";

type SosButtonProps = {
  /** A short press — opens the confirmation countdown. */
  onTap: () => void;
  /** A completed press-and-hold — fires immediately. */
  onLongPress: () => void;
  holdMs?: number;
  disabled?: boolean;
  busy?: boolean;
  className?: string;
};

export function SosButton({
  onTap,
  onLongPress,
  holdMs = 2500,
  disabled = false,
  busy = false,
  className,
}: SosButtonProps) {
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

  useEffect(
    () => () => {
      if (frame.current) window.cancelAnimationFrame(frame.current);
    },
    [],
  );

  const tick = useCallback(() => {
    const elapsed = performance.now() - startedAt.current;
    const ratio = Math.min(1, elapsed / holdMs);
    setProgress(ratio);
    if (ratio >= 1) {
      if (!firedRef.current) {
        firedRef.current = true;
        stop();
        onLongPress();
      }
      return;
    }
    frame.current = window.requestAnimationFrame(tick);
  }, [holdMs, onLongPress, stop]);

  const begin = useCallback(() => {
    if (disabled || busy) return;
    firedRef.current = false;
    startedAt.current = performance.now();
    setHolding(true);
    frame.current = window.requestAnimationFrame(tick);
  }, [disabled, busy, tick]);

  const end = useCallback(() => {
    if (!holding) return;
    const wasFired = firedRef.current;
    const elapsed = performance.now() - startedAt.current;
    stop();
    if (!wasFired && elapsed < holdMs) onTap();
  }, [holding, holdMs, onTap, stop]);

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (!event.repeat) begin();
    }
    if (event.key === "Escape") stop();
  };

  const onKeyUp = (event: React.KeyboardEvent) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      end();
    }
  };

  const circumference = 2 * Math.PI * 46;

  return (
    <div className={cn("relative inline-flex items-center justify-center", className)}>
      {/* Pulse rings — decorative, and suppressed for reduced-motion users. */}
      <span
        aria-hidden
        className="motion-safe:animate-pulse-ring absolute h-56 w-56 rounded-full border-2 border-crimson/40"
      />
      <span
        aria-hidden
        className="motion-safe:animate-pulse-ring absolute h-56 w-56 rounded-full border-2 border-crimson/30 [animation-delay:1.1s]"
      />

      <button
        type="button"
        aria-label="Raise an emergency SOS. Tap to start the confirmation countdown, or press and hold to send immediately."
        aria-disabled={disabled || busy}
        onPointerDown={begin}
        onPointerUp={end}
        onPointerLeave={end}
        onPointerCancel={end}
        onKeyDown={onKeyDown}
        onKeyUp={onKeyUp}
        disabled={disabled}
        className={cn(
          "relative flex h-48 w-48 touch-none select-none items-center justify-center rounded-full text-white shadow-glow-red transition-transform duration-300 ease-smooth",
          "focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-crimson/40",
          holding ? "scale-[0.97]" : "hover:scale-[1.02]",
          (disabled || busy) && "cursor-not-allowed opacity-70",
        )}
        style={{
          background: "radial-gradient(120% 120% at 50% 20%, #f04452 0%, #e91e4d 46%, #c2183a 100%)",
        }}
      >
        {/* Hold progress ring. */}
        <svg aria-hidden className="absolute inset-0 h-full w-full -rotate-90" viewBox="0 0 100 100">
          <circle cx="50" cy="50" r="46" fill="none" stroke="rgba(255,255,255,0.22)" strokeWidth="3" />
          <circle
            cx="50"
            cy="50"
            r="46"
            fill="none"
            stroke="rgba(255,255,255,0.95)"
            strokeWidth="3"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={circumference * (1 - progress)}
          />
        </svg>

        <span className="relative flex flex-col items-center gap-1">
          <span className="font-display text-3xl font-bold tracking-[0.22em]">SOS</span>
          <span className="font-manrope text-[0.62rem] uppercase tracking-[0.24em] text-white/85">
            {busy ? "Sending…" : holding ? "Keep holding…" : "Tap · or hold 2.5s"}
          </span>
        </span>
      </button>
    </div>
  );
}
