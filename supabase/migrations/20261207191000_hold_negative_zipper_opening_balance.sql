update private.manager_inventory_snapshot_staging s
set status='pending_review',
    review_note='رصيد سالب -920؛ أكد المستخدم أن هناك فاتورة مشتريات لم تُسجل بعد. يظل الرصيد السالب محفوظًا ولا يُنشأ له قيد افتتاحي أو حركة مخزون قبل إدخال الفاتورة وتحديد التكلفة.'
from public.products p
where p.id=s.product_id
  and p.name_ar='سوستة'
  and s.import_batch='manager-inventory-snapshot-20261207'
  and s.quantity_on_hand=-920
  and s.total_cost=0;

do $$
begin
  if (select count(*) from private.manager_inventory_snapshot_staging where import_batch='manager-inventory-snapshot-20261207' and status='pending_review' and quantity_on_hand=-920) <> 1 then
    raise exception 'Expected exactly one negative zipper balance to remain pending review';
  end if;
end $$;