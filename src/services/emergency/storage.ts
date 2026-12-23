/**
 * Emergency SOS — offline-first browser storage.
 *
 * Emergency calling must never depend on the network or a login (spec §3A), so
 * the pieces needed to act — the emergency contacts, the last known location,
 * the medical profile and the owner key — are cached locally. The server stays
 * the system of record; this cache is what makes the SOS flow survive a dead
 * connection.
 *
 * Nothing secret is stored here: only the caller's own data, which already lives
 * on their device.
 */

import type {
  EmergencyContact,
  EmergencyMedicalProfile,
  EmergencySettings,
} from "@/services/emergency/types";

const PREFIX = "medipal.emergency";

const keys = {
  owner: `${PREFIX}.owner`,
  settings: `${PREFIX}.settings`,
  contacts: `${PREFIX}.contacts`,
  profile: `${PREFIX}.profile`,
  queue: `${PREFIX}.queue`,
  location: `${PREFIX}.lastLocation`,
  demo: `${PREFIX}.demoMode`,
  consent: `${PREFIX}.consent`,
} as const;

function safeRead<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function safeWrite(key: string, value: unknown): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* A full or blocked storage must never break the emergency flow. */
  }
}

/** Stable, anonymous device reference that scopes every personal emergency row. */
export function getOwnerRef(): string {
  if (typeof window === "undefined") return "server-render-owner-ref";
  const existing = window.localStorage.getItem(keys.owner);
  if (existing && existing.length >= 8) return existing;
  const generated =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? `dev_${crypto.randomUUID()}`
      : `dev_${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
  try {
    window.localStorage.setItem(keys.owner, generated);
  } catch {
    /* fall through — a non-persisted ref is better than no ref */
  }
  return generated;
}

export const DEFAULT_SETTINGS: EmergencySettings = {
  monitoringEnabled: false,
  shakeSensitivity: 6,
  accidentSensitivity: 6,
  countdownSeconds: 30,
  alarmEnabled: true,
  vibrationEnabled: true,
  autoShareMedical: true,
  autoShareLocation: true,
};

export function getSettings(): EmergencySettings {
  return { ...DEFAULT_SETTINGS, ...safeRead<Partial<EmergencySettings>>(keys.settings, {}) };
}

export function saveSettings(settings: EmergencySettings): void {
  safeWrite(keys.settings, settings);
}

export function getCachedContacts(): EmergencyContact[] {
  return safeRead<EmergencyContact[]>(keys.contacts, []);
}

export function cacheContacts(contacts: EmergencyContact[]): void {
  safeWrite(keys.contacts, contacts);
}

export function getCachedProfile(): EmergencyMedicalProfile | null {
  return safeRead<EmergencyMedicalProfile | null>(keys.profile, null);
}

export function cacheProfile(profile: EmergencyMedicalProfile | null): void {
  safeWrite(keys.profile, profile);
}

export type LastLocation = {
  latitude: number;
  longitude: number;
  accuracyMeters: number | null;
  capturedAt: string;
};

export function getLastLocation(): LastLocation | null {
  return safeRead<LastLocation | null>(keys.location, null);
}

export function saveLastLocation(location: LastLocation): void {
  safeWrite(keys.location, location);
}

export type QueuedIncident = {
  /** The idempotency key, so a retry can never raise a duplicate alert. */
  idempotencyKey: string;
  payload: Record<string, unknown>;
  queuedAt: string;
  reason: string;
};

export function readQueue(): QueuedIncident[] {
  return safeRead<QueuedIncident[]>(keys.queue, []);
}

export function enqueueIncident(entry: QueuedIncident): void {
  const queue = readQueue().filter((item) => item.idempotencyKey !== entry.idempotencyKey);
  queue.push(entry);
  safeWrite(keys.queue, queue);
}

export function removeFromQueue(idempotencyKey: string): void {
  safeWrite(
    keys.queue,
    readQueue().filter((item) => item.idempotencyKey !== idempotencyKey),
  );
}

export function isDemoMode(): boolean {
  return safeRead<boolean>(keys.demo, false);
}

export function setDemoMode(enabled: boolean): void {
  safeWrite(keys.demo, enabled);
}

export type ConsentState = {
  location: boolean;
  notification: boolean;
  medical: boolean;
  recordedAt: string | null;
};

export function getConsent(): ConsentState {
  return safeRead<ConsentState>(keys.consent, {
    location: false,
    notification: false,
    medical: false,
    recordedAt: null,
  });
}

export function saveConsent(consent: ConsentState): void {
  safeWrite(keys.consent, consent);
}

export function newIdempotencyKey(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? `sos_${crypto.randomUUID()}`
    : `sos_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`;
}
