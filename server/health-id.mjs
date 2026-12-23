/**
 * MEDIPAL · §11 Emergency Health ID route module.
 *
 * The user's own emergency profile — name, blood group, allergies, conditions,
 * medications, emergency contacts — presented as a QR that a rescuer can scan.
 *
 * Two rules shape this module:
 *
 *  - **Nothing is inferred.** Every field is what the user typed. MEDIPAL never
 *    derives a blood group from a scan, a donor record or any other module.
 *  - **Sharing is a capability, not a setting.** A share link is scoped (only
 *    the sections the user chose), time-boxed (it cannot exist without an
 *    expiry) and revocable, and the server re-checks all three on every single
 *    read. There is no "public profile" that is always visible.
 *
 * The tables and their grants + RLS policies live in
 * db/migrations/011_emergency_health_id.sql.
 */

import { randomBytes } from "node:crypto";
import { dbConfigured, query } from "./db.mjs";
import { config } from "./env.mjs";
import { clientIp, HttpError, readJsonBody, sendJson } from "./http.mjs";
import { enforceRateLimit } from "./rate-limit.mjs";
import { oneOf, text } from "./validate.mjs";

/** The only blood groups the user may select — mirrored from the Blood Bank. */
export const HEALTH_ID_BLOOD_GROUPS = Object.freeze(["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"]);

/** The sections a share may expose. Anything absent from `scope` is withheld. */
export const HEALTH_ID_SCOPES = Object.freeze([
  "fullName",
  "bloodGroup",
  "dateOfBirth",
  "allergies",
  "conditions",
  "medications",
  "organDonor",
  "notes",
]);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_SHARE_MINUTES = 43_200;
const MIN_SHARE_MINUTES = 15;

function requireDatabase() {
  if (!dbConfigured) {
    throw new HttpError(
      503,
      "The Emergency Health ID database is not configured on this server. Set DATABASE_URL in " +
        "`.env.server` and run `npm run db:setup`.",
      "DB_NOT_CONFIGURED",
    );
  }
}

function ownerRefFrom(value) {
  return text(value, "ownerRef", { min: 8, max: 80 });
}

/** A malformed share id can never match a row, so it is a 404, not a 500. */
function shareIdFrom(value) {
  const id = String(value ?? "").trim();
  if (!UUID_RE.test(id)) throw new HttpError(404, "That share link does not exist.", "NOT_FOUND");
  return id;
}

function optionalDate(value, field) {
  if (value === undefined || value === null || value === "") return null;
  const raw = text(value, field, { max: 10 });
  if (!DATE_RE.test(raw)) throw new HttpError(400, `${field} must be a date in YYYY-MM-DD form.`, "VALIDATION");
  return raw;
}

/** A short list of free-text entries. Each entry is trimmed and length-capped. */
function stringList(value, field, max = 30, maxLength = 120) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new HttpError(400, `${field} must be a list.`, "VALIDATION");
  if (value.length > max) throw new HttpError(400, `${field} must have at most ${max} entries.`, "VALIDATION");
  return value
    .map((entry) => text(entry, field, { min: 1, max: maxLength, required: false }))
    .filter((entry) => entry !== null);
}

function contactsFrom(value) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new HttpError(400, "contacts must be a list.", "VALIDATION");
  if (value.length > 10) throw new HttpError(400, "Add at most 10 emergency contacts to the Health ID.", "VALIDATION");
  return value.map((entry) => {
    const contact = entry && typeof entry === "object" ? entry : {};
    const name = text(contact.name, "contact name", { min: 1, max: 120 });
    const phone = text(contact.phone, "contact phone", { max: 20 });
    if (!/^[0-9+\-\s()]{3,20}$/.test(phone)) {
      throw new HttpError(400, "A contact phone must be a dialable number.", "VALIDATION");
    }
    return { name, phone, relation: text(contact.relation, "contact relation", { max: 60, required: false }) };
  });
}

function scopeFrom(value) {
  if (value === undefined || value === null) return {};
  if (typeof value !== "object" || Array.isArray(value)) throw new HttpError(400, "scope must be an object.", "VALIDATION");
  const scope = {};
  for (const key of HEALTH_ID_SCOPES) {
    if (key in value) scope[key] = Boolean(value[key]);
  }
  return scope;
}

function mapProfile(row) {
  return {
    fullName: row.full_name,
    bloodGroup: row.blood_group,
    dateOfBirth: row.date_of_birth ? String(row.date_of_birth).slice(0, 10) : null,
    allergies: row.allergies ?? [],
    conditions: row.conditions ?? [],
    medications: row.medications ?? [],
    contacts: Array.isArray(row.contacts) ? row.contacts : [],
    organDonor: row.organ_donor,
    notes: row.notes,
    shareByDefault: row.share_by_default,
    updatedAt: row.updated_at,
  };
}

