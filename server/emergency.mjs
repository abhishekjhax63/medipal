/**
 * MEDIPAL · Smart Emergency SOS route module.
 *
 * What this module refuses to do, on purpose:
 *
 *  - It never claims help was dispatched. There is no dispatch state and no
 *    dispatch column anywhere in this module — an incident records only that a
 *    person was *notified*, and by which provider if any.
 *  - It never reports a queued alert as delivered. A notification row starts at
 *    `queued`; it becomes `sent` only when a configured provider accepted it,
 *    and `not_configured` when no provider exists at all.
 *  - It never stores a sensor reading as a confirmed accident. A shake or impact
 *    trigger is always persisted with `trigger_confidence = 'suspected'`.
 *  - It never invents a location. When the device cannot obtain a fix, the
 *    incident simply carries no coordinates.
 *  - It never creates an open-ended tracking link. Every token expires, and any
 *    token can be revoked by its owner.
 *
 * Personal data (contacts, medical profile, incident locations) is scoped by an
 * `owner_ref` — a client-generated key today so the module works without a
 * login (spec §3A), an authenticated user id once auth is wired.
 */

import { config, readiness } from "./env.mjs";
import { query, withTransaction, dbConfigured } from "./db.mjs";
import { sendJson, readJsonBody, HttpError } from "./http.mjs";
import {
  text,
  oneOf,
  dialablePhone,
  optionalInteger,
  optionalCoordinate,
  limitFrom,
} from "./validate.mjs";
import { enforceRateLimit } from "./rate-limit.mjs";
import {
  sendAlert,
  messagingConfigured,
  messagingProviderLabel,
  maskDestination,
  trackingLink,
  alertMessage,
} from "./notify.mjs";

// -----------------------------------------------------------------------------
// Controlled vocabularies (mirrors db/migrations/008_emergency.sql)
// -----------------------------------------------------------------------------

export const EMERGENCY_TRIGGERS = [
  "manual_button",
  "shake_suspected",
  "accident_suspected",
  "demo",
];

const TRIGGER_CONFIDENCE = ["confirmed", "suspected", "simulated"];
export const EMERGENCY_PLATFORMS = ["web", "android", "demo"];
const LOCATION_SOURCES = ["browser_geolocation", "device_gps", "last_known", "manual"];
const RESOLUTION_STATUSES = ["resolved", "cancelled", "false_alarm"];

export const BLOOD_GROUPS = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-", "unknown"];

/**
 * Official emergency numbers, duplicated here so calling always works even when
 * the database is unreachable. These are the same rows the Ambulance migration
 * seeds; MEDIPAL places no call and dispatches nothing.
 */
export const FALLBACK_EMERGENCY_NUMBERS = [
  { id: "india_erss", label: "National emergency number", number: "112", scope: "All of India", url: "https://112.gov.in/", notes: "India's single emergency response number. Connect to police, fire or ambulance." },
  { id: "national_ambulance_108", label: "Emergency ambulance (108)", number: "108", scope: "Emergency ambulance, in participating states", url: "https://nhm.gov.in/", notes: "National Health Mission emergency ambulance. Availability varies by state." },
  { id: "patient_transport_102", label: "Patient transport ambulance (102)", number: "102", scope: "Non-emergency patient transport", url: "https://nhm.gov.in/", notes: "Mainly for pregnant women, mothers and infants." },
  { id: "health_helpline_104", label: "Health information helpline (104)", number: "104", scope: "Health advice and information", url: null, notes: "Information line only. It is NOT an emergency number." },
];

export const EMERGENCY_DISCLAIMER =
  "MEDIPAL records an emergency and notifies the people you have chosen. It is not an " +
  "emergency dispatch service and cannot summon police, an ambulance or a hospital. For " +
  "a life-threatening emergency, telephone 112 (or 108 for an ambulance) directly.";

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

function requireDatabase() {
  if (!dbConfigured) {
    const error = new Error(
      "The emergency database is not configured on this server. " +
        "Set DATABASE_URL in `.env.server` and run `npm run db:setup`.",
    );
    error.statusCode = 503;
    error.code = "DB_NOT_CONFIGURED";
    throw error;
  }
}

/** Validates the client-generated owner reference that scopes personal rows. */
function ownerRefFrom(value) {
  return text(value, "ownerRef", { min: 8, max: 80 });
}

