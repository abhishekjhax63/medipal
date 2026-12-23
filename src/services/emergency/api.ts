/**
 * Browser client for the MEDIPAL Smart Emergency SOS module.
 *
 * Every call is same-origin and goes through the MEDIPAL server, which owns the
 * database, the notification transport and the tracking-token policy. Two rules
 * shape this client:
 *
 *  1. It never fabricates a result. A call that could not reach the server
 *     throws an `EmergencyApiError`; it never resolves with a made-up incident.
 *  2. It never reports a queued alert as sent. The server's notification rows
 *     carry their own `status`, and this client passes that status through
 *     untouched — including `not_configured` when no messaging provider exists.
 */

import { API_BASE } from "@/services/eupchar/config";
import type {
  EmergencyContact,
  EmergencyInfo,
  EmergencyIncident,
  EmergencyMedicalProfile,
  FamilyInviteInput,
  FamilyLink,
  HealthLockerDocument,
  HealthLockerInput,
  IncidentBundle,
  TrackingView,
} from "@/services/emergency/types";

export class EmergencyApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status = 0, code = "REQUEST_FAILED") {
    super(message);
    this.name = "EmergencyApiError";
    this.status = status;
    this.code = code;
  }
}

type RequestOptions = {
  method?: "GET" | "POST" | "PUT" | "DELETE";
  body?: unknown;
  signal?: AbortSignal;
};

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = "GET", body, signal } = options;
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method,
      headers: body ? { "Content-Type": "application/json", Accept: "application/json" } : { Accept: "application/json" },
      body: body ? JSON.stringify(body) : undefined,
      signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new EmergencyApiError(
      "MEDIPAL could not reach the emergency service. Check your connection.",
      0,
      "NETWORK",
    );
  }

  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const record = (payload ?? {}) as { error?: string; code?: string };
    throw new EmergencyApiError(
      record.error || `The emergency service replied with status ${response.status}.`,
      response.status,
      record.code || "REQUEST_FAILED",
    );
  }
  return payload as T;
}

/**
 * Resolves the device position once, only after an explicit user action.
 * A denial is reported honestly and never blocks the emergency flow — a manual
 * call and the address entry still work without a fix.
 */
export function currentPosition(options?: PositionOptions): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      reject(new EmergencyApiError("This device cannot report a location.", 0, "GEOLOCATION_UNSUPPORTED"));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      resolve,
      (error) => {
        const denied = error.code === error.PERMISSION_DENIED;
        reject(
          new EmergencyApiError(
            denied
              ? "Location permission was declined. Your contacts will still be notified; share your address by phone."
              : "Your device could not obtain a location. Share your address by phone.",
            0,
            denied ? "PERMISSION_DENIED" : "POSITION_UNAVAILABLE",
          ),
        );
      },
      { enableHighAccuracy: true, timeout: 12_000, maximumAge: 30_000, ...options },
    );
  });
}

export type CreateIncidentInput = {
  ownerRef: string;
  trigger: EmergencyIncident["trigger"];
  platform: EmergencyIncident["platform"];
  idempotencyKey: string;
  riskScore?: number | null;
  notes?: string | null;
  shareMedical?: boolean;
  location?: {
    latitude: number;
    longitude: number;
    accuracyMeters?: number | null;
    source?: "browser_geolocation" | "device_gps" | "last_known" | "manual";
    label?: string | null;
  } | null;
};

