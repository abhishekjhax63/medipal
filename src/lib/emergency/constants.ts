/**
 * Presentation constants for the Smart Emergency SOS module.
 *
 * The dial numbers are a client-side fallback so calling always works even when
 * the reference endpoint is unreachable. They mirror the rows seeded by the
 * Ambulance migration and the server's `FALLBACK_EMERGENCY_NUMBERS`. MEDIPAL
 * places no call itself — these are plain `tel:` links the user's phone dials.
 */

import type {
  EmergencyTrigger,
  FamilyLinkStatus,
  HealthLockerCategory,
  NotificationStatus,
  TriggerConfidence,
} from "@/services/emergency/types";

export const EMERGENCY_DIAL_NUMBERS = [
  { label: "National emergency", number: "112" },
  { label: "Ambulance", number: "108" },
] as const;

export const TRIGGER_LABELS: Record<EmergencyTrigger, string> = {
  manual_button: "SOS button",
  shake_suspected: "Possible shake",
  accident_suspected: "Possible accident",
  demo: "Demo rehearsal",
};

export const CONFIDENCE_LABELS: Record<TriggerConfidence, string> = {
  confirmed: "You confirmed this",
  suspected: "Possible — not confirmed",
  simulated: "Simulated (demo only)",
};

export const NOTIFICATION_STATUS_LABELS: Record<NotificationStatus, string> = {
  queued: "Queued",
  sent: "Sent to provider",
  failed: "Failed",
  not_configured: "No messaging provider",
  skipped: "Skipped",
};

export const NOTIFICATION_STATUS_TONE: Record<NotificationStatus, "ok" | "warn" | "muted" | "danger"> = {
  queued: "warn",
  sent: "ok",
  failed: "danger",
  not_configured: "muted",
  skipped: "muted",
};

export const INCIDENT_STATUS_LABELS: Record<string, string> = {
  countdown: "Countdown",
  active: "Active",
  resolved: "Resolved",
  cancelled: "Cancelled",
  false_alarm: "False alarm",
};

// ---- §12 Family Safety links ------------------------------------------------

export const FAMILY_STATUS_LABELS: Record<FamilyLinkStatus, string> = {
  invited: "Invited — waiting for their consent",
  linked: "Linked — they consented",
  revoked: "Revoked — no longer sharing",
};

export const FAMILY_STATUS_TONE: Record<FamilyLinkStatus, "ok" | "warn" | "muted"> = {
  invited: "warn",
  linked: "ok",
  revoked: "muted",
};

// ---- §11 Digital Health Locker ----------------------------------------------

export const LOCKER_CATEGORY_LABELS: Record<HealthLockerCategory, string> = {
  prescription: "Prescription",
  lab_report: "Lab report",
  imaging: "Imaging / scan",
  vaccination: "Vaccination",
  discharge_summary: "Discharge summary",
  insurance: "Insurance",
  other: "Other",
};

export const LOCKER_CATEGORIES: HealthLockerCategory[] = [
  "prescription",
  "lab_report",
  "imaging",
  "vaccination",
  "discharge_summary",
  "insurance",
  "other",
];
