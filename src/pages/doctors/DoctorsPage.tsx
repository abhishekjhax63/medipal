import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  AlertTriangle,
  Clock,
  Globe,
  Hospital,
  Loader2,
  LocateFixed,
  MapPin,
  Navigation,
  Phone,
  Search,
  ShieldCheck,
  Sparkles,
  Stethoscope,
} from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { GlassCard } from "@/components/ui/GlassCard";
import { SectionHeading } from "@/components/ui/SectionHeading";
import {
  FACILITY_KIND_LABEL,
  RADIUS_OPTIONS_KM,
  formatFacilityDistance,
  facilityDirectionsUrl,
  type Facility,
  type FacilitySearchResponse,
} from "@/services/facilities/types";
import { FacilityApiError, facilityApi } from "@/services/facilities/api";

/** The specialities offered in the picker. A label only — it is sent to the
 *  directory as plain text, never turned into a claim about a named doctor. */
const SPECIALITIES = [
  "General Physician",
  "Cardiologist",
  "Dermatologist",
  "Paediatrician",
  "Orthopaedic Surgeon",
  "Gynaecologist",
  "ENT Specialist",
  "Neurologist",
  "Psychiatrist",
  "Dentist",
  "Ophthalmologist",
  "Pulmonologist",
  "General Surgeon",
  "Urologist",
] as const;

const RESULT_TYPES = ["doctors", "hospital", "clinic"] as const;
const RESULT_LIMIT = 30;

type SearchState =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "ready"; data: FacilitySearchResponse }
  | { kind: "error"; message: string };

type SearchInput = { query: string; latitude?: number; longitude?: number };

/**
 * "Doctor Near You" (spec §10).
 *
 * A live OpenStreetMap place search for doctors' offices, clinics and
 * hospitals. OpenStreetMap publishes *places*, never individual practitioners,
 * so this page deliberately states that MEDIPAL cannot name a specific doctor
 * or confirm an OPD time or a consultation fee. It renders only what the source
 * returned — a null field is omitted, never guessed.
 */
