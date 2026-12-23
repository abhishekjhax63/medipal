/**
 * Medi Voice — the local emergency command fallback.
 *
 * §5 is explicit: emergency actions must not depend entirely on the availability
 * of the AI provider. So a small, deterministic, entirely on-device matcher
 * recognises clear emergency phrases in English, Hindi and Hinglish *before*
 * any network call is made. When it fires, the SOS screen opens immediately and
 * the assistant says so — whether or not Gemini can be reached.
 *
 * Design rules:
 *
 *  - **No false negatives on the obvious cases.** "Help me", "Mujhe madad
 *    chahiye", "Ambulance chahiye", "Mera accident ho gaya" and "Emergency
 *    contacts ko alert karo" are matched on a single strong phrase.
 *  - **No false positives on ordinary requests.** "Hospital dikhao", "Find a
 *    doctor" and "Blood chahiye" are *not* emergencies, so a weak phrase only
 *    fires when it is corroborated by a second weak phrase or an urgency word.
 *  - **No fabricated outcome.** The match only decides *which screen to open*.
 *    It never claims an alert was sent or an ambulance dispatched.
 *
 * This module is deliberately free of React and of the network, so it can be
 * unit-tested directly and can run when everything else is offline.
 */

import type { VoiceLanguage } from "@/voice/types";

export type EmergencyKind = "medical" | "accident" | "ambulance" | "contacts" | "help";

export type EmergencyIntent = {
  emergency: boolean;
  kind: EmergencyKind | null;
  /** The literal phrase that matched, shown in the transcript. */
  matched: string | null;
  /** The tool the assistant runs without consulting the model. */
  tool: "open_emergency_sos" | null;
  /** Confidence, for logging only. A clear phrase is 1. */
  score: number;
};

type Rule = {
  kind: EmergencyKind;
  /** One of these is enough on its own. */
  strong: string[];
  /** Needs corroboration — a second weak hit, or an urgency word. */
  weak: string[];
};

/**
 * Ordered by urgency: a medical emergency outranks an accident report, which
 * outranks a bare request for transport. The first rule that fires wins.
 */
const RULES: Rule[] = [
  {
    kind: "medical",
    strong: [
      "chest pain", "heart attack", "seene mein dard", "seene me dard", "chhati mein dard",
      "saans nahi", "saans nahin", "cannot breathe", "can't breathe", "cant breathe",
      "breathing problem", "saans phul", "dam ghut", "unconscious", "behosh", "बेहोश",
      "bleeding heavily", "khoon beh", "khoon ruk nahi", "severe bleeding", "stroke",
      "paralysis", "seizure", "mirgi", "fits aa", "overdose", "poison", "zeher",
      "suicide", "khatam karna", "jaan dena", "heart problem", "dil ka daura",
      "सीने में दर्द", "सांस नहीं", "खून बह", "दिल का दौरा",
    ],
    weak: ["bahut dard", "very bad pain", "severe pain", "unwell", "tabiyat kharab", "beemar"],
  },
  {
    kind: "accident",
    strong: [
      "accident", "durghatna", "takkar", "collision", "car crash", "bike crash", "road accident",
      "gaadi takra", "gaadi palat", "met with an accident", "hit by a", "fell down the stairs",
      "अक्सीडेंट", "दुर्घटना", "टक्कर", "गाड़ी पलट",
    ],
    weak: ["gir gaya", "fell down", "chot lag", "injured", "zakhm", "fracture", "haddi tut"],
  },
  {
    kind: "ambulance",
    strong: [
      "ambulance chahiye", "ambulance bulao", "call an ambulance", "need an ambulance",
      "send an ambulance", "ambulance", "एम्बुलेंस",
    ],
    weak: ["hospital le chalo", "hospital le jao", "take me to hospital", "urgent transport"],
  },
  {
    kind: "contacts",
    strong: [
      "contacts ko alert", "contact ko alert", "alert my contacts", "alert my family",
      "notify my family", "inform my family", "family ko batao", "family ko inform",
      "sabko batao", "ghar walon ko batao", "emergency contacts ko alert karo",
      "परिवार को बताओ", "संपर्कों को सूचित",
    ],
    weak: ["family ko", "contacts ko", "my family", "ghar walon"],
  },
  {
    kind: "help",
    strong: [
      "help me", "help me please", "i need help", "need help urgently", "emergency help",
      "medical emergency", "mujhe madad chahiye", "mujhe madad chahie", "madad chahiye",
      "bachao", "bacha lo", "sahayata chahiye", "urgent help", "help karo",
      "मदद चाहिए", "बचाओ", "मुझे मदद", "आपातकाल",
    ],
    weak: ["help", "madad", "emergency", "urgent", "jaldi", "abhi", "please help"],
  },
];

/** Words that, alongside a weak phrase, make the request time-critical. */
const URGENCY = [
  "now", "abhi", "jaldi", "turant", "fast", "quick", "urgent", "immediately", "सीधे", "तुरंत", "जल्दी",
];

/** Ordinary healthcare requests that must never be mistaken for an emergency. */
const NON_EMERGENCY = [
  "book an appointment", "appointment book", "find a hospital", "hospital dikhao", "hospitals near",
  "nearby hospital", "blood group", "blood bank", "find a doctor", "doctors near", "report",
  "diagnostic", "mri", "ct scan", "test book", "reviews", "opening hours", "timing",
];

