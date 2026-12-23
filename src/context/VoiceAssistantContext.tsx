/**
 * Medi Voice — application-wide assistant state.
 *
 * This provider is the only thing that turns a conversation into an action. It
 * enforces MEDIPAL's safety rules at the one place they can actually be broken:
 *
 *  - **The model requests; the app performs.** Tool calls are executed here
 *    through `src/voice/registry.ts`, which routes into real screens and APIs.
 *  - **Sensitive actions need a human.** Anything in `SENSITIVE_TOOLS` is held
 *    behind an on-screen confirmation that the user must approve; a "no" means
 *    nothing happened, and the model is told exactly that.
 *  - **Emergencies do not wait for Gemini.** A clear emergency phrase is matched
 *    on-device first and opens the SOS screen immediately, provider or not.
 *  - **Nothing is faked.** States are driven by real microphone, stream and
 *    speech events. A failed provider is reported as an error, never as an
 *    invented answer, and `liveAudio`/`wakeWord` are reported as the browser
 *    truly supports them.
 *
 * No raw audio is stored or transmitted by MEDIPAL: speech recognition is the
 * browser's own, and the transcript kept here is in memory for this session.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useEmergency } from "@/context/EmergencyContext";
import { fetchVoiceCapabilities, streamVoiceTurn, VoiceApiError } from "@/voice/api";
import {
  createAmplitudeMonitor,
  createRecognizer,
  createSpeaker,
  detectLanguage,
  describeRecognitionError,
  isSpeechRecognitionSupported,
  isSpeechSynthesisSupported,
  readMicrophonePermission,
  requestMicrophone,
  type AmplitudeMonitor,
  type Recognizer,
  type Speaker,
} from "@/voice/speech";
import { detectEmergencyIntent, emergencyReply } from "@/voice/emergencyIntent";
import {
  createVoiceActions,
  VOICE_ACTION_NAMES,
  VOICE_SENSITIVE_TOOLS,
  type VoiceActionName,
} from "@/voice/registry";
import type {
  VoiceCapabilities,
  VoiceConfirmation,
  VoiceLanguage,
  VoiceMessage,
  VoicePermission,
  VoiceState,
  VoiceToolCall,
  VoiceTurn,
} from "@/voice/types";

/** How many tool rounds one user turn may chain before we stop. */
const MAX_TOOL_ROUNDS = 3;
/** The message the user hears when the assistant is not configured here. */
const NOT_CONFIGURED_REPLY =
  "Medi Voice's AI is not configured on this server yet, so I can only handle emergency commands. Say \"help me\" and I will open the SOS screen.";

const SENSITIVE = new Set<string>(VOICE_SENSITIVE_TOOLS);

/** A human sentence for each sensitive action, so consent is informed. */
const CONFIRMATION_COPY: Record<string, { prompt: string; confirmLabel: string }> = {
  share_emergency_location: {
    prompt: "This will record an SOS and send your current location to your saved emergency contacts.",
    confirmLabel: "Share location & alert contacts",
  },
  start_emergency_monitoring: {
    prompt: "This turns automatic shake and accident monitoring on for this device while the page stays open.",
    confirmLabel: "Turn monitoring on",
  },
  stop_emergency_monitoring: {
    prompt: "This turns automatic shake and accident monitoring off. You will not be protected by motion detection.",
    confirmLabel: "Turn monitoring off",
  },
  create_blood_request: {
    prompt: "This opens the Blood Bank request form with your details kept. Nothing is submitted until you send it.",
    confirmLabel: "Open the request form",
  },
  request_appointment: {
    prompt: "This opens your appointments screen with these details kept. No booking is made by the assistant.",
    confirmLabel: "Open appointments",
  },
  manage_emergency_contacts: {
    prompt: "This will change your saved emergency contacts.",
    confirmLabel: "Continue",
  },
};

