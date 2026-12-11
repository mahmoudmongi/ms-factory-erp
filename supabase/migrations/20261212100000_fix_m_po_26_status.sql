-- Correct the imported production order M-PO-26: it was imported as ready /
-- completed although nothing was ever received into finished goods. It is
-- still open in production, so move it back to in_progress and clear the
-- produced/rejected quantities that would otherwise claim delivered output.
-- Guarded by the absence of any production receipt so a genuinely received
-- order can never be regressed by this fix.

update public.production_orders o
set status = 'in_progress',
    produced_quantity = 0,
    rejected_quantity = 0
where o.order_number = 'M-PO-26'
  and o.status in ('ready_to_receive', 'completed')
  and not exists (
    select 1
    from public.production_receipts r
    where r.production_order_id = o.id
  );
