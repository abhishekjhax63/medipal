/**
 * §3A–§3H / §15 — the Smart Emergency SOS HTTP surface.
 *
 * These tests drive `handleEmergencyRoute` with request/response doubles, so
 * routing, validation, scoping and the honesty contract can be checked without
 * opening a socket.
 *
 * The invariants this file exists to protect:
 *
 *   · A sensor trigger is NEVER stored as confirmed — only a manual press is.
 *   · A notification is NEVER reported as `sent` when no provider is
 *     configured; it is stored as `not_configured` and the contact count stays 0.
 *   · No payload ever claims help was dispatched.
 *   · A tracking link is expiring and revocable: resolving an incident retires
 *     its tokens, and a revoked or expired token is refused.
 *   · Personal rows are scoped by `owner_ref`; one owner can never read or
 *     delete another's.
 *
 * Every row created here carries a `TESTFIX` owner reference and is removed when
 * the run finishes. When `DATABASE_URL` is unset the whole suite is skipped with
 * an explicit reason rather than silently passing.
 */

import "./../helpers/env.mjs";

import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { handleEmergencyRoute } from "../../server/emergency.mjs";
import { sendError } from "../../server/http.mjs";
import { closePool, dbConfigured, query } from "../../server/db.mjs";
import { fakeRequest, fakeResponse, jsonBody, urlOf } from "../helpers/http.mjs";

const NO_DATABASE = "DATABASE_URL is not configured — the emergency suite needs a database.";

/** A unique, obviously-synthetic owner reference for this run. */
const OWNER = `TESTFIX-emergency-${randomUUID()}`;
const OTHER_OWNER = `TESTFIX-emergency-other-${randomUUID()}`;

/**
 * Drives one route the way `server/index.mjs` does. An `HttpError` is turned
 * into the JSON error response the client would receive.
 */
async function call(method, path, { body, remoteAddress } = {}) {
  const request = fakeRequest({ method, body, remoteAddress });
  const response = fakeResponse();
  try {
    const handled = await handleEmergencyRoute(request, response, urlOf(path));
    return { handled, response, error: null };
  } catch (error) {
    sendError(response, error);
    return { handled: true, response, error };
  }
}

/** Creates an incident and returns the parsed bundle. */
async function createIncident(payload, options = {}) {
  const { response } = await call("POST", "/api/emergency/incidents", {
    body: { ownerRef: OWNER, ...payload },
    ...options,
  });
  return { response, bundle: jsonBody(response) };
}

/** Removes every row this suite created. Idempotent. */
async function cleanup() {
  for (const owner of [OWNER, OTHER_OWNER]) {
    await query("delete from emergency_incidents where owner_ref = $1", [owner]);
    await query("delete from emergency_contacts where owner_ref = $1", [owner]);
    await query("delete from emergency_medical_profiles where owner_ref = $1", [owner]);
    await query("delete from emergency_audit_logs where actor = $1", [owner]);
  }
}

