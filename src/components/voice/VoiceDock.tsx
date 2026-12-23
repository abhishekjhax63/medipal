/**
 * Medi Voice — the floating microphone dock.
 *
 * Present on every page. Its ring shows the real state, and its label says the
 * same thing in words, so the control is understandable without relying on
 * colour or motion alone. A tap opens the panel and starts listening; a second
 * tap while listening stops the microphone.
 */

import { AnimatePresence, motion } from "framer-motion";
import { Loader2, Mic, MicOff, ShieldAlert, Sparkles, WifiOff, X } from "lucide-react";
import { cn } from "@/lib/cn";
import { useVoiceAssistant } from "@/context/VoiceAssistantContext";
import type { VoiceState } from "@/voice/types";

export const STATE_LABEL: Record<VoiceState, string> = {
  ready: "Ask Medi Voice",
  listening: "Listening…",
  understanding: "Got it",
  processing: "Thinking",
  executing: "Doing it",
  speaking: "Speaking",
  permission_required: "Permission needed",
  offline: "Offline",
  error: "Something went wrong",
};

function StateIcon({ state }: { state: VoiceState }) {
  if (state === "offline") return <WifiOff className="h-7 w-7" aria-hidden />;
  if (state === "permission_required") return <ShieldAlert className="h-7 w-7" aria-hidden />;
  if (state === "error") return <MicOff className="h-7 w-7" aria-hidden />;
  if (state === "understanding" || state === "processing" || state === "executing") {
    return <Loader2 className="h-7 w-7 animate-spin" aria-hidden />;
  }
  if (state === "ready") return <Sparkles className="h-7 w-7" aria-hidden />;
  return <Mic className="h-7 w-7" aria-hidden />;
}

export function VoiceDock() {
  const {
    state,
    open,
    setOpen,
    listening,
    amplitude,
    startListening,
    stopListening,
    speechInputSupported,
  } = useVoiceAssistant();

  const onPress = () => {
    if (listening) {
      stopListening();
      return;
    }
    if (!open) setOpen(true);
    void startListening();
  };

  const ringScale = listening ? 1 + Math.min(1, amplitude) * 0.18 : 1;

  return (
    <div className="no-print fixed bottom-20 left-4 z-40 flex flex-col items-start gap-2 sm:bottom-6 sm:left-6">
      <AnimatePresence>
        {!open && (
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            className="glass-panel flex items-center gap-2 rounded-full px-3.5 py-1.5 text-xs font-semibold text-content-primary shadow-glass"
          >
            <span
              className={cn(
                "h-1.5 w-1.5 rounded-full",
                state === "offline" ? "bg-content-secondary" : state === "ready" ? "bg-crimson" : "bg-crimson-bright",
              )}
            />
            {STATE_LABEL[state]}
          </motion.div>
        )}
      </AnimatePresence>

      <div className="flex items-center gap-2">
        <motion.button
          type="button"
          onClick={onPress}
          aria-label={`Medi Voice — ${STATE_LABEL[state]}`}
          aria-pressed={listening}
          title={speechInputSupported ? "Tap to talk to Medi Voice" : "Voice input is unavailable — tap to type"}
          className="relative flex h-16 w-16 touch-none select-none items-center justify-center rounded-full text-white shadow-glow-red transition-transform duration-300 ease-smooth hover:scale-105 active:scale-95"
          style={{ background: "radial-gradient(120% 120% at 50% 18%, #F04452 0%, #E91E4D 48%, #A81238 100%)" }}
          animate={{ scale: ringScale }}
          transition={{ duration: 0.12, ease: "easeOut" }}
        >
          {/* Shiny sweep, only while the microphone is genuinely open. */}
          {listening && (
            <span className="pointer-events-none absolute inset-0 overflow-hidden rounded-full">
              <span className="absolute inset-y-0 -left-1/3 w-1/3 rotate-12 bg-white/30 blur-md animate-sheen-sweep" />
            </span>
          )}
          <StateIcon state={state} />

          {listening && (
            <>
              <span className="pointer-events-none absolute inset-0 rounded-full border-2 border-white/70 animate-pulse-ring" />
              <span
                className="pointer-events-none absolute -inset-1 rounded-full border-2 border-white/40"
                style={{ transform: `scale(${1 + Math.min(1, amplitude) * 0.25})`, transition: "transform 90ms linear" }}
              />
            </>
          )}
        </motion.button>

        {open && (
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label="Close the Medi Voice panel"
            className="glass-light flex h-10 w-10 items-center justify-center rounded-full text-content-secondary shadow-glass transition hover:text-crimson"
          >
            <X className="h-5 w-5" aria-hidden />
          </button>
        )}
      </div>
    </div>
  );
}
