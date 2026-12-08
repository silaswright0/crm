-- A rule does one or both of its actions. A stage rule sends a letter, moves the card, or both; a
-- webhook rule adds a card, sends a letter, or both. Empty subject and body mean the rule sends no letter.
alter table automations alter column subject drop not null;
alter table automations alter column body drop not null;

-- Webhook rules that add a card: the stage it opens in (which also picks the board).
alter table automations add column card_stage_id uuid references stages(id) on delete set null;
