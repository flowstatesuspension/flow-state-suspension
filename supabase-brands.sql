-- Run in Supabase SQL Editor
--
-- The brands customers can pick on the booking form, and the order they are
-- offered in. Settings live in the workshop browser's own storage, which a
-- customer's phone cannot read — so anything the public form needs has to be
-- here instead.
create table if not exists public_brands (
  name        text primary key,
  sort_order  int not null default 0,
  on_booking  boolean not null default true,
  updated_at  timestamptz not null default now()
);

alter table public_brands enable row level security;

-- Readable by the booking page, which has no login.
create policy "anyone can read brands"
  on public_brands for select to anon, authenticated using (true);

-- Changed only from the workshop app.
create policy "authenticated can manage brands"
  on public_brands for all to authenticated using (true) with check (true);
