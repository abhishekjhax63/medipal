/**
 * MEDIPAL backend — the long-running host.
 *
 * This file owns exactly two things: it binds `config.port`, and it serves the
 * built frontend from `dist/` with an SPA fallback. Every `/api/*` request is
 * handed to the router in `app.mjs`, which is the same router the Vercel
 * serverless function uses — so a hosted deployment and a local one answer
 * from one implementation, and cannot drift apart.
 *
 * The integrations it serves (AI Doctor + Medi Voice proxying, Razorpay,
 * Geoapify, OpenStreetMap facility search, the Blood Bank / Ambulance /
 * E-UPCHAR / Emergency modules) are all imported by `app.mjs`.
 *
 * No provider key is ever returned to the browser.
 */

import { createServer } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, normalize, resolve, sep } from "node:path";
import { ROOT, config, readiness } from "./env.mjs";
import { sendJson, sendError } from "./http.mjs";
// The `/api/*` surface itself lives in `app.mjs`, so the Vercel function can
// reuse exactly this router without starting a listener. This file is only the
// long-running host: it binds a port and additionally serves the built `dist/`.
import { handleApi } from "./app.mjs";
import { startScheduler } from "./blood/scheduler.mjs";

const DIST_DIR = resolve(ROOT, "dist");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".map": "application/json; charset=utf-8",
};

/** Resolves a request path to a file inside `dist`, guarding against traversal. */
function resolveStaticPath(urlPath) {
  const decoded = decodeURIComponent(urlPath.split("?")[0]);
  const safe = normalize(decoded).replace(/^(\.\.[/\\])+/, "");
  const candidate = join(DIST_DIR, safe);
  if (!candidate.startsWith(DIST_DIR + sep) && candidate !== DIST_DIR) return null;
  return candidate;
}

function serveStatic(request, response, urlPath) {
  if (!existsSync(DIST_DIR)) {
    sendJson(response, 503, {
      error:
        "The frontend has not been built yet. Run `npm run build`, then start the server again.",
    });
    return;
  }

  let filePath = resolveStaticPath(urlPath);
  const isAssetRequest = urlPath.startsWith("/assets/") || extname(urlPath) !== "";

  if (!filePath || !existsSync(filePath) || statSync(filePath).isDirectory()) {
    // SPA fallback: unknown, extension-less routes return the app shell.
    if (isAssetRequest) {
      sendJson(response, 404, { error: "Not found." });
      return;
    }
    filePath = resolve(DIST_DIR, "index.html");
    if (!existsSync(filePath)) {
      sendJson(response, 404, { error: "Not found." });
      return;
    }
  }

  const body = readFileSync(filePath);
  response.writeHead(200, {
    "Content-Type": MIME[extname(filePath).toLowerCase()] || "application/octet-stream",
    "Content-Length": body.length,
    "Cache-Control": extname(filePath) === ".html" ? "no-cache" : "public, max-age=31536000, immutable",
  });
  response.end(request.method === "HEAD" ? undefined : body);
}

const server = createServer((request, response) => {
  const url = new URL(request.url || "/", `http://${request.headers.host || "localhost"}`);

  if (url.pathname.startsWith("/api/")) {
    void (async () => {
      try {
        const handled = await handleApi(request, response, url);
        if (!handled) sendJson(response, 404, { error: "Unknown API route." });
      } catch (error) {
        sendError(response, error);
      }
    })();
    return;
  }

  if (request.method === "GET" || request.method === "HEAD") {
    serveStatic(request, response, url.pathname);
    return;
  }

  sendJson(response, 405, { error: "Method not allowed." });
});

server.listen(config.port, () => {
  const status = (flag) => (flag ? "live" : "not_configured");
  // Log only integration *status*, never any credential value.
  console.log(
    `MEDIPAL server listening on http://localhost:${config.port}  ·  ` +
      `ai=${status(readiness.ai)} payments=${status(readiness.payments)} maps=${status(readiness.maps)}`,
  );
  // Starts the recurring Bihar availability sync. It is a no-op read until an
  // authorised provider is configured, so it never invents stock (§2, §21).
  startScheduler();
});
