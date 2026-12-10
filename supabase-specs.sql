-- Run in Supabase SQL Editor
--
-- One row holding the spec cards, so a newer set uploaded on the laptop is on
-- the phone at the bench without another deploy. The app falls back to the
-- copy that ships in the build when this table is empty or unreachable, so
-- nothing here is load-bearing.
create table if not exists spec_data (
  id          int primary key default 1 check (id = 1),
  data        jsonb not null,
  label       text,
  card_count  int,
  updated_at  timestamptz not null default now()
);

alter table spec_data enable row level security;

-- Readable and writable only by a signed-in workshop user. The public booking
-- and estimator pages have no business with it.
create policy "authenticated can read spec data"
  on spec_data for select to authenticated using (true);
create policy "authenticated can write spec data"
  on spec_data for all to authenticated using (true) with check (true);
