/**
 * MEDIPAL · §3 Smart Hospital & Bed Finder.
 *
 * The honest core of this module is that MEDIPAL has no live ICU feed. Beds are
 * published only when a *named* party reports them — a verified provider through
 * its dashboard, or the platform admin console — and every count carries the
 * moment it was given. A hospital with nothing reported therefore appears with
 * `availability: null` and `confirmByPhone: true`, which is exactly what the
 * specification asks the app to show rather than a fabricated number.
 *
 * Facilities themselves come from OpenStreetMap (the same keyless directory the
 * hospital search already uses), so this works with no credential at all; the
 * database only ever *adds* reported availability to a real facility.
 */

import { randomBytes } from "node:crypto";
import { dbConfigured, query } from "./db.mjs";
import { config } from "./env.mjs";
import { HttpError } from "./http.mjs";
import { enforceRateLimit } from "./rate-limit.mjs";
import { clientIp, readJsonBody, sendJson } from "./http.mjs";
import { FACILITY_KINDS, OSM_ATTRIBUTION, OSM_SOURCES, geocodePlace, reverseGeocodePoint, searchFacilities } from "./overpass.mjs";
import { safeEqual, sha256, text } from "./validate.mjs";

/** The bed categories the provider dashboard reports on. Mirrors migration 010. */
export const BED_CATEGORIES = Object.freeze([
  "icu",
  "general",
  "oxygen",
  "emergency",
  "pediatric",
  "maternity",
  "isolation",
  "nicu",
]);

export const bedFinderConfigured = Boolean(config.database.url);

const FRESHNESS_LADDER = [
  { label: "live", maxMinutes: 30 },
  { label: "recent", maxMinutes: 180 },
  { label: "stale", maxMinutes: 720 },
];

/** `reported_at` → an honest freshness label. Age is never rounded down to "live". */
function freshnessOf(reportedAt) {
  if (!reportedAt) return { label: "unknown", ageMinutes: null };
  const ageMinutes = Math.max(0, Math.round((Date.now() - new Date(reportedAt).getTime()) / 60_000));
  for (const step of FRESHNESS_LADDER) {
    if (ageMinutes <= step.maxMinutes) return { label: step.label, ageMinutes };
  }
  return { label: "outdated", ageMinutes };
}

function requireDatabase() {
  if (!dbConfigured) {
    throw new HttpError(
      503,
      "The bed-availability database is not configured on this server. Set DATABASE_URL in " +
        "`.env.server` and run `npm run db:setup`.",
      "DB_NOT_CONFIGURED",
    );
  }
}

/** The platform-admin key is shared with every other console — one credential. */
function requireAdmin(request) {
  if (!config.blood.adminKey) {
    throw new HttpError(
      503,
      "The platform-admin console is not configured on this server. Set BLOOD_ADMIN_KEY in `.env.server`.",
      "ADMIN_NOT_CONFIGURED",
    );
  }
  const supplied = request.headers["x-medipal-admin-key"];
  if (!safeEqual(supplied, config.blood.adminKey)) {
    throw new HttpError(401, "The platform-admin key is missing or incorrect.", "UNAUTHENTICATED");
  }
  return { role: "admin" };
}

/**
 * A verified provider may report without the platform key by presenting the
 * token it was issued. Only the hash is stored, so the comparison is on the
 * digest and the plaintext never leaves the client that created it.
 */
async function requireReporter(request, providerRef) {
  const adminKey = request.headers["x-medipal-admin-key"];
  if (config.blood.adminKey && safeEqual(adminKey, config.blood.adminKey)) {
    return { role: "admin" };
  }
  const token = request.headers["x-medipal-provider-token"];
  if (typeof token !== "string" || !token.trim()) {
    throw new HttpError(401, "Provide the platform-admin key or this facility's provider token.", "UNAUTHENTICATED");
  }
  if (!providerRef) {
    throw new HttpError(400, "providerRef is required when reporting with a provider token.", "VALIDATION");
  }
  const result = await query(
    "select provider_token_hash, verification_status from hospital_bed_providers where public_ref = $1",
    [providerRef],
  );
  const row = result.rows[0];
  if (!row) throw new HttpError(404, "No facility is registered with that reference.", "NOT_FOUND");
  if (!row.provider_token_hash || !safeEqual(sha256(token), row.provider_token_hash)) {
    throw new HttpError(401, "The provider token is missing or incorrect.", "UNAUTHENTICATED");
  }
  if (row.verification_status !== "verified") {
    throw new HttpError(403, "This facility is not verified yet, so it cannot report bed availability.", "NOT_VERIFIED");
  }
  return { role: "provider" };
}

