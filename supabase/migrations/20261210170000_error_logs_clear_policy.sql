-- Align the error-log clear policy with the Settings UI: anyone who can open
-- the Error Log section (settings.view/manage) can clear it after fixing the
-- causes. The previous settings.manage-only policy silently blocked deletes
-- for read-level settings users while the UI reported success.
drop policy if exists error_logs_delete on public.error_logs;
create policy error_logs_delete on public.error_logs
  for delete to authenticated
  using (private.has_any_permission(array['settings.view', 'settings.manage']));
