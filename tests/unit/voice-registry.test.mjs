/**
 * Medi Voice — the Voice Action Registry parity invariant.
 *
 * §3 requires a *centralised* registry that connects the assistant to real
 * application behaviour. There are deliberately two halves of it:
 *
 *   · `server/voice/tools.mjs` — what the model is *allowed to ask for*.
 *   · `src/voice/manifest.ts` — the client's copy of that same vocabulary.
 *
 * The handlers live in `src/voice/registry.ts` and are keyed by the client
 * names. If the two lists ever drift, a tool could be advertised to the model
 * with no implementation — or a route allow-listed on one side only. This file
 * fails the moment that happens, which is the entire point of it.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  BLOOD_GROUPS,
  SENSITIVE_TOOLS,
  VOICE_ROUTES,
  VOICE_TOOLS,
  VOICE_TOOL_NAMES,
} from "../../server/voice/tools.mjs";
import {
  VOICE_ACTION_NAMES,
  VOICE_BLOOD_GROUPS,
  VOICE_PATHS,
  VOICE_SENSITIVE_TOOLS,
} from "../../src/voice/manifest.ts";

describe("voice registry parity (server ↔ client)", () => {
  it("implements exactly the tools the model can request", () => {
    assert.deepEqual([...VOICE_ACTION_NAMES], [...VOICE_TOOL_NAMES]);
  });

  it("keeps the tool order identical, so the model's most salient tool stays first", () => {
    assert.deepEqual([...VOICE_ACTION_NAMES], VOICE_TOOLS.map((entry) => entry.function.name));
    assert.equal(VOICE_ACTION_NAMES[0], "open_emergency_sos", "the emergency tool is presented first");
  });

  it("allows exactly the routes the server sanctions", () => {
    assert.deepEqual([...VOICE_PATHS], [...VOICE_ROUTES]);
  });

  it("agrees on the blood groups", () => {
    assert.deepEqual([...VOICE_BLOOD_GROUPS], [...BLOOD_GROUPS]);
  });

  it("agrees on which tools require a confirmation", () => {
    assert.deepEqual([...VOICE_SENSITIVE_TOOLS].sort(), [...SENSITIVE_TOOLS].sort());
  });

  describe("navigation can never escape the app", () => {
    it("every route is an in-app path, never an external origin", () => {
      for (const route of VOICE_ROUTES) {
        assert.equal(typeof route, "string");
        assert.ok(route.startsWith("/"), `${route} must be an in-app path`);
        assert.ok(!route.startsWith("//"), `${route} must not be protocol-relative`);
        assert.ok(!/^[a-z]+:/i.test(route), `${route} must not carry a scheme`);
      }
    });

    it("declares navigate_to_page.path as a closed enum of those routes", () => {
      const navigate = VOICE_TOOLS.find((entry) => entry.function.name === "navigate_to_page");
      assert.ok(navigate, "navigate_to_page must exist");
      assert.deepEqual(navigate.function.parameters.properties.path.enum, [...VOICE_ROUTES]);
    });

    it("never lets the model pass an unexpected argument", () => {
      for (const entry of VOICE_TOOLS) {
        assert.equal(entry.type, "function");
        assert.equal(entry.function.parameters.type, "object");
        assert.equal(
          entry.function.parameters.additionalProperties,
          false,
          `${entry.function.name} must reject unknown arguments`,
        );
      }
    });
  });

  describe("sensitive actions are gated", () => {
    it("lists only tools that actually exist", () => {
      for (const name of SENSITIVE_TOOLS) {
        assert.ok(VOICE_TOOL_NAMES.has(name), `${name} is sensitive but is not a real tool`);
      }
    });

    it("treats anything that contacts a person or changes protection as sensitive", () => {
      for (const name of [
        "share_emergency_location",
        "start_emergency_monitoring",
        "stop_emergency_monitoring",
        "create_blood_request",
        "request_appointment",
        "manage_emergency_contacts",
      ]) {
        assert.ok(SENSITIVE_TOOLS.has(name), `${name} must require a confirmation`);
      }
    });
  });
});
