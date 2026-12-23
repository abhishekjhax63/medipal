/**
 * Server-side configuration loader.
 *
 * Loads `.env` (frontend preview values) and `.env.server` (secrets) into
 * `process.env` without overriding anything already set in the real
 * environment — so a hosting platform's dashboard variables always win.
 *
 * SECURITY: nothing in this file is ever sent to the browser. Provider keys
 * (AI, Razorpay secret, Geoapify) live only here and in `.env.server`, which is
 * git-ignored. The client never receives them; it talks to this server instead.
 */

import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

/** Repository root (one level above `server/`). */
export const ROOT = resolve(here, "..");

function parseEnvFile(contents) {
  const values = {};
  for (const rawLine of contents.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const separator = line.indexOf("=");
    if (separator === -1) continue;
    const key = line.slice(0, separator).trim();
    let value = line.slice(separator + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (key) values[key] = value;
  }
  return values;
}

function loadFile(name) {
  const path = resolve(ROOT, name);
  if (!existsSync(path)) return {};
  try {
    return parseEnvFile(readFileSync(path, "utf8"));
  } catch {
    return {};
  }
}

// `.env.server` (secrets) takes precedence over `.env` (public preview values),
// and both defer to the ambient process environment.
const merged = { ...loadFile(".env"), ...loadFile(".env.server") };
for (const [key, value] of Object.entries(merged)) {
  if (process.env[key] === undefined) process.env[key] = value;
}

const read = (key) => (typeof process.env[key] === "string" ? process.env[key].trim() : "");

/**
 * Reads an integer with a floor and a ceiling. An unparseable or out-of-range
 * value falls back to the documented default rather than propagating NaN into a
 * threshold — a broken env var must never silently change how freshness is
 * judged.
 */
const int = (key, fallback, min, max) => {
  const parsed = Number.parseInt(read(key), 10);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) return fallback;
  return parsed;
};

/**
 * Gemini's official OpenAI-compatible surface. Google documents this URL and
 * its `chat/completions` contract, so it is the one thing that is safe to
 * derive from a key alone — unlike the model name, which the account must
 * actually be entitled to. `AI_MODEL` therefore always wins over the default.
 * https://ai.google.dev/gemini-api/docs/openai
 */
const GEMINI_OPENAI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/openai";
/**
 * Measured against a real Gemini key on 2026-12-23 while building Medi Voice.
 * The `-lite` alias was the only family that was both fast enough to converse
 * with (~6s) and able to emit a function call through this compatibility
 * surface. The plain `gemini-3.x-flash` ids are thinking models here: 12-26s,
 * and they returned `finish_reason:"length"` with no tool call, which silently
 * breaks the Voice Action Registry. `AI_MODEL` overrides this.
 */
const GEMINI_DEFAULT_MODEL = "gemini-flash-lite-latest";

const aiBaseUrl = read("AI_BASE_URL");
const aiApiKey = read("AI_API_KEY") || read("GEMINI_API_KEY");
/**
 * Gemini is selected only when a Gemini key is present AND no generic
 * OpenAI-compatible endpoint was configured. An explicit `AI_BASE_URL` always
 * wins, so an operator pointing MEDIPAL at another gateway is never overridden.
 */
const usingGemini = Boolean(read("GEMINI_API_KEY")) && !aiBaseUrl;

