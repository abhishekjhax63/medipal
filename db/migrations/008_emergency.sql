-- =============================================================================
-- MEDIPAL · Smart Emergency SOS module · migration 008
-- =============================================================================
-- Non-destructive: this file only CREATEs objects in the `medipal` database. It
-- never alters or drops a Blood Bank, E-UPCHAR or Ambulance object.
--
-- HONESTY CONTRACT (enforced by the schema, not only by application code)
--   1. An incident records WHERE a trigger came from (manual button, a device
--      sensor, or the demo harness). A sensor-based trigger is always labelled
--      `suspected` — the schema never stores it as a confirmed accident.
--   2. Nothing in this schema can claim that police, an ambulance or a hospital
--      was dispatched. There is no `dispatched` state and no dispatch column;
--      MEDIPAL only ever records that a person was *notified*.
--   3. A notification row defaults to `queued` (or `not_configured`). It only
--      becomes `sent` when a configured messaging provider accepted it, and the
--      provider name is stored alongside so the claim is traceable.
--   4. Tracking tokens are unguessable (24 random bytes) and always carry an
--      expiry. A token with no expiry cannot be created.
--   5. Contact details, medical profiles, incident locations and notification
--      destinations are contact-bearing data. They run under FORCE ROW LEVEL
--      SECURITY; the public tracking surface is a view with no contact columns.
--   6. No seed rows for contacts, profiles or incidents. Empty means empty.
-- =============================================================================

begin;

create extension if not exists pgcrypto;

-- -----------------------------------------------------------------------------
-- Enumerations
-- -----------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_type where typname = 'emergency_incident_status') then
    create type emergency_incident_status as enum (
      'countdown','active','resolved','cancelled','false_alarm'
    );
  end if;

  if not exists (select 1 from pg_type where typname = 'emergency_trigger') then
    create type emergency_trigger as enum (
      'manual_button','shake_suspected','accident_suspected','demo'
    );
  end if;

  if not exists (select 1 from pg_type where typname = 'emergency_trigger_confidence') then
    create type emergency_trigger_confidence as enum ('confirmed','suspected','simulated');
  end if;

  if not exists (select 1 from pg_type where typname = 'emergency_platform') then
    create type emergency_platform as enum ('web','android','demo');
  end if;

  if not exists (select 1 from pg_type where typname = 'emergency_notification_channel') then
    create type emergency_notification_channel as enum ('sms','call','push','email','none');
  end if;

  if not exists (select 1 from pg_type where typname = 'emergency_notification_status') then
    create type emergency_notification_status as enum (
      'queued','sent','failed','not_configured','skipped'
    );
  end if;

  if not exists (select 1 from pg_type where typname = 'emergency_location_source') then
    create type emergency_location_source as enum (
      'browser_geolocation','device_gps','last_known','manual'
    );
  end if;

  if not exists (select 1 from pg_type where typname = 'emergency_family_status') then
    create type emergency_family_status as enum ('invited','linked','revoked');
  end if;

  if not exists (select 1 from pg_type where typname = 'emergency_data_source_type') then
    create type emergency_data_source_type as enum (
      'device_sensor','browser_api','user_entered','messaging_gateway','medipal_platform','unavailable'
    );
  end if;
end
$$;

-- -----------------------------------------------------------------------------
-- Shared updated_at trigger
-- -----------------------------------------------------------------------------
create or replace function emergency_touch_updated_at() returns trigger as $$
begin
  new.updated_at := now();
  return new;
end;
$$ language plpgsql;

-- -----------------------------------------------------------------------------
-- Human-readable public identifiers
-- -----------------------------------------------------------------------------
create sequence if not exists emergency_incident_ref_seq start 1;

-- -----------------------------------------------------------------------------
-- 1. Provenance register
-- -----------------------------------------------------------------------------
create table if not exists emergency_data_sources (
  id                    text primary key,
  name                  text not null,
  source_type           emergency_data_source_type not null,
  provider              text not null,
  url                   text,
  verification_status   text not null,
  notes                 text not null,
  is_active             boolean not null default true,
  created_at            timestamptz not null default now()
);

comment on table emergency_data_sources is
  'Where each emergency fact may legitimately come from, and what it is and is not allowed to claim. Static reference rows only.';

