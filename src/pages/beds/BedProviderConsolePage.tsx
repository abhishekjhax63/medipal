/**
 * Smart Hospital & Bed Finder — the private operator console (spec §3).
 *
 * Two clearly separated jobs. Platform admins register a facility, verify it,
 * and issue a one-time reporting token. A verified facility then reports its own
 * bed counts with that token. Nothing here is estimated: a failure is always
 * rendered as a failure carrying the server's own message, and a save is only
 * ever announced once the call has actually resolved.
 *
 * The admin key and the reporting token live in React state for this tab only.
 * They are never written to localStorage, sessionStorage, the URL or a log.
 */

import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  ArrowLeft,
  Building2,
  Check,
  History,
  KeyRound,
  Loader2,
  ScrollText,
  ShieldCheck,
} from "lucide-react";
import { GlassCard } from "@/components/ui/GlassCard";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { useNoIndex } from "@/hooks/useNoIndex";
import { bedApi } from "@/services/beds/api";
import {
  BED_CATEGORIES,
  BED_CATEGORY_LABEL,
  type BedCategory,
  type BedProvider,
} from "@/services/beds/types";

/* ------------------------------------------------------------------ */
/* Route entry                                                         */
/* ------------------------------------------------------------------ */

export default function BedProviderConsolePage() {
  useNoIndex();
  const [adminKey, setAdminKey] = useState("");

  return (
    <div className="relative pb-24">
      <section className="section-shell pt-32 sm:pt-36">
        <Link
          to="/hospital-beds"
          className="inline-flex items-center gap-2 text-sm text-content-secondary hover:text-crimson-soft"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden />
          Back to the bed finder
        </Link>
        <SectionHeading
          className="mt-6"
          eyebrow="Hospital beds · Operator console"
          title="Report and verify hospital bed availability"
          description="This is a private page, excluded from search engines. A hospital's counts are published only once the facility is verified and it reports them itself — MEDIPAL never fills the gap."
        />
        <p className="mt-4 inline-flex items-start gap-2 rounded-2xl border border-line bg-blush-soft px-4 py-2.5 text-sm text-content-secondary">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-crimson" aria-hidden />
          No key or token entered here is stored on this device — everything lives in this tab's memory only.
        </p>
      </section>

      <section className="section-shell mt-10 grid gap-6 lg:grid-cols-2">
        <AdminArea adminKey={adminKey} onAdminKeyChange={setAdminKey} />
        <ProviderReportArea adminKey={adminKey} />
      </section>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* (a) Platform admin                                                  */
/* ------------------------------------------------------------------ */

function AdminArea({
  adminKey,
  onAdminKeyChange,
}: {
  adminKey: string;
  onAdminKeyChange: (value: string) => void;
}) {
  const [verifiedBy, setVerifiedBy] = useState("");
  const [providers, setProviders] = useState<readonly BedProvider[]>([]);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function loadProviders() {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const result = await bedApi.admin.list(adminKey);
      setProviders(result.providers);
      setHasLoaded(true);
      setMessage(`${result.providers.length} facility record(s) loaded.`);
    } catch (caught) {
      setError(errorText(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <GlassCard className="p-6" hairline>
      <h2 className="flex items-center gap-2 font-display text-xl font-semibold text-content-primary">
        <ShieldCheck className="h-5 w-5 text-crimson" aria-hidden />
        Platform admin
      </h2>
      <p className="mt-1 text-sm text-content-secondary">
        Enter the MEDIPAL platform-admin key to manage facilities. The key is sent only to MEDIPAL's own server and
        kept in this tab's memory.
      </p>

      <div className="mt-5 space-y-4">
        <label className="block">
          <span className="field-label">Platform-admin key</span>
          <input
            type="password"
            className="field font-mono"
            value={adminKey}
            onChange={(event) => onAdminKeyChange(event.target.value)}
            autoComplete="off"
            spellCheck={false}
            placeholder="Paste the admin key"
          />
        </label>
        <label className="block">
          <span className="field-label">Verified by (name)</span>
          <input
            className="field"
            value={verifiedBy}
            onChange={(event) => setVerifiedBy(event.target.value)}
            placeholder="Who confirmed this facility"
          />
        </label>
        <button type="button" onClick={() => void loadProviders()} disabled={busy} className="btn-secondary gap-2">
          {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Building2 className="h-4 w-4" aria-hidden />}
          Load facilities
        </button>
        <Feedback error={error} message={message} />
      </div>

      <CreateFacilityForm adminKey={adminKey} onCreated={() => void loadProviders()} />

      {hasLoaded && (
        <div className="mt-5 border-t border-line pt-5">
          <h3 className="text-sm font-semibold text-content-primary">
            {providers.length} facility record{providers.length === 1 ? "" : "s"}
          </h3>
          {providers.length === 0 ? (
            <p className="mt-2 text-sm text-content-secondary">No facilities are on record yet. Create one above.</p>
          ) : (
            <ul className="mt-3 space-y-3">
              {providers.map((provider) => (
                <li key={provider.reference}>
                  <ProviderRow
                    adminKey={adminKey}
                    verifiedBy={verifiedBy}
                    provider={provider}
                    onChanged={() => void loadProviders()}
                  />
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </GlassCard>
  );
}

const EMPTY_FACILITY = {
  facilityName: "",
  facilityType: "hospital",
  registrationNumber: "",
  address: "",
  city: "",
  district: "",
  state: "",
  postalCode: "",
  contactPhone: "",
  website: "",
  notes: "",
};

function CreateFacilityForm({ adminKey, onCreated }: { adminKey: string; onCreated: () => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [form, setForm] = useState({ ...EMPTY_FACILITY });

  function update(key: keyof typeof EMPTY_FACILITY, value: string) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (form.facilityName.trim().length < 2) {
      setError("Enter the facility's name (at least 2 characters).");
      setMessage(null);
      return;
    }
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const result = await bedApi.admin.create(adminKey, {
        facilityName: form.facilityName.trim(),
        facilityType: form.facilityType,
        registrationNumber: form.registrationNumber.trim() || undefined,
        address: form.address.trim() || undefined,
        city: form.city.trim() || undefined,
        district: form.district.trim() || undefined,
        state: form.state.trim() || undefined,
        postalCode: form.postalCode.trim() || undefined,
        contactPhone: form.contactPhone.trim() || undefined,
        website: form.website.trim() || undefined,
        notes: form.notes.trim() || undefined,
      });
      setMessage(`Facility created: ${result.provider.reference}. Verify it before issuing a reporting token.`);
      setForm({ ...EMPTY_FACILITY });
      onCreated();
    } catch (caught) {
      setError(errorText(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-5 border-t border-line pt-5">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="btn-secondary px-3.5 py-2 text-[0.8rem]"
      >
        {open ? "Close" : "Create a facility"}
      </button>

      {open && (
        <form onSubmit={submit} className="mt-4 grid gap-3">
          <label className="block">
            <span className="field-label">Facility name</span>
            <input
              className="field"
              value={form.facilityName}
              onChange={(event) => update("facilityName", event.target.value)}
              placeholder="As registered with the health authority"
            />
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="field-label">Facility type</span>
              <select
                className="field"
                value={form.facilityType}
                onChange={(event) => update("facilityType", event.target.value)}
              >
                <option value="hospital">Hospital</option>
                <option value="nursing_home">Nursing home</option>
                <option value="clinic">Clinic</option>
                <option value="other">Other</option>
              </select>
            </label>
            <label className="block">
              <span className="field-label">Registration number</span>
              <input
                className="field"
                value={form.registrationNumber}
                onChange={(event) => update("registrationNumber", event.target.value)}
              />
            </label>
            <label className="block">
              <span className="field-label">City</span>
              <input className="field" value={form.city} onChange={(event) => update("city", event.target.value)} />
            </label>
            <label className="block">
              <span className="field-label">District</span>
              <input
                className="field"
                value={form.district}
                onChange={(event) => update("district", event.target.value)}
              />
            </label>
            <label className="block">
              <span className="field-label">State</span>
              <input className="field" value={form.state} onChange={(event) => update("state", event.target.value)} />
            </label>
            <label className="block">
              <span className="field-label">PIN code</span>
              <input
                className="field"
                inputMode="numeric"
                value={form.postalCode}
                onChange={(event) => update("postalCode", event.target.value)}
              />
            </label>
            <label className="block">
              <span className="field-label">Contact phone</span>
              <input
                className="field"
                inputMode="tel"
                value={form.contactPhone}
                onChange={(event) => update("contactPhone", event.target.value)}
              />
            </label>
            <label className="block">
              <span className="field-label">Website</span>
              <input
                className="field"
                value={form.website}
                onChange={(event) => update("website", event.target.value)}
              />
            </label>
          </div>
          <label className="block">
            <span className="field-label">Address</span>
            <input className="field" value={form.address} onChange={(event) => update("address", event.target.value)} />
          </label>
          <label className="block">
            <span className="field-label">Notes</span>
            <input className="field" value={form.notes} onChange={(event) => update("notes", event.target.value)} />
          </label>
          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" disabled={busy} className="btn-primary">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Building2 className="h-4 w-4" aria-hidden />}
              Create facility
            </button>
          </div>
          <Feedback error={error} message={message} />
        </form>
      )}
    </div>
  );
}

function ProviderRow({
  adminKey,
  verifiedBy,
  provider,
  onChanged,
}: {
  adminKey: string;
  verifiedBy: string;
  provider: BedProvider;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState<null | "verify" | "token" | "history">(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [issued, setIssued] = useState<{ token: string; notice: string } | null>(null);
  const [events, setEvents] = useState<readonly Record<string, unknown>[] | null>(null);

  async function verify() {
    setBusy("verify");
    setError(null);
    setMessage(null);
    try {
      const result = await bedApi.admin.update(adminKey, provider.reference, {
        verificationStatus: "verified",
        verifiedBy: verifiedBy.trim(),
      });
      setMessage(`${result.provider.facilityName} is now marked ${result.provider.verificationStatus}.`);
      onChanged();
    } catch (caught) {
      setError(errorText(caught));
    } finally {
      setBusy(null);
    }
  }

  async function issueToken() {
    setBusy("token");
    setError(null);
    setMessage(null);
    try {
      const result = await bedApi.admin.issueToken(adminKey, provider.reference);
      setIssued({ token: result.token, notice: result.notice });
      setMessage("Reporting token issued. It is shown once below — copy it now.");
      onChanged();
    } catch (caught) {
      setError(errorText(caught));
    } finally {
      setBusy(null);
    }
  }

  async function loadHistory() {
    setBusy("history");
    setError(null);
    setMessage(null);
    try {
      const result = await bedApi.admin.history(adminKey, provider.reference);
      setEvents(result.events);
    } catch (caught) {
      setError(errorText(caught));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="rounded-2xl border border-line bg-white/70 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2">
            <span className="font-display text-sm font-semibold text-content-primary">{provider.facilityName}</span>
            <span className="chip">{provider.verificationStatus.replace("_", " ")}</span>
          </p>
          <p className="mt-0.5 text-[0.74rem] text-content-secondary">
            <span className="font-mono">{provider.reference}</span> · {provider.facilityType}
            {provider.contactPhone ? ` · ${provider.contactPhone}` : " · no phone on record"}
          </p>
          <p className="mt-0.5 text-[0.74rem] text-content-secondary">
            {[provider.city, provider.district, provider.state].filter(Boolean).join(", ") || "Location not recorded"}
            {" · token "}
            {provider.hasProviderToken ? "issued" : "not issued"}
          </p>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap gap-2 border-t border-line pt-3">
        <button
          type="button"
          onClick={() => void verify()}
          disabled={busy !== null}
          className="btn-secondary px-3 py-1.5 text-[0.74rem]"
        >
          {busy === "verify" ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
          ) : (
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden />
          )}
          Mark verified
        </button>
        <button
          type="button"
          onClick={() => void issueToken()}
          disabled={busy !== null}
          className="btn-secondary px-3 py-1.5 text-[0.74rem]"
        >
          {busy === "token" ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
          ) : (
            <KeyRound className="h-3.5 w-3.5" aria-hidden />
          )}
          Issue reporting token
        </button>
        <button
          type="button"
          onClick={() => void loadHistory()}
          disabled={busy !== null}
          className="btn-secondary px-3 py-1.5 text-[0.74rem]"
        >
          {busy === "history" ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
          ) : (
            <History className="h-3.5 w-3.5" aria-hidden />
          )}
          View history
        </button>
      </div>

      <Feedback error={error} message={message} />

      {issued && (
        <div className="mt-3 rounded-2xl border border-warn/40 bg-warn/10 px-3.5 py-3">
          <p className="flex items-start gap-2 text-xs font-medium leading-relaxed text-content-primary">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warn" aria-hidden />
            Copy this token now. MEDIPAL stores only a hash of it and cannot show it again.
          </p>
          <code className="mt-2 block break-all rounded-xl border border-line bg-white/85 px-3 py-2 font-mono text-xs text-content-primary">
            {issued.token}
          </code>
          <p className="mt-2 text-[0.72rem] leading-relaxed text-content-secondary">{issued.notice}</p>
        </div>
      )}

      {events && (
        <div className="mt-3">
          <p className="flex items-center gap-1.5 text-[0.7rem] font-semibold uppercase tracking-[0.16em] text-content-secondary">
            <ScrollText className="h-3.5 w-3.5" aria-hidden />
            Report history ({events.length})
          </p>
          {events.length === 0 ? (
            <p className="mt-1.5 text-xs text-content-secondary">No reports recorded for this facility yet.</p>
          ) : (
            <ul className="mt-1.5 space-y-1.5">
              {events.map((event, index) => (
                <li
                  key={index}
                  className="rounded-xl border border-line bg-white/70 px-3 py-2 text-[0.72rem] text-content-secondary"
                >
                  <span className="font-medium text-content-primary">{displayValue(event.category)}</span>
                  {" · "}
                  {displayValue(event.bedsAvailable)} of {displayValue(event.bedsTotal)} free
                  {" · "}
                  {displayValue(event.source)}
                  {" · "}
                  {displayValue(event.reportedAt)}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* (b) Provider reporting                                              */
/* ------------------------------------------------------------------ */

function ProviderReportArea({ adminKey }: { adminKey: string }) {
  const [providerRef, setProviderRef] = useState("");
  const [providerToken, setProviderToken] = useState("");
  const [category, setCategory] = useState<BedCategory>(BED_CATEGORIES[0]);
  const [bedsTotal, setBedsTotal] = useState("");
  const [bedsAvailable, setBedsAvailable] = useState("");
  const [oxygenSupported, setOxygenSupported] = useState(false);
  const [ventilatorSupported, setVentilatorSupported] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const total = parseBedCount(bedsTotal);
    const available = parseBedCount(bedsAvailable);
    if (total === "invalid" || available === "invalid") {
      setError("Bed counts must be whole numbers of 0 or more — or leave a field blank when the figure is not stated.");
      setMessage(null);
      return;
    }
    if (providerRef.trim().length < 3) {
      setError("Enter the facility reference MEDIPAL issued, for example HBP-XXXXXXXXXX.");
      setMessage(null);
      return;
    }
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const result = await bedApi.report(
        {
          providerToken: providerToken.trim() || undefined,
          adminKey: adminKey.trim() || undefined,
        },
        {
          providerRef: providerRef.trim(),
          category,
          bedsTotal: total,
          bedsAvailable: available,
          oxygenSupported,
          ventilatorSupported,
          note: note.trim() || undefined,
        },
      );
      setMessage(`Saved. ${result.notice} (facility ${result.providerRef})`);
    } catch (caught) {
      setError(errorText(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <GlassCard className="p-6" hairline>
      <h2 className="flex items-center gap-2 font-display text-xl font-semibold text-content-primary">
        <Building2 className="h-5 w-5 text-crimson" aria-hidden />
        Provider reporting
      </h2>
      <p className="mt-1 text-sm text-content-secondary">
        A verified facility reports its own bed counts with the token MEDIPAL issued. Leave a count blank when the
        facility has not stated it — a blank is shown to the public as “not reported”.
      </p>
      <p className="mt-2 text-xs text-content-secondary">
        If the platform-admin key above is filled in, this report is filed as an admin-console entry; otherwise the
        provider token is used.
      </p>

      <form onSubmit={submit} className="mt-5 grid gap-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="field-label">Facility reference</span>
            <input
              className="field font-mono"
              value={providerRef}
              onChange={(event) => setProviderRef(event.target.value)}
              placeholder="HBP-…"
            />
          </label>
          <label className="block">
            <span className="field-label">Reporting token</span>
            <input
              type="password"
              className="field font-mono"
              value={providerToken}
              onChange={(event) => setProviderToken(event.target.value)}
              autoComplete="off"
              spellCheck={false}
              placeholder="Paste the token"
            />
          </label>
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <label className="block">
            <span className="field-label">Bed category</span>
            <select
              className="field"
              value={category}
              onChange={(event) => setCategory(event.target.value as BedCategory)}
            >
              {BED_CATEGORIES.map((option) => (
                <option key={option} value={option}>
                  {BED_CATEGORY_LABEL[option]}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="field-label">Beds total</span>
            <input
              type="number"
              min={0}
              inputMode="numeric"
              className="field"
              value={bedsTotal}
              onChange={(event) => setBedsTotal(event.target.value)}
              placeholder="Blank if not stated"
            />
          </label>
          <label className="block">
            <span className="field-label">Beds available</span>
            <input
              type="number"
              min={0}
              inputMode="numeric"
              className="field"
              value={bedsAvailable}
              onChange={(event) => setBedsAvailable(event.target.value)}
              placeholder="Blank if not stated"
            />
          </label>
        </div>

        <div className="flex flex-wrap gap-4">
          <label className="flex items-center gap-2.5 text-sm text-content-primary">
            <input
              type="checkbox"
              className="h-4 w-4 accent-crimson"
              checked={oxygenSupported}
              onChange={(event) => setOxygenSupported(event.target.checked)}
            />
            Oxygen supported
          </label>
          <label className="flex items-center gap-2.5 text-sm text-content-primary">
            <input
              type="checkbox"
              className="h-4 w-4 accent-crimson"
              checked={ventilatorSupported}
              onChange={(event) => setVentilatorSupported(event.target.checked)}
            />
            Ventilator supported
          </label>
        </div>

        <label className="block">
          <span className="field-label">Note</span>
          <input className="field" value={note} onChange={(event) => setNote(event.target.value)} />
        </label>

        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" disabled={busy} className="btn-primary">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Building2 className="h-4 w-4" aria-hidden />}
            Submit report
          </button>
        </div>
        <Feedback error={error} message={message} />
      </form>
    </GlassCard>
  );
}

/* ------------------------------------------------------------------ */
/* Shared helpers                                                      */
/* ------------------------------------------------------------------ */

/** Blank means the facility did not state a figure; anything else must be a whole number. */
function parseBedCount(raw: string): number | null | "invalid" {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const value = Number(trimmed);
  if (!Number.isInteger(value) || value < 0) return "invalid";
  return value;
}

function errorText(caught: unknown): string {
  if (caught instanceof Error && caught.message) return caught.message;
  return "The request failed. Check your connection and try again.";
}

function displayValue(value: unknown): string {
  if (value === null || value === undefined) return "not stated";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  try {
    return JSON.stringify(value);
  } catch {
    return "unavailable";
  }
}

function Feedback({ error, message }: { error: string | null; message: string | null }) {
  return (
    <>
      {error && (
        <p
          className="flex items-start gap-2 rounded-2xl border border-danger/40 bg-danger/5 px-3.5 py-2.5 text-sm text-danger"
          role="alert"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          {error}
        </p>
      )}
      {message && (
        <p
          className="flex items-start gap-2 rounded-2xl border border-ok/40 bg-ok/5 px-3.5 py-2.5 text-sm text-ok"
          role="status"
        >
          <Check className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          {message}
        </p>
      )}
    </>
  );
}
