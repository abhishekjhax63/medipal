/**
 * Emergency medical profile with a per-field sharing QR (spec §3F).
 *
 * Every field has its own share switch. Only switched-on fields are placed in the
 * QR payload and only those are sent to responders with an alert.
 */

import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, HeartPulse, QrCode, Save } from "lucide-react";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { EmergencyBottomNav } from "@/components/emergency/EmergencyBottomNav";
import { QrPanel, medicalQrPayload } from "@/components/emergency/QrPanel";
import { useEmergency } from "@/context/EmergencyContext";
import type { EmergencyMedicalProfile } from "@/services/emergency/types";

const BLOOD_GROUPS = ["", "A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-", "unknown"];

type Draft = {
  fullName: string;
  bloodGroup: string;
  allergies: string;
  conditions: string;
  medications: string;
  notes: string;
  share: {
    fullName: boolean;
    bloodGroup: boolean;
    allergies: boolean;
    conditions: boolean;
    medications: boolean;
    notes: boolean;
  };
};

const EMPTY: Draft = {
  fullName: "",
  bloodGroup: "",
  allergies: "",
  conditions: "",
  medications: "",
  notes: "",
  share: { fullName: true, bloodGroup: true, allergies: true, conditions: false, medications: false, notes: false },
};

function toDraft(profile: EmergencyMedicalProfile | null): Draft {
  if (!profile) return EMPTY;
  return {
    fullName: profile.fullName ?? "",
    bloodGroup: profile.bloodGroup ?? "",
    allergies: profile.allergies.join(", "),
    conditions: profile.conditions.join(", "),
    medications: profile.medications.join(", "),
    notes: profile.notes ?? "",
    share: {
      fullName: profile.shareFullName,
      bloodGroup: profile.shareBloodGroup,
      allergies: profile.shareAllergies,
      conditions: profile.shareConditions,
      medications: profile.shareMedications,
      notes: profile.shareNotes,
    },
  };
}

const toList = (value: string) =>
  value
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);