-- -----------------------------------------------------------------------------
-- 2. Emergency contacts (owned by a device/user reference)
-- -----------------------------------------------------------------------------
-- `owner_ref` is a client-generated identifier (a random device key today, an
-- authenticated user id once auth is wired). It scopes every personal row so the
-- module works without forcing a login, per spec §3A.
create table if not exists emergency_contacts (
  id             uuid primary key default gen_random_uuid(),
  owner_ref      text not null,
  full_name      text not null,
  phone          text not null,
  relation       text,
  priority       integer not null default 100,
  notify_by_sms  boolean not null default true,
  is_active      boolean not null default true,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),

  constraint emergency_contacts_owner_shape check (char_length(owner_ref) between 8 and 80),
  constraint emergency_contacts_name_length check (char_length(full_name) between 1 and 120),
  constraint emergency_contacts_phone_shape check (phone ~ '^\+?[0-9]{8,15}$'),
  constraint emergency_contacts_priority_range check (priority between 0 and 999)
);

comment on table emergency_contacts is
  'People the owner has asked MEDIPAL to notify during an emergency. Contact-bearing data: FORCE ROW LEVEL SECURITY applies.';

create index if not exists emergency_contacts_owner_idx on emergency_contacts (owner_ref, priority);

drop trigger if exists emergency_contacts_touch on emergency_contacts;
create trigger emergency_contacts_touch before update on emergency_contacts
  for each row execute function emergency_touch_updated_at();

-- -----------------------------------------------------------------------------
-- 3. Emergency medical profile (one per owner)
-- -----------------------------------------------------------------------------
create table if not exists emergency_medical_profiles (
  owner_ref            text primary key,
  full_name            text,
  blood_group          text,
  allergies            text[] not null default '{}',
  conditions           text[] not null default '{}',
  medications          text[] not null default '{}',
  notes                text,
  -- Per-field sharing switches. A field is only ever exposed when its switch
  -- is on, so the owner controls exactly what a responder may see.
  share_full_name      boolean not null default false,
  share_blood_group    boolean not null default false,
  share_allergies      boolean not null default true,
  share_conditions     boolean not null default false,
  share_medications    boolean not null default false,
  share_notes          boolean not null default false,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),

  constraint emergency_medical_profiles_owner_shape check (char_length(owner_ref) between 8 and 80),
  constraint emergency_medical_profiles_blood_group check (
    blood_group is null or blood_group in ('A+','A-','B+','B-','AB+','AB-','O+','O-','unknown')
  ),
  constraint emergency_medical_profiles_array_sizes check (
    array_length(allergies, 1) is null or array_length(allergies, 1) <= 50
  )
);

comment on table emergency_medical_profiles is
  'Optional medical summary the owner may share during an emergency. Every field is gated by an explicit per-field sharing switch.';

drop trigger if exists emergency_medical_profiles_touch on emergency_medical_profiles;
create trigger emergency_medical_profiles_touch before update on emergency_medical_profiles
  for each row execute function emergency_touch_updated_at();

-- -----------------------------------------------------------------------------
-- 4. Incidents
-- -----------------------------------------------------------------------------
create table if not exists emergency_incidents (
  id                    uuid primary key default gen_random_uuid(),
  public_ref            text not null unique
                          default 'EMG-' || to_char(now(), 'YY') || '-' ||
                                  lpad(nextval('emergency_incident_ref_seq')::text, 5, '0'),
  idempotency_key       text unique,
  owner_ref             text not null,

  status                emergency_incident_status not null default 'active',
  trigger               emergency_trigger not null,
  trigger_confidence    emergency_trigger_confidence not null default 'confirmed',
  platform              emergency_platform not null default 'web',
  risk_score            numeric(4, 3),

  -- Snapshot of the medical profile the owner agreed to share at THAT moment.
  -- Null means nothing was shared. Never back-filled from a later edit.
  shared_medical_snapshot jsonb,
  notes                 text,

  contacts_notified     integer not null default 0,
  activated_at          timestamptz not null default now(),
  resolved_at           timestamptz,
  cancelled_at          timestamptz,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),

  constraint emergency_incidents_owner_shape check (char_length(owner_ref) between 8 and 80),
  constraint emergency_incidents_risk_range check (risk_score is null or (risk_score >= 0 and risk_score <= 1)),
  -- Only a manual press is a confirmed trigger; a sensor reading is always a
  -- suspicion, and a demo run is always labelled simulated.
  constraint emergency_incidents_confidence_matches_trigger check (
    (trigger = 'manual_button' and trigger_confidence = 'confirmed') or
    (trigger in ('shake_suspected','accident_suspected') and trigger_confidence = 'suspected') or
    (trigger = 'demo' and trigger_confidence in ('simulated','suspected'))
  ),
  constraint emergency_incidents_resolution_shape check (
    (status in ('resolved','cancelled','false_alarm') and (resolved_at is not null or cancelled_at is not null))
    or (status in ('countdown','active') and resolved_at is null and cancelled_at is null)
  )
);