describe("emergency routes", { skip: dbConfigured ? false : NO_DATABASE }, () => {
  before(async () => {
    await cleanup();
  });

  after(async () => {
    await cleanup();
    await closePool();
  });

  describe("GET /api/emergency/info (§3D, §3E, §15)", () => {
    it("reports messaging as not_configured and never leaks a credential", async () => {
      const { response } = await call("GET", "/api/emergency/info");
      assert.equal(response.statusCode, 200);
      const body = jsonBody(response);
      assert.equal(body.messaging, "not_configured");
      assert.equal(body.messagingProvider, null);
      assert.ok(!/bearer|authorization|password/i.test(response.body));
    });

    it("publishes the countdown, the triggers and the emergency numbers", async () => {
      const { response } = await call("GET", "/api/emergency/info");
      const body = jsonBody(response);
      assert.equal(body.countdownSeconds, 30);
      assert.ok(body.triggers.includes("manual_button"));
      assert.ok(body.triggers.includes("shake_suspected"));
      assert.ok(body.triggers.includes("accident_suspected"));
      const numbers = body.emergencyNumbers.map((entry) => entry.number);
      assert.ok(numbers.includes("112"), "112 must always be present");
      assert.ok(numbers.includes("108"), "108 must always be present");
      assert.match(body.disclaimer, /not an emergency dispatch service/i);
    });
  });

  describe("contacts (§3A, §15)", () => {
    let contactId = null;

    it("starts with no contacts for a fresh owner", async () => {
      const { response } = await call("GET", `/api/emergency/contacts?owner=${OWNER}`);
      assert.equal(response.statusCode, 200);
      assert.deepEqual(jsonBody(response).contacts, []);
    });

    it("rejects a contact whose number is not dialable", async () => {
      const { response } = await call("POST", "/api/emergency/contacts", {
        body: { ownerRef: OWNER, fullName: "Not A Number", phone: "abc" },
      });
      assert.equal(response.statusCode, 400);
      assert.equal(jsonBody(response).code, "VALIDATION");
    });

    it("rejects a too-short owner reference", async () => {
      const { response } = await call("GET", "/api/emergency/contacts?owner=short");
      assert.equal(response.statusCode, 400);
      assert.equal(jsonBody(response).code, "VALIDATION");
    });

    it("creates a contact", async () => {
      const { response } = await call("POST", "/api/emergency/contacts", {
        body: { ownerRef: OWNER, fullName: "Test Contact", phone: "+919876543210", relation: "Sibling", priority: 1 },
      });
      assert.equal(response.statusCode, 201);
      const contact = jsonBody(response).contact;
      assert.equal(contact.fullName, "Test Contact");
      assert.equal(contact.notifyBySms, true);
      contactId = contact.id;
    });

    it("lists the contact back", async () => {
      const { response } = await call("GET", `/api/emergency/contacts?owner=${OWNER}`);
      const contacts = jsonBody(response).contacts;
      assert.equal(contacts.length, 1);
      assert.equal(contacts[0].id, contactId);
    });

    it("never exposes another owner's contacts (§15)", async () => {
      const { response } = await call("GET", `/api/emergency/contacts?owner=${OTHER_OWNER}`);
      assert.deepEqual(jsonBody(response).contacts, []);
    });

    it("refuses to delete a contact that belongs to someone else (§15)", async () => {
      const { response } = await call(
        "DELETE",
        `/api/emergency/contacts/${contactId}?owner=${OTHER_OWNER}`,
      );
      assert.equal(response.statusCode, 404);
      assert.equal(jsonBody(response).code, "NOT_FOUND");
    });
  });

  describe("medical profile (§3F)", () => {
    it("stores the profile and honours the per-field share switches", async () => {
      const { response } = await call("PUT", "/api/emergency/profile", {
        body: {
          ownerRef: OWNER,
          fullName: "Test Owner",
          bloodGroup: "O+",
          allergies: ["Penicillin"],
          conditions: ["Asthma"],
          shareFullName: true,
          shareBloodGroup: true,
          shareAllergies: true,
          shareConditions: false,
        },
      });
      assert.equal(response.statusCode, 200);
      const profile = jsonBody(response).profile;
      assert.equal(profile.bloodGroup, "O+");
      assert.equal(profile.shareFullName, true);
      assert.equal(profile.shareConditions, false);
    });

    it("rejects an unknown blood group", async () => {
      const { response } = await call("PUT", "/api/emergency/profile", {
        body: { ownerRef: OWNER, bloodGroup: "AB" },
      });
      assert.equal(response.statusCode, 400);
      assert.equal(jsonBody(response).code, "VALIDATION");
    });

    it("reads the profile back", async () => {
      const { response } = await call("GET", `/api/emergency/profile?owner=${OWNER}`);
      assert.equal(jsonBody(response).profile.fullName, "Test Owner");
    });
  });

  describe("incident creation (§3A, §3C, §3E, §15)", () => {
    it("stores a manual press as confirmed and issues an expiring tracking link", async () => {
      const { response, bundle } = await createIncident({
        trigger: "manual_button",
        platform: "web",
        location: { latitude: 25.5941, longitude: 85.1376, accuracyMeters: 20, source: "browser_geolocation" },
      });
      assert.equal(response.statusCode, 201);
      assert.equal(bundle.incident.trigger, "manual_button");
      assert.equal(bundle.incident.triggerConfidence, "confirmed");
      assert.equal(bundle.incident.status, "active");
      assert.match(bundle.incident.publicRef, /^EMG-/);
      assert.ok(bundle.trackingToken, "an active incident gets a tracking token");
      assert.ok(bundle.trackingUrl.includes(`/track/${bundle.trackingToken}`));
      assert.ok(bundle.trackingExpiresAt, "the link is expiring, never open-ended");
    });

    it("stores a shake trigger as suspected, never confirmed", async () => {
      const { bundle } = await createIncident({ trigger: "shake_suspected", platform: "web" });
      assert.equal(bundle.incident.triggerConfidence, "suspected");
    });

    it("stores an accident trigger as suspected and keeps the risk score", async () => {
      const { bundle } = await createIncident({ trigger: "accident_suspected", riskScore: 0.81 });
      assert.equal(bundle.incident.triggerConfidence, "suspected");
      assert.equal(bundle.incident.riskScore, 0.81);
    });

    it("never reports a notification as sent when no provider is configured (§3E)", async () => {
      const { bundle } = await createIncident({ trigger: "manual_button" });
      assert.equal(bundle.messagingConfigured, false);
      assert.equal(bundle.incident.contactsNotified, 0);
      assert.ok(bundle.notifications.length >= 1, "the chosen contact is recorded, not silently dropped");
      for (const note of bundle.notifications) {
        assert.equal(note.status, "not_configured");
        assert.equal(note.provider, null);
      }
      // "sent" must never appear as a status anywhere in the payload.
      assert.ok(!/"status":"sent"/.test(JSON.stringify(bundle)));
      // And no notification error may claim help was dispatched.
      for (const note of bundle.notifications) {
        assert.ok(!/\bdispatched\b/i.test(note.error ?? ""), "no dispatch claim");
      }
    });

    it("rejects an unknown trigger", async () => {
      const { response } = await createIncident({ trigger: "teleport" });
      assert.equal(response.statusCode, 400);
      assert.equal(jsonBody(response).code, "VALIDATION");
    });

    it("rejects a risk score outside 0…1", async () => {
      const { response } = await createIncident({ trigger: "accident_suspected", riskScore: 1.5 });
      assert.equal(response.statusCode, 400);
      assert.equal(jsonBody(response).code, "VALIDATION");
    });

    it("returns the original incident for a repeated idempotency key (§15)", async () => {
      const key = `TESTFIX-idem-${randomUUID()}`;
      const first = await createIncident({ trigger: "manual_button", idempotencyKey: key });
      const second = await createIncident({ trigger: "manual_button", idempotencyKey: key });

      assert.equal(first.response.statusCode, 201);
      assert.equal(second.response.statusCode, 200);
      assert.equal(second.bundle.duplicate, true);
      assert.equal(second.bundle.incident.publicRef, first.bundle.incident.publicRef);
    });
  });

  describe("location and tracking (§3E, §3G, §3H)", () => {
    let publicRef = null;
    let token = null;

    before(async () => {
      const { bundle } = await createIncident({
        trigger: "manual_button",
        location: { latitude: 25.5941, longitude: 85.1376, accuracyMeters: 12 },
      });
      publicRef = bundle.incident.publicRef;
      token = bundle.trackingToken;
    });

    it("returns a public view for a valid token", async () => {
      const { response } = await call("GET", `/api/emergency/track/${token}`);
      assert.equal(response.statusCode, 200);
      const body = jsonBody(response);
      assert.equal(body.publicRef, publicRef);
      assert.equal(body.status, "active");
      assert.equal(body.location.latitude, 25.5941);
      // The public view carries no contact data and no owner reference.
      assert.ok(!("ownerRef" in body));
      assert.ok(!/phone/i.test(response.body));
    });

    it("appends a newer location to the live incident", async () => {
      const { response } = await call("POST", `/api/emergency/incidents/${publicRef}/location`, {
        body: { ownerRef: OWNER, latitude: 25.6001, longitude: 85.1400, accuracyMeters: 8 },
      });
      assert.equal(response.statusCode, 200);

      const tracked = await call("GET", `/api/emergency/track/${token}`);
      assert.equal(jsonBody(tracked.response).location.latitude, 25.6001);
    });

    it("rejects a location with only a latitude", async () => {
      const { response } = await call("POST", `/api/emergency/incidents/${publicRef}/location`, {
        body: { ownerRef: OWNER, latitude: 25.6 },
      });
      assert.equal(response.statusCode, 400);
      assert.equal(jsonBody(response).code, "VALIDATION");
    });

    it("404s an unknown tracking token rather than inventing an incident", async () => {
      const { response } = await call("GET", `/api/emergency/track/${"x".repeat(24)}`);
      assert.equal(response.statusCode, 404);
      assert.equal(jsonBody(response).code, "TOKEN_NOT_FOUND");
    });
  });

  describe("resolution and revocation (§3E, §3G)", () => {
    let publicRef = null;
    let token = null;

    before(async () => {
      const { bundle } = await createIncident({ trigger: "manual_button" });
      publicRef = bundle.incident.publicRef;
      token = bundle.trackingToken;
    });

    it("resolves the incident and retires its tracking link", async () => {
      const { response } = await call("POST", `/api/emergency/incidents/${publicRef}/status`, {
        body: { ownerRef: OWNER, status: "resolved" },
      });
      assert.equal(response.statusCode, 200);
      const bundle = jsonBody(response);
      assert.equal(bundle.incident.status, "resolved");
      assert.equal(bundle.trackingToken, null, "a resolved incident keeps no live link");
      assert.equal(bundle.trackingUrl, null);
    });

    it("refuses the retired tracking link afterwards", async () => {
      const { response } = await call("GET", `/api/emergency/track/${token}`);
      assert.equal(response.statusCode, 410);
      assert.equal(jsonBody(response).code, "TOKEN_REVOKED");
    });

    it("treats a repeated resolution as a duplicate rather than an error", async () => {
      const { response } = await call("POST", `/api/emergency/incidents/${publicRef}/status`, {
        body: { ownerRef: OWNER, status: "resolved" },
      });
      assert.equal(response.statusCode, 200);
      assert.equal(jsonBody(response).duplicate, true);
    });

    it("refuses to resolve an incident owned by someone else (§15)", async () => {
      const { response } = await call("POST", `/api/emergency/incidents/${publicRef}/status`, {
        body: { ownerRef: OTHER_OWNER, status: "resolved" },
      });
      assert.equal(response.statusCode, 404);
      assert.equal(jsonBody(response).code, "NOT_FOUND");
    });
  });

  describe("history (§3A)", () => {
    it("lists this owner's incidents, newest first", async () => {
      const { response } = await call("GET", `/api/emergency/incidents?owner=${OWNER}&limit=50`);
      assert.equal(response.statusCode, 200);
      const incidents = jsonBody(response).incidents;
      assert.ok(incidents.length >= 5);
      const times = incidents.map((row) => Date.parse(row.activatedAt));
      assert.deepEqual([...times].sort((a, b) => b - a), times, "newest incident first");
    });

    it("never lists another owner's incidents (§15)", async () => {
      const { response } = await call("GET", `/api/emergency/incidents?owner=${OTHER_OWNER}`);
      assert.deepEqual(jsonBody(response).incidents, []);
    });
  });

  describe("rate limiting (§15)", () => {
    it("refuses a flood of incident submissions from one address", async () => {
      const flooder = "203.0.113.7";
      let limited = 0;
      for (let i = 0; i < 21; i += 1) {
        const { response } = await call("POST", "/api/emergency/incidents", {
          body: { ownerRef: OWNER, trigger: "manual_button" },
          remoteAddress: flooder,
        });
        if (response.statusCode === 429) limited += 1;
      }
      assert.equal(limited, 1, "the 21st request inside the window is rate-limited");
    });
  });
});
