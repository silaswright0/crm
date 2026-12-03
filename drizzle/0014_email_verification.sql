-- Email verification. Accounts that exist before this change are treated as verified.
alter table users add column email_verified_at timestamptz;
update users set email_verified_at = coalesce(created_at, now()) where email_verified_at is null;

-- One-time verification links, stored as a SHA-256 of the token, good for 48 hours.
create table email_verifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  token_hash text not null unique,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index email_verifications_user_idx on email_verifications (user_id);
