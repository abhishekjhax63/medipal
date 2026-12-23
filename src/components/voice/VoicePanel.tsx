/**
 * Medi Voice — the expandable assistant panel.
 *
 * A glass panel anchored above the dock on desktop, and a premium bottom sheet
 * on a phone. It shows the real transcript, the real microphone level, the real
 * state, and — when a sensitive action needs consent — the exact sentence the
 * user is approving.
 *
 * The footer states MEDIPAL's limitations plainly rather than implying
 * capabilities the browser does not have.
 */

import { AnimatePresence, motion } from "framer-motion";
import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Check, Info, Mic, Send, ShieldAlert, Trash2, Volume2, VolumeX } from "lucide-react";
import { cn } from "@/lib/cn";
import { useVoiceAssistant } from "@/context/VoiceAssistantContext";
import { VoiceOrb } from "@/components/voice/VoiceOrb";
import { VoiceWaveform } from "@/components/voice/VoiceWaveform";
import { STATE_LABEL } from "@/components/voice/VoiceDock";
import type { VoiceLanguage } from "@/voice/types";

const LANGUAGES: { id: VoiceLanguage; label: string }[] = [
  { id: "en", label: "EN" },
  { id: "hi", label: "हिं" },
  { id: "hinglish", label: "Hinglish" },
];

const SUGGESTIONS = [
  "Mujhe Patna mein O negative blood chahiye",
  "Mere aas paas hospital dikhao",
  "Find a hospital with MRI near me",
  "Mujhe madad chahiye",
  "Read my alerts",
];