function serialiseProvider(row) {
  return {
    reference: row.public_ref,
    facilityName: row.facility_name,
    facilityType: row.facility_type,
    registrationNumber: row.registration_number,
    address: row.address,
    city: row.city,
    district: row.district,
    state: row.state,
    postalCode: row.postal_code,
    latitude: row.latitude,
    longitude: row.longitude,
    contactPhone: row.contact_phone,
    emergencyPhone: row.emergency_phone,
    website: row.website,
    verificationStatus: row.verification_status,
    verifiedAt: row.verified_at,
    verifiedBy: row.verified_by,
    hasProviderToken: Boolean(row.provider_token_hash),
    notes: row.notes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function serialiseAvailability(row) {
  const { label, ageMinutes } = freshnessOf(row.reported_at);
  return {
    category: row.category,
    bedsTotal: row.beds_total,
    bedsAvailable: row.beds_available,
    oxygenSupported: row.oxygen_supported,
    ventilatorSupported: row.ventilator_supported,
    note: row.note,
    source: row.source,
    reportedBy: row.reported_by,
    reportedAt: row.reported_at,
    freshness: label,
    ageMinutes,
  };
}

/** Loose name key so "AIIMS Patna" and "AIIMS, Patna" match the same facility. */
function nameKey(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .slice(0, 60);
}

async function fetchVerifiedProviders() {
  if (!dbConfigured) return [];
  const result = await query(
    `select p.*,
            (select count(*)::int from hospital_bed_availability a where a.provider_id = p.id) as reported_categories
       from hospital_bed_providers p
      where p.verification_status = 'verified'
      order by p.facility_name
      limit 500`,
  );
  return result.rows;
}

async function fetchAvailabilityFor(providerIds) {
  if (!dbConfigured || providerIds.length === 0) return new Map();
  const result = await query(
    `select * from hospital_bed_availability
      where provider_id = any($1::uuid[])
      order by category`,
    [providerIds],
  );
  const map = new Map();
  for (const row of result.rows) {
    const list = map.get(row.provider_id) || [];
    list.push(serialiseAvailability(row));
    map.set(row.provider_id, list);
  }
  return map;
}

/**
 * Attaches reported availability to a real OpenStreetMap facility. Matching is
 * by normalised name and, when coordinates exist on both sides, by proximity —
 * a name match hundreds of kilometres away is not the same hospital.
 */
function attachAvailability(facility, providers, availabilityByProviderId) {
  const target = nameKey(facility.name);
  if (!target) return null;
  let best = null;
  for (const provider of providers) {
    if (nameKey(provider.facility_name) !== target) continue;
    const distance = coordinateGap(facility, provider);
    if (distance !== null && distance > 1_500) continue;
    const rows = availabilityByProviderId.get(provider.id) || [];
    if (!best || rows.length > (best.rows?.length ?? 0)) best = { provider, rows };
  }
  if (!best || best.rows.length === 0) return null;
  return { provider: serialiseProvider(best.provider), beds: best.rows };
}

function coordinateGap(facility, provider) {
  if (
    typeof facility.latitude !== "number" || typeof facility.longitude !== "number" ||
    typeof provider.latitude !== "number" || typeof provider.longitude !== "number"
  ) return null;
  return Math.hypot(
    (facility.latitude - provider.latitude) * 111_320,
    (facility.longitude - provider.longitude) * 111_320 * Math.cos((facility.latitude * Math.PI) / 180),
  );
}

/** Builds the public availability payload for one provider reference. */
async function availabilityForReference(reference) {
  const [providerResult, availabilityResult] = await Promise.all([
    query("select * from hospital_bed_providers where public_ref = $1", [reference]),
    query(
      `select a.* from hospital_bed_availability a
         join hospital_bed_providers p on p.id = a.provider_id
        where p.public_ref = $1
        order by a.category`,
      [reference],
    ),
  ]);
  const provider = providerResult.rows[0];
  if (!provider) throw new HttpError(404, "No facility is registered with that reference.", "NOT_FOUND");
  const beds = availabilityResult.rows.map(serialiseAvailability);
  return {
    provider: serialiseProvider(provider),
    beds,
    reportedCategories: beds.length,
    confirmByPhone: provider.verification_status !== "verified" || beds.length === 0,
    guidance:
      beds.length > 0
        ? "These counts were reported by the facility. Confirm by telephone before travelling — bed counts change by the hour."
        : "This facility has not reported bed availability to MEDIPAL. Call it directly to confirm, because MEDIPAL will not guess a number it does not have.",
  };
}

function providerBody(body, { partial = false } = {}) {
  const entry = {};
  if (!partial || body.facilityName !== undefined) entry.facility_name = text(body.facilityName, "facilityName", { min: 2, max: 200 });
  if (body.facilityType !== undefined) {
    const allowed = ["hospital", "nursing_home", "clinic", "other"];
    if (!allowed.includes(body.facilityType)) throw new HttpError(400, "facilityType must be one of: " + allowed.join(", "), "VALIDATION");
    entry.facility_type = body.facilityType;
  }
  if (body.registrationNumber !== undefined) entry.registration_number = text(body.registrationNumber, "registrationNumber", { max: 120, required: false });
  if (body.address !== undefined) entry.address = text(body.address, "address", { max: 300, required: false });
  if (body.city !== undefined) entry.city = text(body.city, "city", { max: 120, required: false });
  if (body.district !== undefined) entry.district = text(body.district, "district", { max: 120, required: false });
  if (body.state !== undefined) entry.state = text(body.state, "state", { max: 120, required: false });
  if (body.postalCode !== undefined) {
    const value = text(body.postalCode, "postalCode", { max: 6, required: false });
    if (value && !/^[0-9]{6}$/.test(value)) throw new HttpError(400, "postalCode must be a 6-digit PIN code.", "VALIDATION");
    entry.postal_code = value;
  }
  for (const key of ["latitude", "longitude"]) {
    if (body[key] !== undefined) {
      const value = Number(body[key]);
      const limit = key === "latitude" ? 90 : 180;
      if (!Number.isFinite(value) || Math.abs(value) > limit) throw new HttpError(400, `${key} must be a valid coordinate.`, "VALIDATION");
      entry[key] = value;
    }
  }
  for (const key of ["contactPhone", "emergencyPhone"]) {
    if (body[key] !== undefined) {
      const value = text(body[key], key, { min: 3, max: 20, required: false });
      if (value && !/^[0-9+\-\s()]{3,20}$/.test(value)) throw new HttpError(400, `${key} must be a dialable telephone number.`, "VALIDATION");
      entry[key === "contactPhone" ? "contact_phone" : "emergency_phone"] = value;
    }
  }
  if (body.website !== undefined) entry.website = text(body.website, "website", { max: 200, required: false });
  if (body.notes !== undefined) entry.notes = text(body.notes, "notes", { max: 500, required: false });
  return entry;
}

function newReference() {
  return `HBP-${randomBytes(5).toString("hex").toUpperCase()}`;
}

// -----------------------------------------------------------------------------
// Route dispatch
// -----------------------------------------------------------------------------

export async function handleBedsRoute(request, response, url) {
  const path = url.pathname;
  if (!path.startsWith("/api/beds/")) return false;
  const method = request.method;

  if (path === "/api/beds/status" && method === "GET") {
    sendJson(response, 200, {
      configured: bedFinderConfigured,
      categories: BED_CATEGORIES,
      facilityDirectory: OSM_SOURCES,
      attribution: OSM_ATTRIBUTION,
      policy:
        "Bed counts are published only when a verified facility reports them. A facility with nothing reported is shown as unconfirmed so MEDIPAL never invents availability.",
    });
    return true;
  }

  if (path === "/api/beds/search" && method === "GET") {
    enforceRateLimit(`beds:${clientIp(request)}`, { max: 40 });
    const queryText = (url.searchParams.get("q") || "").trim();
    const latitude = Number(url.searchParams.get("lat"));
    const longitude = Number(url.searchParams.get("lng"));
    const hasCoordinates = Number.isFinite(latitude) && Number.isFinite(longitude);

    if (!hasCoordinates && !queryText) {
      throw new HttpError(400, "Enter a city, area or PIN code — or share your location — so MEDIPAL knows where to look.", "AREA_REQUIRED");
    }

    const origin = hasCoordinates
      ? { latitude, longitude, formatted: queryText || null, source: null }
      : await geocodePlace(queryText);
    if (!origin) {
      throw new HttpError(404, `MEDIPAL could not place “${queryText}” on the map, so no facility search was run.`, "PLACE_NOT_FOUND");
    }

    const radiusKm = Number(url.searchParams.get("radiusKm"));
    const result = await searchFacilities({
      latitude: origin.latitude,
      longitude: origin.longitude,
      radiusMeters: Number.isFinite(radiusKm) && radiusKm > 0 ? radiusKm * 1000 : undefined,
      types: ["hospital", "clinic"],
      limit: Number(url.searchParams.get("limit")) || 30,
      sortBy: "distance",
    });

    const category = (url.searchParams.get("category") || "").trim();
    const providers = await fetchVerifiedProviders();
    const availabilityByProviderId = await fetchAvailabilityFor(providers.map((row) => row.id));

    const facilities = (result.facilities || []).map((facility) => {
      const matched = attachAvailability(facility, providers, availabilityByProviderId);
      const beds = matched
        ? category
          ? matched.beds.filter((entry) => entry.category === category)
          : matched.beds
        : [];
      return {
        ...facility,
        availability: beds.length ? beds : null,
        availabilityProviderRef: matched?.provider.reference ?? null,
        availabilityStatus: !bedFinderConfigured
          ? "not_configured"
          : beds.length
            ? "reported"
            : "not_reported",
        // The specification's explicit requirement: when there is no live data,
        // the app asks the user to call and confirm rather than implying a bed.
        confirmByPhone: !beds.length,
      };
    });

    sendJson(response, 200, {
      ...result,
      origin,
      areaLabel: origin.formatted ?? null,
      facilities,
      category: category || null,
      availabilityConfigured: bedFinderConfigured,
      availabilityPolicy:
        "A facility appears here because it exists on the map. Its bed counts appear only if the facility itself reported them; otherwise call to confirm.",
    });
    return true;
  }

  if (path === "/api/beds/availability" && method === "GET") {
    requireDatabase();
    const reference = (url.searchParams.get("provider") || "").trim();
    if (!reference) throw new HttpError(400, "provider is required.", "VALIDATION");
    sendJson(response, 200, await availabilityForReference(reference));
    return true;
  }

  if (path === "/api/beds/providers" && method === "GET") {
    requireDatabase();
    requireAdmin(request);
    const result = await query(
      `select p.*, (select count(*)::int from hospital_bed_availability a where a.provider_id = p.id) as reported_categories
         from hospital_bed_providers p order by p.created_at desc limit 200`,
    );
    sendJson(response, 200, { providers: result.rows.map(serialiseProvider), categories: BED_CATEGORIES });
    return true;
  }

  if (path === "/api/beds/providers" && method === "POST") {
    requireDatabase();
    requireAdmin(request);
    const body = await readJsonBody(request);
    const entry = providerBody(body);
    const result = await query(
      `insert into hospital_bed_providers
         (public_ref, facility_name, facility_type, registration_number, address, city, district,
          state, postal_code, latitude, longitude, contact_phone, emergency_phone, website, notes, owner_ref)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
       returning *`,
      [
        newReference(), entry.facility_name, entry.facility_type ?? "hospital", entry.registration_number ?? null,
        entry.address ?? null, entry.city ?? null, entry.district ?? null, entry.state ?? null,
        entry.postal_code ?? null, entry.latitude ?? null, entry.longitude ?? null,
        entry.contact_phone ?? null, entry.emergency_phone ?? null, entry.website ?? null, entry.notes ?? null,
        text(body.ownerRef, "ownerRef", { min: 8, max: 80, required: false }),
      ],
    );
    sendJson(response, 201, { provider: serialiseProvider(result.rows[0]) });
    return true;
  }

  const providerMatch = /^\/api\/beds\/providers\/([A-Za-z0-9-]{3,40})$/.exec(path);
  const tokenMatch = /^\/api\/beds\/providers\/([A-Za-z0-9-]{3,40})\/token$/.exec(path);

  if (tokenMatch && method === "POST") {
    requireDatabase();
    requireAdmin(request);
    const reference = tokenMatch[1];
    const existing = await query("select id, verification_status from hospital_bed_providers where public_ref = $1", [reference]);
    if (!existing.rows[0]) throw new HttpError(404, "No facility is registered with that reference.", "NOT_FOUND");
    if (existing.rows[0].verification_status !== "verified") {
      throw new HttpError(409, "Verify the facility before issuing a reporting token.", "NOT_VERIFIED");
    }
    const token = randomBytes(24).toString("base64url");
    await query(
      "update hospital_bed_providers set provider_token_hash = $2, provider_token_issued_at = now() where public_ref = $1",
      [reference, sha256(token)],
    );
    sendJson(response, 201, {
      reference,
      token,
      notice: "This token is shown once. Store it in the facility's own system; MEDIPAL keeps only a hash and cannot read it back.",
    });
    return true;
  }

  if (providerMatch && method === "PUT") {
    requireDatabase();
    requireAdmin(request);
    const reference = providerMatch[1];
    const body = await readJsonBody(request);
    const entry = providerBody(body, { partial: true });
    if (body.verificationStatus !== undefined) {
      const allowed = ["unverified", "pending", "verified", "suspended"];
      if (!allowed.includes(body.verificationStatus)) throw new HttpError(400, "verificationStatus must be one of: " + allowed.join(", "), "VALIDATION");
      entry.verification_status = body.verificationStatus;
      // The database gate requires a timestamp for 'verified', so it is set here
      // and cleared when a facility is moved away from verified.
      entry.verified_at = body.verificationStatus === "verified" ? new Date() : null;
      entry.verified_by = body.verificationStatus === "verified" ? text(body.verifiedBy, "verifiedBy", { max: 120, required: false }) : null;
    }
    const keys = Object.keys(entry);
    if (keys.length === 0) throw new HttpError(400, "Nothing to update.", "VALIDATION");
    const assignments = keys.map((key, index) => `${key} = $${index + 2}`).join(", ");
    const result = await query(
      `update hospital_bed_providers set ${assignments} where public_ref = $1 returning *`,
      [reference, ...keys.map((key) => entry[key])],
    );
    if (!result.rows[0]) throw new HttpError(404, "No facility is registered with that reference.", "NOT_FOUND");
    sendJson(response, 200, { provider: serialiseProvider(result.rows[0]) });
    return true;
  }

  if (providerMatch && method === "DELETE") {
    requireDatabase();
    requireAdmin(request);
    const result = await query("delete from hospital_bed_providers where public_ref = $1 returning public_ref", [providerMatch[1]]);
    if (!result.rows[0]) throw new HttpError(404, "No facility is registered with that reference.", "NOT_FOUND");
    sendJson(response, 200, { deleted: result.rows[0].public_ref });
    return true;
  }

  if (providerMatch && method === "GET") {
    requireDatabase();
    sendJson(response, 200, await availabilityForReference(providerMatch[1]));
    return true;
  }

  if (path === "/api/beds/availability" && method === "PUT") {
    requireDatabase();
    const body = await readJsonBody(request);
    const providerRef = text(body.providerRef, "providerRef", { max: 40, required: false });
    const reporter = await requireReporter(request, providerRef);

    const reportedBy = text(body.reportedBy, "reportedBy", { max: 120, required: false });
    const reports = Array.isArray(body.reports) ? body.reports : [body];
    if (reports.length === 0) throw new HttpError(400, "Provide at least one bed report.", "VALIDATION");
    if (reports.length > BED_CATEGORIES.length) throw new HttpError(400, "Too many bed reports in one request.", "VALIDATION");

    // The provider is named explicitly, never guessed from the token alone, so a
    // report can only ever be filed against the facility it claims to be for.
    if (!providerRef) throw new HttpError(400, "providerRef is required.", "VALIDATION");
    const providerRow = await query("select id from hospital_bed_providers where public_ref = $1", [providerRef]);
    if (!providerRow.rows[0]) throw new HttpError(404, "No facility is registered with that reference.", "NOT_FOUND");
    const providerId = providerRow.rows[0].id;

    const source = reporter.role === "admin" ? "admin_console" : "provider_dashboard";

    const saved = [];
    for (const raw of reports) {
      const category = raw?.category;
      if (!BED_CATEGORIES.includes(category)) {
        throw new HttpError(400, `category must be one of: ${BED_CATEGORIES.join(", ")}.`, "VALIDATION");
      }
      const bedsTotal = raw.bedsTotal === null || raw.bedsTotal === undefined ? null : Number(raw.bedsTotal);
      const bedsAvailable = raw.bedsAvailable === null || raw.bedsAvailable === undefined ? null : Number(raw.bedsAvailable);
      for (const [label, value] of [["bedsTotal", bedsTotal], ["bedsAvailable", bedsAvailable]]) {
        if (value !== null && (!Number.isInteger(value) || value < 0)) {
          throw new HttpError(400, `${label} must be a whole number of beds, or omitted when unknown.`, "VALIDATION");
        }
      }
      const result = await query(
        `insert into hospital_bed_availability
           (provider_id, category, beds_total, beds_available, oxygen_supported, ventilator_supported, note, source, reported_by, reported_at)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9, now())
         on conflict (provider_id, category) do update set
           beds_total = excluded.beds_total,
           beds_available = excluded.beds_available,
           oxygen_supported = excluded.oxygen_supported,
           ventilator_supported = excluded.ventilator_supported,
           note = excluded.note,
           source = excluded.source,
           reported_by = excluded.reported_by,
           reported_at = now()
         returning *`,
        [
          providerId, category, bedsTotal, bedsAvailable,
          Boolean(raw.oxygenSupported), Boolean(raw.ventilatorSupported),
          text(raw.note, "note", { max: 300, required: false }), source, reportedBy,
        ],
      );
      await query(
        `insert into hospital_bed_availability_events
           (provider_id, category, beds_total, beds_available, source, reported_by)
         values ($1,$2,$3,$4,$5,$6)`,
        [providerId, category, bedsTotal, bedsAvailable, source, reportedBy],
      );
      saved.push(serialiseAvailability(result.rows[0]));
    }

    sendJson(response, 200, {
      providerRef,
      beds: saved,
      confirmByPhone: false,
      notice: "Saved. These counts are now shown to the public with the time they were reported.",
    });
    return true;
  }

  if (path === "/api/beds/availability/history" && method === "GET") {
    requireDatabase();
    requireAdmin(request);
    const reference = (url.searchParams.get("provider") || "").trim();
    if (!reference) throw new HttpError(400, "provider is required.", "VALIDATION");
    const result = await query(
      `select e.* from hospital_bed_availability_events e
         join hospital_bed_providers p on p.id = e.provider_id
        where p.public_ref = $1 order by e.reported_at desc limit 100`,
      [reference],
    );
    sendJson(response, 200, {
      events: result.rows.map((row) => ({
        category: row.category,
        bedsTotal: row.beds_total,
        bedsAvailable: row.beds_available,
        source: row.source,
        reportedBy: row.reported_by,
        reportedAt: row.reported_at,
      })),
    });
    return true;
  }

  /** Reverse lookup, so a facility page can name the area it is in. */
  if (path === "/api/beds/reverse" && method === "GET") {
    const place = await reverseGeocodePoint(Number(url.searchParams.get("lat")), Number(url.searchParams.get("lon")));
    sendJson(response, 200, { ...place, attribution: OSM_ATTRIBUTION });
    return true;
  }

  if (path === "/api/beds/kinds" && method === "GET") {
    sendJson(response, 200, { facilityKinds: FACILITY_KINDS, categories: BED_CATEGORIES });
    return true;
  }

  return false;
}
