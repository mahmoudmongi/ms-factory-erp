-- Hygiene/defence in depth: the public wrapper of cancel_journal_draft must
-- not be executable by anon or through the inherited PUBLIC grant. The
-- private implementation already rejects auth.uid() is null, but leaving an
-- anon-callable accounting wrapper is an avoidable attack surface and a
-- Supabase advisor finding.
--
-- authenticated keeps its grant; service_role keeps its grant. No signature
-- or behaviour change, no ledger rows touched.

revoke all on function public.cancel_journal_draft(uuid) from public, anon;

grant execute on function public.cancel_journal_draft(uuid) to authenticated, service_role;
