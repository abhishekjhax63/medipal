/**
 * §3 / §5–§8 / §11 — the Smart Hospital & Bed Finder, the AI scanning tools and
 * the Emergency Health ID HTTP surfaces.
 *
 * These tests drive `handleBedsRoute`, `handleScanRoute` and `handleHealthIdRoute`
 * with request/response doubles, so routing, validation, scoping and the honesty
 * contract can be checked without opening a socket.
 *
 * The invariants this file exists to protect:
 *
 *   · A facility with nothing reported is served with `availability: null` and
 *     `confirmByPhone: true` — MEDIPAL never invents a bed count.
 *   · A count is only ever stored against a *named, verified* provider, and an
 *     impossible figure (more free than total, or negative) is rejected.
 *   · The scan tools never invent an extraction: with no AI configured the route
 *     refuses with `AI_NOT_CONFIGURED` rather than returning an empty result.
 *   · A Health ID share is scoped, time-boxed and revocable, and a field the
 *     owner did not select comes back as `null` — never as a leaked value.
 *
 * The database-backed cases carry a `TESTFIX` owner reference and are removed
 * when the run finishes. When `DATABASE_URL` is unset the whole data suite is
 * skipped with an explicit reason rather than silently passing.
 */

import "./../helpers/env.mjs";

import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { handleBedsRoute } from "../../server/beds.mjs";
import { handleScanRoute } from "../../server/scan.mjs";
import { handleHealthIdRoute } from "../../server/health-id.mjs";
import { sendError } from "../../server/http.mjs";
import { closePool, dbConfigured, query } from "../../server/db.mjs";
import { config } from "../../server/env.mjs";
import { fakeRequest, fakeResponse, jsonBody, urlOf } from "../helpers/http.mjs";

const NO_DATABASE = "DATABASE_URL is not configured — the healthcare data suite needs a database.";

/** Unique, obviously-synthetic owner references for this run. */
const OWNER = `TESTFIX-health-${randomUUID()}`;
const OTHER_OWNER = `TESTFIX-health-other-${randomUUID()}`;

const ADMIN_KEY = config.blood.adminKey;
const admin = { "x-medipal-admin-key": ADMIN_KEY };

/**
 * Drives one route the way `server/app.mjs` does, falling through the three
 * modules in order. An `HttpError` becomes the JSON error response the client
 * would receive.
 */
async function call(method, path, { body, headers = {}, remoteAddress } = {}) {
  const request = fakeRequest({ method, body, headers, remoteAddress });
  const response = fakeResponse();
  const url = urlOf(path);
  try {
    let handled = await handleBedsRoute(request, response, url);
    if (!handled) handled = await handleScanRoute(request, response, url);
    if (!handled) handled = await handleHealthIdRoute(request, response, url);
    return { handled, response, error: null };
  } catch (error) {
    sendError(response, error);
    return { handled: true, response, error };
  }
}

/** Removes every row this suite created. Idempotent. */
async function cleanup() {
  await query(
    `delete from emergency_health_id_shares
      where profile_id in (select id from emergency_health_profiles where owner_ref = $1)`,
    [OWNER],
  );
  await query("delete from emergency_health_profiles where owner_ref = $1", [OWNER]);
  await query("delete from hospital_bed_providers where owner_ref = $1", [OWNER]);
}

describe("healthcare status surfaces (§3, §5, §11)", () => {
  it("publishes the bed categories, the directory source and its honesty policy", async () => {
    const { response } = await call("GET", "/api/beds/status");
    assert.equal(response.statusCode, 200);
    const body = jsonBody(response);
    assert.equal(typeof body.configured, "boolean");
    assert.ok(body.categories.includes("icu"), "ICU must be a reportable category");
    assert.ok(body.attribution.text, "the OpenStreetMap attribution must be published");
    assert.match(body.policy, /never invents availability/i);
  });

  it("lists the facility kinds the bed finder understands", async () => {
    const { response } = await call("GET", "/api/beds/kinds");
    assert.equal(response.statusCode, 200);
    const body = jsonBody(response);
    assert.ok(Array.isArray(body.facilityKinds) && body.facilityKinds.length > 0);
    assert.ok(body.categories.includes("oxygen"));
  });

  it("describes the four AI scanning tools and their attachment limits", async () => {
    const { response } = await call("GET", "/api/scan/status");
    assert.equal(response.statusCode, 200);
    const body = jsonBody(response);
    assert.deepEqual(body.kinds, ["medicine", "prescription", "report", "skin"]);
    assert.equal(body.accepts.maxImages, 5);
    assert.ok(body.accepts.documents.includes("application/pdf"));
    assert.match(body.policy, /no scan is a diagnosis/i);
  });

  it("publishes the eight Health ID blood groups and its sharing policy", async () => {
    const { response } = await call("GET", "/api/health-id/status");
    assert.equal(response.statusCode, 200);
    const body = jsonBody(response);
    assert.equal(body.bloodGroups.length, 8);
    assert.ok(!body.bloodGroups.includes("AB"), "a bare AB is not a valid blood group");
    assert.match(body.policy, /re-checks on every read/i);
  });

  it("returns false for a path no healthcare module owns", async () => {
    const { handled } = await call("GET", "/api/not-a-real-route");
    assert.equal(handled, false);
  });
});