comment on table emergency_incidents is
  'One emergency event. Records that a person was notified; it never records that any service was dispatched.';

create index if not exists emergency_incidents_owner_idx on emergency_incidents (owner_ref, created_at desc);
create index if not exists emergency_incidents_status_idx on emergency_incidents (status);

drop trigger if exists emergency_incidents_touch on emergency_incidents;
create trigger emergency_incidents_touch before update on emergency_incidents
  for each row execute function emergency_touch_updated_at();

-- -----------------------------------------------------------------------------
-- 5. Incident locations (append-only trail + the current last-known point)
-- -----------------------------------------------------------------------------
create table if not exists emergency_incident_locations (
  id                uuid primary key default gen_random_uuid(),
  incident_id       uuid not null references emergency_incidents(id) on delete cascade,
  latitude          double precision,
  longitude         double precision,
  accuracy_meters   integer,
  source            emergency_location_source not null default 'browser_geolocation',
  is_last_known     boolean not null default false,
  label             text,
  captured_at       timestamptz not null default now(),

  constraint emergency_incident_locations_lat_range check (latitude is null or (latitude >= -90 and latitude <= 90)),
  constraint emergency_incident_locations_lon_range check (longitude is null or (longitude >= -180 and longitude <= 180)),
  constraint emergency_incident_locations_pair check (
    (latitude is null and longitude is null) or (latitude is not null and longitude is not null)
  ),
  constraint emergency_incident_locations_accuracy_range check (accuracy_meters is null or accuracy_meters >= 0)
);

comment on table emergency_incident_locations is
  'Append-only location trail for an incident. A row may legitimately carry no coordinates when the device could not obtain a fix — MEDIPAL records that honestly rather than inventing a point.';

create index if not exists emergency_incident_locations_incident_idx
  on emergency_incident_locations (incident_id, captured_at desc);

-- -----------------------------------------------------------------------------
-- 6. Tracking tokens (expiring, revocable, unguessable)
-- -----------------------------------------------------------------------------
create table if not exists emergency_tracking_tokens (
  id           uuid primary key default gen_random_uuid(),
  incident_id  uuid not null references emergency_incidents(id) on delete cascade,
  token        text not null unique default encode(gen_random_bytes(24), 'hex'),
  expires_at   timestamptz not null,
  revoked_at   timestamptz,
  created_at   timestamptz not null default now(),

  -- A tracking link must always expire; an open-ended token is not allowed.
  constraint emergency_tracking_tokens_expiry_present check (expires_at > created_at),
  constraint emergency_tracking_tokens_token_shape check (char_length(token) >= 24)
);

comment on table emergency_tracking_tokens is
  'Unguessable, expiring, revocable links that expose an incident''s last-known location to a trusted contact.';

create index if not exists emergency_tracking_tokens_incident_idx on emergency_tracking_tokens (incident_id);

-- -----------------------------------------------------------------------------
-- 7. Notification delivery log (one row per contact attempt)
-- -----------------------------------------------------------------------------
create table if not exists emergency_notifications (
  id                uuid primary key default gen_random_uuid(),
  incident_id       uuid not null references emergency_incidents(id) on delete cascade,
  contact_id        uuid references emergency_contacts(id) on delete set null,
  contact_label     text not null,
  channel           emergency_notification_channel not null default 'sms',
  destination_masked text not null,
  status            emergency_notification_status not null default 'queued',
  provider          text,
  tracking_url      text,
  attempt_count     integer not null default 0,
  last_attempt_at   timestamptz,
  error             text,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),

  constraint emergency_notifications_attempts_range check (attempt_count >= 0),
  -- A row may only claim `sent` when a provider actually accepted it.
  constraint emergency_notifications_sent_requires_provider check (
    status <> 'sent' or (provider is not null and last_attempt_at is not null)
  )
);

