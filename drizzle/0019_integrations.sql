-- Quiet-deal digests: each user can have several, one per place they go (their email, a Slack or
-- Teams channel, or any HTTPS webhook). The webhook address is sealed like a mailbox password.
-- weekdays is a bitmask, Sunday = 1 through Saturday = 64. last_sent_on is the subscriber's local
-- date, so a digest goes out at most once a day.
create table notification_subscriptions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  channel text not null check (channel in ('email', 'slack', 'teams', 'webhook')),
  target text not null default '',
  target_hint text not null default '',
  hour integer not null default 8 check (hour between 0 and 23),
  time_zone text not null default 'America/Toronto',
  weekdays integer not null default 62 check (weekdays between 1 and 127),
  quiet_days integer not null default 7 check (quiet_days between 1 and 90),
  last_sent_on date,
  last_checked_at timestamptz,
  last_error text,
  created_at timestamptz not null default now()
);
create index notification_subscriptions_workspace_idx on notification_subscriptions (workspace_id);

-- A private calendar link per user that lists open next steps. Only a SHA-256 of its token is kept.
create table calendar_feeds (
  user_id uuid primary key references users(id) on delete cascade,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  token_hash text not null unique,
  created_at timestamptz not null default now()
);
