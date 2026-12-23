-- Align Supabase default table grants with the canonical Test grants.
begin;
revoke all on table public.document_number_sequences from anon, authenticated;
revoke all on table public.notifications from anon, authenticated;
grant select on table public.notifications to authenticated;
commit;
