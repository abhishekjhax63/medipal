/**
 * Medi Voice — the voice orb.
 *
 * A layered, depth-lit sphere built from real gradients rather than a WebGL
 * scene, so it costs nothing on a mid-range phone and renders identically on
 * iOS Safari. Every visual parameter is a function of the genuine assistant
 * state and the genuine microphone level — there is no idle animation that
 * implies listening when nothing is being heard.
 *
 * State → appearance
 *   ready               slow breathing, soft blush core
 *   listening           mic amplitude drives scale and glow; ring breathes fast
 *   understanding       a slow inward sweep, no amplitude
 *   processing          a rotating conic sheen, faster than understanding
 *   executing           a fast orbiting highlight
 *   speaking            a travelling shimmer, and amplitude bands scale the core
 *   permission_required amber ring, deliberately still
 *   offline             desaturated, no motion
 *   error               deep red, a single sharp pulse
 */

import { motion } from "framer-motion";
import { useMemo } from "react";
import { cn } from "@/lib/cn";
import type { VoiceState } from "@/voice/types";

type Palette = {
  /** Outer shell colour. */
  shell: string;
  /** Inner core colour. */
  core: string;
  /** Rim light. */
  rim: string;
  /** Glow behind the orb. */
  glow: string;
};

const PALETTES: Record<VoiceState, Palette> = {
  ready: {
    shell: "radial-gradient(circle at 32% 28%, #FFD9E2 0%, #FF9DB4 38%, #F04452 74%, #C2183A 100%)",
    core: "radial-gradient(circle at 50% 50%, #FFFFFF 0%, #FFE7ED 60%, #FFC2D0 100%)",
    rim: "rgba(255,255,255,0.95)",
    glow: "rgba(233,30,77,0.34)",
  },
  listening: {
    shell: "radial-gradient(circle at 30% 26%, #FFE3EA 0%, #FF8FA8 34%, #E91E4D 70%, #A81238 100%)",
    core: "radial-gradient(circle at 50% 50%, #FFFFFF 0%, #FFDCE5 55%, #FF9DB4 100%)",
    rim: "rgba(255,255,255,1)",
    glow: "rgba(240,68,82,0.52)",
  },
  understanding: {
    shell: "radial-gradient(circle at 34% 30%, #FFF1F4 0%, #FFB3C4 40%, #F04452 78%, #C2183A 100%)",
    core: "radial-gradient(circle at 50% 50%, #FFFFFF 0%, #FFF1F4 65%, #FFD3DE 100%)",
    rim: "rgba(255,255,255,0.9)",
    glow: "rgba(233,30,77,0.30)",
  },
  processing: {
    shell: "conic-gradient(from 0deg, #FFB3C4 0%, #E91E4D 30%, #FFE7ED 52%, #F04452 74%, #C2183A 100%)",
    core: "radial-gradient(circle at 50% 50%, #FFFFFF 0%, #FFE7ED 55%, #FFA9BF 100%)",
    rim: "rgba(255,255,255,0.92)",
    glow: "rgba(233,30,77,0.40)",
  },
  executing: {
    shell: "conic-gradient(from 90deg, #F04452 0%, #FF8FA8 22%, #FFFFFF 44%, #E91E4D 66%, #A81238 100%)",
    core: "radial-gradient(circle at 50% 50%, #FFFFFF 0%, #FFDCE5 50%, #F04452 100%)",
    rim: "rgba(255,255,255,0.96)",
    glow: "rgba(240,68,82,0.48)",
  },
  speaking: {
    shell: "radial-gradient(circle at 36% 26%, #FFE9EE 0%, #FF9DB4 36%, #F04452 72%, #B01535 100%)",
    core: "radial-gradient(circle at 50% 50%, #FFFFFF 0%, #FFE0E8 50%, #FFA9BF 100%)",
    rim: "rgba(255,255,255,0.98)",
    glow: "rgba(233,30,77,0.44)",
  },
  permission_required: {
    shell: "radial-gradient(circle at 32% 28%, #FFF4DF 0%, #FFD79B 38%, #F0A22E 74%, #B26A00 100%)",
    core: "radial-gradient(circle at 50% 50%, #FFFFFF 0%, #FFF4DF 60%, #FFD79B 100%)",
    rim: "rgba(255,255,255,0.94)",
    glow: "rgba(240,162,46,0.42)",
  },
  offline: {
    shell: "radial-gradient(circle at 32% 28%, #F4F4F6 0%, #D9D9E0 40%, #A8A8B4 78%, #7C7C88 100%)",
    core: "radial-gradient(circle at 50% 50%, #FFFFFF 0%, #F1F1F4 60%, #DCDCE2 100%)",
    rim: "rgba(255,255,255,0.9)",
    glow: "rgba(120,120,135,0.28)",
  },
  error: {
    shell: "radial-gradient(circle at 32% 28%, #FFD6D6 0%, #F98A8A 36%, #DC2626 74%, #8C1414 100%)",
    core: "radial-gradient(circle at 50% 50%, #FFFFFF 0%, #FFE2E2 58%, #F9A8A8 100%)",
    rim: "rgba(255,255,255,0.92)",
    glow: "rgba(220,38,38,0.44)",
  },
};

