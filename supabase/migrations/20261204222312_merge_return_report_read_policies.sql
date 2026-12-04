drop policy if exists sales_returns_reports_select on public.sales_returns;
drop policy if exists purchase_returns_reports_select on public.purchase_returns;

alter policy sales_returns_select on public.sales_returns
using (private.has_any_permission(array['sales.view','sales.manage'],branch_id) or private.has_permission('reports.view',branch_id));

alter policy purchase_returns_select on public.purchase_returns
using (private.has_any_permission(array['purchases.view','purchases.manage'],branch_id) or private.has_permission('reports.view',branch_id));