export default function DoctorsPage() {
  const [searchParams] = useSearchParams();
  const [specialty, setSpecialty] = useState(() => searchParams.get("speciality") ?? "");
  const [area, setArea] = useState(() => searchParams.get("q") ?? "");
  const [radiusKm, setRadiusKm] = useState<number>(RADIUS_OPTIONS_KM[1]);
  const [coords, setCoords] = useState<{ latitude: number; longitude: number } | null>(null);
  const [locating, setLocating] = useState(false);
  const [locationMessage, setLocationMessage] = useState<string | null>(null);
  const [state, setState] = useState<SearchState>({ kind: "idle" });

  const controllerRef = useRef<AbortController | null>(null);
  const lastInputRef = useRef<SearchInput | null>(null);
  const didInitialSearchRef = useRef(false);

  const runSearch = useCallback(
    async (input: SearchInput) => {
      controllerRef.current?.abort();
      const controller = new AbortController();
      controllerRef.current = controller;
      lastInputRef.current = input;

      const hasCoords = Number.isFinite(input.latitude) && Number.isFinite(input.longitude);
      setState({ kind: "loading" });

      try {
        const data = await facilityApi.search(
          {
            query: input.query.trim() || undefined,
            latitude: input.latitude,
            longitude: input.longitude,
            radiusKm,
            types: RESULT_TYPES,
            sortBy: hasCoords ? "distance" : "name",
            limit: RESULT_LIMIT,
          },
          controller.signal,
        );
        if (controllerRef.current !== controller) return;
        setState({ kind: "ready", data });
      } catch (error) {
        if (controllerRef.current !== controller) return;
        if (error instanceof DOMException && error.name === "AbortError") return;
        setState({
          kind: "error",
          message:
            error instanceof FacilityApiError
              ? error.message
              : "MEDIPAL could not complete that search. Please try again.",
        });
      }
    },
    [radiusKm],
  );

  // Medico Voice / skin assistant deep-links carry ?speciality= and ?q=. Pre-fill
  // from them and run one search on mount.
  useEffect(() => {
    if (didInitialSearchRef.current) return;
    didInitialSearchRef.current = true;
    const query = [specialty, area]
      .map((value) => value.trim())
      .filter(Boolean)
      .join(" ");
    if (query) void runSearch({ query });
  }, [runSearch, specialty, area]);

  useEffect(() => () => controllerRef.current?.abort(), []);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const query = [specialty, area]
      .map((value) => value.trim())
      .filter(Boolean)
      .join(" ");
    if (!query && !coords) {
      setState({
        kind: "error",
        message: "Choose a speciality, enter a city or area, or use “Use my location”.",
      });
      return;
    }
    void runSearch({ query, latitude: coords?.latitude, longitude: coords?.longitude });
  };

  const handleUseLocation = () => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setLocationMessage(
        "This browser cannot share a location. Enter a city, area or PIN code instead.",
      );
      return;
    }
    setLocating(true);
    setLocationMessage(null);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setLocating(false);
        const fix = { latitude: position.coords.latitude, longitude: position.coords.longitude };
        setCoords(fix);
        const query = [specialty, area]
          .map((value) => value.trim())
          .filter(Boolean)
          .join(" ");
        void runSearch({ query, latitude: fix.latitude, longitude: fix.longitude });
      },
      (error) => {
        setLocating(false);
        setLocationMessage(
          error.code === error.PERMISSION_DENIED
            ? "Location permission was declined. Enter a city, area or PIN code instead — manual search still works."
            : "Your device could not provide a location. Enter a place manually instead.",
        );
      },
      { enableHighAccuracy: false, timeout: 12_000, maximumAge: 60_000 },
    );
  };

  const retry = () => {
    const last = lastInputRef.current;
    if (last) void runSearch(last);
  };

  return (
    <main className="section-shell pt-28 pb-20 sm:pt-32">
      <SectionHeading
        eyebrow="Directory · OpenStreetMap"
        title="Doctor Near You"
        description="Find real clinics, hospitals and doctors' offices published by OpenStreetMap for any area. A listed place is a location on the map — it is not a statement about a doctor, an OPD time, a consultation fee or an appointment slot."
      />

      <GlassCard
        interactive={false}
        lift={false}
        className="mt-8 flex flex-col gap-3 p-5 sm:p-6"
      >
        <p className="flex items-center gap-2 font-display text-base font-semibold text-content-primary">
          <ShieldCheck className="h-4 w-4 text-crimson-soft" aria-hidden />
          What this directory can and cannot tell you
        </p>
        <p className="text-sm leading-relaxed text-content-secondary">
          OpenStreetMap lists <span className="font-medium text-content-primary">places</span> — hospitals,
          clinics and doctors' offices — but it does not carry individual doctor rosters. So MEDIPAL
          cannot name a specific doctor, and cannot confirm an OPD time, a consultation fee or an
          appointment slot. Every card below is a real place the source recorded; when the source does
          not publish a field it is left out, never invented.
        </p>
      </GlassCard>

      <GlassCard interactive={false} lift={false} className="mt-5 p-5 sm:p-6">
        <form onSubmit={handleSubmit} className="grid gap-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="field-label" htmlFor="doctor-speciality">
                Speciality
              </label>
              <select
                id="doctor-speciality"
                className="field"
                value={specialty}
                onChange={(event) => setSpecialty(event.target.value)}
              >
                <option value="">Any speciality</option>
                {SPECIALITIES.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="field-label" htmlFor="doctor-area">
                City, area or PIN code
              </label>
              <input
                id="doctor-area"
                className="field"
                value={area}
                onChange={(event) => setArea(event.target.value)}
                placeholder="e.g. Patna, Kankarbagh or 800020"
                autoComplete="off"
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
            <div>
              <label className="field-label" htmlFor="doctor-radius">
                Search radius
              </label>
              <select
                id="doctor-radius"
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
            </div>
            <div className="flex flex-wrap gap-2.5">
              <button
                type="button"
                onClick={handleUseLocation}
                className="btn-secondary gap-2 px-4 py-3"
                disabled={locating}
              >
                {locating ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                ) : (
                  <LocateFixed className="h-4 w-4" aria-hidden />
                )}
                Use my location
              </button>
              <button type="submit" className="btn-primary gap-2 px-5 py-3">
                <Search className="h-4 w-4" aria-hidden />
                Search
              </button>
            </div>
          </div>
        </form>

        {locationMessage ? (
          <p className="mt-3 flex items-start gap-2 text-xs leading-relaxed text-danger">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
            {locationMessage}
          </p>
        ) : null}
      </GlassCard>

      <div className="mt-8">
        {state.kind === "idle" ? (
          <p className="flex items-start gap-2.5 rounded-2xl border border-line bg-blush-soft px-4 py-3.5 text-sm leading-relaxed text-content-secondary">
            <Stethoscope className="mt-0.5 h-4 w-4 shrink-0 text-crimson-soft" aria-hidden />
            Pick a speciality or type an area and press Search — or share your location. MEDIPAL shows
            the real places OpenStreetMap holds for that point and repeats nothing it cannot verify.
          </p>
        ) : null}

        {state.kind === "loading" ? (
          <p className="flex items-center gap-3 text-sm text-content-secondary" aria-live="polite">
            <Loader2 className="h-4 w-4 animate-spin text-crimson-soft" aria-hidden />
            Searching the directory…
          </p>
        ) : null}

        {state.kind === "error" ? (
          <div className="flex items-start gap-3 rounded-2xl border border-line bg-blush-soft px-4 py-3.5">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-danger" aria-hidden />
            <div className="min-w-0">
              <p className="text-sm font-medium text-content-primary">
                The doctor directory could not complete that search
              </p>
              <p className="mt-1.5 text-sm leading-relaxed text-content-secondary">{state.message}</p>
              {lastInputRef.current ? (
                <button
                  type="button"
                  onClick={retry}
                  className="btn-secondary mt-3 gap-2 px-3.5 py-2 text-[0.8rem]"
                >
                  Try again
                </button>
              ) : null}
            </div>
          </div>
        ) : null}

        {state.kind === "ready" ? (
          <div aria-live="polite" className="grid gap-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="flex items-center gap-2 text-[0.72rem] font-medium uppercase tracking-[0.2em] text-content-secondary">
                <Navigation className="h-3.5 w-3.5" aria-hidden />
                {state.data.areaLabel ? `Near ${state.data.areaLabel}` : "Near the searched point"}
              </p>
              <span className="text-[0.72rem] uppercase tracking-[0.16em] text-content-secondary">
                {state.data.facilities.length} shown
                {state.data.totalMatching > state.data.facilities.length
                  ? ` of ${state.data.totalMatching} matching`
                  : ""}
                {" · "}
                {state.data.radiusMeters / 1000} km radius
              </span>
            </div>

            {state.data.facilities.length === 0 ? (
              <p className="rounded-2xl border border-line bg-blush-soft px-4 py-3.5 text-sm leading-relaxed text-content-secondary">
                OpenStreetMap holds no matching place inside {state.data.radiusMeters / 1000} km of that
                point. That is what the source contains — MEDIPAL will not fill the list with a place it
                cannot verify. Try a larger radius, a nearby larger town, or a different speciality.
              </p>
            ) : (
              <ul className="grid gap-4 sm:grid-cols-2">
                {state.data.facilities.map((facility) => (
                  <FacilityCard key={facility.id} facility={facility} />
                ))}
              </ul>
            )}

            <p className="text-[0.72rem] leading-relaxed text-content-secondary">
              Place data{" "}
              <a
                href={state.data.attribution.url}
                target="_blank"
                rel="noreferrer noopener"
                className="text-crimson-soft underline decoration-dotted underline-offset-2"
              >
                {state.data.attribution.text}
              </a>{" "}
              · {state.data.attribution.licence}. Retrieved live from {state.data.sources.geocoder} and{" "}
              {state.data.sources.directory}.
            </p>
          </div>
        ) : null}
      </div>

      <div className="mt-10 grid gap-4 sm:grid-cols-2">
        <GlassCard interactive={false} lift={false} className="p-5">
          <h2 className="flex items-center gap-2 font-display text-base font-semibold text-content-primary">
            <Hospital className="h-4 w-4 text-crimson-soft" aria-hidden />
            Hospitals & diagnostics
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-content-secondary">
            Looking for a hospital, a scan or a lab test? The E-UPCHAR directory lists real facilities
            with the services MEDIPAL has data for.
          </p>
          <Link to="/e-upchar/hospitals" className="btn-secondary mt-3 gap-2 px-4 py-2.5 text-sm">
            <MapPin className="h-4 w-4" aria-hidden />
            Open hospital directory
          </Link>
        </GlassCard>

        <GlassCard interactive={false} lift={false} className="p-5">
          <h2 className="flex items-center gap-2 font-display text-base font-semibold text-content-primary">
            <Sparkles className="h-4 w-4 text-crimson-soft" aria-hidden />
            Ask Medi Voice
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-content-secondary">
            You can find doctors hands-free. Try saying “Hey MEDIPAL, mere paas dermatologist khojo”.
            Medi Voice opens this page and searches the same real directory — it never names a doctor it
            has not found.
          </p>
        </GlassCard>
      </div>
    </main>
  );
}

