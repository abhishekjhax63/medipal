/**
 * Smart Emergency SOS — the flagship screen (spec §2, §3, §13).
 *
 * This is deliberately the first thing a visitor can act on. It leads with the
 * one action that matters, states exactly what MEDIPAL will and will not do, and
 * keeps a way to dial a real emergency number in view at all times.
 */

import { useState } from "react";
import { Link } from "react-router-dom";
import {
  Activity,
  AlertCircle,
  Ambulance,
  BedDouble,
  ChevronRight,
  Clock3,
  Droplet,
  FolderLock,
  HeartPulse,
  History,
  MapPin,
  Microscope,
  PhoneCall,
  QrCode,
  ScanLine,
  ShieldCheck,
  Stethoscope,
  UserPlus,
  Users,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Reveal } from "@/components/ui/Reveal";
import { GlassCard } from "@/components/ui/GlassCard";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { SosButton } from "@/components/emergency/SosButton";
import { EmergencyNumbersPanel } from "@/components/emergency/EmergencyNumbersPanel";
import { MonitoringPanel } from "@/components/emergency/MonitoringPanel";
import { DeliveryStatusList } from "@/components/emergency/DeliveryStatusList";
import { EmergencyBottomNav } from "@/components/emergency/EmergencyBottomNav";
import { useEmergency } from "@/context/EmergencyContext";

/**
 * The rest of the platform, in the order spec §18 lays out. Every card opens a
 * real, working route — the same routes Medi Voice navigates to.
 */
const CORE_FEATURES: readonly { label: string; description: string; to: string; icon: LucideIcon }[] = [
  {
    label: "Blood Bank",
    description: "Search live blood availability and raise a request.",
    to: "/blood-bank",
    icon: Droplet,
  },
  {
    label: "Hospital & Bed Finder",
    description: "Find hospitals near you and see reported bed availability.",
    to: "/hospital-beds",
    icon: BedDouble,
  },
  {
    label: "AI Doctor",
    description: "Ask general health questions. Not a diagnosis or a prescription.",
    to: "/ai-doctor",
    icon: Stethoscope,
  },
  {
    label: "AI Scanner",
    description: "Read a medicine, prescription, report or skin concern from a photo.",
    to: "/scan",
    icon: ScanLine,
  },
  {
    label: "Diagnostic & Test Finder",
    description: "Find labs, imaging and checkup services on E-UPCHAR.",
    to: "/e-upchar/hospitals",
    icon: Microscope,
  },
  {
    label: "Doctor Near You",
    description: "See clinics and hospitals around you. Call to confirm details.",
    to: "/doctors",
    icon: MapPin,
  },
  {
    label: "Health Locker & Emergency ID",
    description: "Keep records and share a scannable Emergency Health ID.",
    to: "/health-id",
    icon: QrCode,
  },
  {
    label: "Family Safety",
    description: "Link family members and follow a live emergency when they consent.",
    to: "/sos/family",
    icon: Users,
  },
  {
    label: "Ambulance",
    description: "Emergency transport options with real provider contacts.",
    to: "/ambulance",
    icon: Ambulance,
  },
];

