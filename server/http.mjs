/**
 * Minimal HTTP helpers shared by the MEDIPAL route modules.
 *
 * Everything the client receives is JSON. Errors are shaped once, here, so no
 * handler can accidentally leak an internal message for a 5xx while still
 * reporting a precise reason for 4xx.
 */

export class HttpError extends Error {
  constructor(statusCode, message, code = undefined, detail = undefined) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.detail = detail;
  }
}

/**
 * The caller's address, used as a rate-limit key and recorded on an incident.
 *
 * Behind a hosting proxy (Vercel, nginx, a load balancer) `request.socket`
 * points at the proxy, so reading it directly would put every visitor into a
 * single rate-limit bucket. The forwarded headers are therefore preferred, and
 * the left-most hop is the originating client — which is also why they are
 * trusted *only* for throttling and never for an authorization decision.
 */
export function clientIp(request) {
  const headers = request?.headers ?? {};
  const forwarded = headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.trim()) {
    const first = forwarded.split(",")[0].trim();
    if (first) return first;
  }
  const real = headers["x-real-ip"];
  if (typeof real === "string" && real.trim()) return real.trim();
  const address = request?.socket?.remoteAddress;
  return typeof address === "string" && address ? address : "unknown";
}

export function sendJson(response, statusCode, body) {
  const payload = JSON.stringify(body);
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(payload),
    "Cache-Control": "no-store",
  });
  response.end(payload);
}

export function sendError(response, error) {
  const status = Number.isInteger(error?.statusCode) ? error.statusCode : 500;
  const message =
    status >= 500 && !error?.statusCode
      ? "Something went wrong on the server."
      : error?.message || "Request failed.";
  const body = { error: message };
  if (error?.code) body.code = error.code;
  if (error?.detail) body.detail = error.detail;
  if (status >= 500 && error?.cause?.message) {
    console.error(`[medipal] ${error.code || "error"}: ${error.cause.message}`);
  }
  sendJson(response, status, body);
}

export async function readJsonBody(request, limitBytes = 256 * 1024) {
  return new Promise((resolveBody, rejectBody) => {
    const chunks = [];
    let size = 0;
    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > limitBytes) {
        rejectBody(new HttpError(413, "Request body is too large."));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      if (!raw) return resolveBody({});
      try {
        const parsed = JSON.parse(raw);
        resolveBody(parsed && typeof parsed === "object" ? parsed : {});
      } catch {
        rejectBody(new HttpError(400, "Request body must be valid JSON."));
      }
    });
    request.on("error", rejectBody);
  });
}
