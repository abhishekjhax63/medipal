/**
 * §11 Digital Health Locker.
 *
 * The locker stores the user's OWN health-record metadata — a title, category,
 * an optional issue date, provider and notes. It is deliberately honest about
 * what it is: a personal filing cabinet, never a certified medical records
 * system, and it never holds a password or a secret.
 */

import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertCircle,
  ArrowLeft,
  CalendarDays,
  Check,
  FileHeart,
  FolderLock,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { EmergencyBottomNav } from "@/components/emergency/EmergencyBottomNav";
import { useEmergency } from "@/context/EmergencyContext";
import { LOCKER_CATEGORIES, LOCKER_CATEGORY_LABELS } from "@/lib/emergency/constants";
import type { HealthLockerCategory, HealthLockerDocument } from "@/services/emergency/types";

type FormState = {
  id?: string;
  title: string;
  category: HealthLockerCategory;
  documentType: string;
  issuedOn: string;
  provider: string;
  notes: string;
};

const EMPTY_FORM: FormState = {
  title: "",
  category: "prescription",
  documentType: "",
  issuedOn: "",
  provider: "",
  notes: "",
};

export default function HealthLockerPage() {
  const {
    lockerDocuments,
    lockerSource,
    lockerError,
    refreshLocker,
    saveLockerDocument,
    deleteLockerDocument,
  } = useEmergency();

  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    void refreshLocker();
  }, [refreshLocker]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      await saveLockerDocument({
        id: form.id,
        title: form.title.trim(),
        category: form.category,
        documentType: form.documentType.trim() || null,
        issuedOn: form.issuedOn.trim() || null,
        provider: form.provider.trim() || null,
        notes: form.notes.trim() || null,
      });
      setNotice(form.id ? "Document updated." : "Document saved to your locker.");
      setForm(EMPTY_FORM);
    } catch (submitError) {
      setError((submitError as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const edit = (doc: HealthLockerDocument) => {
    setError(null);
    setNotice(null);
    setForm({
      id: doc.id,
      title: doc.title,
      category: doc.category,
      documentType: doc.documentType ?? "",
      issuedOn: doc.issuedOn ?? "",
      provider: doc.provider ?? "",
      notes: doc.notes ?? "",
    });
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const remove = async (doc: HealthLockerDocument) => {
    setError(null);
    setNotice(null);
    try {
      await deleteLockerDocument(doc.id);
      if (form.id === doc.id) setForm(EMPTY_FORM);
      setNotice("Document removed from your locker.");
    } catch (removeError) {
      setError((removeError as Error).message);
    }
  };

  return (
    <div className="relative pb-28">
      <section className="section-shell pt-32 sm:pt-36">
        <Link to="/sos" className="inline-flex items-center gap-2 text-sm text-content-secondary hover:text-crimson-soft">
          <ArrowLeft className="h-4 w-4" aria-hidden />
          Back to SOS
        </Link>
        <SectionHeading
          className="mt-6"
          eyebrow="Emergency SOS · Digital health locker"
          title="Your health records, filed in one honest place"
          description="Keep a record of your prescriptions, lab reports, scans and vaccinations so you always know what you have. This is a personal filing cabinet — not a hospital record."
        />

        {/* Honest notice */}
        <div className="mt-6 flex gap-3 rounded-3xl border border-line bg-warn/10 p-5">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-warn" aria-hidden />
          <div className="text-sm text-content-primary">
            <p className="font-semibold">MEDIPAL is not a certified medical records system.</p>
            <ul className="mt-2 space-y-1 text-content-secondary">
              <li>Entries are what you typed — MEDIPAL does not verify, diagnose or grade anything here.</li>
              <li>No password or secret is ever stored. Any attached content is an opaque blob you encrypted.</li>
              <li>Your records are filed under this device's reference and are visible only to you.</li>
            </ul>
          </div>
        </div>

        {lockerSource === "none" && !lockerError && (
          <p className="mt-3 text-xs text-content-secondary">Loading your locker…</p>
        )}
        {lockerError && (
          <p className="mt-3 flex items-center gap-2 text-sm text-content-secondary">
            <AlertCircle className="h-4 w-4" aria-hidden />
            Your locker could not be loaded ({lockerError}).
          </p>
        )}
        {error && <p className="mt-3 text-sm text-danger">{error}</p>}
        {notice && (
          <p className="mt-3 flex items-center gap-2 text-sm text-content-primary">
            <Check className="h-4 w-4 text-ok" aria-hidden />
            {notice}
          </p>
        )}
      </section>

      <section className="section-shell mt-8 grid gap-8 lg:grid-cols-[0.95fr_1.05fr]">
        {/* ---- form ---- */}
        <form onSubmit={submit} className="rounded-3xl border border-line bg-white/85 p-6 backdrop-blur-md">
          <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-content-primary">
            {form.id ? (
              <Pencil className="h-4 w-4 text-crimson" aria-hidden />
            ) : (
              <Plus className="h-4 w-4 text-crimson" aria-hidden />
            )}
            {form.id ? "Edit document" : "Add a document"}
          </h2>

          <div className="mt-4 space-y-4">
            <label className="block">
              <span className="field-label">Title</span>
              <input
                required
                className="field"
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                placeholder="e.g. Blood test — March 2025"
              />
            </label>
            <label className="block">
              <span className="field-label">Category</span>
              <select
                className="field"
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value as HealthLockerCategory })}
              >
                {LOCKER_CATEGORIES.map((category) => (
                  <option key={category} value={category}>
                    {LOCKER_CATEGORY_LABELS[category]}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="field-label">Document type (optional)</span>
              <input
                className="field"
                value={form.documentType}
                onChange={(e) => setForm({ ...form, documentType: e.target.value })}
                placeholder="e.g. CBC panel, chest X-ray"
              />
            </label>
            <label className="block">
              <span className="field-label">Issued on (optional)</span>
              <input
                type="date"
                className="field"
                value={form.issuedOn}
                onChange={(e) => setForm({ ...form, issuedOn: e.target.value })}
              />
            </label>
            <label className="block">
              <span className="field-label">Provider (optional)</span>
              <input
                className="field"
                value={form.provider}
                onChange={(e) => setForm({ ...form, provider: e.target.value })}
                placeholder="e.g. City Diagnostics"
              />
            </label>
            <label className="block">
              <span className="field-label">Notes (optional)</span>
              <textarea
                className="field min-h-[90px]"
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                placeholder="Anything you want to remember about this document."
              />
            </label>
          </div>

          <div className="mt-6 flex flex-wrap gap-2">
            <button type="submit" className="btn-primary" disabled={busy}>
              <Check className="h-4 w-4" aria-hidden />
              {form.id ? "Save changes" : "Save document"}
            </button>
            {form.id && (
              <button type="button" className="btn-secondary" onClick={() => setForm(EMPTY_FORM)}>
                Cancel
              </button>
            )}
          </div>
        </form>

        {/* ---- list ---- */}
        <div>
          <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-content-primary">
            <FolderLock className="h-4 w-4 text-crimson" aria-hidden />
            {lockerDocuments.length} document{lockerDocuments.length === 1 ? "" : "s"}
          </h2>

          {lockerDocuments.length === 0 ? (
            <p className="mt-4 rounded-3xl border border-line bg-white/70 p-6 text-sm text-content-secondary">
              Your locker is empty. Add a document so your own history is in one place.
            </p>
          ) : (
            <ul className="mt-4 space-y-3">
              {lockerDocuments.map((doc) => (
                <li key={doc.id} className="rounded-3xl border border-line bg-white/85 p-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <span className="text-sm font-semibold text-content-primary">{doc.title}</span>
                    <span className="chip">{LOCKER_CATEGORY_LABELS[doc.category]}</span>
                  </div>
                  {doc.documentType && (
                    <p className="mt-1 text-xs text-content-secondary">{doc.documentType}</p>
                  )}
                  <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-content-secondary">
                    {doc.issuedOn && (
                      <span className="inline-flex items-center gap-1">
                        <CalendarDays className="h-3.5 w-3.5" aria-hidden />
                        {doc.issuedOn}
                      </span>
                    )}
                    {doc.provider && <span>{doc.provider}</span>}
                    {doc.hasEncryptedPayload && <span className="text-content-secondary">· attachment stored</span>}
                  </div>
                  {doc.notes && <p className="mt-2 text-sm text-content-secondary">{doc.notes}</p>}

                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <button type="button" className="btn-secondary" onClick={() => edit(doc)}>
                      <Pencil className="h-4 w-4" aria-hidden />
                      Edit
                    </button>
                    <button
                      type="button"
                      className="btn-ghost"
                      onClick={() => void remove(doc)}
                      aria-label={`Remove ${doc.title}`}
                    >
                      <Trash2 className="h-4 w-4" aria-hidden />
                      Remove
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      {/* Honest what-this-does / does-not-do */}
      <section className="section-shell mt-12">
        <div className="rounded-3xl border border-line bg-white/80 p-6">
          <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-content-primary">
            <FileHeart className="h-4 w-4 text-crimson" aria-hidden />
            What the locker does and does not do
          </h2>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div className="rounded-2xl border border-line bg-white/70 p-4">
              <p className="text-sm font-semibold text-content-primary">What it does</p>
              <ul className="mt-2 space-y-1.5 text-sm text-content-secondary">
                <li>Files the health documents you choose to keep, grouped by category.</li>
                <li>Lets you record an issue date, provider and your own notes.</li>
                <li>Keeps everything under your own reference so only you see it.</li>
              </ul>
            </div>
            <div className="rounded-2xl border border-line bg-white/70 p-4">
              <p className="text-sm font-semibold text-content-primary">What it does not do</p>
              <ul className="mt-2 space-y-1.5 text-sm text-content-secondary">
                <li>It is not a certified medical records system or a hospital record.</li>
                <li>It does not verify, interpret or diagnose anything you enter.</li>
                <li>It never stores or shows a password or secret — only a blob you encrypted.</li>
              </ul>
            </div>
          </div>
        </div>
      </section>

      <EmergencyBottomNav />
    </div>
  );
}