/** A sensor trigger can never be `confirmed`; a manual press always is. */
function confidenceFor(trigger, requested) {
  if (trigger === "manual_button") return "confirmed";
  if (trigger === "demo") {
    return requested === "suspected" ? "suspected" : "simulated";
  }
  // shake_suspected / accident_suspected
  return "suspected";
}

function parseLocation(value) {
  if (!value || typeof value !== "object") return null;
  const latitude = optionalCoordinate(value.latitude, "latitude", 90);
  const longitude = optionalCoordinate(value.longitude, "longitude", 180);
  if (latitude === null && longitude === null) return null;
  if (latitude === null || longitude === null) {
    throw new HttpError(400, "A location needs both a latitude and a longitude.", "VALIDATION");
  }
  return {
    latitude,
    longitude,
    accuracy: optionalInteger(value.accuracyMeters, "accuracyMeters", { min: 0, max: 100000 }),
    source: oneOf(value.source, "location source", LOCATION_SOURCES, { required: false }) || "browser_geolocation",
    label: text(value.label, "location label", { required: false, max: 240 }),
  };
}

function optionalRisk(value) {
  if (value === undefined || value === null || value === "") return null;
  const n = typeof value === "string" ? Number.parseFloat(value) : value;
  if (!Number.isFinite(n) || n < 0 || n > 1) {
    throw new HttpError(400, "riskScore must be a number between 0 and 1.", "VALIDATION");
  }
  return Math.round(n * 1000) / 1000;
}

function toArray(value, field, max = 50) {
  if (value === undefined || value === null || value === "") return [];
  if (!Array.isArray(value)) throw new HttpError(400, `${field} must be a list.`, "VALIDATION");
  return value
    .map((entry) => String(entry).trim())
    .filter(Boolean)
    .slice(0, max)
    .map((entry) => entry.slice(0, 240));
}

/** Builds the medical snapshot, honouring the owner's per-field share switches. */
function sharedSnapshot(profile) {
  if (!profile) return null;
  const out = {};
  if (profile.share_full_name && profile.full_name) out.fullName = profile.full_name;
  if (profile.share_blood_group && profile.blood_group) out.bloodGroup = profile.blood_group;
  if (profile.share_allergies && profile.allergies?.length) out.allergies = profile.allergies;
  if (profile.share_conditions && profile.conditions?.length) out.conditions = profile.conditions;
  if (profile.share_medications && profile.medications?.length) out.medications = profile.medications;
  if (profile.share_notes && profile.notes) out.notes = profile.notes;
  return Object.keys(out).length > 0 ? out : null;
}

async function recordAudit(run, { actor, action, entity, entityId = null, detail = null }) {
  try {
    await run(
      `insert into emergency_audit_logs (actor, action, entity, entity_id, detail)
       values ($1, $2, $3, $4, $5)`,
      [actor, action, entity, entityId, detail],
    );
  } catch (error) {
    console.error(`[medipal] emergency audit write failed (${action}/${entity}): ${error.message}`);
  }
}

// -----------------------------------------------------------------------------
// Contacts
// -----------------------------------------------------------------------------

async function listContacts(ownerRef) {
  const result = await query(
    `select id, full_name, phone, relation, priority, notify_by_sms, is_active, created_at, updated_at
       from emergency_contacts
      where owner_ref = $1 and is_active
      order by priority asc, created_at asc`,
    [ownerRef],
  );
  return result.rows.map((row) => ({
    id: row.id,
    fullName: row.full_name,
    phone: row.phone,
    relation: row.relation,
    priority: row.priority,
    notifyBySms: row.notify_by_sms,
    createdAt: row.created_at,
  }));
}