describe("AI scanning never guesses (§5–§8)", () => {
  it("refuses a scan with AI_NOT_CONFIGURED rather than returning an empty extraction", async () => {
    const { response } = await call("POST", "/api/scan/medicine", {
      body: { attachments: [{ kind: "image", mimeType: "image/jpeg", dataUrl: "data:image/jpeg;base64,AAAA" }] },
    });
    assert.equal(response.statusCode, 503);
    const body = jsonBody(response);
    assert.equal(body.code, "AI_NOT_CONFIGURED");
    // No structured result may ever be fabricated when the model is unreachable.
    assert.equal("extraction" in body, false);
  });

  it("does not handle an unknown scanning kind", async () => {
    const { handled } = await call("POST", "/api/scan/teleport", { body: { attachments: [] } });
    assert.equal(handled, false);
  });
});

describe("healthcare data routes (§3, §11)", { skip: dbConfigured ? false : NO_DATABASE }, () => {
  after(async () => {
    await cleanup();
    await closePool();
  });

  describe("Smart Hospital & Bed Finder (§3)", () => {
    let providerRef = null;

    it("refuses the provider console without the platform-admin key", async () => {
      const { response } = await call("GET", "/api/beds/providers");
      assert.equal(response.statusCode, 401);
      assert.equal(jsonBody(response).code, "UNAUTHENTICATED");
    });

    it("registers a facility that reports nothing, and says call-to-confirm", async () => {
      const created = await call("POST", "/api/beds/providers", {
        headers: admin,
        body: {
          ownerRef: OWNER,
          facilityName: "TEST FIXTURE Bed Hospital",
          facilityType: "hospital",
          city: "Patna",
          state: "Bihar",
        },
      });
      assert.equal(created.response.statusCode, 201);
      providerRef = jsonBody(created.response).provider.reference;
      assert.match(providerRef, /^HBP-/);

      const read = await call("GET", `/api/beds/availability?provider=${providerRef}`);
      assert.equal(read.response.statusCode, 200);
      const body = jsonBody(read.response);
      assert.deepEqual(body.beds, [], "no beds have been reported, so none are shown");
      assert.equal(body.confirmByPhone, true);
      assert.equal(body.provider.verificationStatus, "unverified");
      assert.match(body.guidance, /will not guess a number it does not have/i);
    });

    it("issues a reporting token only after the facility is verified", async () => {
      const before = await call("POST", `/api/beds/providers/${providerRef}/token`, { headers: admin });
      assert.equal(before.response.statusCode, 409);
      assert.equal(jsonBody(before.response).code, "NOT_VERIFIED");

      const verify = await call("PUT", `/api/beds/providers/${providerRef}`, {
        headers: admin,
        body: { verificationStatus: "verified", verifiedBy: "TESTFIX" },
      });
      assert.equal(verify.response.statusCode, 200);
      assert.equal(jsonBody(verify.response).provider.verificationStatus, "verified");

      const token = await call("POST", `/api/beds/providers/${providerRef}/token`, { headers: admin });
      assert.equal(token.response.statusCode, 201);
      assert.ok(jsonBody(token.response).token, "a verified facility can be issued a token");
    });

    it("stores a named report and stops asking the caller to confirm by phone", async () => {
      const report = await call("PUT", "/api/beds/availability", {
        headers: admin,
        body: {
          providerRef,
          reportedBy: "TESTFIX Duty Officer",
          reports: [{ category: "icu", bedsTotal: 12, bedsAvailable: 4, oxygenSupported: true }],
        },
      });
      assert.equal(report.response.statusCode, 200);
      const body = jsonBody(report.response);
      assert.equal(body.confirmByPhone, false);
      assert.equal(body.beds[0].category, "icu");
      assert.equal(body.beds[0].bedsAvailable, 4);
      assert.equal(body.beds[0].source, "admin_console");

      const read = await call("GET", `/api/beds/availability?provider=${providerRef}`);
      const avail = jsonBody(read.response);
      assert.equal(avail.beds.length, 1);
      assert.equal(avail.confirmByPhone, false);
    });

    it("rejects an unknown category and a negative count", async () => {
      const badCategory = await call("PUT", "/api/beds/availability", {
        headers: admin,
        body: { providerRef, reports: [{ category: "suite", bedsAvailable: 1 }] },
      });
      assert.equal(badCategory.response.statusCode, 400);
      assert.equal(jsonBody(badCategory.response).code, "VALIDATION");

      const negative = await call("PUT", "/api/beds/availability", {
        headers: admin,
        body: { providerRef, reports: [{ category: "general", bedsAvailable: -1 }] },
      });
      assert.equal(negative.response.statusCode, 400);
      assert.equal(jsonBody(negative.response).code, "VALIDATION");
    });

    it("rejects an impossible count — more free beds than the total", async () => {
      const { response } = await call("PUT", "/api/beds/availability", {
        headers: admin,
        body: { providerRef, reports: [{ category: "maternity", bedsTotal: 5, bedsAvailable: 9 }] },
      });
      // The schema check rejects it; the route must surface the failure rather
      // than silently saving an impossible figure.
      assert.ok(response.statusCode >= 400, `expected a rejection, got ${response.statusCode}`);
    });
  });

  describe("Emergency Health ID (§11)", () => {
    let shareToken = null;
    let shareId = null;

    it("refuses a share link before the profile is saved", async () => {
      const { response } = await call("POST", "/api/health-id/shares", {
        body: { ownerRef: OWNER, scope: { bloodGroup: true } },
      });
      assert.equal(response.statusCode, 409);
      assert.equal(jsonBody(response).code, "PROFILE_REQUIRED");
    });

    it("saves exactly what the user typed and rejects an unknown blood group", async () => {
      const bad = await call("PUT", "/api/health-id/profile", {
        body: { ownerRef: OWNER, bloodGroup: "AB" },
      });
      assert.equal(bad.response.statusCode, 400);
      assert.equal(jsonBody(bad.response).code, "VALIDATION");

      const ok = await call("PUT", "/api/health-id/profile", {
        body: {
          ownerRef: OWNER,
          fullName: "TESTFIX Holder",
          bloodGroup: "O+",
          allergies: ["Penicillin"],
          conditions: ["Asthma"],
          contacts: [{ name: "Kin", phone: "+919876543210", relation: "Sibling" }],
        },
      });
      assert.equal(ok.response.statusCode, 200);
      const profile = jsonBody(ok.response).profile;
      assert.equal(profile.bloodGroup, "O+");
      assert.deepEqual(profile.allergies, ["Penicillin"]);
      assert.equal(profile.contacts[0].phone, "+919876543210");
    });

    it("creates a scoped share that withholds every unselected field", async () => {
      const created = await call("POST", "/api/health-id/shares", {
        body: {
          ownerRef: OWNER,
          scope: { bloodGroup: true },
          includeContacts: false,
          label: "TESTFIX share",
          expiresInMinutes: 60,
        },
      });
      assert.equal(created.response.statusCode, 201);
      const body = jsonBody(created.response);
      shareToken = body.token;
      shareId = body.share.id;
      assert.equal(body.share.status, "active");
      assert.ok(body.url.includes(`/health-id/${shareToken}`), "the URL carries the share token");
      assert.match(body.notice, /only the sections you selected/i);

      const read = await call("GET", `/api/health-id/share/${shareToken}`);
      assert.equal(read.response.statusCode, 200);
      const pub = jsonBody(read.response);
      assert.equal(pub.profile.bloodGroup, "O+", "the selected field is shown");
      assert.equal(pub.profile.fullName, null, "an unselected field is withheld");
      assert.equal(pub.profile.allergies, null);
      assert.equal(pub.profile.contacts, null);
      assert.match(pub.notice, /not a medical record/i);
    });

    it("raises a too-short link lifetime up to the 15-minute floor", async () => {
      const created = await call("POST", "/api/health-id/shares", {
        body: { ownerRef: OWNER, scope: { fullName: true }, expiresInMinutes: 1 },
      });
      assert.equal(created.response.statusCode, 201);
      const minutes =
        (new Date(jsonBody(created.response).share.expiresAt).getTime() - Date.now()) / 60_000;
      assert.ok(minutes > 14 && minutes <= 16, `expected ~15 minutes, got ${minutes}`);
    });

    it("revokes a share and then refuses it with 410", async () => {
      const revoke = await call("DELETE", `/api/health-id/shares/${shareId}?ownerRef=${OWNER}`);
      assert.equal(revoke.response.statusCode, 200);
      assert.equal(jsonBody(revoke.response).revoked, shareId);

      const read = await call("GET", `/api/health-id/share/${shareToken}`);
      assert.equal(read.response.statusCode, 410);
      assert.equal(jsonBody(read.response).code, "SHARE_REVOKED");
    });

    it("404s an unknown share token rather than inventing a profile", async () => {
      const { response } = await call("GET", `/api/health-id/share/${"a".repeat(24)}`);
      assert.equal(response.statusCode, 404);
      assert.equal(jsonBody(response).code, "NOT_FOUND");
    });

    it("never returns a profile for a different owner (§11)", async () => {
      const { response } = await call("GET", `/api/health-id/profile?ownerRef=${OTHER_OWNER}`);
      assert.equal(response.statusCode, 200);
      assert.equal(jsonBody(response).profile, null);
    });
  });
});
