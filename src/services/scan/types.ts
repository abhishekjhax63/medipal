/**
 * AI scanning tools — shared vocabulary (§5 Medicine, §6 Prescription,
 * §7 Medical Report, §8 Skin Health).
 *
 * The response deliberately separates two things that must never be confused:
 *   · `extraction` — what the AI read off the document.
 *   · `explanation` — plain-language wording around it.
 * The UI labels them differently so an inference can never be presented as
 * something printed on the paper. `structured: false` means the model answered
 * in prose and no structured extraction exists — not that the fields are empty.
 */

export type ScanKind = "medicine" | "prescription" | "report" | "skin";

export const SCAN_KINDS: readonly ScanKind[] = ["medicine", "prescription", "report", "skin"];

export type ScanKindMeta = {
  readonly label: string;
  readonly short: string;
  readonly prompt: string;
  readonly capture: "environment" | "user";
  /** What this tool does — and, just as importantly, what it does not. */
  readonly scope: string;
};

export const SCAN_KIND_META: Record<ScanKind, ScanKindMeta> = {
  medicine: {
    label: "AI Medicine Scanner",
    short: "Medicine",
    prompt: "Photograph the medicine strip, box or bottle so the printed name is readable.",
    capture: "environment",
    scope:
      "Reads the printed packaging — name, composition or strength, batch and expiry. It does not tell you whether the medicine is right for you.",
  },
  prescription: {
    label: "AI Prescription Scanner",
    short: "Prescription",
    prompt: "Photograph the full prescription, or upload the PDF the hospital gave you.",
    capture: "environment",
    scope:
      "Transcribes the prescription, printed or handwritten. Handwriting it cannot read is flagged, never guessed. It is not a prescription and cannot be used to obtain medicine.",
  },
  report: {
    label: "AI Medical Report Decoder",
    short: "Report",
    prompt: "Photograph the report or upload the PDF, so the values and reference ranges are legible.",
    capture: "environment",
    scope:
      "Lists each value with the unit and the reference range printed on the report, and flags out-of-range values. It does not interpret them as a diagnosis.",
  },
  skin: {
    label: "AI Skin Health Assistant",
    short: "Skin",
    prompt: "Photograph the skin area in good light, from a sensible distance, with consent.",
    capture: "user",
    scope:
      "Describes only the visible features of the photo. A photograph cannot diagnose a skin condition — a dermatologist must examine you in person.",
  },
};

export type ScanAttachmentKind = "image" | "document";

export type ScanAttachment = {
  readonly kind: ScanAttachmentKind;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  /** A base64 data URL. Never stored on the MEDIPAL server. */
  readonly dataUrl: string;
};

export type ScanConfidence = "high" | "medium" | "low" | "unknown";

export type ScanResult = {
  readonly kind: ScanKind;
  readonly label: string;
  readonly disclaimer: string;
  readonly analyzedAt: string;
  /** `false` when the model answered in prose, so `extraction` is `null`. */
  readonly structured: boolean;
  readonly readable: boolean | null;
  readonly confidence: ScanConfidence;
  readonly needsBetterImage: boolean | null;
  readonly unreadable: readonly string[];
  /** The raw structure the model read off the document. `null` when none. */
  readonly extraction: Record<string, unknown> | null;
  /** The AI's plain-language wording. Never presented as printed fact. */
  readonly explanation: string;
  readonly questionsForDoctor: readonly string[];
  readonly userNotes?: string;
};

export type ScanStatus = {
  readonly configured: boolean;
  readonly kinds: readonly ScanKind[];
  readonly accepts: {
    readonly images: readonly string[];
    readonly documents: readonly string[];
    readonly maxImages: number;
    readonly maxDocumentBytes: number;
  };
  readonly policy: string;
};

export const SCAN_CONFIDENCE_LABEL: Record<ScanConfidence, string> = {
  high: "Read clearly",
  medium: "Partly legible",
  low: "Mostly unclear",
  unknown: "Confidence not reported",
};
