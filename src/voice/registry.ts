/**
 * Medi Voice — the client Voice Action Registry.
 *
 * The server declares what the model may *ask* for (`server/voice/tools.mjs`);
 * this file is the only thing that can actually *do* it. Every handler routes
 * through MEDIPAL's real screens, APIs and permission prompts — there is no
 * simulated result anywhere.
 *
 * Two invariants are asserted by `tests/unit/voice-registry.test.mjs`:
 *
 *  1. `VOICE_ACTION_NAMES` is exactly the server's tool list, so a tool can
 *     never be advertised to the model without an implementation here.
 *  2. `VOICE_PATHS` is exactly the server's route allow-list, so the assistant
 *     can never navigate somewhere the server did not sanction.
 */

import { bedApi } from "@/services/beds/api";
import { BED_CATEGORIES, BED_CATEGORY_LABEL, type BedCategory } from "@/services/beds/types";
import { bloodApi } from "@/services/blood/api";
import { facilityApi } from "@/services/facilities/api";
import { SCAN_KINDS, SCAN_KIND_META, type ScanKind } from "@/services/scan/types";
import type { EmergencyContact, EmergencyIncident, EmergencyLocation, EmergencySettings } from "@/services/emergency/types";
import type { SosOutcome } from "@/context/EmergencyContext";
import {
  VOICE_ACTION_NAMES,
  VOICE_BLOOD_GROUPS,
  VOICE_PATHS,
  VOICE_SENSITIVE_TOOLS,
  type VoiceActionName,
} from "@/voice/manifest";
import type { VoiceActionResult, VoiceLanguage } from "@/voice/types";

export { VOICE_ACTION_NAMES, VOICE_BLOOD_GROUPS, VOICE_PATHS, VOICE_SENSITIVE_TOOLS };
export type { VoiceActionName };


export type VoiceActionDeps = {
  navigate: (path: string) => void;
  goBack: () => void;
  setLanguage: (language: VoiceLanguage) => void;
  emergency: {
    triggerSos: (input?: { trigger?: "manual_button"; riskScore?: number | null; notes?: string | null }) => Promise<SosOutcome>;
    captureLocation: () => Promise<EmergencyLocation | null>;
    settings: EmergencySettings;
    updateSettings: (patch: Partial<EmergencySettings>) => void;
    contacts: EmergencyContact[];
    incidents: EmergencyIncident[];
    messagingConfigured: boolean;
    saveContact: (input: { fullName: string; phone: string; relation?: string | null }) => Promise<EmergencyContact>;
    deleteContact: (id: string) => Promise<void>;
    refreshContacts: () => Promise<void>;
  };
};

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function count(value: unknown): number | null {
  const parsed = typeof value === "number" ? value : Number.parseInt(String(value ?? ""), 10);
  return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : null;
}

/** A spoken-friendliness guard: two short sentences, no markdown. */
function sentence(parts: string[]): string {
  return parts.filter(Boolean).join(" ");
}

/**
 * Resolves coordinates for "near me" requests. Permission is requested here and
 * only here — on an explicit user command — and a denial is reported rather
 * than worked around with an invented location.
 */
async function resolveCoords(deps: VoiceActionDeps, area: string): Promise<{ latitude: number; longitude: number } | null> {
  if (area) return null;
  const location = await deps.emergency.captureLocation();
  return location ? { latitude: location.latitude, longitude: location.longitude } : null;
}

const NO_AREA_NOTE = "I could not read your location — allow location access, or tell me a city or PIN code.";

