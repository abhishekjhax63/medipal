/**
 * Medi Voice — browser client for `/api/voice/*`.
 *
 * Mirrors `aiDoctorService.ts`: a same-origin POST that streams Server-Sent
 * Events, one assistant message updated in place, and a real timeout. Two
 * things it deliberately does *not* do:
 *
 *  1. It never generates a reply locally. A failed provider call is an error,
 *     surfaced to the UI — never a fabricated answer.
 *  2. It never reads the API key or the provider. The key is server-side only.
 */

import { API_BASE, isApiConnected } from "@/services/eupchar/config";
import type { VoiceCapabilities, VoiceMessage, VoiceToolCall } from "@/voice/types";

/** The server holds its own 120 s provider deadline; the client waits a little longer. */
const REQUEST_TIMEOUT_MS = 125_000;

export class VoiceApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status = 0, code = "REQUEST_FAILED") {
    super(message);
    this.name = "VoiceApiError";
    this.status = status;
    this.code = code;
  }

  /** True when the failure is "the assistant is not configured on this server". */
  get isNotConfigured(): boolean {
    return this.code === "VOICE_NOT_CONFIGURED";
  }
}

export type VoiceTurnEvent =
  | { type: "delta"; text: string }
  | { type: "done"; reply: string; toolCalls: VoiceToolCall[]; elapsedMs: number }
  | { type: "error"; error: string; code?: string };

/**
 * The same-origin API prefix. `API_BASE` is an empty string when MEDIPAL
 * serves its own API (the normal deployment), so paths stay relative.
 */
export function voiceApiBase(): string {
  return API_BASE;
}

/** True when this deployment has a backend at all. */
export const voiceApiConnected = isApiConnected;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function parseToolCalls(value: unknown): VoiceToolCall[] {
  if (!Array.isArray(value)) return [];
  const calls: VoiceToolCall[] = [];
  for (const raw of value) {
    if (!isRecord(raw)) continue;
    if (typeof raw.name !== "string" || !raw.name) continue;
    calls.push({
      id: typeof raw.id === "string" && raw.id ? raw.id : `call_${calls.length}`,
      name: raw.name,
      arguments: typeof raw.arguments === "string" ? raw.arguments : "{}",
    });
  }
  return calls;
}

function parseEvent(data: unknown): VoiceTurnEvent | null {
  if (!isRecord(data)) return null;
  if (data.type === "delta" && typeof data.text === "string") return { type: "delta", text: data.text };
  if (data.type === "done") {
    return {
      type: "done",
      reply: typeof data.reply === "string" ? data.reply : "",
      toolCalls: parseToolCalls(data.toolCalls),
      elapsedMs: typeof data.elapsedMs === "number" ? data.elapsedMs : 0,
    };
  }
  if (data.type === "error") {
    return {
      type: "error",
      error: typeof data.error === "string" ? data.error : "Medi Voice failed.",
      code: typeof data.code === "string" ? data.code : undefined,
    };
  }
  return null;
}

/**
 * Reads the public capability manifest. Never throws on a missing deployment —
 * a 404 or a network failure simply means "not configured", which the caller
 * reports honestly instead of pretending voice is available.
 */
export async function fetchVoiceCapabilities(signal?: AbortSignal): Promise<VoiceCapabilities | null> {
  try {
    const response = await fetch(`${API_BASE}/api/voice/info`, {
      headers: { Accept: "application/json" },
      signal,
    });
    if (!response.ok) return null;
    const payload: unknown = await response.json().catch(() => null);
    if (!isRecord(payload)) return null;
    return {
      configured: payload.configured === true,
      tools: Array.isArray(payload.tools) ? payload.tools.filter((t): t is string => typeof t === "string") : [],
      sensitiveTools: Array.isArray(payload.sensitiveTools)
        ? payload.sensitiveTools.filter((t): t is string => typeof t === "string")
        : [],
      routes: Array.isArray(payload.routes) ? payload.routes.filter((t): t is string => typeof t === "string") : [],
      bloodGroups: Array.isArray(payload.bloodGroups)
        ? payload.bloodGroups.filter((t): t is string => typeof t === "string")
        : [],
      languages: Array.isArray(payload.languages)
        ? (payload.languages.filter((t): t is "en" | "hi" | "hinglish" => t === "en" || t === "hi" || t === "hinglish"))
        : ["en", "hi", "hinglish"],
      liveAudio: payload.liveAudio === true,
      browserSpeech: payload.browserSpeech === true,
      wakeWord: payload.wakeWord === "on_device" ? "on_device" : "tap_to_talk",
      maxHistory: typeof payload.maxHistory === "number" ? payload.maxHistory : 24,
    };
  } catch {
    return null;
  }
}

function withTimeout(external: AbortSignal | undefined, timeoutMs: number) {
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  if (external) {
    if (external.aborted) controller.abort();
    else external.addEventListener("abort", onAbort, { once: true });
  }
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  return {
    controller,
    cleanup: () => {
      window.clearTimeout(timer);
      external?.removeEventListener("abort", onAbort);
    },
  };
}

/**
 * Runs one conversational turn. `onEvent` receives streamed deltas, then a
 * single `done` event carrying the reply and any tool calls the model
 * requested. A `VOICE_NOT_CONFIGURED` rejection arrives *before* any frames, so
 * the caller can fall back to local command handling.
 */
export async function streamVoiceTurn(
  messages: VoiceMessage[],
  context: { path?: string; language?: string; area?: string },
  onEvent: (event: VoiceTurnEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const { controller, cleanup } = withTimeout(signal, REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(`${API_BASE}/api/voice/turn`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
      body: JSON.stringify({ messages, context }),
      signal: controller.signal,
    });

    if (!response.ok) {
      const payload: unknown = await response.json().catch(() => null);
      const record = isRecord(payload) ? payload : {};
      throw new VoiceApiError(
        typeof record.error === "string" ? record.error : "Medi Voice is unavailable right now.",
        response.status,
        typeof record.code === "string" ? record.code : "REQUEST_FAILED",
      );
    }

    const reader = response.body?.getReader();
    if (!reader) throw new VoiceApiError("Medi Voice could not read the reply stream.", 0, "STREAM_UNAVAILABLE");
    const decoder = new TextDecoder();
    let buffer = "";

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";
      for (const line of lines) {
        const trimmed = line.trim();
        // `:` frames are SSE comments — the server's progress heartbeat.
        if (!trimmed || !trimmed.startsWith("data:")) continue;
        const raw = trimmed.slice(5).trim();
        if (!raw || raw === "[DONE]") continue;
        let parsed: unknown;
        try {
          parsed = JSON.parse(raw);
        } catch {
          continue;
        }
        const event = parseEvent(parsed);
        if (event) onEvent(event);
      }
    }
  } catch (error) {
    if (controller.signal.aborted && !signal?.aborted) {
      throw new VoiceApiError("Medi Voice took too long to answer. Please try again.", 0, "TIMEOUT");
    }
    throw error instanceof Error ? error : new VoiceApiError("Medi Voice could not be reached.");
  } finally {
    cleanup();
  }
}
