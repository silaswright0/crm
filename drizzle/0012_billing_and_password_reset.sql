-- Stripe billing: which customer and subscription pay for a book, and the subscription's last known
-- status. workspaces.plan stays the one switch the app reads; the webhook keeps it in step.
alter table workspaces add column stripe_customer_id text unique;
alter table workspaces add column stripe_subscription_id text unique;
alter table workspaces add column subscription_status text;

-- Password reset: one-time links, stored as a SHA-256 of the token, good for an hour.
alter table users add column password_changed_at timestamptz;

create table password_resets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  token_hash text not null unique,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index password_resets_user_idx on password_resets (user_id);