function mapShare(row) {
  const expired = new Date(row.expires_at).getTime() <= Date.now();
  return {
    id: row.id,
    label: row.label,
    scope: row.scope ?? {},
    includeContacts: row.include_contacts,
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at,
    accessCount: row.access_count,
    lastAccessedAt: row.last_accessed_at,
    createdAt: row.created_at,
    status: row.revoked_at ? "revoked" : expired ? "expired" : "active",
  };
}

async function readProfile(ownerRef) {
  const result = await query("select * from emergency_health_profiles where owner_ref = $1", [ownerRef]);
  return result.rows[0] ? mapProfile(result.rows[0]) : null;
}

/** Building the share URL is centralised so a wrong host is impossible to emit. */
function shareUrlFor(token) {
  const base = config.emergency.trackingBaseUrl;
  const path = `/health-id/${token}`;
  return base ? `${base}${path}` : path;
}

/**
 * `GET /api/health-id/share/:token` — the only unauthenticated read in this
 * module. The token IS the capability, so it is checked for expiry and
 * revocation here, on every access, before a single field is returned.
 */
async function readPublicShare(token, response) {
  const result = await query(
    `select s.*, p.full_name, p.blood_group, p.date_of_birth, p.allergies, p.conditions,
            p.medications, p.contacts, p.organ_donor, p.notes
       from emergency_health_id_shares s
       join emergency_health_profiles p on p.id = s.profile_id
      where s.token = $1`,
    [token],
  );
  const row = result.rows[0];
  if (!row) throw new HttpError(404, "This health ID link is not valid.", "NOT_FOUND");
  if (row.revoked_at) throw new HttpError(410, "This health ID link has been revoked by its owner.", "SHARE_REVOKED");
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    throw new HttpError(410, "This health ID link has expired.", "SHARE_EXPIRED");
  }

  // Counted before the response so the owner can see that a link was opened.
  await query(
    "update emergency_health_id_shares set access_count = access_count + 1, last_accessed_at = now() where id = $1",
    [row.id],
  );

  const scope = row.scope && typeof row.scope === "object" ? row.scope : {};
  const profile = {
    fullName: scope.fullName ? row.full_name : null,
    bloodGroup: scope.bloodGroup ? row.blood_group : null,
    dateOfBirth: scope.dateOfBirth && row.date_of_birth ? String(row.date_of_birth).slice(0, 10) : null,
    allergies: scope.allergies ? row.allergies ?? [] : null,
    conditions: scope.conditions ? row.conditions ?? [] : null,
    medications: scope.medications ? row.medications ?? [] : null,
    organDonor: scope.organDonor ? row.organ_donor : null,
    notes: scope.notes ? row.notes : null,
    contacts: row.include_contacts && Array.isArray(row.contacts) ? row.contacts : null,
  };

  sendJson(response, 200, {
    profile,
    scope,
    includeContacts: row.include_contacts,
    expiresAt: row.expires_at,
    sharedBy: "MEDIPAL Emergency Health ID",
    notice:
      "This is a user-entered emergency summary, shown only because its owner chose to share it. It is not a medical record and it is not a diagnosis.",
  });
}

