/**
 * §11 — the Digital Health Locker HTTP surface.
 *
 * These tests drive `handleLockerRoute` with request/response doubles. The
 * invariants this file exists to protect:
 *
 *   · A document is filed under its owner's `owner_ref`; a foreign id is a 404
 *     (or an empty list), never a leak.
 *   · Validation is explicit — an unknown category, a missing title or a
 *     malformed date is a 400 naming the field, not a silent accept.
 *   · The locker never echoes a secret: an attached payload is reported only as
 *     a boolean, and its content never appears in a response.
 *
 * Every row created here carries a `TESTFIX` owner reference and is removed when
 * the run finishes. When `DATABASE_URL` is unset the suite is skipped with an
 * explicit reason rather than silently passing.
 */

import "./../helpers/env.mjs";

import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { handleLockerRoute } from "../../server/locker.mjs";
import { sendError } from "../../server/http.mjs";
import { closePool, dbConfigured, query } from "../../server/db.mjs";
import { fakeRequest, fakeResponse, jsonBody, urlOf } from "../helpers/http.mjs";

const NO_DATABASE = "DATABASE_URL is not configured — the locker suite needs a database.";

const OWNER = `TESTFIX-locker-${randomUUID()}`;
const OTHER_OWNER = `TESTFIX-locker-other-${randomUUID()}`;

/** Drives one route the way `server/index.mjs` does. */
async function call(method, path, { body, remoteAddress } = {}) {
  const request = fakeRequest({ method, body, remoteAddress });
  const response = fakeResponse();
  try {
    const handled = await handleLockerRoute(request, response, urlOf(path));
    return { handled, response, error: null };
  } catch (error) {
    sendError(response, error);
    return { handled: true, response, error };
  }
}

/** Removes every row this suite created. Idempotent. */
async function cleanup() {
  for (const owner of [OWNER, OTHER_OWNER]) {
    await query("delete from health_locker_documents where owner_ref = $1", [owner]);
  }
}

describe("digital health locker (§11)", { skip: dbConfigured ? false : NO_DATABASE }, () => {
  let documentId = null;

  before(async () => {
    await cleanup();
  });

  after(async () => {
    await cleanup();
    await closePool();
  });

  describe("GET /api/emergency/locker/status", () => {
    it("reports the database as live, never inventing a connection", async () => {
      const { response } = await call("GET", `/api/emergency/locker/status?owner=${OWNER}`);
      assert.equal(response.statusCode, 200);
      assert.equal(jsonBody(response).database, "live");
    });
  });

  describe("create and list", () => {
    it("starts with an empty locker for a fresh owner", async () => {
      const { response } = await call("GET", `/api/emergency/locker?owner=${OWNER}`);
      assert.equal(response.statusCode, 200);
      assert.deepEqual(jsonBody(response).documents, []);
    });

    it("files a document and returns its metadata, never a secret", async () => {
      const { response } = await call("POST", "/api/emergency/locker", {
        body: {
          ownerRef: OWNER,
          title: "Blood test — March 2025",
          category: "lab_report",
          documentType: "CBC panel",
          issuedOn: "2025-03-14",
          provider: "City Diagnostics",
          notes: "Fasting sample.",
          encryptedPayload: "opaque-ciphertext-blob",
        },
      });
      assert.equal(response.statusCode, 201);
      const doc = jsonBody(response).document;
      assert.equal(doc.title, "Blood test — March 2025");
      assert.equal(doc.category, "lab_report");
      assert.equal(doc.issuedOn, "2025-03-14");
      assert.equal(doc.hasEncryptedPayload, true);
      // The payload itself must never be returned, only the boolean.
      assert.ok(!("encryptedPayload" in doc));
      assert.ok(!response.body.includes("opaque-ciphertext-blob"));
      documentId = doc.id;
    });

    it("lists the document back", async () => {
      const { response } = await call("GET", `/api/emergency/locker?owner=${OWNER}`);
      const docs = jsonBody(response).documents;
      assert.equal(docs.length, 1);
      assert.equal(docs[0].id, documentId);
    });

    it("never exposes another owner's documents (§11)", async () => {
      const { response } = await call("GET", `/api/emergency/locker?owner=${OTHER_OWNER}`);
      assert.deepEqual(jsonBody(response).documents, []);
    });
  });

  describe("update (§11)", () => {
    it("updates a document the owner owns", async () => {
      const { response } = await call("PUT", `/api/emergency/locker/${documentId}`, {
        body: {
          ownerRef: OWNER,
          title: "Blood test — corrected",
          category: "lab_report",
          provider: "City Diagnostics",
        },
      });
      assert.equal(response.statusCode, 200);
      const doc = jsonBody(response).document;
      assert.equal(doc.title, "Blood test — corrected");
      assert.equal(doc.id, documentId);
    });

    it("refuses to update a document owned by someone else (§11)", async () => {
      const { response } = await call("PUT", `/api/emergency/locker/${documentId}`, {
        body: { ownerRef: OTHER_OWNER, title: "Stolen", category: "other" },
      });
      assert.equal(response.statusCode, 404);
      assert.equal(jsonBody(response).code, "NOT_FOUND");
    });

    it("treats a malformed document id as not-in-this-locker, never a 500", async () => {
      const { response } = await call("PUT", "/api/emergency/locker/not-a-uuid", {
        body: { ownerRef: OWNER, title: "Whatever", category: "other" },
      });
      assert.equal(response.statusCode, 404);
      assert.equal(jsonBody(response).code, "NOT_FOUND");
    });
  });

  describe("validation (§11)", () => {
    it("rejects an unknown category", async () => {
      const { response } = await call("POST", "/api/emergency/locker", {
        body: { ownerRef: OWNER, title: "Mystery", category: "teleport" },
      });
      assert.equal(response.statusCode, 400);
      assert.equal(jsonBody(response).code, "VALIDATION");
    });

    it("rejects a missing title", async () => {
      const { response } = await call("POST", "/api/emergency/locker", {
        body: { ownerRef: OWNER, title: "", category: "other" },
      });
      assert.equal(response.statusCode, 400);
      assert.equal(jsonBody(response).code, "VALIDATION");
    });

    it("rejects a malformed issue date", async () => {
      const { response } = await call("POST", "/api/emergency/locker", {
        body: { ownerRef: OWNER, title: "Bad date", category: "other", issuedOn: "14/03/2025" },
      });
      assert.equal(response.statusCode, 400);
      assert.equal(jsonBody(response).code, "VALIDATION");
    });

    it("rejects a too-short owner reference", async () => {
      const { response } = await call("GET", "/api/emergency/locker?owner=short");
      assert.equal(response.statusCode, 400);
      assert.equal(jsonBody(response).code, "VALIDATION");
    });
  });

  describe("delete (§11)", () => {
    it("refuses to delete a document that belongs to someone else (§11)", async () => {
      const { response } = await call("DELETE", `/api/emergency/locker/${documentId}?owner=${OTHER_OWNER}`);
      assert.equal(response.statusCode, 404);
      assert.equal(jsonBody(response).code, "NOT_FOUND");
    });

    it("removes a document the owner owns", async () => {
      const { response } = await call("DELETE", `/api/emergency/locker/${documentId}?owner=${OWNER}`);
      assert.equal(response.statusCode, 200);
      assert.equal(jsonBody(response).deleted, true);

      const { response: listResponse } = await call("GET", `/api/emergency/locker?owner=${OWNER}`);
      assert.deepEqual(jsonBody(listResponse).documents, []);
    });
  });
});
