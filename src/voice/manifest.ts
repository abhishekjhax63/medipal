/**
 * Medi Voice — the shared vocabulary, mirrored from the server.
 *
 * `server/voice/tools.mjs` is the source of truth for what the model may ask
 * for; this file is the client's copy of that vocabulary. It is deliberately
 * dependency-free — no service clients, no React, no `import.meta.env` — so
 * `tests/unit/voice-registry.test.mjs` can import it directly and prove the two
 * lists have not drifted apart.
 *
 * The handlers that *use* these names live in `src/voice/registry.ts`.
 */

/** Mirrors `VOICE_ROUTES`. The only paths the assistant may navigate to. */
export const VOICE_PATHS = [
  "/",
  "/sos",
  "/sos/contacts",
  "/sos/profile",
  "/sos/history",
  "/sos/family",
  "/sos/locker",
  "/blood-bank",
  "/blood-bank/live",
  "/ai-doctor",
  "/e-upchar",
  "/e-upchar/hospitals",
  "/e-upchar/appointments",
  "/e-upchar/reports",
  "/e-upchar/prescription",
  "/ambulance",
  "/ambulance/book",
  "/scan",
  "/hospital-beds",
  "/doctors",
  "/health-id",
  "/about",
  "/reviews",
  "/contact",
] as const;

/** Mirrors `BLOOD_GROUPS`, in the order the Blood Bank module presents them. */
export const VOICE_BLOOD_GROUPS = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"] as const;

/**
 * Mirrors `SENSITIVE_TOOLS`. Duplicated deliberately: the client must not trust
 * the transport for its own confirmation gate. If the two ever disagree, the
 * test fails.
 */
export const VOICE_SENSITIVE_TOOLS = [
  "share_emergency_location",
  "start_emergency_monitoring",
  "stop_emergency_monitoring",
  "create_blood_request",
  "request_appointment",
  "manage_emergency_contacts",
] as const;

/** Every tool this client can execute, in the server's order. */
export const VOICE_ACTION_NAMES = [
  "open_emergency_sos",
  "share_emergency_location",
  "start_emergency_monitoring",
  "stop_emergency_monitoring",
  "navigate_to_page",
  "go_home",
  "go_back",
  "find_nearby_hospitals",
  "search_blood_donors",
  "search_blood_banks",
  "create_blood_request",
  "search_diagnostic_tests",
  "find_doctors",
  "request_appointment",
  "open_ai_doctor",
  "open_medical_reports",
  "manage_emergency_contacts",
  "open_family_dashboard",
  "read_notifications",
  "change_language",
  "find_hospital_beds",
  "open_ai_scanner",
  "open_emergency_health_id",
] as const;

export type VoiceActionName = (typeof VOICE_ACTION_NAMES)[number];