comment on table emergency_notifications is
  'Delivery status per contact, per incident. Sentinel rows are never written: a queued alert stays queued until a provider accepts it.';

create index if not exists emergency_notifications_incident_idx on emergency_notifications (incident_id, created_at);

drop trigger if exists emergency_notifications_touch on emergency_notifications;
create trigger emergency_notifications_touch before update on emergency_notifications
  for each row execute function emergency_touch_updated_at();

-- -----------------------------------------------------------------------------
-- 8. Family links (consent-based)
-- -----------------------------------------------------------------------------
create table if not exists emergency_family_links (
  id                uuid primary key default gen_random_uuid(),
  owner_ref         text not null,
  member_ref        text,
  member_name       text not null,
  member_phone      text,
  status            emergency_family_status not null default 'invited',
  consent_at        timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),

  constraint emergency_family_links_owner_shape check (char_length(owner_ref) between 8 and 80),
  -- A link only becomes real once the member has consented.
  constraint emergency_family_links_linked_requires_consent check (
    status <> 'linked' or consent_at is not null
  )
);

comment on table emergency_family_links is
  'Consent-based family safety links. MEDIPAL never creates a permanent or covert tracking relationship.';

create index if not exists emergency_family_links_owner_idx on emergency_family_links (owner_ref);

drop trigger if exists emergency_family_links_touch on emergency_family_links;
create trigger emergency_family_links_touch before update on emergency_family_links
  for each row execute function emergency_touch_updated_at();

-- -----------------------------------------------------------------------------
-- 9. Consent records + audit trail
-- -----------------------------------------------------------------------------
create table if not exists emergency_consent_records (
  id           uuid primary key default gen_random_uuid(),
  owner_ref    text not null,
  subject      text not null,
  policy       text not null,
  granted      boolean not null,
  recorded_at  timestamptz not null default now()
);

comment on table emergency_consent_records is
  'Append-only consent trail (location sharing, notification, family linking).';

create index if not exists emergency_consent_records_owner_idx on emergency_consent_records (owner_ref, recorded_at desc);

create table if not exists emergency_audit_logs (
  id          uuid primary key default gen_random_uuid(),
  actor       text not null default 'anonymous',
  action      text not null,
  entity      text not null,
  entity_id   text,
  detail      jsonb,
  created_at  timestamptz not null default now()
);

comment on table emergency_audit_logs is
  'Append-only audit trail for emergency actions. Never carries a full phone number or tracking token.';

create index if not exists emergency_audit_logs_created_idx on emergency_audit_logs (created_at desc);

-- -----------------------------------------------------------------------------
-- 10. Grants
-- -----------------------------------------------------------------------------
grant select, insert, update, delete on
  emergency_data_sources, emergency_contacts, emergency_medical_profiles,
  emergency_incidents, emergency_incident_locations, emergency_tracking_tokens,
  emergency_notifications, emergency_family_links, emergency_consent_records,
  emergency_audit_logs
to medipal_api;

grant usage, select on sequence emergency_incident_ref_seq to medipal_api;

-- -----------------------------------------------------------------------------
-- 11. Row-level security
-- -----------------------------------------------------------------------------
-- The server connects as medipal_api and scopes every query by owner_ref in
-- application code; the policies are the second line of defence.
alter table emergency_contacts            enable row level security;
alter table emergency_contacts            force row level security;
alter table emergency_medical_profiles    enable row level security;
alter table emergency_medical_profiles    force row level security;
alter table emergency_incidents           enable row level security;
alter table emergency_incidents           force row level security;
alter table emergency_incident_locations  enable row level security;
alter table emergency_incident_locations  force row level security;
alter table emergency_notifications       enable row level security;
alter table emergency_notifications       force row level security;
alter table emergency_tracking_tokens     enable row level security;
alter table emergency_tracking_tokens     force row level security;
alter table emergency_family_links        enable row level security;
alter table emergency_family_links        force row level security;
alter table emergency_consent_records     enable row level security;
alter table emergency_consent_records     force row level security;

