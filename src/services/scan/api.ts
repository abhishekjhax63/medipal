/**
 * Browser client for the MEDIPAL AI scanning tools (§5–§8).
 *
 * Each scan posts the file to the MEDIPAL server, which holds the provider
 * credential and performs the analysis. The file bytes are never persisted
 * server-side: they travel with the one request and are discarded.
 */

import { API_BASE } from "@/services/eupchar/config";
import type { ScanAttachment, ScanKind, ScanResult, ScanStatus } from "@/services/scan/types";

export class ScanApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status = 0, code = "REQUEST_FAILED") {
    super(message);
    this.name = "ScanApiError";
    this.status = status;
    this.code = code;
  }
}

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_DOCUMENT_BYTES = 15 * 1024 * 1024;
const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

export const ACCEPTED_IMAGE_TYPES = "image/jpeg,image/png,image/webp";

/**
 * Turns a picked or captured file into the attachment the server validates.
 * The size and type checks happen here too, so a user gets a specific reason
 * instead of a failed upload.
 */
export function fileToAttachment(file: File): Promise<ScanAttachment> {
  return new Promise((resolve, reject) => {
    const isPdf = file.type === "application/pdf";
    if (!isPdf && !IMAGE_TYPES.has(file.type)) {
      reject(new ScanApiError("Upload a JPG, PNG or WEBP image, or a PDF.", 0, "UNSUPPORTED_TYPE"));
      return;
    }
    const limit = isPdf ? MAX_DOCUMENT_BYTES : MAX_IMAGE_BYTES;
    if (file.size > limit) {
      reject(new ScanApiError(
        isPdf ? "That PDF is larger than 15 MB." : "That image is larger than 5 MB.",
        0,
        "FILE_TOO_LARGE",
      ));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new ScanApiError("MEDIPAL could not read that file.", 0, "READ_FAILED"));
    reader.onload = () => {
      const dataUrl = typeof reader.result === "string" ? reader.result : "";
      if (!dataUrl.startsWith("data:")) {
        reject(new ScanApiError("MEDIPAL could not read that file.", 0, "READ_FAILED"));
        return;
      }
      resolve({
        kind: isPdf ? "document" : "image",
        name: file.name || (isPdf ? "document.pdf" : "photo.jpg"),
        mimeType: file.type,
        sizeBytes: file.size,
        dataUrl,
      });
    };
    reader.readAsDataURL(file);
  });
}

export const scanApi = {
  status: (signal?: AbortSignal) =>
    fetch(`${API_BASE}/api/scan/status`, { headers: { Accept: "application/json" }, signal })
      .then(async (response) => {
        const payload = (await response.json().catch(() => null)) as ScanStatus | null;
        if (!response.ok || !payload) throw new ScanApiError("The scanning tools are unavailable.", response.status);
        return payload;
      }),

  scan: async (
    kind: ScanKind,
    input: { attachments: readonly ScanAttachment[]; text?: string },
    signal?: AbortSignal,
  ): Promise<ScanResult> => {
    let response: Response;
    try {
      response = await fetch(`${API_BASE}/api/scan/${kind}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ attachments: input.attachments, text: input.text ?? "" }),
        signal,
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") throw error;
      throw new ScanApiError("MEDIPAL could not reach the scanning service. Check your connection and try again.", 0, "NETWORK");
    }

    const payload: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const record = (payload ?? {}) as { error?: string; code?: string };
      throw new ScanApiError(
        record.error || `The scan failed with status ${response.status}.`,
        response.status,
        record.code || "REQUEST_FAILED",
      );
    }
    return payload as ScanResult;
  },
};
