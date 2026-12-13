-- FIX (accounting audit ACC-H09, management decision 2026-12-13: implement the
-- proper alternative instead of keeping full retroactive revaluation):
-- adding a manufacturing cost AFTER finished output was received used to
-- rewrite production_receipts/subcontract_job_receipts.unit_cost AND the
-- stock_movements.unit_cost of receipt movements by the full per-unit delta.
-- Units already sold kept their posted COGS at the old cost while the receipt
-- layer was restated as if they had never left, so subledger valuation and
-- the GL diverged and historical receipt costs were falsified.
-- Proper treatment now:
--   * receipt rows (production_receipts / subcontract_job_receipts) are NEVER
--     rewritten -- the cost entries ledger is the audit trail;
--   * the received share of the new cost is cleared out of WIP (Cr 1310) as:
--       - still-on-hand accepted units  -> Dr 1320 (inventory), and the
--         receipt stock movements are raised by delta*onhand/accepted so
--         the stock subledger increases by exactly the GL amount;
--       - already-sold accepted units -> Dr 7350 (new late-cost variance,
--         cost-of-sales sibling of 7300) instead of 1320, because their COGS
--         is already posted and cannot be restated;
--       - rejected units -> Dr 7300 as before.
--   * sold quantity is estimated FIFO-style: sales outflows
--     (sales_invoice/sales_delivery) for the same product/variant in the
--     receipt warehouses since the first receipt, net of unrelated inbound
--     movements in the same window, capped at the accepted quantity. The
--     estimate only splits the charge between 1320 and 7350; their sum (and
--     the subledger/GL match) is exact either way.
-- Legacy completed orders without receipt rows keep the previous behaviour
-- (fully received, no sold estimate possible).

insert into public.chart_of_accounts(
  organization_id,parent_account_id,account_code,name_ar,name_en,
  account_type,normal_balance,allow_posting,is_active
)
select t.organization_id,t.parent_account_id,'7350',
  'فروق تكلفة لاحقة بعد الاستلام','Late cost variance after receipt',
  t.account_type,'debit',true,true
from public.chart_of_accounts t
where t.account_code='7300'
  and not exists(select 1 from public.chart_of_accounts x
    where x.organization_id=t.organization_id and x.account_code='7350');

create or replace function private.add_production_cost_after_receipt_impl(
  p_order_id uuid,p_cost_type text,p_description text,p_amount numeric,p_currency_code text,p_exchange_rate numeric,p_cost_date date
) returns uuid language plpgsql security definer set search_path=public,private,pg_temp as $$
declare
  v_order public.production_orders%rowtype;
  v_id uuid;
  v_base numeric;
  v_delta_unit numeric;
  v_accepted numeric;
  v_rejected numeric;
  v_first_receipt_date date;
  v_sold_raw numeric;
  v_sold_qty numeric:=0;
  v_onhand_qty numeric:=0;
  v_stock_delta numeric:=0;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select * into v_order from public.production_orders where id=p_order_id for update;
  if not found then raise exception 'Production order not found' using errcode='P0002'; end if;
  if not private.has_permission('production.manage',v_order.branch_id) then
    raise exception 'You do not have permission to add production costs' using errcode='42501';
  end if;
  if v_order.status not in ('in_progress','ready_to_receive','completed') then
    raise exception 'Production costs can only be added once materials are issued' using errcode='22023';
  end if;
  if p_amount<=0 or p_exchange_rate<=0 or nullif(trim(p_cost_type),'') is null or nullif(trim(p_description),'') is null then
    raise exception 'Production cost details are invalid' using errcode='22023';
  end if;
  if coalesce(v_order.planned_quantity,0)<=0 then
    raise exception 'Production order planned quantity is invalid' using errcode='22023';
  end if;

  insert into public.production_cost_entries(production_order_id,cost_type,description,amount,currency_code,exchange_rate,cost_date,created_by)
  values(p_order_id,p_cost_type,p_description,p_amount,p_currency_code,p_exchange_rate,p_cost_date,auth.uid())
  returning id into v_id;

  select coalesce(sum(accepted_quantity),0), coalesce(sum(rejected_quantity),0), min(receipt_date)
    into v_accepted, v_rejected, v_first_receipt_date
    from public.production_receipts
   where production_order_id=p_order_id;

  if v_accepted=0 and v_rejected=0 and v_order.status='completed' then
    -- Legacy imported completion without receipt rows: the quantities
    -- recorded on the parent are the received share (sold split unknown).
    v_accepted:=coalesce(v_order.produced_quantity,0);
    v_rejected:=coalesce(v_order.rejected_quantity,0);
  end if;

  if v_first_receipt_date is not null and v_accepted>0 then
    select greatest(0,
      coalesce(sum(case when sm.movement_type in ('sales_invoice','sales_delivery') then sm.quantity_out else 0 end),0)
      - coalesce(sum(case when sm.quantity_in>0
          and not (sm.movement_type='production_receipt' and sm.production_order_id=p_order_id)
        then sm.quantity_in else 0 end),0)
    ) into v_sold_raw
    from public.stock_movements sm
    where sm.organization_id=v_order.organization_id
      and sm.product_id=v_order.product_id
      and sm.variant_id is not distinct from v_order.variant_id
      and sm.warehouse_id in (select pr.warehouse_id from public.production_receipts pr where pr.production_order_id=p_order_id)
      and sm.movement_date >= v_first_receipt_date::timestamptz;
    v_sold_qty:=least(v_accepted, coalesce(v_sold_raw,0));
  end if;
  v_onhand_qty:=greatest(0, v_accepted-v_sold_qty);

  if v_accepted+v_rejected>0 then
    v_base:=round(p_amount*p_exchange_rate,4);
    v_delta_unit:=v_base/v_order.planned_quantity;
    if v_onhand_qty>0 then
      perform private.create_manufacturing_journal(v_order.organization_id,v_order.branch_id,p_cost_date,
        'Production cost revaluation / '||v_order.order_number||' / '||p_description,
        '1320','1310',round(v_onhand_qty*v_delta_unit,4));
    end if;
    if v_sold_qty>0 then
      perform private.create_manufacturing_journal(v_order.organization_id,v_order.branch_id,p_cost_date,
        'Production cost variance on units already sold / '||v_order.order_number||' / '||p_description,
        '7350','1310',round(v_sold_qty*v_delta_unit,4));
    end if;
    if v_rejected>0 then
      perform private.create_manufacturing_journal(v_order.organization_id,v_order.branch_id,p_cost_date,
        'Production cost revaluation (waste) / '||v_order.order_number||' / '||p_description,
        '7300','1310',round(v_rejected*v_delta_unit,4));
    end if;
    -- Revalue only the still-on-hand share into the stock subledger:
    -- accepted * v_stock_delta = v_onhand_qty * v_delta_unit = the Dr 1320
    -- amount, so subledger and GL stay matched. Receipt rows untouched.
    if v_accepted>0 and v_onhand_qty>0 then
      v_stock_delta:=round(v_delta_unit*v_onhand_qty/v_accepted,4);
      update public.stock_movements
         set unit_cost=unit_cost+v_stock_delta
       where production_order_id=p_order_id and movement_type='production_receipt';
    end if;
  else
    v_delta_unit:=0;
  end if;

  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
  values(v_order.organization_id,v_order.branch_id,auth.uid(),'production.cost_after_receipt_recorded','production_orders',p_order_id,
    jsonb_build_object('cost_entry_id',v_id,'cost_type',p_cost_type,'amount',p_amount,'exchange_rate',p_exchange_rate,
      'delta_unit_cost',v_delta_unit,'accepted_received',v_accepted,'rejected_received',v_rejected,
      'sold_before_this_cost',v_sold_qty,'onhand_received',v_onhand_qty));
  return v_id;
