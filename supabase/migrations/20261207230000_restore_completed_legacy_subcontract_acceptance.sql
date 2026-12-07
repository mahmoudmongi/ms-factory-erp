do $$
declare v_total integer; v_eligible integer; v_changed integer;
begin
  select count(*), count(*) filter (
    where m.legacy_source_status = 'Complete'
      and j.status = 'draft'
      and coalesce(j.received_quantity,0) = 0
      and j.planned_quantity = m.legacy_planned_quantity
      and not exists (
        select 1 from public.subcontract_job_receipts r
        where r.subcontract_job_id = j.id
      )
  )
  into v_total, v_eligible
  from private.manager_legacy_production_order_conversion m
  join public.subcontract_jobs j on j.id = m.subcontract_job_id;

  if v_total <> 28 or v_eligible <> 28 then
    raise exception 'Legacy acceptance reconciliation guard failed: total %, eligible %', v_total, v_eligible;
  end if;

  update public.subcontract_jobs j
  set received_quantity = m.legacy_planned_quantity,
      status = 'completed'
  from private.manager_legacy_production_order_conversion m
  where m.subcontract_job_id = j.id
    and m.legacy_source_status = 'Complete'
    and j.status = 'draft'
    and coalesce(j.received_quantity,0) = 0
    and j.planned_quantity = m.legacy_planned_quantity;

  get diagnostics v_changed = row_count;
  if v_changed <> 28 then
    raise exception 'Expected to reconcile 28 completed legacy jobs, changed %', v_changed;
  end if;

  -- Historical acceptance summary only. Do not create receipt rows,
  -- stock movements, inventory valuation, or accounting journals.
  update private.manager_legacy_production_order_conversion
  set conversion_note = conversion_note || ' Legacy source status Complete; accepted quantity restored from the exact legacy planned quantity. No duplicate stock or journal movement created.'
  where legacy_source_status = 'Complete'
    and conversion_note not like '%accepted quantity restored%';
end $$;