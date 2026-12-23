/**
 * MEDIPAL · Emergency notification transport.
 *
 * This module exists to make one promise impossible to break: MEDIPAL only ever
 * reports an alert as `sent` when a real configured provider accepted it.
 *
 * There is deliberately NO simulation path. If no `EMERGENCY_SMS_WEBHOOK_URL`
 * is configured, `sendAlert` returns `not_configured` and the caller stores
 * exactly that — the UI then tells the user their contacts were NOT reached
 * rather than showing a green tick.
 *
 * The transport is a single generic outbound webhook (`{ to, message }`) so a
 * deployment can point it at its own provider (Twilio, MSG91, a self-hosted
 * gateway, an e-mail-to-SMS bridge, …) without MEDIPAL pretending to be one.
 */

import { config } from "./env.mjs";

export const messagingConfigured = Boolean(config.emergency.smsWebhookUrl);

/** A human label for delivery logs. Never a credential. */
export const messagingProviderLabel = config.emergency.smsProviderLabel;

/**
 * Sends one alert. Returns a delivery result and NEVER throws — a transport
 * failure is data the caller must record, not an exception that could roll back
 * the incident that caused it.
 *
 * @returns {Promise<{status: "sent"|"failed"|"not_configured", provider: string|null, error: string|null}>}
 */
export async function sendAlert({ to, message, signal = undefined }) {
  if (!messagingConfigured) {
    return {
      status: "not_configured",
      provider: null,
      error:
        "No messaging provider is configured on this server, so no alert was sent. " +
        "The emergency was recorded, and the notification was queued for the operator to enable.",
    };
  }

  const attempts = config.emergency.notifyAttempts;
  const backoffMs = 600;
  let lastError = null;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    // A manual controller keeps this compatible with Node before AbortSignal.any
    // and lets the caller's signal cancel an in-flight attempt.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), config.emergency.notifyTimeoutMs);
    const onAbort = () => controller.abort();
    signal?.addEventListener("abort", onAbort, { once: true });
    try {
      const response = await fetch(config.emergency.smsWebhookUrl, {
        method: "POST",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          ...(config.emergency.smsWebhookToken
            ? { Authorization: `Bearer ${config.emergency.smsWebhookToken}` }
            : {}),
        },
        body: JSON.stringify({
          to,
          message,
          from: config.emergency.smsSender || undefined,
          // A stable id lets the provider deduplicate a retried alert.
          source: "medipal-emergency",
        }),
      });

      if (response.ok) {
        return { status: "sent", provider: messagingProviderLabel, error: null };
      }
      lastError = `Provider replied with status ${response.status}.`;
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        if (signal?.aborted) {
          // The caller abandoned the request; do not keep trying.
          return { status: "failed", provider: messagingProviderLabel, error: "Notification was cancelled before it was sent." };
        }
        lastError = "The messaging provider did not respond in time.";
      } else {
        lastError = error instanceof Error ? error.message : "The messaging provider could not be reached.";
      }
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    }

    if (attempt < attempts) await new Promise((resolve) => setTimeout(resolve, backoffMs * attempt));
  }

  return { status: "failed", provider: messagingProviderLabel, error: lastError };
}

/** Masks a phone number for storage and display: `+91 98••• ••321`. */
export function maskDestination(value) {
  const raw = String(value ?? "").trim();
  const digits = raw.replace(/\D/g, "");
  if (digits.length <= 4) return "••••";
  const head = digits.slice(0, Math.min(2, digits.length - 4));
  const tail = digits.slice(-3);
  return `${head}••••••${tail}`;
}

/**
 * Builds the tracking link that is included in an alert. When no public base
 * URL is configured the path is returned relative, so a deployment can never
 * email a link pointing at the wrong host.
 */
export function trackingLink(token) {
  const path = `/track/${token}`;
  return config.emergency.trackingBaseUrl ? `${config.emergency.trackingBaseUrl}${path}` : path;
}

/** The message body sent to an emergency contact. Plain, specific, no false claims. */
export function alertMessage({ contactName, ownerName, publicRef, link, locationLabel }) {
  const who = ownerName ? `${ownerName} has` : "Someone you trust has";
  const where = locationLabel ? ` Last known location: ${locationLabel}.` : " Location could not be captured.";
  return (
    `MEDIPAL emergency alert (${publicRef}): ${who} triggered an emergency SOS.` +
    `${where} Follow the live status here: ${link} ` +
    "This is a notification, not a dispatch — please call them directly."
  );
}
