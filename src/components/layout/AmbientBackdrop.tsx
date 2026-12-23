import { cn } from "@/lib/cn";

type AmbientBackdropProps = {
  variant?: "blood" | "ai" | "eupchar" | "ambulance" | "emergency";
};

/**
 * Full-viewport atmospheric lighting behind every route.
 *
 * All three variants now sit on the shared white / blush-pink / crimson
 * foundation, but each keeps a distinct personality:
 *   `blood`   — warm blush wash with crimson bloom (urgent, human, healthcare)
 *   `ai`      — cool pearl white with rose light (intelligent, futuristic)
 *   `eupchar` — near-white with the faintest coral tint (clinical, bookable)
 *
 * Everything here is decorative and lives behind the content: the wrapper is
 * `fixed inset-0 -z-10` and `pointer-events-none`, so it can never intercept a
 * click or push the layout around.
 */
export function AmbientBackdrop({ variant = "blood" }: AmbientBackdropProps) {
  if (variant === "emergency") {
    return (
      <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 overflow-hidden bg-[#FFF5F7]">
        {/* The flagship SOS surface gets the warmest, most urgent wash of the
            family — plus a soft radar sweep to suggest an active safety net. */}
        <div className="absolute inset-0 bg-[radial-gradient(120%_80%_at_50%_-14%,rgba(233,30,77,0.20),transparent_58%)]" />
        <div className="absolute -left-40 top-[-14rem] h-[46rem] w-[46rem] rounded-full bg-[radial-gradient(circle,rgba(240,68,82,0.22),transparent_64%)] blur-3xl motion-safe:animate-drift-glow" />
        <div className="absolute -right-48 top-20 h-[46rem] w-[46rem] rounded-full bg-[radial-gradient(circle,rgba(194,24,58,0.14),transparent_66%)] blur-3xl motion-safe:animate-drift-glow [animation-delay:-7s]" />

        {/* Concentric pulse rings, centred on the hero — calm, not alarming. */}
        <div className="absolute left-1/2 top-[20rem] -translate-x-1/2">
          {[18, 30, 44].map((size, index) => (
            <span
              key={size}
              className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-crimson/12"
              style={{ width: `${size}rem`, height: `${size}rem`, animationDelay: `${index * 0.6}s` }}
            />
          ))}
        </div>

        <svg className="absolute inset-0 h-full w-full opacity-45" aria-hidden>
          <defs>
            <pattern id="medipal-emergency-grid" width="68" height="68" patternUnits="userSpaceOnUse">
              <path d="M68 0 L0 0 0 68" fill="none" stroke="rgba(233,30,77,0.09)" strokeWidth="1" />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#medipal-emergency-grid)" />
        </svg>

        <div className="absolute inset-x-0 bottom-0 h-64 bg-gradient-to-t from-white via-white/70 to-transparent" />
      </div>
    );
  }

  if (variant === "eupchar") {
    return (
      <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 overflow-hidden bg-white">
        <div className="absolute -left-40 top-[-18rem] h-[38rem] w-[38rem] rounded-full bg-[radial-gradient(circle,rgba(233,30,77,0.08),transparent_66%)] blur-3xl" />
        <div className="absolute -right-44 top-32 h-[34rem] w-[34rem] rounded-full bg-[radial-gradient(circle,rgba(194,24,58,0.06),transparent_68%)] blur-3xl" />
        <div className="absolute inset-x-0 top-0 h-[26rem] bg-[linear-gradient(180deg,#fff5f7,transparent)]" />
        <div
          className="absolute inset-0 opacity-40"
          style={{
            backgroundImage:
              "linear-gradient(to right, rgba(232,221,225,0.6) 1px, transparent 1px), linear-gradient(to bottom, rgba(232,221,225,0.6) 1px, transparent 1px)",
            backgroundSize: "64px 64px",
            maskImage: "radial-gradient(120% 60% at 50% 0%, black, transparent 68%)",
            WebkitMaskImage: "radial-gradient(120% 60% at 50% 0%, black, transparent 68%)",
          }}
        />
      </div>
    );
  }

  if (variant === "ambulance") {
    return (
      <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 overflow-hidden bg-[#FFF7F8]">
        <div className="absolute inset-0 bg-[radial-gradient(120%_80%_at_50%_-12%,rgba(233,30,77,0.16),transparent_60%)]" />
        <div className="absolute -left-40 top-[-14rem] h-[42rem] w-[42rem] rounded-full bg-[radial-gradient(circle,rgba(240,68,82,0.18),transparent_64%)] blur-3xl motion-safe:animate-drift-glow" />
        <div className="absolute -right-48 top-24 h-[44rem] w-[44rem] rounded-full bg-[radial-gradient(circle,rgba(194,24,58,0.13),transparent_66%)] blur-3xl motion-safe:animate-drift-glow [animation-delay:-7s]" />

        {/* A calm transit grid — a suggestion of routes, nothing that moves. */}
        <svg className="absolute inset-0 h-full w-full opacity-50" aria-hidden>
          <defs>
            <pattern id="medipal-route-grid" width="72" height="72" patternUnits="userSpaceOnUse">
              <path
                d="M72 0 L0 0 0 72"
                fill="none"
                stroke="rgba(233,30,77,0.10)"
                strokeWidth="1"
              />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#medipal-route-grid)" />
        </svg>

        <div className="absolute inset-x-0 bottom-0 h-64 bg-gradient-to-t from-white via-white/70 to-transparent" />
      </div>
    );
  }

  if (variant === "ai") {
    return (
      <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 overflow-hidden bg-[#FDFBFC]">
        <svg className="absolute inset-0 h-full w-full opacity-70" aria-hidden>
          <defs>
            <pattern id="medipal-hex" width="58" height="50" patternUnits="userSpaceOnUse">
              <path
                d="M29 1 L57 17 L57 33 L29 49 L1 33 L1 17 Z"
                fill="none"
                stroke="rgba(233,30,77,0.1)"
                strokeWidth="1"
              />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#medipal-hex)" />
        </svg>

        <div className="absolute -left-32 top-[-14rem] h-[42rem] w-[42rem] rounded-full bg-[radial-gradient(circle,rgba(240,68,82,0.18),transparent_66%)] blur-2xl motion-safe:animate-drift-glow" />
        <div className="absolute -right-40 top-24 h-[38rem] w-[38rem] rounded-full bg-[radial-gradient(circle,rgba(194,24,58,0.12),transparent_68%)] blur-2xl motion-safe:animate-drift-glow [animation-delay:-6s]" />
        <div className="absolute bottom-[-18rem] left-1/3 h-[40rem] w-[40rem] rounded-full bg-[radial-gradient(circle,rgba(255,255,255,0.95),transparent_70%)] blur-2xl" />
        <div className="absolute inset-0 bg-[linear-gradient(180deg,rgba(255,255,255,0.7),rgba(255,255,255,0.3)_45%,rgba(253,251,252,0.9))]" />
      </div>
    );
  }

  /* Blood Bank — the warmest of the three. */
  return (
    <div aria-hidden className={cn("pointer-events-none fixed inset-0 -z-10 overflow-hidden bg-blush-soft")}>
      <div className="absolute inset-0 bg-[radial-gradient(125%_85%_at_50%_-15%,rgba(233,30,77,0.14),transparent_58%)]" />
      <div className="absolute inset-0 bg-[radial-gradient(80%_60%_at_88%_8%,rgba(255,231,237,0.85),transparent_62%)]" />
      <div className="absolute inset-0 bg-[radial-gradient(70%_55%_at_6%_82%,rgba(255,231,237,0.7),transparent_60%)]" />

      <div className="absolute -left-40 top-[-12rem] h-[44rem] w-[44rem] rounded-full bg-[radial-gradient(circle,rgba(240,68,82,0.16),transparent_65%)] blur-3xl motion-safe:animate-drift-glow" />
      <div className="absolute -right-52 top-1/4 h-[46rem] w-[46rem] rounded-full bg-[radial-gradient(circle,rgba(194,24,58,0.12),transparent_66%)] blur-3xl motion-safe:animate-drift-glow [animation-delay:-8s]" />

      <svg className="absolute inset-0 h-full w-full opacity-60" aria-hidden>
        <defs>
          <pattern id="medipal-hex-soft" width="58" height="50" patternUnits="userSpaceOnUse">
            <path
              d="M29 1 L57 17 L57 33 L29 49 L1 33 L1 17 Z"
              fill="none"
              stroke="rgba(233,30,77,0.09)"
              strokeWidth="1"
            />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#medipal-hex-soft)" />
      </svg>

      <div className="absolute inset-x-0 bottom-0 h-64 bg-gradient-to-t from-white via-white/70 to-transparent" />
    </div>
  );
}