async function upsertContact(body) {
  const ownerRef = ownerRefFrom(body.ownerRef);
  const id = text(body.id, "id", { required: false, max: 60 });
  const fullName = text(body.fullName, "Contact name", { min: 1, max: 120 });
  const phone = dialablePhone(body.phone, "Contact number");
  const relation = text(body.relation, "relation", { required: false, max: 60 });
  const priority = optionalInteger(body.priority, "priority", { min: 0, max: 999 }) ?? 100;
  const notifyBySms = body.notifyBySms !== false;

  if (id) {
    const existing = await query(
      `select id from emergency_contacts where id = $1 and owner_ref = $2`,
      [id, ownerRef],
    );
    if (existing.rowCount === 0) {
      throw new HttpError(404, "That emergency contact is not on this account.", "NOT_FOUND");
    }
    const updated = await query(
      `update emergency_contacts
          set full_name = $1, phone = $2, relation = $3, priority = $4, notify_by_sms = $5
        where id = $6 and owner_ref = $7
        returning id, full_name, phone, relation, priority, notify_by_sms, created_at`,
      [fullName, phone, relation, priority, notifyBySms, id, ownerRef],
    );
    const row = updated.rows[0];
    return {
      id: row.id, fullName: row.full_name, phone: row.phone, relation: row.relation,
      priority: row.priority, notifyBySms: row.notify_by_sms, createdAt: row.created_at,
    };
  }

  const inserted = await query(
    `insert into emergency_contacts (owner_ref, full_name, phone, relation, priority, notify_by_sms)
     values ($1, $2, $3, $4, $5, $6)
     returning id, full_name, phone, relation, priority, notify_by_sms, created_at`,
    [ownerRef, fullName, phone, relation, priority, notifyBySms],
  );
  const row = inserted.rows[0];
  return {
    id: row.id, fullName: row.full_name, phone: row.phone, relation: row.relation,
    priority: row.priority, notifyBySms: row.notify_by_sms, createdAt: row.created_at,
  };
}

async function deleteContact(id, ownerRef) {
  const result = await query(
    `delete from emergency_contacts where id = $1 and owner_ref = $2 returning id`,
    [id, ownerRef],
  );
  if (result.rowCount === 0) {
    throw new HttpError(404, "That emergency contact is not on this account.", "NOT_FOUND");
  }
  return { id, deleted: true };
}

// -----------------------------------------------------------------------------
// Medical profile
// -----------------------------------------------------------------------------

function mapProfile(row) {
  if (!row) return null;
  return {
    fullName: row.full_name,
    bloodGroup: row.blood_group,
    allergies: row.allergies,
    conditions: row.conditions,
    medications: row.medications,
    notes: row.notes,
    shareFullName: row.share_full_name,
    shareBloodGroup: row.share_blood_group,
    shareAllergies: row.share_allergies,
    shareConditions: row.share_conditions,
    shareMedications: row.share_medications,
    shareNotes: row.share_notes,
    updatedAt: row.updated_at,
  };
}

async function getProfileRow(ownerRef) {
  const result = await query(`select * from emergency_medical_profiles where owner_ref = $1`, [ownerRef]);
  return result.rows[0] || null;
}

async function getProfile(ownerRef) {
  return mapProfile(await getProfileRow(ownerRef));
}

async function upsertProfile(body) {
  const ownerRef = ownerRefFrom(body.ownerRef);
  const fullName = text(body.fullName, "Full name", { required: false, max: 120 });
  const bloodGroup = oneOf(body.bloodGroup, "blood group", BLOOD_GROUPS, { required: false });
  const allergies = toArray(body.allergies, "allergies");
  const conditions = toArray(body.conditions, "conditions");
  const medications = toArray(body.medications, "medications");
  const notes = text(body.notes, "notes", { required: false, max: 1000 });

  const result = await query(
    `insert into emergency_medical_profiles
       (owner_ref, full_name, blood_group, allergies, conditions, medications, notes,
        share_full_name, share_blood_group, share_allergies, share_conditions, share_medications, share_notes)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
     on conflict (owner_ref) do update set
        full_name = excluded.full_name,
        blood_group = excluded.blood_group,
        allergies = excluded.allergies,
        conditions = excluded.conditions,
        medications = excluded.medications,
        notes = excluded.notes,
        share_full_name = excluded.share_full_name,
        share_blood_group = excluded.share_blood_group,
        share_allergies = excluded.share_allergies,
        share_conditions = excluded.share_conditions,
        share_medications = excluded.share_medications,
        share_notes = excluded.share_notes
     returning *`,
    [
      ownerRef, fullName, bloodGroup, allergies, conditions, medications, notes,
      body.shareFullName === true,
      body.shareBloodGroup === true,
      body.shareAllergies !== false,
      body.shareConditions === true,
      body.shareMedications === true,
      body.shareNotes === true,
    ],
  );
  return mapProfile(result.rows[0]);
}

// -----------------------------------------------------------------------------
// Incidents
// -----------------------------------------------------------------------------

