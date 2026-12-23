/**
 * Smart Hospital & Bed Finder — shared vocabulary (§3).
 *
 * A facility in this list is a *real place* from OpenStreetMap. Its bed counts
 * appear ONLY when the facility itself reported them: `availability` is then a
 * non-empty list, and when it is empty the app must show "not reported — call to
 * confirm". A bed count is therefore never inferred from the map.
 */

import type { Facility, FacilityAttribution } from "@/services/facilities/types";

export type BedCategory =
  | "icu"
  | "general"
  | "oxygen"
  | "emergency"
  | "pediatric"
  | "maternity"
  | "isolation"
  | "nicu";

export const BED_CATEGORIES: readonly BedCategory[] = [
  "icu",
  "general",
  "oxygen",
  "emergency",
  "pediatric",
  "maternity",
  "isolation",
  "nicu",
];

export const BED_CATEGORY_LABEL: Record<BedCategory, string> = {
  icu: "ICU",
  general: "General ward",
  oxygen: "Oxygen-supported",
  emergency: "Emergency",
  pediatric: "Paediatric",
  maternity: "Maternity",
  isolation: "Isolation",
  nicu: "NICU",
};

/** How recently a count was reported. `unknown` means it carried no timestamp. */
export type BedFreshness = "live" | "recent" | "stale" | "outdated" | "unknown";

export type BedAvailability = {
  readonly category: BedCategory;
  /** `null` means the facility did not state a total — not that it is zero. */
  readonly bedsTotal: number | null;
  /** `null` means the facility did not say how many are free. */
  readonly bedsAvailable: number | null;
  readonly oxygenSupported: boolean;
  readonly ventilatorSupported: boolean;
  readonly note: string | null;
  readonly source: "provider_dashboard" | "admin_console";
  readonly reportedBy: string | null;
  readonly reportedAt: string;
  readonly freshness: BedFreshness;
  readonly ageMinutes: number | null;
};

export type BedFacility = Facility & {
  /** Non-empty only when the facility reported counts. Otherwise `null`. */
  readonly availability: readonly BedAvailability[] | null;
  readonly availabilityProviderRef: string | null;
  readonly availabilityStatus: "reported" | "not_reported" | "not_configured";
  /** The specification's explicit fallback: call the hospital to confirm. */
  readonly confirmByPhone: boolean;
};

export type BedSearchResponse = {
  readonly origin: { readonly latitude: number; readonly longitude: number; readonly formatted: string | null } | null;
  readonly areaLabel: string | null;
  readonly facilities: readonly BedFacility[];
  readonly totalMatching: number;
  readonly radiusMeters: number;
  readonly category: BedCategory | null;
  readonly availabilityConfigured: boolean;
  readonly availabilityPolicy: string;
  readonly attribution: FacilityAttribution;
  readonly sources: { readonly geocoder: string; readonly directory: string };
  readonly fetchedAt: string;
};

export type BedProvider = {
  readonly reference: string;
  readonly facilityName: string;
  readonly facilityType: string;
  readonly registrationNumber: string | null;
  readonly address: string | null;
  readonly city: string | null;
  readonly district: string | null;
  readonly state: string | null;
  readonly postalCode: string | null;
  readonly latitude: number | null;
  readonly longitude: number | null;
  readonly contactPhone: string | null;
  readonly emergencyPhone: string | null;
  readonly website: string | null;
  readonly verificationStatus: "unverified" | "pending" | "verified" | "suspended";
  readonly verifiedAt: string | null;
  readonly verifiedBy: string | null;
  readonly hasProviderToken: boolean;
  readonly notes: string | null;
};

export type BedAvailabilityResponse = {
  readonly provider: BedProvider;
  readonly beds: readonly BedAvailability[];
  readonly reportedCategories: number;
  readonly confirmByPhone: boolean;
  readonly guidance: string;
};

export type BedFinderStatus = {
  readonly configured: boolean;
  readonly categories: readonly BedCategory[];
  readonly attribution: FacilityAttribution;
  readonly policy: string;
};

/** `ICU · 4 of 12 free · reported 12 min ago`, or the honest alternative. */
export function summariseBedAvailability(entry: BedAvailability): string {
  const parts: string[] = [BED_CATEGORY_LABEL[entry.category]];
  if (entry.bedsAvailable !== null && entry.bedsTotal !== null) {
    parts.push(`${entry.bedsAvailable} of ${entry.bedsTotal} free`);
  } else if (entry.bedsAvailable !== null) {
    parts.push(`${entry.bedsAvailable} free`);
  } else if (entry.bedsTotal !== null) {
    parts.push(`${entry.bedsTotal} beds — free count not reported`);
  } else {
    parts.push("count not reported");
  }
  if (entry.ageMinutes !== null) parts.push(`reported ${entry.ageMinutes} min ago`);
  return parts.join(" · ");
}

export const BED_FRESHNESS_LABEL: Record<BedFreshness, string> = {
  live: "Reported within the hour",
  recent: "Reported today",
  stale: "Reported a while ago",
  outdated: "Reported over 12 hours ago",
  unknown: "Report time not recorded",
};