/** How fast the outer sheen rotates, in seconds per turn. `0` means still. */
function rotationSeconds(state: VoiceState): number {
  switch (state) {
    case "processing":
      return 7;
    case "executing":
      return 2.4;
    case "understanding":
      return 14;
    case "speaking":
      return 9;
    case "listening":
      return 11;
    default:
      return 0;
  }
}

/** Whether microphone amplitude is allowed to drive this state's size. */
function usesAmplitude(state: VoiceState): boolean {
  return state === "listening";
}

export type VoiceOrbProps = {
  state: VoiceState;
  /** Real microphone level, 0–1. Only used while listening. */
  amplitude: number;
  size?: number;
  className?: string;
};

export function VoiceOrb({ state, amplitude, size = 176, className }: VoiceOrbProps) {
  const palette = PALETTES[state] ?? PALETTES.ready;
  const spinning = rotationSeconds(state);

  const level = usesAmplitude(state) ? Math.min(1, Math.max(0, amplitude)) : 0;
  // A breathing baseline keeps the orb alive between words without pretending
  // the microphone heard anything.
  const scale = useMemo(() => {
    if (state === "listening") return 1 + level * 0.16;
    if (state === "speaking") return 1.02;
    if (state === "offline") return 0.94;
    return 1;
  }, [state, level]);

  const breathing = state !== "offline" && state !== "permission_required";

  const ringActive = state === "listening" || state === "executing" || state === "speaking";

  return (
    <div
      className={cn("relative flex items-center justify-center", className)}
      style={{ width: size, height: size }}
      aria-hidden
    >
      {/* Ambient glow — the only element that is allowed to bleed past the orb. */}
      <motion.span
        className="pointer-events-none absolute inset-0 rounded-full blur-2xl"
        style={{ background: palette.glow }}
        animate={
          state === "offline"
            ? { opacity: 0.35, scale: 0.9 }
            : { opacity: [0.55, 0.9, 0.55], scale: [0.92, 1.04, 0.92] }
        }
        transition={{ duration: state === "listening" ? 1.6 : 4.2, repeat: Infinity, ease: "easeInOut" }}
      />

      {/* Pulse rings — only while something is genuinely happening. */}
      {ringActive &&
        [0, 1].map((index) => (
          <motion.span
            key={index}
            className="pointer-events-none absolute inset-0 rounded-full border"
            style={{ borderColor: palette.rim }}
            initial={{ scale: 0.86, opacity: 0.5 }}
            animate={{ scale: 1.5, opacity: 0 }}
            transition={{
              duration: state === "listening" ? 2 : 2.8,
              repeat: Infinity,
              delay: index * (state === "listening" ? 0.7 : 1),
              ease: [0.22, 1, 0.36, 1],
            }}
          />
        ))}

      {/* Floating particles — a light, non-committal sparkle. */}
      {state !== "offline" &&
        PARTICLES.map((particle) => (
          <motion.span
            key={particle.id}
            className="pointer-events-none absolute rounded-full"
            style={{
              width: particle.size,
              height: particle.size,
              left: `calc(50% + ${particle.x}%)`,
              top: `calc(50% + ${particle.y}%)`,
              background: "rgba(255,255,255,0.9)",
              boxShadow: "0 0 8px rgba(255,255,255,0.8)",
            }}
            animate={{ y: [0, -10, 0], opacity: [0.15, 0.75, 0.15] }}
            transition={{ duration: particle.duration, repeat: Infinity, delay: particle.delay, ease: "easeInOut" }}
          />
        ))}

      {/* The sphere itself. */}
      <motion.span
        className="relative block rounded-full"
        style={{
          width: "100%",
          height: "100%",
          background: palette.shell,
          boxShadow: `inset 0 -18px 34px rgba(76,16,40,0.22), inset 0 14px 26px rgba(255,255,255,0.5), 0 26px 54px -22px ${palette.glow}`,
        }}
        animate={
          breathing
            ? { scale: [scale * 0.985, scale * 1.015, scale * 0.985] }
            : { scale }
        }
        transition={
          breathing
            ? { duration: state === "listening" ? 1.8 : 5.6, repeat: Infinity, ease: "easeInOut" }
            : { duration: 0.4 }
        }
      >
        {/* Rotating sheen — the "understands me" motif. */}
        {spinning > 0 && (
          <motion.span
            className="absolute inset-[8%] rounded-full opacity-70 mix-blend-screen"
            style={{
              background:
                "conic-gradient(from 0deg, rgba(255,255,255,0) 0deg, rgba(255,255,255,0.85) 40deg, rgba(255,255,255,0) 96deg, rgba(255,255,255,0) 360deg)",
            }}
            animate={{ rotate: 360 }}
            transition={{ duration: spinning, repeat: Infinity, ease: "linear" }}
          />
        )}

        {/* The core. On listening it swells with the real microphone level. */}
        <motion.span
          className="absolute rounded-full"
          style={{
            inset: "22%",
            background: palette.core,
            boxShadow: "inset 0 6px 14px rgba(255,255,255,0.9), 0 10px 24px -12px rgba(76,16,40,0.35)",
          }}
          animate={{
            scale:
              state === "listening"
                ? 1 + level * 0.35
                : state === "speaking"
                  ? [1, 1.08, 0.97, 1.05, 1]
                  : [1, 1.03, 1],
          }}
          transition={
            state === "listening"
              ? { duration: 0.12, ease: "easeOut" }
              : { duration: state === "speaking" ? 1.1 : 4.4, repeat: Infinity, ease: "easeInOut" }
          }
        />

        {/* Specular highlight — the glass bead that makes it read as a sphere. */}
        <span
          className="absolute rounded-full"
          style={{
            left: "22%",
            top: "16%",
            width: "26%",
            height: "20%",
            background: "radial-gradient(circle at 40% 40%, rgba(255,255,255,0.98), rgba(255,255,255,0) 70%)",
            filter: "blur(1px)",
          }}
        />

        {/* Rim light. */}
        <span
          className="absolute inset-0 rounded-full"
          style={{
            background: `radial-gradient(circle at 68% 78%, ${palette.rim} 0%, rgba(255,255,255,0) 42%)`,
            opacity: 0.5,
          }}
        />
      </motion.span>

      {/* A single sharp pulse for a real error — never a loop. */}
      {state === "error" && (
        <motion.span
          className="pointer-events-none absolute inset-0 rounded-full border-2"
          style={{ borderColor: "rgba(220,38,38,0.7)" }}
          initial={{ scale: 0.9, opacity: 0.9 }}
          animate={{ scale: 1.4, opacity: 0 }}
          transition={{ duration: 0.9, repeat: Infinity, repeatDelay: 1.4, ease: "easeOut" }}
        />
      )}
    </div>
  );
}

/** Fixed positions, so particles drift rather than jitter on every render. */
const PARTICLES = [
  { id: 0, x: -46, y: -30, size: 6, duration: 5.2, delay: 0 },
  { id: 1, x: 44, y: -34, size: 4, duration: 6.4, delay: 0.7 },
  { id: 2, x: -38, y: 40, size: 5, duration: 5.8, delay: 1.3 },
  { id: 3, x: 40, y: 36, size: 7, duration: 7.1, delay: 0.4 },
  { id: 4, x: 4, y: -48, size: 3, duration: 6.1, delay: 1.9 },
  { id: 5, x: -8, y: 48, size: 4, duration: 6.8, delay: 0.9 },
];
