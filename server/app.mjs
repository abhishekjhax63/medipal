/**
 * MEDIPAL API router.
 *
 * `handleApi` is the whole `/api/*` surface as one pure function of
 * (request, response, url). It is deliberately separated from `index.mjs` so
 * that two very different hosts can share it without reimplementing a route:
 *
 *  - `index.mjs` — the local/self-hosted Node server, which also serves `dist/`.
 *  - `api/[...path].mjs` — the Vercel serverless function, which has no listener
 *    of its own and must not be started twice inside one invocation.
 *
 * Keeping the router here is what makes the deployment honest: a hosted
 * environment reports the same integration statuses, the same
 * `not_configured` values and the same errors as a local one, because it is
 * literally the same code.
 */

import { readiness } from "./env.mjs";
import { clientIp, readJsonBody, sendJson } from "./http.mjs";
import { aiCapabilities, aiConfigured, requestChat } from "./ai.mjs";
import { paymentsConfigured } from "./payments.mjs";
import { geoConfigured, geocode, reverseGeocode, staticMap, nearbyPlaces } from "./geo.mjs";
import {
  FACILITY_KINDS,
  OSM_ATTRIBUTION,
  OSM_SOURCES,
  facilityDirectoryReady,
  geocodePlace,
  reverseGeocodePoint,
  searchFacilities,
} from "./overpass.mjs";
import { handleBloodRoute } from "./blood.mjs";
import { handleLiveBloodRoute } from "./blood/live-routes.mjs";
import { handleAmbulanceRoute } from "./ambulance.mjs";
import { handleEupcharRoute } from "./eupchar.mjs";
import { handleEmergencyRoute } from "./emergency.mjs";
import { handleFamilyRoute } from "./family.mjs";
import { handleLockerRoute } from "./locker.mjs";
import { handleVoiceRoute, voiceConfigured } from "./voice.mjs";
import { handleScanRoute, scanConfigured } from "./scan.mjs";
import { bedFinderConfigured, handleBedsRoute } from "./beds.mjs";
import { handleHealthIdRoute } from "./health-id.mjs";
import { databaseHealth } from "./db.mjs";
import { enforceRateLimit } from "./rate-limit.mjs";

/**
 * Parses a numeric query parameter. Absent or blank values become `NaN`, so a
 * missing `lat`/`lng` is never silently read as the real coordinate (0, 0).
 */
function numberParam(value) {
  if (typeof value !== "string" || value.trim() === "") return Number.NaN;
  return Number(value);
}

