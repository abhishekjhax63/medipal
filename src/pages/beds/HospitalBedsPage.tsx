/**
 * Smart Hospital & Bed Finder — the public finder (spec §3).
 *
 * The whole point of this screen is honesty. A hospital appears here because it
 * exists on the map, and a bed count appears only when that hospital reported it
 * itself. Everything else is shown as "not reported — call to confirm", with the
 * hospital's own phone number. MEDIPAL never invents, estimates or places a bed
 * number, a phone number, opening hours, a name or a rating.
 */

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  AlertCircle,
  Building2,
  Clock,
  Info,
  Loader2,
  LocateFixed,
  MapPin,
  Navigation,
  Phone,
  Search,
  ShieldCheck,
} from "lucide-react";
import { cn } from "@/lib/cn";
import { GlassCard } from "@/components/ui/GlassCard";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { bedApi } from "@/services/beds/api";
import {
  BED_CATEGORIES,
  BED_CATEGORY_LABEL,
  BED_FRESHNESS_LABEL,
  summariseBedAvailability,
  type BedCategory,
  type BedFacility,
  type BedSearchResponse,
} from "@/services/beds/types";
import {
  FACILITY_KIND_LABEL,
  RADIUS_OPTIONS_KM,
  facilityDirectionsUrl,
  formatFacilityDistance,
} from "@/services/facilities/types";

const DEFAULT_RADIUS_KM = 10;

type FinderState =
  | { kind: "idle" }
  | { kind: "loading"; label: string }
  | { kind: "ready"; data: BedSearchResponse }
  | { kind: "error"; message: string };

