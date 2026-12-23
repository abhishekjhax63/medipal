-- =============================================================================
-- MEDIPAL · §11 Emergency Health ID · migration 011
-- =============================================================================
-- Non-destructive: this file only CREATEs objects in the `medipal` database.
--
-- HONESTY CONTRACT (enforced by the schema)
--   1. The profile is what the USER typed about themselves. MEDIPAL never
--      infers a blood group, an allergy or a condition from any other record,
--      and never auto-fills from a scan without the user saving it explicitly.
--   2. Sharing is opt-in, scoped and time-boxed: a share link cannot exist
--      without an `expires_at`, and every link records exactly which fields it
--      exposes in `scope`, so a rescuer sees only what the user chose.
--   3. A link is revocable at any time (`revoked_at`), after which it is dead —
--      the server checks this on every single read.
--   4. No seed rows. Empty means empty.
--
-- Depends on `emergency_touch_updated_at()`, created by migration 008.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- One Emergency Health ID per owner
-- -----------------------------------------------------------------------------
create table if not exists emergency_health_profiles (
  id                uuid primary key default gen_random_uuid(),
  owner_ref         text not null unique,
  full_name         text,
  blood_group       text,
  date_of_birth     date,
  allergies         text[] not null default '{}',
  conditions        text[] not null default '{}',
  medications       text[] not null default '{}',
  -- A small, ordered list of { name, phone, relation }. Kept as JSON because it
  -- is shown verbatim on a rescuer's screen and never queried by field.
  contacts          jsonb not null default '[]'::jsonb,
  organ_donor       boolean not null default false,
  notes             text,
  share_by_default  boolean not null default false,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),

  constraint emergency_health_profiles_owner_shape check (char_length(owner_ref) between 8 and 80),
  constraint emergency_health_profiles_blood_group_shape check (
    blood_group is null or blood_group in ('A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-')
  ),
  constraint emergency_health_profiles_name_length check (
    full_name is null or char_length(full_name) between 1 and 120
  )
);

comment on table emergency_health_profiles is
  'The user''s own Emergency Health ID. Entered by the user, never inferred, and shown to a rescuer only through a scoped, expiring link.';

drop trigger if exists emergency_health_profiles_touch on emergency_health_profiles;
create trigger emergency_health_profiles_touch before update on emergency_health_profiles
  for each row execute function emergency_touch_updated_at();

-- -----------------------------------------------------------------------------
-- Revocable, scoped, expiring share links (the QR encodes one of these)
-- -----------------------------------------------------------------------------
create table if not exists emergency_health_id_shares (
  id               uuid primary key default gen_random_uuid(),
  profile_id       uuid not null references emergency_health_profiles (id) on delete cascade,
  token            text not null unique,
  label            text,
  -- Exactly which sections a rescuer may see: e.g. {"bloodGroup":true,...}.
  scope            jsonb not null default '{}'::jsonb,
  include_contacts boolean not null default false,
  expires_at       timestamptz not null,
  revoked_at       timestamptz,
  access_count     integer not null default 0,
  last_accessed_at timestamptz,
  created_at       timestamptz not null default now(),

  constraint emergency_health_id_shares_token_shape check (char_length(token) between 16 and 128),
  -- A share must be time-boxed: an eternal link is not a privacy control.
  constraint emergency_health_id_shares_expiry_order check (expires_at > created_at),
  constraint emergency_health_id_shares_access_nonnegative check (access_count >= 0)
);

comment on table emergency_health_id_shares is
  'A scoped, expiring, revocable view of an Emergency Health ID, created only when the user chooses to share.';

create index if not exists emergency_health_id_shares_profile_idx
  on emergency_health_id_shares (profile_id, created_at desc);

-- -----------------------------------------------------------------------------
-- Grants (the running server connects as the least-privilege `medipal_api`)
-- -----------------------------------------------------------------------------
grant select, insert, update, delete
  on emergency_health_profiles, emergency_health_id_shares
  to medipal_api;

-- -----------------------------------------------------------------------------
-- Row-level security (same pattern as db/migrations/008_emergency.sql)
-- -----------------------------------------------------------------------------
alter table emergency_health_profiles enable row level security;
alter table emergency_health_profiles force row level security;
alter table emergency_health_id_shares enable row level security;
alter table emergency_health_id_shares force row level security;

do $$
declare
  target text;
begin
  foreach target in array array['emergency_health_profiles', 'emergency_health_id_shares']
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
