/**
 * Renders a QR code for the emergency medical profile.
 *
 * The QR is generated locally with the `qrcode` library — the encoded text never
 * leaves the device, and only the fields the owner has switched on are included.
 */

import { useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import { AlertCircle } from "lucide-react";

export function QrPanel({
  value,
  size = 208,
  className,
}: {
  value: string;
  size?: number;
  className?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (!value.trim()) {
      setError(null);
      const ctx = canvas.getContext("2d");
      ctx?.clearRect(0, 0, canvas.width, canvas.height);
      return;
    }
    QRCode.toCanvas(canvas, value, { width: size, margin: 1, errorCorrectionLevel: "M" })
      .then(() => setError(null))
      .catch(() => setError("This profile is too long to encode as a QR code. Shorten the notes."));
  }, [value, size]);

  return (
    <div className={className}>
      <div className="inline-flex items-center justify-center rounded-3xl border border-line bg-white p-4">
        <canvas ref={canvasRef} width={size} height={size} aria-label="Emergency medical profile QR code" />
      </div>
      {error && (
        <p className="mt-2 flex items-center gap-1.5 text-xs text-danger">
          <AlertCircle className="h-3.5 w-3.5" aria-hidden />
          {error}
        </p>
      )}
    </div>
  );
}

/** Builds the plain-text payload that the QR encodes, from the shared fields only. */
export function medicalQrPayload(profile: {
  fullName: string;
  bloodGroup: string;
  allergies: string;
  conditions: string;
  medications: string;
  notes: string;
  share: { fullName: boolean; bloodGroup: boolean; allergies: boolean; conditions: boolean; medications: boolean; notes: boolean };
}): string {
  const lines: string[] = ["MEDIPAL · EMERGENCY MEDICAL PROFILE"];
  if (profile.share.fullName && profile.fullName) lines.push(`Name: ${profile.fullName}`);
  if (profile.share.bloodGroup && profile.bloodGroup) lines.push(`Blood group: ${profile.bloodGroup}`);
  if (profile.share.allergies && profile.allergies) lines.push(`Allergies: ${profile.allergies}`);
  if (profile.share.conditions && profile.conditions) lines.push(`Conditions: ${profile.conditions}`);
  if (profile.share.medications && profile.medications) lines.push(`Medications: ${profile.medications}`);
  if (profile.share.notes && profile.notes) lines.push(`Notes: ${profile.notes}`);
  if (lines.length === 1) lines.push("No fields are currently shared.");
  return lines.join("\n");
}
