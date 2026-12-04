drop policy if exists purchase_receipts_select on public.purchase_receipts;
create policy purchase_receipts_select on public.purchase_receipts for select to authenticated
using(private.has_any_permission(array['purchases.view','purchases.create','purchases.receive','purchases.post'],branch_id));
drop policy if exists purchase_receipt_lines_select on public.purchase_receipt_lines;
create policy purchase_receipt_lines_select on public.purchase_receipt_lines for select to authenticated
using(exists(select 1 from public.purchase_receipts r where r.id=receipt_id
 and private.has_any_permission(array['purchases.view','purchases.create','purchases.receive','purchases.post'],r.branch_id)));
