/**
 * Emergency incident history.
 *
 * Every incident keeps its real trigger, confidence and notification count, so
 * the record never overstates what happened.
 */

import { useEffect } from "react";
import { Link } from "react-router-dom";
import { AlertCircle, ArrowLeft, Clock3, History, Radio } from "lucide-react";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { EmergencyBottomNav } from "@/components/emergency/EmergencyBottomNav";
import { useEmergency } from "@/context/EmergencyContext";
import {
  CONFIDENCE_LABELS,
  INCIDENT_STATUS_LABELS,
  TRIGGER_LABELS,
} from "@/lib/emergency/constants";

function formatDate(value: string): string {
  try {
    return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
  } catch {
    return value;
  }
}

export default function EmergencyHistoryPage() {
  const { incidents, incidentsError, refreshIncidents, pendingQueueCount, flushQueue, demoMode } = useEmergency();

  useEffect(() => {
    void refreshIncidents();
  }, [refreshIncidents]);

  return (
    <div className="relative pb-28">
      <section className="section-shell pt-32 sm:pt-36">
        <Link to="/sos" className="inline-flex items-center gap-2 text-sm text-content-secondary hover:text-crimson-soft">
          <ArrowLeft className="h-4 w-4" aria-hidden />
          Back to SOS
        </Link>
        <SectionHeading
          className="mt-6"
          eyebrow="Emergency SOS · History"
          title="Your emergency record"
          description="Every alert you have raised, what triggered it and exactly how many contacts were reached."
        />

        {pendingQueueCount > 0 && (
          <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-warn/40 bg-warn/10 p-4 text-sm text-content-primary">
            <span className="flex items-center gap-2">
              <Clock3 className="h-4 w-4 text-warn" aria-hidden />
              {pendingQueueCount} alert{pendingQueueCount > 1 ? "s" : ""} still waiting to be sent from this device.
            </span>
            <button type="button" className="btn-secondary px-4 py-2 text-xs" onClick={() => void flushQueue()}>
              Retry now
            </button>
          </div>
        )}

        {incidentsError && (
          <p className="mt-4 flex items-center gap-2 text-sm text-content-secondary">
            <AlertCircle className="h-4 w-4" aria-hidden />
            History could not be loaded ({incidentsError}).
          </p>
        )}
        {demoMode && (
          <p className="mt-4 text-xs text-content-secondary">Demo mode is on — rehearsals are not saved to your record.</p>
        )}
      </section>

      <section className="section-shell mt-8">
        {incidents.length === 0 ? (
          <p className="rounded-3xl border border-line bg-white/70 p-8 text-center text-sm text-content-secondary">
            <History className="mx-auto mb-3 h-6 w-6 text-content-secondary/60" aria-hidden />
            No emergencies recorded yet.
          </p>
        ) : (
          <ul className="space-y-3">
            {incidents.map((incident) => (
              <li key={incident.id} className="rounded-3xl border border-line bg-white/85 p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <span className="flex items-center gap-2 font-display text-base font-semibold text-content-primary">
                    <Radio className="h-4 w-4 text-crimson" aria-hidden />
                    {incident.publicRef}
                  </span>
                  <span className="chip">{INCIDENT_STATUS_LABELS[incident.status] ?? incident.status}</span>
                </div>
                <dl className="mt-3 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
                  <div className="flex justify-between gap-3 sm:block">
                    <dt className="text-content-secondary">Raised by</dt>
                    <dd className="text-content-primary">{TRIGGER_LABELS[incident.trigger]}</dd>
                  </div>
                  <div className="flex justify-between gap-3 sm:block">
                    <dt className="text-content-secondary">Confidence</dt>
                    <dd className="text-content-primary">{CONFIDENCE_LABELS[incident.triggerConfidence]}</dd>
                  </div>
                  <div className="flex justify-between gap-3 sm:block">
                    <dt className="text-content-secondary">When</dt>
                    <dd className="text-content-primary">{formatDate(incident.activatedAt)}</dd>
                  </div>
                  <div className="flex justify-between gap-3 sm:block">
                    <dt className="text-content-secondary">Contacts reached</dt>
                    <dd className="text-content-primary">{incident.contactsNotified}</dd>
                  </div>
                </dl>
              </li>
            ))}
          </ul>
        )}
      </section>

      <EmergencyBottomNav />
    </div>
  );
}