export default function EmergencyHomePage() {
  const {
    info,
    infoError,
    loadingInfo,
    contacts,
    contactsSource,
    profile,
    familyLinks,
    lockerDocuments,
    activeIncident,
    beginCountdown,
    triggerSos,
    lastOutcome,
    pendingQueueCount,
    demoMode,
    messagingConfigured,
  } = useEmergency();

  const [sending, setSending] = useState(false);

  const holdToSend = async () => {
    setSending(true);
    try {
      await triggerSos({ trigger: "manual_button" });
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="relative pb-28">
      {/* ---------------- Hero ---------------- */}
      <section className="section-shell pt-32 sm:pt-36 lg:pt-40">
        <div className="grid items-center gap-12 lg:grid-cols-[1.05fr_0.95fr]">
          <Reveal>
            <p className="eyebrow mb-4">
              <span className="mr-3 inline-block h-px w-8 translate-y-[-3px] bg-gradient-to-r from-crimson-bright to-transparent align-middle" />
              01 · Smart Emergency SOS
            </p>
            <h1 className="font-display text-4xl font-semibold leading-[1.05] tracking-[-0.02em] text-content-primary sm:text-5xl lg:text-6xl">
              Your phone. Your safety. <span className="text-gradient-red">Your emergency lifeline.</span>
            </h1>
            <p className="mt-5 max-w-xl text-base leading-relaxed text-content-secondary sm:text-lg">
              One tap or a press-and-hold alerts the people you trust with your location and medical details. Shake and
              impact detection can raise the alarm for you when you cannot. Nothing is ever sent without a countdown you
              can stop.
            </p>

            <div className="mt-6 flex flex-wrap items-center gap-2">
              <span className="chip">
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden />
                No login needed to call
              </span>
              <span className="chip">
                <Activity className="h-3.5 w-3.5" aria-hidden />
                Works offline with a queue
              </span>
              {messagingConfigured ? (
                <span className="chip">Auto-notify: connected</span>
              ) : (
                <span className="chip">
                  <AlertCircle className="h-3.5 w-3.5 text-warn" aria-hidden />
                  Auto-notify: not connected
                </span>
              )}
            </div>

            {demoMode && (
              <p className="mt-4 inline-flex items-center gap-2 rounded-2xl border border-warn/50 bg-warn/15 px-4 py-2.5 text-sm font-medium text-content-primary">
                <AlertCircle className="h-4 w-4 text-warn" aria-hidden />
                Demo mode is on. Rehearsals use sample data and never contact anyone.
              </p>
            )}

            {pendingQueueCount > 0 && (
              <p className="mt-4 inline-flex items-center gap-2 rounded-2xl border border-warn/50 bg-warn/15 px-4 py-2.5 text-sm text-content-primary">
                <Clock3 className="h-4 w-4 text-warn" aria-hidden />
                {pendingQueueCount} alert{pendingQueueCount > 1 ? "s" : ""} waiting on this device to be sent.
              </p>
            )}
          </Reveal>

          <Reveal delay={0.1} className="flex flex-col items-center gap-5">
            <SosButton
              busy={sending}
              onTap={() => beginCountdown({ reason: "manual", trigger: "manual_button" })}
              onLongPress={() => void holdToSend()}
            />
            <p className="max-w-xs text-center text-xs text-content-secondary">
              Tap opens a {info?.countdownSeconds ?? 30}-second countdown you can cancel. Holding sends straight away.
            </p>
          </Reveal>
        </div>
      </section>

      {/* ---------------- Result of the last action ---------------- */}
      {lastOutcome && !lastOutcome.error && lastOutcome.bundle && (
        <section className="section-shell mt-12">
          <GlassCard className="p-6">
            <h2 className="flex items-center gap-2 font-display text-xl font-semibold text-content-primary">
              <ShieldCheck className="h-5 w-5 text-ok" aria-hidden />
              Alert recorded · {lastOutcome.bundle.incident.publicRef}
            </h2>
            <p className="mt-1 text-sm text-content-secondary">
              {lastOutcome.bundle.incident.triggerConfidence === "simulated"
                ? "This was a demo rehearsal. No real alert was sent."
                : "Your emergency was recorded. Below is exactly what happened for each contact."}
            </p>
            <DeliveryStatusList
              className="mt-4"
              notifications={lastOutcome.bundle.notifications}
              messagingConfigured={lastOutcome.bundle.messagingConfigured}
            />
            {lastOutcome.bundle.trackingUrl && (
              <p className="mt-4 break-all rounded-2xl border border-line bg-blush-soft p-3 text-xs text-content-secondary">
                Live tracking link:{" "}
                <Link
                  to={`/track/${lastOutcome.bundle.trackingToken}`}
                  className="font-medium text-crimson-soft underline underline-offset-2"
                >
                  {lastOutcome.bundle.trackingUrl}
                </Link>
              </p>
            )}
          </GlassCard>
        </section>
      )}

      {/* ---------------- Emergency numbers ---------------- */}
      <section className="section-shell mt-16">
        <SectionHeading
          eyebrow="Direct dial"
          title="Call for help now"
          description="These numbers connect you straight to official services. MEDIPAL does not place, route or monitor the call."
        />
        <div className="mt-6">
          <EmergencyNumbersPanel />
        </div>
      </section>

      {/* ---------------- Monitoring ---------------- */}
      <section className="section-shell mt-16 grid gap-6 lg:grid-cols-2">
        <div>
          <SectionHeading eyebrow="Automatic detection" title="Let your device watch for you" />
          <div className="mt-6">
            <MonitoringPanel />
          </div>
        </div>

        <div className="space-y-6">
          <GlassCard className="p-5" hairline>
            <h3 className="flex items-center gap-2 font-display text-lg font-semibold text-content-primary">
              <UserPlus className="h-5 w-5 text-crimson" aria-hidden />
              Emergency contacts
            </h3>
            <p className="mt-1 text-sm text-content-secondary">
              {contacts.length > 0
                ? `${contacts.length} contact${contacts.length > 1 ? "s" : ""} will be notified with your location and a secure tracking link.`
                : "No contacts yet. Add at least one so your alert reaches someone."}
              {contactsSource === "cache" && " Showing contacts saved on this device."}
            </p>
            <Link to="/sos/contacts" className="btn-primary mt-4 w-full sm:w-auto">
              Manage contacts
            </Link>
          </GlassCard>

          <GlassCard className="p-5" hairline>
            <h3 className="flex items-center gap-2 font-display text-lg font-semibold text-content-primary">
              <HeartPulse className="h-5 w-5 text-crimson" aria-hidden />
              Emergency medical profile
            </h3>
            <p className="mt-1 text-sm text-content-secondary">
              {profile
                ? "Your medical details are shared with responders via a QR code, field by field, whenever you choose."
                : "Add blood group, allergies and conditions. You decide which fields are shared."}
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <Link to="/sos/profile" className="btn-primary">
                <QrCode className="h-4 w-4" aria-hidden />
                Medical profile &amp; QR
              </Link>
              <Link to="/sos/history" className="btn-secondary">
                <History className="h-4 w-4" aria-hidden />
                History
              </Link>
            </div>
          </GlassCard>

          <GlassCard className="p-5" hairline>
            <h3 className="flex items-center gap-2 font-display text-lg font-semibold text-content-primary">
              <Users className="h-5 w-5 text-crimson" aria-hidden />
              Family &amp; health records
            </h3>
            <p className="mt-1 text-sm text-content-secondary">
              {familyLinks.length > 0
                ? `${familyLinks.length} family link${familyLinks.length === 1 ? "" : "s"} — a member is linked only after they consent.`
                : "Invite a family member to your safety circle. They are linked only after they consent."}
              {lockerDocuments.length > 0 && ` ${lockerDocuments.length} document${lockerDocuments.length === 1 ? "" : "s"} in your locker.`}
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <Link to="/sos/family" className="btn-secondary">
                <Users className="h-4 w-4" aria-hidden />
                Family safety
              </Link>
              <Link to="/sos/locker" className="btn-secondary">
                <FolderLock className="h-4 w-4" aria-hidden />
                Health locker
              </Link>
            </div>
          </GlassCard>
        </div>
      </section>

      {/* ---------------- The rest of the platform (§18) ---------------- */}
      <section className="section-shell mt-16">
        <SectionHeading
          eyebrow="Everything in MEDIPAL"
          title="Emergencies, blood, hospitals and AI care — in one place"
          description="Every card below opens a working screen. Nothing here is a placeholder, and nothing invents data."
        />
        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {CORE_FEATURES.map((feature, index) => (
            <Reveal key={feature.to} delay={index * 0.03} className="h-full">
              <Link to={feature.to} className="block h-full">
                <GlassCard className="flex h-full flex-col gap-3 p-5">
                  <span className="flex h-10 w-10 items-center justify-center rounded-2xl border border-line bg-blush-soft text-crimson">
                    <feature.icon className="h-5 w-5" aria-hidden />
                  </span>
                  <span className="font-display text-base font-semibold leading-snug text-content-primary">
                    {feature.label}
                  </span>
                  <span className="text-sm leading-relaxed text-content-secondary">{feature.description}</span>
                  <span className="mt-auto flex items-center gap-1 text-sm font-semibold text-crimson-soft">
                    Open
                    <ChevronRight className="h-3.5 w-3.5" aria-hidden />
                  </span>
                </GlassCard>
              </Link>
            </Reveal>
          ))}
        </div>
      </section>

      {/* ---------------- Active incident ---------------- */}
      {activeIncident && (
        <section className="section-shell mt-16">
          <GlassCard className="p-6" hairline>
            <h2 className="font-display text-xl font-semibold text-content-primary">
              Open emergency · {activeIncident.incident.publicRef}
            </h2>
            <DeliveryStatusList
              className="mt-4"
              notifications={activeIncident.notifications}
              messagingConfigured={activeIncident.messagingConfigured}
            />
          </GlassCard>
        </section>
      )}

      {/* ---------------- Honesty panel ---------------- */}
      <section className="section-shell mt-16">
        <GlassCard className="p-6" hairline>
          <h2 className="flex items-center gap-2 font-display text-xl font-semibold text-content-primary">
            <AlertCircle className="h-5 w-5 text-crimson" aria-hidden />
            What this can and cannot do
          </h2>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div className="rounded-2xl border border-line bg-white/70 p-4">
              <p className="text-sm font-semibold text-content-primary">What it does</p>
              <ul className="mt-2 space-y-1.5 text-sm text-content-secondary">
                <li>Records an emergency with a unique ID, time and your last location.</li>
                <li>Notifies the contacts you chose, by text, when a messaging provider is connected.</li>
                <li>Shares a live tracking link that expires and can be revoked.</li>
                <li>Estimates shakes and possible impacts, with a countdown you can cancel.</li>
              </ul>
            </div>
            <div className="rounded-2xl border border-line bg-white/70 p-4">
              <p className="text-sm font-semibold text-content-primary">What it does not do</p>
              <ul className="mt-2 space-y-1.5 text-sm text-content-secondary">
                <li>It is not a dispatch service and cannot send police, an ambulance or a hospital.</li>
                <li>It never places a call for you — the numbers above dial from your phone.</li>
                <li>It cannot detect every accident, and a detection is only ever a possibility.</li>
                <li>It cannot monitor while the tab is closed or the phone is locked.</li>
              </ul>
            </div>
          </div>

          {loadingInfo && <p className="mt-4 text-xs text-content-secondary">Checking what is configured…</p>}
          {infoError && (
            <p className="mt-4 text-xs text-content-secondary">
              Live configuration could not be loaded ({infoError}). Emergency numbers still work below.
            </p>
          )}
          {info?.disclaimer && <p className="mt-4 text-xs leading-relaxed text-content-secondary">{info.disclaimer}</p>}

          {info?.sources?.length ? (
            <p className="mt-4 text-xs text-content-secondary">
              Data sources: {info.sources.map((s) => s.name).join(", ")}.
            </p>
          ) : null}

          <a
            href="tel:112"
            className="mt-4 inline-flex items-center gap-2 text-sm font-semibold text-crimson-soft underline underline-offset-2"
          >
            <PhoneCall className="h-4 w-4" aria-hidden />
            In an emergency, call 112 directly
          </a>
        </GlassCard>
      </section>

      <EmergencyBottomNav />
    </div>
  );
}
