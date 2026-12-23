/** Shared types for the MEDIPAL Smart Emergency SOS module. */

export type EmergencyTrigger =
  | "manual_button"
  | "shake_suspected"
  | "accident_suspected"
  | "demo";

export type TriggerConfidence = "confirmed" | "suspected" | "simulated";
export type EmergencyPlatform = "web" | "android" | "demo";

export type IncidentStatus = "countdown" | "active" | "resolved" | "cancelled" | "false_alarm";

export type NotificationStatus = "queued" | "sent" | "failed" | "not_configured" | "skipped";

export type EmergencyNumber = {
  id: string;
  label: string;
  number: string;
  scope: string;
  url: string | null;
  notes: string;
};

export type EmergencySource = {
  id: string;
  name: string;
  source_type: string;
  provider: string;
  url: string | null;
  verification_status: string;
  notes: string;
};

export type EmergencyInfo = {
  /** `configured` only when a real messaging provider is attached. */
  messaging: "configured" | "not_configured";
  messagingProvider: string | null;
  countdownSeconds: number;
  trackingTtlMinutes: number;
  triggers: EmergencyTrigger[];
  platforms: EmergencyPlatform[];
  bloodGroups: string[];
  emergencyNumbers: EmergencyNumber[];
  sources: EmergencySource[];
  disclaimer: string;
};

export type EmergencyContact = {
  id: string;
  fullName: string;
  phone: string;
  relation: string | null;
  priority: number;
  notifyBySms: boolean;
  createdAt?: string;
};

export type EmergencyMedicalProfile = {
  fullName: string | null;
  bloodGroup: string | null;
  allergies: string[];
  conditions: string[];
  medications: string[];
  notes: string | null;
  shareFullName: boolean;
  shareBloodGroup: boolean;
  shareAllergies: boolean;
  shareConditions: boolean;
  shareMedications: boolean;
  shareNotes: boolean;
  updatedAt?: string;
};

export type SharedMedicalSnapshot = {
  fullName?: string;
  bloodGroup?: string;
  allergies?: string[];
  conditions?: string[];
  medications?: string[];
  notes?: string;
};

export type EmergencyLocation = {
  latitude: number;
  longitude: number;
  accuracyMeters: number | null;
  source: "browser_geolocation" | "device_gps" | "last_known" | "manual";
  label: string | null;
};

export type EmergencyIncident = {
  id: string;
  publicRef: string;
  status: IncidentStatus;
  trigger: EmergencyTrigger;
  triggerConfidence: TriggerConfidence;
  platform: EmergencyPlatform;
  riskScore: number | null;
  sharedMedicalSnapshot: SharedMedicalSnapshot | null;
  notes: string | null;
  contactsNotified: number;
  activatedAt: string;
  resolvedAt: string | null;
  cancelledAt: string | null;
  updatedAt: string;
};

export type EmergencyNotification = {
  id: string;
  contactLabel: string;
  channel: string;
  destination: string;
  status: NotificationStatus;
  provider: string | null;
  trackingUrl: string | null;
  attemptCount: number;
  lastAttemptAt: string | null;
  error: string | null;
  createdAt: string;
};

export type IncidentBundle = {
  duplicate: boolean;
  incident: EmergencyIncident;
  notifications: EmergencyNotification[];
  trackingToken: string | null;
  trackingUrl: string | null;
  trackingExpiresAt: string | null;
  messagingConfigured: boolean;
};

export type TrackingView = {
  publicRef: string;
  status: IncidentStatus;
  trigger: EmergencyTrigger;
  triggerConfidence: TriggerConfidence;
  platform: EmergencyPlatform;
  sharedMedical: SharedMedicalSnapshot | null;
  contactsNotified: number;
  activatedAt: string;
  resolvedAt: string | null;
  updatedAt: string;
  location: {
    latitude: number;
    longitude: number;
    accuracyMeters: number | null;
    capturedAt: string;
  } | null;
  trackingExpiresAt: string;
};

// ---- §12 Family Safety links ------------------------------------------------

export type FamilyLinkStatus = "invited" | "linked" | "revoked";

export type FamilyLink = {
  id: string;
  memberName: string;
  memberPhone: string | null;
  memberRef: string | null;
  status: FamilyLinkStatus;
  consentAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type FamilyInviteInput = {
  ownerRef: string;
  memberName: string;
  memberPhone?: string | null;
  memberRef?: string | null;
};

// ---- §11 Digital Health Locker ----------------------------------------------

export type HealthLockerCategory =
  | "prescription"
  | "lab_report"
  | "imaging"
  | "vaccination"
  | "discharge_summary"
  | "insurance"
  | "other";

export type HealthLockerDocument = {
  id: string;
  title: string;
  category: HealthLockerCategory;
  documentType: string | null;
  issuedOn: string | null;
  provider: string | null;
  notes: string | null;
  /** Whether an opaque encrypted payload is attached. The payload itself is never returned. */
  hasEncryptedPayload: boolean;
  createdAt: string;
  updatedAt: string;
};

export type HealthLockerInput = {
  ownerRef: string;
  title: string;
  category: HealthLockerCategory;
  documentType?: string | null;
  issuedOn?: string | null;
  provider?: string | null;
  notes?: string | null;
  encryptedPayload?: string | null;
};

/** Owner-scoped settings persisted in the browser. */
export type EmergencySettings = {
  monitoringEnabled: boolean;
  shakeSensitivity: number; // 1 (least sensitive) … 10 (most sensitive)
  accidentSensitivity: number; // 1 … 10
  countdownSeconds: number;
  alarmEnabled: boolean;
  vibrationEnabled: boolean;
  autoShareMedical: boolean;
  autoShareLocation: boolean;
};