export function createVoiceActions(deps: VoiceActionDeps): Record<VoiceActionName, (args: Record<string, unknown>) => Promise<VoiceActionResult>> {
  /** A hard allow-list. A path outside it is refused, never navigated to. */
  const goTo = (path: string, closePanel = true): VoiceActionResult => {
    if (!(VOICE_PATHS as readonly string[]).includes(path)) {
      return { summary: `MEDIPAL has no screen at "${path}", so I did not navigate.` };
    }
    deps.navigate(path);
    return { summary: `Opened ${path}.`, closePanel };
  };

  /**
   * Navigates to a screen and scrolls to a real section on it. The anchor ids
   * are the ones the Blood Bank modules already render, and the app's
   * `useScrollBehaviour` handles the hash — so this is arrangement, not a trick.
   */
  const goToSection = (path: string, hash: string): VoiceActionResult => {
    if (!(VOICE_PATHS as readonly string[]).includes(path)) {
      return { summary: `MEDIPAL has no screen at "${path}", so I did not navigate.` };
    }
    deps.navigate(`${path}#${hash}`);
    return { summary: `Opened ${path}.`, closePanel: true };
  };

  return {
    async open_emergency_sos(args) {
      const reason = text(args.reason);
      return {
        summary: sentence([
          "I opened the emergency SOS screen.",
          reason ? `You said: ${reason.slice(0, 120)}.` : "",
          "Press SOS there to alert your contacts. I cannot confirm an ambulance and I have not notified anyone.",
        ]),
        closePanel: true,
        data: { screen: "sos" },
      };
    },

    async share_emergency_location(args) {
      const note = text(args.note);
      const outcome = await deps.emergency.triggerSos({
        trigger: "manual_button",
        notes: note || "Location shared on request through Medi Voice.",
      });
      if (outcome.ok && outcome.bundle) {
        const notified = outcome.bundle.incident.contactsNotified;
        return {
          summary: sentence([
            `Your SOS was recorded with your location and ${notified} contact${notified === 1 ? "" : "s"} were sent the alert.`,
            outcome.bundle.messagingConfigured ? "" : "The messaging provider is not configured, so those alerts are recorded but were not delivered.",
          ]),
          data: { publicRef: outcome.bundle.incident.publicRef },
        };
      }
      if (outcome.queued) {
        return {
          summary: sentence([
            "Your device is offline, so the alert is saved on this phone and will be sent when the connection returns.",
            "Call 112 now — your phone can still dial.",
          ]),
        };
      }
      return { summary: `I could not send the alert: ${outcome.error || "the emergency service failed."} Call 112 now.` };
    },

    async start_emergency_monitoring() {
      if (deps.emergency.settings.monitoringEnabled) {
        return { summary: "Automatic shake and accident monitoring is already on." };
      }
      deps.emergency.updateSettings({ monitoringEnabled: true });
      return {
        summary: "Monitoring is on. It only runs while this page is open — it cannot watch while the app is closed.",
      };
    },

    async stop_emergency_monitoring() {
      if (!deps.emergency.settings.monitoringEnabled) {
        return { summary: "Automatic monitoring is already off." };
      }
      deps.emergency.updateSettings({ monitoringEnabled: false });
      return { summary: "Automatic shake and accident monitoring is now off." };
    },

    async navigate_to_page(args) {
      const path = text(args.path);
      const reason = text(args.reason);
      const result = goTo(path);
      return reason ? { ...result, summary: sentence([result.summary, `That is where ${reason.slice(0, 100)}.`]) } : result;
    },

    async go_home() {
      return goTo("/");
    },

    async go_back() {
      deps.goBack();
      return { summary: "Went back to the previous screen.", closePanel: false };
    },

    async find_nearby_hospitals(args) {
      const area = text(args.area);
      const service = text(args.service);
      const radiusKm = count(args.radiusKm) ?? undefined;
      const coords = await resolveCoords(deps, area);
      if (!area && !coords) return { summary: NO_AREA_NOTE };

      try {
        const result = await facilityApi.search({
          query: area || undefined,
          latitude: coords?.latitude,
          longitude: coords?.longitude,
          radiusKm: radiusKm ?? (coords ? 10 : undefined),
          types: ["hospital", "clinic"],
          sortBy: coords ? "distance" : "name",
          limit: 8,
        });
        const facilities = result.facilities ?? [];
        if (facilities.length === 0) {
          return {
            summary: sentence([
              `The facility directory returned no hospitals ${area ? `near ${area}` : "near you"}.`,
              service ? `It cannot confirm ${service} availability either.` : "",
              "I have not invented any results.",
            ]),
            closePanel: false,
          };
        }
        const names = facilities.slice(0, 3).map((entry) => entry.name).filter(Boolean).join(", ");
        const query = new URLSearchParams();
        if (area) query.set("q", area);
        if (service) query.set("q", [area, service].filter(Boolean).join(" "));
        const suffix = query.toString();
        deps.navigate(`/e-upchar/hospitals${suffix ? `?${suffix}` : ""}`);
        const closest = facilities.find((entry) => typeof entry.distanceMeters === "number");
        return {
          summary: sentence([
            `I found ${facilities.length} hospital${facilities.length === 1 ? "" : "s"} ${area ? `near ${area}` : "near you"}.`,
            names ? `The nearest are ${names}.` : "",
            closest?.distanceMeters ? `The closest is about ${(closest.distanceMeters / 1000).toFixed(1)} kilometres away.` : "",
            service ? `The directory does not list ${service}, so MRI or service availability is not something I can confirm here.` : "",
            "I have opened the hospital directory with these results.",
          ]),
          closePanel: true,
          data: { count: facilities.length },
        };
      } catch (error) {
        return { summary: `The facility directory could not be reached: ${(error as Error).message}` };
      }
    },

    async search_blood_donors(args) {
      const bloodGroup = text(args.bloodGroup).toUpperCase();
      const area = text(args.area);
      try {
        const summary = await bloodApi.donorSummary({
          bloodGroup: bloodGroup || undefined,
          city: area || undefined,
        });
        const rows = summary.byGroupAndAvailability ?? [];
        const available = rows.filter((row) => /avail/i.test(row.availability)).reduce((total, row) => total + row.donors, 0);
        deps.navigate("/blood-bank");
        if (summary.totalRegisteredDonors === 0) {
          return {
            summary: sentence([
              `The blood registry has no registered donors ${area ? `in ${area}` : ""}${bloodGroup ? ` for ${bloodGroup}` : ""} right now.`,
              summary.notice || "",
            ]),
            closePanel: true,
          };
        }
        return {
          summary: sentence([
            `The registry has ${summary.totalRegisteredDonors} registered donor${summary.totalRegisteredDonors === 1 ? "" : "s"} ${area ? `in ${area}` : "on record"}${bloodGroup ? `, filtered to ${bloodGroup}` : ""}.`,
            available ? `${available} are marked currently available.` : "",
            summary.dataSource?.label ? `Source: ${summary.dataSource.label}.` : "",
            "I have opened the Blood Bank module. MEDIPAL does not share donor contact details through the assistant.",
          ]),
          closePanel: true,
          data: { total: summary.totalRegisteredDonors },
        };
      } catch (error) {
        return { summary: `The blood donor registry could not be reached: ${(error as Error).message}` };
      }
    },

    async search_blood_banks(args) {
      const area = text(args.area);
      const bloodGroup = text(args.bloodGroup).toUpperCase();
      try {
        const result = await bloodApi.facilities({ q: area || undefined });
        const facilities = result.facilities ?? [];
        if (facilities.length === 0) {
          return {
            summary: sentence([
              `No blood banks are listed ${area ? `for ${area}` : "in the directory"}.`,
              result.note || "",
              "I have not invented any centres.",
            ]),
          };
        }
        const names = facilities.slice(0, 3).map((entry) => entry.name).filter(Boolean).join(", ");
        const opened = goToSection("/blood-bank", "blood-network");
        return {
          summary: sentence([
            `I found ${result.count ?? facilities.length} blood bank${(result.count ?? facilities.length) === 1 ? "" : "s"} ${area ? `for ${area}` : "in the directory"}.`,
            names ? `They include ${names}.` : "",
            bloodGroup ? `Stock for ${bloodGroup} depends on what each centre has reported, which the Blood Bank screen shows with its freshness.` : "",
            result.note || "",
            opened.summary,
          ]),
          closePanel: true,
          data: { count: result.count ?? facilities.length },
        };
      } catch (error) {
        return { summary: `The blood bank directory could not be reached: ${(error as Error).message}` };
      }
    },

    async create_blood_request(args) {
      const bloodGroup = text(args.bloodGroup).toUpperCase();
      const units = count(args.units);
      const area = text(args.area);
      const hospital = text(args.hospital);
      const urgency = text(args.urgency);
      deps.navigate("/blood-bank");
      return {
        summary: sentence([
          "I have opened the Blood Bank module.",
          `I have kept your details: ${[bloodGroup || null, units ? `${units} unit${units === 1 ? "" : "s"}` : null, area || null, hospital || null, urgency || null].filter(Boolean).join(", ")}.`,
          "Nothing has been submitted — you must complete and send the request form yourself so the requester details and consent are correct.",
        ]),
        closePanel: true,
        data: { bloodGroup, units, area, hospital, urgency },
      };
    },

    async search_diagnostic_tests(args) {
      const test = text(args.test);
      const area = text(args.area);
      const coords = await resolveCoords(deps, area);
      if (!area && !coords) return { summary: NO_AREA_NOTE };
      try {
        const result = await facilityApi.search({
          query: [test, area].filter(Boolean).join(" ") || undefined,
          latitude: coords?.latitude,
          longitude: coords?.longitude,
          radiusKm: coords ? 10 : undefined,
          types: ["hospital", "clinic"],
          limit: 8,
        });
        const facilities = result.facilities ?? [];
        const query = new URLSearchParams();
        const combined = [area, test].filter(Boolean).join(" ");
        if (combined) query.set("q", combined);
        deps.navigate(`/e-upchar/hospitals${query.toString() ? `?${query}` : ""}`);
        if (facilities.length === 0) {
          return {
            summary: sentence([
              `No centre offering ${test} was found ${area ? `around ${area}` : "near you"}.`,
              "MEDIPAL does not invent diagnostic availability.",
            ]),
            closePanel: false,
          };
        }
        const names = facilities.slice(0, 3).map((entry) => entry.name).filter(Boolean).join(", ");
        return {
          summary: sentence([
            `I found ${facilities.length} centre${facilities.length === 1 ? "" : "s"} ${area ? `near ${area}` : "near you"}.`,
            names ? `${names} are among them.` : "",
            `The directory does not publish a test menu, so I cannot confirm ${test} price or a slot — the hospital screen is the place to check.`,
          ]),
          closePanel: true,
          data: { count: facilities.length },
        };
      } catch (error) {
        return { summary: `The diagnostics directory could not be reached: ${(error as Error).message}` };
      }
    },

    async find_doctors(args) {
      const speciality = text(args.speciality);
      const area = text(args.area) || speciality;
      const coords = await resolveCoords(deps, text(args.area));
      if (!area && !coords) return { summary: NO_AREA_NOTE };
      try {
        const result = await facilityApi.search({
          query: [speciality, text(args.area)].filter(Boolean).join(" ") || undefined,
          latitude: coords?.latitude,
          longitude: coords?.longitude,
          radiusKm: coords ? 10 : undefined,
          types: ["doctors", "hospital", "clinic"],
          limit: 8,
        });
        const facilities = result.facilities ?? [];
        const query = new URLSearchParams();
        const combined = [speciality, text(args.area)].filter(Boolean).join(" ");
        if (combined) query.set("q", combined);
        deps.navigate(`/e-upchar/hospitals${query.toString() ? `?${query}` : ""}`);
        if (facilities.length === 0) {
          return {
            summary: sentence([
              `No doctors matched ${combined || "your request"}.`,
              "MEDIPAL does not list a doctor it has not found.",
            ]),
            closePanel: false,
          };
        }
        return {
          summary: sentence([
            `I found ${facilities.length} place${facilities.length === 1 ? "" : "s"} that may have ${speciality || "doctors"}.`,
            "The directory does not carry individual doctor rosters, so I cannot name a specific doctor or confirm an OPD time.",
            "I have opened the hospital list so you can check.",
          ]),
          closePanel: true,
          data: { count: facilities.length },
        };
      } catch (error) {
        return { summary: `The doctor directory could not be reached: ${(error as Error).message}` };
      }
    },

    async request_appointment(args) {
      const hospital = text(args.hospital);
      const department = text(args.department);
      const test = text(args.test);
      const date = text(args.date);
      deps.navigate("/e-upchar/appointments");
      return {
        summary: sentence([
          "I have opened your appointments screen.",
          [hospital, department, test, date].filter(Boolean).length
            ? `I have kept ${[hospital, department, test, date].filter(Boolean).join(", ")}.`
            : "",
          "No booking has been made — appointments are confirmed by the hospital, not by me.",
        ]),
        closePanel: true,
        data: { hospital, department, test, date },
      };
    },

    async open_ai_doctor(args) {
      const topic = text(args.topic);
      deps.navigate(topic ? `/ai-doctor?topic=${encodeURIComponent(topic.slice(0, 120))}` : "/ai-doctor");
      return {
        summary: sentence([
          "I opened the MEDIPAL AI Doctor.",
          topic ? `You can start a voice consultation about ${topic.slice(0, 80)}.` : "You can start a voice consultation there.",
        ]),
        closePanel: true,
      };
    },

    async open_medical_reports() {
      return goTo("/e-upchar/reports");
    },

    async manage_emergency_contacts(args) {
      const action = text(args.action) || "list";
      if (action === "list") {
        const contacts = deps.emergency.contacts;
        if (contacts.length === 0) {
          return { summary: "You have no emergency contacts saved yet. You can add one on the contacts screen.", closePanel: false };
        }
        const names = contacts
          .slice(0, 5)
          .map((contact) => `${contact.fullName}${contact.relation ? ` (${contact.relation})` : ""}`)
          .join(", ");
        deps.navigate("/sos/contacts");
        return {
          summary: `You have ${contacts.length} emergency contact${contacts.length === 1 ? "" : "s"}: ${names}. I opened the contacts screen — I will not read out phone numbers.`,
          closePanel: true,
          data: { count: contacts.length },
        };
      }

      if (action === "add") {
        const name = text(args.name);
        const phone = text(args.phone);
        const relationship = text(args.relation ?? args.relationship);
        if (!name || !phone) {
          return { summary: "To add a contact I need both a name and a phone number." };
        }
        const saved = await deps.emergency.saveContact({ fullName: name, phone, relation: relationship || null });
        await deps.emergency.refreshContacts();
        return { summary: `Saved ${saved.fullName} as an emergency contact.`, data: { id: saved.id } };
      }

      const name = text(args.name);
      if (!name) return { summary: "Tell me which contact to remove by name." };
      const match = deps.emergency.contacts.find((contact) => contact.fullName.toLowerCase().includes(name.toLowerCase()));
      if (!match) return { summary: `I could not find a contact called ${name}, so nothing was removed.` };
      await deps.emergency.deleteContact(match.id);
      await deps.emergency.refreshContacts();
      return { summary: `Removed ${match.fullName} from your emergency contacts.`, data: { id: match.id } };
    },

    async open_family_dashboard() {
      return goTo("/sos/family");
    },

    async read_notifications() {
      const incidents = deps.emergency.incidents;
      if (incidents.length === 0) {
        return {
          summary: deps.emergency.messagingConfigured
            ? "You have no emergency alerts on record."
            : "You have no emergency alerts on record, and no messaging provider is configured on this deployment yet.",
          closePanel: false,
        };
      }
      const latest = incidents[0];
      const when = latest.activatedAt ? new Date(latest.activatedAt).toLocaleString() : "an earlier time";
      const sent = latest.contactsNotified;
      return {
        summary: sentence([
          `Your most recent alert was raised on ${when} and reached ${sent} contact${sent === 1 ? "" : "s"}.`,
          deps.emergency.messagingConfigured
            ? "Open the SOS history for the delivery status of every message."
            : "No messaging provider is configured, so alerts are recorded but not delivered — the SOS history shows that plainly.",
        ]),
        closePanel: false,
        data: { count: incidents.length },
      };
    },

    async change_language(args) {
      const language = text(args.language);
      if (language !== "en" && language !== "hi" && language !== "hinglish") {
        return { summary: "I can switch between English, Hindi and Hinglish." };
      }
      deps.setLanguage(language);
      const ack: Record<VoiceLanguage, string> = {
        en: "Replies will be in English from now on.",
        hi: "अब मैं हिंदी में जवाब दूँगा।",
        hinglish: "Ab main Hinglish mein jawab dunga.",
      };
      return { summary: ack[language] };
    },

    async find_hospital_beds(args) {
      const area = text(args.area);
      const requested = text(args.category).toLowerCase();
      const category = (BED_CATEGORIES as readonly string[]).includes(requested) ? (requested as BedCategory) : "";
      const coords = await resolveCoords(deps, area);
      if (!area && !coords) return { summary: NO_AREA_NOTE };

      try {
        const result = await bedApi.search({
          query: area || undefined,
          latitude: coords?.latitude,
          longitude: coords?.longitude,
          radiusKm: coords ? 15 : undefined,
          category,
          limit: 8,
        });
        const facilities = result.facilities ?? [];
        const search = new URLSearchParams();
        if (area) search.set("q", area);
        if (category) search.set("category", category);
        deps.navigate(`/hospital-beds${search.toString() ? `?${search}` : ""}`);

        if (facilities.length === 0) {
          return {
            summary: sentence([
              `I found no hospitals ${area ? `near ${area}` : "near you"}.`,
              "I have not invented any hospitals.",
            ]),
            closePanel: true,
          };
        }

        // A hospital may only be described as having beds when it actually
        // reported a count. Everything else is "call and confirm".
        const reported = facilities.filter((facility) => (facility.availability?.length ?? 0) > 0);
        const names = facilities.slice(0, 3).map((facility) => facility.name).filter(Boolean).join(", ");
        const categoryLabel = category ? BED_CATEGORY_LABEL[category as BedCategory] : "bed";

        if (reported.length === 0) {
          return {
            summary: sentence([
              `I found ${facilities.length} hospital${facilities.length === 1 ? "" : "s"} ${area ? `near ${area}` : "near you"}.`,
              names ? `They include ${names}.` : "",
              `None of them has reported ${categoryLabel} availability to MEDIPAL, so I cannot give you a bed count — call the hospital to confirm.`,
              "I have opened the bed finder with these results.",
            ]),
            closePanel: true,
            data: { count: facilities.length, reported: 0 },
          };
        }

        const first = reported[0];
        const bed = first.availability?.[0];
        return {
          summary: sentence([
            `I found ${facilities.length} hospital${facilities.length === 1 ? "" : "s"} ${area ? `near ${area}` : "near you"}, and ${reported.length} reported ${categoryLabel} availability.`,
            first.name && bed
              ? `${first.name} reports ${bed.bedsAvailable !== null ? `${bed.bedsAvailable} free` : "a count it did not break down"}.`
              : "",
            "Those counts come from the facilities and change by the hour — confirm by telephone before travelling.",
            "I have opened the bed finder.",
          ]),
          closePanel: true,
          data: { count: facilities.length, reported: reported.length },
        };
      } catch (error) {
        return { summary: `The bed finder could not be reached: ${(error as Error).message}` };
      }
    },

    async open_ai_scanner(args) {
      const kind = text(args.kind).toLowerCase();
      if (!(SCAN_KINDS as readonly string[]).includes(kind)) {
        return { summary: "I can open a scanner for a medicine, a prescription, a medical report or a skin photo. Which one would you like?" };
      }
      const meta = SCAN_KIND_META[kind as ScanKind];
      const reason = text(args.reason);
      deps.navigate(`/scan?kind=${kind}`);
      return {
        summary: sentence([
          `I opened the ${meta.label}.`,
          reason ? `You want to check: ${reason.slice(0, 100)}.` : "",
          "Take or upload the picture there — I cannot read the document myself.",
          "The scanner reports what it read and what it could not, and it is not a diagnosis.",
        ]),
        closePanel: true,
        data: { kind },
      };
    },

    async open_emergency_health_id() {
      return goTo("/health-id");
    },
  };
}
