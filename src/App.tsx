import { Suspense, lazy } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { BrowserRouter, Route, Routes, useLocation } from "react-router-dom";
import { LoginModal } from "@/components/auth/LoginModal";
import { AmbientBackdrop } from "@/components/layout/AmbientBackdrop";
import { Footer } from "@/components/layout/Footer";
import { GlassNavbar } from "@/components/layout/GlassNavbar";
import { EuFooter } from "@/components/eupchar/EuFooter";
import { ActiveIncidentBar, SosOutcomeNotice } from "@/components/emergency/IncidentFeedback";
import { CountdownOverlay } from "@/components/emergency/CountdownOverlay";
import { DemoModeBanner } from "@/components/emergency/DemoModeBanner";
import { SosFab } from "@/components/emergency/SosFab";
import { EupcharBookingProvider } from "@/context/EupcharBookingContext";
import { EmergencyProvider } from "@/context/EmergencyContext";
import { VoiceAssistantProvider } from "@/context/VoiceAssistantContext";
import { UIProvider, useUI } from "@/context/UIContext";
import { VoiceAssistant } from "@/components/voice/VoiceAssistant";
import { useScrollBehaviour } from "@/hooks/useScrollBehaviour";
// The home / emergency screen is imported eagerly: it is the first paint and the
// SOS path, which must never wait on a network fetch (spec §5, §9).
import EmergencyHomePage from "@/pages/emergency/EmergencyHomePage";

/**
 * Route-level code splitting (spec §9, §14). Every other route is fetched on
 * demand, so the initial bundle stays small on a slow mobile connection. A route
 * whose chunk is still in flight is covered by the <Suspense> fallback below.
 */
const AboutPage = lazy(() => import("@/pages/AboutPage"));
const AIDoctorPage = lazy(() => import("@/pages/AIDoctorPage"));
const BloodBankPage = lazy(() => import("@/pages/BloodBankPage"));
const BloodBridgeLivePage = lazy(() => import("@/pages/blood-bank/BloodBridgeLivePage"));
const AdminConsolePage = lazy(() => import("@/pages/blood-bank/AdminConsolePage"));
const FacilityConsolePage = lazy(() => import("@/pages/blood-bank/FacilityConsolePage"));
const BloodDataAdminPage = lazy(() => import("@/pages/admin/BloodDataAdminPage"));
const ContactPage = lazy(() => import("@/pages/ContactPage"));
const ReviewsPage = lazy(() => import("@/pages/ReviewsPage"));
const EUpcharHomePage = lazy(() => import("@/pages/eupchar/EUpcharHomePage"));
const LocationSelectPage = lazy(() => import("@/pages/eupchar/LocationSelectPage"));
const HospitalDirectoryPage = lazy(() => import("@/pages/eupchar/HospitalDirectoryPage"));
const HospitalProfilePage = lazy(() => import("@/pages/eupchar/HospitalProfilePage"));
const ServiceDetailPage = lazy(() => import("@/pages/eupchar/ServiceDetailPage"));
const UploadPrescriptionPage = lazy(() => import("@/pages/eupchar/UploadPrescriptionPage"));
const PatientsPage = lazy(() => import("@/pages/eupchar/PatientsPage"));
const AppointmentsPage = lazy(() => import("@/pages/eupchar/AppointmentsPage"));
const ReportsPage = lazy(() => import("@/pages/eupchar/ReportsPage"));
const CheckoutPage = lazy(() => import("@/pages/eupchar/CheckoutPage"));
const ConfirmationPage = lazy(() => import("@/pages/eupchar/ConfirmationPage"));
const ReceiptPage = lazy(() => import("@/pages/eupchar/ReceiptPage"));
const DirectionsPage = lazy(() => import("@/pages/eupchar/DirectionsPage"));
const AdminPage = lazy(() => import("@/pages/eupchar/AdminPage"));
const AmbulancePage = lazy(() => import("@/pages/ambulance/AmbulancePage"));
const AmbulanceBookPage = lazy(() => import("@/pages/ambulance/AmbulanceBookPage"));
const AmbulanceTrackPage = lazy(() => import("@/pages/ambulance/AmbulanceTrackPage"));
const EmergencyContactsPage = lazy(() => import("@/pages/emergency/EmergencyContactsPage"));
const EmergencyProfilePage = lazy(() => import("@/pages/emergency/EmergencyProfilePage"));
const EmergencyHistoryPage = lazy(() => import("@/pages/emergency/EmergencyHistoryPage"));
const EmergencyTrackingPage = lazy(() => import("@/pages/emergency/EmergencyTrackingPage"));
const FamilySafetyPage = lazy(() => import("@/pages/emergency/FamilySafetyPage"));
const HealthLockerPage = lazy(() => import("@/pages/emergency/HealthLockerPage"));
const EmergencyHealthIdPage = lazy(() => import("@/pages/emergency/EmergencyHealthIdPage"));
const HealthIdSharePage = lazy(() => import("@/pages/emergency/HealthIdSharePage"));
const HospitalBedsPage = lazy(() => import("@/pages/beds/HospitalBedsPage"));
const BedProviderConsolePage = lazy(() => import("@/pages/beds/BedProviderConsolePage"));
const ScanPage = lazy(() => import("@/pages/scan/ScanPage"));
const DoctorsPage = lazy(() => import("@/pages/doctors/DoctorsPage"));