export const emergencyApi = {
  info: (signal?: AbortSignal) => request<EmergencyInfo>("/api/emergency/info", { signal }),

  listContacts: (ownerRef: string, signal?: AbortSignal) =>
    request<{ contacts: EmergencyContact[] }>(
      `/api/emergency/contacts?owner=${encodeURIComponent(ownerRef)}`,
      { signal },
    ),

  saveContact: (input: Partial<EmergencyContact> & { ownerRef: string; fullName: string; phone: string }) =>
    request<{ contact: EmergencyContact }>("/api/emergency/contacts", {
      method: "POST",
      body: input,
    }),

  deleteContact: (id: string, ownerRef: string) =>
    request<{ id: string; deleted: boolean }>(
      `/api/emergency/contacts/${encodeURIComponent(id)}?owner=${encodeURIComponent(ownerRef)}`,
      { method: "DELETE" },
    ),

  getProfile: (ownerRef: string, signal?: AbortSignal) =>
    request<{ profile: EmergencyMedicalProfile | null }>(
      `/api/emergency/profile?owner=${encodeURIComponent(ownerRef)}`,
      { signal },
    ),

  saveProfile: (input: EmergencyMedicalProfile & { ownerRef: string }) =>
    request<{ profile: EmergencyMedicalProfile }>("/api/emergency/profile", {
      method: "PUT",
      body: input,
    }),

  createIncident: (input: CreateIncidentInput) =>
    request<IncidentBundle>("/api/emergency/incidents", { method: "POST", body: input }),

  listIncidents: (ownerRef: string, limit = 20, signal?: AbortSignal) =>
    request<{ incidents: EmergencyIncident[] }>(
      `/api/emergency/incidents?owner=${encodeURIComponent(ownerRef)}&limit=${limit}`,
      { signal },
    ),

  updateIncidentStatus: (publicRef: string, ownerRef: string, status: "resolved" | "cancelled" | "false_alarm") =>
    request<IncidentBundle>(`/api/emergency/incidents/${encodeURIComponent(publicRef)}/status`, {
      method: "POST",
      body: { ownerRef, status },
    }),

  addIncidentLocation: (publicRef: string, input: CreateIncidentInput["location"] & { ownerRef: string }) =>
    request<{ publicRef: string; updatedAt: string }>(
      `/api/emergency/incidents/${encodeURIComponent(publicRef)}/location`,
      { method: "POST", body: input },
    ),

  track: (token: string, signal?: AbortSignal) =>
    request<TrackingView>(`/api/emergency/track/${encodeURIComponent(token)}`, { signal }),

  revokeTracking: (token: string, ownerRef: string) =>
    request<{ revoked: boolean }>(
      `/api/emergency/track/${encodeURIComponent(token)}?owner=${encodeURIComponent(ownerRef)}`,
      { method: "DELETE" },
    ),
};

/** §12 Family Safety links. Consent is recorded by the member with their own reference. */
export const familyApi = {
  list: (ownerRef: string, signal?: AbortSignal) =>
    request<{ links: FamilyLink[] }>(
      `/api/emergency/family/links?owner=${encodeURIComponent(ownerRef)}`,
      { signal },
    ),

  invite: (input: FamilyInviteInput) =>
    request<{ link: FamilyLink }>("/api/emergency/family/links", { method: "POST", body: input }),

  /**
   * The member records consent. `memberRef` must match the invite's member
   * reference or the server records nothing — the owner cannot consent for them.
   */
  recordConsent: (id: string, ownerRef: string, memberRef: string) =>
    request<{ link: FamilyLink }>(`/api/emergency/family/links/${encodeURIComponent(id)}/consent`, {
      method: "POST",
      body: { ownerRef, memberRef },
    }),

  revoke: (id: string, ownerRef: string) =>
    request<{ link: FamilyLink }>(`/api/emergency/family/links/${encodeURIComponent(id)}/revoke`, {
      method: "POST",
      body: { ownerRef },
    }),

  remove: (id: string, ownerRef: string) =>
    request<{ id: string; deleted: boolean }>(
      `/api/emergency/family/links/${encodeURIComponent(id)}?owner=${encodeURIComponent(ownerRef)}`,
      { method: "DELETE" },
    ),
};

/** §11 Digital Health Locker. Stores the user's own record metadata, never a secret. */
export const lockerApi = {
  list: (ownerRef: string, signal?: AbortSignal) =>
    request<{ documents: HealthLockerDocument[] }>(
      `/api/emergency/locker?owner=${encodeURIComponent(ownerRef)}`,
      { signal },
    ),

  create: (input: HealthLockerInput) =>
    request<{ document: HealthLockerDocument }>("/api/emergency/locker", { method: "POST", body: input }),

  update: (id: string, input: HealthLockerInput) =>
    request<{ document: HealthLockerDocument }>(`/api/emergency/locker/${encodeURIComponent(id)}`, {
      method: "PUT",
      body: input,
    }),

  remove: (id: string, ownerRef: string) =>
    request<{ id: string; deleted: boolean }>(
      `/api/emergency/locker/${encodeURIComponent(id)}?owner=${encodeURIComponent(ownerRef)}`,
      { method: "DELETE" },
    ),
};
