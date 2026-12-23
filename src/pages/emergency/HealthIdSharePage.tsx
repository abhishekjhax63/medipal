/**
 * Public read-only Emergency Health ID (spec §11), opened at /health-id/:token.
 *
 * This is the only unauthenticated view in the module. The token IS the
 * capability: the server re-checks scope, expiry and revocation on every read,
 * and every withheld field arrives as `null` — a null field renders nothing at
 * all, so a rescuer never sees a misleading empty row.
 */

import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { AlertCircle, Clock, Droplet, HeartPulse, Info, PhoneCall, ShieldCheck } from "lucide-react";
import { useNoIndex } from "@/hooks/useNoIndex";
import { HealthIdApiError, healthIdApi } from "@/services/healthId/api";
import type { HealthIdContact, HealthIdPublicShare } from "@/services/healthId/types";

type LoadError = { message: string; code: string; status: number };

const telHref = (phone: string) => `tel:${phone.replace(/[^\d+]/g, "")}`;

export default function HealthIdSharePage() {
  useNoIndex();
  const { token = "" } = useParams();
  const [data, setData] = useState<HealthIdPublicShare | null>(null);
  const [error, setError] = useState<LoadError | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    healthIdApi
      .readPublic(token)
      .then((share) => {
        if (cancelled) return;
        setData(share);
        setError(null);
      })
      .catch((readError) => {
        if (cancelled) return;
        const apiError = readError as HealthIdApiError;
        setError({
          message: apiError.message,
          code: apiError.code ?? "REQUEST_FAILED",
          status: apiError.status ?? 0,
        });
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  if (loading) {
    return (
      <div className="section-shell pt-32 sm:pt-36">
        <p className="eyebrow">Emergency Health ID</p>
        <p className="mt-6 text-sm text-content-secondary">Loading this health ID…</p>
      </div>
    );
  }

  if (error || !data) {
    const code = error?.code ?? "REQUEST_FAILED";
    const heading =
      code === "SHARE_REVOKED"
        ? "This health ID link was revoked"
        : code === "SHARE_EXPIRED"
          ? "This health ID link has expired"
          : code === "NOT_FOUND"
            ? "This health ID link is not valid"
            : "This health ID link could not be opened";

    return (
      <div className="section-shell pt-32 sm:pt-36">
        <p className="eyebrow">Emergency Health ID</p>
        <div className="mt-6 rounded-3xl border border-line bg-white/85 p-6 backdrop-blur-md">
          <h1 className="flex items-center gap-2 font-display text-xl font-semibold text-content-primary">
            <AlertCircle className="h-5 w-5 text-danger" aria-hidden />
            {heading}
          </h1>
          <p className="mt-2 text-sm text-content-secondary">
            {error?.message ??
              "The link you opened is not valid right now. Ask the person to send you a fresh link."}
          </p>
          <p className="mt-4 text-sm text-content-secondary">
            The link is no longer valid, so nothing is shown. If someone may be in danger, call{" "}
            <a href="tel:112" className="font-semibold text-crimson-soft underline underline-offset-2">
              112
            </a>
            .
          </p>
          <Link to="/sos" className="mt-4 inline-flex text-sm text-content-secondary hover:text-crimson-soft">
            About MEDIPAL emergency SOS
          </Link>
        </div>
      </div>
    );
  }

  const { profile } = data;
  const hasAllergies = Boolean(profile.allergies && profile.allergies.length > 0);
  const hasConditions = Boolean(profile.conditions && profile.conditions.length > 0);
  const hasMedications = Boolean(profile.medications && profile.medications.length > 0);
  const hasContacts = Boolean(profile.contacts && profile.contacts.length > 0);

  return (
    <div className="relative pb-24">
      <section className="section-shell pt-32 sm:pt-36">
        <p className="eyebrow">Emergency Health ID</p>

        {/* ---- first-responder header ---- */}
        <div
          className="mt-6 rounded-3xl px-6 py-8 text-white shadow-lg"
          style={{ background: "radial-gradient(120% 120% at 50% 0%, #f04452 0%, #e91e4d 46%, #c2183a 100%)" }}
        >
          <p className="font-manrope text-[0.7rem] font-semibold uppercase tracking-[0.28em] text-white/80">
            Emergency summary
          </p>
          {profile.fullName && (
            <h1 className="mt-2 font-display text-4xl font-bold leading-tight">{profile.fullName}</h1>
          )}
          {profile.bloodGroup && (
            <p className="mt-3 inline-flex items-center gap-2 rounded-full bg-white/20 px-4 py-2 font-display text-2xl font-bold">
              <Droplet className="h-6 w-6" aria-hidden />
              Blood group {profile.bloodGroup}
            </p>
          )}
          {!profile.fullName && !profile.bloodGroup && (
            <h1 className="mt-2 font-display text-2xl font-bold">Shared health summary</h1>
          )}
        </div>

        {/* ---- honesty notice ---- */}
        <div className="mt-4 flex gap-3 rounded-3xl border border-line bg-blush-soft p-5">
          <Info className="mt-0.5 h-5 w-5 shrink-0 text-crimson" aria-hidden />
          <div className="text-sm text-content-secondary">
            <p className="text-content-primary">{data.notice}</p>
            <p className="mt-1">
              This is a user-entered summary, not a medical record and not a diagnosis. It is shown because
              {" "}
              {data.sharedBy} chose to share these sections.
            </p>
          </div>
        </div>

        <div className="mt-6 grid gap-6 lg:grid-cols-[1.05fr_0.95fr]">
          <div className="rounded-3xl border border-line bg-white/85 p-6 backdrop-blur-md">
            <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-content-primary">
              <HeartPulse className="h-5 w-5 text-crimson" aria-hidden />
              Shared details
            </h2>

            <dl className="mt-4 space-y-2 text-sm">
              {profile.fullName && <Row label="Full name" value={profile.fullName} />}
              {profile.bloodGroup && <Row label="Blood group" value={profile.bloodGroup} />}
              {profile.dateOfBirth && <Row label="Date of birth" value={profile.dateOfBirth} />}
              {hasAllergies && <Row label="Allergies" value={profile.allergies!.join(", ")} />}
              {hasConditions && <Row label="Existing conditions" value={profile.conditions!.join(", ")} />}
              {hasMedications && <Row label="Current medications" value={profile.medications!.join(", ")} />}
              {profile.organDonor !== null && (
                <Row label="Organ donor" value={profile.organDonor ? "Yes — registered organ donor" : "No"} />
              )}
              {profile.notes && <Row label="Notes" value={profile.notes} />}
            </dl>

            {!profile.fullName &&
              !profile.bloodGroup &&
              !profile.dateOfBirth &&
              !hasAllergies &&
              !hasConditions &&
              !hasMedications &&
              profile.organDonor === null &&
              !profile.notes && (
                <p className="mt-3 text-sm text-content-secondary">
                  The holder shared no medical detail fields for this link.
                </p>
              )}
          </div>

          <div className="space-y-6">
            {hasContacts && (
              <div className="rounded-3xl border border-line bg-white/85 p-6 backdrop-blur-md">
                <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-content-primary">
                  <PhoneCall className="h-5 w-5 text-crimson" aria-hidden />
                  Emergency contacts
                </h2>
                <ul className="mt-4 space-y-2">
                  {profile.contacts!.map((contact, index) => (
                    <ContactRow key={`${contact.name}-${index}`} contact={contact} />
                  ))}
                </ul>
              </div>
            )}

            <div className="rounded-3xl border border-line bg-white/85 p-5">
              <p className="flex items-start gap-2 text-xs text-content-secondary">
                <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                This link expires {new Date(data.expiresAt).toLocaleString()} and can be revoked by the holder at any
                time. MEDIPAL is not a dispatch service.
              </p>
              <p className="mt-3 flex items-start gap-2 text-xs text-content-secondary">
                <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ok" aria-hidden />
                Only the sections the holder selected are ever shown. Everything else stays hidden.
              </p>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4 border-b border-line/70 pb-2 last:border-0">
      <dt className="text-content-secondary">{label}</dt>
      <dd className="text-right text-content-primary">{value}</dd>
    </div>
  );
}

function ContactRow({ contact }: { contact: HealthIdContact }) {
  return (
    <li>
      <a
        href={telHref(contact.phone)}
        className="flex items-center justify-between gap-4 rounded-2xl border border-line bg-white/70 px-4 py-3 transition-colors hover:border-crimson/40"
      >
        <span className="flex items-center gap-2 text-sm text-content-primary">
          <PhoneCall className="h-4 w-4 shrink-0 text-crimson" aria-hidden />
          {contact.name}
          {contact.relation && <span className="text-content-secondary">· {contact.relation}</span>}
        </span>
        <span className="text-sm font-medium text-crimson-soft">{contact.phone}</span>
      </a>
    </li>
  );
}
