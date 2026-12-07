create or replace function private.add_quality_rework_cost_impl(
 p_rework_order_id uuid,p_reference text,p_description text,p_amount numeric,p_currency_code text,p_exchange_rate numeric,p_cost_date date
) returns uuid language plpgsql security definer set search_path=public,private,pg_temp
as $$
declare
 rw public.production_rework_orders%rowtype;
 v_id uuid;
 v_existing_amount numeric;
 v_existing_currency text;
 v_existing_rate numeric;
 v_existing_description text;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if nullif(trim(p_reference),'') is null or length(p_reference)>100 or nullif(trim(p_description),'') is null
   or p_amount is null or p_amount<=0 or p_exchange_rate is null or p_exchange_rate<=0
   or p_currency_code is null or p_cost_date is null then
  raise exception 'Rework cost details are invalid' using errcode='22023';
 end if;
 select * into rw from public.production_rework_orders where id=p_rework_order_id for update;
 if not found then raise exception 'Rework order not found' using errcode='P0002'; end if;
 if not private.has_permission(case when rw.source_type='production_order' then 'production.manage' else 'subcontracting.manage' end,rw.branch_id) then
  raise exception 'Permission denied' using errcode='42501';
 end if;
 if rw.status not in ('open','in_progress') then raise exception 'Rework cost is locked after completion' using errcode='22023'; end if;
 if (rw.source_type='production_order' and exists(select 1 from public.production_receipts where production_order_id=rw.source_id))
  or (rw.source_type='subcontract_job' and exists(select 1 from public.subcontract_job_receipts where subcontract_job_id=rw.source_id)) then
  raise exception 'Rework cost is locked after source output receipt' using errcode='22023';
 end if;
 if rw.source_type='production_order' then
  select id,amount,currency_code,exchange_rate,description into v_id,v_existing_amount,v_existing_currency,v_existing_rate,v_existing_description
   from public.production_cost_entries where production_rework_order_id=rw.id and rework_reference=trim(p_reference);
 else
  select id,amount,currency_code,exchange_rate,description into v_id,v_existing_amount,v_existing_currency,v_existing_rate,v_existing_description
   from public.subcontract_job_costs where production_rework_order_id=rw.id and rework_reference=trim(p_reference);
 end if;
 if v_id is not null then
  if v_existing_amount<>p_amount or v_existing_currency<>p_currency_code or v_existing_rate<>p_exchange_rate
    or v_existing_description<>'Rework / '||rw.rework_number||' / '||trim(p_description) then
   raise exception 'Rework cost reference was already used with different values' using errcode='23505';
  end if;
  return v_id;
 end if;
 if rw.source_type='production_order' then
  insert into public.production_cost_entries(production_order_id,cost_type,description,amount,currency_code,exchange_rate,cost_date,created_by,production_rework_order_id,rework_reference,cost_center_id)
  values(rw.source_id,'other','Rework / '||rw.rework_number||' / '||trim(p_description),p_amount,p_currency_code,p_exchange_rate,p_cost_date,auth.uid(),rw.id,trim(p_reference),rw.cost_center_id)
  returning id into v_id;
 else
  insert into public.subcontract_job_costs(subcontract_job_id,cost_type,description,amount,currency_code,exchange_rate,cost_date,created_by,production_rework_order_id,rework_reference,cost_center_id)
  values(rw.source_id,'other','Rework / '||rw.rework_number||' / '||trim(p_description),p_amount,p_currency_code,p_exchange_rate,p_cost_date,auth.uid(),rw.id,trim(p_reference),rw.cost_center_id)
  returning id into v_id;
 end if;
 update public.production_rework_orders set additional_cost_base=additional_cost_base+round(p_amount*p_exchange_rate,4) where id=rw.id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(rw.organization_id,rw.branch_id,auth.uid(),'quality.rework.cost_recorded','production_rework_orders',rw.id,
  jsonb_build_object('cost_entry_id',v_id,'amount',p_amount,'currency_code',p_currency_code,'exchange_rate',p_exchange_rate,'base_amount',round(p_amount*p_exchange_rate,4)));
 return v_id;
end $$;
revoke all on function private.add_quality_rework_cost_impl(uuid,text,text,numeric,text,numeric,date) from public,anon,authenticated;
