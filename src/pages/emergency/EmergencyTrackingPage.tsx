/**
 * Public live-tracking page (spec §3G).
 *
 * Reached through an unguessable, expiring and revocable link. It shows only what
 * the person in the emergency chose to share — never their contacts, never their
 * owner identity. Revoked and expired links are reported as such, not hidden.
 */

import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { AlertCircle, Clock, MapPin, RefreshCw, ShieldCheck, Siren } from "lucide-react";
import { GlassCard } from "@/components/ui/GlassCard";
import { EmergencyApiError, emergencyApi } from "@/services/emergency/api";
import { CONFIDENCE_LABELS, INCIDENT_STATUS_LABELS, TRIGGER_LABELS } from "@/lib/emergency/constants";
import { useNoIndex } from "@/hooks/useNoIndex";
import type { TrackingView } from "@/services/emergency/types";

export default function EmergencyTrackingPage() {
  useNoIndex();
  const { token = "" } = useParams();
  const [view, setView] = useState<TrackingView | null>(null);
  const [error, setError] = useState<{ message: string; code: string } | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setView(await emergencyApi.track(token));
      setError(null);
    } catch (loadError) {
      const apiError = loadError as EmergencyApiError;
      setError({ message: apiError.message, code: apiError.code ?? "REQUEST_FAILED" });
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="relative pb-24">
      <section className="section-shell pt-32 sm:pt-36">
        <p className="eyebrow">Emergency tracking</p>

        {loading && <p className="mt-6 text-sm text-content-secondary">Loading the latest status…</p>}

        {!loading && error && (
          <GlassCard className="mt-6 p-6">
            <h1 className="flex items-center gap-2 font-display text-xl font-semibold text-content-primary">
              <AlertCircle className="h-5 w-5 text-danger" aria-hidden />
              {error.code === "TOKEN_REVOKED"
                ? "This tracking link was revoked"
                : error.code === "TOKEN_EXPIRED"
                  ? "This tracking link has expired"
                  : "This tracking link is not valid"}
            </h1>
            <p className="mt-2 text-sm text-content-secondary">{error.message}</p>
            <p className="mt-4 text-sm text-content-secondary">
              If someone you know may be in danger, call them directly, then call{" "}
              <a href="tel:112" className="font-semibold text-crimson-soft underline underline-offset-2">
                112
              </a>
              .
            </p>
          </GlassCard>
        )}

        {!loading && view && (
          <div className="mt-6 grid gap-6 lg:grid-cols-[1.05fr_0.95fr]">
            <GlassCard className="p-6" hairline>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="flex items-center gap-2 font-display text-lg font-semibold text-content-primary">
                  <Siren className="h-5 w-5 text-crimson" aria-hidden />
                  {view.publicRef}
                </span>
                <span className="chip">{INCIDENT_STATUS_LABELS[view.status] ?? view.status}</span>
              </div>

              <dl className="mt-5 grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-content-secondary">Raised by</dt>
                  <dd className="text-content-primary">{TRIGGER_LABELS[view.trigger]}</dd>
                </div>
                <div>
                  <dt className="text-content-secondary">Confidence</dt>
                  <dd className="text-content-primary">{CONFIDENCE_LABELS[view.triggerConfidence]}</dd>
                </div>
                <div>
                  <dt className="text-content-secondary">Contacts notified</dt>
                  <dd className="text-content-primary">{view.contactsNotified}</dd>
                </div>
                <div>
                  <dt className="text-content-secondary">Last updated</dt>
                  <dd className="text-content-primary">{new Date(view.updatedAt).toLocaleString()}</dd>
                </div>
              </dl>

              <div className="mt-5">
                {view.location ? (
                  <a
                    href={`https://www.openstreetmap.org/?mlat=${view.location.latitude}&mlon=${view.location.longitude}#map=16/${view.location.latitude}/${view.location.longitude}`}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-start gap-3 rounded-2xl border border-line bg-white/70 p-4 transition-colors hover:border-crimson/40"
                  >
                    <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-crimson" aria-hidden />
                    <span className="text-sm">
                      <span className="block font-medium text-content-primary">
                        {view.location.latitude.toFixed(5)}, {view.location.longitude.toFixed(5)}
                      </span>
                      <span className="mt-0.5 block text-xs text-content-secondary">
                        {view.location.accuracyMeters !== null ? `±${view.location.accuracyMeters} m · ` : ""}
                        captured {new Date(view.location.capturedAt).toLocaleTimeString()} · open in map
                      </span>
                    </span>
                  </a>
                ) : (
                  <p className="rounded-2xl border border-line bg-white/70 p-4 text-sm text-content-secondary">
                    No location was shared for this emergency.
                  </p>
                )}
              </div>

              <div className="mt-5 flex flex-wrap items-center gap-3">
                <button type="button" onClick={() => void load()} className="btn-secondary">
                  <RefreshCw className="h-4 w-4" aria-hidden />
                  Refresh
                </button>
                <a href="tel:112" className="btn-primary">
                  Call 112
                </a>
              </div>
            </GlassCard>

            <div className="space-y-6">
              <GlassCard className="p-6">
                <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-content-primary">
                  <ShieldCheck className="h-5 w-5 text-crimson" aria-hidden />
                  Shared medical details
                </h2>
                {view.sharedMedical ? (
                  <dl className="mt-4 space-y-2 text-sm">
                    {view.sharedMedical.fullName && <Row label="Name" value={view.sharedMedical.fullName} />}
                    {view.sharedMedical.bloodGroup && <Row label="Blood group" value={view.sharedMedical.bloodGroup} />}
                    {view.sharedMedical.allergies?.length ? (
                      <Row label="Allergies" value={view.sharedMedical.allergies.join(", ")} />
                    ) : null}
                    {view.sharedMedical.conditions?.length ? (
                      <Row label="Conditions" value={view.sharedMedical.conditions.join(", ")} />
                    ) : null}
                    {view.sharedMedical.medications?.length ? (
                      <Row label="Medications" value={view.sharedMedical.medications.join(", ")} />
                    ) : null}
                    {view.sharedMedical.notes && <Row label="Notes" value={view.sharedMedical.notes} />}
                  </dl>
                ) : (
                  <p className="mt-3 text-sm text-content-secondary">
                    The person chose not to share any medical details.
                  </p>
                )}
              </GlassCard>

              <GlassCard className="p-5">
                <p className="flex items-start gap-2 text-xs text-content-secondary">
                  <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                  This link expires {new Date(view.trackingExpiresAt).toLocaleString()} and can be revoked by the person
                  at any time. MEDIPAL is not a dispatch service.
                </p>
              </GlassCard>

              <Link to="/sos" className="inline-flex text-sm text-content-secondary hover:text-crimson-soft">
                About MEDIPAL emergency SOS
              </Link>
            </div>
          </div>
        )}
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