/** Returns `true` when the request was handled here, `false` to fall through. */
export async function handleApi(request, response, url) {
  const path = url.pathname;

  if (request.method === "GET" && path === "/api/health") {
    const database = await databaseHealth();
    sendJson(response, 200, {
      ok: true,
      integrations: {
        ai: aiConfigured ? "live" : "not_configured",
        payments: paymentsConfigured ? "live" : "not_configured",
        maps: geoConfigured ? "live" : "not_configured",
        facilityDirectory: facilityDirectoryReady ? "live" : "not_configured",
        bloodDatabase: database.status,
        bloodAdminConsole: readiness.bloodAdmin ? "live" : "not_configured",
        ambulanceDatabase: database.status,
        ambulanceConsole: readiness.ambulanceAdmin ? "live" : "not_configured",
        eupcharDatabase: database.status,
        eupcharAuthGateway: readiness.eupcharAuth ? "configured" : "not_configured",
        emergencyDatabase: database.status,
        emergencyMessaging: readiness.emergencyMessaging ? "configured" : "not_configured",
        voiceAssistant: voiceConfigured ? "live" : "not_configured",
        aiScanners: scanConfigured ? "live" : "not_configured",
        bedFinder: bedFinderConfigured ? "live" : "not_configured",
        emergencyHealthId: database.status,
      },
      database,
      bloodDataSources:
        "e-RaktKosh exposes no authorized public API; MEDIPAL does not circumvent its access control. " +
        "See GET /api/blood/sources for the full provenance register.",
      facilityDataSources:
        "Real hospitals, clinics and blood services come from OpenStreetMap " +
        "(Nominatim geocoding + Overpass directory). A mapped facility is not " +
        "evidence of blood stock, a service menu or a doctor.",
    });
    return true;
  }

  /* ---------------------------------------------------------------- */
  /* Real hospital & healthcare facility search (OpenStreetMap)        */
  /* ---------------------------------------------------------------- */
  /* OpenStreetMap is public and keyless, so this works without any    */
  /* credential. Nothing here is cached in the browser or invented:    */
  /* a tag the source does not carry is returned as null.              */

  if (path === "/api/facilities/health" && request.method === "GET") {
    sendJson(response, 200, {
      status: facilityDirectoryReady ? "live" : "not_configured",
      provider: "OpenStreetMap",
      geocoder: OSM_SOURCES.geocoder,
      directory: OSM_SOURCES.directory,
      attribution: OSM_ATTRIBUTION,
      facilityKinds: FACILITY_KINDS,
      policy:
        "Public services only. Responses are cached, Nominatim calls are serialised to one request per second, and no restricted site is scraped.",
    });
    return true;
  }

  if (path === "/api/facilities/geocode" && request.method === "GET") {
    const place = await geocodePlace(url.searchParams.get("q") || "");
    if (!place) {
      sendJson(response, 404, {
        error: "No place matched that name. Try a city, area or 6-digit PIN code.",
        code: "PLACE_NOT_FOUND",
      });
      return true;
    }
    sendJson(response, 200, { ...place, attribution: OSM_ATTRIBUTION });
    return true;
  }

  if (path === "/api/facilities/reverse" && request.method === "GET") {
    const place = await reverseGeocodePoint(
      numberParam(url.searchParams.get("lat")),
      numberParam(url.searchParams.get("lon")),
    );
    sendJson(response, 200, { ...place, attribution: OSM_ATTRIBUTION });
    return true;
  }

  if (path === "/api/facilities/search" && request.method === "GET") {
    // Protects the public OpenStreetMap services from a runaway client, and
    // keeps MEDIPAL inside their usage policy.
    enforceRateLimit(`facilities:${clientIp(request)}`, { max: 40 });
    const query = (url.searchParams.get("q") || "").trim();
    // Read the parameters as strings first: `Number(null)` is `0`, so a missing
    // `lat`/`lng` would otherwise be treated as a real (0, 0) coordinate.
    const latitude = numberParam(url.searchParams.get("lat"));
    const longitude = numberParam(url.searchParams.get("lng"));
    const hasCoordinates = Number.isFinite(latitude) && Number.isFinite(longitude);

    if (!hasCoordinates && !query) {
      sendJson(response, 400, {
        error: "Enter a city, area or PIN code — or share your location — so MEDIPAL knows where to look.",
        code: "AREA_REQUIRED",
      });
      return true;
    }

    // The place lookup happens first so its coordinates drive the directory
    // query. A failed lookup is reported as such; results are never invented.
    const origin = hasCoordinates
      ? { latitude, longitude, formatted: query || null, source: null }
      : await geocodePlace(query);

    if (!origin) {
      sendJson(response, 404, {
        error: `MEDIPAL could not place “${query}” on the map, so no facility search was run.`,
        code: "PLACE_NOT_FOUND",
      });
      return true;
    }

    const radiusKm = Number(url.searchParams.get("radiusKm"));
    const result = await searchFacilities({
      latitude: origin.latitude,
      longitude: origin.longitude,
      radiusMeters: Number.isFinite(radiusKm) && radiusKm > 0 ? radiusKm * 1000 : undefined,
      types: (url.searchParams.get("types") || "").split(",").filter(Boolean),
      limit: Number(url.searchParams.get("limit")),
      sortBy: url.searchParams.get("sort") === "name" ? "name" : "distance",
    });

    sendJson(response, 200, { ...result, origin, areaLabel: origin.formatted ?? null });
    return true;
  }

  if (path === "/api/ai/chat" && request.method === "POST") {
    enforceRateLimit(`ai:${clientIp(request)}`);
    const body = await readJsonBody(request, 30 * 1024 * 1024);

    // Set headers for Server-Sent Events (SSE)
    response.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      "Connection": "keep-alive",
      // A reverse proxy in front of MEDIPAL must not buffer the stream, or the
      // reply would only appear once the provider had finished writing it.
      "X-Accel-Buffering": "no",
    });
    response.flushHeaders?.();
    // Opening comment frame: confirms the connection immediately, so a slow
    // provider cannot be mistaken for an unresponsive app.
    response.write(": open\n\n");

    // Comment frames are valid SSE events every browser ignores, so they keep
    // the connection alive while the provider is still generating the answer.
    const heartbeat = setInterval(() => {
      response.write(": ping\n\n");
    }, 15_000);

    try {
      await requestChat(body.messages, (chunk) => {
        response.write(`data: ${JSON.stringify(chunk)}\n\n`);
      });
      response.end();
    } catch (error) {
      console.error("[medipal] AI streaming error:", error);
      response.write(`data: ${JSON.stringify({ error: error.message || "AI analysis failed.", code: error.code })}\n\n`);
      response.end();
    } finally {
      clearInterval(heartbeat);
    }
    return true;
  }

  // This feature manifest contains no provider/model identifier or secret. It
  // lets the browser avoid accepting media that this deployment cannot analyse.
  if (path === "/api/ai/capabilities" && request.method === "GET") {
    sendJson(response, 200, aiCapabilities);
    return true;
  }

  if (path === "/api/geoapify/geocode" && request.method === "GET") {
    const result = await geocode(url.searchParams.get("text") || "");
    if (!result) {
      sendJson(response, 404, { error: "No matching place was found." });
      return true;
    }
    sendJson(response, 200, result);
    return true;
  }

  if (path === "/api/geoapify/reverse" && request.method === "GET") {
    const result = await reverseGeocode(
      Number(url.searchParams.get("lat")),
      Number(url.searchParams.get("lon")),
    );
    if (!result) {
      sendJson(response, 404, { error: "No address was found for that location." });
      return true;
    }
    sendJson(response, 200, result);
    return true;
  }

  if (path === "/api/geoapify/staticmap" && request.method === "GET") {
    const image = await staticMap({
      latitude: Number(url.searchParams.get("lat")),
      longitude: Number(url.searchParams.get("lon")),
      width: Number(url.searchParams.get("w")),
      height: Number(url.searchParams.get("h")),
      zoom: Number(url.searchParams.get("zoom")),
    });
    response.writeHead(200, {
      "Content-Type": image.contentType,
      "Content-Length": image.buffer.length,
      "Cache-Control": "public, max-age=3600",
    });
    response.end(image.buffer);
    return true;
  }

  // Bihar live-availability endpoints (§11-§13, §17, §25). Checked BEFORE the
  // Geoapify directory branch below because both answer `/api/blood/nearby`:
  // this router answers only when a coordinate is supplied and otherwise
  // declines, letting a place-name search keep its directory listing.
  if (url.pathname.startsWith("/api/blood/")) {
    const handledLive = await handleLiveBloodRoute(request, response, url);
    if (handledLive) return true;
  }

  if (path === "/api/blood/nearby" && request.method === "GET") {
    const city = (url.searchParams.get("city") || "").trim();
    const state = (url.searchParams.get("state") || "").trim();
    const facility = (url.searchParams.get("facility") || "").trim();
    const centreQuery =
      (city && `${city}, ${state ? `${state}, ` : ""}India`) ||
      (state && `${state}, India`) ||
      (facility && `${facility}, India`) ||
      "";
    if (!centreQuery) {
      sendJson(response, 400, { error: "Enter a city or state to search nearby." });
      return true;
    }
    const area = await geocode(centreQuery);
    if (!area) {
      sendJson(response, 404, { error: "That place could not be located." });
      return true;
    }
    let facilities = await nearbyPlaces({
      latitude: area.latitude,
      longitude: area.longitude,
      radiusMeters: 25_000,
      limit: 20,
    });
    if (facility) {
      const needle = facility.toLowerCase();
      const filtered = facilities.filter((place) =>
        `${place.name ?? ""} ${place.address ?? ""}`.toLowerCase().includes(needle),
      );
      if (filtered.length > 0) facilities = filtered;
    }
    sendJson(response, 200, { area, facilities });
    return true;
  }

  // Medi Voice — the global voice assistant and its Voice Action Registry.
  // Dispatched early because `/api/voice/*` is a top-level namespace owned by
  // this module alone.
  if (path.startsWith("/api/voice/")) {
    const handled = await handleVoiceRoute(request, response, url);
    if (handled) return true;
  }

  // §5–§8 AI scanning tools (Medicine, Prescription, Medical Report, Skin).
  // Every one reuses the single AI service in `server/ai.mjs`.
  if (path.startsWith("/api/scan/")) {
    const handled = await handleScanRoute(request, response, url);
    if (handled) return true;
  }

  // §3 Smart Hospital & Bed Finder (OpenStreetMap directory + provider-reported
  // availability). Its own top-level namespace so it can never shadow `/api/blood/`.
  if (path.startsWith("/api/beds/")) {
    const handled = await handleBedsRoute(request, response, url);
    if (handled) return true;
  }

  // §11 Emergency Health ID (scoped, expiring, revocable share links).
  if (path.startsWith("/api/health-id/")) {
    const handled = await handleHealthIdRoute(request, response, url);
    if (handled) return true;
  }

  // Blood Bank module (donor registry, availability, requests, facility console).
  // Delegated so this file keeps owning only the shared integrations.
  if (path.startsWith("/api/blood/")) {
    const handled = await handleBloodRoute(request, response, url);
    if (handled) return true;
  }

  // Ambulance module (provider network, booking requests, operator console).
  // Shares the platform-admin key with the Blood Bank console so the platform
  // team manages one credential, not several.
  if (path.startsWith("/api/ambulance/")) {
    const handled = await handleAmbulanceRoute(request, response, url);
    if (handled) return true;
  }

  // E-UPCHAR module (hospital discovery, diagnostics booking and patient management).
  if (path.startsWith("/api/e-upchar/")) {
    const handled = await handleEupcharRoute(request, response, url);
    if (handled) return true;
  }

  // Family Safety links (§12) and the Digital Health Locker (§11) are more
  // specific `/api/emergency/...` prefixes, so they are dispatched BEFORE the
  // emergency module. The emergency router is deliberately last so its public
  // tracking links never shadow another module's routes.
  if (path.startsWith("/api/emergency/family/")) {
    const handled = await handleFamilyRoute(request, response, url);
    if (handled) return true;
  }

  if (path.startsWith("/api/emergency/locker/")) {
    const handled = await handleLockerRoute(request, response, url);
    if (handled) return true;
  }

  // Smart Emergency SOS module (incidents, contacts, medical profile, tracking).
  // Handled last so its public tracking links never shadow another module's routes.
  if (path.startsWith("/api/emergency/")) {
    const handled = await handleEmergencyRoute(request, response, url);
    if (handled) return true;
  }

  return false;
}