function mapIncident(row) {
  return {
    id: row.id,
    publicRef: row.public_ref,
    status: row.status,
    trigger: row.trigger,
    triggerConfidence: row.trigger_confidence,
    platform: row.platform,
    riskScore: row.risk_score === null ? null : Number(row.risk_score),
    sharedMedicalSnapshot: row.shared_medical_snapshot,
    notes: row.notes,
    contactsNotified: row.contacts_notified,
    activatedAt: row.activated_at,
    resolvedAt: row.resolved_at,
    cancelledAt: row.cancelled_at,
    updatedAt: row.updated_at,
  };
}

async function incidentNotifications(incidentId) {
  const result = await query(
    `select id, contact_label, channel, destination_masked, status, provider,
            tracking_url, attempt_count, last_attempt_at, error, created_at
       from emergency_notifications
      where incident_id = $1
      order by created_at asc`,
    [incidentId],
  );
  return result.rows.map((row) => ({
    id: row.id,
    contactLabel: row.contact_label,
    channel: row.channel,
    destination: row.destination_masked,
    status: row.status,
    provider: row.provider,
    trackingUrl: row.tracking_url,
    attemptCount: row.attempt_count,
    lastAttemptAt: row.last_attempt_at,
    error: row.error,
    createdAt: row.created_at,
  }));
}

async function incidentBundle(row, { duplicate = false } = {}) {
  const token = await query(
    `select token, expires_at from emergency_tracking_tokens
      where incident_id = $1 and revoked_at is null and expires_at > now()
      order by created_at desc limit 1`,
    [row.id],
  );
  return {
    duplicate,
    incident: mapIncident(row),
    notifications: await incidentNotifications(row.id),
    trackingToken: token.rows[0]?.token ?? null,
    trackingUrl: token.rows[0] ? trackingLink(token.rows[0].token) : null,
    trackingExpiresAt: token.rows[0]?.expires_at ?? null,
    messagingConfigured,
  };
}

async function createIncident(body, { remoteAddress = "unknown" } = {}) {
  const ownerRef = ownerRefFrom(body.ownerRef);
  const trigger = oneOf(body.trigger, "trigger", EMERGENCY_TRIGGERS);
  const confidence = confidenceFor(trigger, body.triggerConfidence);
  const platform = oneOf(body.platform, "platform", EMERGENCY_PLATFORMS, { required: false }) || "web";
  const idempotencyKey = text(body.idempotencyKey, "idempotencyKey", { required: false, max: 120 });
  const notes = text(body.notes, "notes", { required: false, max: 1000 });
  const riskScore = optionalRisk(body.riskScore);
  const location = parseLocation(body.location);
  const shareMedical = body.shareMedical !== false;

  // Idempotency: a re-sent SOS with the same key returns the original incident
  // instead of creating a duplicate. Duplicate-alert prevention (spec §15).
  if (idempotencyKey) {
    const existing = await query(
      `select * from emergency_incidents where idempotency_key = $1`,
      [idempotencyKey],
    );
    if (existing.rowCount > 0) return incidentBundle(existing.rows[0], { duplicate: true });
  }

  const profile = shareMedical ? await getProfileRow(ownerRef) : null;
  const snapshot = sharedSnapshot(profile);
  const contacts = (await listContacts(ownerRef)).filter((c) => c.notifyBySms);

  const created = await withTransaction(async (client) => {
    const inserted = await client.query(
      `insert into emergency_incidents
         (idempotency_key, owner_ref, status, trigger, trigger_confidence, platform, risk_score, shared_medical_snapshot, notes)
       values ($1,$2,'active',$3,$4,$5,$6,$7,$8)
       returning *`,
      [idempotencyKey, ownerRef, trigger, confidence, platform, riskScore, snapshot, notes],
    );
    const row = inserted.rows[0];

    if (location) {
      await client.query(
        `update emergency_incident_locations set is_last_known = false where incident_id = $1`,
        [row.id],
      );
      await client.query(
        `insert into emergency_incident_locations
           (incident_id, latitude, longitude, accuracy_meters, source, is_last_known, label)
         values ($1,$2,$3,$4,$5,true,$6)`,
        [row.id, location.latitude, location.longitude, location.accuracy, location.source, location.label],
      );
    }

    const token = await client.query(
      `insert into emergency_tracking_tokens (incident_id, expires_at)
       values ($1, now() + ($2 || ' minutes')::interval)
       returning token, expires_at`,
      [row.id, String(config.emergency.trackingTtlMinutes)],
    );

    await recordAudit(client.query.bind(client), {
      actor: ownerRef,
      action: "incident_created",
      entity: "emergency_incident",
      entityId: row.public_ref,
      detail: { trigger, confidence, platform, hasLocation: Boolean(location), contacts: contacts.length },
    });

    return { row, token: token.rows[0] };
  });

  const link = trackingLink(created.token.token);
  const locationLabel = location?.label ?? null;

  // Notification attempts run after the incident is safely stored, so a provider
  // outage can never roll back the emergency record itself.
  let sentCount = 0;
  if (contacts.length > 0) {
    for (const contact of contacts) {
      const result = await sendAlert({
        to: contact.phone,
        message: alertMessage({
          contactName: contact.fullName,
          ownerName: profile?.full_name ?? null,
          publicRef: created.row.public_ref,
          link,
          locationLabel,
        }),
      });
      if (result.status === "sent") sentCount += 1;

      await query(
        `insert into emergency_notifications
           (incident_id, contact_id, contact_label, channel, destination_masked, status, provider, tracking_url, attempt_count, last_attempt_at, error)
         values ($1,$2,$3,'sms',$4,$5,$6,$7,$8,$9,$10)`,
        [
          created.row.id,
          contact.id,
          contact.fullName,
          maskDestination(contact.phone),
          result.status,
          result.provider,
          link,
          result.status === "not_configured" ? 0 : config.emergency.notifyAttempts,
          result.status === "not_configured" ? null : new Date(),
          result.error,
        ],
      );
    }
    await query(`update emergency_incidents set contacts_notified = $1 where id = $2`, [
      sentCount,
      created.row.id,
    ]);
    created.row.contacts_notified = sentCount;
  }

  await recordAudit(query, {
    actor: ownerRef,
    action: "incident_notified",
    entity: "emergency_incident",
    entityId: created.row.public_ref,
    detail: {
      contacts: contacts.length,
      sent: sentCount,
      messaging: messagingConfigured ? "configured" : "not_configured",
      remoteAddress,
    },
  });

  return incidentBundle(created.row);
}

