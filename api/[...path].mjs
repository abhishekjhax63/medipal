/**
 * Vercel serverless entry point for MEDIPAL's entire `/api/*` surface.
 *
 * Why this file exists: a Vite build produces static files only, so on Vercel
 * every `/api/*` request used to fall through to a 404 and Medi Voice, the AI
 * Doctor and hospital search had no backend at all. Vercel does not run
 * `server/index.mjs` (no long-lived listener, and it would serve `dist/` a
 * second time), so this adapter hands each request to the *same* router the
 * local server uses. One implementation, two hosts — the response bodies,
 * status codes and `not_configured` reporting cannot drift.
 *
 * What it deliberately does not do:
 *  - it never serves static files (Vercel's CDN owns `dist/`),
 *  - it never starts the background blood-sync scheduler (a serverless
 *    invocation must not leave an interval running),
 *  - it never invents a route. An unrouted path is an explicit 404, exactly as
 *    the local server would answer.
 *
 * Secrets stay server-side: `GEMINI_API_KEY` and the rest are read from the
 * Vercel project environment at request time and are never echoed to a client.
 */

import { handleApi } from "../server/app.mjs";
import { sendError, sendJson } from "../server/http.mjs";

/**
 * The provider is given up to 120s and the client waits 125s, but a hosted
 * function needs an explicit ceiling or it is killed mid-stream. 60s is the
 * maximum an unbundled Vercel plan allows, and comfortably exceeds the ~6s a
 * Medi Voice turn actually takes.
 */
export const config = { maxDuration: 60 };

/**
 * Rebuilds the request URL the router expects.
 *
 * `req.url` is used rather than the framework's parsed params so the query
 * string survives untouched — several routes (facility search, tracking,
 * pagination) read `searchParams` directly. A catch-all function may be
 * invoked with the path already stripped of its `/api` prefix, so it is
 * restored here, once, instead of every route having to test for both forms.
 */
function requestUrl(request) {
  const raw = typeof request.url === "string" && request.url ? request.url : "/";
  const withSlash = raw.startsWith("/") ? raw : `/${raw}`;
  const pathname = withSlash === "/api" || withSlash.startsWith("/api/") ? withSlash : `/api${withSlash}`;
  const host = request.headers["x-forwarded-host"] || request.headers.host || "medipal.local";
  const proto = request.headers["x-forwarded-proto"] || "https";
  return new URL(pathname, `${proto}://${host}`);
}

export default async function handler(request, response) {
  const url = requestUrl(request);
  try {
    const handled = await handleApi(request, response, url);
    if (!handled) sendJson(response, 404, { error: "Unknown API route." });
  } catch (error) {
    // A streaming route may already have sent its SSE headers; in that case the
    // status line is immutable and the only honest move is to close the stream.
    if (response.headersSent) {
      response.end();
      return;
    }
    sendError(response, error);
  }
}