export const config = {
  port: Number.parseInt(read("PORT") || "8787", 10),
  ai: {
    baseUrl: (aiBaseUrl || (usingGemini ? GEMINI_OPENAI_BASE_URL : "")).replace(/\/+$/, ""),
    apiKey: aiApiKey,
    model: read("AI_MODEL") || (usingGemini ? GEMINI_DEFAULT_MODEL : ""),
    /** Reporting only. Never surfaced to the browser with a URL or a key. */
    provider: usingGemini ? "gemini" : aiBaseUrl ? "openai-compatible" : null,
    /**
     * Explicit capability switches; a model is never assumed to accept media.
     * Gemini's Flash and Pro models do accept image input through the
     * compatibility layer, but the operator still opts in — MEDIPAL does not
     * infer vision support from a model name it cannot verify at boot.
     */
    supportsImages: read("AI_SUPPORTS_IMAGES").toLowerCase() === "true",
    supportsVideoFrames: read("AI_SUPPORTS_VIDEO_FRAMES").toLowerCase() === "true",
    ffmpegPath: read("FFMPEG_PATH") || "ffmpeg",
    ffprobePath: read("FFPROBE_PATH") || "ffprobe",
  },
  razorpay: {
    keyId: read("RAZORPAY_KEY_ID"),
    keySecret: read("RAZORPAY_KEY_SECRET"),
  },
  geoapify: {
    apiKey: read("GEOAPIFY_API_KEY"),
  },
  /**
   * OpenStreetMap facility directory. These are public endpoints that need no
   * key, so the real hospital search works out of the box. Override the URLs
   * only to point at a self-hosted Nominatim/Overpass instance, which is what a
   * deployment handling serious traffic must do — see docs/INTEGRATIONS.md.
   */
  osm: {
    nominatimUrl: read("OSM_NOMINATIM_URL") || "https://nominatim.openstreetmap.org",
    overpassUrl: read("OSM_OVERPASS_URL") || "https://overpass-api.de/api/interpreter",
    /**
     * Nominatim's usage policy requires a descriptive agent identifying the
     * application. A real contact address should be supplied by the operator.
     */
    userAgent:
      read("OSM_USER_AGENT") ||
      "MEDIPAL/1.0 (healthcare facility directory; +https://medipal.example)",
    contactEmail: read("OSM_CONTACT_EMAIL"),
    /**
     * The public Overpass instances answer a query that has to wait for a free
     * worker with a plain `502 At capacity`, and a dense city query can
     * legitimately take the better part of a minute. A single attempt is
     * therefore not enough — these bound the retry loop. The attempt timeout
     * must exceed the slowest realistic query, and the deadline caps the whole
     * call so a retry can never hang a request.
     */
    overpassAttempts: int("OSM_OVERPASS_ATTEMPTS", 3, 1, 6),
    overpassBackoffMs: int("OSM_OVERPASS_BACKOFF_MS", 1200, 100, 30000),
    overpassTimeoutMs: int("OSM_OVERPASS_TIMEOUT_MS", 60000, 5000, 120000),
    overpassDeadlineMs: int("OSM_OVERPASS_DEADLINE_MS", 80000, 5000, 180000),
  },
  database: {
    /** Least-privilege role used by the running server (RLS applies). */
    url: read("DATABASE_URL"),
    /** Superuser URL, used ONLY by `npm run db:setup`. Never by the server. */
    adminUrl: read("DATABASE_ADMIN_URL"),
  },
  blood: {
    /** Platform-admin key for the Blood Bank network console. */
    adminKey: read("BLOOD_ADMIN_KEY"),
    /** Minutes between scheduled Bihar availability synchronisations. */
    syncIntervalMinutes: int("BLOOD_SYNC_INTERVAL_MINUTES", 15, 1, 1440),
    /** Freshness ladder. 0-30 min LIVE, 30-120 RECENT, 120-360 STALE, 360+ OUTDATED. */
    liveThresholdMinutes: int("BLOOD_LIVE_THRESHOLD_MINUTES", 30, 1, 10080),
    recentThresholdMinutes: int("BLOOD_RECENT_THRESHOLD_MINUTES", 120, 1, 10080),
    staleThresholdMinutes: int("BLOOD_STALE_THRESHOLD_MINUTES", 360, 1, 43200),
    /**
     * Used ONLY when a provider reports plain units and no status of its own.
     * When a provider states a status, that status is copied verbatim instead.
     */
    lowUnitsThreshold: int("BLOOD_LOW_UNITS_THRESHOLD", 3, 0, 1000),
    /** A source with no successful sync for this long is reported DEGRADED. */
    providerDegradedMinutes: int("BLOOD_PROVIDER_DEGRADED_MINUTES", 60, 1, 43200),
    /** ... and for this long, OFFLINE. */
    providerOfflineMinutes: int("BLOOD_PROVIDER_OFFLINE_MINUTES", 360, 1, 43200),
    /** Retry policy for provider HTTP calls. Exponential backoff, never a hot loop. */
    providerAttempts: int("BLOOD_PROVIDER_ATTEMPTS", 3, 1, 6),
    providerBackoffMs: int("BLOOD_PROVIDER_BACKOFF_MS", 700, 50, 30000),
    providerTimeoutMs: int("BLOOD_PROVIDER_TIMEOUT_MS", 12000, 1000, 120000),
    /** Record cap per run, so a runaway provider cannot exhaust memory. */
    maxRecordsPerRun: int("BLOOD_SYNC_MAX_RECORDS", 20000, 1, 500000),
  },
  eraktkosh: {
    /**
     * The official authorised e-RaktKosh integration. Nothing is assumed:
     * a base URL alone is not enough — the deployment must also be told which
     * paths and auth header the issued credentials expect. No path is ever
     * guessed by MEDIPAL.
     */
    baseUrl: read("ERAKTKOSH_API_BASE_URL").replace(/\/+$/, ""),
    apiKey: read("ERAKTKOSH_API_KEY"),
    apiSecret: read("ERAKTKOSH_API_SECRET"),
    centresPath: read("ERAKTKOSH_CENTRES_PATH"),
    availabilityPath: read("ERAKTKOSH_AVAILABILITY_PATH"),
    districtsPath: read("ERAKTKOSH_DISTRICTS_PATH"),
    authHeader: read("ERAKTKOSH_AUTH_HEADER") || "Authorization",
    authScheme: read("ERAKTKOSH_AUTH_SCHEME") || "Bearer",
  },
  auth: {
    /** Shared only with a trusted identity gateway, never a browser. */
    gatewaySecret: read("EUPCHAR_AUTH_GATEWAY_SECRET"),
  },
  /**
   * Smart Emergency SOS. The notification transport is deliberately generic: a
   * deployment supplies its own provider, because MEDIPAL has no authorised
   * relationship with any telecom provider and must never imply that it does.
   */
  emergency: {
    /**
     * An outbound HTTPS webhook that accepts `{ to, message }` and returns 2xx
     * once the provider has accepted the alert. This is the ONLY path by which
     * MEDIPAL sends an emergency notice; without it every notification is stored
     * as `not_configured` and the UI says nothing was sent.
     */
    smsWebhookUrl: read("EMERGENCY_SMS_WEBHOOK_URL"),
    /** Optional bearer header for the webhook. */
    smsWebhookToken: read("EMERGENCY_SMS_WEBHOOK_TOKEN"),
    /** A human label for the provider, shown in delivery logs. */
    smsProviderLabel: read("EMERGENCY_SMS_PROVIDER_LABEL") || "configured_sms_gateway",
    /** Sender id / from address passed through to the provider when set. */
    smsSender: read("EMERGENCY_SMS_SENDER"),
    /**
     * Public base URL used to build tracking links (e.g. https://medipal.app).
     * When unset, links are rendered relative so a misconfigured deployment
     * cannot emit a link to the wrong host.
     */
    trackingBaseUrl: read("EMERGENCY_TRACKING_BASE_URL").replace(/\/+$/, ""),
    /** How long a tracking link stays valid. Default 24 hours. */
    trackingTtlMinutes: int("EMERGENCY_TRACKING_TTL_MINUTES", 1440, 15, 43200),
    /** Default countdown seconds before an un-cancelled detection alerts. */
    countdownSeconds: int("EMERGENCY_COUNTDOWN_SECONDS", 30, 5, 120),
    /** Attempts per notification before it is left `failed` for a retry. */
    notifyAttempts: int("EMERGENCY_NOTIFY_ATTEMPTS", 2, 1, 5),
    notifyTimeoutMs: int("EMERGENCY_NOTIFY_TIMEOUT_MS", 8000, 1000, 30000),
  },
  eupchar: {
    /**
     * Platform-admin key for the E-UPCHAR price-management console. Mirrors
     * BLOOD_ADMIN_KEY: it is entered by an operator, sent as
     * `x-medipal-admin-key`, and never shipped to the browser bundle.
     */
    adminKey: read("EUPCHAR_ADMIN_KEY"),
  },
};

