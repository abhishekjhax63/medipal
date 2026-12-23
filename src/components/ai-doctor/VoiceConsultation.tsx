/**
 * MEDIPAL AI Doctor — full-screen voice consultation.
 *
 * §6 asks for the existing AI Doctor to gain a real two-way voice conversation,
 * not a second chatbot. This component adds exactly that on top of the module
 * that is already there: it speaks into the same `/api/ai/chat` stream the text
 * chat uses, so the AI Doctor's existing system prompt, its refusal to diagnose,
 * and its honesty rules all still apply.
 *
 * What it will not do:
 *  - It does not diagnose, prescribe, or promise an outcome. The disclaimer is
 *    on screen the whole time, and spoken once at the start.
 *  - It does not keep chatting through a medical emergency. If the user says
 *    something that matches MEDIPAL's on-device emergency matcher, the
 *    conversation stops and the emergency numbers take over — the same
 *    deterministic matcher the global assistant uses, with no network involved.
 *  - It does not record audio. Speech recognition is the browser's own, and the
 *    transcript lives in memory until the tab is closed.
 */

import { AnimatePresence, motion } from "framer-motion";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Mic, MicOff, PhoneCall, ShieldAlert, Sparkles, Trash2, Volume2, VolumeX, X } from "lucide-react";
import { VoiceOrb } from "@/components/voice/VoiceOrb";
import { VoiceWaveform } from "@/components/voice/VoiceWaveform";
import { cn } from "@/lib/cn";
import { createChatMessage, sendChatMessage } from "@/services/aiDoctorService";
import {
  createAmplitudeMonitor,
  createRecognizer,
  createSpeaker,
  detectLanguage,
  describeRecognitionError,
  isSpeechRecognitionSupported,
  isSpeechSynthesisSupported,
  requestMicrophone,
  type AmplitudeMonitor,
  type Recognizer,
  type Speaker,
} from "@/voice/speech";
import { detectEmergencyIntent } from "@/voice/emergencyIntent";
import type { ChatMessage } from "@/types/aiDoctor";
import type { VoiceLanguage, VoiceState } from "@/voice/types";

const OPENING_LINE =
  "Hello, I am MEDIPAL's AI health assistant. I am not a licensed doctor and I cannot diagnose you. Tell me what you are feeling and I will ask a few questions. If this is an emergency, please call 112 now.";

const EMERGENCY_LINE =
  "This sounds like it could be a medical emergency. Please call 112 right now. I am stopping this conversation so nothing delays you.";

export type VoiceConsultationProps = {
  open: boolean;
  onClose: () => void;
  /** Pre-fills the first turn, e.g. from the "topic" query parameter. */
  initialTopic?: string | null;
};

type Line = { id: string; role: "user" | "assistant"; text: string };

