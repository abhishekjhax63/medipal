/**
 * Browser client for the Smart Hospital & Bed Finder (§3).
 *
 * Public reads need no credential. The provider and platform-admin calls send
 * the operator's key or the facility's own reporting token — never a bundled
 * secret, exactly like the Blood Bank and Ambulance consoles.
 */

import { API_BASE } from "@/services/eupchar/config";
import type {
  BedAvailabilityResponse,
  BedCategory,
  BedFinderStatus,
  BedProvider,
  BedSearchResponse,
} from "@/services/beds/types";

export class BedApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status = 0, code = "REQUEST_FAILED") {
    super(message);
    this.name = "BedApiError";
    this.status = status;
    this.code = code;
  }
}

type SearchParams = {
  query?: string;
  latitude?: number;
  longitude?: number;
  radiusKm?: number;
  category?: BedCategory | "";
  limit?: number;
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
    throw new BedApiError(
      "MEDIPAL could not reach the bed finder. Check your connection and try again.",
      0,
      "NETWORK",
    );
  }

  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const record = (payload ?? {}) as { error?: string; code?: string };
    throw new BedApiError(
      record.error || `The bed finder replied with status ${response.status}.`,
      response.status,
      record.code || "REQUEST_FAILED",
    );
  }
  return payload as T;
}

function jsonInit(method: string, body: unknown, headers: Record<string, string> = {}): RequestInit {
  return {
    method,
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  };
}

export const bedApi = {
  status: (signal?: AbortSignal) => request<BedFinderStatus>("/api/beds/status", { signal }),

  search: (params: SearchParams, signal?: AbortSignal) => {
    const search = new URLSearchParams();
    if (params.query?.trim()) search.set("q", params.query.trim());
    if (Number.isFinite(params.latitude) && Number.isFinite(params.longitude)) {
      search.set("lat", String(params.latitude));
      search.set("lng", String(params.longitude));
    }
    if (params.radiusKm) search.set("radiusKm", String(params.radiusKm));
    if (params.category) search.set("category", params.category);
    if (params.limit) search.set("limit", String(params.limit));
    return request<BedSearchResponse>(`/api/beds/search?${search.toString()}`, { signal });
  },

  availability: (reference: string, signal?: AbortSignal) =>
    request<BedAvailabilityResponse>(`/api/beds/availability?${new URLSearchParams({ provider: reference })}`, { signal }),

  provider: (reference: string, signal?: AbortSignal) =>
    request<BedAvailabilityResponse>(`/api/beds/providers/${encodeURIComponent(reference)}`, { signal }),

  /** The operator console. `adminKey` is entered by a human and held in state. */
  admin: {
    list: (adminKey: string, signal?: AbortSignal) =>
      request<{ providers: readonly BedProvider[]; categories: readonly BedCategory[] }>("/api/beds/providers", {
        headers: { "x-medipal-admin-key": adminKey },
        signal,
      }),

    create: (adminKey: string, body: Record<string, unknown>) =>
      request<{ provider: BedProvider }>("/api/beds/providers", jsonInit("POST", body, { "x-medipal-admin-key": adminKey })),

    update: (adminKey: string, reference: string, body: Record<string, unknown>) =>
      request<{ provider: BedProvider }>(
        `/api/beds/providers/${encodeURIComponent(reference)}`,
        jsonInit("PUT", body, { "x-medipal-admin-key": adminKey }),
      ),

    remove: (adminKey: string, reference: string) =>
      request<{ deleted: string }>(`/api/beds/providers/${encodeURIComponent(reference)}`, {
        method: "DELETE",
        headers: { "x-medipal-admin-key": adminKey },
      }),

    issueToken: (adminKey: string, reference: string) =>
      request<{ reference: string; token: string; notice: string }>(
        `/api/beds/providers/${encodeURIComponent(reference)}/token`,
        { method: "POST", headers: { "x-medipal-admin-key": adminKey } },
      ),

    history: (adminKey: string, reference: string) =>
      request<{ events: readonly Record<string, unknown>[] }>(
        `/api/beds/availability/history?${new URLSearchParams({ provider: reference })}`,
        { headers: { "x-medipal-admin-key": adminKey } },
      ),
  },

  /** The provider dashboard: a verified facility reporting with its own token. */
  report: (credentials: { adminKey?: string; providerToken?: string }, body: Record<string, unknown>) =>
    request<{ providerRef: string; notice: string }>("/api/beds/availability", jsonInit("PUT", body, {
      ...(credentials.adminKey ? { "x-medipal-admin-key": credentials.adminKey } : {}),
      ...(credentials.providerToken ? { "x-medipal-provider-token": credentials.providerToken } : {}),
    })),
};
