/**
 * Honest delivery status for an incident's notifications.
 *
 * A queued alert is never shown as delivered. When no messaging provider is
 * configured, the panel says so plainly and points the user at calling instead.
 */

import { AlertCircle, CheckCircle2, Clock, MinusCircle, XCircle } from "lucide-react";
import { NOTIFICATION_STATUS_LABELS, NOTIFICATION_STATUS_TONE } from "@/lib/emergency/constants";
import type { EmergencyNotification, NotificationStatus } from "@/services/emergency/types";
import { cn } from "@/lib/cn";

const ICONS: Record<NotificationStatus, typeof CheckCircle2> = {
  sent: CheckCircle2,
  queued: Clock,
  failed: XCircle,
  not_configured: MinusCircle,
  skipped: MinusCircle,
};

const TONE_CLASS: Record<"ok" | "warn" | "muted" | "danger", string> = {
  ok: "text-ok",
  warn: "text-warn",
  muted: "text-content-secondary",
  danger: "text-danger",
};

type DeliveryStatusListProps = {
  notifications: EmergencyNotification[];
  messagingConfigured: boolean;
  className?: string;
};

export function DeliveryStatusList({ notifications, messagingConfigured, className }: DeliveryStatusListProps) {
  return (
    <div className={cn("space-y-3", className)}>
      {!messagingConfigured && (
        <div className="flex items-start gap-3 rounded-2xl border border-warn/40 bg-warn/10 p-4 text-sm text-content-primary">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-warn" aria-hidden />
          <p>
            No messaging provider is connected to this MEDIPAL deployment, so automatic texts could not be sent.
            Your contacts were <strong>not</strong> messaged. Call them and call {""}
            <a href="tel:112" className="font-semibold text-crimson-soft underline underline-offset-2">
              112
            </a>{" "}
            directly.
          </p>
        </div>
      )}

      {notifications.length === 0 ? (
        <p className="rounded-2xl border border-line bg-white/70 p-4 text-sm text-content-secondary">
          No contact was notified for this incident.
        </p>
      ) : (
        <ul className="space-y-2">
          {notifications.map((notification) => {
            const tone = NOTIFICATION_STATUS_TONE[notification.status];
            const Icon = ICONS[notification.status];
            return (
              <li
                key={notification.id}
                className="flex items-center justify-between gap-3 rounded-2xl border border-line bg-white/80 px-4 py-3"
              >
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium text-content-primary">
                    {notification.contactLabel}
                  </span>
                  <span className="mt-0.5 block truncate text-xs text-content-secondary">
                    {notification.destination}
                    {notification.provider ? ` · via ${notification.provider}` : ""}
                  </span>
                </span>
                <span className={cn("flex shrink-0 items-center gap-1.5 text-xs font-semibold", TONE_CLASS[tone])}>
                  <Icon className="h-4 w-4" aria-hidden />
                  {NOTIFICATION_STATUS_LABELS[notification.status]}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
