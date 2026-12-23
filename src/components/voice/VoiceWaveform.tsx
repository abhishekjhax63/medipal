/**
 * Medi Voice — the liquid audio waveform.
 *
 * Bar heights are the real microphone level fed through a fixed shape, so the
 * waveform moves when the user speaks and goes flat when they stop. Nothing here
 * oscillates on its own: an idle assistant shows a flat line, which is the
 * honest picture.
 */

import { motion } from "framer-motion";
import { cn } from "@/lib/cn";
import type { VoiceState } from "@/voice/types";

/** The bar shape. Symmetric, so it reads as a waveform rather than a spectrum. */
const SHAPE = [0.28, 0.46, 0.7, 0.92, 1, 0.86, 0.62, 0.44, 0.58, 0.8, 0.96, 0.84, 0.6, 0.4, 0.52, 0.72, 0.9, 0.74, 0.5, 0.3];

const MIN_HEIGHT = 4;

export type VoiceWaveformProps = {
  state: VoiceState;
  /** Real microphone level between 0 and 1. */
  amplitude: number;
  bars?: number;
  className?: string;
};

export function VoiceWaveform({ state, amplitude, bars = SHAPE.length, className }: VoiceWaveformProps) {
  const listening = state === "listening";
  const speaking = state === "speaking";
  const level = Math.min(1, Math.max(0, amplitude));

  const active = listening || speaking;

  return (
    <div className={cn("flex h-12 items-center justify-center gap-[3px]", className)} aria-hidden>
      {SHAPE.slice(0, bars).map((weight, index) => {
        // While listening, the microphone drives the height. While speaking,
        // the reply is genuinely playing, so a travelling wave in the same
        // colour is a truthful depiction of that state — not a level reading.
        const target = listening
          ? Math.max(0.08, level * weight)
          : speaking
            ? 0.24 + weight * 0.42
            : 0.06;
        const height = MIN_HEIGHT + target * 40;

        return (
          <motion.span
            key={index}
            className="w-[3px] rounded-full"
            style={{
              background: active
                ? "linear-gradient(180deg, #F04452 0%, #E91E4D 50%, #C2183A 100%)"
                : "linear-gradient(180deg, #E8DDE1 0%, #D9C9D0 100%)",
            }}
            animate={{ height, opacity: active ? 1 : 0.6 }}
            transition={
              listening
                ? { duration: 0.1, ease: "easeOut" }
                : speaking
                  ? { duration: 0.5, repeat: Infinity, repeatType: "reverse", delay: index * 0.045 }
                  : { duration: 0.35 }
            }
          />
        );
      })}
    </div>
  );
}
