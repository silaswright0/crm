-- A stage rule can also move the card on: to another stage of the same board, after its own wait
-- counted from when the card entered the rule's stage. Empty move_to_stage_id keeps the card where it is.
alter table automations add column move_to_stage_id uuid references stages(id) on delete set null;
alter table automations add column move_delay_hours integer not null default 0;

-- Moves waiting for their hour. A move only happens if the card is still in from_stage_id then.
create table scheduled_moves (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  automation_id uuid not null references automations(id) on delete cascade,
  card_id uuid not null references cards(id) on delete cascade,
  from_stage_id uuid not null references stages(id) on delete cascade,
  to_stage_id uuid not null references stages(id) on delete cascade,
  due_at timestamptz not null,
  claimed_at timestamptz,
  moved_at timestamptz,
  abandoned_at timestamptz,
  last_error text,
  created_at timestamptz not null default now()
);
create index scheduled_moves_due on scheduled_moves (due_at) where moved_at is null and abandoned_at is null;
create index scheduled_moves_card_idx on scheduled_moves (card_id);
