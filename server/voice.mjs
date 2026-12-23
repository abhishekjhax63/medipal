/**
 * Medi Voice — the conversational endpoint behind the global voice assistant.
 *
 * Shape of the contract (and why):
 *
 *  - The **server** owns the tool schemas and calls the model. The API key never
 *    reaches the browser.
 *  - The **client** owns the tool *handlers*, because almost every action is a
 *    navigation or a screen interaction that only exists in the app. So this
 *    endpoint returns the tool call it wants executed and stops; the client runs
 *    it and posts the result back as a `tool` message. That keeps MEDIPAL's
 *    existing routes, APIs and permission prompts the only thing that can
 *    actually change state — the model can request an action but never perform
 *    one.
 *  - Nothing here reports success on the model's behalf. If a tool result says
 *    "none found", the assistant is told to say exactly that.
 *
 * Streaming mirrors `/api/ai/chat`: SSE frames with comment heartbeats, so a
 * slow provider never looks like a hung app.
 */

import { config, readiness } from "./env.mjs";
import { HttpError, readJsonBody, sendJson } from "./http.mjs";
import { enforceRateLimit } from "./rate-limit.mjs";
import { openCompletionStream, providerRejectionMessage, REQUEST_TIMEOUT_MS } from "./ai.mjs";
import {
  BLOOD_GROUPS,
  SENSITIVE_TOOLS,
  VOICE_ROUTES,
  VOICE_SYSTEM_PROMPT,
  VOICE_TOOLS,
  VOICE_TOOL_NAMES,
} from "./voice/tools.mjs";

/** A spoken turn is short; a long one is a sign the model wandered. */
const MAX_REPLY_TOKENS = 420;
/** How much conversation history the client may send. */
const MAX_HISTORY = 24;
/** Guard rail on a single message so one paste cannot blow up the request. */
const MAX_MESSAGE_CHARS = 4_000;
const MAX_TOOL_RESULT_CHARS = 2_000;

export const voiceConfigured = readiness.ai;

/**
 * The public capability manifest. Booleans and enumerations only — no provider,
 * model, endpoint or credential, exactly like `/api/ai/capabilities`.
 */
export const voiceCapabilities = Object.freeze({
  configured: voiceConfigured,
  tools: VOICE_TOOLS.map((entry) => entry.function.name),
  sensitiveTools: [...SENSITIVE_TOOLS],
  routes: [...VOICE_ROUTES],
  bloodGroups: [...BLOOD_GROUPS],
  languages: ["en", "hi", "hinglish"],
  /**
   * MEDIPAL talks to Gemini through its OpenAI-compatible surface, which is a
   * request/response text API — it has no bidirectional audio channel to hand
   * the browser. So the client uses on-device speech recognition and synthesis
   * around this text endpoint. Reported honestly rather than faked.
   */
  liveAudio: false,
  browserSpeech: true,
  /** A web page cannot hear a wake word while it is closed or the tab is asleep. */
  wakeWord: "tap_to_talk",
  maxHistory: MAX_HISTORY,
});

function asObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : null;
}

function cleanText(value, limit) {
  return typeof value === "string" ? value.trim().slice(0, limit) : "";
}

/**
 * Converts the client's compact transcript into the provider's message format.
 *
 * The pairing matters: an OpenAI-compatible gateway rejects a `tool` message
 * whose `tool_call_id` was never announced by the assistant. The client echoes
 * back the tool calls it was given, so the pair is always reconstructed
 * together — and a `tool` result whose call is missing is dropped rather than
 * sent as an orphan.
 */
