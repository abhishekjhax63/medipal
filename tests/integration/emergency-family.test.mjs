/**
 * §12 — the Family Safety link HTTP surface.
 *
 * These tests drive `handleFamilyRoute` with request/response doubles so the
 * consent rule can be checked without a socket. The invariants this file exists
 * to protect:
 *
 *   · An invite is created `invited` and NEVER `linked` — only the member
 *     recording consent with their own matching reference can link it.
 *   · A mismatched (or absent) member reference records nothing and leaves the
 *     link invited; the owner cannot consent on the member's behalf.
 *   · Either party can revoke; revocation appends a `granted: false` record.
 *   · Every query is scoped by `owner_ref`: a foreign id is a 404, never a leak.
 *   · The database CHECK makes a `linked` row impossible without `consent_at`.
 *
 * Every row created here carries a `TESTFIX` owner reference and is removed when
 * the run finishes. When `DATABASE_URL` is unset the suite is skipped with an
 * explicit reason rather than silently passing.
 */

import "./../helpers/env.mjs";

import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { handleFamilyRoute } from "../../server/family.mjs";
import { sendError } from "../../server/http.mjs";
import { closePool, dbConfigured, query } from "../../server/db.mjs";
import { fakeRequest, fakeResponse, jsonBody, urlOf } from "../helpers/http.mjs";

const NO_DATABASE = "DATABASE_URL is not configured — the family suite needs a database.";

const OWNER = `TESTFIX-family-${randomUUID()}`;
const OTHER_OWNER = `TESTFIX-family-other-${randomUUID()}`;
const MEMBER_REF = `TESTFIX-member-${randomUUID()}`;
const WRONG_MEMBER_REF = `TESTFIX-member-wrong-${randomUUID()}`;

/** Drives one route the way `server/index.mjs` does. */
async function call(method, path, { body, remoteAddress } = {}) {
  const request = fakeRequest({ method, body, remoteAddress });
  const response = fakeResponse();
  try {
    const handled = await handleFamilyRoute(request, response, urlOf(path));
    return { handled, response, error: null };
  } catch (error) {
    sendError(response, error);
    return { handled: true, response, error };
  }
}

/** Removes every row this suite created. Idempotent. */
async function cleanup() {
  for (const owner of [OWNER, OTHER_OWNER]) {
    await query("delete from emergency_consent_records where owner_ref = $1", [owner]);
    await query("delete from emergency_family_links where owner_ref = $1", [owner]);
  }
}

