/**
 * Mobile navigation for the emergency module, with the SOS action held in the
 * centre (spec §13). Shown below the `md` breakpoint; the floating SOS button
 * covers larger screens.
 */

import { NavLink } from "react-router-dom";
import { FolderLock, Home, PhoneCall, QrCode, Siren, UserPlus, Users } from "lucide-react";
import { useEmergency } from "@/context/EmergencyContext";
import { EMERGENCY_DIAL_NUMBERS } from "@/lib/emergency/constants";
import { cn } from "@/lib/cn";

const LINKS = [
  { to: "/", label: "Home", icon: Home, end: true },
  { to: "/sos/contacts", label: "Contacts", icon: UserPlus },
  { to: "/sos/profile", label: "Profile", icon: QrCode },
  { to: "/sos/family", label: "Family", icon: Users },
  { to: "/sos/locker", label: "Locker", icon: FolderLock },
] as const;

export function EmergencyBottomNav() {
  const { beginCountdown } = useEmergency();

  return (
    <nav
      aria-label="Emergency navigation"
      className="no-print fixed inset-x-0 bottom-0 z-40 border-t border-line bg-white/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl md:hidden"
    >
      <div className="relative mx-auto flex max-w-lg items-end justify-between px-3 py-2">
        {LINKS.slice(0, 2).map((link) => (
          <NavItem key={link.to} {...link} />
        ))}

        <button
          type="button"
          onClick={() => beginCountdown({ reason: "manual", trigger: "manual_button" })}
          aria-label="Emergency SOS"
          className="-mt-8 flex h-16 w-16 flex-col items-center justify-center rounded-full text-white shadow-glow-red"
          style={{ background: "radial-gradient(120% 120% at 50% 20%, #f04452 0%, #e91e4d 46%, #c2183a 100%)" }}
        >
          <Siren className="h-6 w-6" aria-hidden />
          <span className="font-manrope text-[0.55rem] font-bold uppercase tracking-[0.18em]">SOS</span>
        </button>

        {LINKS.slice(2).map((link) => (
          <NavItem key={link.to} {...link} />
        ))}

        <a
          href={`tel:${EMERGENCY_DIAL_NUMBERS[0].number}`}
          className="flex flex-col items-center gap-1 px-2 py-1 text-content-secondary"
          aria-label={`Call ${EMERGENCY_DIAL_NUMBERS[0].number}`}
        >
          <PhoneCall className="h-5 w-5" aria-hidden />
          <span className="text-[0.6rem] font-medium uppercase tracking-[0.14em]">Call</span>
        </a>
      </div>
    </nav>
  );
}

function NavItem({
  to,
  label,
  icon: Icon,
  end,
}: {
  to: string;
  label: string;
  icon: typeof Home;
  end?: boolean;
}) {
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) =>
        cn(
          "flex flex-col items-center gap-1 px-2 py-1 transition-colors",
          isActive ? "text-crimson-soft" : "text-content-secondary",
        )
      }
    >
      <Icon className="h-5 w-5" aria-hidden />
      <span className="text-[0.6rem] font-medium uppercase tracking-[0.14em]">{label}</span>
    </NavLink>
  );
}
