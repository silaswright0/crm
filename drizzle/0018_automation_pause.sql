-- A paused rule queues nothing new; letters and moves it already queued wait until it is resumed.
alter table automations add column paused_at timestamptz;
alter table automations add column updated_at timestamptz not null default now();