describe("family links (§12)", { skip: dbConfigured ? false : NO_DATABASE }, () => {
  let linkId = null;

  before(async () => {
    await cleanup();
  });

  after(async () => {
    await cleanup();
    await closePool();
  });

  describe("GET /api/emergency/family/status", () => {
    it("reports the database as live, never inventing a connection", async () => {
      const { response } = await call("GET", `/api/emergency/family/status?owner=${OWNER}`);
      assert.equal(response.statusCode, 200);
      assert.equal(jsonBody(response).database, "live");
    });

    it("rejects a too-short owner reference", async () => {
      const { response } = await call("GET", "/api/emergency/family/links?owner=short");
      assert.equal(response.statusCode, 400);
      assert.equal(jsonBody(response).code, "VALIDATION");
    });
  });

  describe("invite lifecycle", () => {
    it("starts with no links for a fresh owner", async () => {
      const { response } = await call("GET", `/api/emergency/family/links?owner=${OWNER}`);
      assert.equal(response.statusCode, 200);
      assert.deepEqual(jsonBody(response).links, []);
    });

    it("creates an invite that starts invited, never linked (§12)", async () => {
      const { response } = await call("POST", "/api/emergency/family/links", {
        body: { ownerRef: OWNER, memberName: "Test Mother", memberPhone: "+919876543210", memberRef: MEMBER_REF },
      });
      assert.equal(response.statusCode, 201);
      const link = jsonBody(response).link;
      assert.equal(link.status, "invited");
      assert.equal(link.consentAt, null, "an invite has no consent yet");
      assert.equal(link.memberName, "Test Mother");
      assert.equal(link.memberRef, MEMBER_REF);
      linkId = link.id;
    });

    it("lists the invite back", async () => {
      const { response } = await call("GET", `/api/emergency/family/links?owner=${OWNER}`);
      const links = jsonBody(response).links;
      assert.equal(links.length, 1);
      assert.equal(links[0].id, linkId);
    });

    it("never exposes another owner's links (§12)", async () => {
      const { response } = await call("GET", `/api/emergency/family/links?owner=${OTHER_OWNER}`);
      assert.deepEqual(jsonBody(response).links, []);
    });
  });

  describe("consent is the only path to linked (§12)", () => {
    it("records NOTHING when the member reference does not match", async () => {
      const { response } = await call("POST", `/api/emergency/family/links/${linkId}/consent`, {
        body: { ownerRef: OWNER, memberRef: WRONG_MEMBER_REF },
      });
      assert.equal(response.statusCode, 403);
      assert.equal(jsonBody(response).code, "MEMBER_MISMATCH");

      const { response: listResponse } = await call("GET", `/api/emergency/family/links?owner=${OWNER}`);
      assert.equal(jsonBody(listResponse).links[0].status, "invited", "a mismatch leaves the link invited");
    });

    it("links the member only when the reference matches, and stamps consent_at", async () => {
      const { response } = await call("POST", `/api/emergency/family/links/${linkId}/consent`, {
        body: { ownerRef: OWNER, memberRef: MEMBER_REF },
      });
      assert.equal(response.statusCode, 200);
      const link = jsonBody(response).link;
      assert.equal(link.status, "linked");
      assert.ok(link.consentAt, "consent_at is set when the link becomes real");
    });

    it("appends a granted consent record for the link (§12)", async () => {
      const { rows } = await query(
        `select subject, policy, granted from emergency_consent_records
          where owner_ref = $1 order by recorded_at desc`,
        [OWNER],
      );
      assert.equal(rows.length, 1);
      assert.equal(rows[0].subject, "family_link");
      assert.equal(rows[0].policy, "location_and_incident_sharing");
      assert.equal(rows[0].granted, true);
    });

    it("treats a repeated consent with the same reference as idempotent", async () => {
      const { response } = await call("POST", `/api/emergency/family/links/${linkId}/consent`, {
        body: { ownerRef: OWNER, memberRef: MEMBER_REF },
      });
      assert.equal(response.statusCode, 200);
      assert.equal(jsonBody(response).link.status, "linked");
      const { rows } = await query(
        `select count(*)::int as n from emergency_consent_records where owner_ref = $1`,
        [OWNER],
      );
      assert.equal(rows[0].n, 1, "no duplicate consent record on a repeat");
    });

    it("refuses consent from a foreign owner with a 404 (§12)", async () => {
      const { response } = await call("POST", `/api/emergency/family/links/${linkId}/consent`, {
        body: { ownerRef: OTHER_OWNER, memberRef: MEMBER_REF },
      });
      assert.equal(response.statusCode, 404);
      assert.equal(jsonBody(response).code, "NOT_FOUND");
    });
  });

  describe("revocation (§12)", () => {
    it("lets the owner revoke and appends a granted:false record", async () => {
      const { response } = await call("POST", `/api/emergency/family/links/${linkId}/revoke`, {
        body: { ownerRef: OWNER },
      });
      assert.equal(response.statusCode, 200);
      assert.equal(jsonBody(response).link.status, "revoked");

      const { rows } = await query(
        `select granted from emergency_consent_records
          where owner_ref = $1 order by recorded_at desc limit 1`,
        [OWNER],
      );
      assert.equal(rows[0].granted, false, "revocation records the withdrawn consent");
    });

    it("refuses to record consent on a revoked link", async () => {
      const { response } = await call("POST", `/api/emergency/family/links/${linkId}/consent`, {
        body: { ownerRef: OWNER, memberRef: MEMBER_REF },
      });
      assert.equal(response.statusCode, 409);
      assert.equal(jsonBody(response).code, "LINK_REVOKED");
    });

    it("refuses a revoke from a foreign owner with a 404 (§12)", async () => {
      const { response } = await call("POST", `/api/emergency/family/links/${linkId}/revoke`, {
        body: { ownerRef: OTHER_OWNER },
      });
      assert.equal(response.statusCode, 404);
      assert.equal(jsonBody(response).code, "NOT_FOUND");
    });
  });

  describe("deletion and scoping (§12)", () => {
    it("refuses to delete a link that belongs to someone else (§12)", async () => {
      const { response } = await call("DELETE", `/api/emergency/family/links/${linkId}?owner=${OTHER_OWNER}`);
      assert.equal(response.statusCode, 404);
      assert.equal(jsonBody(response).code, "NOT_FOUND");
    });

    it("removes an invite the owner owns", async () => {
      const { response } = await call("DELETE", `/api/emergency/family/links/${linkId}?owner=${OWNER}`);
      assert.equal(response.statusCode, 200);
      assert.equal(jsonBody(response).deleted, true);

      const { response: listResponse } = await call("GET", `/api/emergency/family/links?owner=${OWNER}`);
      assert.deepEqual(jsonBody(listResponse).links, []);
    });

    it("treats a malformed link id as not-on-this-account, never a 500", async () => {
      const { response } = await call("POST", "/api/emergency/family/links/not-a-uuid/consent", {
        body: { ownerRef: OWNER, memberRef: MEMBER_REF },
      });
      assert.equal(response.statusCode, 404);
      assert.equal(jsonBody(response).code, "NOT_FOUND");
    });
  });

  describe("the database CHECK backs the consent rule (§12)", () => {
    it("makes a linked row impossible without consent_at", async () => {
      await assert.rejects(
        () =>
          query(
            `insert into emergency_family_links (owner_ref, member_name, member_ref, status)
             values ($1, 'No Consent', $2, 'linked')`,
            [OWNER, MEMBER_REF],
          ),
        (error) => {
          // A CHECK violation (SQLSTATE 23514) names the constraint that stops it.
          assert.equal(error.code, "23514");
          assert.equal(error.detail?.constraint, "emergency_family_links_linked_requires_consent");
          return true;
        },
      );
    });
  });
});