export default function EmergencyProfilePage() {
  const { profile, profileSource, refreshProfile, saveProfile } = useEmergency();
  const [draft, setDraft] = useState<Draft>(() => toDraft(profile));
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void refreshProfile();
  }, [refreshProfile]);

  useEffect(() => {
    setDraft(toDraft(profile));
  }, [profile]);

  const qrValue = useMemo(() => medicalQrPayload(draft), [draft]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setBusy(true);
    setSaved(false);
    try {
      await saveProfile({
        fullName: draft.fullName.trim() || null,
        bloodGroup: draft.bloodGroup || null,
        allergies: toList(draft.allergies),
        conditions: toList(draft.conditions),
        medications: toList(draft.medications),
        notes: draft.notes.trim() || null,
        shareFullName: draft.share.fullName,
        shareBloodGroup: draft.share.bloodGroup,
        shareAllergies: draft.share.allergies,
        shareConditions: draft.share.conditions,
        shareMedications: draft.share.medications,
        shareNotes: draft.share.notes,
      });
      setSaved(true);
    } catch (submitError) {
      setError((submitError as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const toggleShare = (field: keyof Draft["share"]) =>
    setDraft((current) => ({ ...current, share: { ...current.share, [field]: !current.share[field] } }));

  return (
    <div className="relative pb-28">
      <section className="section-shell pt-32 sm:pt-36">
        <Link to="/sos" className="inline-flex items-center gap-2 text-sm text-content-secondary hover:text-crimson-soft">
          <ArrowLeft className="h-4 w-4" aria-hidden />
          Back to SOS
        </Link>
        <SectionHeading
          className="mt-6"
          eyebrow="Emergency SOS · Medical profile"
          title="What responders should know"
          description="This is optional. You choose exactly which fields are shared with your contacts and shown in the QR code."
        />
        {profileSource === "cache" && (
          <p className="mt-4 text-xs text-content-secondary">Showing the profile saved on this device.</p>
        )}
        {error && <p className="mt-3 text-sm text-danger">{error}</p>}
        {saved && !error && <p className="mt-3 text-sm text-ok">Medical profile saved.</p>}
      </section>

      <form onSubmit={submit} className="section-shell mt-8 grid gap-8 lg:grid-cols-[1.1fr_0.9fr]">
        <div className="rounded-3xl border border-line bg-white/85 p-6 backdrop-blur-md">
          <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-content-primary">
            <HeartPulse className="h-5 w-5 text-crimson" aria-hidden />
            Your medical details
          </h2>

          <div className="mt-4 space-y-4">
            <label className="block">
              <span className="field-label">Full name</span>
              <input
                className="field"
                value={draft.fullName}
                onChange={(e) => setDraft({ ...draft, fullName: e.target.value })}
                placeholder="As you want responders to see it"
              />
            </label>

            <label className="block">
              <span className="field-label">Blood group</span>
              <select
                className="field"
                value={draft.bloodGroup}
                onChange={(e) => setDraft({ ...draft, bloodGroup: e.target.value })}
              >
                {BLOOD_GROUPS.map((group) => (
                  <option key={group || "none"} value={group}>
                    {group || "Prefer not to say"}
                  </option>
                ))}
              </select>
            </label>

            <label className="block">
              <span className="field-label">Allergies (comma separated)</span>
              <input
                className="field"
                value={draft.allergies}
                onChange={(e) => setDraft({ ...draft, allergies: e.target.value })}
                placeholder="Penicillin, peanuts"
              />
            </label>

            <label className="block">
              <span className="field-label">Conditions (comma separated)</span>
              <input
                className="field"
                value={draft.conditions}
                onChange={(e) => setDraft({ ...draft, conditions: e.target.value })}
                placeholder="Asthma, diabetes"
              />
            </label>

            <label className="block">
              <span className="field-label">Medications (comma separated)</span>
              <input
                className="field"
                value={draft.medications}
                onChange={(e) => setDraft({ ...draft, medications: e.target.value })}
                placeholder="Inhaler, insulin"
              />
            </label>

            <label className="block">
              <span className="field-label">Notes</span>
              <textarea
                className="field min-h-24"
                value={draft.notes}
                onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
                placeholder="Anything else a responder should know"
              />
            </label>
          </div>

          <button type="submit" className="btn-primary mt-6 w-full sm:w-auto" disabled={busy}>
            <Save className="h-4 w-4" aria-hidden />
            Save profile
          </button>
        </div>

        <div className="space-y-6">
          <div className="rounded-3xl border border-line bg-white/85 p-6 backdrop-blur-md">
            <h2 className="font-display text-lg font-semibold text-content-primary">Sharing switches</h2>
            <p className="mt-1 text-sm text-content-secondary">
              Turn a field off and it never leaves your device — not in the QR, not in an alert.
            </p>
            <ul className="mt-4 space-y-3">
              {(
                [
                  ["fullName", "Full name"],
                  ["bloodGroup", "Blood group"],
                  ["allergies", "Allergies"],
                  ["conditions", "Conditions"],
                  ["medications", "Medications"],
                  ["notes", "Notes"],
                ] as const
              ).map(([key, label]) => (
                <li key={key} className="flex items-center justify-between gap-3">
                  <span className="text-sm text-content-primary">{label}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={draft.share[key]}
                    aria-label={`Share ${label}`}
                    onClick={() => toggleShare(key)}
                    className={`relative h-6 w-11 shrink-0 rounded-full transition-colors duration-300 ${
                      draft.share[key] ? "bg-crimson" : "bg-line"
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all duration-300 ${
                        draft.share[key] ? "left-[1.4rem]" : "left-0.5"
                      }`}
                    />
                  </button>
                </li>
              ))}
            </ul>
          </div>

          <div className="rounded-3xl border border-line bg-white/85 p-6 backdrop-blur-md">
            <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-content-primary">
              <QrCode className="h-5 w-5 text-crimson" aria-hidden />
              Emergency QR
            </h2>
            <p className="mt-1 text-sm text-content-secondary">
              A responder can scan this to read your shared details instantly. It is generated on your device.
            </p>
            <div className="mt-4">
              <QrPanel value={qrValue} />
            </div>
          </div>
        </div>
      </form>

      <EmergencyBottomNav />
    </div>
  );
}
