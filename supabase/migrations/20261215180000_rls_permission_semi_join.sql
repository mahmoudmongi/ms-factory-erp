-- Performance phase (DB-F2): permission checks currently run 3-4 sequential
-- PL/pgSQL probes per code, and hot-table SELECT policies call
-- has_any_permission once per scanned row. Two exact-semantics changes:
--   1. private.has_permission becomes one SQL statement (same precedence:
--      branch-specific module override, then org-wide override, then role
--      permissions; 'write' override grants any code in the module, 'read'
--      only the module's .view code, 'none' denies).
--   2. The six hottest SELECT policies (documents, document_lines, journals,
--      journal_lines, stock_movements, cash_documents) switch from a
--      per-row has_any_permission(branch_id) call to a semi-join against the
--      caller's accessible branches, evaluated once per statement:
--      branch_id IN (SELECT branch_id FROM user_branch_access
--                    WHERE user_id = auth.uid()
--                      AND has_any_permission(codes, branch_id))
-- Row visibility is identical; only evaluation changes.
-- Permission-matrix parity is asserted in tests/db/rls-permissions.test.mjs.

create or replace function private.has_permission(p_code text, p_branch_id uuid default null)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select (select auth.uid()) is not null
    and exists (
      select 1 from public.profiles pr
      where pr.id = (select auth.uid()) and pr.is_active
    )
    and (p_branch_id is null or exists (
      select 1 from public.user_branch_access uba
      where uba.user_id = (select auth.uid()) and uba.branch_id = p_branch_id
    ))
    and coalesce(
      (select case uma.access_level
              when 'none' then false
              when 'write' then true
              else p_code = split_part(p_code, '.', 1) || '.view'
         end
       from public.user_module_access uma
       where uma.user_id = (select auth.uid())
         and uma.module_code = split_part(p_code, '.', 1)
         and (uma.branch_id is null or uma.branch_id = p_branch_id)
       order by (uma.branch_id is not null) desc
       limit 1),
      exists (
        select 1
        from public.user_roles ur
        join public.role_permissions rp on rp.role_id = ur.role_id
        join public.permissions pe on pe.id = rp.permission_id
        where ur.user_id = (select auth.uid()) and pe.code = p_code
      ));
$function$;

drop policy if exists documents_select on public.documents;
create policy documents_select on public.documents for select to authenticated
using (branch_id in (
  select uba.branch_id from public.user_branch_access uba
  where uba.user_id = (select auth.uid())
    and private.has_any_permission(array['sales.view','sales.create','sales.post','purchases.view','purchases.create','purchases.receive','accounting.view','reports.view','treasury.view','treasury.manage'], uba.branch_id)
));

drop policy if exists document_lines_select on public.document_lines;
create policy document_lines_select on public.document_lines for select to authenticated
using (document_lines.document_id in (
  select d.id from public.documents d
  where d.branch_id in (
    select uba.branch_id from public.user_branch_access uba
    where uba.user_id = (select auth.uid())
      and private.has_any_permission(array['sales.view','sales.create','sales.post','purchases.view','purchases.create','purchases.receive','accounting.view','reports.view','treasury.view','treasury.manage'], uba.branch_id)
  )
));

drop policy if exists journals_select on public.journals;
create policy journals_select on public.journals for select to authenticated
using (branch_id in (
  select uba.branch_id from public.user_branch_access uba
  where uba.user_id = (select auth.uid())
    and private.has_any_permission(array['accounting.view','reports.view'], uba.branch_id)
));

drop policy if exists journal_lines_select on public.journal_lines;
create policy journal_lines_select on public.journal_lines for select to authenticated
using (journal_lines.journal_id in (
  select j.id from public.journals j
  where j.branch_id in (
    select uba.branch_id from public.user_branch_access uba
    where uba.user_id = (select auth.uid())
      and private.has_any_permission(array['accounting.view','reports.view'], uba.branch_id)
  )
));

drop policy if exists stock_movements_select on public.stock_movements;
create policy stock_movements_select on public.stock_movements for select to authenticated
using (branch_id in (
  select uba.branch_id from public.user_branch_access uba
  where uba.user_id = (select auth.uid())
    and private.has_any_permission(array['inventory.view','reports.view'], uba.branch_id)
));

drop policy if exists cash_documents_select on public.cash_documents;
create policy cash_documents_select on public.cash_documents for select to authenticated
using (branch_id in (
  select uba.branch_id from public.user_branch_access uba
  where uba.user_id = (select auth.uid())
    and private.has_any_permission(array['treasury.view','treasury.manage','reports.view'], uba.branch_id)
));
