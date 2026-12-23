/**
 * Medi Voice — on-device speech input and output.
 *
 * MEDIPAL reaches Gemini through its OpenAI-compatible text surface, which has
 * no browser audio channel (see `server/voice.mjs` → `liveAudio: false`). So the
 * microphone and the speaker are the browser's own: Web Speech recognition for
 * input, speech synthesis for output. Both are treated as optional — when a
 * browser does not support them, the assistant reports that plainly and the
 * text input keeps working.
 *
 * Nothing here records audio. Speech recognition may stream to the browser's own
 * provider, which the OS permission prompt covers; MEDIPAL itself neither stores
 * nor forwards raw audio.
 */

import type { VoiceLanguage, VoicePermission } from "@/voice/types";

/** The subset of the Web Speech API MEDIPAL uses. */
type SpeechAlternative = { transcript: string; confidence: number };
type SpeechResult = { isFinal: boolean; length: number; 0: SpeechAlternative };
type SpeechResultList = { length: number; [index: number]: SpeechResult };
type SpeechRecognitionEventLike = { resultIndex: number; results: SpeechResultList };
type SpeechRecognitionErrorEventLike = { error: string; message?: string };

type SpeechRecognitionLike = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  onstart: (() => void) | null;
};

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function recognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const scope = window as unknown as Record<string, unknown>;
  const ctor = scope.SpeechRecognition || scope.webkitSpeechRecognition;
  return typeof ctor === "function" ? (ctor as SpeechRecognitionCtor) : null;
}

export function isSpeechRecognitionSupported(): boolean {
  return recognitionCtor() !== null;
}

export function isSpeechSynthesisSupported(): boolean {
  return typeof window !== "undefined" && typeof window.speechSynthesis !== "undefined";
}

/**
 * Maps MEDIPAL's language choice to a BCP-47 tag for the browser engines.
 * Hinglish is Hindi spoken with English words, so `hi-IN` is the closer
 * recogniser; English stays `en-IN` because that is where MEDIPAL's users are.
 */
export function speechLocale(language: VoiceLanguage): string {
  if (language === "hi" || language === "hinglish") return "hi-IN";
  return "en-IN";
}

/**
 * A cheap, on-device language guess for the first turn, before any model has
 * seen the text. Devanagari is unambiguous; Roman script that contains common
 * Hindi function words is treated as Hinglish. It is a heuristic, and the model
 * still answers in whatever language the user actually used.
 */
const HINGLISH_MARKERS = [
  "mujhe", "chahiye", "karo", "kro", "hai", "kya", "nahi", "nahin", "mera", "mere", "meri",
  "aas", "paas", "paas", "dikhao", "dikha", "batao", "bata", "kahan", "kaise", "kitna",
  "hospital", "khojo", "khoj", "madad", "ambulance", "accident", "khoon", "blood", "dawai",
  "doctor", "daktar", "bukhar", "dard", "thik", "theek", "jaldi", "abhi", "please", "bhai",
];

export function detectLanguage(text: string, fallback: VoiceLanguage = "en"): VoiceLanguage {
  const value = text.trim();
  if (!value) return fallback;
  if (/[\u0900-\u097F]/.test(value)) return "hi";
  const words = value.toLowerCase().split(/[^a-z]+/).filter(Boolean);
  if (words.length === 0) return fallback;
  const hits = words.filter((word) => HINGLISH_MARKERS.includes(word)).length;
  // One marker in a short sentence is enough to switch; long English sentences
  // need two so a stray "please" does not flip the language.
  if (hits >= 2 || (hits >= 1 && words.length <= 6)) return "hinglish";
  return "en";
}

export type RecognizerHandlers = {
  /** A finalised phrase the user has finished saying. */
  onFinal: (transcript: string) => void;
  /** Live partial text, for showing the user what was heard. */
  onPartial?: (transcript: string) => void;
  onError?: (code: string, message: string) => void;
  onEnd?: () => void;
  onStart?: () => void;
};

export type Recognizer = {
  start: () => Promise<void>;
  stop: () => void;
  abort: () => void;
  supported: boolean;
};