function labelForAction(name: string): string {
  const labels: Record<string, string> = {
    open_emergency_sos: "Opening Emergency SOS",
    share_emergency_location: "Sharing your location",
    start_emergency_monitoring: "Starting monitoring",
    stop_emergency_monitoring: "Stopping monitoring",
    navigate_to_page: "Opening a screen",
    go_home: "Going home",
    go_back: "Going back",
    find_nearby_hospitals: "Searching hospitals",
    search_blood_donors: "Searching blood donors",
    search_blood_banks: "Searching blood banks",
    create_blood_request: "Opening the blood request",
    search_diagnostic_tests: "Searching diagnostic centres",
    find_doctors: "Searching doctors",
    request_appointment: "Opening appointments",
    open_ai_doctor: "Opening the AI Doctor",
    open_medical_reports: "Opening your reports",
    manage_emergency_contacts: "Updating contacts",
    open_family_dashboard: "Opening Family Safety",
    read_notifications: "Reading your alerts",
    change_language: "Changing language",
  };
  return labels[name] ?? "Working";
}

function newTurnId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return `turn-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Strips a leading wake phrase, so "Hey MEDIPAL, find a hospital" is a command. */
export function stripWakeWord(text: string): string {
  return text.replace(/^\s*(hey|hay|hi|ok|okay)?\s*(medipal|medi pal|medi voice|medivoice)\b[,.\s]*/i, "").trim();
}

export function containsWakeWord(text: string): boolean {
  return /(^|\s)(hey|hay|ok|okay)\s+(medipal|medi pal|medi voice|medivoice)\b/i.test(text);
}

type VoiceAssistantContextValue = {
  state: VoiceState;
  open: boolean;
  setOpen: (open: boolean) => void;
  toggleOpen: () => void;

  capabilities: VoiceCapabilities | null;
  configured: boolean;

  language: VoiceLanguage;
  setLanguage: (language: VoiceLanguage) => void;

  turns: VoiceTurn[];
  /** The live partial transcript while the user is still speaking. */
  partial: string;
  /** Live, real microphone level between 0 and 1. */
  amplitude: number;

  /** True while the microphone is genuinely capturing. */
  listening: boolean;
  permission: VoicePermission;
  speechInputSupported: boolean;
  speechOutputSupported: boolean;
  speakingEnabled: boolean;
  setSpeakingEnabled: (enabled: boolean) => void;
  wakeWordEnabled: boolean;
  setWakeWordEnabled: (enabled: boolean) => void;

  error: string | null;
  clearError: () => void;
  pendingAction: string | null;
  confirmation: VoiceConfirmation | null;
  resolveConfirmation: (approved: boolean) => void;

  startListening: () => Promise<void>;
  stopListening: () => void;
  /** Stops both the microphone and any speech that is playing. */
  interrupt: () => void;
  sendText: (text: string) => Promise<void>;
  clearConversation: () => void;
  busy: boolean;
};

const VoiceAssistantContext = createContext<VoiceAssistantContextValue | null>(null);

export function VoiceAssistantProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const location = useLocation();
  const emergency = useEmergency();

  const [open, setOpenState] = useState(false);
  const [state, setState] = useState<VoiceState>("ready");
  const [capabilities, setCapabilities] = useState<VoiceCapabilities | null>(null);
  const [language, setLanguageState] = useState<VoiceLanguage>("en");
  const [turns, setTurns] = useState<VoiceTurn[]>([]);
  const [partial, setPartial] = useState("");
  const [amplitude, setAmplitude] = useState(0);
  const [listening, setListening] = useState(false);
  const [permission, setPermission] = useState<VoicePermission>("unknown");
  const [error, setError] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<VoiceConfirmation | null>(null);
  const [speakingEnabled, setSpeakingEnabled] = useState(true);
  const [wakeWordEnabled, setWakeWordEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [online, setOnline] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine !== false));

  // ---- mutable plumbing ----------------------------------------------------
  const messagesRef = useRef<VoiceMessage[]>([]);
  const recognizerRef = useRef<Recognizer | null>(null);
  const amplitudeRef = useRef<AmplitudeMonitor | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const confirmationRef = useRef<((approved: boolean) => void) | null>(null);
  const locationRef = useRef(location.pathname);
  const languageRef = useRef(language);
  const speakingEnabledRef = useRef(speakingEnabled);
  const wakeWordRef = useRef(wakeWordEnabled);
  const listeningRef = useRef(false);

  locationRef.current = location.pathname;
  languageRef.current = language;
  speakingEnabledRef.current = speakingEnabled;
  wakeWordRef.current = wakeWordEnabled;
  listeningRef.current = listening;

  const configured = capabilities?.configured === true;

  const speaker = useMemo<Speaker>(() => createSpeaker(), []);

  // ---- actions -------------------------------------------------------------
  const actions = useMemo(
    () =>
      createVoiceActions({
        navigate,
        goBack: () => navigate(-1),
        setLanguage: (next) => setLanguageState(next),
        emergency: {
          triggerSos: emergency.triggerSos,
          captureLocation: emergency.captureLocation,
          settings: emergency.settings,
          updateSettings: emergency.updateSettings,
          contacts: emergency.contacts,
          incidents: emergency.incidents,
          messagingConfigured: emergency.messagingConfigured,
          saveContact: emergency.saveContact,
          deleteContact: emergency.deleteContact,
          refreshContacts: emergency.refreshContacts,
        },
      }),
    [
      navigate,
      emergency.triggerSos,
      emergency.captureLocation,
      emergency.settings,
      emergency.updateSettings,
      emergency.contacts,
      emergency.incidents,
      emergency.messagingConfigured,
      emergency.saveContact,
      emergency.deleteContact,
      emergency.refreshContacts,
    ],
  );
  const actionsRef = useRef(actions);
  actionsRef.current = actions;

  // ---- capabilities --------------------------------------------------------
  useEffect(() => {
    const controller = new AbortController();
    void fetchVoiceCapabilities(controller.signal).then((result) => {
      if (result) setCapabilities(result);
    });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const update = () => setOnline(navigator.onLine !== false);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  useEffect(() => {
    void readMicrophonePermission().then(setPermission);
  }, []);

  // A user moving to another screen should not keep hearing a reply about the
  // old one. Only speech is cancelled — never an in-flight turn, because the
  // assistant's own tools navigate and must be allowed to finish their round.
  useEffect(() => {
    speaker.cancel();
  }, [location.pathname, speaker]);

  // ---- helpers -------------------------------------------------------------
  const appendTurn = useCallback((turn: VoiceTurn) => {
    setTurns((current) => [...current, turn].slice(-60));
  }, []);

  const updateAssistantTurn = useCallback((id: string, patch: Partial<VoiceTurn>) => {
    setTurns((current) => current.map((turn) => (turn.id === id ? { ...turn, ...patch } : turn)));
  }, []);

  const stopListening = useCallback(() => {
    recognizerRef.current?.stop();
    recognizerRef.current = null;
    amplitudeRef.current?.stop();
    amplitudeRef.current = null;
    setListening(false);
    setPartial("");
    setAmplitude(0);
  }, []);

  /**
   * Speaks a reply and resolves when playback truly finishes. When speech output
   * is off (or unsupported) it resolves at once and the text carries the answer.
   */
  const speak = useCallback(
    async (text: string) => {
      const value = stripWakeWord(text).trim();
      if (!value) {
        setState("ready");
        return;
      }
      if (!speakingEnabledRef.current || !isSpeechSynthesisSupported()) {
        setState("ready");
        return;
      }
      setState("speaking");
      await speaker.speak(value, languageRef.current);
      setState("ready");
    },
    [speaker],
  );

  /** Resolves once the user has approved or declined a sensitive action. */
  const askConfirmation = useCallback(
    (toolName: string, promptOverride?: string) =>
      new Promise<boolean>((resolve) => {
        const copy = CONFIRMATION_COPY[toolName] ?? {
          prompt: promptOverride || "This action changes your data. Continue?",
          confirmLabel: "Continue",
        };
        confirmationRef.current = resolve;
        setConfirmation({
          toolName,
          prompt: promptOverride || copy.prompt,
          confirmLabel: copy.confirmLabel,
          resolve,
        });
        setOpenState(true);
      }),
    [],
  );

  const resolveConfirmation = useCallback((approved: boolean) => {
    confirmationRef.current?.(approved);
    confirmationRef.current = null;
    setConfirmation(null);
  }, []);

  const runToolCall = useCallback(
    async (call: VoiceToolCall): Promise<string> => {
      const handler = actionsRef.current[call.name as VoiceActionName];
      if (typeof handler !== "function") {
        return `MEDIPAL has no implementation for the action "${call.name}", so nothing was done.`;
      }
      let args: Record<string, unknown> = {};
      try {
        const parsed: unknown = JSON.parse(call.arguments || "{}");
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) args = parsed as Record<string, unknown>;
      } catch {
        args = {};
      }

      if (SENSITIVE.has(call.name)) {
        setState("permission_required");
        const approved = await askConfirmation(call.name);
        if (!approved) {
          setState("executing");
          return `The user reviewed this and declined, so nothing was done for "${call.name}". Do not claim it happened.`;
        }
      }

      setState("executing");
      setPendingAction(labelForAction(call.name));
      try {
        const result = await handler(args);
        if (result.closePanel) setOpenState(false);
        return result.summary;
      } catch (caught) {
        return `The action "${call.name}" failed: ${(caught as Error).message || "unknown error"}. Report this failure rather than a success.`;
      } finally {
        setPendingAction(null);
      }
    },
    [askConfirmation],
  );

  /**
   * Runs one full turn: stream from the server, execute any requested tools,
   * feed their real results back, and speak the final reply.
   */
  const runTurn = useCallback(
    async (userText: string) => {
      const text = userText.trim();
      if (!text || busy) return;
      setError(null);

      const detected = detectLanguage(text, languageRef.current);
      if (detected !== languageRef.current) setLanguageState(detected);

      appendTurn({ id: newTurnId(), role: "user", text, createdAt: Date.now() });

      // §5 — the emergency path runs before any network call, so it can never
      // be blocked by a provider outage.
      const emergencyIntent = detectEmergencyIntent(text);
      if (emergencyIntent.emergency && emergencyIntent.tool === "open_emergency_sos") {
        setBusy(true);
        setState("executing");
        setOpenState(true);
        const summary = await runToolCall({
          id: `local_${Date.now()}`,
          name: "open_emergency_sos",
          arguments: JSON.stringify({ reason: text.slice(0, 120) }),
        });
        const reply = emergencyReply(emergencyIntent.kind, detected);
        appendTurn({ id: newTurnId(), role: "assistant", text: reply, actions: ["open_emergency_sos"], createdAt: Date.now() });
        void summary;
        await speak(reply);
        setBusy(false);
        return;
      }

      if (!online) {
        const reply =
          "I am offline, so I cannot reach the AI right now. Emergency commands still work — say \"help me\" and I will open the SOS screen.";
        appendTurn({ id: newTurnId(), role: "assistant", text: reply, error: null, createdAt: Date.now() });
        setState("offline");
        await speak(reply);
        setState("ready");
        return;
      }

      if (!configured) {
        appendTurn({ id: newTurnId(), role: "assistant", text: NOT_CONFIGURED_REPLY, createdAt: Date.now() });
        setState("error");
        await speak(NOT_CONFIGURED_REPLY);
        setState("ready");
        return;
      }

      setBusy(true);
      setState("understanding");
      messagesRef.current.push({ role: "user", content: text });

      const controller = new AbortController();
      abortRef.current = controller;
      const executed: string[] = [];
      const assistantTurnId = newTurnId();
      appendTurn({ id: assistantTurnId, role: "assistant", text: "", createdAt: Date.now() });

      try {
        for (let round = 0; round < MAX_TOOL_ROUNDS; round += 1) {
          let sawDelta = false;
          let finalReply = "";
          let toolCalls: VoiceToolCall[] = [];

          await streamVoiceTurn(
            messagesRef.current,
            { path: locationRef.current, language: languageRef.current },
            (event) => {
              if (event.type === "delta") {
                if (!sawDelta) {
                  sawDelta = true;
                  if (round === 0) setState("processing");
                }
                updateAssistantTurn(assistantTurnId, { text: stripWakeWord(event.text) });
              } else if (event.type === "done") {
                finalReply = event.reply;
                toolCalls = event.toolCalls;
              } else if (event.type === "error") {
                throw new VoiceApiError(event.error, 502, event.code);
              }
            },
            controller.signal,
          );

          if (toolCalls.length === 0) {
            const reply = stripWakeWord(finalReply).trim();
            updateAssistantTurn(assistantTurnId, { text: reply, actions: executed.length ? executed : undefined });
            if (reply) messagesRef.current.push({ role: "assistant", content: reply });
            await speak(reply);
            return;
          }

          // The model asked for actions. Record the request, then run each one
          // through the real registry and hand back only what actually happened.
          messagesRef.current.push({ role: "assistant", content: stripWakeWord(finalReply), toolCalls });
          for (const call of toolCalls) {
            const summary = await runToolCall(call);
            executed.push(call.name);
            messagesRef.current.push({ role: "tool", toolCallId: call.id, name: call.name, content: summary });
          }
          updateAssistantTurn(assistantTurnId, { actions: [...executed] });
        }

        const limitReply = "I have reached the limit of actions I can run in one request. Please tell me the next step.";
        updateAssistantTurn(assistantTurnId, { text: limitReply, actions: executed });
        await speak(limitReply);
      } catch (caught) {
        if (controller.signal.aborted && abortRef.current !== controller) return;
        const apiError = caught instanceof VoiceApiError ? caught : null;
        const message = apiError
          ? apiError.isNotConfigured
            ? NOT_CONFIGURED_REPLY
            : apiError.message
          : (caught as Error)?.message || "Medi Voice failed.";
        updateAssistantTurn(assistantTurnId, { text: message, error: message, actions: executed.length ? executed : undefined });
        setError(message);
        setState(apiError?.isNotConfigured ? "error" : navigator.onLine === false ? "offline" : "error");
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
        setBusy(false);
        setState((current) => (current === "error" || current === "offline" ? current : "ready"));
      }
    },
    [appendTurn, busy, configured, online, runToolCall, speak, updateAssistantTurn],
  );

  const sendText = useCallback(
    async (text: string) => {
      setOpenState(true);
      await runTurn(text);
    },
    [runTurn],
  );

  // ---- microphone ----------------------------------------------------------
  const startListening = useCallback(async () => {
    if (listeningRef.current) return;
    if (!isSpeechRecognitionSupported()) {
      setError("This browser cannot listen. Type your message instead.");
      setState("error");
      return;
    }
    setError(null);
    setOpenState(true);
    setPartial("");

    if (permission === "unknown") setState("permission_required");
    const granted = permission === "granted" ? "granted" : await requestMicrophone();
    setPermission(granted);
    if (granted === "denied") {
      setState("permission_required");
      setError("Microphone access was blocked. Allow the microphone in your browser settings, or type your message instead.");
      return;
    }
    if (granted === "unsupported") {
      setError("This browser cannot share the microphone. Type your message instead.");
      setState("error");
      return;
    }

    const monitor = createAmplitudeMonitor((level) => setAmplitude(level));
    amplitudeRef.current = monitor;
    void monitor.start();

    const recognizer = createRecognizer(languageRef.current, {
      onStart: () => {
        setListening(true);
        setState("listening");
      },
      onPartial: (text) => setPartial(text),
      onFinal: (text) => {
        const cleaned = stripWakeWord(text);
        setPartial("");
        if (!cleaned) {
          // A bare wake word is not a command.
          setState("ready");
          return;
        }
        void runTurn(cleaned);
      },
      onError: (code, message) => {
        recognizerRef.current = null;
        amplitudeRef.current?.stop();
        amplitudeRef.current = null;
        setListening(false);
        setPartial("");
        setAmplitude(0);
        // In a wake-word session, silence is the normal case — not an error.
        if (code === "no-speech" && wakeWordRef.current) {
          setState("ready");
          return;
        }
        if (code === "not-allowed" || code === "service-not-allowed") setPermission("denied");
        const described = message || describeRecognitionError(code);
        if (described) {
          setError(described);
          setState(code === "not-allowed" || code === "service-not-allowed" ? "permission_required" : "error");
        } else {
          setState("ready");
        }
      },
      onEnd: () => {
        recognizerRef.current = null;
        amplitudeRef.current?.stop();
        amplitudeRef.current = null;
        setListening(false);
        setPartial("");
        setAmplitude(0);
        setState((current) => (current === "listening" ? "ready" : current));
      },
    });

    recognizerRef.current = recognizer;
    await recognizer.start();
  }, [permission, runTurn]);

  const interrupt = useCallback(() => {
    stopListening();
    speaker.cancel();
    abortRef.current?.abort();
    abortRef.current = null;
    setBusy(false);
    setState("ready");
  }, [speaker, stopListening]);

  const clearConversation = useCallback(() => {
    interrupt();
    messagesRef.current = [];
    setTurns([]);
    setError(null);
  }, [interrupt]);

  const setOpen = useCallback((next: boolean) => {
    setOpenState(next);
    if (!next) stopListening();
  }, [stopListening]);

  const toggleOpen = useCallback(() => setOpen(!open), [open, setOpen]);

  const setLanguage = useCallback((next: VoiceLanguage) => {
    setLanguageState(next);
    languageRef.current = next;
  }, []);

  const clearError = useCallback(() => {
    setError(null);
    setState((current) => (current === "error" ? "ready" : current));
  }, []);

  // ---- active-session wake word (§8) ---------------------------------------
  // This is honest "active-session" detection: it arms only while the assistant
  // is open and the tab is visible. A page cannot hear anything while closed or
  // while the phone is locked, and MEDIPAL does not pretend otherwise.
  useEffect(() => {
    if (!wakeWordEnabled || !open) return;
    if (state !== "ready" || busy || listening) return;
    const timer = window.setTimeout(() => {
      if (document.visibilityState !== "visible") return;
      void startListening();
    }, 900);
    return () => window.clearTimeout(timer);
  }, [wakeWordEnabled, open, state, busy, listening, startListening]);

  useEffect(
    () => () => {
      recognizerRef.current?.abort();
      amplitudeRef.current?.stop();
      speaker.cancel();
      abortRef.current?.abort();
    },
    [speaker],
  );

  const effectiveState: VoiceState = useMemo(() => {
    if (!online) return "offline";
    return state;
  }, [online, state]);

  const value = useMemo<VoiceAssistantContextValue>(
    () => ({
      state: effectiveState,
      open,
      setOpen,
      toggleOpen,
      capabilities,
      configured,
      language,
      setLanguage,
      turns,
      partial,
      amplitude,
      listening,
      permission,
      speechInputSupported: isSpeechRecognitionSupported(),
      speechOutputSupported: isSpeechSynthesisSupported(),
      speakingEnabled,
      setSpeakingEnabled,
      wakeWordEnabled,
      setWakeWordEnabled,
      error,
      clearError,
      pendingAction,
      confirmation,
      resolveConfirmation,
      startListening,
      stopListening,
      interrupt,
      sendText,
      clearConversation,
      busy,
    }),
    [
      effectiveState, open, setOpen, toggleOpen, capabilities, configured, language, setLanguage, turns, partial,
      amplitude, listening, permission, speakingEnabled, wakeWordEnabled, error, clearError, pendingAction,
      confirmation, resolveConfirmation, startListening, stopListening, interrupt, sendText, clearConversation, busy,
    ],
  );

  return <VoiceAssistantContext.Provider value={value}>{children}</VoiceAssistantContext.Provider>;
}

export function useVoiceAssistant(): VoiceAssistantContextValue {
  const context = useContext(VoiceAssistantContext);
  if (!context) throw new Error("useVoiceAssistant must be used inside a <VoiceAssistantProvider>");
  return context;
}

/** The tool names this client can execute — used by the parity test. */
export const VOICE_CLIENT_TOOLS = VOICE_ACTION_NAMES;