export async function handleHealthIdRoute(request, response, url) {
  const path = url.pathname;
  if (!path.startsWith("/api/health-id/")) return false;
  const method = request.method;

  if (path === "/api/health-id/status" && method === "GET") {
    sendJson(response, 200, {
      configured: dbConfigured,
      bloodGroups: HEALTH_ID_BLOOD_GROUPS,
      scopes: HEALTH_ID_SCOPES,
      policy:
        "The Emergency Health ID is entered by the user, never inferred. Sharing creates a scoped, expiring and revocable link that the server re-checks on every read.",
    });
    return true;
  }

  const shareReadMatch = /^\/api\/health-id\/share\/([A-Za-z0-9_-]{16,128})$/.exec(path);
  if (shareReadMatch && method === "GET") {
    requireDatabase();
    // Public by design, so it is rate-limited per address like a tracking link.
    enforceRateLimit(`health-id-share:${clientIp(request)}`, { max: 120 });
    await readPublicShare(shareReadMatch[1], response);
    return true;
  }

  if (path === "/api/health-id/profile" && method === "GET") {
    requireDatabase();
    const ownerRef = ownerRefFrom(url.searchParams.get("ownerRef"));
    sendJson(response, 200, { profile: await readProfile(ownerRef) });
    return true;
  }

  if (path === "/api/health-id/profile" && method === "PUT") {
    requireDatabase();
    enforceRateLimit(`health-id:${clientIp(request)}`, { max: 40 });
    const body = await readJsonBody(request);
    const ownerRef = ownerRefFrom(body.ownerRef);
    const bloodGroup = body.bloodGroup ? oneOf(body.bloodGroup, "bloodGroup", HEALTH_ID_BLOOD_GROUPS) : null;
    const result = await query(
      `insert into emergency_health_profiles
         (owner_ref, full_name, blood_group, date_of_birth, allergies, conditions, medications,
          contacts, organ_donor, notes, share_by_default)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       on conflict (owner_ref) do update set
         full_name = excluded.full_name,
         blood_group = excluded.blood_group,
         date_of_birth = excluded.date_of_birth,
         allergies = excluded.allergies,
         conditions = excluded.conditions,
         medications = excluded.medications,
         contacts = excluded.contacts,
         organ_donor = excluded.organ_donor,
         notes = excluded.notes,
         share_by_default = excluded.share_by_default
       returning *`,
      [
        ownerRef,
        text(body.fullName, "fullName", { max: 120, required: false }),
        bloodGroup,
        optionalDate(body.dateOfBirth, "dateOfBirth"),
        stringList(body.allergies, "allergies"),
        stringList(body.conditions, "conditions"),
        stringList(body.medications, "medications"),
        JSON.stringify(contactsFrom(body.contacts)),
        Boolean(body.organDonor),
        text(body.notes, "notes", { max: 500, required: false }),
        Boolean(body.shareByDefault),
      ],
    );
    sendJson(response, 200, { profile: mapProfile(result.rows[0]) });
    return true;
  }

  if (path === "/api/health-id/profile" && method === "DELETE") {
    requireDatabase();
    const ownerRef = ownerRefFrom(url.searchParams.get("ownerRef"));
    const result = await query("delete from emergency_health_profiles where owner_ref = $1 returning id", [ownerRef]);
    sendJson(response, 200, { deleted: result.rowCount > 0, ownerRef });
    return true;
  }

  if (path === "/api/health-id/shares" && method === "GET") {
    requireDatabase();
    const ownerRef = ownerRefFrom(url.searchParams.get("ownerRef"));
    const result = await query(
      `select s.* from emergency_health_id_shares s
         join emergency_health_profiles p on p.id = s.profile_id
        where p.owner_ref = $1
        order by s.created_at desc limit 50`,
      [ownerRef],
    );
    sendJson(response, 200, { shares: result.rows.map(mapShare) });
    return true;
  }

  if (path === "/api/health-id/shares" && method === "POST") {
    requireDatabase();
    enforceRateLimit(`health-id:${clientIp(request)}`, { max: 40 });
    const body = await readJsonBody(request);
    const ownerRef = ownerRefFrom(body.ownerRef);
    const profile = await query("select id from emergency_health_profiles where owner_ref = $1", [ownerRef]);
    if (!profile.rows[0]) {
      throw new HttpError(409, "Save your Emergency Health ID before creating a share link.", "PROFILE_REQUIRED");
    }
    const minutesRaw = Number(body.expiresInMinutes);
    const minutes = Number.isFinite(minutesRaw)
      ? Math.min(Math.max(Math.round(minutesRaw), MIN_SHARE_MINUTES), MAX_SHARE_MINUTES)
      : 1_440;
    const token = randomBytes(18).toString("base64url");
    const result = await query(
      `insert into emergency_health_id_shares
         (profile_id, token, label, scope, include_contacts, expires_at)
       values ($1, $2, $3, $4::jsonb, $5, now() + ($6 || ' minutes')::interval)
       returning *`,
      [
        profile.rows[0].id,
        token,
        text(body.label, "label", { max: 80, required: false }),
        JSON.stringify(scopeFrom(body.scope)),
        Boolean(body.includeContacts),
        String(minutes),
      ],
    );
    sendJson(response, 201, {
      share: mapShare(result.rows[0]),
      token,
      url: shareUrlFor(token),
      notice:
        "This link shows only the sections you selected, stops working at the expiry time, and can be revoked at any moment.",
    });
    return true;
  }

  const revokeMatch = /^\/api\/health-id\/shares\/([0-9a-fA-F-]{36})$/.exec(path);
  if (revokeMatch && method === "DELETE") {
    requireDatabase();
    const ownerRef = ownerRefFrom(url.searchParams.get("ownerRef"));
    const id = shareIdFrom(revokeMatch[1]);
    const result = await query(
      `update emergency_health_id_shares s
          set revoked_at = now()
         from emergency_health_profiles p
        where s.id = $1 and s.profile_id = p.id and p.owner_ref = $2 and s.revoked_at is null
        returning s.id`,
      [id, ownerRef],
    );
    if (!result.rows[0]) throw new HttpError(404, "That share link does not exist or is already revoked.", "NOT_FOUND");
    sendJson(response, 200, { revoked: result.rows[0].id });
    return true;
  }

  return false;
}
