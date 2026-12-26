-- Security review 2026-12-26 (P1-1): Supabase's default table privileges give
-- `authenticated` TRUNCATE/REFERENCES/TRIGGER on every table it creates, and
-- TRUNCATE is *not* filtered by row level security. Any SQL-level path running
-- as a signed-in user could therefore wipe the ledger, the stock movements and
-- the audit log in one statement. The application never needs these three
-- privileges, so revoke them for existing tables and for future ones.
begin;

revoke truncate, references, trigger on all tables in schema public from authenticated;
revoke truncate, references, trigger on all tables in schema public from anon;
alter default privileges in schema public revoke truncate, references, trigger on tables from authenticated;
alter default privileges in schema public revoke truncate, references, trigger on tables from anon;

commit;
