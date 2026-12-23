/**
 * MEDIPAL · Smart Emergency SOS · application-wide state.
 *
 * This provider is the single place that knows how an SOS becomes an incident.
 * It enforces the honesty rules the rest of the module relies on:
 *
 *  - It never claims an alert was delivered. The outcome of a trigger carries the
 *    server's per-notification statuses; when the network is down the incident is
 *    queued and reported as `queued`, never as `sent`.
 *  - It never hides a failure. A queued-but-unsent alert, an absent messaging
 *    provider and a denied permission are all surfaced through state.
 *  - It never fakes monitoring. Motion detection is only active while the page is
 *    open and the user has switched it on.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { emergencyApi, familyApi, lockerApi, currentPosition, type CreateIncidentInput } from "@/services/emergency/api";
import {
  cacheContacts,
  cacheProfile,
  enqueueIncident,
  getCachedContacts,
  getCachedProfile,
  getLastLocation,
  getOwnerRef,
  getSettings,
  isDemoMode,
  newIdempotencyKey,
  readQueue,
  removeFromQueue,
  saveLastLocation,
  saveSettings,
  setDemoMode as persistDemoMode,
} from "@/services/emergency/storage";
import { useMotionMonitoring, type UseMotionMonitoringResult } from "@/hooks/emergency/useMotionMonitoring";
import type {
  EmergencyContact,
  EmergencyIncident,
  EmergencyInfo,
  EmergencyLocation,
  EmergencyMedicalProfile,
  EmergencySettings,
  EmergencyTrigger,
  FamilyInviteInput,
  FamilyLink,
  HealthLockerDocument,
  HealthLockerInput,
  IncidentBundle,
} from "@/services/emergency/types";

export type SosOutcome = {
  ok: boolean;
  /** The alert could not be delivered and is waiting to be retried. */
  queued: boolean;
  /** A second press with the same key returned the original incident. */
  duplicate: boolean;
  bundle: IncidentBundle | null;
  error: string | null;
};

export type CountdownReason = "shake" | "accident" | "manual" | null;

export type CountdownState = {
  active: boolean;
  secondsLeft: number;
  totalSeconds: number;
  reason: CountdownReason;
  riskScore: number | null;
  trigger: EmergencyTrigger | null;
  /** Set when the countdown was interrupted by a failure to send. */
  error: string | null;
};

type EmergencyContextValue = {
  ownerRef: string;
  info: EmergencyInfo | null;
  infoError: string | null;
  loadingInfo: boolean;
  messagingConfigured: boolean;

  settings: EmergencySettings;
  updateSettings: (patch: Partial<EmergencySettings>) => void;
  demoMode: boolean;
  setDemoMode: (enabled: boolean) => void;

  contacts: EmergencyContact[];
  contactsSource: "server" | "cache" | "none";
  contactsError: string | null;
  refreshContacts: () => Promise<void>;
  saveContact: (input: {
    id?: string;
    fullName: string;
    phone: string;
    relation?: string | null;
    priority?: number;
    notifyBySms?: boolean;
  }) => Promise<EmergencyContact>;
  deleteContact: (id: string) => Promise<void>;

  profile: EmergencyMedicalProfile | null;
  profileSource: "server" | "cache" | "none";
  refreshProfile: () => Promise<void>;
  saveProfile: (input: EmergencyMedicalProfile) => Promise<EmergencyMedicalProfile>;

  familyLinks: FamilyLink[];
  familySource: "server" | "none";
  familyError: string | null;
  refreshFamilyLinks: () => Promise<void>;
  inviteFamilyMember: (input: Omit<FamilyInviteInput, "ownerRef">) => Promise<FamilyLink>;
  recordFamilyConsent: (id: string, memberRef: string) => Promise<FamilyLink>;
  revokeFamilyLink: (id: string) => Promise<FamilyLink>;
  removeFamilyLink: (id: string) => Promise<void>;

  lockerDocuments: HealthLockerDocument[];
  lockerSource: "server" | "none";
  lockerError: string | null;
  refreshLocker: () => Promise<void>;
  saveLockerDocument: (
    input: Omit<HealthLockerInput, "ownerRef"> & { id?: string },
  ) => Promise<HealthLockerDocument>;
  deleteLockerDocument: (id: string) => Promise<void>;

  incidents: EmergencyIncident[];
  incidentsError: string | null;
  refreshIncidents: () => Promise<void>;

  activeIncident: IncidentBundle | null;
  dismissActiveIncident: () => void;
  resolveIncident: (status: "resolved" | "cancelled" | "false_alarm") => Promise<void>;

  triggerSos: (input?: { trigger?: EmergencyTrigger; riskScore?: number | null; notes?: string | null }) => Promise<SosOutcome>;
  /** The outcome of the most recent trigger, for the UI to report honestly. */
  lastOutcome: SosOutcome | null;
  clearLastOutcome: () => void;
  pendingQueueCount: number;
  flushQueue: () => Promise<void>;

  captureLocation: (options?: PositionOptions) => Promise<EmergencyLocation | null>;
  lastLocation: EmergencyLocation | null;

  monitoring: UseMotionMonitoringResult;

  countdown: CountdownState;
  beginCountdown: (input: { reason: Exclude<CountdownReason, null>; trigger: EmergencyTrigger; riskScore?: number | null }) => void;
  cancelCountdown: () => void;
  confirmCountdown: () => Promise<void>;
};