export function normaliseVoiceMessages(input) {
  if (!Array.isArray(input)) throw new HttpError(400, "Messages must be a list.", "VALIDATION");
  const collected = [];
  const announcedCalls = new Set();

  for (const raw of input.slice(-MAX_HISTORY)) {
    const message = asObject(raw);
    if (!message) continue;
    const role = message.role;

    if (role === "user") {
      const content = cleanText(message.content, MAX_MESSAGE_CHARS);
      if (content) collected.push({ role: "user", content });
      continue;
    }

    if (role === "assistant") {
      const content = cleanText(message.content, MAX_MESSAGE_CHARS);
      const calls = Array.isArray(message.toolCalls) ? message.toolCalls : [];
      const toolCalls = [];
      for (const rawCall of calls) {
        const call = asObject(rawCall);
        const name = cleanText(call?.name, 60);
        if (!call || !VOICE_TOOL_NAMES.has(name)) continue;
        const id = cleanText(call.id, 80) || `call_${toolCalls.length}_${name}`;
        // Arguments arrive as the raw JSON string the model produced. Re-encode
        // it so a malformed fragment can never be forwarded as valid-looking JSON.
        let args = typeof call.arguments === "string" ? call.arguments : JSON.stringify(call.arguments ?? {});
        try {
          args = JSON.stringify(JSON.parse(args));
        } catch {
          args = "{}";
        }
        toolCalls.push({ id, type: "function", function: { name, arguments: args } });
        announcedCalls.add(id);
      }
      if (!content && !toolCalls.length) continue;
      collected.push(
        toolCalls.length
          ? { role: "assistant", content: content || null, tool_calls: toolCalls }
          : { role: "assistant", content },
      );
      continue;
    }

    if (role === "tool") {
      const toolCallId = cleanText(message.toolCallId, 80);
      if (!toolCallId || !announcedCalls.has(toolCallId)) continue;
      const name = cleanText(message.name, 60);
      collected.push({
        role: "tool",
        tool_call_id: toolCallId,
        ...(name ? { name } : {}),
        content: cleanText(message.content, MAX_TOOL_RESULT_CHARS) || "The action reported no result.",
      });
      continue;
    }
  }

  if (!collected.some((entry) => entry.role === "user")) {
    throw new HttpError(400, "Say or type something for Medi Voice first.", "VALIDATION");
  }
  return collected;
}

/**
 * A short, factual note about where the user is, so "open the reports" resolves
 * on the screen they are already looking at. Only the path is sent — never a
 * user id, a name, or a location.
 */
function contextNote(context) {
  const source = asObject(context);
  if (!source) return "";
  const path = cleanText(source.path, 120);
  const language = cleanText(source.language, 20);
  const area = cleanText(source.area, 120);
  const parts = [];
  if (path) parts.push(`The user is currently on the "${path}" screen.`);
  if (language) parts.push(`They have chosen the reply language "${language}".`);
  if (area) parts.push(`They previously said they are near "${area}".`);
  return parts.join(" ");
}

/** Accumulates streamed `tool_calls` deltas, which arrive split across frames. */
function createToolCallAccumulator() {
  const calls = new Map();
  return {
    push(deltaList) {
      if (!Array.isArray(deltaList)) return;
      for (const raw of deltaList) {
        const delta = asObject(raw);
        if (!delta) continue;
        const index = Number.isInteger(delta.index) ? delta.index : 0;
        const current = calls.get(index) ?? { id: "", name: "", arguments: "" };
        if (typeof delta.id === "string" && delta.id) current.id = delta.id;
        if (typeof delta.function?.name === "string") current.name += delta.function.name;
        if (typeof delta.function?.arguments === "string") current.arguments += delta.function.arguments;
        calls.set(index, current);
      }
    },
    finish() {
      return [...calls.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([, call], index) => ({
          id: call.id || `call_${index}`,
          name: call.name,
          arguments: call.arguments || "{}",
        }))
        // A tool the registry does not know is dropped rather than surfaced:
        // the client could not execute it, and echoing it back would let a
        // hallucinated name travel further than it should.
        .filter((call) => VOICE_TOOL_NAMES.has(call.name));
    },
  };
}