function normalise(text: string): string {
  return text
    .toLowerCase()
    .replace(/[’']/g, "")
    // `\p{M}` (combining marks) must be kept, not stripped: every Devanagari
    // vowel sign is a mark, so dropping them would turn "खून बह" into "ख न बह"
    // and no Hindi phrase could ever match.
    .replace(/[^\p{L}\p{N}\p{M}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** The longest phrase from `phrases` that occurs in `haystack`, or `null`. */
function firstMatch(haystack: string, phrases: string[]): string | null {
  let best: string | null = null;
  for (const phrase of phrases) {
    if (haystack.includes(phrase) && (!best || phrase.length > best.length)) best = phrase;
  }
  return best;
}

const NO_MATCH: EmergencyIntent = Object.freeze({
  emergency: false,
  kind: null,
  matched: null,
  tool: null,
  score: 0,
});

/**
 * The whole matcher. Pure, synchronous and dependency-free so it can run on the
 * very first frame, before the app has talked to anything.
 */
export function detectEmergencyIntent(input: string): EmergencyIntent {
  if (typeof input !== "string") return NO_MATCH;
  const text = normalise(input);
  if (!text) return NO_MATCH;

  const strong = firstMatch(text, RULES.flatMap((rule) => rule.strong));
  if (strong) {
    // A strong phrase still loses to an explicit ordinary request only when it
    // is the generic word "help" inside something like "help me find a hospital".
    const rule = RULES.find((entry) => entry.strong.includes(strong));
    const isGenericHelp = strong === "help me" || strong === "help" || strong === "help karo";
    if (isGenericHelp && firstMatch(text, NON_EMERGENCY)) return NO_MATCH;
    return { emergency: true, kind: rule?.kind ?? "help", matched: strong, tool: "open_emergency_sos", score: 1 };
  }

  const weakHits: { kind: EmergencyKind; matched: string }[] = [];
  for (const rule of RULES) {
    const hit = firstMatch(text, rule.weak);
    if (hit) weakHits.push({ kind: rule.kind, matched: hit });
  }
  if (weakHits.length === 0) return NO_MATCH;

  const urgent = URGENCY.some((word) => text.includes(` ${word}`) || text.startsWith(`${word} `) || text === word);
  // One weak phrase fires only with an urgency word; two weak phrases corroborate
  // each other. Anything less is an ordinary request, not an emergency.
  if (!urgent && weakHits.length < 2) return NO_MATCH;
  if (firstMatch(text, NON_EMERGENCY) && !urgent) return NO_MATCH;

  const chosen = weakHits[0];
  return {
    emergency: true,
    kind: chosen.kind,
    matched: chosen.matched,
    tool: "open_emergency_sos",
    score: urgent ? 0.8 : 0.6,
  };
}

/**
 * The spoken reply for a local emergency match. It is honest to the letter: it
 * says what MEDIPAL is doing (opening the SOS screen) and never states that
 * anybody has been alerted or that an ambulance is on the way.
 */
export function emergencyReply(kind: EmergencyKind | null, language: VoiceLanguage): string {
  const opening: Record<VoiceLanguage, string> = {
    en: "I'm opening the emergency SOS screen now.",
    hi: "मैं अभी इमरजेंसी SOS स्क्रीन खोल रहा हूँ।",
    hinglish: "Main abhi emergency SOS screen khol raha hoon.",
  };
  const detail: Record<EmergencyKind, Record<VoiceLanguage, string>> = {
    medical: {
      en: " If this is a medical emergency, call 112 right now — your phone can dial even without the app.",
      hi: " अगर यह मेडिकल इमरजेंसी है तो तुरंत 112 पर कॉल करें — फ़ोन से कॉल हो सकता है।",
      hinglish: " Agar medical emergency hai to turant 112 par call karein — phone se call ho jayega.",
    },
    accident: {
      en: " If anyone is hurt, call 112 immediately. MEDIPAL will not contact anyone until you press SOS and confirm.",
      hi: " अगर कोई घायल है तो तुरंत 112 पर कॉल करें। SOS दबाकर पुष्टि करने तक MEDIPAL किसी को सूचित नहीं करेगा।",
      hinglish: " Agar koi ghaayal hai to turant 112 par call karein. Jab tak aap SOS dabaakar confirm nahi karte, MEDIPAL kisi ko alert nahi karega.",
    },
    ambulance: {
      en: " Press SOS to alert your saved contacts. I cannot confirm an ambulance — MEDIPAL has not booked one.",
      hi: " अपने सेव किए गए संपर्कों को सूचित करने के लिए SOS दबाएँ। मैं एम्बुलेंस की पुष्टि नहीं कर सकता — MEDIPAL ने कोई एम्बुलेंस बुक नहीं की है।",
      hinglish: " Apne saved contacts ko alert karne ke liye SOS dabayein. Main ambulance confirm nahi kar sakta — MEDIPAL ne koi ambulance book nahi ki hai.",
    },
    contacts: {
      en: " Press SOS and confirm to alert your emergency contacts. Nothing has been sent yet.",
      hi: " अपने इमरजेंसी संपर्कों को सूचित करने के लिए SOS दबाकर पुष्टि करें। अभी कुछ नहीं भेजा गया है।",
      hinglish: " Apne emergency contacts ko alert karne ke liye SOS dabaakar confirm karein. Abhi kuch bhi nahi bheja gaya hai.",
    },
    help: {
      en: " Press the SOS button to alert your emergency contacts. Call 112 for immediate help.",
      hi: " अपने इमरजेंसी संपर्कों को सूचित करने के लिए SOS बटन दबाएँ। तुरंत मदद के लिए 112 पर कॉल करें।",
      hinglish: " Apne emergency contacts ko alert karne ke liye SOS button dabayein. Turant madad ke liye 112 par call karein.",
    },
  };
  return opening[language] + (kind ? detail[kind][language] : detail.help[language]);
}
