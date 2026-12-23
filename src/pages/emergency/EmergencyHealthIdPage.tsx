/**
 * Emergency Health ID — owner page (spec §11).
 *
 * The user types their own emergency details (nothing is ever inferred), then
 * shares a scoped, time-boxed and revocable link as a QR a rescuer can scan.
 */

import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertCircle,
  ArrowLeft,
  Check,
  Clock,
  Copy,
  HeartPulse,
  Link2,
  Plus,
  QrCode,
  Save,
  Share2,
  ShieldCheck,
  Trash2,
  Users,
} from "lucide-react";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { EmergencyBottomNav } from "@/components/emergency/EmergencyBottomNav";
import { QrPanel } from "@/components/emergency/QrPanel";
import { useEmergency } from "@/context/EmergencyContext";
import { useNoIndex } from "@/hooks/useNoIndex";
import { healthIdApi } from "@/services/healthId/api";
import {
  HEALTH_ID_BLOOD_GROUPS,
  HEALTH_ID_SCOPES,
  HEALTH_ID_SCOPE_LABEL,
  HEALTH_ID_SHARE_LIFETIMES,
  absoluteShareUrl,
  healthIdQrPayload,
  type HealthIdBloodGroup,
  type HealthIdProfile,
  type HealthIdScopeKey,
  type HealthIdShare,
  type HealthIdShareStatus,
} from "@/services/healthId/types";

const MAX_CONTACTS = 10;

type ContactDraft = { name: string; phone: string; relation: string };

type Draft = {
  fullName: string;
  bloodGroup: string;
  dateOfBirth: string;
  allergies: string;
  conditions: string;
  medications: string;
  notes: string;
  organDonor: boolean;
  shareByDefault: boolean;
  contacts: ContactDraft[];
};

const EMPTY_DRAFT: Draft = {
  fullName: "",
  bloodGroup: "",
  dateOfBirth: "",
  allergies: "",
  conditions: "",
  medications: "",
  notes: "",
  organDonor: false,
  shareByDefault: false,
  contacts: [],
};

const DEFAULT_SCOPE: Record<HealthIdScopeKey, boolean> = {
  fullName: true,
  bloodGroup: true,
  dateOfBirth: true,
  allergies: true,
  conditions: true,
  medications: true,
  organDonor: true,
  notes: false,
};

function toDraft(profile: HealthIdProfile | null): Draft {
  if (!profile) return EMPTY_DRAFT;
  return {
    fullName: profile.fullName ?? "",
    bloodGroup: profile.bloodGroup ?? "",
    dateOfBirth: profile.dateOfBirth ?? "",
    allergies: profile.allergies.join(", "),
    conditions: profile.conditions.join(", "),
    medications: profile.medications.join(", "),
    notes: profile.notes ?? "",
    organDonor: profile.organDonor,
    shareByDefault: profile.shareByDefault,
    contacts: profile.contacts.map((contact) => ({
      name: contact.name,
      phone: contact.phone,
      relation: contact.relation ?? "",
    })),
  };
}

const toList = (value: string) =>
  value
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);

const STATUS_TONE: Record<HealthIdShareStatus, string> = {
  active: "border-ok/40 bg-ok/10 text-content-primary",
  expired: "border-warn/40 bg-warn/10 text-content-primary",
  revoked: "border-line bg-blush text-content-secondary",
};

