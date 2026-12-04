create policy sales_returns_reports_select
on public.sales_returns
for select to authenticated
using (private.has_permission('reports.view',branch_id));

create policy purchase_returns_reports_select
on public.purchase_returns
for select to authenticated
using (private.has_permission('reports.view',branch_id));