const EmergencyContext = createContext<EmergencyContextValue | null>(null);

const EMPTY_COUNTDOWN: CountdownState = {
  active: false,
  secondsLeft: 0,
  totalSeconds: 0,
  reason: null,
  riskScore: null,
  trigger: null,
  error: null,
};

export function EmergencyProvider({ children }: { children: ReactNode }) {
  const ownerRef = useMemo(() => getOwnerRef(), []);

  const [info, setInfo] = useState<EmergencyInfo | null>(null);
  const [infoError, setInfoError] = useState<string | null>(null);
  const [loadingInfo, setLoadingInfo] = useState(true);

  const [settings, setSettings] = useState<EmergencySettings>(() => getSettings());
  const [demoMode, setDemoModeState] = useState<boolean>(() => isDemoMode());

  const [contacts, setContacts] = useState<EmergencyContact[]>(() => getCachedContacts());
  const [contactsSource, setContactsSource] = useState<"server" | "cache" | "none">("none");
  const [contactsError, setContactsError] = useState<string | null>(null);

  const [profile, setProfile] = useState<EmergencyMedicalProfile | null>(() => getCachedProfile());
  const [profileSource, setProfileSource] = useState<"server" | "cache" | "none">("none");

  const [familyLinks, setFamilyLinks] = useState<FamilyLink[]>([]);
  const [familySource, setFamilySource] = useState<"server" | "none">("none");
  const [familyError, setFamilyError] = useState<string | null>(null);

  const [lockerDocuments, setLockerDocuments] = useState<HealthLockerDocument[]>([]);
  const [lockerSource, setLockerSource] = useState<"server" | "none">("none");
  const [lockerError, setLockerError] = useState<string | null>(null);

  const [incidents, setIncidents] = useState<EmergencyIncident[]>([]);
  const [incidentsError, setIncidentsError] = useState<string | null>(null);

  const [activeIncident, setActiveIncident] = useState<IncidentBundle | null>(null);
  const [lastOutcome, setLastOutcome] = useState<SosOutcome | null>(null);
  const [pendingQueueCount, setPendingQueueCount] = useState(() => readQueue().length);
  const [lastLocation, setLastLocation] = useState<EmergencyLocation | null>(() => {
    const cached = getLastLocation();
    return cached ? { ...cached, source: "last_known", label: null } : null;
  });

  const [countdown, setCountdown] = useState<CountdownState>(EMPTY_COUNTDOWN);

  const triggerRef = useRef<EmergencyTrigger>("manual_button");
  const riskRef = useRef<number | null>(null);

  // ---- reference data -------------------------------------------------------
  useEffect(() => {
    let cancelled = false;
    emergencyApi
      .info()
      .then((data) => {
        if (!cancelled) {
          setInfo(data);
          setInfoError(null);
        }
      })
      .catch((error: Error) => {
        if (!cancelled) setInfoError(error.message);
      })
      .finally(() => {
        if (!cancelled) setLoadingInfo(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // ---- contacts -------------------------------------------------------------
  const refreshContacts = useCallback(async () => {
    try {
      const { contacts: fresh } = await emergencyApi.listContacts(ownerRef);
      setContacts(fresh);
      cacheContacts(fresh);
      setContactsSource("server");
      setContactsError(null);
    } catch (error) {
      const cached = getCachedContacts();
      setContacts(cached);
      setContactsSource(cached.length > 0 ? "cache" : "none");
      setContactsError((error as Error).message);
    }
  }, [ownerRef]);

  const saveContact = useCallback<EmergencyContextValue["saveContact"]>(
    async (input) => {
      const { contact } = await emergencyApi.saveContact({
        ownerRef,
        id: input.id,
        fullName: input.fullName,
        phone: input.phone,
        relation: input.relation ?? null,
        priority: input.priority ?? 100,
        notifyBySms: input.notifyBySms ?? true,
      });
      await refreshContacts();
      return contact;
    },
    [ownerRef, refreshContacts],
  );

  const deleteContact = useCallback(
    async (id: string) => {
      await emergencyApi.deleteContact(id, ownerRef);
      await refreshContacts();
    },
    [ownerRef, refreshContacts],
  );

  // ---- profile --------------------------------------------------------------
  const refreshProfile = useCallback(async () => {
    try {
      const { profile: fresh } = await emergencyApi.getProfile(ownerRef);
      setProfile(fresh);
      cacheProfile(fresh);
      setProfileSource(fresh ? "server" : "none");
    } catch {
      const cached = getCachedProfile();
      setProfile(cached);
      setProfileSource(cached ? "cache" : "none");
    }
  }, [ownerRef]);

  const saveProfile = useCallback<EmergencyContextValue["saveProfile"]>(
    async (input) => {
      const { profile: saved } = await emergencyApi.saveProfile({ ...input, ownerRef });
      setProfile(saved);
      cacheProfile(saved);
      setProfileSource("server");
      return saved;
    },
    [ownerRef],
  );

  // ---- family safety links (§12) -------------------------------------------
  const refreshFamilyLinks = useCallback(async () => {
    try {
      const { links } = await familyApi.list(ownerRef);
      setFamilyLinks(links);
      setFamilySource("server");
      setFamilyError(null);
    } catch (error) {
      setFamilyError((error as Error).message);
    }
  }, [ownerRef]);

  const inviteFamilyMember = useCallback<EmergencyContextValue["inviteFamilyMember"]>(
    async (input) => {
      const { link } = await familyApi.invite({ ownerRef, ...input });
      await refreshFamilyLinks();
      return link;
    },
    [ownerRef, refreshFamilyLinks],
  );

  const recordFamilyConsent = useCallback<EmergencyContextValue["recordFamilyConsent"]>(
    async (id, memberRef) => {
      const { link } = await familyApi.recordConsent(id, ownerRef, memberRef);
      await refreshFamilyLinks();
      return link;
    },
    [ownerRef, refreshFamilyLinks],
  );

  const revokeFamilyLink = useCallback<EmergencyContextValue["revokeFamilyLink"]>(
    async (id) => {
      const { link } = await familyApi.revoke(id, ownerRef);
      await refreshFamilyLinks();
      return link;
    },
    [ownerRef, refreshFamilyLinks],
  );

  const removeFamilyLink = useCallback(
    async (id: string) => {
      await familyApi.remove(id, ownerRef);
      await refreshFamilyLinks();
    },
    [ownerRef, refreshFamilyLinks],
  );

  // ---- digital health locker (§11) -----------------------------------------
  const refreshLocker = useCallback(async () => {
    try {
      const { documents } = await lockerApi.list(ownerRef);
      setLockerDocuments(documents);
      setLockerSource("server");
      setLockerError(null);
    } catch (error) {
      setLockerError((error as Error).message);
    }
  }, [ownerRef]);

  const saveLockerDocument = useCallback<EmergencyContextValue["saveLockerDocument"]>(
    async ({ id, ...fields }) => {
      const { document } = id
        ? await lockerApi.update(id, { ownerRef, ...fields })
        : await lockerApi.create({ ownerRef, ...fields });
      await refreshLocker();
      return document;
    },
    [ownerRef, refreshLocker],
  );

  const deleteLockerDocument = useCallback(
    async (id: string) => {
      await lockerApi.remove(id, ownerRef);
      await refreshLocker();
    },
    [ownerRef, refreshLocker],
  );

  // ---- incidents ------------------------------------------------------------
  const refreshIncidents = useCallback(async () => {
    try {
      const { incidents: list } = await emergencyApi.listIncidents(ownerRef, 30);
      setIncidents(list);
      setIncidentsError(null);
    } catch (error) {
      setIncidentsError((error as Error).message);
    }
  }, [ownerRef]);

  useEffect(() => {
    void refreshContacts();
    void refreshProfile();
    void refreshFamilyLinks();
    void refreshLocker();
    void refreshIncidents();
  }, [refreshContacts, refreshProfile, refreshFamilyLinks, refreshLocker, refreshIncidents]);

  // ---- location -------------------------------------------------------------
  const captureLocation = useCallback<EmergencyContextValue["captureLocation"]>(async (options) => {
    try {
      const position = await currentPosition(options);
      const location: EmergencyLocation = {
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
        accuracyMeters: Number.isFinite(position.coords.accuracy) ? Math.round(position.coords.accuracy) : null,
        source: "browser_geolocation",
        label: null,
      };
      setLastLocation(location);
      saveLastLocation({
        latitude: location.latitude,
        longitude: location.longitude,
        accuracyMeters: location.accuracyMeters,
        capturedAt: new Date().toISOString(),
      });
      return location;
    } catch {
      return lastLocation;
    }
  }, [lastLocation]);

  // ---- trigger --------------------------------------------------------------
  const buildPayload = useCallback(
    async (
      input: { trigger?: EmergencyTrigger; riskScore?: number | null; notes?: string | null },
      idempotencyKey: string,
    ): Promise<CreateIncidentInput> => {
      const trigger = input.trigger ?? "manual_button";
      const location = settings.autoShareLocation ? await captureLocation() : lastLocation;
      const platform: EmergencyIncident["platform"] = demoMode ? "demo" : "web";
      return {
        ownerRef,
        trigger,
        platform,
        idempotencyKey,
        riskScore: input.riskScore ?? null,
        notes: input.notes ?? null,
        shareMedical: settings.autoShareMedical,
        location: location
          ? {
              latitude: location.latitude,
              longitude: location.longitude,
              accuracyMeters: location.accuracyMeters,
              source: location.source === "device_gps" ? "device_gps" : location.source,
              label: location.label,
            }
          : null,
      };
    },
    [ownerRef, settings.autoShareLocation, settings.autoShareMedical, demoMode, captureLocation, lastLocation],
  );

  const triggerSos = useCallback<EmergencyContextValue["triggerSos"]>(
    async (input = {}) => {
      const finish = (outcome: SosOutcome): SosOutcome => {
        setLastOutcome(outcome);
        return outcome;
      };
      const idempotencyKey = newIdempotencyKey();
      const payload = await buildPayload(input, idempotencyKey);

      // Demo mode never contacts anyone: it is a rehearsal against sample data.
      if (demoMode) {
        const now = new Date().toISOString();
        const demoBundle: IncidentBundle = {
          duplicate: false,
          incident: {
            id: `demo_${idempotencyKey}`,
            publicRef: "EMG-DEMO-00000",
            status: "resolved",
            trigger: "demo",
            triggerConfidence: "simulated",
            platform: "demo",
            riskScore: input.riskScore ?? null,
            sharedMedicalSnapshot: null,
            notes: "Demo rehearsal — no real alert was sent.",
            contactsNotified: 0,
            activatedAt: now,
            resolvedAt: now,
            cancelledAt: null,
            updatedAt: now,
          },
          notifications: [],
          trackingToken: null,
          trackingUrl: null,
          trackingExpiresAt: null,
          messagingConfigured: false,
        };
        return finish({ ok: true, queued: false, duplicate: false, bundle: demoBundle, error: null });
      }

      const offline = typeof navigator !== "undefined" && navigator.onLine === false;
      if (offline) {
        enqueueIncident({
          idempotencyKey,
          payload: payload as unknown as Record<string, unknown>,
          queuedAt: new Date().toISOString(),
          reason: "offline",
        });
        setPendingQueueCount(readQueue().length);
        return finish({
          ok: false,
          queued: true,
          duplicate: false,
          bundle: null,
          error:
            "You are offline, so your alert is saved on this device and will be sent the moment the connection returns. Call 112 now — your phone can still dial.",
        });
      }

      try {
        const bundle = await emergencyApi.createIncident(payload);
        setActiveIncident(bundle);
        void refreshIncidents();
        return finish({ ok: true, queued: false, duplicate: bundle.duplicate, bundle, error: null });
      } catch {
        // One honest retry, then queue. Never report a queued alert as delivered.
        try {
          const bundle = await emergencyApi.createIncident(payload);
          setActiveIncident(bundle);
          void refreshIncidents();
          return finish({ ok: true, queued: false, duplicate: bundle.duplicate, bundle, error: null });
        } catch (secondError) {
          enqueueIncident({
            idempotencyKey,
            payload: payload as unknown as Record<string, unknown>,
            queuedAt: new Date().toISOString(),
            reason: (secondError as Error).message,
          });
          setPendingQueueCount(readQueue().length);
          return finish({
            ok: false,
            queued: true,
            duplicate: false,
            bundle: null,
            error: `Your alert could not be sent (${(secondError as Error).message}). It is saved on this device and will be retried automatically. Call 112 now.`,
          });
        }
      }
    },
    [buildPayload, demoMode, refreshIncidents],
  );

  const flushQueue = useCallback(async () => {
    const queue = readQueue();
    if (queue.length === 0) return;
    for (const entry of queue) {
      try {
        const bundle = await emergencyApi.createIncident(entry.payload as unknown as CreateIncidentInput);
        removeFromQueue(entry.idempotencyKey);
        setActiveIncident(bundle);
      } catch {
        // Leave it queued; a later attempt will try again.
      }
    }
    setPendingQueueCount(readQueue().length);
    void refreshIncidents();
  }, [refreshIncidents]);

  useEffect(() => {
    const onOnline = () => void flushQueue();
    window.addEventListener("online", onOnline);
    if (typeof navigator !== "undefined" && navigator.onLine) void flushQueue();
    return () => window.removeEventListener("online", onOnline);
  }, [flushQueue]);

  const resolveIncident = useCallback<EmergencyContextValue["resolveIncident"]>(
    async (status) => {
      if (!activeIncident) return;
      try {
        const bundle = await emergencyApi.updateIncidentStatus(activeIncident.incident.publicRef, ownerRef, status);
        setActiveIncident(bundle);
        void refreshIncidents();
      } catch {
        setActiveIncident((current) =>
          current
            ? {
                ...current,
                incident: {
                  ...current.incident,
                  status: status === "resolved" ? "resolved" : status === "cancelled" ? "cancelled" : "false_alarm",
                  resolvedAt: status === "resolved" ? new Date().toISOString() : current.incident.resolvedAt,
                },
              }
            : current,
        );
      }
    },
    [activeIncident, ownerRef, refreshIncidents],
  );

  const dismissActiveIncident = useCallback(() => setActiveIncident(null), []);

  // ---- countdown ------------------------------------------------------------
  const beginCountdown = useCallback<EmergencyContextValue["beginCountdown"]>(
    ({ reason, trigger, riskScore = null }) => {
      triggerRef.current = trigger;
      riskRef.current = riskScore;
      const total = info?.countdownSeconds ?? settings.countdownSeconds ?? 30;
      setCountdown({
        active: true,
        secondsLeft: total,
        totalSeconds: total,
        reason,
        riskScore,
        trigger,
        error: null,
      });
    },
    [info, settings.countdownSeconds],
  );

  const cancelCountdown = useCallback(() => setCountdown(EMPTY_COUNTDOWN), []);

  const confirmCountdown = useCallback(async () => {
    const trigger = triggerRef.current;
    const risk = riskRef.current;
    setCountdown(EMPTY_COUNTDOWN);
    await triggerSos({ trigger, riskScore: risk });
  }, [triggerSos]);

  const clearLastOutcome = useCallback(() => setLastOutcome(null), []);

  useEffect(() => {
    if (!countdown.active) return;
    if (countdown.secondsLeft <= 0) {
      void confirmCountdown();
      return;
    }
    const timer = window.setTimeout(() => {
      setCountdown((current) => (current.active ? { ...current, secondsLeft: current.secondsLeft - 1 } : current));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [countdown.active, countdown.secondsLeft, confirmCountdown]);

  // ---- monitoring -----------------------------------------------------------
  const monitoring = useMotionMonitoring({
    enabled: settings.monitoringEnabled && !demoMode,
    shakeSensitivity: settings.shakeSensitivity,
    accidentSensitivity: settings.accidentSensitivity,
    onShake: useCallback(() => {
      if (countdown.active) return;
      beginCountdown({ reason: "shake", trigger: "shake_suspected", riskScore: null });
    }, [beginCountdown, countdown.active]),
    onAccident: useCallback(
      (event) => {
        if (countdown.active) return;
        beginCountdown({ reason: "accident", trigger: "accident_suspected", riskScore: event.risk });
      },
      [beginCountdown, countdown.active],
    ),
  });

  const updateSettings = useCallback((patch: Partial<EmergencySettings>) => {
    setSettings((current) => {
      const next = { ...current, ...patch };
      saveSettings(next);
      return next;
    });
  }, []);

  const setDemoMode = useCallback((enabled: boolean) => {
    persistDemoMode(enabled);
    setDemoModeState(enabled);
  }, []);

  const value = useMemo<EmergencyContextValue>(
    () => ({
      ownerRef,
      info,
      infoError,
      loadingInfo,
      messagingConfigured: info?.messaging === "configured",
      settings,
      updateSettings,
      demoMode,
      setDemoMode,
      contacts,
      contactsSource,
      contactsError,
      refreshContacts,
      saveContact,
      deleteContact,
      profile,
      profileSource,
      refreshProfile,
      saveProfile,
      familyLinks,
      familySource,
      familyError,
      refreshFamilyLinks,
      inviteFamilyMember,
      recordFamilyConsent,
      revokeFamilyLink,
      removeFamilyLink,
      lockerDocuments,
      lockerSource,
      lockerError,
      refreshLocker,
      saveLockerDocument,
      deleteLockerDocument,
      incidents,
      incidentsError,
      refreshIncidents,
      activeIncident,
      dismissActiveIncident,
      resolveIncident,
      triggerSos,
      lastOutcome,
      clearLastOutcome,
      pendingQueueCount,
      flushQueue,
      captureLocation,
      lastLocation,
      monitoring,
      countdown,
      beginCountdown,
      cancelCountdown,
      confirmCountdown,
    }),
    [
      ownerRef, info, infoError, loadingInfo, settings, updateSettings, demoMode, setDemoMode,
      contacts, contactsSource, contactsError, refreshContacts, saveContact, deleteContact,
      profile, profileSource, refreshProfile, saveProfile,
      familyLinks, familySource, familyError, refreshFamilyLinks, inviteFamilyMember, recordFamilyConsent, revokeFamilyLink, removeFamilyLink,
      lockerDocuments, lockerSource, lockerError, refreshLocker, saveLockerDocument, deleteLockerDocument,
      incidents, incidentsError, refreshIncidents,
      activeIncident, dismissActiveIncident, resolveIncident, triggerSos, lastOutcome, clearLastOutcome, pendingQueueCount, flushQueue,
      captureLocation, lastLocation, monitoring, countdown, beginCountdown, cancelCountdown, confirmCountdown,
    ],
  );

  return <EmergencyContext.Provider value={value}>{children}</EmergencyContext.Provider>;
}

export function useEmergency(): EmergencyContextValue {
  const context = useContext(EmergencyContext);
  if (!context) throw new Error("useEmergency must be used inside an <EmergencyProvider>");
  return context;
}
