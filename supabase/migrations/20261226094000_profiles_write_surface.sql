-- Security review 2026-12-26 (P2-8): a profile row carries identity and
-- activation data (username, email, is_active, email_confirmed). Only the
-- presentation columns are meant to be writable by the user themselves; the
-- rest is owned by the admin RPCs and the auth trigger.
begin;

revoke insert on public.profiles from authenticated, anon;
revoke update on public.profiles from authenticated, anon;

grant update (display_name, preferred_language, ui_preferences) on public.profiles to authenticated;

commit;
