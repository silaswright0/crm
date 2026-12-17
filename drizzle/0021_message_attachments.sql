-- The files a letter carried: name, size, type. Only this list is kept, not the files themselves.
alter table messages add column attachments jsonb not null default '[]'::jsonb;