async function listIncidents(ownerRef, limit) {
  const result = await query(
    `select * from emergency_incidents
      where owner_ref = $1
      order by created_at desc
      limit $2`,
    [ownerRef, limit],
  );
  return { incidents: result.rows.map(mapIncident) };
}

async function getIncidentForOwner(publicRef, ownerRef) {
  const result = await query(
    `select * from emergency_incidents where public_ref = $1 and owner_ref = $2`,
    [publicRef, ownerRef],
  );
  if (result.rowCount === 0) {
    throw new HttpError(404, "No such emergency incident on this account.", "NOT_FOUND");
  }
  return result.rows[0];
}

async function updateIncidentStatus(publicRef, body) {
  const ownerRef = ownerRefFrom(body.ownerRef);
  const status = oneOf(body.status, "status", RESOLUTION_STATUSES);
  const row = await getIncidentForOwner(publicRef, ownerRef);
  if (["resolved", "cancelled", "false_alarm"].includes(row.status)) {
    return incidentBundle(row, { duplicate: true });
  }

  const column = status === "resolved" ? "resolved_at" : "cancelled_at";
  const updated = await query(
    `update emergency_incidents
        set status = $1, ${column} = now()
      where id = $2
      returning *`,
    [status, row.id],
  );

  // Resolving an incident retires its live tracking links.
  await query(
    `update emergency_tracking_tokens set revoked_at = now()
      where incident_id = $1 and revoked_at is null`,
    [row.id],
  );

  await recordAudit(query, {
    actor: ownerRef,
    action: `incident_${status}`,
    entity: "emergency_incident",
    entityId: row.public_ref,
    detail: { from: row.status },
  });

  return incidentBundle(updated.rows[0]);
}

async function addIncidentLocation(publicRef, body) {
  const ownerRef = ownerRefFrom(body.ownerRef);
  const row = await getIncidentForOwner(publicRef, ownerRef);
  if (!["active", "countdown"].includes(row.status)) {
    throw new HttpError(409, "This incident is closed, so its location is no longer updated.", "INCIDENT_CLOSED");
  }
  const location = parseLocation(body.location ?? body);
  if (!location) {
    throw new HttpError(400, "A latitude and longitude are required.", "VALIDATION");
  }

  await withTransaction(async (client) => {
    await client.query(
      `update emergency_incident_locations set is_last_known = false where incident_id = $1`,
      [row.id],
    );
    await client.query(
      `insert into emergency_incident_locations
         (incident_id, latitude, longitude, accuracy_meters, source, is_last_known, label)
       values ($1,$2,$3,$4,$5,true,$6)`,
      [row.id, location.latitude, location.longitude, location.accuracy, location.source, location.label],
    );
  });

  return { publicRef: row.public_ref, updatedAt: new Date().toISOString() };
}

