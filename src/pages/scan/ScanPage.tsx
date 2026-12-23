/**
 * AI scanning tools (§5–§8): Medicine Scanner, Prescription Scanner,
 * Medical Report Decoder and Skin Health Assistant.
 *
 * One page drives all four tools. The honesty contract is the whole point:
 *   · `extraction` is what the AI read off the document — labelled "Read from
 *     the document".
 *   · `explanation` is the AI's own wording — labelled as an inference, never
 *     as something printed on the paper.
 *   · `structured: false` means the model answered in prose, so there is NO
 *     structured extraction — the UI says so plainly and invents no fields.
 *   · Every result restates that this is not a diagnosis, changes no
 *     prescription, and that a qualified clinician decides.
 */

import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  AlertCircle,
  AlertTriangle,
  Camera,
  Check,
  ExternalLink,
  FileText,
  HelpCircle,
  Info,
  ListChecks,
  Loader2,
  ScanLine,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import { cn } from "@/lib/cn";
import { GlassCard } from "@/components/ui/GlassCard";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { useNoIndex } from "@/hooks/useNoIndex";
import { ACCEPTED_IMAGE_TYPES, ScanApiError, fileToAttachment, scanApi } from "@/services/scan/api";
import {
  SCAN_CONFIDENCE_LABEL,
  SCAN_KINDS,
  SCAN_KIND_META,
  type ScanAttachment,
  type ScanKind,
  type ScanResult,
  type ScanStatus,
} from "@/services/scan/types";

const MAX_IMAGES = 5;
const MAX_NOTE_CHARS = 500;