/**
 * One result card. Only the fields the source actually returned are rendered;
 * a place with no phone number shows no phone link, never a placeholder.
 */
function FacilityCard({ facility }: { facility: Facility }) {
  const title = facility.name ?? "Unnamed facility";
  const distance = formatFacilityDistance(facility.distanceMeters);

  return (
    <li>
      <article className="flex h-full flex-col rounded-2xl border border-line bg-white/85 p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="font-display text-base font-semibold text-content-primary">{title}</h3>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span className="chip">{FACILITY_KIND_LABEL[facility.kind]}</span>
              <span className="rounded-full border border-line bg-blush-soft px-2.5 py-0.5 text-[0.65rem] font-semibold uppercase tracking-[0.14em] text-content-secondary">
                Not verified by MEDIPAL
              </span>
            </div>
          </div>
          {distance ? (
            <span className="shrink-0 rounded-full border border-line bg-blush-soft px-2.5 py-1 text-[0.7rem] font-medium text-content-secondary">
              {distance}
            </span>
          ) : null}
        </div>

        {facility.address ? (
          <p className="mt-3 flex items-start gap-1.5 text-sm leading-relaxed text-content-secondary">
            <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-crimson-soft" aria-hidden />
            {facility.address}
          </p>
        ) : null}

        <dl className="mt-3 grid gap-1.5 text-sm text-content-secondary">
          {facility.phone ? (
            <div className="flex flex-wrap items-center gap-2">
              <dt className="inline-flex items-center gap-1.5">
                <Phone className="h-3.5 w-3.5" aria-hidden />
                Phone
              </dt>
              <dd>
                <a
                  href={`tel:${facility.phone}`}
                  className="font-medium text-crimson-soft hover:underline"
                >
                  {facility.phone}
                </a>
              </dd>
            </div>
          ) : null}
          {facility.openingHours ? (
            <div className="flex flex-wrap items-center gap-2">
              <dt className="inline-flex items-center gap-1.5">
                <Clock className="h-3.5 w-3.5" aria-hidden />
                Opening hours
              </dt>
              <dd>{facility.openingHours}</dd>
            </div>
          ) : null}
        </dl>

        <div className="mt-auto flex flex-wrap gap-2 pt-4">
          {facility.website ? (
            <a
              href={facility.website}
              target="_blank"
              rel="noreferrer noopener"
              className="btn-secondary gap-2 px-3.5 py-2 text-[0.8rem]"
            >
              <Globe className="h-3.5 w-3.5" aria-hidden />
              Website
            </a>
          ) : null}
          <a
            href={facilityDirectionsUrl(facility)}
            target="_blank"
            rel="noreferrer noopener"
            className="btn-secondary gap-2 px-3.5 py-2 text-[0.8rem]"
          >
            <Navigation className="h-3.5 w-3.5" aria-hidden />
            Directions
          </a>
        </div>
      </article>
    </li>
  );
}