async function trackingByToken(token) {
  const clean = text(token, "token", { min: 16, max: 128 });
  const result = await query(
    `select t.expires_at, t.revoked_at, i.public_ref
       from emergency_tracking_tokens t
       join emergency_incidents i on i.id = t.incident_id
      where t.token = $1`,
    [clean],
  );
  if (result.rowCount === 0) {
    throw new HttpError(404, "This tracking link is not valid.", "TOKEN_NOT_FOUND");
  }
  const record = result.rows[0];
  if (record.revoked_at) {
    throw new HttpError(410, "This tracking link has been revoked by the person who shared it.", "TOKEN_REVOKED");
  }
  if (new Date(record.expires_at).getTime() <= Date.now()) {
    throw new HttpError(410, "This tracking link has expired.", "TOKEN_EXPIRED");
  }

  const view = await query(`select * from emergency_public_incident where public_ref = $1`, [record.public_ref]);
  if (view.rowCount === 0) {
    throw new HttpError(404, "This tracking link is not valid.", "TOKEN_NOT_FOUND");
  }
  const row = view.rows[0];
  return {
    publicRef: row.public_ref,
    status: row.status,
    trigger: row.trigger,
    triggerConfidence: row.trigger_confidence,
    platform: row.platform,
    sharedMedical: row.shared_medical_snapshot,
    contactsNotified: row.contacts_notified,
    activatedAt: row.activated_at,
    resolvedAt: row.resolved_at,
    updatedAt: row.updated_at,
    location:
      row.last_known_latitude === null
        ? null
        : {
            latitude: row.last_known_latitude,
            longitude: row.last_known_longitude,
            accuracyMeters: row.last_known_accuracy_meters,
            capturedAt: row.last_known_at,
          },
    trackingExpiresAt: row.tracking_expires_at,
  };
}

async function revokeToken(token, ownerRef) {
  const clean = text(token, "token", { min: 16, max: 128 });
  const owner = ownerRefFrom(ownerRef);
  const result = await query(
    `update emergency_tracking_tokens t
        set revoked_at = now()
       from emergency_incidents i
      where t.incident_id = i.id and t.token = $1 and i.owner_ref = $2 and t.revoked_at is null
      returning t.token`,
    [clean, owner],
  );
  if (result.rowCount === 0) {
    throw new HttpError(404, "No active tracking link matched that token on this account.", "NOT_FOUND");
  }
  return { revoked: true };
}

// -----------------------------------------------------------------------------
// Reference data
// -----------------------------------------------------------------------------

async function emergencyNumbers() {
  if (!dbConfigured) return FALLBACK_EMERGENCY_NUMBERS;
  try {
    const result = await query(
      `select id, label, number, scope, url, notes
         from ambulance_emergency_contacts
        where is_active
        order by sort_order asc`,
    );
    if (result.rowCount === 0) return FALLBACK_EMERGENCY_NUMBERS;
    return result.rows;
  } catch {
    // An unreachable directory must not stop someone from dialling 112.
    return FALLBACK_EMERGENCY_NUMBERS;
  }
}

async function listSources() {
  if (!dbConfigured) return [];
  const result = await query(
    `select id, name, source_type, provider, url, verification_status, notes
       from emergency_data_sources
      where is_active
      order by id`,
  );
  return result.rows;
}

// -----------------------------------------------------------------------------
// Router
// -----------------------------------------------------------------------------

