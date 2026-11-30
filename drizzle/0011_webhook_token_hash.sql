-- Keep only a SHA-256 of each webhook token, as with MCP tokens, plus its last four characters so
-- the Automations page can tell rules apart. Existing tokens keep working: callers send the same
-- token, and the server hashes it before looking it up.
alter table automations add column webhook_token_hash text unique;
alter table automations add column webhook_token_hint text;

update automations
set webhook_token_hash = encode(sha256(convert_to(webhook_token, 'UTF8')), 'hex'),
    webhook_token_hint = right(webhook_token, 4)
where webhook_token is not null;

alter table automations drop column webhook_token;