/** Shown only while an on-demand route chunk is still being fetched. */
function RouteFallback() {
  return (
    <div className="section-shell flex min-h-[50vh] items-center justify-center" role="status" aria-live="polite">
      <div className="flex items-center gap-3 rounded-full border border-line bg-white/85 px-5 py-3 text-sm text-content-secondary shadow-soft">
        <span className="h-4 w-4 animate-spin rounded-full border-2 border-line border-t-crimson" aria-hidden />
        Loading…
      </div>
    </div>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <UIProvider>
        <EmergencyProvider>
          <VoiceAssistantProvider>
            <AppShell />
          </VoiceAssistantProvider>
        </EmergencyProvider>
      </UIProvider>
    </BrowserRouter>
  );
}

function AppShell() {
  const location = useLocation();
  const { loginOpen, closeLogin } = useUI();
  const isAiDoctor = location.pathname.startsWith("/ai-doctor");
  const isEUpchar = location.pathname.startsWith("/e-upchar");
  const isAmbulance = location.pathname.startsWith("/ambulance");
  const isBeds = location.pathname.startsWith("/hospital-beds");
  const isScan = location.pathname.startsWith("/scan");
  const isDoctors = location.pathname.startsWith("/doctors");
  // The Emergency Health ID is part of the emergency module; its public share
  // view is a standalone rescue screen like the tracking link.
  const isEmergency =
    location.pathname.startsWith("/sos") ||
    location.pathname.startsWith("/track") ||
    location.pathname.startsWith("/health-id");
  const isHealthIdShare = /^\/health-id\/[A-Za-z0-9_-]{8,}\/?$/.test(location.pathname);

  useScrollBehaviour(location.pathname, location.hash);

  const backdropVariant = isEUpchar
    ? "eupchar"
    : isAiDoctor
      ? "ai"
      : isAmbulance
        ? "ambulance"
        : isEmergency
          ? "emergency"
          : "blood";

  // A rescuer's public view: no site chrome competes with it, exactly like the
  // live tracking link.
  const isStandalone = location.pathname.startsWith("/track") || isHealthIdShare;
  const showSiteChrome = !isStandalone && !isBeds && !isScan && !isDoctors;
  const showFooter = !isStandalone && !isEUpchar && !isAiDoctor && !isAmbulance && !isBeds && !isScan && !isDoctors;

  return (
    <EupcharBookingProvider>
      <div className="relative flex min-h-screen flex-col">
        <AmbientBackdrop variant={backdropVariant} />
        {showSiteChrome && <GlassNavbar />}
        {showSiteChrome && <DemoModeBanner />}

        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={location.pathname}
            className="flex flex-1 flex-col"
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
          >
            <Suspense fallback={<RouteFallback />}>
              <Routes location={location}>
              {/* 01 · Smart Emergency SOS is now the primary experience. */}
              <Route path="/" element={<EmergencyHomePage />} />
              <Route path="/sos" element={<EmergencyHomePage />} />
              <Route path="/sos/contacts" element={<EmergencyContactsPage />} />
              <Route path="/sos/profile" element={<EmergencyProfilePage />} />
              <Route path="/sos/history" element={<EmergencyHistoryPage />} />
              <Route path="/sos/family" element={<FamilySafetyPage />} />
              <Route path="/sos/locker" element={<HealthLockerPage />} />
              <Route path="/health-id" element={<EmergencyHealthIdPage />} />
              <Route path="/health-id/:token" element={<HealthIdSharePage />} />
              <Route path="/track/:token" element={<EmergencyTrackingPage />} />

              {/* 02 · Blood Bank — preserved in full, now the second experience. */}
              <Route path="/blood-bank" element={<BloodBankPage />} />
              <Route path="/blood-bank/live" element={<BloodBridgeLivePage />} />

              {/* 03 · Smart Hospital & Bed Finder — public finder + operator console. */}
              <Route path="/hospital-beds" element={<HospitalBedsPage />} />
              <Route path="/hospital-beds/console" element={<BedProviderConsolePage />} />

              {/* 05–08 · AI Scanner — medicine, prescription, report and skin. */}
              <Route path="/scan" element={<ScanPage />} />

              {/* 10 · Doctor Near You — real facilities, never a fabricated roster. */}
              <Route path="/doctors" element={<DoctorsPage />} />

              <Route path="/ai-doctor" element={<AIDoctorPage />} />
              <Route path="/about" element={<AboutPage />} />
              <Route path="/reviews" element={<ReviewsPage />} />
              <Route path="/contact" element={<ContactPage />} />

              {/* Blood Bank operator consoles — facility stock management and platform administration. */}
              <Route path="/blood-bank/facility" element={<FacilityConsolePage />} />
              <Route path="/blood-bank/admin" element={<AdminConsolePage />} />
              <Route path="/admin/blood-data" element={<BloodDataAdminPage />} />

              {/* E-UPCHAR — hospital discovery, diagnostics booking and patient management. */}
              <Route path="/e-upchar" element={<EUpcharHomePage />} />
              <Route path="/e-upchar/location" element={<LocationSelectPage />} />
              <Route path="/e-upchar/hospitals" element={<HospitalDirectoryPage />} />
              <Route path="/e-upchar/hospitals/:hospitalId" element={<HospitalProfilePage />} />
              <Route path="/e-upchar/services/:serviceId" element={<ServiceDetailPage />} />
              <Route path="/e-upchar/prescription" element={<UploadPrescriptionPage />} />
              <Route path="/e-upchar/patients" element={<PatientsPage />} />
              <Route path="/e-upchar/appointments" element={<AppointmentsPage />} />
              <Route path="/e-upchar/reports" element={<ReportsPage />} />
              <Route path="/e-upchar/checkout" element={<CheckoutPage />} />
              <Route path="/e-upchar/confirmation/:bookingId" element={<ConfirmationPage />} />
              <Route path="/e-upchar/receipt/:bookingId" element={<ReceiptPage />} />
              <Route path="/e-upchar/directions/:hospitalId" element={<DirectionsPage />} />
              <Route path="/e-upchar/admin" element={<AdminPage />} />

              {/* Ambulance — emergency transport and provider network. */}
              <Route path="/ambulance" element={<AmbulancePage />} />
              <Route path="/ambulance/book" element={<AmbulanceBookPage />} />
              <Route path="/ambulance/track" element={<AmbulanceTrackPage />} />
              <Route path="/ambulance/track/:bookingId" element={<AmbulanceTrackPage />} />

              <Route path="*" element={<EmergencyHomePage />} />
              </Routes>
            </Suspense>
          </motion.div>
        </AnimatePresence>

        {isEUpchar ? <EuFooter /> : showFooter ? <Footer /> : null}

        {/* Medi Voice — mounted outside the animated route container so the
            microphone button never unmounts mid-conversation. */}
        {!isStandalone && <VoiceAssistant />}

        {/* Global emergency safety net — present on every route except the public tracking view. */}
        {!isStandalone && (
          <>
            <SosFab />
            <ActiveIncidentBar />
            <SosOutcomeNotice />
          </>
        )}
        <CountdownOverlay />

        <LoginModal open={loginOpen} onClose={closeLogin} />
      </div>
    </EupcharBookingProvider>
  );
}