export default function HospitalBedsPage() {
  const [searchParams] = useSearchParams();
  const [query, setQuery] = useState("");
  const [radiusKm, setRadiusKm] = useState<number>(DEFAULT_RADIUS_KM);
  const [category, setCategory] = useState<BedCategory | "">("");
  const [coords, setCoords] = useState<{ latitude: number; longitude: number } | null>(null);
  const [geoMessage, setGeoMessage] = useState<string | null>(null);
  const [state, setState] = useState<FinderState>({ kind: "idle" });
  const initialized = useRef(false);

  const runSearch = useCallback(
    async (
      input: {
        query?: string;
        latitude?: number;
        longitude?: number;
        radiusKm: number;
        category: BedCategory | "";
      },
      label: string,
    ) => {
      setState({ kind: "loading", label });
      try {
        const data = await bedApi.search({
          query: input.query,
          latitude: input.latitude,
          longitude: input.longitude,
          radiusKm: input.radiusKm,
          category: input.category,
        });
        setState({ kind: "ready", data });
      } catch (error) {
        setState({
          kind: "error",
          message:
            error instanceof Error && error.message
              ? error.message
              : "MEDIPAL could not complete that search. Please try again.",
        });
      }
    },
    [],
  );

  // The voice assistant deep-links here with ?q= and ?category=. Pre-fill and run
  // that search once on mount so the visitor lands on a result, not a blank form.
  useEffect(() => {
    if (initialized.current) return;
    initialized.current = true;
    const initialQuery = (searchParams.get("q") ?? "").trim();
    const rawCategory = (searchParams.get("category") ?? "").trim();
    const initialCategory: BedCategory | "" = (BED_CATEGORIES as readonly string[]).includes(rawCategory)
      ? (rawCategory as BedCategory)
      : "";
    if (initialQuery) setQuery(initialQuery);
    if (initialCategory) setCategory(initialCategory);
    if (initialQuery) {
      void runSearch(
        { query: initialQuery, radiusKm: DEFAULT_RADIUS_KM, category: initialCategory },
        `Searching near ${initialQuery}…`,
      );
    }
  }, [searchParams, runSearch]);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = query.trim();
    if (!trimmed && !coords) {
      setState({
        kind: "error",
        message: "Enter a city, area or PIN code — or share your location — so MEDIPAL knows where to look.",
      });
      return;
    }
    if (trimmed) {
      void runSearch({ query: trimmed, radiusKm, category }, `Searching near ${trimmed}…`);
    } else if (coords) {
      void runSearch(
        { latitude: coords.latitude, longitude: coords.longitude, radiusKm, category },
        "Finding hospitals around your location…",
      );
    }
  };

  const handleLocate = () => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setGeoMessage("This browser cannot share a location. Enter a city, area or PIN code instead.");
      return;
    }
    setGeoMessage("Getting your location…");
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const next = { latitude: position.coords.latitude, longitude: position.coords.longitude };
        setCoords(next);
        setGeoMessage(null);
        void runSearch(
          { latitude: next.latitude, longitude: next.longitude, radiusKm, category },
          "Finding hospitals around your location…",
        );
      },
      (error) => {
        // A denied fix never blocks manual entry — the form keeps working.
        setCoords(null);
        setGeoMessage(
          error.code === error.PERMISSION_DENIED
            ? "Location permission was declined. Enter a city, area or PIN code instead."
            : "Your device could not provide a location. Enter a place manually instead.",
        );
      },
      { enableHighAccuracy: false, timeout: 12_000, maximumAge: 60_000 },
    );
  };

  return (
    <div className="relative pb-24">
      <section className="section-shell pt-32 sm:pt-36 lg:pt-40">
        <SectionHeading
          eyebrow="03 · Smart Hospital & Bed Finder"
          title={
            <>
              Find a hospital bed — <span className="text-gradient-red">shown only when it is real.</span>
            </>
          }
          description="Search real hospitals and clinics from OpenStreetMap. A bed count appears only when the hospital itself reported it; otherwise MEDIPAL says so plainly and asks you to call."
        />
        <div className="mt-6 flex flex-wrap items-center gap-2">
          <span className="chip">
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden />
            No invented bed counts
          </span>
          <span className="chip">
            <AlertCircle className="h-3.5 w-3.5 text-warn" aria-hidden />
            Call to confirm when unreported
          </span>
        </div>
      </section>

      {/* ---------------- Search ---------------- */}
      <section className="section-shell mt-10">
        <GlassCard className="p-6 sm:p-8" hairline>
          <form onSubmit={handleSubmit} className="grid gap-5">
            <div className="grid gap-3 sm:grid-cols-[1.7fr_auto] sm:items-end">
              <label className="block">
                <span className="field-label">City, area or PIN code</span>
                <div className="relative">
                  <Search
                    className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-content-secondary"
                    aria-hidden
                  />
                  <input
                    className="field pl-11"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="e.g. Patna, Kankarbagh or 800020"
                    autoComplete="off"
                  />
                </div>
              </label>
              <div className="flex flex-wrap gap-2.5">
                <button type="submit" className="btn-primary">
                  <Search className="h-4 w-4" aria-hidden />
                  Search
                </button>
                <button type="button" onClick={handleLocate} className="btn-secondary">
                  <LocateFixed className="h-4 w-4" aria-hidden />
                  Use my location
                </button>
              </div>
            </div>

            {geoMessage && (
              <p className="text-xs text-content-secondary" role="status">
                {geoMessage}
              </p>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block">
                <span className="field-label">Search radius</span>
                <select
                  className="field"
                  value={radiusKm}
                  onChange={(event) => setRadiusKm(Number(event.target.value))}
                >
                  {RADIUS_OPTIONS_KM.map((option) => (
                    <option key={option} value={option}>
                      Within {option} km
                    </option>
                  ))}
                </select>
              </label>

              <div>
                <span className="field-label">Bed category</span>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setCategory("")}
                    aria-pressed={category === ""}
                    className={cn("chip", category === "" && "border-crimson/35 bg-blush text-crimson-soft")}
                  >
                    Any
                  </button>
                  {BED_CATEGORIES.map((option) => (
                    <button
                      key={option}
                      type="button"
                      onClick={() => setCategory(option)}
                      aria-pressed={category === option}
                      className={cn("chip", category === option && "border-crimson/35 bg-blush text-crimson-soft")}
                    >
                      {BED_CATEGORY_LABEL[option]}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </form>
        </GlassCard>
      </section>

      {/* ---------------- Results ---------------- */}
      <section className="section-shell mt-10">
        {state.kind === "idle" && (
          <GlassCard className="p-6" tone="light">
            <p className="flex items-start gap-2.5 text-sm leading-relaxed text-content-secondary">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-crimson" aria-hidden />
              Enter a place or use “Use my location”. MEDIPAL lists the real hospitals OpenStreetMap holds for
              that area, and shows a bed count only when a hospital reported one.
            </p>
          </GlassCard>
        )}

        {state.kind === "loading" && <LoadingState label={state.label} />}

        {state.kind === "error" && (
          <GlassCard className="p-6" tone="light">
            <div className="flex items-start gap-3">
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-danger" aria-hidden />
              <div className="min-w-0">
                <p className="text-sm font-medium text-content-primary">The bed search could not complete</p>
                <p className="mt-1.5 text-sm leading-relaxed text-content-secondary">{state.message}</p>
              </div>
            </div>
          </GlassCard>
        )}

        {state.kind === "ready" && <Results data={state.data} />}
      </section>

      {/* ---------------- Honesty panel ---------------- */}
      <section className="section-shell mt-14">
        <GlassCard className="p-6" hairline>
          <h2 className="flex items-center gap-2 font-display text-xl font-semibold text-content-primary">
            <ShieldCheck className="h-5 w-5 text-crimson" aria-hidden />
            What MEDIPAL will and will not show
          </h2>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div className="rounded-2xl border border-line bg-white/70 p-4">
              <p className="text-sm font-semibold text-content-primary">What it shows</p>
              <ul className="mt-2 space-y-1.5 text-sm text-content-secondary">
                <li>Real hospitals and clinics from OpenStreetMap, with the name, address, phone and hours the source publishes.</li>
                <li>A bed count only when the hospital itself reported it, with the time and who reported it.</li>
                <li>An explicit “call to confirm” whenever a count is not reported.</li>
              </ul>
            </div>
            <div className="rounded-2xl border border-line bg-white/70 p-4">
              <p className="text-sm font-semibold text-content-primary">What it never does</p>
              <ul className="mt-2 space-y-1.5 text-sm text-content-secondary">
                <li>It never invents, estimates or leaves a placeholder for a bed number.</li>
                <li>It never shows a phone number, opening hours, name or rating the source does not carry.</li>
                <li>Being listed is not a promise that a bed, doctor or service is available.</li>
              </ul>
            </div>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <Link to="/hospital-beds/console" className="btn-secondary px-4 py-2.5">
              <Building2 className="h-4 w-4" aria-hidden />
              Hospital staff console
            </Link>
            <span className="text-xs text-content-secondary">
              Hospital staff can register a facility and report bed availability there.
            </span>
          </div>
        </GlassCard>
      </section>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Results                                                             */
/* ------------------------------------------------------------------ */

function Results({ data }: { data: BedSearchResponse }) {
  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="eyebrow">{data.areaLabel ? `Near ${data.areaLabel}` : "Near the selected point"}</p>
        <span className="text-[0.7rem] uppercase tracking-[0.16em] text-content-secondary">
          {data.facilities.length} shown
          {data.totalMatching > data.facilities.length ? ` of ${data.totalMatching} matching` : ""} ·{" "}
          {data.radiusMeters / 1000} km radius
        </span>
      </div>

      <GlassCard className="p-4" tone="light">
        <p className="text-xs leading-relaxed text-content-secondary">
          <span className="font-semibold text-content-primary">How availability works: </span>
          {data.availabilityPolicy}
        </p>
        {!data.availabilityConfigured && (
          <p className="mt-2 flex items-start gap-2 text-xs leading-relaxed text-warn">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
            Live provider reporting is not configured on this deployment, so no hospital can report a count here
            yet.
          </p>
        )}
      </GlassCard>

      {data.facilities.length === 0 ? (
        <GlassCard className="p-6" tone="light">
          <p className="text-sm leading-relaxed text-content-secondary">
            OpenStreetMap holds no matching hospital inside {data.radiusMeters / 1000} km of that point. That is
            what the source contains — MEDIPAL will not fill the list with facilities it cannot verify. Try a
            larger radius or a nearby larger town.
          </p>
        </GlassCard>
      ) : (
        <ul className="grid gap-4 lg:grid-cols-2">
          {data.facilities.map((facility) => (
            <li key={facility.id}>
              <FacilityCard facility={facility} />
            </li>
          ))}
        </ul>
      )}

      <p className="text-[0.7rem] leading-relaxed text-content-secondary">
        Hospital data{" "}
        <a
          href={data.attribution.url}
          target="_blank"
          rel="noreferrer noopener"
          title={data.attribution.licence}
          className="font-medium text-crimson-soft underline decoration-dotted underline-offset-2"
        >
          {data.attribution.text}
        </a>{" "}
        · {data.attribution.licence}. Retrieved from {data.sources.geocoder} and {data.sources.directory}.
      </p>
    </div>
  );
}

function LoadingState({ label }: { label: string }) {
  return (
    <div aria-live="polite">
      <p className="flex items-center gap-3 text-sm text-content-secondary">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
        {label}
      </p>
      <div className="mt-5 grid gap-4 lg:grid-cols-2">
        {[0, 1].map((row) => (
          <GlassCard key={row} className="p-5" tone="light">
            <div className="h-5 w-2/3 animate-pulse rounded-full bg-blush" />
            <div className="mt-3 h-3 w-1/2 animate-pulse rounded-full bg-blush-soft" />
            <div className="mt-6 h-16 animate-pulse rounded-2xl bg-blush-soft" />
          </GlassCard>
        ))}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Facility card                                                       */
/* ------------------------------------------------------------------ */

function FacilityCard({ facility }: { facility: BedFacility }) {
  const distance = formatFacilityDistance(facility.distanceMeters);
  const name = facility.name ?? "Unnamed facility";

  return (
    <GlassCard className="flex h-full flex-col p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2">
            <span className="font-display text-base font-semibold text-content-primary">{name}</span>
            <span className="chip">{FACILITY_KIND_LABEL[facility.kind]}</span>
          </p>
          {facility.address ? (
            <p className="mt-1.5 flex items-start gap-1.5 text-xs leading-relaxed text-content-secondary">
              <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
              {facility.address}
            </p>
          ) : (
            <p className="mt-1.5 text-xs leading-relaxed text-content-secondary">Street address not listed.</p>
          )}
        </div>
        {distance && <span className="chip shrink-0">{distance}</span>}
      </div>

      <dl className="mt-3 grid gap-1.5 text-xs leading-relaxed text-content-secondary">
        <div className="flex flex-wrap items-center gap-2">
          <dt className="inline-flex items-center gap-1.5">
            <Phone className="h-3.5 w-3.5" aria-hidden />
            Phone
          </dt>
          <dd>
            {facility.phone ? (
              <a href={`tel:${facility.phone}`} className="font-medium text-crimson-soft hover:underline">
                {facility.phone}
              </a>
            ) : (
              <span>Not listed.</span>
            )}
          </dd>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <dt className="inline-flex items-center gap-1.5">
            <Clock className="h-3.5 w-3.5" aria-hidden />
            Opening hours
          </dt>
          <dd>{facility.openingHours ? <span>{facility.openingHours}</span> : <span>Not listed.</span>}</dd>
        </div>
      </dl>

      <AvailabilityBlock facility={facility} />

      <div className="mt-4">
        <a
          href={facilityDirectionsUrl(facility)}
          target="_blank"
          rel="noreferrer noopener"
          className="btn-secondary px-3.5 py-2 text-[0.8rem]"
        >
          <Navigation className="h-3.5 w-3.5" aria-hidden />
          Directions
        </a>
      </div>
    </GlassCard>
  );
}

/**
 * The honesty boundary, rendered. Counts appear only when the facility reported
 * them; otherwise the card states that plainly and offers a call-to-confirm
 * action — never a zero, never a guess.
 */
function AvailabilityBlock({ facility }: { facility: BedFacility }) {
  const availability = facility.availability ?? [];

  if (availability.length === 0) {
    return (
      <div className="mt-3 rounded-2xl border border-warn/40 bg-warn/10 px-3.5 py-3">
        <p className="flex items-start gap-2 text-xs font-medium leading-relaxed text-content-primary">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warn" aria-hidden />
          Bed availability not reported — call the hospital to confirm.
        </p>
        {facility.availabilityStatus === "not_configured" && (
          <p className="mt-2 text-[0.72rem] leading-relaxed text-content-secondary">
            Live provider reporting is not configured on this deployment, so no hospital can report a count here.
          </p>
        )}
        {facility.phone ? (
          <a href={`tel:${facility.phone}`} className="btn-primary mt-2.5 px-3.5 py-2 text-[0.8rem]">
            <Phone className="h-3.5 w-3.5" aria-hidden />
            Call hospital to confirm
          </a>
        ) : (
          <p className="mt-2 text-[0.72rem] leading-relaxed text-content-secondary">
            MEDIPAL has no phone number for this hospital, so it cannot be called from here. Confirm availability in
            person or through another channel.
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="mt-3 rounded-2xl border border-line bg-blush-soft px-3.5 py-3">
      <p className="text-[0.7rem] font-semibold uppercase tracking-[0.16em] text-content-secondary">
        Reported by the hospital
      </p>
      <ul className="mt-2 space-y-2.5">
        {availability.map((entry) => (
          <li key={entry.category} className="rounded-xl border border-line bg-white/70 px-3 py-2">
            <p className="text-xs font-semibold text-content-primary">{summariseBedAvailability(entry)}</p>
            <p className="mt-0.5 text-[0.72rem] text-content-secondary">{BED_FRESHNESS_LABEL[entry.freshness]}</p>
            <p className="mt-0.5 text-[0.72rem] text-content-secondary">
              Reported {formatReportedAt(entry.reportedAt)} · source:{" "}
              {entry.source === "provider_dashboard" ? "provider dashboard" : "admin console"}
            </p>
            {(entry.oxygenSupported || entry.ventilatorSupported) && (
              <p className="mt-1.5 flex flex-wrap gap-1.5">
                {entry.oxygenSupported && <span className="chip">Oxygen supported</span>}
                {entry.ventilatorSupported && <span className="chip">Ventilator supported</span>}
              </p>
            )}
            {entry.note && (
              <p className="mt-1 text-[0.72rem] leading-relaxed text-content-secondary">Note: {entry.note}</p>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function formatReportedAt(value: string): string {
  const parsed = new Date(value).getTime();
  if (!Number.isFinite(parsed)) return "at a time not recorded";
  return `on ${new Date(value).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}`;
}
