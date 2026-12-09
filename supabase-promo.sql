-- Run in Supabase SQL Editor
--
-- Promo jobs: work done as promotion — sponsored riders, giveaways, demo
-- bikes, prizes — rather than for payment.
--
-- The flag only marks the job. Unit prices are deliberately left alone, so
-- Analytics -> Promo Jobs can report what the work was worth at your normal
-- price. Zero the prices and that report reads £0.
alter table jobs add column if not exists promo boolean not null default false;

-- Partial index: promo jobs are a small minority of the table, and the report
-- only ever asks for the ones that are true.
create index if not exists idx_jobs_promo on jobs(promo) where promo;
