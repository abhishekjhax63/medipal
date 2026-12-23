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
import AboutPage from "@/pages/AboutPage";
import AIDoctorPage from "@/pages/AIDoctorPage";
import BloodBankPage from "@/pages/BloodBankPage";
import BloodBridgeLivePage from "@/pages/blood-bank/BloodBridgeLivePage";
import AdminConsolePage from "@/pages/blood-bank/AdminConsolePage";
import FacilityConsolePage from "@/pages/blood-bank/FacilityConsolePage";
import BloodDataAdminPage from "@/pages/admin/BloodDataAdminPage";
import ContactPage from "@/pages/ContactPage";
import ReviewsPage from "@/pages/ReviewsPage";
import EUpcharHomePage from "@/pages/eupchar/EUpcharHomePage";
import LocationSelectPage from "@/pages/eupchar/LocationSelectPage";
import HospitalDirectoryPage from "@/pages/eupchar/HospitalDirectoryPage";
import HospitalProfilePage from "@/pages/eupchar/HospitalProfilePage";
import ServiceDetailPage from "@/pages/eupchar/ServiceDetailPage";
import UploadPrescriptionPage from "@/pages/eupchar/UploadPrescriptionPage";
import PatientsPage from "@/pages/eupchar/PatientsPage";
import AppointmentsPage from "@/pages/eupchar/AppointmentsPage";
import ReportsPage from "@/pages/eupchar/ReportsPage";
import CheckoutPage from "@/pages/eupchar/CheckoutPage";
import ConfirmationPage from "@/pages/eupchar/ConfirmationPage";
import ReceiptPage from "@/pages/eupchar/ReceiptPage";
import DirectionsPage from "@/pages/eupchar/DirectionsPage";
import AdminPage from "@/pages/eupchar/AdminPage";
import AmbulancePage from "@/pages/ambulance/AmbulancePage";
import AmbulanceBookPage from "@/pages/ambulance/AmbulanceBookPage";
import AmbulanceTrackPage from "@/pages/ambulance/AmbulanceTrackPage";
import EmergencyHomePage from "@/pages/emergency/EmergencyHomePage";
import EmergencyContactsPage from "@/pages/emergency/EmergencyContactsPage";
import EmergencyProfilePage from "@/pages/emergency/EmergencyProfilePage";
import EmergencyHistoryPage from "@/pages/emergency/EmergencyHistoryPage";
import EmergencyTrackingPage from "@/pages/emergency/EmergencyTrackingPage";
import FamilySafetyPage from "@/pages/emergency/FamilySafetyPage";
import HealthLockerPage from "@/pages/emergency/HealthLockerPage";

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
  const isEmergency = location.pathname.startsWith("/sos") || location.pathname.startsWith("/track");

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

  // The public tracking page is a standalone view: no site chrome competes with it.
  const isTrackingOnly = location.pathname.startsWith("/track");

  return (
    <EupcharBookingProvider>
      <div className="relative flex min-h-screen flex-col">
        <AmbientBackdrop variant={backdropVariant} />
        {!isTrackingOnly && <GlassNavbar />}
        {!isTrackingOnly && <DemoModeBanner />}

        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={location.pathname}
            className="flex flex-1 flex-col"
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
          >
            <Routes location={location}>
              {/* 01 · Smart Emergency SOS is now the primary experience. */}
              <Route path="/" element={<EmergencyHomePage />} />
              <Route path="/sos" element={<EmergencyHomePage />} />
              <Route path="/sos/contacts" element={<EmergencyContactsPage />} />
              <Route path="/sos/profile" element={<EmergencyProfilePage />} />
              <Route path="/sos/history" element={<EmergencyHistoryPage />} />
              <Route path="/sos/family" element={<FamilySafetyPage />} />
              <Route path="/sos/locker" element={<HealthLockerPage />} />
              <Route path="/track/:token" element={<EmergencyTrackingPage />} />

              {/* 02 · Blood Bank — preserved in full, now the second experience. */}
              <Route path="/blood-bank" element={<BloodBankPage />} />
              <Route path="/blood-bank/live" element={<BloodBridgeLivePage />} />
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
          </motion.div>
        </AnimatePresence>

        {isEUpchar ? <EuFooter /> : !isAiDoctor && !isAmbulance && !isTrackingOnly ? <Footer /> : null}

        {/* Medi Voice — mounted outside the animated route container so the
            microphone button never unmounts mid-conversation. */}
        {!isTrackingOnly && <VoiceAssistant />}

        {/* Global emergency safety net — present on every route except the public tracking view. */}
        {!isTrackingOnly && (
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
