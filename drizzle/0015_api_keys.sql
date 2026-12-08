-- Keys for the REST API (/api/v1). A book can hold several, each with a name, so one integration can
-- be cut off without breaking the others. Only a SHA-256 of each key is stored, plus its last four
-- characters so the Developers page can tell keys apart. The key itself is shown once.
create table api_keys (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  name text not null,
  token_hash text not null unique,
  token_hint text not null,
  last_used_at timestamptz,
  created_at timestamptz not null default now()
);
create index api_keys_workspace_idx on api_keys (workspace_id);