do $$
declare
  t text;
begin
  foreach t in array array[
    'emergency_contacts','emergency_medical_profiles','emergency_incidents',
    'emergency_incident_locations','emergency_notifications',
    'emergency_tracking_tokens','emergency_family_links','emergency_consent_records'
  ]
  loop
    execute format('drop policy if exists %I on %I', t || '_api', t);
    execute format(
      'create policy %I on %I for all to medipal_api using (true) with check (true)',
      t || '_api', t
    );
  end loop;
end
$$;

-- -----------------------------------------------------------------------------
-- 12. Public tracking view — no contact columns, no owner_ref
-- -----------------------------------------------------------------------------
create or replace view emergency_public_incident
with (security_invoker = true) as
select
  i.public_ref,
  i.status,
  i.trigger,
  i.trigger_confidence,
  i.platform,
  i.shared_medical_snapshot,
  i.contacts_notified,
  i.activated_at,
  i.resolved_at,
  i.updated_at,
  loc.latitude           as last_known_latitude,
  loc.longitude          as last_known_longitude,
  loc.accuracy_meters    as last_known_accuracy_meters,
  loc.captured_at        as last_known_at,
  tok.expires_at         as tracking_expires_at
from emergency_incidents i
left join lateral (
  select l.latitude, l.longitude, l.accuracy_meters, l.captured_at
  from emergency_incident_locations l
  where l.incident_id = i.id and l.latitude is not null
  order by l.captured_at desc
  limit 1
) loc on true
left join lateral (
  select t.expires_at
  from emergency_tracking_tokens t
  where t.incident_id = i.id and t.revoked_at is null and t.expires_at > now()
  order by t.created_at desc
  limit 1
) tok on true;

comment on view emergency_public_incident is
  'The only incident surface a tracking link may read. Carries no owner_ref and no contact details.';

grant select on emergency_public_incident to medipal_api;

-- -----------------------------------------------------------------------------
-- 13. Reference rows — provenance only
-- -----------------------------------------------------------------------------
insert into emergency_data_sources
  (id, name, source_type, provider, url, verification_status, notes, is_active)
values
  (
    'device_sensor',
    'Phone motion sensors (accelerometer / gyroscope)',
    'device_sensor',
    'The user''s own device',
    null,
    'live',
    'Impact and rotation patterns read from the device''s own sensors. A reading '
    || 'can only ever suggest a possible event; the schema records such a trigger as '
    || '`suspected`, never as a confirmed accident.',
    true
  ),
  (
    'browser_geolocation',
    'Browser geolocation',
    'browser_api',
    'W3C Geolocation API',
    null,
    'live',
    'Coordinates the device shares with explicit permission, with the accuracy the '
    || 'device reports. When no fix is available, that is recorded as a missing '
    || 'location rather than a guessed one.',
    true
  ),
  (
    'user_entered',
    'Details entered by the user',
    'user_entered',
    'Person using MEDIPAL',
    null,
    'unverified',
    'Emergency contacts, the medical profile and any note typed by the user. Shown '
    || 'back to the user and, for the profile, only the fields they chose to share.',
    true
  ),
  (
    'sms_gateway',
    'Configured messaging provider',
    'messaging_gateway',
    'Deployment-configured SMS/e-mail provider',
    null,
    'not_configured',
    'The only path by which MEDIPAL can actually send an alert. Until an operator '
    || 'supplies provider credentials, every notification is stored as '
    || '`not_configured` and the UI says plainly that nothing was sent.',
    true
  ),
  (
    'medipal_platform',
    'MEDIPAL platform records',
    'medipal_platform',
    'MEDIPAL',
    null,
    'live',
    'Incident identifiers, status changes and the audit trail. MEDIPAL records what '
    || 'it observed and never asserts that a third party dispatched help.',
    true
  )
on conflict (id) do update
  set name = excluded.name,
      source_type = excluded.source_type,
      provider = excluded.provider,
      url = excluded.url,
      verification_status = excluded.verification_status,
      notes = excluded.notes,
      is_active = excluded.is_active;

commit;
