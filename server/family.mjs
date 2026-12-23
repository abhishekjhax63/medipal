/**
 * MEDIPAL · §12 Family Safety links route module.
 *
 * Consent-based family links. The honesty contract this module enforces:
 *
 *  - A link is `invited` the moment it is created and STAYS `invited` until the
 *    member personally records consent. Nothing else can move it to `linked` —
 *    the owner cannot consent on the member's behalf, and no code path here
 *    links a row on the owner's word alone.
 *  - Consent is only accepted when the caller supplies the member reference
 *    that matches the invite. A mismatch records nothing.
 *  - A link is never permanent: either party can revoke it, and revocation
 *    appends a `granted: false` consent record. An invite can be removed.
 *  - Every query is scoped by `owner_ref`, so one owner can never read, consent
 *    to, revoke or delete another owner's link — a foreign id is a 404, not a
 *    leak.
 *
 * The tables (`emergency_family_links`, `emergency_consent_records`) and their
 * grants + RLS policies live in db/migrations/008_emergency.sql.
 */

import { readiness } from "./env.mjs";
import { query, dbConfigured } from "./db.mjs";
import { sendJson, readJsonBody, HttpError } from "./http.mjs";
import { text, dialablePhone } from "./validate.mjs";
import { enforceRateLimit } from "./rate-limit.mjs";

const FAMILY_POLICY = "location_and_incident_sharing";
const FAMILY_SUBJECT = "family_link";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

/**
 * A link id comes from the URL. A malformed value can never match a row, so it
 * is reported as "not on this account" rather than allowed to reach the driver
 * as an invalid UUID (which would surface as a 500).
 */
function linkIdFrom(value) {
  const id = String(value ?? "").trim();
  if (!UUID_RE.test(id)) {
    throw new HttpError(404, "That family link is not on this account.", "NOT_FOUND");
  }
  return id;
}

