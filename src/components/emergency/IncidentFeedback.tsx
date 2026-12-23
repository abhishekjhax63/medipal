/**
 * Global feedback for an emergency trigger.
 *
 * `SosOutcomeNotice` reports the result of the most recent trigger — including
 * the honest queued state — and `ActiveIncidentBar` keeps an open incident
 * visible on every route until it is resolved.
 */

import { AnimatePresence, motion } from "framer-motion";
import { AlertTriangle, CheckCircle2, Hospital, PhoneCall, Radio, ShieldCheck, X } from "lucide-react";
import { Link } from "react-router-dom";
import { useEmergency } from "@/context/EmergencyContext";
import { EMERGENCY_DIAL_NUMBERS } from "@/lib/emergency/constants";
import { cn } from "@/lib/cn";

export function SosOutcomeNotice() {
  const { lastOutcome, clearLastOutcome } = useEmergency();

  const open = Boolean(lastOutcome && lastOutcome.error);
  const queued = Boolean(lastOutcome?.queued);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="sos-outcome"
          role="alert"
          initial={{ opacity: 0, y: -18 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -18 }}
          className="fixed inset-x-0 top-20 z-[110] flex justify-center px-4"
        >
          <div
            className={cn(
              "flex w-full max-w-xl items-start gap-3 rounded-3xl border p-4 shadow-glass-lift backdrop-blur-xl",
              queued ? "border-warn/50 bg-warn/15" : "border-danger/40 bg-white/95",
            )}
          >
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-danger" aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-content-primary">
                {queued ? "Your alert is queued — not sent yet" : "Your alert could not be sent"}
              </p>
              <p className="mt-1 text-sm text-content-secondary">{lastOutcome?.error}</p>
              <a
                href={`tel:${EMERGENCY_DIAL_NUMBERS[0].number}`}
                className="mt-2 inline-flex items-center gap-1.5 text-sm font-semibold text-crimson-soft underline underline-offset-2"
              >
                <PhoneCall className="h-3.5 w-3.5" aria-hidden />
                Call {EMERGENCY_DIAL_NUMBERS[0].number}
              </a>
            </div>
            <button
              type="button"
              onClick={clearLastOutcome}
              aria-label="Dismiss"
              className="rounded-full p-1 text-content-secondary transition-colors hover:bg-blush"
            >
              <X className="h-4 w-4" aria-hidden />
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function ActiveIncidentBar() {
  const { activeIncident, resolveIncident, clearLastOutcome } = useEmergency();
  const incident = activeIncident?.incident;
  const isOpen = Boolean(incident && (incident.status === "active" || incident.status === "countdown"));

  return (
    <AnimatePresence>
      {isOpen && incident && (
        <motion.div
          key="active-incident"
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 24 }}
          className="no-print fixed inset-x-0 bottom-20 z-[105] flex justify-center px-3 pb-3 md:bottom-0"
        >
          <div className="flex w-full max-w-3xl flex-col gap-3 rounded-3xl border border-crimson/30 bg-white/95 p-4 shadow-glass-lift backdrop-blur-xl sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="flex items-center gap-2 text-sm font-semibold text-content-primary">
                <Radio className="h-4 w-4 text-crimson" aria-hidden />
                Emergency open · {incident.publicRef}
                {incident.contactsNotified > 0 && (
                  <span className="inline-flex items-center gap-1 text-ok">
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
                    {incident.contactsNotified} notified
                  </span>
                )}
              </p>
              <p className="mt-0.5 text-xs text-content-secondary">
                {activeIncident?.messagingConfigured
                  ? "Contacts were sent your alert and tracking link."
                  : "No messaging provider is connected — contacts were not texted. Call them directly."}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <a href={`tel:${EMERGENCY_DIAL_NUMBERS[1].number}`} className="btn-secondary px-3 py-2 text-xs">
                <PhoneCall className="h-3.5 w-3.5" aria-hidden />
                {EMERGENCY_DIAL_NUMBERS[1].number}
              </a>
              <Link to="/e-upchar/hospitals" className="btn-secondary px-3 py-2 text-xs">
                <Hospital className="h-3.5 w-3.5" aria-hidden />
                Hospitals
              </Link>
              <button
                type="button"
                onClick={() => {
                  clearLastOutcome();
                  void resolveIncident("resolved");
                }}
                className="btn-primary px-4 py-2 text-xs"
              >
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden />
                I&apos;m safe
              </button>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