/** Human-readable reasons, so the UI never shows a raw error code. */
export function describeRecognitionError(code: string): string {
  switch (code) {
    case "not-allowed":
    case "service-not-allowed":
      return "Microphone access was blocked. Allow the microphone in your browser settings, or type your message instead.";
    case "no-speech":
      return "I did not hear anything. Tap the microphone and try again.";
    case "audio-capture":
      return "No microphone was found on this device. You can type your message instead.";
    case "network":
      return "Speech recognition needs a network connection on this browser. You can type your message instead.";
    case "aborted":
      return "";
    default:
      return "Speech recognition stopped unexpectedly. You can type your message instead.";
  }
}

/**
 * Creates a single-use recogniser. `continuous` stays off deliberately: a
 * tap-to-talk session ends when the user pauses, so the microphone is never
 * open longer than the user asked for.
 */
export function createRecognizer(language: VoiceLanguage, handlers: RecognizerHandlers): Recognizer {
  const Ctor = recognitionCtor();
  if (!Ctor) {
    return {
      supported: false,
      start: async () => {
        handlers.onError?.("unsupported", "This browser cannot listen. Type your message instead.");
        handlers.onEnd?.();
      },
      stop: () => {},
      abort: () => {},
    };
  }

  const recognition = new Ctor();
  recognition.lang = speechLocale(language);
  recognition.continuous = false;
  recognition.interimResults = true;
  recognition.maxAlternatives = 1;

  let finished = false;
  const settle = () => {
    if (finished) return;
    finished = true;
    handlers.onEnd?.();
  };

  recognition.onstart = () => handlers.onStart?.();

  recognition.onresult = (event) => {
    let interim = "";
    for (let index = event.resultIndex; index < event.results.length; index += 1) {
      const result = event.results[index];
      const transcript = result[0]?.transcript ?? "";
      if (result.isFinal) {
        if (transcript.trim()) handlers.onFinal(transcript.trim());
      } else {
        interim += transcript;
      }
    }
    if (interim.trim()) handlers.onPartial?.(interim.trim());
  };

  recognition.onerror = (event) => {
    finished = true;
    handlers.onError?.(event.error, event.message || describeRecognitionError(event.error));
  };

  recognition.onend = () => settle();

  return {
    supported: true,
    start: async () => {
      try {
        recognition.start();
      } catch (error) {
        // `start()` throws if a session is already running; that is not a failure.
        const message = (error as Error)?.message || "";
        if (!/already started/i.test(message)) {
          finished = true;
          handlers.onError?.("start-failed", "The microphone could not be started. Please try again.");
        }
      }
    },
    stop: () => {
      try {
        recognition.stop();
      } catch {
        settle();
      }
    },
    abort: () => {
      finished = true;
      try {
        recognition.abort();
      } catch {
        /* nothing to abort */
      }
    },
  };
}

export type Speaker = {
  speak: (text: string, language: VoiceLanguage) => Promise<void>;
  cancel: () => void;
};

/**
 * Speaks a reply and resolves when the audio finishes — so the UI's "speaking"
 * state tracks real playback rather than an assumed duration. A browser with no
 * synthesis support resolves immediately, and the caller shows the text instead.
 */
export function createSpeaker(onBoundary?: (spoken: string) => void): Speaker {
  let current: SpeechSynthesisUtterance | null = null;

  return {
    speak(text, language) {
      return new Promise<void>((resolve) => {
        if (!isSpeechSynthesisSupported() || !text.trim()) {
          resolve();
          return;
        }
        const synth = window.speechSynthesis;
        synth.cancel();
        const utterance = new SpeechSynthesisUtterance(text);
        utterance.lang = speechLocale(language);
        utterance.rate = 1;
        utterance.pitch = 1;
        const voice = pickVoice(synth, utterance.lang);
        if (voice) utterance.voice = voice;
        current = utterance;
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          if (current === utterance) current = null;
          resolve();
        };
        utterance.onend = finish;
        utterance.onerror = finish;
        if (onBoundary) {
          utterance.onboundary = (event: SpeechSynthesisEvent) => {
            const detail = event as SpeechSynthesisEvent & { charLength?: number };
            if (typeof event.charIndex === "number") {
              onBoundary(text.slice(0, event.charIndex + (detail.charLength || 0)));
            }
          };
        }
        synth.speak(utterance);
      });
    },
    cancel() {
      if (isSpeechSynthesisSupported()) window.speechSynthesis.cancel();
      current = null;
    },
  };
}

