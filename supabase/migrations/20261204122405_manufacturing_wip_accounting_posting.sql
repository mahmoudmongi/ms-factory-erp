alter table public.stock_movements add column if not exists journal_id uuid references public.journals(id);
alter table public.production_cost_entries add column if not exists journal_id uuid references public.journals(id);
alter table public.production_receipts add column if not exists journal_id uuid references public.journals(id);
alter table public.subcontract_job_costs add column if not exists journal_id uuid references public.journals(id);
alter table public.subcontract_job_receipts add column if not exists journal_id uuid references public.journals(id);
CREATE OR REPLACE FUNCTION private.create_manufacturing_journal(p_organization_id uuid, p_branch_id uuid, p_journal_date date, p_description text, p_debit_code text, p_credit_code text, p_amount numeric)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare v_debit public.chart_of_accounts%rowtype;v_credit public.chart_of_accounts%rowtype;
 v_currency text;v_id uuid;v_number text;
begin
 if p_amount<=0 then return null; end if;
 if auth.uid() is null or not private.has_permission('accounting.journal.post',p_branch_id) then
  raise exception 'You do not have permission to post manufacturing journals' using errcode='42501'; end if;
 select * into v_debit from public.chart_of_accounts where organization_id=p_organization_id and account_code=p_debit_code and is_active and allow_posting;
 if not found then raise exception 'Manufacturing debit account % is not configured',p_debit_code using errcode='23514'; end if;
 select * into v_credit from public.chart_of_accounts where organization_id=p_organization_id and account_code=p_credit_code and is_active and allow_posting;
 if not found then raise exception 'Manufacturing credit account % is not configured',p_credit_code using errcode='23514'; end if;
 select base_currency into v_currency from public.organizations where id=p_organization_id;
 v_number:='MF-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,14));
 insert into public.journals(organization_id,branch_id,journal_number,journal_date,description,status,created_by)
 values(p_organization_id,p_branch_id,v_number,p_journal_date,p_description,'draft',auth.uid()) returning id into v_id;
 insert into public.journal_lines(journal_id,account_code,account_id,description,debit,credit,currency_code,exchange_rate)
 values(v_id,v_debit.account_code,v_debit.id,p_description,p_amount,0,v_currency,1),
       (v_id,v_credit.account_code,v_credit.id,p_description,0,p_amount,v_currency,1);
 perform private.post_journal_impl(v_id);
 return v_id;
end $function$
;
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
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(v_job.organization_id,v_job.branch_id,auth.uid(),'subcontract.cost_journal_posted','subcontract_job_costs',new.id,
 jsonb_build_object('journal_id',v_journal,'amount',v_amount));
 return new;
end $function$
;
create trigger post_manufacturing_stock_movement after insert on public.stock_movements for each row execute function private.post_manufacturing_stock_movement();
create trigger post_production_cost_journal after insert on public.production_cost_entries for each row execute function private.post_production_cost_journal();
create trigger post_subcontract_cost_journal after insert on public.subcontract_job_costs for each row execute function private.post_subcontract_cost_journal();
revoke all on function private.create_manufacturing_journal(uuid,uuid,date,text,text,text,numeric) from public,anon,authenticated;
revoke all on function private.post_manufacturing_stock_movement() from public,anon,authenticated;
revoke all on function private.post_production_cost_journal() from public,anon,authenticated;
revoke all on function private.post_subcontract_cost_journal() from public,anon,authenticated;