export const readiness = {
  ai: Boolean(config.ai.baseUrl && config.ai.apiKey && config.ai.model),
  payments: Boolean(config.razorpay.keyId && config.razorpay.keySecret),
  maps: Boolean(config.geoapify.apiKey),
  blood: Boolean(config.database.url),
  bloodAdmin: Boolean(config.blood.adminKey),
  /** Ambulance shares the blood-bank database and platform-admin key. */
  ambulance: Boolean(config.database.url),
  ambulanceAdmin: Boolean(config.blood.adminKey),
  eupcharAuth: Boolean(config.auth.gatewaySecret),
  /** True when the E-UPCHAR price console has a platform-admin key. */
  eupcharAdmin: Boolean(config.eupchar.adminKey),
  /**
   * The OpenStreetMap directory is always available: both its endpoints are
   * public and keyless. The flag exists so an operator who points the URLs at a
   * self-hosted instance still gets an honest status line.
   */
  osm: Boolean(config.osm.nominatimUrl && config.osm.overpassUrl),
  /**
   * True only when an outbound messaging webhook is configured. Until then,
   * emergency notifications are recorded as `not_configured` — MEDIPAL never
   * reports a queued alert as delivered.
   */
  emergencyMessaging: Boolean(config.emergency.smsWebhookUrl),
  /** Emergency features need the shared database, like the other modules. */
  emergency: Boolean(config.database.url),
  /**
   * True only when the official e-RaktKosh integration has been issued an
   * authorised base URL AND the paths those credentials expect. MEDIPAL never
   * guesses an endpoint, so this stays false until an operator supplies all of
   * them.
   */
  eraktkosh: Boolean(
    config.eraktkosh.baseUrl &&
      config.eraktkosh.apiKey &&
      config.eraktkosh.centresPath &&
      config.eraktkosh.availabilityPath,
  ),
};
