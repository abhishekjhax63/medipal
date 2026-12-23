/**
 * Medi Voice — shared types for the global voice assistant.
 *
 * The nine visual states in the product specification are represented exactly
 * once, here, so every component that renders the assistant agrees on what it
 * is showing. None of them may be entered without a real cause: `listening`
 * means the microphone is actually capturing, `speaking` means audio is
 * actually playing. There is no "animated for atmosphere" state.
 */

export type VoiceLanguage = "en" | "hi" | "hinglish";

export type VoiceState =
  | "ready"
  | "listening"
  | "understanding"
  | "processing"
  | "executing"
  | "speaking"
  | "permission_required"
  | "offline"
  | "error";

/** What the client may send to `POST /api/voice/turn`. */
export type VoiceMessage =
  | { role: "user"; content: string }
  | { role: "assistant"; content: string; toolCalls?: VoiceToolCall[] }
  | { role: "tool"; toolCallId: string; name: string; content: string };

/** A tool call the model asked for, as returned by the server. */
export type VoiceToolCall = {
  id: string;
  name: string;
  /** Raw JSON string, as produced by the model. */
  arguments: string;
};

/** The epitome of a turn in the visible transcript. */
export type VoiceTurn = {
  id: string;
  role: "user" | "assistant";
  text: string;
  /** Set on an assistant turn that triggered app actions. */
  actions?: string[];
  /** Set when the turn failed, so the transcript shows the real reason. */
  error?: string | null;
  createdAt: number;
};

/** What a tool handler returns. `summary` is what the model is told happened. */
export type VoiceActionResult = {
  /** A short, factual sentence describing what actually happened. */
  summary: string;
  /** Structured detail the UI may show; never sent to the model. */
  data?: unknown;
  /** Navigating actions dismiss the panel so the screen is visible. */
  closePanel?: boolean;
};

/**
 * Public, secret-free capability manifest, mirrored from `GET /api/voice/info`.
 * Booleans and enumerations only — no provider, model, endpoint or credential.
 */
export type VoiceCapabilities = {
  configured: boolean;
  tools: string[];
  sensitiveTools: string[];
  routes: string[];
  bloodGroups: string[];
  languages: VoiceLanguage[];
  liveAudio: boolean;
  browserSpeech: boolean;
  wakeWord: "tap_to_talk" | "on_device";
  maxHistory: number;
};

/** An explicit confirmation request for a sensitive tool, resolved by the user. */
export type VoiceConfirmation = {
  toolName: string;
  /** A human sentence describing exactly what will happen. */
  prompt: string;
  confirmLabel: string;
  resolve: (approved: boolean) => void;
};

export type VoicePermission = "unknown" | "granted" | "denied" | "unsupported";
