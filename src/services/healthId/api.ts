/**
 * Browser client for the Emergency Health ID (§11).
 *
 * The public share read needs no credential; every owner-scoped call carries
 * the device's `ownerRef`. Nothing here is a bundled secret.
 */

import { API_BASE } from "@/services/eupchar/config";
import type {
  HealthIdProfile,
  HealthIdPublicShare,
  HealthIdScopeKey,
  HealthIdShare,
  HealthIdStatus,
} from "@/services/healthId/types";

export class HealthIdApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status = 0, code = "REQUEST_FAILED") {
    super(message);
    this.name = "HealthIdApiError";
    this.status = status;
    this.code = code;
  }
}

type CreateShareInput = {
  readonly ownerRef: string;
  readonly label?: string;
  readonly scope: Partial<Record<HealthIdScopeKey, boolean>>;
  readonly includeContacts?: boolean;
  readonly expiresInMinutes?: number;
};

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      headers: { Accept: "application/json", ...(init?.headers ?? {}) },
      ...init,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new HealthIdApiError(
      "MEDIPAL could not reach the health ID service. Check your connection and try again.",
      0,
      "NETWORK",
    );
  }

  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const record = (payload ?? {}) as { error?: string; code?: string };
    throw new HealthIdApiError(
      record.error || `The health ID service replied with status ${response.status}.`,
      response.status,
      record.code || "REQUEST_FAILED",
    );
  }
  return payload as T;
}

function jsonInit(method: string, body: unknown): RequestInit {
  return { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}

export const healthIdApi = {
  status: (signal?: AbortSignal) => request<HealthIdStatus>("/api/health-id/status", { signal }),

  getProfile: (ownerRef: string, signal?: AbortSignal) =>
    request<{ profile: HealthIdProfile | null }>(
      `/api/health-id/profile?${new URLSearchParams({ ownerRef })}`,
      { signal },
    ).then((payload) => payload.profile),

  saveProfile: (input: HealthIdProfile & { ownerRef: string }) =>
    request<{ profile: HealthIdProfile }>("/api/health-id/profile", jsonInit("PUT", input)).then(
      (payload) => payload.profile,
    ),

  deleteProfile: (ownerRef: string) =>
    request<{ deleted: boolean }>(`/api/health-id/profile?${new URLSearchParams({ ownerRef })}`, {
      method: "DELETE",
    }),

  listShares: (ownerRef: string, signal?: AbortSignal) =>
    request<{ shares: HealthIdShare[] }>(
      `/api/health-id/shares?${new URLSearchParams({ ownerRef })}`,
      { signal },
    ).then((payload) => payload.shares),

  createShare: (input: CreateShareInput) =>
    request<{ share: HealthIdShare; token: string; url: string; notice: string }>(
      "/api/health-id/shares",
      jsonInit("POST", input),
    ),

  revokeShare: (id: string, ownerRef: string) =>
    request<{ revoked: string }>(
      `/api/health-id/shares/${encodeURIComponent(id)}?${new URLSearchParams({ ownerRef })}`,
      { method: "DELETE" },
    ),

  /** The only unauthenticated read. A bad or expired token is a real error. */
  readPublic: (token: string, signal?: AbortSignal) =>
    request<HealthIdPublicShare>(`/api/health-id/share/${encodeURIComponent(token)}`, { signal }),
};