async function streamVoiceTurn(messages, tools, onEvent) {
  const startedAt = Date.now();
  const deadlineAt = startedAt + REQUEST_TIMEOUT_MS;
  const upstream = await openCompletionStream(
    {
      model: config.ai.model,
      messages,
      temperature: 0.2,
      max_tokens: MAX_REPLY_TOKENS,
      stream: true,
      ...(tools.length ? { tools, tool_choice: "auto" } : {}),
    },
    deadlineAt,
  );

  if (!upstream.ok) {
    const detail = await upstream.text().catch(() => "");
    console.error(`[medipal] voice provider error ${upstream.status}: ${detail.slice(0, 200)}`);
    throw new HttpError(502, providerRejectionMessage(upstream.status), "VOICE_PROVIDER_ERROR");
  }

  const reader = upstream.body.getReader();
  const decoder = new TextDecoder();
  const calls = createToolCallAccumulator();
  let buffer = "";
  let reply = "";
  let sawFrame = false;
  let providerError = null;

  const handleLine = (line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith(":") || !trimmed.startsWith("data:")) return;
    const data = trimmed.slice(5).trim();
    if (!data || data === "[DONE]") return;

    let json;
    try {
      json = JSON.parse(data);
    } catch {
      return;
    }
    sawFrame = true;
    if (json.error) {
      providerError = typeof json.error === "string" ? json.error : json.error?.message || "provider error";
      return;
    }
    const delta = json.choices?.[0]?.delta;
    if (!delta) return;
    if (typeof delta.content === "string" && delta.content) {
      reply += delta.content;
      onEvent({ type: "delta", text: reply });
    }
    if (delta.tool_calls) calls.push(delta.tool_calls);
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() || "";
    for (const line of lines) handleLine(line);
  }
  if (buffer) handleLine(buffer);

  const toolCalls = calls.finish();
  if (!reply.trim() && !toolCalls.length) {
    if (providerError) {
      console.error(`[medipal] voice provider stream error: ${String(providerError).slice(0, 200)}`);
      throw new HttpError(502, "Medi Voice could not answer right now. Please try again.", "VOICE_PROVIDER_ERROR");
    }
    if (!sawFrame) {
      throw new HttpError(502, "Medi Voice received no answer from the AI provider.", "VOICE_EMPTY_RESPONSE");
    }
  }

  onEvent({ type: "done", reply: reply.trim(), toolCalls, elapsedMs: Date.now() - startedAt });
}

async function readTurnBody(request) {
  const body = await readJsonBody(request, 128 * 1024);
  const messages = normaliseVoiceMessages(body.messages);
  const note = contextNote(body.context);
  const withContext = note ? [{ role: "system", content: note }, ...messages] : messages;
  return [{ role: "system", content: VOICE_SYSTEM_PROMPT }, ...withContext];
}

/**
 * Routes `/api/voice/*`. Returns `true` when it answered, so the dispatcher in
 * `index.mjs` can fall through to the next module otherwise.
 */
export async function handleVoiceRoute(request, response, url) {
  const path = url.pathname;

  if (path === "/api/voice/info" && request.method === "GET") {
    sendJson(response, 200, voiceCapabilities);
    return true;
  }

  if (path === "/api/voice/turn" && request.method === "POST") {
    // A voice turn costs a provider call, so it is limited per client address.
    enforceRateLimit(`voice:${request.socket.remoteAddress || "unknown"}`, { max: 40 });

    if (!voiceConfigured) {
      // Reported before any stream is opened, so the client can fall back to
      // its local command handling instead of showing a broken conversation.
      throw new HttpError(
        503,
        "Medi Voice is not configured on this server yet. Emergency commands still work without it.",
        "VOICE_NOT_CONFIGURED",
      );
    }

    const messages = await readTurnBody(request);

    response.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    response.flushHeaders?.();
    response.write(": open\n\n");
    const heartbeat = setInterval(() => response.write(": ping\n\n"), 15_000);

    try {
      await streamVoiceTurn(messages, VOICE_TOOLS, (event) => {
        response.write(`data: ${JSON.stringify(event)}\n\n`);
      });
    } catch (error) {
      console.error("[medipal] voice streaming error:", error);
      response.write(
        `data: ${JSON.stringify({ type: "error", error: error.message || "Medi Voice failed.", code: error.code })}\n\n`,
      );
    } finally {
      clearInterval(heartbeat);
      response.end();
    }
    return true;
  }

  return false;
}