/** Narrowing helpers — the extraction value is `Record<string, unknown>`. */
type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(record: JsonRecord, key: string): string | null {
  const value = record[key];
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function readStringList(record: JsonRecord, key: string): string[] {
  const value = record[key];
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function readRecords(record: JsonRecord, key: string): JsonRecord[] {
  const value = record[key];
  if (!Array.isArray(value)) return [];
  return value.filter(isRecord);
}

function readBoolean(record: JsonRecord, key: string): boolean {
  return record[key] === true;
}

function isScanKind(value: string | null): value is ScanKind {
  return value !== null && (SCAN_KINDS as readonly string[]).includes(value);
}

type ReportFlag = "low" | "normal" | "high" | "unknown";

function readFlag(record: JsonRecord): ReportFlag {
  const flag = record["flag"];
  return flag === "low" || flag === "normal" || flag === "high" ? flag : "unknown";
}

function flagLabel(flag: ReportFlag): string {
  if (flag === "low") return "Low";
  if (flag === "high") return "High";
  if (flag === "normal") return "Normal";
  return "Not flagged";
}

export default function ScanPage() {
  useNoIndex();

  const [params, setParams] = useSearchParams();
  const kindParam = params.get("kind");
  const kind: ScanKind = isScanKind(kindParam) ? kindParam : "medicine";
  const meta = SCAN_KIND_META[kind];

  const [status, setStatus] = useState<ScanStatus | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);

  const [attachments, setAttachments] = useState<ScanAttachment[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ScanResult | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const configured = status?.configured === true;

  useEffect(() => {
    const controller = new AbortController();
    scanApi
      .status(controller.signal)
      .then((next) => {
        setStatus(next);
        setStatusError(null);
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setStatusError(err instanceof Error ? err.message : "The scanning tools are unavailable.");
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    setAttachments([]);
    setText("");
    setResult(null);
    setError(null);
  }, [kind]);

  const selectKind = (next: ScanKind) => {
    setParams(
      (prev) => {
        const updated = new URLSearchParams(prev);
        updated.set("kind", next);
        return updated;
      },
      { replace: true },
    );
  };

  const accept =
    kind === "prescription" || kind === "report"
      ? `${ACCEPTED_IMAGE_TYPES},application/pdf`
      : ACCEPTED_IMAGE_TYPES;

  const onPick = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (files.length === 0) return;

    setError(null);
    const next = [...attachments];
    const problems: string[] = [];

    for (const file of files) {
      let attachment: ScanAttachment;
      try {
        attachment = await fileToAttachment(file);
      } catch (err) {
        problems.push(err instanceof Error ? err.message : "That file could not be read.");
        continue;
      }
      if (attachment.kind === "document") {
        if (next.some((item) => item.kind === "document")) {
          problems.push("Only one PDF can be attached at a time.");
          continue;
        }
        next.push(attachment);
      } else {
        if (next.filter((item) => item.kind === "image").length >= MAX_IMAGES) {
          problems.push(`You can attach up to ${MAX_IMAGES} images.`);
          continue;
        }
        next.push(attachment);
      }
    }

    setAttachments(next);
    if (problems.length > 0) setError(problems[0]);
  };

  const removeAt = (index: number) => {
    setAttachments((prev) => prev.filter((_, i) => i !== index));
  };

  const canScan = configured && attachments.length > 0 && !busy;

  const submit = async () => {
    if (!canScan) return;
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const next = await scanApi.scan(kind, {
        attachments,
        text: text.trim().length > 0 ? text.trim() : undefined,
      });
      setResult(next);
    } catch (err) {
      setError(err instanceof ScanApiError ? err.message : err instanceof Error ? err.message : "The scan failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="relative pb-28">
      <section className="section-shell pt-32 sm:pt-36 lg:pt-40">
        <SectionHeading
          eyebrow="AI tools · Scan & understand"
          title={
            <>
              Point your camera at the paperwork.{" "}
              <span className="text-gradient-red">Read it back honestly.</span>
            </>
          }
          description="Four AI tools read a photo or PDF and report what they can actually see. They never guess a field they could not read, and they never tell you what to do — a clinician does that."
        />
      </section>

      {/* Permanent safety statement — always visible. */}
      <section className="section-shell mt-8">
        <SafetyStatement />
      </section>

      {/* Configuration status */}
      <section className="section-shell mt-6">
        {status === null && !statusError && (
          <p className="flex items-center gap-2 text-sm text-content-secondary">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            Checking whether AI analysis is available…
          </p>
        )}
        {statusError && (
          <div className="flex gap-3 rounded-3xl border border-warn/50 bg-warn/10 p-5">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-warn" aria-hidden />
            <div className="text-sm text-content-primary">
              <p className="font-semibold">The scanning service could not be reached.</p>
              <p className="mt-1 text-content-secondary">{statusError}</p>
            </div>
          </div>
        )}
        {status !== null && !configured && (
          <div className="flex gap-3 rounded-3xl border border-warn/50 bg-warn/10 p-5">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-warn" aria-hidden />
            <div className="text-sm text-content-primary">
              <p className="font-semibold">AI analysis is not configured on this deployment.</p>
              <p className="mt-1 text-content-secondary">
                MEDIPAL has no AI provider connected here, so these tools cannot analyse a file. Nothing you pick is
                sent anywhere, and scanning stays disabled until an administrator configures it.
              </p>
              {status.policy && <p className="mt-2 text-xs text-content-secondary">{status.policy}</p>}
            </div>
          </div>
        )}
        {configured && status && status.policy && (
          <p className="flex items-start gap-2 text-xs leading-relaxed text-content-secondary">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
            {status.policy}
          </p>
        )}
      </section>

      {/* Tabs */}
      <section className="section-shell mt-8">
        <GlassCard className="p-6" hairline>
          <div role="tablist" aria-label="AI scanning tools" className="flex flex-wrap gap-2">
            {SCAN_KINDS.map((option) => {
              const optionMeta = SCAN_KIND_META[option];
              const active = option === kind;
              return (
                <button
                  key={option}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => selectKind(option)}
                  className={cn(
                    "rounded-full border px-4 py-2 text-sm font-medium transition-colors",
                    active
                      ? "border-crimson bg-blush text-crimson-soft"
                      : "border-line bg-white/70 text-content-secondary hover:text-content-primary",
                  )}
                >
                  {optionMeta.short}
                </button>
              );
            })}
          </div>

          <div className="mt-5">
            <h2 className="flex items-center gap-2 font-display text-xl font-semibold text-content-primary">
              <ScanLine className="h-5 w-5 text-crimson" aria-hidden />
              {meta.label}
            </h2>
            <p className="mt-2 flex items-start gap-2 text-sm text-content-primary">
              <Camera className="mt-0.5 h-4 w-4 shrink-0 text-crimson-soft" aria-hidden />
              {meta.prompt}
            </p>
            <p className="mt-2 rounded-2xl border border-line bg-blush-soft p-3 text-xs leading-relaxed text-content-secondary">
              <span className="font-semibold text-content-primary">Scope: </span>
              {meta.scope}
            </p>
          </div>
        </GlassCard>
      </section>

      {/* Capture form */}
      <section className="section-shell mt-6 grid gap-6 lg:grid-cols-[1fr_0.85fr]">
        <GlassCard className="p-6">
          <h2 className="font-display text-lg font-semibold text-content-primary">Add a photo or file</h2>
          <p className="mt-1 text-sm text-content-secondary">
            {kind === "prescription" || kind === "report"
              ? "Up to 5 images, or a single PDF of the document."
              : "Up to 5 images."}{" "}
            Files are sent only for this one analysis and are never stored on the MEDIPAL server.
          </p>

          <div className="mt-4">
            <input
              ref={fileInputRef}
              id="scan-file-input"
              type="file"
              className="sr-only"
              accept={accept}
              capture={meta.capture}
              multiple
              onChange={(event) => void onPick(event)}
              disabled={!configured}
            />
            <label
              htmlFor="scan-file-input"
              className={cn("btn-secondary cursor-pointer", !configured && "pointer-events-none opacity-55")}
            >
              <Upload className="h-4 w-4" aria-hidden />
              {attachments.length > 0 ? "Add another" : "Choose or capture"}
            </label>
          </div>

          {attachments.length > 0 && (
            <ul className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3">
              {attachments.map((attachment, index) => (
                <li
                  key={`${attachment.name}-${index}`}
                  className="relative overflow-hidden rounded-2xl border border-line bg-white/70"
                >
                  {attachment.kind === "image" ? (
                    <img
                      src={attachment.dataUrl}
                      alt={attachment.name}
                      className="h-28 w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-28 w-full flex-col items-center justify-center gap-1 text-content-secondary">
                      <FileText className="h-6 w-6 text-crimson" aria-hidden />
                      <span className="px-2 text-center text-[0.7rem] break-all">{attachment.name}</span>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => removeAt(index)}
                    aria-label={`Remove ${attachment.name}`}
                    className="absolute right-1.5 top-1.5 inline-flex h-7 w-7 items-center justify-center rounded-full border border-line bg-white/90 text-content-secondary hover:text-crimson-soft"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          )}

          <div className="mt-5">
            <label className="field-label" htmlFor="scan-note">
              Notes for the AI (optional)
            </label>
            <textarea
              id="scan-note"
              className="field min-h-[90px]"
              maxLength={MAX_NOTE_CHARS}
              value={text}
              onChange={(event) => setText(event.target.value)}
              placeholder="Anything you want to point out, e.g. which side the photo shows, or what you have already tried."
              disabled={!configured}
            />
            <p className="mt-1 text-right text-xs text-content-secondary">
              {text.length}/{MAX_NOTE_CHARS}
            </p>
          </div>

          <div className="mt-5 flex flex-wrap items-center gap-2">
            <button type="button" className="btn-primary" onClick={() => void submit()} disabled={!canScan}>
              {busy ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              ) : (
                <Sparkles className="h-4 w-4" aria-hidden />
              )}
              {busy ? "Analysing…" : "Analyse with AI"}
            </button>
            {attachments.length > 0 && !busy && (
              <button type="button" className="btn-ghost" onClick={() => setAttachments([])}>
                <Trash2 className="h-4 w-4" aria-hidden />
                Remove all
              </button>
            )}
          </div>

          {!configured && status !== null && (
            <p className="mt-3 text-xs text-content-secondary">Scanning is disabled until AI analysis is configured.</p>
          )}
          {error && <p className="mt-3 text-sm text-danger">{error}</p>}
        </GlassCard>

        <GlassCard className="p-6" tone="light">
          <h2 className="font-display text-lg font-semibold text-content-primary">How it stays honest</h2>
          <ul className="mt-3 space-y-3 text-sm text-content-secondary">
            <li className="flex gap-2">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-ok" aria-hidden />
              What the AI reads off the document is shown under “Read from the document”.
            </li>
            <li className="flex gap-2">
              <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-crimson" aria-hidden />
              The AI’s own wording is shown separately, clearly marked as written by the AI — not printed on the paper.
            </li>
            <li className="flex gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn" aria-hidden />
              If the model answered in prose, MEDIPAL says there is no structured extraction rather than inventing fields.
            </li>
            <li className="flex gap-2">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-danger" aria-hidden />
              Anything it could not read is listed explicitly, never filled in with a guess.
            </li>
          </ul>
        </GlassCard>
      </section>

      {/* Result */}
      {result && (
        <section className="section-shell mt-12">
          <ResultView result={result} />
        </section>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Result rendering                                                     */
/* ------------------------------------------------------------------ */

function ResultView({ result }: { result: ScanResult }) {
  const extraction = result.extraction;
  const showExtraction = result.structured && extraction !== null;

  return (
    <div>
      <SectionHeading eyebrow="Analysis result" title={result.label} />

      {/* Disclaimer — always prominent. */}
      <div className="mt-5 flex gap-3 rounded-3xl border border-danger/30 bg-danger/5 p-5">
        <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-danger" aria-hidden />
        <p className="text-sm font-medium text-content-primary">{result.disclaimer}</p>
      </div>

      {/* Confidence + readability */}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-white/70 px-3 py-1 text-xs font-medium text-content-primary">
          <Check className="h-3.5 w-3.5 text-ok" aria-hidden />
          {SCAN_CONFIDENCE_LABEL[result.confidence]}
        </span>
        {result.readable === false && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-warn/50 bg-warn/10 px-3 py-1 text-xs font-medium text-warn">
            <AlertTriangle className="h-3.5 w-3.5" aria-hidden />
            The document could not be read.
          </span>
        )}
        {result.needsBetterImage === true && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-warn/50 bg-warn/10 px-3 py-1 text-xs font-medium text-warn">
            <Camera className="h-3.5 w-3.5" aria-hidden />
            Please retake the photo
          </span>
        )}
      </div>

      {result.needsBetterImage === true && (
        <p className="mt-3 rounded-2xl border border-warn/50 bg-warn/10 p-4 text-sm text-content-primary">
          For a better result, retake the photo: use brighter, even lighting, move closer so the text fills the frame,
          and make sure it is in focus and not at an angle.
        </p>
      )}

      {/* Unreadable items */}
      {result.unreadable.length > 0 && (
        <div className="mt-4 rounded-2xl border border-line bg-white/70 p-4">
          <p className="flex items-center gap-2 text-sm font-semibold text-content-primary">
            <ListChecks className="h-4 w-4 text-warn" aria-hidden />
            Could not read
          </p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-content-secondary">
            {result.unreadable.map((item, index) => (
              <li key={index}>{item}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Read from the document vs AI explanation */}
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <div>
          <h3 className="font-display text-lg font-semibold text-content-primary">Read from the document</h3>
          {showExtraction ? (
            <div className="mt-3">
              <ExtractionView kind={result.kind} extraction={extraction} />
            </div>
          ) : (
            <div className="mt-3 flex gap-3 rounded-2xl border border-line bg-white/70 p-4">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-content-secondary" aria-hidden />
              <p className="text-sm text-content-secondary">
                The model answered in prose, so <span className="font-semibold text-content-primary">no structured
                extraction was produced</span>. There are no fields to show here — see the AI explanation instead.
              </p>
            </div>
          )}
        </div>

        <div>
          <h3 className="font-display text-lg font-semibold text-content-primary">AI explanation</h3>
          <p className="mt-1 text-[0.7rem] font-semibold uppercase tracking-[0.14em] text-crimson-soft">
            Written by the AI — not printed on the document
          </p>
          <div className="mt-3 rounded-2xl border border-line bg-blush-soft p-4">
            <p className="flex items-start gap-2 text-sm leading-relaxed text-content-primary">
              <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-crimson" aria-hidden />
              {result.explanation}
            </p>
          </div>
        </div>
      </div>

      {/* Skin urgent-care guidance */}
      {result.kind === "skin" && <SkinGuidance />}

      {/* Questions for the doctor */}
      {result.questionsForDoctor.length > 0 && (
        <div className="mt-6 rounded-3xl border border-line bg-white/85 p-5">
          <p className="flex items-center gap-2 font-display text-lg font-semibold text-content-primary">
            <HelpCircle className="h-5 w-5 text-crimson" aria-hidden />
            Questions to ask a doctor
          </p>
          <ul className="mt-3 list-disc space-y-1.5 pl-5 text-sm text-content-secondary">
            {result.questionsForDoctor.map((question, index) => (
              <li key={index}>{question}</li>
            ))}
          </ul>
        </div>
      )}

      {result.analyzedAt && (
        <p className="mt-4 text-xs text-content-secondary">Analysed at {result.analyzedAt}.</p>
      )}
    </div>
  );
}

function ExtractionView({ kind, extraction }: { kind: ScanKind; extraction: JsonRecord }) {
  if (kind === "prescription") return <PrescriptionExtraction extraction={extraction} />;
  if (kind === "report") return <ReportExtraction extraction={extraction} />;
  if (kind === "skin") return <SkinExtraction extraction={extraction} />;
  return <MedicineExtraction extraction={extraction} />;
}

/* ---------------- shared bits ---------------- */

function InfoRow({ label, value }: { label: string; value: string | null }) {
  if (!value) return null;
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-[0.68rem] font-medium uppercase tracking-[0.14em] text-content-secondary">{label}</dt>
      <dd className="text-sm text-content-primary">{value}</dd>
    </div>
  );
}

function UncertainBadge({ children }: { children: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-warn/50 bg-warn/10 px-3 py-1 text-[0.68rem] font-semibold uppercase tracking-[0.1em] text-warn">
      <AlertTriangle className="h-3.5 w-3.5" aria-hidden />
      {children}
    </span>
  );
}

function SummaryBlock({ summary }: { summary: string | null }) {
  if (!summary) return null;
  return (
    <div className="mt-4 rounded-2xl border border-line bg-blush-soft p-4">
      <p className="text-[0.68rem] font-semibold uppercase tracking-[0.14em] text-content-secondary">Summary</p>
      <p className="mt-1.5 text-sm leading-relaxed text-content-primary">{summary}</p>
    </div>
  );
}

/* ---------------- medicine (§5) ---------------- */

function MedicineExtraction({ extraction }: { extraction: JsonRecord }) {
  const medicines = readRecords(extraction, "medicines");
  if (medicines.length === 0) {
    return (
      <p className="rounded-2xl border border-line bg-white/70 p-4 text-sm text-content-secondary">
        No medicine entries could be read from the document.
      </p>
    );
  }
  return (
    <ul className="space-y-3">
      {medicines.map((item, index) => (
        <li key={index} className="rounded-2xl border border-line bg-white/70 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-display text-base font-semibold text-content-primary">
              {readString(item, "name") ?? `Medicine ${index + 1}`}
            </span>
            {readBoolean(item, "uncertain") && <UncertainBadge>Name not read with confidence</UncertainBadge>}
          </div>
          <dl className="mt-3 grid gap-3 sm:grid-cols-2">
            <InfoRow label="Brand / manufacturer" value={readString(item, "brandOrManufacturer")} />
            <InfoRow
              label="Composition"
              value={readStringList(item, "composition").join(", ") || null}
            />
            <InfoRow label="Strength" value={readString(item, "strength")} />
            <InfoRow label="Dosage form" value={readString(item, "dosageForm")} />
            <InfoRow label="Batch number" value={readString(item, "batchNumber")} />
            <InfoRow label="Manufacturing date" value={readString(item, "manufacturingDate")} />
            <InfoRow label="Expiry date" value={readString(item, "expiryDate")} />
            <InfoRow label="Storage" value={readString(item, "storage")} />
          </dl>
          {readString(item, "notes") && (
            <p className="mt-3 text-sm text-content-secondary">{readString(item, "notes")}</p>
          )}
        </li>
      ))}
    </ul>
  );
}

/* ---------------- prescription (§6) ---------------- */

function PrescriptionExtraction({ extraction }: { extraction: JsonRecord }) {
  const medicines = readRecords(extraction, "medicines");
  const investigations = readStringList(extraction, "investigations");
  const advice = readStringList(extraction, "advice");
  const unclear = readStringList(extraction, "unclear");
  const summary = readString(extraction, "summary");

  return (
    <div>
      <dl className="grid gap-3 rounded-2xl border border-line bg-white/70 p-4 sm:grid-cols-2">
        <InfoRow label="Patient" value={readString(extraction, "patientName")} />
        <InfoRow label="Prescriber" value={readString(extraction, "prescriberName")} />
        <InfoRow label="Registration no." value={readString(extraction, "prescriberRegistration")} />
        <InfoRow label="Clinic" value={readString(extraction, "clinic")} />
        <InfoRow label="Prescription date" value={readString(extraction, "prescriptionDate")} />
        <InfoRow label="Follow-up date" value={readString(extraction, "followUpDate")} />
        <InfoRow label="Diagnosis (as written)" value={readString(extraction, "diagnosisAsWritten")} />
      </dl>

      <p className="mt-4 text-sm font-semibold text-content-primary">Medicines</p>
      {medicines.length === 0 ? (
        <p className="mt-2 text-sm text-content-secondary">No medicine lines could be read.</p>
      ) : (
        <ul className="mt-2 space-y-3">
          {medicines.map((item, index) => (
            <li key={index} className="rounded-2xl border border-line bg-white/70 p-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-display text-base font-semibold text-content-primary">
                  {readString(item, "name") ?? `Line ${index + 1}`}
                </span>
                {readBoolean(item, "uncertain") && <UncertainBadge>Name not read with confidence</UncertainBadge>}
              </div>
              <dl className="mt-3 grid gap-3 sm:grid-cols-2">
                <InfoRow label="Strength" value={readString(item, "strength")} />
                <InfoRow label="Dosage form" value={readString(item, "dosageForm")} />
                <InfoRow label="Frequency" value={readString(item, "frequency")} />
                <InfoRow label="Duration" value={readString(item, "duration")} />
                <InfoRow label="Timing" value={readString(item, "timing")} />
              </dl>
              {readString(item, "instructions") && (
                <p className="mt-3 text-sm text-content-secondary">{readString(item, "instructions")}</p>
              )}
            </li>
          ))}
        </ul>
      )}

      {investigations.length > 0 && (
        <div className="mt-4">
          <p className="text-sm font-semibold text-content-primary">Investigations</p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-content-secondary">
            {investigations.map((item, index) => (
              <li key={index}>{item}</li>
            ))}
          </ul>
        </div>
      )}

      {advice.length > 0 && (
        <div className="mt-4">
          <p className="text-sm font-semibold text-content-primary">Advice</p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-content-secondary">
            {advice.map((item, index) => (
              <li key={index}>{item}</li>
            ))}
          </ul>
        </div>
      )}

      {unclear.length > 0 && (
        <div className="mt-4 rounded-2xl border border-warn/50 bg-warn/10 p-4">
          <p className="flex items-center gap-2 text-sm font-semibold text-content-primary">
            <AlertTriangle className="h-4 w-4 text-warn" aria-hidden />
            Flagged as unclear — could not be read with confidence
          </p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-content-secondary">
            {unclear.map((item, index) => (
              <li key={index}>{item}</li>
            ))}
          </ul>
        </div>
      )}

      <SummaryBlock summary={summary} />
    </div>
  );
}

/* ---------------- report (§7) ---------------- */

function ReportExtraction({ extraction }: { extraction: JsonRecord }) {
  const values = readRecords(extraction, "values");
  const summary = readString(extraction, "summary");

  return (
    <div>
      <dl className="grid gap-3 rounded-2xl border border-line bg-white/70 p-4 sm:grid-cols-2">
        <InfoRow label="Report type" value={readString(extraction, "reportType")} />
        <InfoRow label="Laboratory" value={readString(extraction, "laboratory")} />
        <InfoRow label="Patient" value={readString(extraction, "patientName")} />
        <InfoRow label="Collected on" value={readString(extraction, "collectedOn")} />
        <InfoRow label="Reported on" value={readString(extraction, "reportedOn")} />
        <InfoRow label="Impression (as written)" value={readString(extraction, "impressionAsWritten")} />
      </dl>

      <div className="mt-4">
        <p className="text-sm font-semibold text-content-primary">Values</p>
        {values.length === 0 ? (
          <p className="mt-2 text-sm text-content-secondary">No values could be read from the report.</p>
        ) : (
          <div className="mt-2 overflow-x-auto rounded-2xl border border-line bg-white/70">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-line text-left text-[0.68rem] uppercase tracking-[0.12em] text-content-secondary">
                  <th className="px-4 py-2.5 font-medium">Test</th>
                  <th className="px-4 py-2.5 font-medium">Value</th>
                  <th className="px-4 py-2.5 font-medium">Reference range</th>
                  <th className="px-4 py-2.5 font-medium">Flag</th>
                </tr>
              </thead>
              <tbody>
                {values.map((row, index) => {
                  const flag = readFlag(row);
                  const flagged = flag === "low" || flag === "high";
                  const unit = readString(row, "unit");
                  const value = readString(row, "value");
                  return (
                    <tr key={index} className={cn("border-b border-line/70 last:border-0", flagged && "bg-danger/5")}>
                      <td className="px-4 py-2.5 text-content-primary">{readString(row, "name") ?? "—"}</td>
                      <td className={cn("px-4 py-2.5", flagged ? "font-semibold text-danger" : "text-content-primary")}>
                        {value ?? "—"}
                        {unit ? ` ${unit}` : ""}
                      </td>
                      <td className="px-4 py-2.5 text-content-secondary">{readString(row, "referenceRange") ?? "—"}</td>
                      <td className={cn("px-4 py-2.5", flagged ? "font-semibold text-danger" : "text-content-secondary")}>
                        {flagLabel(flag)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-2 text-xs text-content-secondary">
          Reference ranges are the ones printed on the report itself — a value outside them is flagged, not diagnosed.
        </p>
      </div>

      <SummaryBlock summary={summary} />
    </div>
  );
}

/* ---------------- skin (§8) ---------------- */

function SkinExtraction({ extraction }: { extraction: JsonRecord }) {
  const observations = readStringList(extraction, "observations");
  const changesNoted = readStringList(extraction, "changesNoted");
  const summary = readString(extraction, "summary");

  return (
    <div>
      <dl className="grid gap-3 rounded-2xl border border-line bg-white/70 p-4 sm:grid-cols-2">
        <InfoRow label="Image quality" value={readString(extraction, "imageQuality")} />
        <InfoRow label="Body area" value={readString(extraction, "bodyArea")} />
        <InfoRow label="How long" value={readString(extraction, "durationNote")} />
      </dl>

      {observations.length > 0 && (
        <div className="mt-4">
          <p className="text-sm font-semibold text-content-primary">Visible features</p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-content-secondary">
            {observations.map((item, index) => (
              <li key={index}>{item}</li>
            ))}
          </ul>
        </div>
      )}

      {changesNoted.length > 0 && (
        <div className="mt-4">
          <p className="text-sm font-semibold text-content-primary">Changes noted</p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-content-secondary">
            {changesNoted.map((item, index) => (
              <li key={index}>{item}</li>
            ))}
          </ul>
        </div>
      )}

      <SummaryBlock summary={summary} />
    </div>
  );
}

function SkinGuidance() {
  return (
    <div className="mt-6 grid gap-4 sm:grid-cols-2">
      <div className="rounded-2xl border border-danger/30 bg-danger/5 p-4">
        <p className="flex items-center gap-2 text-sm font-semibold text-danger">
          <ShieldAlert className="h-4 w-4" aria-hidden />
          Seek urgent care if
        </p>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-content-secondary">
          <li>The skin change is spreading rapidly.</li>
          <li>It is bleeding, blistering or extremely painful.</li>
          <li>It is getting worse rather than settling.</li>
          <li>You feel unwell, feverish, or short of breath alongside it.</li>
        </ul>
      </div>
      <div className="flex flex-col justify-between rounded-2xl border border-line bg-white/70 p-4">
        <p className="text-sm text-content-secondary">
          A photograph cannot diagnose a skin condition. A dermatologist must examine you in person, in good light.
        </p>
        <Link
          to="/doctors?speciality=Dermatologist"
          className="btn-secondary mt-4 w-full justify-center sm:w-auto"
        >
          <ExternalLink className="h-4 w-4" aria-hidden />
          Find a dermatologist
        </Link>
      </div>
    </div>
  );
}

/* ---------------- permanent statement ---------------- */

function SafetyStatement() {
  return (
    <div className="flex gap-3 rounded-3xl border border-danger/30 bg-danger/5 p-5">
      <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-danger" aria-hidden />
      <div className="text-sm text-content-primary">
        <p className="font-semibold">This is not a diagnosis and does not change any prescription.</p>
        <ul className="mt-2 space-y-1 text-content-secondary">
          <li>These tools only read and describe what is visible in a photo or PDF. They do not decide your care.</li>
          <li>Never start, stop or change a medicine because of something read here.</li>
          <li>A qualified clinician examines you and decides on any treatment.</li>
        </ul>
      </div>
    </div>
  );
}
