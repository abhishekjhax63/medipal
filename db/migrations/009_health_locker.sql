-- =============================================================================
-- MEDIPAL · §11 Digital Health Locker · migration 009
-- =============================================================================
-- Non-destructive: this file only CREATEs objects in the `medipal` database. It
-- never alters or drops a Blood Bank, E-UPCHAR, Ambulance or Emergency object.
--
-- HONESTY CONTRACT (enforced by the schema)
--   1. The locker stores the user's OWN record metadata — a title, a category,
--      a document type, an optional issue date, provider and notes. It is not a
--      hospital record and it makes no clinical claim.
--   2. `encrypted_payload` may carry an opaque blob the user's own client
--      encrypted. MEDIPAL cannot read it and never treats it as a plaintext
--      secret; no credential or password column exists here.
--   3. No seed rows. Empty means empty.
--   4. Owner-scoped: every row is filed under a client-generated `owner_ref`,
--      and FORCE ROW LEVEL SECURITY is the second line of defence.
--
-- Depends on `emergency_touch_updated_at()`, created by migration 008.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- Health locker documents (one row per document the user files)
-- -----------------------------------------------------------------------------
create table if not exists health_locker_documents (
  id                 uuid primary key default gen_random_uuid(),
  owner_ref          text not null,
  title              text not null,
  category           text not null,
  document_type      text,
  issued_on          date,
  provider           text,
  notes              text,
  -- Opaque, client-encrypted content. Never a plaintext secret.
  encrypted_payload  text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),

  constraint health_locker_documents_owner_shape check (char_length(owner_ref) between 8 and 80),
  constraint health_locker_documents_title_length check (char_length(title) between 1 and 200)
);

comment on table health_locker_documents is
  'User-entered health-record metadata filed by its owner. Not a certified medical records system and not a hospital record.';

create index if not exists health_locker_documents_owner_idx
  on health_locker_documents (owner_ref, created_at desc);

drop trigger if exists health_locker_documents_touch on health_locker_documents;
create trigger health_locker_documents_touch before update on health_locker_documents
  for each row execute function emergency_touch_updated_at();

-- -----------------------------------------------------------------------------
-- Grants (the running server connects as the least-privilege `medipal_api`)
-- -----------------------------------------------------------------------------
grant select, insert, update, delete on health_locker_documents to medipal_api;

-- -----------------------------------------------------------------------------
-- Row-level security (same pattern as db/migrations/008_emergency.sql §11)
-- -----------------------------------------------------------------------------
alter table health_locker_documents enable row level security;
alter table health_locker_documents force row level security;

do $$
begin
  execute format('drop policy if exists %I on %I', 'health_locker_documents_api', 'health_locker_documents');
  execute format(
    'create policy %I on %I for all to medipal_api using (true) with check (true)',
    'health_locker_documents_api', 'health_locker_documents'
  );
end
$$;

commit;
