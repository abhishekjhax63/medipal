/**
 * Direct-dial list of official emergency numbers.
 *
 * These are plain `tel:` links. MEDIPAL does not place the call, does not route
 * it and cannot observe whether it connected — the label says so.
 */

import { PhoneCall } from "lucide-react";
import { useEmergency } from "@/context/EmergencyContext";
import { EMERGENCY_DIAL_NUMBERS } from "@/lib/emergency/constants";
import { cn } from "@/lib/cn";

type EmergencyNumbersPanelProps = {
  className?: string;
  compact?: boolean;
};

export function EmergencyNumbersPanel({ className, compact = false }: EmergencyNumbersPanelProps) {
  const { info } = useEmergency();
  const numbers = info?.emergencyNumbers?.length
    ? info.emergencyNumbers.map((n) => ({ label: n.label, number: n.number, notes: n.notes }))
    : EMERGENCY_DIAL_NUMBERS.map((n) => ({ label: n.label, number: n.number, notes: "" }));

  return (
    <div className={cn("grid gap-3", compact ? "sm:grid-cols-2" : "sm:grid-cols-2", className)}>
      {numbers.map((entry) => (
        <a
          key={`${entry.number}-${entry.label}`}
          href={`tel:${entry.number}`}
          className="group flex items-center justify-between gap-3 rounded-2xl border border-line bg-white/80 px-4 py-3 backdrop-blur-md transition-all duration-300 ease-smooth hover:-translate-y-0.5 hover:border-crimson/40 hover:shadow-glass"
        >
          <span className="min-w-0">
            <span className="block truncate text-sm font-semibold text-content-primary">{entry.label}</span>
            {entry.notes && !compact && (
              <span className="mt-0.5 block truncate text-xs text-content-secondary">{entry.notes}</span>
            )}
          </span>
          <span className="flex shrink-0 items-center gap-2 font-display text-xl font-bold text-crimson-soft">
            {entry.number}
            <PhoneCall className="h-4 w-4 opacity-70 transition-transform duration-300 group-hover:scale-110" aria-hidden />
          </span>
        </a>
      ))}
    </div>
  );
}
