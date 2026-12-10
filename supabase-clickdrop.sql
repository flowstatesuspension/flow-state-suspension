-- Run in Supabase SQL Editor
--
-- Royal Mail Click & Drop: what came back when a Send It job was pushed.
-- Kept on the job so it is obvious the parcel has already been sent across,
-- and so the order can be found again in Click & Drop.
alter table jobs add column if not exists clickdrop_order_id bigint;
alter table jobs add column if not exists clickdrop_sent_at  timestamptz;
alter table jobs add column if not exists tracking_number     text;
