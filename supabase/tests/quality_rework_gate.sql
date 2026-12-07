-- QA-only regression: quality -> rework -> reinspection -> inventory receipt.
-- Run against the QA database SQL editor only. The entire scenario is rolled back.
begin;

do $$
declare
  v_user uuid;
  v_order uuid;
  v_qty numeric;
  v_no text;
  v_inspection uuid;
  v_rework uuid;
  v_reinspection uuid;
  v_rework_second uuid;
  v_reinspection_second uuid;
  v_receipt uuid;
  v_warehouse uuid;
  v_movement uuid;
begin
  select ur.user_id into v_user
  from public.user_roles ur
  join public.roles r on r.id=ur.role_id
  where r.code='super_admin'
  limit 1;
  if v_user is null then raise exception 'QA super_admin user is required for this regression'; end if;
  perform set_config('request.jwt.claim.sub',v_user::text,true);

  select id,planned_quantity into v_order,v_qty
  from public.production_orders o
  where o.planned_quantity>0 and o.status='draft'
    and not exists(select 1 from public.production_receipts r where r.production_order_id=o.id)
  order by o.created_at
  limit 1;
  if v_order is null then raise exception 'No clean QA production order available'; end if;

  select w.id into v_warehouse
  from public.warehouses w
  join public.production_orders o on o.branch_id=w.branch_id
  where o.id=v_order and w.warehouse_type='finished_goods' and w.is_active
  limit 1;
  if v_warehouse is null then raise exception 'No active finished-goods warehouse for the QA branch'; end if;

  update public.production_orders set status='ready_to_receive' where id=v_order;
  v_no:='QA-REWORK-'||substr(replace(gen_random_uuid()::text,'-',''),1,8);

  v_inspection:=public.create_quality_inspection(
    'production_order',v_order,v_no||'-1',v_qty,'full','QA regression',now(),
    null,null,'transaction rollback test','[]'::jsonb
  );
  perform public.finalize_quality_inspection(v_inspection,0,v_qty,0,'regression: all quantity to rework');

  begin
    perform public.create_quality_inspection(
      'production_order',v_order,v_no||'-duplicate',1,'full','QA regression',
      now(),null,null,null,'[]'::jsonb
    );
    raise exception 'Duplicate initial inspection unexpectedly succeeded';
  exception when check_violation then null;
  end;

  select id into v_rework
  from public.production_rework_orders
  where source_inspection_id=v_inspection;
  if v_rework is null then raise exception 'Rework order was not created'; end if;

  perform public.complete_quality_rework(v_rework,'QA regression repair completed');
  v_reinspection:=public.create_quality_inspection(
    'production_order',v_order,v_no||'-2',v_qty,'reinspection','QA regression',
    now(),v_inspection,v_rework,'rollback reinspection','[]'::jsonb
  );
  -- First reinspection detects a recurring defect and sends the same units through a second repair loop.
  perform public.finalize_quality_inspection(v_reinspection,0,v_qty,0,'regression: second repair required');
  select id into v_rework_second
  from public.production_rework_orders
  where source_inspection_id=v_reinspection;
  if v_rework_second is null then raise exception 'Second rework order was not created from reinspection'; end if;

  perform public.complete_quality_rework(v_rework_second,'QA regression second repair completed');
  v_reinspection_second:=public.create_quality_inspection(
    'production_order',v_order,v_no||'-3',v_qty,'reinspection','QA regression',
    now(),v_reinspection,v_rework_second,'second rollback reinspection','[]'::jsonb
  );
  perform public.finalize_quality_inspection(v_reinspection_second,v_qty,0,0,'regression: accepted after second repair');

  v_receipt:=public.receive_production_output(
    v_order,v_warehouse,v_qty,v_qty,0,current_date,'QA rollback integration test'
  );
  select stock_movement_id into v_movement
  from public.production_receipts where id=v_receipt;
  if v_movement is null then raise exception 'Accepted receipt did not create a stock movement'; end if;
  if not exists(
    select 1 from public.quality_receipt_links
    where inspection_id=v_reinspection_second and receipt_id=v_receipt
  ) then raise exception 'Quality inspection was not linked to its receipt'; end if;

  begin
    perform public.receive_production_output(
      v_order,v_warehouse,v_qty,v_qty,0,current_date,'duplicate receipt regression'
    );
    raise exception 'Duplicate receipt unexpectedly succeeded';
  exception when check_violation then null;
  end;
end $$;

rollback;
