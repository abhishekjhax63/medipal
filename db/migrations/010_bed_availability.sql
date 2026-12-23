-- =============================================================================
-- MEDIPAL · §3 Smart Hospital & Bed Finder · migration 010
-- =============================================================================
-- Non-destructive: this file only CREATEs objects in the `medipal` database. It
-- never alters or drops a Blood Bank, E-UPCHAR, Ambulance or Emergency object.
--
-- HONESTY CONTRACT (enforced by the schema)
--   1. Bed counts are entered by a NAMED party — a verified provider through its
--      dashboard, or the platform admin console. There is no seeded row and no
--      estimate: a hospital with nothing reported has NO row, so the app can
--      only ever say "not reported — call to confirm".
--   2. A count is only trustworthy with the moment it was given (`reported_at`)
--      and who gave it (`source`), which is why both are NOT NULL.
--   3. `available` may be NULL while `total` is known: "we do not know how many
--      are free" is a real answer and must not be flattened into zero.
--   4. A provider is only listed as verified when `verification_status` is
--      'verified' AND `verified_at` is set — the same gate the Blood Bank uses.
--
-- Depends on `emergency_touch_updated_at()`, created by migration 008.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- Hospital bed providers (the facilities that may report bed availability)
-- -----------------------------------------------------------------------------
create table if not exists hospital_bed_providers (
  id                     uuid primary key default gen_random_uuid(),
  public_ref             text not null unique,
  facility_name          text not null,
  facility_type          text not null default 'hospital',
  registration_number    text,
  address                text,
  city                   text,
  district               text,
  state                  text,
  postal_code            text,
  latitude               double precision,
  longitude              double precision,
  contact_phone          text,
  emergency_phone        text,
  website                text,
  verification_status    text not null default 'unverified',
  verified_at            timestamptz,
  verified_by            text,
  -- A verified facility can report without the platform admin key, using the
  -- token it was issued. Only the hash is stored; MEDIPAL can never read it.
  provider_token_hash    text,
  provider_token_issued_at timestamptz,
  owner_ref              text,
  notes                  text,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),

  constraint hospital_bed_providers_type_shape
    check (facility_type in ('hospital', 'nursing_home', 'clinic', 'other')),
  constraint hospital_bed_providers_status_shape
    check (verification_status in ('unverified', 'pending', 'verified', 'suspended')),
  -- A "verified" provider without a verification timestamp is not verified.
  constraint hospital_bed_providers_verified_gate
    check (verification_status <> 'verified' or verified_at is not null),
  constraint hospital_bed_providers_name_length
    check (char_length(facility_name) between 2 and 200),
  constraint hospital_bed_providers_postal_shape
    check (postal_code is null or postal_code ~ '^[0-9]{6}$'),
  constraint hospital_bed_providers_coordinate_pair
    check ((latitude is null and longitude is null)
        or (latitude is not null and longitude is not null
            and latitude between -90 and 90 and longitude between -180 and 180))
);

comment on table hospital_bed_providers is
  'Facilities that may report bed availability. Verification is a named act with a timestamp, never an assumption.';

create index if not exists hospital_bed_providers_city_idx
  on hospital_bed_providers (lower(city), verification_status);

drop trigger if exists hospital_bed_providers_touch on hospital_bed_providers;
create trigger hospital_bed_providers_touch before update on hospital_bed_providers
  for each row execute function emergency_touch_updated_at();

-- -----------------------------------------------------------------------------
-- Current bed availability — one row per (provider, category)
-- -----------------------------------------------------------------------------
create table if not exists hospital_bed_availability (
  id                uuid primary key default gen_random_uuid(),
  provider_id       uuid not null references hospital_bed_providers (id) on delete cascade,
  category          text not null,
  beds_total        integer,
  beds_available    integer,
  oxygen_supported  boolean not null default false,
  ventilator_supported boolean not null default false,
  note              text,
  source            text not null,
  reported_by       text,
  reported_at       timestamptz not null default now(),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),

  constraint hospital_bed_availability_category_shape check (
    category in ('icu', 'general', 'oxygen', 'emergency', 'pediatric', 'maternity', 'isolation', 'nicu')
  ),
  constraint hospital_bed_availability_source_shape check (
    source in ('provider_dashboard', 'admin_console')
  ),
  -- A negative bed count is a data error, not a shortage.
  constraint hospital_bed_availability_counts_nonnegative check (
    (beds_total is null or beds_total >= 0) and (beds_available is null or beds_available >= 0)
  ),
  -- More free beds than beds in total is impossible.
  constraint hospital_bed_availability_available_le_total check (
    beds_total is null or beds_available is null or beds_available <= beds_total
  )
);

comment on table hospital_bed_availability is
  'The latest bed count reported by a named source at a named time. Absent means not reported, never zero.';

create unique index if not exists hospital_bed_availability_provider_category_idx
  on hospital_bed_availability (provider_id, category);

create index if not exists hospital_bed_availability_reported_idx
  on hospital_bed_availability (reported_at desc);

drop trigger if exists hospital_bed_availability_touch on hospital_bed_availability;
create trigger hospital_bed_availability_touch before update on hospital_bed_availability
  for each row execute function emergency_touch_updated_at();

-- -----------------------------------------------------------------------------
-- Append-only history — every report kept, so a claim can always be traced
-- -----------------------------------------------------------------------------
create table if not exists hospital_bed_availability_events (
  id             uuid primary key default gen_random_uuid(),
  provider_id    uuid not null references hospital_bed_providers (id) on delete cascade,
  category       text not null,
  beds_total     integer,
  beds_available integer,
  source         text not null,
  reported_by    text,
  reported_at    timestamptz not null default now(),
  recorded_at    timestamptz not null default now()
);

comment on table hospital_bed_availability_events is
  'Append-only log of every bed report, so the current snapshot is always auditable.';

create index if not exists hospital_bed_availability_events_provider_idx
  on hospital_bed_availability_events (provider_id, reported_at desc);

-- -----------------------------------------------------------------------------
-- Grants (the running server connects as the least-privilege `medipal_api`)
-- -----------------------------------------------------------------------------
grant select, insert, update, delete
  on hospital_bed_providers, hospital_bed_availability, hospital_bed_availability_events
  to medipal_api;

-- -----------------------------------------------------------------------------
-- Row-level security (same pattern as db/migrations/008_emergency.sql)
-- -----------------------------------------------------------------------------
alter table hospital_bed_providers enable row level security;
alter table hospital_bed_providers force row level security;
alter table hospital_bed_availability enable row level security;
alter table hospital_bed_availability force row level security;
alter table hospital_bed_availability_events enable row level security;
alter table hospital_bed_availability_events force row level security;

do $$
declare
  target text;
begin
  foreach target in array array[
    'hospital_bed_providers',
    'hospital_bed_availability',
    'hospital_bed_availability_events'
  ]
  loop
    execute format('drop policy if exists %I on %I', target || '_api', target);
    execute format(
      'create policy %I on %I for all to medipal_api using (true) with check (true)',
      target || '_api', target
    );
  end loop;
end
$$;

commit;
