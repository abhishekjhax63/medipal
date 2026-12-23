/**
 * §5 — the local emergency command fallback.
 *
 * §5 is explicit that emergency actions must not depend entirely on the AI
 * provider. `detectEmergencyIntent` is the deterministic, on-device matcher that
 * runs *before* any network call, in English, Hindi and Hinglish.
 *
 * This file protects the two failure modes that matter:
 *
 *   1. **No false negatives.** A clear plea for help — "Help me", "Mujhe madad
 *      chahiye", "Ambulance chahiye", "Mera accident ho gaya" — must fire on its
 *      own, with no model and no network involved.
 *   2. **No false positives.** An ordinary healthcare request — "Hospital
 *      dikhao", "Find a doctor", "Blood group O negative chahiye", "MRI kahan
 *      hota hai" — must never open the SOS screen.
 *
 * It also pins the honesty of the spoken reply: it may say the SOS screen is
 * opening, and it may never claim an alert was sent or an ambulance dispatched.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { detectEmergencyIntent, emergencyReply } from "../../src/voice/emergencyIntent.ts";

const fires = (text) => {
  const intent = detectEmergencyIntent(text);
  assert.equal(intent.emergency, true, `expected an emergency match for: ${text}`);
  assert.equal(intent.tool, "open_emergency_sos");
  assert.equal(typeof intent.matched, "string");
  return intent;
};

const quiet = (text) => {
  const intent = detectEmergencyIntent(text);
  assert.equal(intent.emergency, false, `expected no emergency match for: ${text}`);
  assert.equal(intent.tool, null);
  return intent;
};

describe("emergency phrases fire without any network (§5)", () => {
  describe("English", () => {
    for (const phrase of [
      "Help me",
      "help me please",
      "I need help",
      "Emergency help",
      "Medical emergency",
      "Call an ambulance",
      "I need an ambulance",
      "I met with an accident",
      "There has been a road accident",
    ]) {
      it(`recognises "${phrase}"`, () => fires(phrase));
    }
  });

  describe("Hinglish", () => {
    for (const phrase of [
      "Mujhe madad chahiye",
      "Madad chahiye",
      "Bachao",
      "Ambulance chahiye",
      "Ambulance bulao",
      "Mera accident ho gaya",
      "Gaadi takra gayi",
      "Mere family ko batao",
      "Emergency contacts ko alert karo",
      "Seene mein dard ho raha hai",
    ]) {
      it(`recognises "${phrase}"`, () => fires(phrase));
    }
  });

  describe("Hindi (Devanagari)", () => {
    for (const phrase of ["मुझे मदद चाहिए", "बचाओ", "एम्बुलेंस", "सीने में दर्द", "खून बह रहा है"]) {
      it(`recognises "${phrase}"`, () => fires(phrase));
    }
  });

  it("accepts a phrased request with punctuation and extra spacing", () => {
    fires("Mujhe madad chahiye!!!");
    fires("  emergency   help  ");
  });

  it("places a medical emergency above a request for transport", () => {
    assert.equal(detectEmergencyIntent("seene mein dard, ambulance bulao").kind, "medical");
    assert.equal(detectEmergencyIntent("ambulance bulao").kind, "ambulance");
  });

  it("uses the existing authorised SOS tool, never a private path", () => {
    assert.equal(detectEmergencyIntent("Help me").tool, "open_emergency_sos");
  });
});

describe("ordinary requests are never escalated (§5)", () => {
  for (const phrase of [
    "Hospital dikhao",
    "Mere aas paas hospital dikhao",
    "Find a hospital near me",
    "Find a doctor",
    "Book an appointment",
    "Mujhe O negative blood chahiye",
    "Blood group check karna hai",
    "Blood bank kahan hai",
    "MRI kahan hota hai",
    "CT scan ka test book karna hai",
    "Diagnostic centre dikhao",
    "Mera report kholo",
    "Opening hours kya hain",
    "Reviews dikhao",
  ]) {
    it(`does not escalate "${phrase}"`, () => quiet(phrase));
  }

  it("does not escalate a generic request for help with a task", () => {
    quiet("Help me find a hospital");
    quiet("help me book an appointment");
  });

  it("does not fire on empty or non-text input", () => {
    quiet("");
    quiet("   ");
    quiet("kya haal hai");
    assert.equal(detectEmergencyIntent(undefined).emergency, false);
    assert.equal(detectEmergencyIntent(null).emergency, false);
  });

  it("needs corroboration before escalating a mild symptom", () => {
    // "unwell" alone is a weak phrase — a doctor's question, not a 112 call.
    quiet("I am feeling unwell");
    // The same weak phrase with urgency, or alongside a second weak signal, does fire.
    fires("I am feeling unwell, please help me now");
  });

  it("honours urgency words in all three languages", () => {
    fires("madad karo abhi");
    fires("jaldi ambulance");
    fires("मदद चाहिए तुरंत");
  });

  it("talks about the same subjects without a model, and without side effects", () => {
    // Calling the matcher twice must be pure — nothing is dispatched, nothing is
    // stored, and the second call sees no residue from the first.
    const first = detectEmergencyIntent("Help me");
    const second = detectEmergencyIntent("Help me");
    assert.deepEqual(first, second);
    // And a request that does not match leaves the tool unset.
    assert.equal(detectEmergencyIntent("hospital dikhao").tool, null);
  });
});

describe("the spoken emergency reply is honest (§5)", () => {
  for (const language of ["en", "hi", "hinglish"]) {
    it(`never claims help was dispatched or anyone was alerted (${language})`, () => {
      for (const kind of ["medical", "accident", "ambulance", "contacts", "help", null]) {
        const reply = emergencyReply(kind, language);
        assert.ok(reply.trim().length > 0);
        assert.ok(!/\bdispatched\b/i.test(reply), "no dispatch claim");
        assert.ok(!/\bhelp is (on the way|coming|arriving)\b/i.test(reply), "no false reassurance");
        assert.ok(
          !/\bambulance (is )?(on the way|coming|arriving)\b/i.test(reply),
          "no false reassurance about an ambulance",
        );
        assert.ok(!/\bi (have|'ve) (alerted|notified|sent)\b/i.test(reply), "no first-person 'I sent it' claim");
        assert.ok(
          !/\b(your|the) contacts have been (alerted|notified)\b/i.test(reply),
          "no claim that contacts were reached",
        );
        assert.ok(!/हो गया|भेज दिया|पहुँच गया/.test(reply), "no claim in Hindi either");
      }
    });
  }

  it("always tells the user MEDIPAL is opening the SOS screen", () => {
    assert.match(emergencyReply("help", "en"), /SOS/);
    assert.match(emergencyReply("help", "hi"), /SOS/);
    assert.match(emergencyReply("help", "hinglish"), /SOS/);
  });

  it("points at the real emergency number rather than staying in the chat", () => {
    assert.match(emergencyReply("medical", "en"), /112/);
    assert.match(emergencyReply(null, "hinglish"), /112/);
  });
});
