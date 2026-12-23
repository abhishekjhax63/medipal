/**
 * Emergency Health ID — shared vocabulary (spec §11).
 *
 * The profile is what the USER typed about themselves; MEDIPAL never infers a
 * blood group, an allergy or a condition. Sharing is a capability, not a
 * setting: a share is scoped, time-boxed and revocable, and the server
 * re-checks all three on every read.
 */

export type HealthIdBloodGroup = "A+" | "A-" | "B+" | "B-" | "AB+" | "AB-" | "O+" | "O-";

export const HEALTH_ID_BLOOD_GROUPS: readonly HealthIdBloodGroup[] = [
  "A+",
  "A-",
  "B+",
  "B-",
  "AB+",
  "AB-",
  "O+",
  "O-",
];

/** Exactly which sections a rescuer may see. Anything not listed is withheld. */
export type HealthIdScopeKey =
  | "fullName"
  | "bloodGroup"
  | "dateOfBirth"
  | "allergies"
  | "conditions"
  | "medications"
  | "organDonor"
  | "notes";

export const HEALTH_ID_SCOPES: readonly HealthIdScopeKey[] = [
  "fullName",
  "bloodGroup",
  "dateOfBirth",
  "allergies",
  "conditions",
  "medications",
  "organDonor",
  "notes",
];

export const HEALTH_ID_SCOPE_LABEL: Record<HealthIdScopeKey, string> = {
  fullName: "Full name",
  bloodGroup: "Blood group",
  dateOfBirth: "Date of birth",
  allergies: "Allergies",
  conditions: "Existing conditions",
  medications: "Current medications",
  organDonor: "Organ donor",
  notes: "Notes",
};

export type HealthIdContact = {
  readonly name: string;
  readonly phone: string;
  readonly relation: string | null;
};

export type HealthIdProfile = {
  readonly fullName: string | null;
  readonly bloodGroup: HealthIdBloodGroup | null;
  readonly dateOfBirth: string | null;
  readonly allergies: readonly string[];
  readonly conditions: readonly string[];
  readonly medications: readonly string[];
  readonly contacts: readonly HealthIdContact[];
  readonly organDonor: boolean;
  readonly notes: string | null;
  readonly shareByDefault: boolean;
  readonly updatedAt?: string;
};

export type HealthIdShareStatus = "active" | "expired" | "revoked";

export type HealthIdShare = {
  readonly id: string;
  readonly label: string | null;
  readonly scope: Partial<Record<HealthIdScopeKey, boolean>>;
  readonly includeContacts: boolean;
  readonly expiresAt: string;
  readonly revokedAt: string | null;
  readonly accessCount: number;
  readonly lastAccessedAt: string | null;
  readonly createdAt: string;
  readonly status: HealthIdShareStatus;
};

/** A share as the public page reads it: each withheld field is `null`. */
export type HealthIdPublicProfile = {
  readonly fullName: string | null;
  readonly bloodGroup: string | null;
  readonly dateOfBirth: string | null;
  readonly allergies: readonly string[] | null;
  readonly conditions: readonly string[] | null;
  readonly medications: readonly string[] | null;
  readonly organDonor: boolean | null;
  readonly notes: string | null;
  readonly contacts: readonly HealthIdContact[] | null;
};

export type HealthIdPublicShare = {
  readonly profile: HealthIdPublicProfile;
  readonly scope: Partial<Record<HealthIdScopeKey, boolean>>;
  readonly includeContacts: boolean;
  readonly expiresAt: string;
  readonly sharedBy: string;
  readonly notice: string;
};

export type HealthIdStatus = {
  readonly configured: boolean;
  readonly bloodGroups: readonly HealthIdBloodGroup[];
  readonly scopes: readonly HealthIdScopeKey[];
  readonly policy: string;
};

/** Share lifetimes offered in the UI, in minutes. */
export const HEALTH_ID_SHARE_LIFETIMES = [
  { minutes: 60, label: "1 hour" },
  { minutes: 24 * 60, label: "24 hours" },
  { minutes: 7 * 24 * 60, label: "7 days" },
] as const;

/**
 * The QR a rescuer scans. It encodes the public share URL, so scanning it opens
 * the scoped view — the QR never contains the full profile on its own.
 */
export function healthIdQrPayload(url: string, label?: string | null): string {
  const text = [`MEDIPAL · EMERGENCY HEALTH ID`, url];
  if (label) text.push(`Holder: ${label}`);
  text.push("Scan to view the sections the owner chose to share.");
  return text.join("\n");
}

/** Absolutises the server-returned share URL so a phone camera can open it. */
export function absoluteShareUrl(url: string): string {
  if (/^https?:\/\//i.test(url)) return url;
  if (typeof window === "undefined") return url;
  return `${window.location.origin}${url.startsWith("/") ? "" : "/"}${url}`;
}