function pickVoice(synth: SpeechSynthesis, lang: string): SpeechSynthesisVoice | null {
  try {
    const voices = synth.getVoices();
    if (!voices?.length) return null;
    const exact = voices.find((voice) => voice.lang?.toLowerCase() === lang.toLowerCase());
    if (exact) return exact;
    const prefix = lang.slice(0, 2).toLowerCase();
    return voices.find((voice) => voice.lang?.toLowerCase().startsWith(prefix)) ?? null;
  } catch {
    return null;
  }
}

/**
 * Reads the microphone permission without prompting. Chrome exposes the
 * `microphone` permission name; other browsers report `unsupported`, and the
 * assistant then relies on the recogniser's own error to learn the truth.
 */
export async function readMicrophonePermission(): Promise<VoicePermission> {
  if (typeof navigator === "undefined" || !navigator.permissions?.query) return "unsupported";
  try {
    const status = await navigator.permissions.query({ name: "microphone" as PermissionName });
    if (status.state === "granted") return "granted";
    if (status.state === "denied") return "denied";
    return "unknown";
  } catch {
    return "unsupported";
  }
}

/**
 * Asks for the microphone once, in response to a user gesture. This is what
 * makes "Permission required" a real state: the prompt is only shown when the
 * user actually taps the microphone.
 */
export async function requestMicrophone(): Promise<VoicePermission> {
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) return "unsupported";
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    // The recogniser opens its own capture; release this probe immediately.
    stream.getTracks().forEach((track) => track.stop());
    return "granted";
  } catch (error) {
    const name = (error as DOMException)?.name;
    return name === "NotAllowedError" || name === "SecurityError" ? "denied" : "unknown";
  }
}

/**
 * Measures live microphone amplitude for the waveform. Returns `null` when the
 * browser cannot provide it, so the UI falls back to a non-amplitude animation
 * instead of inventing levels.
 */
export type AmplitudeMonitor = {
  start: () => Promise<void>;
  stop: () => void;
};

export function createAmplitudeMonitor(onLevel: (level: number) => void): AmplitudeMonitor {
  let context: AudioContext | null = null;
  let stream: MediaStream | null = null;
  let frame = 0;
  let analyser: AnalyserNode | null = null;

  const stop = () => {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    analyser = null;
    stream?.getTracks().forEach((track) => track.stop());
    stream = null;
    if (context) {
      void context.close().catch(() => {});
      context = null;
    }
    onLevel(0);
  };

  return {
    async start() {
      if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) return;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const Ctor = (window as unknown as Record<string, unknown>).AudioContext as typeof AudioContext | undefined;
        const LegacyCtor = (window as unknown as Record<string, unknown>).webkitAudioContext as typeof AudioContext | undefined;
        const Audio = Ctor || LegacyCtor;
        if (!Audio) {
          stop();
          return;
        }
        context = new Audio();
        const source = context.createMediaStreamSource(stream);
        analyser = context.createAnalyser();
        analyser.fftSize = 512;
        analyser.smoothingTimeConstant = 0.75;
        source.connect(analyser);
        const data = new Uint8Array(analyser.frequencyBinCount);
        const tick = () => {
          if (!analyser) return;
          analyser.getByteTimeDomainData(data);
          let peak = 0;
          for (let index = 0; index < data.length; index += 1) {
            const deviation = Math.abs(data[index] - 128) / 128;
            if (deviation > peak) peak = deviation;
          }
          onLevel(Math.min(1, peak * 1.8));
          frame = requestAnimationFrame(tick);
        };
        frame = requestAnimationFrame(tick);
      } catch {
        // A denied probe is fine — the recogniser reports permission itself.
        stop();
      }
    },
    stop,
  };
}
