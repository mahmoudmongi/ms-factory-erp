-- The 2026-12-06 profile_ui_preferences migration added the ui_preferences
-- column, but the earlier access-control migration only granted UPDATE on
-- (display_name, preferred_language). Without this column grant, an
-- authenticated PATCH of profiles.ui_preferences fails with SQLSTATE 42501
-- (permission denied), so UI preferences never sync across devices.
grant update (ui_preferences) on public.profiles to authenticated;
