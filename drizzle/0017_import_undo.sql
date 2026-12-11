-- Imports from the import page, so one can be undone for a day. Each record an import adds (and each
-- note, next step, and timeline line it writes) carries the import's id; undoing removes the records
-- it added that nobody has touched since, and the notes and next steps it put on records already there.
create table imports (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  source text not null,
  summary jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  last_batch_at timestamptz,
  undone_at timestamptz,
  undo_summary jsonb
);
create index imports_workspace_created on imports (workspace_id, created_at desc);

alter table organizations add column import_id uuid references imports(id) on delete set null;
alter table people add column import_id uuid references imports(id) on delete set null;
alter table cards add column import_id uuid references imports(id) on delete set null;
alter table activities add column import_id uuid references imports(id) on delete set null;
alter table next_actions add column import_id uuid references imports(id) on delete set null;

create index organizations_import on organizations (import_id) where import_id is not null;
create index people_import on people (import_id) where import_id is not null;
create index cards_import on cards (import_id) where import_id is not null;
create index activities_import on activities (import_id) where import_id is not null;
create index next_actions_import on next_actions (import_id) where import_id is not null;