export async function handleEmergencyRoute(request, response, url) {
  const { pathname } = url;
  const method = request.method;

  // ---- public --------------------------------------------------------------
  if (method === "GET" && pathname === "/api/emergency/info") {
    sendJson(response, 200, {
      messaging: messagingConfigured ? "configured" : "not_configured",
      messagingProvider: messagingConfigured ? messagingProviderLabel : null,
      countdownSeconds: config.emergency.countdownSeconds,
      trackingTtlMinutes: config.emergency.trackingTtlMinutes,
      triggers: EMERGENCY_TRIGGERS,
      platforms: EMERGENCY_PLATFORMS,
      bloodGroups: BLOOD_GROUPS,
      emergencyNumbers: await emergencyNumbers(),
      sources: await listSources(),
      disclaimer: EMERGENCY_DISCLAIMER,
      capability: "database",
    });
    return true;
  }

  // A tracking link is public but unguessable, expiring and revocable.
  if (method === "GET" && pathname.startsWith("/api/emergency/track/")) {
    requireDatabase();
    enforceRateLimit(`emergency-track:${request.socket.remoteAddress || "unknown"}`, { max: 120 });
    const token = decodeURIComponent(pathname.slice("/api/emergency/track/".length));
    sendJson(response, 200, await trackingByToken(token));
    return true;
  }

  if (method === "DELETE" && pathname.startsWith("/api/emergency/track/")) {
    requireDatabase();
    const token = decodeURIComponent(pathname.slice("/api/emergency/track/".length));
    sendJson(response, 200, await revokeToken(token, url.searchParams.get("owner") || ""));
    return true;
  }

  // ---- contacts ------------------------------------------------------------
  if (pathname === "/api/emergency/contacts") {
    requireDatabase();
    if (method === "GET") {
      sendJson(response, 200, { contacts: await listContacts(ownerRefFrom(url.searchParams.get("owner"))) });
      return true;
    }
    if (method === "POST") {
      enforceRateLimit(`emergency-contact:${request.socket.remoteAddress || "unknown"}`, { max: 30 });
      const body = await readJsonBody(request);
      sendJson(response, 201, { contact: await upsertContact(body) });
      return true;
    }
  }

  if (method === "DELETE" && pathname.startsWith("/api/emergency/contacts/")) {
    requireDatabase();
    const id = decodeURIComponent(pathname.slice("/api/emergency/contacts/".length));
    sendJson(response, 200, await deleteContact(id, ownerRefFrom(url.searchParams.get("owner"))));
    return true;
  }

  // ---- medical profile -----------------------------------------------------
  if (pathname === "/api/emergency/profile") {
    requireDatabase();
    if (method === "GET") {
      sendJson(response, 200, { profile: await getProfile(ownerRefFrom(url.searchParams.get("owner"))) });
      return true;
    }
    if (method === "PUT" || method === "POST") {
      const body = await readJsonBody(request);
      sendJson(response, 200, { profile: await upsertProfile(body) });
      return true;
    }
  }

  // ---- incidents -----------------------------------------------------------
  if (method === "POST" && pathname === "/api/emergency/incidents") {
    requireDatabase();
    // A rate limit protects against a stuck client hammering the endpoint; the
    // idempotency key covers the honest retry case.
    enforceRateLimit(`emergency-incident:${request.socket.remoteAddress || "unknown"}`, {
      windowMs: 60_000,
      max: 20,
    });
    const body = await readJsonBody(request);
    const result = await createIncident(body, { remoteAddress: request.socket.remoteAddress });
    sendJson(response, result.duplicate ? 200 : 201, result);
    return true;
  }

  if (method === "GET" && pathname === "/api/emergency/incidents") {
    requireDatabase();
    const ownerRef = ownerRefFrom(url.searchParams.get("owner"));
    sendJson(response, 200, await listIncidents(ownerRef, limitFrom(url.searchParams.get("limit"), 20, 100)));
    return true;
  }

  if (method === "POST" && pathname.startsWith("/api/emergency/incidents/")) {
    requireDatabase();
    const tail = pathname.slice("/api/emergency/incidents/".length);

    if (tail.endsWith("/status")) {
      const publicRef = decodeURIComponent(tail.slice(0, -"/status".length));
      const body = await readJsonBody(request);
      sendJson(response, 200, await updateIncidentStatus(publicRef, body));
      return true;
    }
    if (tail.endsWith("/location")) {
      const publicRef = decodeURIComponent(tail.slice(0, -"/location".length));
      const body = await readJsonBody(request);
      sendJson(response, 200, await addIncidentLocation(publicRef, body));
      return true;
    }
  }

  // ---- admin/diagnostic ----------------------------------------------------
  if (method === "GET" && pathname === "/api/emergency/status") {
    sendJson(response, 200, {
      database: readiness.emergency ? "live" : "not_configured",
      messaging: readiness.emergencyMessaging ? "configured" : "not_configured",
      trackingBaseUrl: config.emergency.trackingBaseUrl || "relative",
      countdownSeconds: config.emergency.countdownSeconds,
    });
    return true;
  }

  return false;
}
