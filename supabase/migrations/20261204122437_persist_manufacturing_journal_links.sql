CREATE OR REPLACE FUNCTION private.post_manufacturing_stock_movement()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare v_order public.production_orders%rowtype;v_job public.subcontract_jobs%rowtype;v_product public.products%rowtype;
 v_amount numeric;v_inventory_code text;v_debit text;v_credit text;v_description text;v_journal uuid;
begin
 if new.movement_type not in ('production_issue','production_return','production_receipt','subcontract_sent','subcontract_return','subcontract_receipt') then return new; end if;
 if new.production_order_id is not null then
  select * into v_order from public.production_orders where id=new.production_order_id;
  if not found then raise exception 'Production order linked to stock movement is missing'; end if;
  if not private.has_permission('production.manage',v_order.branch_id) then raise exception 'Production permission is required' using errcode='42501'; end if;
 elsif new.subcontract_job_id is not null then
  select * into v_job from public.subcontract_jobs where id=new.subcontract_job_id;
  if not found then raise exception 'Subcontract job linked to stock movement is missing'; end if;
  if not private.has_permission('subcontracting.manage',v_job.branch_id) then raise exception 'Subcontract permission is required' using errcode='42501'; end if;
 else
  raise exception 'Manufacturing stock movement requires a source order';
 end if;
 select * into v_product from public.products where id=new.product_id;
 v_inventory_code:=case v_product.product_kind when 'finished_good' then '1320' when 'purchased_good' then '1330' else '1300' end;
 v_amount:=round((new.quantity_in+new.quantity_out)*new.unit_cost,4);
 if new.movement_type in ('production_issue','subcontract_sent') then
  v_debit:='1310';v_credit:=v_inventory_code;
 elsif new.movement_type in ('production_return','subcontract_return') then
  v_debit:=v_inventory_code;v_credit:='1310';
 else
  v_debit:='1320';v_credit:='1310';
 end if;
 v_description:=case new.movement_type
  when 'production_issue' then 'Production material issue'
  when 'production_return' then 'Production material return'
  when 'production_receipt' then 'Finished production receipt'
  when 'subcontract_sent' then 'Subcontract material dispatch'
  when 'subcontract_return' then 'Subcontract material return'
  else 'Subcontract finished goods receipt' end;
 v_journal:=private.create_manufacturing_journal(new.organization_id,new.branch_id,new.movement_date::date,
  v_description||' / '||coalesce(v_order.order_number,v_job.job_number),v_debit,v_credit,v_amount);
 new.journal_id:=v_journal;
 update public.stock_movements set journal_id=v_journal where id=new.id;
 if new.production_order_id is not null and new.movement_type='production_receipt' then
  update public.production_receipts set journal_id=v_journal where production_order_id=new.production_order_id;
 elsif new.subcontract_job_id is not null and new.movement_type='subcontract_receipt' then
  update public.subcontract_job_receipts set journal_id=v_journal where subcontract_job_id=new.subcontract_job_id;
 end if;
 if new.production_order_id is not null then
  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
  values(new.organization_id,new.branch_id,auth.uid(),'manufacturing.stock_journal_posted','stock_movements',new.id,jsonb_build_object('journal_id',v_journal,'amount',v_amount));
 else
  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
  values(new.organization_id,new.branch_id,auth.uid(),'subcontract.stock_journal_posted','stock_movements',new.id,jsonb_build_object('journal_id',v_journal,'amount',v_amount));
 end if;
 return new;
end $function$
;

CREATE OR REPLACE FUNCTION private.post_production_cost_journal()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare v_order public.production_orders%rowtype;v_journal uuid;v_amount numeric;
begin
 select * into v_order from public.production_orders where id=new.production_order_id;
 if not found then raise exception 'Production order for cost entry is missing'; end if;
 v_amount:=round(new.amount*new.exchange_rate,4);
 v_journal:=private.create_manufacturing_journal(v_order.organization_id,v_order.branch_id,new.cost_date,
  'Production cost / '||v_order.order_number||' / '||new.description,'1310','2210',v_amount);
 new.journal_id:=v_journal;
 update public.production_cost_entries set journal_id=v_journal where id=new.id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(v_order.organization_id,v_order.branch_id,auth.uid(),'production.cost_journal_posted','production_cost_entries',new.id,
 jsonb_build_object('journal_id',v_journal,'amount',v_amount));
 return new;
end $function$
;

CREATE OR REPLACE FUNCTION private.post_subcontract_cost_journal()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare v_job public.subcontract_jobs%rowtype;v_journal uuid;v_amount numeric;
begin
 select * into v_job from public.subcontract_jobs where id=new.subcontract_job_id;
 if not found then raise exception 'Subcontract job for cost entry is missing'; end if;
 v_amount:=round(new.amount*new.exchange_rate,4);
 v_journal:=private.create_manufacturing_journal(v_job.organization_id,v_job.branch_id,new.cost_date,
  'Subcontract cost / '||v_job.job_number||' / '||new.description,'1310','2210',v_amount);
 new.journal_id:=v_journal;
 update public.subcontract_job_costs set journal_id=v_journal where id=new.id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(v_job.organization_id,v_job.branch_id,auth.uid(),'subcontract.cost_journal_posted','subcontract_job_costs',new.id,
 jsonb_build_object('journal_id',v_journal,'amount',v_amount));
 return new;
end $function$
;