/**
 * Emergency contacts management.
 *
 * Contacts are the people an SOS reaches, so this screen keeps them editable
 * without a login and caches them on the device — they must be available even if
 * the network is not.
 */

import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, Check, Pencil, Plus, Trash2, UserPlus } from "lucide-react";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { EmergencyBottomNav } from "@/components/emergency/EmergencyBottomNav";
import { useEmergency } from "@/context/EmergencyContext";
import type { EmergencyContact } from "@/services/emergency/types";

type FormState = {
  id?: string;
  fullName: string;
  phone: string;
  relation: string;
  priority: number;
  notifyBySms: boolean;
};

const EMPTY_FORM: FormState = { fullName: "", phone: "", relation: "", priority: 1, notifyBySms: true };

export default function EmergencyContactsPage() {
  const { contacts, contactsSource, contactsError, saveContact, deleteContact, refreshContacts, messagingConfigured } =
    useEmergency();
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void refreshContacts();
  }, [refreshContacts]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await saveContact({
        id: form.id,
        fullName: form.fullName.trim(),
        phone: form.phone.trim(),
        relation: form.relation.trim() || null,
        priority: form.priority,
        notifyBySms: form.notifyBySms,
      });
      setForm(EMPTY_FORM);
    } catch (submitError) {
      setError((submitError as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const edit = (contact: EmergencyContact) => {
    setForm({
      id: contact.id,
      fullName: contact.fullName,
      phone: contact.phone,
      relation: contact.relation ?? "",
      priority: contact.priority,
      notifyBySms: contact.notifyBySms,
    });
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const remove = async (contact: EmergencyContact) => {
    setError(null);
    try {
      await deleteContact(contact.id);
      if (form.id === contact.id) setForm(EMPTY_FORM);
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
          eyebrow="Emergency SOS · Contacts"
          title="People we notify when you need help"
          description="Add the people you trust. When you raise an SOS, everyone with texting turned on is sent your location and a secure tracking link."
        />

        {!messagingConfigured && (
          <p className="mt-6 rounded-2xl border border-warn/40 bg-warn/10 p-4 text-sm text-content-primary">
            Automatic texts are not available on this deployment yet, so contacts will not be messaged automatically.
            Your contacts are still saved and will be used the moment a messaging provider is connected.
          </p>
        )}

        {contactsSource === "cache" && (
          <p className="mt-3 text-xs text-content-secondary">
            Showing the contacts saved on this device. {contactsError ? "The server could not be reached." : ""}
          </p>
        )}
        {error && <p className="mt-3 text-sm text-danger">{error}</p>}
      </section>

      <section className="section-shell mt-8 grid gap-8 lg:grid-cols-[0.95fr_1.05fr]">
        {/* ---- form ---- */}
        <form onSubmit={submit} className="rounded-3xl border border-line bg-white/85 p-6 backdrop-blur-md">
          <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-content-primary">
            {form.id ? <Pencil className="h-4 w-4 text-crimson" aria-hidden /> : <Plus className="h-4 w-4 text-crimson" aria-hidden />}
            {form.id ? "Edit contact" : "Add a contact"}
          </h2>

          <div className="mt-4 space-y-4">
            <label className="block">
              <span className="field-label">Full name</span>
              <input
                required
                className="field"
                value={form.fullName}
                onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                placeholder="e.g. Ananya Sharma"
              />
            </label>
            <label className="block">
              <span className="field-label">Phone number</span>
              <input
                required
                className="field"
                inputMode="tel"
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                placeholder="+91 98765 43210"
              />
            </label>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block">
                <span className="field-label">Relationship</span>
                <input
                  className="field"
                  value={form.relation}
                  onChange={(e) => setForm({ ...form, relation: e.target.value })}
                  placeholder="Spouse, parent…"
                />
              </label>
              <label className="block">
                <span className="field-label">Priority</span>
                <input
                  type="number"
                  min={0}
                  max={999}
                  className="field"
                  value={form.priority}
                  onChange={(e) => setForm({ ...form, priority: Number(e.target.value) })}
                />
              </label>
            </div>
            <label className="flex items-center gap-3 text-sm text-content-primary">
              <input
                type="checkbox"
                className="h-4 w-4 accent-crimson"
                checked={form.notifyBySms}
                onChange={(e) => setForm({ ...form, notifyBySms: e.target.checked })}
              />
              Notify this person by text message
            </label>
          </div>

          <div className="mt-6 flex flex-wrap gap-2">
            <button type="submit" className="btn-primary" disabled={busy}>
              <Check className="h-4 w-4" aria-hidden />
              {form.id ? "Save changes" : "Add contact"}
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
            <UserPlus className="h-4 w-4 text-crimson" aria-hidden />
            {contacts.length} saved contact{contacts.length === 1 ? "" : "s"}
          </h2>

          {contacts.length === 0 ? (
            <p className="mt-4 rounded-3xl border border-line bg-white/70 p-6 text-sm text-content-secondary">
              No contacts yet. Add at least one person so your SOS reaches someone.
            </p>
          ) : (
            <ul className="mt-4 space-y-3">
              {contacts.map((contact) => (
                <li
                  key={contact.id}
                  className="flex items-center justify-between gap-3 rounded-3xl border border-line bg-white/85 p-4"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-content-primary">
                      {contact.fullName}
                      {contact.relation ? <span className="text-content-secondary"> · {contact.relation}</span> : null}
                    </p>
                    <p className="mt-0.5 truncate text-xs text-content-secondary">
                      {contact.phone} · priority {contact.priority} ·{" "}
                      {contact.notifyBySms ? "texts on" : "texts off"}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => edit(contact)}
                      aria-label={`Edit ${contact.fullName}`}
                      className="rounded-full p-2 text-content-secondary transition-colors hover:bg-blush hover:text-crimson-soft"
                    >
                      <Pencil className="h-4 w-4" aria-hidden />
                    </button>
                    <button
                      type="button"
                      onClick={() => void remove(contact)}
                      aria-label={`Delete ${contact.fullName}`}
                      className="rounded-full p-2 text-content-secondary transition-colors hover:bg-danger/10 hover:text-danger"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <EmergencyBottomNav />
    </div>
  );
}
