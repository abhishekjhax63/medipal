/**
 * §12 Family Safety Dashboard.
 *
 * The consent rule is the whole point of this screen: a family member is only
 * ever `linked` after THEY record consent with their own reference. The owner
 * can invite, revoke and remove — never consent on someone else's behalf.
 */

import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertCircle,
  ArrowLeft,
  Check,
  Plus,
  Repeat,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserCheck,
  Users,
} from "lucide-react";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { EmergencyBottomNav } from "@/components/emergency/EmergencyBottomNav";
import { useEmergency } from "@/context/EmergencyContext";
import { FAMILY_STATUS_LABELS, FAMILY_STATUS_TONE } from "@/lib/emergency/constants";
import type { FamilyLink } from "@/services/emergency/types";

type FormState = {
  memberName: string;
  memberPhone: string;
  memberRef: string;
};

const EMPTY_FORM: FormState = { memberName: "", memberPhone: "", memberRef: "" };

export default function FamilySafetyPage() {
  const {
    familyLinks,
    familySource,
    familyError,
    refreshFamilyLinks,
    inviteFamilyMember,
    recordFamilyConsent,
    revokeFamilyLink,
    removeFamilyLink,
  } = useEmergency();

  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [consentRefs, setConsentRefs] = useState<Record<string, string>>({});
  const [activeConsent, setActiveConsent] = useState<string | null>(null);

  useEffect(() => {
    void refreshFamilyLinks();
  }, [refreshFamilyLinks]);

  const submitInvite = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      await inviteFamilyMember({
        memberName: form.memberName.trim(),
        memberPhone: form.memberPhone.trim() || null,
        memberRef: form.memberRef.trim() || null,
      });
      setForm(EMPTY_FORM);
      setNotice("Invite saved. This member is not linked yet — they must record their own consent first.");
    } catch (inviteError) {
      setError((inviteError as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const recordConsent = async (link: FamilyLink) => {
    setError(null);
    setNotice(null);
    const ref = (consentRefs[link.id] ?? "").trim();
    if (!ref) {
      setError("Type the member's own reference so their consent is explicit.");
      return;
    }
    setBusy(true);
    try {
      const updated = await recordFamilyConsent(link.id, ref);
      setConsentRefs((current) => ({ ...current, [link.id]: "" }));
      setActiveConsent(null);
      setNotice(
        updated.status === "linked"
          ? `${updated.memberName} is now linked — their consent was recorded.`
          : "Consent was not recorded.",
      );
    } catch (consentError) {
      setError((consentError as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (link: FamilyLink) => {
    setError(null);
    setNotice(null);
    try {
      await revokeFamilyLink(link.id);
      setNotice(`${link.memberName} is no longer linked. Revoking is immediate and permanent for this link.`);
    } catch (revokeError) {
      setError((revokeError as Error).message);
    }
  };

  const remove = async (link: FamilyLink) => {
    setError(null);
    setNotice(null);
    try {
      await removeFamilyLink(link.id);
    } catch (removeError) {
      setError((removeError as Error).message);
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
          eyebrow="Emergency SOS · Family safety"
          title="Share your safety status with family — only with their consent"
          description="Invite a family member to see your emergency status and location. A member is linked only after they personally confirm they agree. You can revoke the link at any time."
        />

        {/* Honest notice */}
        <div className="mt-6 flex gap-3 rounded-3xl border border-line bg-warn/10 p-5">
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-warn" aria-hidden />
          <div className="text-sm text-content-primary">
            <p className="font-semibold">MEDIPAL never creates a permanent or covert tracking relationship.</p>
            <ul className="mt-2 space-y-1 text-content-secondary">
              <li>An invite does nothing until the other person records their own consent.</li>
              <li>You cannot consent on their behalf, and a mismatched reference records nothing.</li>
              <li>Either of you can revoke the link, and revocation stops any sharing immediately.</li>
              <li>Nothing here monitors anyone silently — sharing only exists while a link is linked.</li>
            </ul>
          </div>
        </div>

        {familySource === "none" && !familyError && (
          <p className="mt-3 text-xs text-content-secondary">Loading your family links…</p>
        )}
        {familyError && (
          <p className="mt-3 flex items-center gap-2 text-sm text-content-secondary">
            <AlertCircle className="h-4 w-4" aria-hidden />
            Family links could not be loaded ({familyError}).
          </p>
        )}
        {error && <p className="mt-3 text-sm text-danger">{error}</p>}
        {notice && (
          <p className="mt-3 flex items-center gap-2 text-sm text-content-primary">
            <ShieldCheck className="h-4 w-4 text-ok" aria-hidden />
            {notice}
          </p>
        )}
      </section>

      <section className="section-shell mt-8 grid gap-8 lg:grid-cols-[0.95fr_1.05fr]">
        {/* ---- invite form ---- */}
        <form onSubmit={submitInvite} className="rounded-3xl border border-line bg-white/85 p-6 backdrop-blur-md">
          <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-content-primary">
            <Plus className="h-4 w-4 text-crimson" aria-hidden />
            Invite a family member
          </h2>
          <p className="mt-1 text-sm text-content-secondary">
            The invite stays pending until they record consent with the reference below.
          </p>

          <div className="mt-4 space-y-4">
            <label className="block">
              <span className="field-label">Their name</span>
              <input
                required
                className="field"
                value={form.memberName}
                onChange={(e) => setForm({ ...form, memberName: e.target.value })}
                placeholder="e.g. Mother"
              />
            </label>
            <label className="block">
              <span className="field-label">Their phone (optional)</span>
              <input
                className="field"
                inputMode="tel"
                value={form.memberPhone}
                onChange={(e) => setForm({ ...form, memberPhone: e.target.value })}
                placeholder="+91 98765 43210"
              />
            </label>
            <label className="block">
              <span className="field-label">Their member reference (optional)</span>
              <input
                className="field"
                value={form.memberRef}
                onChange={(e) => setForm({ ...form, memberRef: e.target.value })}
                placeholder="Their MEDIPAL device reference"
              />
              <span className="mt-1 block text-xs text-content-secondary">
                Add their reference if you have it. Without it they cannot record consent, so you can add it later.
              </span>
            </label>
          </div>

          <div className="mt-6">
            <button type="submit" className="btn-primary" disabled={busy}>
              <UserCheck className="h-4 w-4" aria-hidden />
              Send invite
            </button>
          </div>
        </form>

        {/* ---- list ---- */}
        <div>
          <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-content-primary">
            <Users className="h-4 w-4 text-crimson" aria-hidden />
            {familyLinks.length} family link{familyLinks.length === 1 ? "" : "s"}
          </h2>

          {familyLinks.length === 0 ? (
            <p className="mt-4 rounded-3xl border border-line bg-white/70 p-6 text-sm text-content-secondary">
              No family links yet. Invite someone you trust — they will only be linked once they consent.
            </p>
          ) : (
            <ul className="mt-4 space-y-3">
              {familyLinks.map((link) => (
                <li key={link.id} className="rounded-3xl border border-line bg-white/85 p-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <span className="text-sm font-semibold text-content-primary">{link.memberName}</span>
                    <span className={`chip ${toneClass(FAMILY_STATUS_TONE[link.status])}`}>
                      {FAMILY_STATUS_LABELS[link.status]}
                    </span>
                  </div>
                  {link.memberPhone && (
                    <p className="mt-1 text-xs text-content-secondary">{link.memberPhone}</p>
                  )}
                  {link.memberRef ? (
                    <p className="mt-1 break-all text-xs text-content-secondary">Reference: {link.memberRef}</p>
                  ) : (
                    <p className="mt-1 text-xs text-warn">No member reference yet — add one so they can consent.</p>
                  )}

                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    {link.status === "invited" && (
                      <>
                        {activeConsent === link.id ? (
                          <div className="flex w-full flex-wrap items-center gap-2">
                            <input
                              className="field flex-1"
                              value={consentRefs[link.id] ?? ""}
                              onChange={(e) => setConsentRefs({ ...consentRefs, [link.id]: e.target.value })}
                              placeholder="Type their member reference to confirm consent"
                              aria-label={`Member reference for ${link.memberName}`}
                            />
                            <button type="button" className="btn-primary" disabled={busy} onClick={() => void recordConsent(link)}>
                              <Check className="h-4 w-4" aria-hidden />
                              Record consent
                            </button>
                            <button
                              type="button"
                              className="btn-ghost"
                              onClick={() => setActiveConsent(null)}
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            className="btn-secondary"
                            onClick={() => setActiveConsent(link.id)}
                          >
                            <UserCheck className="h-4 w-4" aria-hidden />
                            Record their consent
                          </button>
                        )}
                      </>
                    )}

                    {link.status !== "revoked" && (
                      <button type="button" className="btn-secondary" onClick={() => void revoke(link)}>
                        <Repeat className="h-4 w-4" aria-hidden />
                        Revoke
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn-ghost"
                      onClick={() => void remove(link)}
                      aria-label={`Remove ${link.memberName}`}
                    >
                      <Trash2 className="h-4 w-4" aria-hidden />
                      Remove
                    </button>
                  </div>

                  {link.consentAt && (
                    <p className="mt-2 text-xs text-content-secondary">
                      Consent recorded {new Date(link.consentAt).toLocaleString()}.
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      {/* Honest what-this-does / does-not-do */}
      <section className="section-shell mt-12">
        <div className="rounded-3xl border border-line bg-white/80 p-6">
          <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-content-primary">
            <AlertCircle className="h-4 w-4 text-crimson" aria-hidden />
            What family links do and do not do
          </h2>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div className="rounded-2xl border border-line bg-white/70 p-4">
              <p className="text-sm font-semibold text-content-primary">What it does</p>
              <ul className="mt-2 space-y-1.5 text-sm text-content-secondary">
                <li>Lets you invite a family member to your emergency safety circle.</li>
                <li>Links them only after they record their own consent.</li>
                <li>Lets either of you revoke the link at any time.</li>
              </ul>
            </div>
            <div className="rounded-2xl border border-line bg-white/70 p-4">
              <p className="text-sm font-semibold text-content-primary">What it does not do</p>
              <ul className="mt-2 space-y-1.5 text-sm text-content-secondary">
                <li>It never tracks anyone without that person's explicit consent.</li>
                <li>It never creates a permanent or hidden link — every link can be revoked.</li>
                <li>It does not notify anyone on its own; it is not an emergency dispatch service.</li>
              </ul>
            </div>
          </div>
        </div>
      </section>

      <EmergencyBottomNav />
    </div>
  );
}

function toneClass(tone: "ok" | "warn" | "muted"): string {
  if (tone === "ok") return "border-ok/40 bg-ok/10 text-content-primary";
  if (tone === "warn") return "border-warn/40 bg-warn/10 text-content-primary";
  return "border-line bg-blush text-content-secondary";
}