end $$;
create or replace function public.add_production_cost_after_receipt(p_order_id uuid,p_cost_type text,p_description text,p_amount numeric,p_currency_code text,p_exchange_rate numeric,p_cost_date date)
returns uuid language sql set search_path=public,private,pg_temp as $$ select private.add_production_cost_after_receipt_impl(p_order_id,p_cost_type,p_description,p_amount,p_currency_code,p_exchange_rate,p_cost_date); $$;

create or replace function private.add_subcontract_job_cost_after_receipt_impl(
  p_job_id uuid,p_cost_type text,p_description text,p_amount numeric,p_currency_code text,p_exchange_rate numeric,p_cost_date date
) returns uuid language plpgsql security definer set search_path=public,private,pg_temp as $$
declare
  v_job public.subcontract_jobs%rowtype;
  v_id uuid;
  v_base numeric;
  v_delta_unit numeric;
  v_accepted numeric;
  v_rejected numeric;
  v_first_receipt_date date;
  v_sold_raw numeric;
  v_sold_qty numeric:=0;
  v_onhand_qty numeric:=0;
  v_stock_delta numeric:=0;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select * into v_job from public.subcontract_jobs where id=p_job_id for update;
  if not found then raise exception 'Subcontract job not found' using errcode='P0002'; end if;
  if not private.has_permission('subcontracting.manage',v_job.branch_id) then
    raise exception 'You do not have permission to add subcontract costs' using errcode='42501';
  end if;
  if v_job.status not in ('in_progress','ready_to_receive','completed') then
    raise exception 'Subcontract costs can only be added once materials are dispatched' using errcode='22023';
  end if;
  if p_amount<=0 or p_exchange_rate<=0 or nullif(trim(p_cost_type),'') is null or nullif(trim(p_description),'') is null then
    raise exception 'Subcontract cost details are invalid' using errcode='22023';
  end if;
  if coalesce(v_job.planned_quantity,0)<=0 then
    raise exception 'Subcontract job planned quantity is invalid' using errcode='22023';
  end if;

  insert into public.subcontract_job_costs(subcontract_job_id,cost_type,description,amount,currency_code,exchange_rate,cost_date,created_by)
  values(p_job_id,p_cost_type,p_description,p_amount,p_currency_code,p_exchange_rate,p_cost_date,auth.uid())
  returning id into v_id;
  if p_cost_type='labor' then
    update public.subcontract_jobs set labor_cost=labor_cost+(p_amount*p_exchange_rate) where id=p_job_id;
  end if;

  select coalesce(sum(accepted_quantity),0), coalesce(sum(rejected_quantity),0), min(receipt_date)
    into v_accepted, v_rejected, v_first_receipt_date
    from public.subcontract_job_receipts
   where subcontract_job_id=p_job_id;

  if v_accepted=0 and v_rejected=0 and v_job.status='completed' then
    v_accepted:=coalesce(v_job.received_quantity,0);
    v_rejected:=0;
  end if;

  if v_first_receipt_date is not null and v_accepted>0 then
    select greatest(0,
      coalesce(sum(case when sm.movement_type in ('sales_invoice','sales_delivery') then sm.quantity_out else 0 end),0)
      - coalesce(sum(case when sm.quantity_in>0
          and not (sm.movement_type='subcontract_receipt' and sm.subcontract_job_id=p_job_id)
        then sm.quantity_in else 0 end),0)
    ) into v_sold_raw
    from public.stock_movements sm
    where sm.organization_id=v_job.organization_id
      and sm.product_id=v_job.product_id
      and sm.variant_id is not distinct from v_job.variant_id
      and sm.warehouse_id in (select sr.warehouse_id from public.subcontract_job_receipts sr where sr.subcontract_job_id=p_job_id)
      and sm.movement_date >= v_first_receipt_date::timestamptz;
    v_sold_qty:=least(v_accepted, coalesce(v_sold_raw,0));
  end if;
  v_onhand_qty:=greatest(0, v_accepted-v_sold_qty);

  if v_accepted+v_rejected>0 then
    v_base:=round(p_amount*p_exchange_rate,4);
    v_delta_unit:=v_base/v_job.planned_quantity;
    if v_onhand_qty>0 then
      perform private.create_manufacturing_journal(v_job.organization_id,v_job.branch_id,p_cost_date,
        'Subcontract cost revaluation / '||v_job.job_number||' / '||p_description,
        '1320','1310',round(v_onhand_qty*v_delta_unit,4));
    end if;
    if v_sold_qty>0 then
      perform private.create_manufacturing_journal(v_job.organization_id,v_job.branch_id,p_cost_date,
        'Subcontract cost variance on units already sold / '||v_job.job_number||' / '||p_description,
        '7350','1310',round(v_sold_qty*v_delta_unit,4));
    end if;
    if v_rejected>0 then
      perform private.create_manufacturing_journal(v_job.organization_id,v_job.branch_id,p_cost_date,
        'Subcontract cost revaluation (waste) / '||v_job.job_number||' / '||p_description,
        '7300','1310',round(v_rejected*v_delta_unit,4));
    end if;
    if v_accepted>0 and v_onhand_qty>0 then
      v_stock_delta:=round(v_delta_unit*v_onhand_qty/v_accepted,4);
      update public.stock_movements
         set unit_cost=unit_cost+v_stock_delta
       where subcontract_job_id=p_job_id and movement_type='subcontract_receipt';
    end if;
  else
    v_delta_unit:=0;
  end if;

  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
  values(v_job.organization_id,v_job.branch_id,auth.uid(),'subcontract.cost_after_receipt_recorded','subcontract_jobs',p_job_id,
    jsonb_build_object('cost_entry_id',v_id,'cost_type',p_cost_type,'amount',p_amount,'exchange_rate',p_exchange_rate,
      'delta_unit_cost',v_delta_unit,'accepted_received',v_accepted,'rejected_received',v_rejected,
      'sold_before_this_cost',v_sold_qty,'onhand_received',v_onhand_qty));
  return v_id;