function newId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return `line-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function VoiceConsultation({ open, onClose, initialTopic }: VoiceConsultationProps) {
  const [state, setState] = useState<VoiceState>("ready");
  const [lines, setLines] = useState<Line[]>([]);
  const [partial, setPartial] = useState("");
  const [amplitude, setAmplitude] = useState(0);
  const [listening, setListening] = useState(false);
  const [muted, setMuted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [emergency, setEmergency] = useState(false);
  const [ended, setEnded] = useState(false);
  const [started, setStarted] = useState(false);

  const messagesRef = useRef<ChatMessage[]>([]);
  const recognizerRef = useRef<Recognizer | null>(null);
  const monitorRef = useRef<AmplitudeMonitor | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const mutedRef = useRef(muted);
  const openRef = useRef(open);
  const busyRef = useRef(false);
  const languageRef = useRef<VoiceLanguage>("en");
  const listRef = useRef<HTMLDivElement>(null);

  mutedRef.current = muted;
  openRef.current = open;

  const speaker = useMemo<Speaker>(() => createSpeaker(), []);

  const pushLine = useCallback((line: Line) => setLines((current) => [...current, line].slice(-80)), []);

  useEffect(() => {
    const node = listRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [lines, partial]);

  const stopListening = useCallback(() => {
    recognizerRef.current?.stop();
    recognizerRef.current = null;
    monitorRef.current?.stop();
    monitorRef.current = null;
    setListening(false);
    setPartial("");
    setAmplitude(0);
  }, []);

  const speak = useCallback(
    async (text: string) => {
      if (!text.trim()) {
        setState("ready");
        return;
      }
      if (mutedRef.current || !isSpeechSynthesisSupported()) {
        setState("ready");
        return;
      }
      setState("speaking");
      await speaker.speak(text, languageRef.current);
      setState("ready");
    },
    [speaker],
  );

  /** One consultation turn, reusing the AI Doctor's own streamed endpoint. */
  const askDoctor = useCallback(
    async (question: string) => {
      if (busyRef.current) return;
      busyRef.current = true;
      setError(null);
      setState("understanding");

      const userMessage = createChatMessage("user", question);
      messagesRef.current = [...messagesRef.current, userMessage];
      pushLine({ id: userMessage.id, role: "user", text: question });

      const assistantId = newId();
      pushLine({ id: assistantId, role: "assistant", text: "" });

      const controller = new AbortController();
      abortRef.current = controller;
      let latest = "";

      try {
        setState("processing");
        await sendChatMessage(
          messagesRef.current,
          (result) => {
            if (controller.signal.aborted) return;
            latest = result.message.content;
            setLines((current) => current.map((line) => (line.id === assistantId ? { ...line, text: latest } : line)));
          },
          controller.signal,
        );
        if (controller.signal.aborted) return;
        const reply = latest.trim();
        if (!reply) {
          setError("The AI Doctor returned no answer. Please try again.");
          setState("error");
          return;
        }
        messagesRef.current = [...messagesRef.current, createChatMessage("assistant", reply)];
        await speak(reply);
      } catch (caught) {
        if (controller.signal.aborted) return;
        const message = (caught as Error)?.message || "The AI Doctor could not be reached.";
        setLines((current) => current.map((line) => (line.id === assistantId ? { ...line, text: message } : line)));
        setError(message);
        setState("error");
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
        busyRef.current = false;
      }
    },
    [pushLine, speak],
  );

  const listen = useCallback(async () => {
    if (!isSpeechRecognitionSupported()) {
      setError("This browser cannot listen. Use the AI Doctor's text chat instead.");
      setState("error");
      return;
    }
    setError(null);
    const permission = await requestMicrophone();
    if (permission === "denied") {
      setState("permission_required");
      setError("Microphone access was blocked. Allow the microphone in your browser settings, or type in the text chat.");
      return;
    }
    if (permission === "unsupported") {
      setError("This browser cannot share the microphone. Use the text chat instead.");
      setState("error");
      return;
    }

    const monitor = createAmplitudeMonitor(setAmplitude);
    monitorRef.current = monitor;
    void monitor.start();

    const recognizer = createRecognizer(languageRef.current, {
      onStart: () => {
        setListening(true);
        setState("listening");
      },
      onPartial: setPartial,
      onFinal: (text) => {
        setPartial("");
        languageRef.current = detectLanguage(text, languageRef.current);
        const intent = detectEmergencyIntent(text);
        // §6 — a possible emergency ends the consultation, it does not extend it.
        if (intent.emergency) {
          stopListening();
          setEmergency(true);
          setEnded(true);
          pushLine({ id: newId(), role: "user", text });
          pushLine({ id: newId(), role: "assistant", text: EMERGENCY_LINE });
          void speak(EMERGENCY_LINE);
          return;
        }
        void askDoctor(text);
      },
      onError: (code, message) => {
        stopListening();
        if (code === "no-speech") {
          setState("ready");
          return;
        }
        const described = message || describeRecognitionError(code);
        if (described) {
          setError(described);
          setState(code === "not-allowed" ? "permission_required" : "error");
        } else {
          setState("ready");
        }
      },
      onEnd: () => stopListening(),
    });

    recognizerRef.current = recognizer;
    await recognizer.start();
  }, [askDoctor, pushLine, speak, stopListening]);

  // ---- session lifecycle ---------------------------------------------------
  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => {
      setStarted(true);
      pushLine({ id: newId(), role: "assistant", text: OPENING_LINE });
      void speak(OPENING_LINE);
    }, 260);
    return () => window.clearTimeout(timer);
  }, [open, pushLine, speak]);

  useEffect(() => {
    if (!open) return;
    // Every time the assistant finishes, hand the microphone back — that is what
    // makes this a conversation rather than a series of separate questions.
    if (state !== "ready" || !started || ended || emergency) return;
    const timer = window.setTimeout(() => {
      if (!openRef.current || busyRef.current) return;
      void listen();
    }, 700);
    return () => window.clearTimeout(timer);
  }, [state, started, ended, emergency, open, listen]);

  const endConsultation = useCallback(() => {
    stopListening();
    speaker.cancel();
    abortRef.current?.abort();
    abortRef.current = null;
    busyRef.current = false;
    setEnded(true);
    setState("ready");
  }, [speaker, stopListening]);

  const close = useCallback(() => {
    endConsultation();
    onClose();
    // Reset for a fresh consultation next time the panel opens.
    window.setTimeout(() => {
      setLines([]);
      messagesRef.current = [];
      setEmergency(false);
      setEnded(false);
      setStarted(false);
      setError(null);
      setState("ready");
    }, 260);
  }, [endConsultation, onClose]);

  useEffect(
    () => () => {
      recognizerRef.current?.abort();
      monitorRef.current?.stop();
      speaker.cancel();
      abortRef.current?.abort();
    },
    [speaker],
  );

  const summary = useMemo(() => {
    const userLines = lines.filter((line) => line.role === "user").map((line) => line.text.trim()).filter(Boolean);
    if (userLines.length === 0) return null;
    return userLines.slice(-6);
  }, [lines]);

  if (!open) return null;

  return (
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-label="AI Doctor voice consultation"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 flex flex-col bg-[radial-gradient(120%_90%_at_50%_0%,rgba(255,231,237,0.98)_0%,rgba(255,245,247,0.99)_45%,rgba(255,255,255,1)_100%)] backdrop-blur-glass"
    >
      {/* ---- header -------------------------------------------------------- */}
      <header className="flex items-center justify-between gap-3 px-5 pt-6">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-full border border-crimson/20 bg-white/85 text-crimson">
            <Sparkles className="h-4 w-4" aria-hidden />
          </span>
          <div className="leading-tight">
            <p className="font-display text-sm font-semibold text-content-primary">AI Doctor · Voice consultation</p>
            <p className="font-manrope text-[0.56rem] uppercase tracking-[0.2em] text-content-secondary">
              AI health assistant · not a licensed doctor
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setMuted((current) => !current);
              if (!muted) speaker.cancel();
            }}
            disabled={!isSpeechSynthesisSupported()}
            aria-label={muted ? "Unmute the AI Doctor" : "Mute the AI Doctor"}
            className={cn(
              "flex h-10 w-10 items-center justify-center rounded-full transition",
              muted ? "text-content-secondary hover:text-crimson" : "bg-crimson/10 text-crimson",
              !isSpeechSynthesisSupported() && "opacity-40",
            )}
          >
            {muted ? <VolumeX className="h-5 w-5" aria-hidden /> : <Volume2 className="h-5 w-5" aria-hidden />}
          </button>
          <button
            type="button"
            onClick={close}
            aria-label="Close the voice consultation"
            className="glass-light flex h-10 w-10 items-center justify-center rounded-full text-content-secondary shadow-glass transition hover:text-crimson"
          >
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>
      </header>

      {/* ---- body ---------------------------------------------------------- */}
      <div className="flex flex-1 flex-col items-center overflow-hidden px-5">
        {emergency ? (
          <div className="mt-6 w-full max-w-lg rounded-4xl border border-danger/30 bg-danger/5 p-5 text-center">
            <AlertTriangle className="mx-auto h-8 w-8 text-danger" aria-hidden />
            <p className="mt-3 font-display text-lg font-semibold text-content-primary">Call 112 now</p>
            <p className="mt-1.5 text-sm text-content-secondary">{EMERGENCY_LINE}</p>
            <a
              href="tel:112"
              className="btn-primary mt-4 inline-flex items-center gap-2"
            >
              <PhoneCall className="h-4 w-4" aria-hidden />
              Call 112
            </a>
            <p className="mt-3 text-xs text-content-secondary">
              The AI Doctor has stopped. It cannot dispatch an ambulance, and it will not claim to have done so.
            </p>
          </div>
        ) : (
          <>
            <div className="mt-3 shrink-0">
              <VoiceOrb state={state} amplitude={amplitude} size={164} />
            </div>
            <p className="mt-1 shrink-0 font-manrope text-[0.6rem] uppercase tracking-[0.22em] text-content-secondary">
              {state === "listening"
                ? "Listening"
                : state === "processing" || state === "understanding"
                  ? "Thinking"
                  : state === "speaking"
                    ? "Speaking"
                    : state === "permission_required"
                      ? "Microphone permission needed"
                      : state === "error"
                        ? "Something went wrong"
                        : listening
                          ? "Listening"
                          : "Ready"}
            </p>
            {listening && (
              <div className="shrink-0 pt-1">
                <VoiceWaveform state={state} amplitude={amplitude} bars={16} className="h-9" />
              </div>
            )}
          </>
        )}

        {/* Transcript */}
        <div
          ref={listRef}
          role="log"
          aria-live="polite"
          className="no-scrollbar mt-4 flex w-full max-w-2xl flex-1 flex-col gap-3 overflow-y-auto pb-4"
        >
          {lines.map((line) => (
            <div key={line.id} className={cn("flex", line.role === "user" ? "justify-end" : "justify-start")}>
              <p
                className={cn(
                  "max-w-[86%] rounded-3xl px-4 py-2.5 text-sm leading-relaxed",
                  line.role === "user"
                    ? "bg-gradient-to-br from-crimson-bright to-crimson text-white shadow-glow-red-sm"
                    : "glass-light text-content-primary",
                )}
              >
                {line.text || <span className="text-content-secondary">…</span>}
              </p>
            </div>
          ))}
          {partial && (
            <div className="flex justify-end">
              <p className="max-w-[86%] rounded-3xl bg-crimson/15 px-4 py-2.5 text-sm italic text-crimson">{partial}</p>
            </div>
          )}

          <AnimatePresence>
            {ended && summary && (
              <motion.div
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                className="glass-panel mt-2 rounded-3xl p-4"
              >
                <p className="font-display text-sm font-semibold text-content-primary">Conversation summary</p>
                <p className="mt-1 text-xs text-content-secondary">
                  This is a record of what you described — not a diagnosis and not medical advice.
                </p>
                <ul className="mt-2.5 flex flex-col gap-1.5">
                  {summary.map((item, index) => (
                    <li key={index} className="flex gap-2 text-sm text-content-primary">
                      <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-crimson" aria-hidden />
                      {item}
                    </li>
                  ))}
                </ul>
                <p className="mt-3 text-xs text-content-secondary">
                  Please show this to a qualified doctor. For anything urgent, call 112.
                </p>
              </motion.div>
            )}
          </AnimatePresence>

          {error && (
            <div className="flex items-start gap-2 rounded-2xl border border-danger/25 bg-danger/5 px-3.5 py-2.5">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-danger" aria-hidden />
              <p className="text-xs text-danger">{error}</p>
            </div>
          )}
        </div>
      </div>

      {/* ---- controls ------------------------------------------------------ */}
      <footer className="flex flex-col items-center gap-3 border-t border-line/70 px-5 py-5">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => {
              if (emergency || ended) return;
              void listen();
            }}
            disabled={emergency || ended || listening}
            aria-label={listening ? "Listening" : "Speak to the AI Doctor"}
            className={cn(
              "flex h-16 w-16 touch-none items-center justify-center rounded-full text-white transition",
              listening || emergency || ended
                ? "bg-crimson/40"
                : "bg-gradient-to-br from-crimson-bright to-crimson shadow-glow-red hover:scale-105",
            )}
          >
            {listening ? <Mic className="h-7 w-7 animate-pulse" aria-hidden /> : <Mic className="h-7 w-7" aria-hidden />}
          </button>
          <button
            type="button"
            onClick={endConsultation}
            disabled={ended || emergency}
            className={cn(
              "flex h-12 items-center gap-2 rounded-full border border-crimson/25 bg-white/80 px-4 text-sm font-semibold text-content-primary transition hover:border-crimson/45",
              (ended || emergency) && "opacity-40",
            )}
          >
            <MicOff className="h-4 w-4" aria-hidden />
            End conversation
          </button>
          <button
            type="button"
            onClick={() => {
              endConsultation();
              setLines([]);
              messagesRef.current = [];
              setEnded(false);
              setEmergency(false);
              setStarted(false);
              requestAnimationFrame(() => {
                setStarted(true);
                pushLine({ id: newId(), role: "assistant", text: OPENING_LINE });
                void speak(OPENING_LINE);
              });
            }}
            aria-label="Start a new consultation"
            className="flex h-12 w-12 items-center justify-center rounded-full border border-crimson/25 bg-white/80 text-content-secondary transition hover:border-crimson/45 hover:text-crimson"
          >
            <Trash2 className="h-4 w-4" aria-hidden />
          </button>
        </div>
        <p className="flex max-w-2xl items-start gap-1.5 text-center text-[0.68rem] leading-relaxed text-content-secondary">
          <ShieldAlert className="mt-0.5 h-3 w-3 shrink-0" aria-hidden />
          MEDIPAL's AI Doctor gives general health information only. It cannot diagnose, prescribe or dispatch help. For chest pain, breathing difficulty, severe bleeding or sudden weakness, call 112 immediately. Your audio is not recorded or stored by MEDIPAL.
        </p>
        {typeof initialTopic === "string" && initialTopic && lines.length <= 1 && (
          <button
            type="button"
            onClick={() => void askDoctor(`I would like to talk about ${initialTopic}.`)}
            className="rounded-full border border-crimson/20 bg-white/75 px-3.5 py-1.5 text-xs text-content-secondary transition hover:border-crimson/40 hover:text-content-primary"
          >
            Talk about “{initialTopic}”
          </button>
        )}
      </footer>
    </motion.div>
  );
}
