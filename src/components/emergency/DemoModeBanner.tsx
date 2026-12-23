/**
 * The always-visible demo mode indicator (spec §14).
 *
 * While demo mode is on, the banner sits under the navbar on every route so a
 * presenter or judge can never confuse a rehearsal with a real deployment, and
 * offers a one-tap way out.
 */

import { AnimatePresence, motion } from "framer-motion";
import { FlaskConical, X } from "lucide-react";
import { useEmergency } from "@/context/EmergencyContext";

export function DemoModeBanner() {
  const { demoMode, setDemoMode } = useEmergency();

  return (
    <AnimatePresence>
      {demoMode && (
        <motion.div
          initial={{ opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -10 }}
          className="no-print fixed inset-x-0 top-[4.6rem] z-[45] flex justify-center px-3 sm:top-[5.1rem]"
        >
          <div className="flex items-center gap-3 rounded-full border border-warn/50 bg-warn/20 px-4 py-2 text-xs font-medium text-content-primary shadow-glass backdrop-blur-xl">
            <FlaskConical className="h-3.5 w-3.5 text-warn" aria-hidden />
            <span>
              <strong>DEMO MODE</strong> · sample data only. No real alert, message or call is ever sent.
            </span>
            <button
              type="button"
              onClick={() => setDemoMode(false)}
              className="inline-flex items-center gap-1 rounded-full bg-white/70 px-2 py-1 text-[0.65rem] font-semibold uppercase tracking-[0.14em] text-content-secondary transition-colors hover:text-content-primary"
            >
              <X className="h-3 w-3" aria-hidden />
              Exit
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