end $$;
create or replace function public.add_subcontract_job_cost_after_receipt(p_job_id uuid,p_cost_type text,p_description text,p_amount numeric,p_currency_code text,p_exchange_rate numeric,p_cost_date date)
returns uuid language sql set search_path=public,private,pg_temp as $$ select private.add_subcontract_job_cost_after_receipt_impl(p_job_id,p_cost_type,p_description,p_amount,p_currency_code,p_exchange_rate,p_cost_date); $$;

revoke all on function private.add_production_cost_after_receipt_impl(uuid,text,text,numeric,text,numeric,date) from public,anon;
revoke all on function private.add_subcontract_job_cost_after_receipt_impl(uuid,text,text,numeric,text,numeric,date) from public,anon;
grant execute on function private.add_production_cost_after_receipt_impl(uuid,text,text,numeric,text,numeric,date) to authenticated;
grant execute on function private.add_subcontract_job_cost_after_receipt_impl(uuid,text,text,numeric,text,numeric,date) to authenticated;
revoke all on function public.add_production_cost_after_receipt(uuid,text,text,numeric,text,numeric,date) from public,anon;
revoke all on function public.add_subcontract_job_cost_after_receipt(uuid,text,text,numeric,text,numeric,date) from public,anon;
grant execute on function public.add_production_cost_after_receipt(uuid,text,text,numeric,text,numeric,date) to authenticated;
grant execute on function public.add_subcontract_job_cost_after_receipt(uuid,text,text,numeric,text,numeric,date) to authenticated;

