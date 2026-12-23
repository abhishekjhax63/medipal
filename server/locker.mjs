/**
 * MEDIPAL · §11 Digital Health Locker route module.
 *
 * The locker holds the user's own health-record METADATA — a title, category,
 * document type, optional issue date, provider and free-text notes. It is not a
 * certified medical records system and it never asserts anything a hospital
 * has not stated. Two rules shape this module:
 *
 *  - It never stores or echoes a secret. There is no credential column and no
 *    plaintext-secret field; `encrypted_payload` is treated as an opaque blob
 *    the user's own client produced. The module never writes it to a log.
 *  - Every query is scoped by `owner_ref`. One owner can never read, update or
 *    delete another owner's document — a foreign id is a 404 (or an empty list),
 *    never a leak.
 *
 * The table (`health_locker_documents`) and its grants + RLS policy live in
 * db/migrations/009_health_locker.sql.
 */

import { readiness } from "./env.mjs";
import { query, dbConfigured } from "./db.mjs";
import { sendJson, readJsonBody, HttpError } from "./http.mjs";
import { text, oneOf } from "./validate.mjs";
import { enforceRateLimit } from "./rate-limit.mjs";

/** Controlled vocabulary mirrored by the client's category labels. */
export const HEALTH_LOCKER_CATEGORIES = [
  "prescription",
  "lab_report",
  "imaging",
  "vaccination",
  "discharge_summary",
  "insurance",
  "other",
];

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const DOCUMENT_COLUMNS = `id, title, category, document_type, issued_on::text as issued_on, provider, notes,
  (encrypted_payload is not null) as has_payload, created_at, updated_at`;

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

/** A malformed document id can never match a row, so it is a 404, not a 500. */
function documentIdFrom(value) {
  const id = String(value ?? "").trim();
  if (!UUID_RE.test(id)) {
    throw new HttpError(404, "That document is not in this locker.", "NOT_FOUND");
  }
  return id;
}

function optionalDate(value, field) {
  if (value === undefined || value === null || value === "") return null;
  const raw = text(value, field, { max: 10 });
  if (!DATE_RE.test(raw)) {
    throw new HttpError(400, `${field} must be a date in YYYY-MM-DD form.`, "VALIDATION");
  }
  return raw;
}

function mapDocument(row) {
  return {
    id: row.id,
    title: row.title,
    category: row.category,
    documentType: row.document_type,
    issuedOn: row.issued_on,
    provider: row.provider,
    notes: row.notes,
    hasEncryptedPayload: Boolean(row.has_payload),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function documentFields(body) {
  return {
    title: text(body.title, "title", { min: 1, max: 200 }),
    category: oneOf(body.category, "category", HEALTH_LOCKER_CATEGORIES),
    documentType: text(body.documentType, "documentType", { required: false, max: 80 }),
    issuedOn: optionalDate(body.issuedOn, "issuedOn"),
    provider: text(body.provider, "provider", { required: false, max: 200 }),
    notes: text(body.notes, "notes", { required: false, max: 2000 }),
    // Opaque, already-encrypted content only. Never returned, never logged.
    encryptedPayload: text(body.encryptedPayload, "encryptedPayload", { required: false, max: 200000 }),
  };
}

async function listDocuments(ownerRef) {
  const result = await query(
    `select ${DOCUMENT_COLUMNS}
       from health_locker_documents
      where owner_ref = $1
      order by created_at desc`,
    [ownerRef],
  );
  return result.rows.map(mapDocument);
}

async function createDocument(body) {
  const ownerRef = ownerRefFrom(body.ownerRef);
  const fields = documentFields(body);
  const result = await query(
    `insert into health_locker_documents
       (owner_ref, title, category, document_type, issued_on, provider, notes, encrypted_payload)
     values ($1, $2, $3, $4, $5, $6, $7, $8)
     returning ${DOCUMENT_COLUMNS}`,
    [
      ownerRef,
      fields.title,
      fields.category,
      fields.documentType,
      fields.issuedOn,
      fields.provider,
      fields.notes,
      fields.encryptedPayload,
    ],
  );
  return mapDocument(result.rows[0]);
}

async function updateDocument(id, body) {
  const ownerRef = ownerRefFrom(body.ownerRef);
  const documentId = documentIdFrom(id);

  const existing = await query(
    `select id from health_locker_documents where id = $1 and owner_ref = $2`,
    [documentId, ownerRef],
  );
  if (existing.rowCount === 0) {
    throw new HttpError(404, "That document is not in this locker.", "NOT_FOUND");
  }

  const fields = documentFields(body);
  const result = await query(
    `update health_locker_documents
        set title = $1, category = $2, document_type = $3, issued_on = $4,
            provider = $5, notes = $6, encrypted_payload = $7
      where id = $8 and owner_ref = $9
      returning ${DOCUMENT_COLUMNS}`,
    [
      fields.title,
      fields.category,
      fields.documentType,
      fields.issuedOn,
      fields.provider,
      fields.notes,
      fields.encryptedPayload,
      documentId,
      ownerRef,
    ],
  );
  return mapDocument(result.rows[0]);
}

async function deleteDocument(id, ownerValue) {
  const ownerRef = ownerRefFrom(ownerValue);
  const documentId = documentIdFrom(id);
  const result = await query(
    `delete from health_locker_documents where id = $1 and owner_ref = $2 returning id`,
    [documentId, ownerRef],
  );
  if (result.rowCount === 0) {
    throw new HttpError(404, "That document is not in this locker.", "NOT_FOUND");
  }
  return { id: documentId, deleted: true };
}

export async function handleLockerRoute(request, response, url) {
  const { pathname } = url;
  const method = request.method;

  // ---- diagnostic ----------------------------------------------------------
  if (method === "GET" && pathname === "/api/emergency/locker/status") {
    const owner = url.searchParams.get("owner");
    if (owner) ownerRefFrom(owner);
    sendJson(response, 200, { database: readiness.emergency ? "live" : "not_configured" });
    return true;
  }

  // ---- collection ----------------------------------------------------------
  if (pathname === "/api/emergency/locker") {
    requireDatabase();
    if (method === "GET") {
      sendJson(response, 200, { documents: await listDocuments(ownerRefFrom(url.searchParams.get("owner"))) });
      return true;
    }
    if (method === "POST") {
      enforceRateLimit(`emergency-locker:${request.socket.remoteAddress || "unknown"}`, { max: 40 });
      const body = await readJsonBody(request);
      sendJson(response, 201, { document: await createDocument(body) });
      return true;
    }
  }

  // ---- single document -----------------------------------------------------
  if (method === "PUT" && pathname.startsWith("/api/emergency/locker/")) {
    requireDatabase();
    const id = decodeURIComponent(pathname.slice("/api/emergency/locker/".length));
    const body = await readJsonBody(request);
    sendJson(response, 200, { document: await updateDocument(id, body) });
    return true;
  }

  if (method === "DELETE" && pathname.startsWith("/api/emergency/locker/")) {
    requireDatabase();
    const id = decodeURIComponent(pathname.slice("/api/emergency/locker/".length));
    sendJson(response, 200, await deleteDocument(id, url.searchParams.get("owner")));
    return true;
  }

  return false;
}
