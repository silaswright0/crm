-- Stages an import created (deploy: "New stage" in the import's stage matching), so undoing the import
-- can remove them again while they are empty. Cleared when the import record is deleted after 24 hours.
alter table stages add column import_id uuid references imports(id) on delete set null;

-- The board as it was before an import replaced its stages with the file's ("Use the stages from your
-- file"), so undoing the import can put it back. Deleted with the import record after 24 hours.
alter table imports add column board_before jsonb;