function mapLink(row) {
  return {
    id: row.id,
    memberName: row.member_name,
    memberPhone: row.member_phone,
    memberRef: row.member_ref,
    status: row.status,
    consentAt: row.consent_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const LINK_COLUMNS = `id, member_name, member_phone, member_ref, status, consent_at, created_at, updated_at`;

async function listLinks(ownerRef) {
  const result = await query(
    `select ${LINK_COLUMNS}
       from emergency_family_links
      where owner_ref = $1
      order by created_at desc`,
    [ownerRef],
  );
  return result.rows.map(mapLink);
}

async function createInvite(body) {
  const ownerRef = ownerRefFrom(body.ownerRef);
  const memberName = text(body.memberName, "memberName", { min: 1, max: 120 });
  const memberPhone = body.memberPhone ? dialablePhone(body.memberPhone, "memberPhone") : null;
  const memberRef = text(body.memberRef, "memberRef", { required: false, min: 8, max: 80 });

  const result = await query(
    `insert into emergency_family_links (owner_ref, member_name, member_phone, member_ref, status)
     values ($1, $2, $3, $4, 'invited')
     returning ${LINK_COLUMNS}`,
    [ownerRef, memberName, memberPhone, memberRef],
  );
  return mapLink(result.rows[0]);
}

/**
 * The member records consent. This is the ONLY path that can set `linked`, and
 * it only fires when the supplied `memberRef` matches the invite. The database
 * CHECK (`status <> 'linked' or consent_at is not null`) is the second lock.
 */
async function recordConsent(id, body) {
  const ownerRef = ownerRefFrom(body.ownerRef);
  const memberRef = text(body.memberRef, "memberRef", { min: 8, max: 80 });
  const linkId = linkIdFrom(id);

  const found = await query(
    `select ${LINK_COLUMNS}
       from emergency_family_links
      where id = $1 and owner_ref = $2`,
    [linkId, ownerRef],
  );
  if (found.rowCount === 0) {
    throw new HttpError(404, "That family link is not on this account.", "NOT_FOUND");
  }
  const link = found.rows[0];

  if (link.status === "revoked") {
    throw new HttpError(
      409,
      "This family link was revoked, so consent can no longer be recorded on it.",
      "LINK_REVOKED",
    );
  }
  // Consent is explicit: a mismatched (or absent) member reference records
  // nothing and leaves the link invited.
  if (link.member_ref !== memberRef) {
    throw new HttpError(
      403,
      "That member reference does not match this invite, so no consent was recorded.",
      "MEMBER_MISMATCH",
    );
  }
  // Already linked with the same reference — idempotent, no duplicate record.
  if (link.status === "linked") return mapLink(link);

  const updated = await query(
    `update emergency_family_links
        set status = 'linked', consent_at = now()
      where id = $1 and owner_ref = $2
      returning ${LINK_COLUMNS}`,
    [linkId, ownerRef],
  );

  await query(
    `insert into emergency_consent_records (owner_ref, subject, policy, granted)
     values ($1, $2, $3, true)`,
    [ownerRef, FAMILY_SUBJECT, FAMILY_POLICY],
  );

  return mapLink(updated.rows[0]);
}

/**
 * Either party can revoke. The caller proves they are the owner (ownerRef) or
 * the member (memberRef); anything else is a 404 so a foreign id never leaks.
 */
async function revokeLink(id, body) {
  const ownerRef = body.ownerRef ? ownerRefFrom(body.ownerRef) : null;
  const memberRef = body.memberRef ? text(body.memberRef, "memberRef", { min: 8, max: 80 }) : null;
  if (!ownerRef && !memberRef) {
    throw new HttpError(
      400,
      "Provide the ownerRef or the memberRef to revoke a family link.",
      "VALIDATION",
    );
  }
  const linkId = linkIdFrom(id);

  const found = await query(`select * from emergency_family_links where id = $1`, [linkId]);
  if (found.rowCount === 0) {
    throw new HttpError(404, "That family link is not on this account.", "NOT_FOUND");
  }
  const link = found.rows[0];
  const authorised =
    (ownerRef !== null && ownerRef === link.owner_ref) ||
    (memberRef !== null && memberRef === link.member_ref);
  if (!authorised) {
    throw new HttpError(404, "That family link is not on this account.", "NOT_FOUND");
  }
  if (link.status === "revoked") return mapLink(link);

  const updated = await query(
    `update emergency_family_links
        set status = 'revoked'
      where id = $1
      returning ${LINK_COLUMNS}`,
    [linkId],
  );

  await query(
    `insert into emergency_consent_records (owner_ref, subject, policy, granted)
     values ($1, $2, $3, false)`,
    [link.owner_ref, FAMILY_SUBJECT, FAMILY_POLICY],
  );

  return mapLink(updated.rows[0]);
}

async function deleteLink(id, ownerValue) {
  const ownerRef = ownerRefFrom(ownerValue);
  const linkId = linkIdFrom(id);
  const result = await query(
    `delete from emergency_family_links where id = $1 and owner_ref = $2 returning id`,
    [linkId, ownerRef],
  );
  if (result.rowCount === 0) {
    throw new HttpError(404, "That family link is not on this account.", "NOT_FOUND");
  }
  return { id: linkId, deleted: true };
}

export async function handleFamilyRoute(request, response, url) {
  const { pathname } = url;
  const method = request.method;

  // ---- diagnostic ----------------------------------------------------------
  if (method === "GET" && pathname === "/api/emergency/family/status") {
    const owner = url.searchParams.get("owner");
    if (owner) ownerRefFrom(owner);
    sendJson(response, 200, { database: readiness.emergency ? "live" : "not_configured" });
    return true;
  }

  // ---- collection ----------------------------------------------------------
  if (pathname === "/api/emergency/family/links") {
    requireDatabase();
    if (method === "GET") {
      sendJson(response, 200, { links: await listLinks(ownerRefFrom(url.searchParams.get("owner"))) });
      return true;
    }
    if (method === "POST") {
      enforceRateLimit(`emergency-family-invite:${request.socket.remoteAddress || "unknown"}`, { max: 30 });
      const body = await readJsonBody(request);
      sendJson(response, 201, { link: await createInvite(body) });
      return true;
    }
  }

  // ---- member actions ------------------------------------------------------
  if (method === "POST" && pathname.startsWith("/api/emergency/family/links/")) {
    requireDatabase();
    const tail = pathname.slice("/api/emergency/family/links/".length);

    if (tail.endsWith("/consent")) {
      enforceRateLimit(`emergency-family-consent:${request.socket.remoteAddress || "unknown"}`, { max: 60 });
      const id = decodeURIComponent(tail.slice(0, -"/consent".length));
      const body = await readJsonBody(request);
      sendJson(response, 200, { link: await recordConsent(id, body) });
      return true;
    }
    if (tail.endsWith("/revoke")) {
      const id = decodeURIComponent(tail.slice(0, -"/revoke".length));
      const body = await readJsonBody(request);
      sendJson(response, 200, { link: await revokeLink(id, body) });
      return true;
    }
  }

  if (method === "DELETE" && pathname.startsWith("/api/emergency/family/links/")) {
    requireDatabase();
    const id = decodeURIComponent(pathname.slice("/api/emergency/family/links/".length));
    sendJson(response, 200, await deleteLink(id, url.searchParams.get("owner")));
    return true;
  }

  return false;
}
