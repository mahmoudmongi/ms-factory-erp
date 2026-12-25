-- INV-R01: the subcontract job flow dispatches materials (sent_quantity) and
-- absorbs "everything dispatched minus returns" into the finished-good cost at
-- receipt, but nothing ever records the consumed quantity. Completing a job
-- therefore left the custody statement showing material still held by the
-- subcontractor forever (27 completed jobs / 15,397.41 units on 2026-12-25),
-- and material usage is locked once output is received.
-- Close the custody loop deterministically when the final receipt completes
-- the job: record the remaining dispatched quantity as consumed, so that
-- sent = consumed + returned + waste holds for every future job. Historical
-- rows are not touched.

do $migration$
declare
  v_definition text;
  v_anchor text;
  v_insert text;
begin
  select pg_catalog.pg_get_functiondef('private.receive_subcontract_output_impl(uuid,uuid,numeric,numeric,numeric,date,text)'::regprocedure)
  into v_definition;

  v_anchor := '  v_total_received:=v_already_received+p_received_quantity;';
  if strpos(v_definition,v_anchor)=0 then
    raise exception 'Could not locate the receipt totals block in private.receive_subcontract_output_impl';
  end if;
  if strpos(v_definition,'INV-R01')>0 then
    return; -- already closes the custody loop
  end if;

  v_insert := $snippet$  -- INV-R01: the final receipt closes the custody loop.
  if v_already_received+p_received_quantity>=v_job.planned_quantity then
    insert into public.subcontract_job_material_transactions(
      subcontract_job_id,movement_type,product_id,variant_id,quantity,unit_code,
      entered_quantity,source_unit_code,conversion_to_base,unit_cost,transaction_date,created_by
    )
    select m.subcontract_job_id,'consumed',m.material_product_id,m.variant_id,
      m.sent_quantity-m.consumed_quantity-m.returned_quantity-m.waste_quantity,
      m.unit_code,
      (m.sent_quantity-m.consumed_quantity-m.returned_quantity-m.waste_quantity)/coalesce(m.conversion_to_base,1),
      coalesce(m.source_unit_code,m.unit_code),coalesce(m.conversion_to_base,1),m.unit_cost,
      coalesce(p_receipt_date,current_date),auth.uid()
    from public.subcontract_job_materials m
    where m.subcontract_job_id=p_job_id
      and m.sent_quantity-m.consumed_quantity-m.returned_quantity-m.waste_quantity>0.000001;

    update public.subcontract_job_materials
       set consumed_quantity=sent_quantity
     where subcontract_job_id=p_job_id
       and sent_quantity-consumed_quantity-returned_quantity-waste_quantity>0.000001;
  end if;

$snippet$ || v_anchor;

  execute pg_catalog.replace(v_definition, v_anchor, v_insert);
end;
$migration$;