export function VoicePanel() {
  const {
    open,
    state,
    turns,
    partial,
    amplitude,
    listening,
    language,
    setLanguage,
    configured,
    error,
    clearError,
    confirmation,
    resolveConfirmation,
    sendText,
    clearConversation,
    busy,
    speakingEnabled,
    setSpeakingEnabled,
    wakeWordEnabled,
    setWakeWordEnabled,
    speechInputSupported,
    speechOutputSupported,
    startListening,
    stopListening,
    pendingAction,
  } = useVoiceAssistant();

  const [draft, setDraft] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const node = scrollRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [open, turns, partial]);

  useEffect(() => {
    if (open) window.setTimeout(() => inputRef.current?.focus(), 220);
  }, [open]);

  const canSend = draft.trim().length > 0 && !busy;

  const onSend = () => {
    const value = draft.trim();
    if (!value) return;
    setDraft("");
    void sendText(value);
  };

  const conversationEmpty = turns.length === 0;

  const statusTone = useMemo(() => {
    if (state === "error") return "text-danger";
    if (state === "offline") return "text-content-secondary";
    if (state === "permission_required") return "text-warn";
    return "text-crimson";
  }, [state]);

  return (
    <AnimatePresence>
      {open && (
        <motion.aside
          key="medi-voice-panel"
          role="dialog"
          aria-label="Medi Voice assistant"
          initial={{ opacity: 0, y: 24, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 20, scale: 0.98 }}
          transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
          className={cn(
            "glass-panel no-print fixed z-40 flex flex-col overflow-hidden shadow-glass-lift",
            // Phone: a bottom sheet. Desktop: a panel above the dock.
            "inset-x-0 bottom-0 max-h-[86vh] rounded-t-5xl",
            "sm:inset-x-auto sm:bottom-28 sm:left-6 sm:max-h-[74vh] sm:w-[26rem] sm:rounded-5xl",
          )}
        >
          {/* ---- header ---------------------------------------------------- */}
          <header className="relative flex items-center gap-3 border-b border-line/70 px-4 py-3">
            <span className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-white/90 to-transparent" />
            <div className="relative shrink-0">
              <VoiceOrb state={state} amplitude={amplitude} size={44} />
            </div>
            <div className="min-w-0 flex-1">
              <p className="font-display text-sm font-bold tracking-tight text-content-primary">Medi Voice</p>
              <p className={cn("flex items-center gap-1.5 text-xs font-semibold", statusTone)}>
                <span className="h-1.5 w-1.5 rounded-full bg-current" />
                {pendingAction ?? STATE_LABEL[state]}
              </p>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setSpeakingEnabled(!speakingEnabled)}
                disabled={!speechOutputSupported}
                aria-label={speakingEnabled ? "Mute spoken replies" : "Unmute spoken replies"}
                title={
                  speechOutputSupported
                    ? speakingEnabled
                      ? "Mute spoken replies"
                      : "Unmute spoken replies"
                    : "This browser cannot speak replies"
                }
                className={cn(
                  "flex h-9 w-9 items-center justify-center rounded-full transition",
                  speakingEnabled && speechOutputSupported
                    ? "bg-crimson/10 text-crimson"
                    : "text-content-secondary hover:text-crimson",
                  !speechOutputSupported && "opacity-40",
                )}
              >
                {speakingEnabled ? <Volume2 className="h-4 w-4" aria-hidden /> : <VolumeX className="h-4 w-4" aria-hidden />}
              </button>
              <button
                type="button"
                onClick={clearConversation}
                aria-label="Delete this conversation"
                title="Delete this conversation"
                className="flex h-9 w-9 items-center justify-center rounded-full text-content-secondary transition hover:text-danger"
              >
                <Trash2 className="h-4 w-4" aria-hidden />
              </button>
            </div>
          </header>

          {/* ---- language + wake word ------------------------------------- */}
          <div className="flex flex-wrap items-center gap-2 px-4 py-2.5">
            <div className="flex items-center gap-1 rounded-full bg-white/70 p-0.5 shadow-inner" role="group" aria-label="Reply language">
              {LANGUAGES.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => setLanguage(entry.id)}
                  aria-pressed={language === entry.id}
                  className={cn(
                    "rounded-full px-2.5 py-1 text-xs font-semibold transition",
                    language === entry.id ? "bg-crimson text-white shadow-glow-red-sm" : "text-content-secondary hover:text-crimson",
                  )}
                >
                  {entry.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setWakeWordEnabled(!wakeWordEnabled)}
              aria-pressed={wakeWordEnabled}
              title="While this panel is open, Medi Voice listens for “Hey MEDIPAL”. It cannot hear anything while the tab is closed."
              className={cn(
                "rounded-full px-2.5 py-1 text-xs font-semibold transition",
                wakeWordEnabled ? "bg-crimson/10 text-crimson" : "text-content-secondary hover:text-crimson",
              )}
            >
              Hey MEDIPAL {wakeWordEnabled ? "on" : "off"}
            </button>
          </div>

          {/* ---- transcript ----------------------------------------------- */}
          <div ref={scrollRef} className="no-scrollbar flex-1 overflow-y-auto px-4 pb-3">
            {conversationEmpty ? (
              <div className="flex flex-col items-center pt-2 text-center">
                <VoiceOrb state={state} amplitude={amplitude} size={132} />
                <p className="mt-1 max-w-[22rem] text-sm text-content-secondary">
                  {configured
                    ? "Say what you need in English, Hindi or Hinglish. Medi Voice can open screens, search hospitals and blood banks, and start an emergency SOS."
                    : "The AI is not configured on this server yet. Emergency commands still work — say “help me”."}
                </p>
                <div className="mt-3 flex w-full flex-col gap-2">
                  {SUGGESTIONS.map((suggestion) => (
                    <button
                      key={suggestion}
                      type="button"
                      onClick={() => void sendText(suggestion)}
                      className="glass-light rounded-2xl px-3.5 py-2.5 text-left text-sm text-content-primary transition hover:translate-y-[-1px] hover:text-crimson"
                    >
                      {suggestion}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <ul className="flex flex-col gap-3 py-1">
                {turns.map((turn) => (
                  <li key={turn.id} className={cn("flex", turn.role === "user" ? "justify-end" : "justify-start")}>
                    <div
                      className={cn(
                        "max-w-[85%] rounded-3xl px-3.5 py-2.5 text-sm leading-relaxed",
                        turn.role === "user"
                          ? "bg-gradient-to-br from-crimson-bright to-crimson text-white shadow-glow-red-sm"
                          : turn.error
                            ? "border border-danger/30 bg-danger/5 text-danger"
                            : "glass-light text-content-primary",
                      )}
                    >
                      {turn.text || <span className="text-content-secondary">…</span>}
                      {turn.actions && turn.actions.length > 0 && (
                        <span className="mt-2 flex flex-wrap gap-1.5">
                          {turn.actions.map((action) => (
                            <span
                              key={action}
                              className="inline-flex items-center gap-1 rounded-full bg-crimson/10 px-2 py-0.5 text-[0.65rem] font-semibold text-crimson"
                            >
                              <Check className="h-3 w-3" aria-hidden />
                              {action.replace(/_/g, " ")}
                            </span>
                          ))}
                        </span>
                      )}
                    </div>
                  </li>
                ))}
                {partial && (
                  <li className="flex justify-end">
                    <div className="max-w-[85%] rounded-3xl bg-crimson/15 px-3.5 py-2.5 text-sm italic text-crimson">
                      {partial}
                    </div>
                  </li>
                )}
              </ul>
            )}
          </div>

          {/* ---- live microphone ----------------------------------------- */}
          {listening && (
            <div className="border-t border-line/70 px-4 py-2">
              <VoiceWaveform state={state} amplitude={amplitude} />
            </div>
          )}

          {/* ---- confirmation gate --------------------------------------- */}
          <AnimatePresence>
            {confirmation && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                exit={{ opacity: 0, height: 0 }}
                className="overflow-hidden border-t border-warn/30 bg-warn/5"
              >
                <div className="px-4 py-3">
                  <p className="flex items-start gap-2 text-sm font-semibold text-content-primary">
                    <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-warn" aria-hidden />
                    Confirm before this happens
                  </p>
                  <p className="mt-1 text-sm text-content-secondary">{confirmation.prompt}</p>
                  <div className="mt-3 flex gap-2">
                    <button type="button" onClick={() => resolveConfirmation(true)} className="btn-primary flex-1 text-sm">
                      {confirmation.confirmLabel}
                    </button>
                    <button type="button" onClick={() => resolveConfirmation(false)} className="btn-secondary flex-1 text-sm">
                      Cancel
                    </button>
                  </div>
                  <p className="mt-2 text-xs text-content-secondary">Nothing happens until you choose. Cancelling means no change was made.</p>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* ---- error ---------------------------------------------------- */}
          <AnimatePresence>
            {error && !confirmation && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                exit={{ opacity: 0, height: 0 }}
                className="overflow-hidden border-t border-danger/25 bg-danger/5"
              >
                <div className="flex items-start gap-2 px-4 py-2.5">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-danger" aria-hidden />
                  <p className="flex-1 text-xs text-danger">{error}</p>
                  <button type="button" onClick={clearError} className="text-xs font-semibold text-danger underline">
                    Dismiss
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* ---- composer ------------------------------------------------- */}
          <div className="border-t border-line/70 px-3 py-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => (listening ? stopListening() : void startListening())}
                disabled={!speechInputSupported}
                aria-label={listening ? "Stop listening" : "Start listening"}
                title={speechInputSupported ? (listening ? "Stop listening" : "Tap to talk") : "This browser cannot listen — type instead"}
                className={cn(
                  "flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white transition",
                  listening ? "bg-crimson shadow-glow-red" : "bg-gradient-to-br from-crimson-bright to-crimson shadow-glow-red-sm",
                  !speechInputSupported && "opacity-40",
                )}
              >
                <Mic className="h-5 w-5" aria-hidden />
              </button>
              <input
                ref={inputRef}
                type="text"
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") onSend();
                }}
                placeholder={configured ? "Type your message…" : "Type “help me” for emergency commands…"}
                aria-label="Type a message for Medi Voice"
                className="field h-11 flex-1 rounded-full px-4 text-sm"
              />
              <button
                type="button"
                onClick={onSend}
                disabled={!canSend}
                aria-label="Send message"
                className={cn(
                  "flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition",
                  canSend ? "bg-ink text-white" : "bg-line text-content-secondary",
                )}
              >
                <Send className="h-4 w-4" aria-hidden />
              </button>
            </div>

            <p className="mt-2 flex items-start gap-1.5 text-[0.68rem] leading-snug text-content-secondary">
              <Info className="mt-0.5 h-3 w-3 shrink-0" aria-hidden />
              {/* Honest limits, stated where the user is, not buried in docs. */}
              Medi Voice listens only while you tap the microphone or have “Hey MEDIPAL” on with this panel open — a web page cannot hear anything once it is closed or the phone is locked. MEDIPAL does not record or store your audio, and your transcript is deleted when you clear the conversation.
            </p>
          </div>
        </motion.aside>
      )}
    </AnimatePresence>
  );
}