export default function EmergencyHealthIdPage() {
  useNoIndex();
  const { ownerRef } = useEmergency();

  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [shareLabel, setShareLabel] = useState("");
  const [shareScope, setShareScope] = useState<Record<HealthIdScopeKey, boolean>>(DEFAULT_SCOPE);
  const [includeContacts, setIncludeContacts] = useState(false);
  const [lifetimeMinutes, setLifetimeMinutes] = useState<number>(HEALTH_ID_SHARE_LIFETIMES[1].minutes);
  const [shareBusy, setShareBusy] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);
  const [createdShare, setCreatedShare] = useState<{ url: string; label: string } | null>(null);
  const [copied, setCopied] = useState(false);

  const [shares, setShares] = useState<HealthIdShare[]>([]);
  const [sharesError, setSharesError] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    healthIdApi
      .getProfile(ownerRef)
      .then((profile) => {
        if (cancelled) return;
        setDraft(toDraft(profile));
        setLoadError(null);
      })
      .catch((loadFailure: Error) => {
        if (!cancelled) setLoadError(loadFailure.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [ownerRef]);

  const refreshShares = useCallback(async () => {
    try {
      setShares(await healthIdApi.listShares(ownerRef));
      setSharesError(null);
    } catch (listError) {
      setSharesError((listError as Error).message);
    }
  }, [ownerRef]);

  useEffect(() => {
    void refreshShares();
  }, [refreshShares]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setSaved(false);
    setBusy(true);
    try {
      await healthIdApi.saveProfile({
        ownerRef,
        fullName: draft.fullName.trim() || null,
        bloodGroup: draft.bloodGroup ? (draft.bloodGroup as HealthIdBloodGroup) : null,
        dateOfBirth: draft.dateOfBirth || null,
        allergies: toList(draft.allergies),
        conditions: toList(draft.conditions),
        medications: toList(draft.medications),
        contacts: draft.contacts
          .map((contact) => ({
            name: contact.name.trim(),
            phone: contact.phone.trim(),
            relation: contact.relation.trim() || null,
          }))
          .filter((contact) => contact.name && contact.phone),
        organDonor: draft.organDonor,
        notes: draft.notes.trim() || null,
        shareByDefault: draft.shareByDefault,
      });
      setSaved(true);
    } catch (saveError) {
      setError((saveError as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const updateContact = (index: number, patch: Partial<ContactDraft>) =>
    setDraft((current) => ({
      ...current,
      contacts: current.contacts.map((contact, i) => (i === index ? { ...contact, ...patch } : contact)),
    }));

  const addContact = () =>
    setDraft((current) =>
      current.contacts.length >= MAX_CONTACTS
        ? current
        : { ...current, contacts: [...current.contacts, { name: "", phone: "", relation: "" }] },
    );

  const removeContact = (index: number) =>
    setDraft((current) => ({ ...current, contacts: current.contacts.filter((_, i) => i !== index) }));

  const toggleScope = (key: HealthIdScopeKey) =>
    setShareScope((current) => ({ ...current, [key]: !current[key] }));

  const createShare = async (event: React.FormEvent) => {
    event.preventDefault();
    setShareError(null);
    setCopied(false);
    setShareBusy(true);
    try {
      const response = await healthIdApi.createShare({
        ownerRef,
        label: shareLabel.trim() || undefined,
        scope: shareScope,
        includeContacts,
        expiresInMinutes: lifetimeMinutes,
      });
      setCreatedShare({ url: response.url, label: shareLabel.trim() });
      setShareLabel("");
      await refreshShares();
    } catch (createError) {
      setShareError((createError as Error).message);
    } finally {
      setShareBusy(false);
    }
  };

  const copyLink = async () => {
    if (!createdShare) return;
    setShareError(null);
    try {
      await navigator.clipboard.writeText(absoluteShareUrl(createdShare.url));
      setCopied(true);
    } catch {
      setCopied(false);
      setShareError("Copying was blocked by your browser. Select the link and copy it manually.");
    }
  };

  const revoke = async (share: HealthIdShare) => {
    setSharesError(null);
    setRevokingId(share.id);
    try {
      await healthIdApi.revokeShare(share.id, ownerRef);
      await refreshShares();
    } catch (revokeError) {
      setSharesError((revokeError as Error).message);
    } finally {
      setRevokingId(null);
    }
  };

  return (
    <div className="relative pb-28">
      <section className="section-shell pt-32 sm:pt-36">
        <Link to="/sos" className="inline-flex items-center gap-2 text-sm text-content-secondary hover:text-crimson-soft">
          <ArrowLeft className="h-4 w-4" aria-hidden />
          Back to SOS
        </Link>
        <SectionHeading
          className="mt-6"
          eyebrow="Emergency SOS · Health ID"
          title="Your Emergency Health ID"
          description="Type what you want a rescuer to know. MEDIPAL never infers a blood group, an allergy or a condition — everything here is what you enter."
        />

        <div className="mt-6 flex gap-3 rounded-3xl border border-line bg-blush-soft p-5">
          <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-crimson" aria-hidden />
          <p className="text-sm text-content-secondary">
            Sharing is a capability, not a setting. A link you create shows only the sections you pick, stops working at
            the expiry time, and can be revoked at any moment.
          </p>
        </div>

        {loading && <p className="mt-4 text-sm text-content-secondary">Loading your Health ID…</p>}
        {loadError && (
          <p className="mt-4 flex items-center gap-2 text-sm text-danger">
            <AlertCircle className="h-4 w-4" aria-hidden />
            {loadError}
          </p>
        )}
        {error && <p className="mt-4 text-sm text-danger">{error}</p>}
        {saved && !error && <p className="mt-4 text-sm text-ok">Emergency Health ID saved.</p>}
      </section>

      <div className="section-shell mt-8 grid gap-8 lg:grid-cols-[1.1fr_0.9fr]">
        {/* ---- profile form ---- */}
        <form onSubmit={submit} className="rounded-3xl border border-line bg-white/85 p-6 backdrop-blur-md">
          <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-content-primary">
            <HeartPulse className="h-5 w-5 text-crimson" aria-hidden />
            Your emergency details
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
                <option value="">Prefer not to say</option>
                {HEALTH_ID_BLOOD_GROUPS.map((group) => (
                  <option key={group} value={group}>
                    {group}
                  </option>
                ))}
              </select>
            </label>

            <label className="block">
              <span className="field-label">Date of birth</span>
              <input
                type="date"
                className="field"
                value={draft.dateOfBirth}
                onChange={(e) => setDraft({ ...draft, dateOfBirth: e.target.value })}
              />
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
              <span className="field-label">Existing conditions (comma separated)</span>
              <input
                className="field"
                value={draft.conditions}
                onChange={(e) => setDraft({ ...draft, conditions: e.target.value })}
                placeholder="Asthma, diabetes"
              />
            </label>

            <label className="block">
              <span className="field-label">Current medications (comma separated)</span>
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

            <ToggleRow
              label="Registered organ donor"
              checked={draft.organDonor}
              onChange={(next) => setDraft({ ...draft, organDonor: next })}
            />
            <ToggleRow
              label="Include these fields by default in new share links"
              checked={draft.shareByDefault}
              onChange={(next) => setDraft({ ...draft, shareByDefault: next })}
            />
          </div>

          {/* ---- contacts editor ---- */}
          <div className="mt-6 border-t border-line pt-6">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-2 font-display text-base font-semibold text-content-primary">
                <Users className="h-4 w-4 text-crimson" aria-hidden />
                Emergency contacts
              </h3>
              <span className="text-xs text-content-secondary">
                {draft.contacts.length}/{MAX_CONTACTS}
              </span>
            </div>
            <p className="mt-1 text-xs text-content-secondary">
              At most {MAX_CONTACTS} people a rescuer may call. A contact needs a name and a dialable phone number.
            </p>

            {draft.contacts.map((contact, index) => (
              <div key={index} className="mt-3 grid gap-2 sm:grid-cols-[1.2fr_1fr_1fr_auto]">
                <input
                  className="field"
                  value={contact.name}
                  onChange={(e) => updateContact(index, { name: e.target.value })}
                  placeholder="Name"
                  aria-label={`Contact ${index + 1} name`}
                />
                <input
                  className="field"
                  inputMode="tel"
                  value={contact.phone}
                  onChange={(e) => updateContact(index, { phone: e.target.value })}
                  placeholder="Phone"
                  aria-label={`Contact ${index + 1} phone`}
                />
                <input
                  className="field"
                  value={contact.relation}
                  onChange={(e) => updateContact(index, { relation: e.target.value })}
                  placeholder="Relation"
                  aria-label={`Contact ${index + 1} relation`}
                />
                <button
                  type="button"
                  className="btn-ghost"
                  onClick={() => removeContact(index)}
                  aria-label={`Remove contact ${index + 1}`}
                >
                  <Trash2 className="h-4 w-4" aria-hidden />
                </button>
              </div>
            ))}

            {draft.contacts.length < MAX_CONTACTS && (
              <button type="button" className="btn-secondary mt-3" onClick={addContact}>
                <Plus className="h-4 w-4" aria-hidden />
                Add contact
              </button>
            )}
          </div>

          <button type="submit" className="btn-primary mt-6 w-full sm:w-auto" disabled={busy}>
            <Save className="h-4 w-4" aria-hidden />
            Save Health ID
          </button>
        </form>

        {/* ---- sharing ---- */}
        <div className="space-y-6">
          <form onSubmit={createShare} className="rounded-3xl border border-line bg-white/85 p-6 backdrop-blur-md">
            <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-content-primary">
              <Share2 className="h-5 w-5 text-crimson" aria-hidden />
              Create a share link
            </h2>
            <p className="mt-1 text-sm text-content-secondary">
              Pick exactly what a rescuer sees. Anything you leave unchecked is withheld entirely.
            </p>

            <label className="mt-4 block">
              <span className="field-label">Label (optional)</span>
              <input
                className="field"
                value={shareLabel}
                onChange={(e) => setShareLabel(e.target.value)}
                placeholder="e.g. For the marathon"
              />
            </label>

            <fieldset className="mt-5">
              <legend className="field-label">Sections to share</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {HEALTH_ID_SCOPES.map((key) => (
                  <label key={key} className="flex items-center gap-3">
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-crimson"
                      checked={shareScope[key]}
                      onChange={() => toggleScope(key)}
                    />
                    <span className="text-sm text-content-primary">{HEALTH_ID_SCOPE_LABEL[key]}</span>
                  </label>
                ))}
              </div>
            </fieldset>

            <div className="mt-4">
              <ToggleRow
                label="Include emergency contacts"
                checked={includeContacts}
                onChange={setIncludeContacts}
              />
            </div>

            <label className="mt-4 block">
              <span className="field-label">Link lifetime</span>
              <select
                className="field"
                value={lifetimeMinutes}
                onChange={(e) => setLifetimeMinutes(Number(e.target.value))}
              >
                {HEALTH_ID_SHARE_LIFETIMES.map((lifetime) => (
                  <option key={lifetime.minutes} value={lifetime.minutes}>
                    {lifetime.label}
                  </option>
                ))}
              </select>
            </label>

            <button type="submit" className="btn-primary mt-6 w-full sm:w-auto" disabled={shareBusy}>
              <Link2 className="h-4 w-4" aria-hidden />
              {shareBusy ? "Creating…" : "Create share link"}
            </button>

            {shareError && (
              <p className="mt-3 flex items-center gap-2 text-sm text-danger">
                <AlertCircle className="h-4 w-4" aria-hidden />
                {shareError}
              </p>
            )}
          </form>

          {createdShare && (
            <div className="rounded-3xl border border-line bg-white/85 p-6 backdrop-blur-md">
              <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-content-primary">
                <QrCode className="h-5 w-5 text-crimson" aria-hidden />
                Share link ready
              </h2>
              <p className="mt-1 text-sm text-content-secondary">
                This QR opens the scoped view. It contains only the link — never your full profile.
              </p>

              <div className="mt-4 flex justify-center">
                <QrPanel value={healthIdQrPayload(absoluteShareUrl(createdShare.url), createdShare.label)} />
              </div>

              <p className="mt-4 break-all rounded-2xl border border-line bg-blush-soft px-4 py-3 text-xs text-content-secondary">
                {absoluteShareUrl(createdShare.url)}
              </p>

              <div className="mt-3 flex flex-wrap items-center gap-3">
                <button type="button" className="btn-secondary" onClick={() => void copyLink()}>
                  <Copy className="h-4 w-4" aria-hidden />
                  Copy link
                </button>
                {copied && (
                  <span className="flex items-center gap-1.5 text-sm text-ok">
                    <Check className="h-4 w-4" aria-hidden />
                    Link copied.
                  </span>
                )}
              </div>
            </div>
          )}

          {/* ---- existing shares ---- */}
          <div className="rounded-3xl border border-line bg-white/85 p-6 backdrop-blur-md">
            <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-content-primary">
              <Clock className="h-5 w-5 text-crimson" aria-hidden />
              Existing links
            </h2>

            {sharesError && (
              <p className="mt-3 flex items-center gap-2 text-sm text-danger">
                <AlertCircle className="h-4 w-4" aria-hidden />
                {sharesError}
              </p>
            )}

            {shares.length === 0 ? (
              <p className="mt-3 text-sm text-content-secondary">
                You have not created any share links yet. Every link you make is scoped, expiring and revocable.
              </p>
            ) : (
              <ul className="mt-4 space-y-3">
                {shares.map((share) => (
                  <li key={share.id} className="rounded-3xl border border-line bg-white/70 p-5">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <span className="text-sm font-semibold text-content-primary">
                        {share.label || "Untitled link"}
                      </span>
                      <span className={`chip ${STATUS_TONE[share.status]}`}>{share.status}</span>
                    </div>

                    <dl className="mt-3 grid gap-x-6 gap-y-2 text-xs sm:grid-cols-2">
                      <div className="flex justify-between gap-4">
                        <dt className="text-content-secondary">Expires</dt>
                        <dd className="text-content-primary">{new Date(share.expiresAt).toLocaleString()}</dd>
                      </div>
                      <div className="flex justify-between gap-4">
                        <dt className="text-content-secondary">Opens</dt>
                        <dd className="text-content-primary">{share.accessCount}</dd>
                      </div>
                      <div className="flex justify-between gap-4 sm:col-span-2">
                        <dt className="text-content-secondary">Last opened</dt>
                        <dd className="text-content-primary">
                          {share.lastAccessedAt ? new Date(share.lastAccessedAt).toLocaleString() : "Never"}
                        </dd>
                      </div>
                    </dl>

                    {share.status === "active" && (
                      <button
                        type="button"
                        className="btn-secondary mt-4"
                        disabled={revokingId === share.id}
                        onClick={() => void revoke(share)}
                      >
                        <Trash2 className="h-4 w-4" aria-hidden />
                        {revokingId === share.id ? "Revoking…" : "Revoke"}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>

      <EmergencyBottomNav />
    </div>
  );
}

function ToggleRow({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-sm text-content-primary">{label}</span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        onClick={() => onChange(!checked)}
        className={`relative h-6 w-11 shrink-0 rounded-full transition-colors duration-300 ${
          checked ? "bg-crimson" : "bg-line"
        }`}
      >
        <span
          className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all duration-300 ${
            checked ? "left-[1.4rem]" : "left-0.5"
          }`}
        />
      </button>
    </div>
  );
}
