-- Give the external subcontract custody ledger its own carrying-value trail.
alter table public.subcontract_operation_custody_transactions
  add column if not exists unit_cost numeric(20,6) not null default 0
    check (unit_cost >= 0),
  add column if not exists total_cost numeric(20,4) not null default 0
    check (total_cost >= 0);

create index if not exists subcontract_custody_valuation_idx
  on public.subcontract_operation_custody_transactions(
    branch_id, subcontract_job_id, production_operation_id,
    movement_type, destination_party_id, source_party_id, transaction_date
  )
  include (quantity, accepted_quantity, rejected_quantity, unit_cost, total_cost);

create or replace function private.set_subcontract_custody_valuation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_planned_quantity numeric := 0;
  v_material_value numeric := 0;
  v_job_cost_value numeric := 0;
  v_open_quantity numeric := 0;
  v_open_value numeric := 0;
  v_service_cost numeric := 0;
  v_unit_cost numeric := 0;
begin
  if new.movement_type = 'dispatch' then
    if new.source_warehouse_id is not null then
      -- The previous external stage's accepted receipt is held at this
      -- intermediate warehouse until it is dispatched to the next contractor.
      select
        coalesce(sum(case
          when movement_type = 'receipt' and destination_warehouse_id = new.source_warehouse_id then quantity
          when movement_type = 'dispatch' and source_warehouse_id = new.source_warehouse_id then -quantity
          else 0 end), 0),
        coalesce(sum(case
          when movement_type = 'receipt' and destination_warehouse_id = new.source_warehouse_id then total_cost
          when movement_type = 'dispatch' and source_warehouse_id = new.source_warehouse_id then -total_cost
          else 0 end), 0)
      into v_open_quantity, v_open_value
      from public.subcontract_operation_custody_transactions
      where subcontract_job_id = new.subcontract_job_id
        and product_id = new.product_id
        and variant_id is not distinct from new.variant_id;

      if v_open_quantity > 0 then
        v_unit_cost := greatest(0, v_open_value / v_open_quantity);
      else
        -- Compatibility fallback for a warehouse that already has a normal
        -- stock ledger balance but no custody receipt rows.
        select
          coalesce(sum(quantity_in - quantity_out), 0),
          coalesce(sum((quantity_in - quantity_out) * unit_cost), 0)
        into v_open_quantity, v_open_value
        from public.stock_movements
        where warehouse_id = new.source_warehouse_id
          and product_id = new.product_id
          and variant_id is not distinct from new.variant_id;
        if v_open_quantity > 0 then
          v_unit_cost := greatest(0, v_open_value / v_open_quantity);
        end if;
      end if;
    else
      -- First external stage starts from the primary subcontractor. Derive
      -- its opening carrying cost from materials already dispatched plus
      -- job-level costs converted to the organization's base currency.
      select planned_quantity
      into v_planned_quantity
      from public.subcontract_jobs
      where id = new.subcontract_job_id;

      select coalesce(sum(sent_quantity * unit_cost), 0)
      into v_material_value
      from public.subcontract_job_materials
      where subcontract_job_id = new.subcontract_job_id;

      select coalesce(sum(amount * exchange_rate), 0)
      into v_job_cost_value
      from public.subcontract_job_costs
      where subcontract_job_id = new.subcontract_job_id;

      if v_planned_quantity > 0 then
        v_unit_cost := greatest(0, (v_material_value + v_job_cost_value) / v_planned_quantity);
      end if;
    end if;
  elsif new.movement_type = 'receipt' then
    -- Carry forward the weighted cost of the outstanding quantity at this
    -- contractor, then capitalize the current operation's service cost.
    select
      coalesce(sum(case
        when movement_type = 'dispatch' and destination_party_id = new.source_party_id then quantity
        when movement_type = 'receipt' and source_party_id = new.source_party_id then -quantity
        else 0 end), 0),
      coalesce(sum(case
        when movement_type = 'dispatch' and destination_party_id = new.source_party_id then total_cost
        when movement_type = 'receipt' and source_party_id = new.source_party_id then -total_cost
        else 0 end), 0)
    into v_open_quantity, v_open_value
    from public.subcontract_operation_custody_transactions
    where subcontract_job_id = new.subcontract_job_id
      and production_operation_id = new.production_operation_id
      and product_id = new.product_id
      and variant_id is not distinct from new.variant_id;

    if v_open_quantity > 0 then
      v_unit_cost := greatest(0, v_open_value / v_open_quantity);
    end if;

    select coalesce(cost_amount * exchange_rate, 0)
    into v_service_cost
    from public.production_operation_transactions
    where id = new.operation_transaction_id
      and transaction_type = 'received';

    if new.quantity > 0 then
      v_unit_cost := v_unit_cost + greatest(0, v_service_cost) / new.quantity;
    end if;
  end if;

  new.unit_cost := round(greatest(0, coalesce(v_unit_cost, 0)), 6);
  new.total_cost := round(new.quantity * new.unit_cost, 4);
  return new;
end;
$function$;

drop trigger if exists subcontract_custody_set_valuation
  on public.subcontract_operation_custody_transactions;
create trigger subcontract_custody_set_valuation
before insert on public.subcontract_operation_custody_transactions
for each row execute function private.set_subcontract_custody_valuation();

revoke all on function private.set_subcontract_custody_valuation() from public, anon, authenticated;

create or replace view public.subcontractor_custody_valuation
with (security_invoker = true)
as
select
  c.organization_id,
  c.branch_id,
  c.subcontract_job_id,
  j.job_number,
  c.production_operation_id,
  op.operation_code,
  op.name_ar as operation_name_ar,
  op.name_en as operation_name_en,
  case when c.movement_type = 'dispatch' then c.destination_party_id else c.source_party_id end as contractor_party_id,
  party.party_code as contractor_code,
  party.name_ar as contractor_name_ar,
  party.name_en as contractor_name_en,
  c.product_id,
  p.sku,
  p.name_ar as product_name_ar,
  p.name_en as product_name_en,
  c.variant_id,
  pv.size_code,
  pv.color_code,
  o.base_currency as currency_code,
  sum(case when c.movement_type = 'dispatch' then c.quantity else -c.quantity end) as quantity_in_custody,
  round(sum(case when c.movement_type = 'dispatch' then c.total_cost else -c.total_cost end), 4) as inventory_value,
  case
    when sum(case when c.movement_type = 'dispatch' then c.quantity else -c.quantity end) > 0
    then round(
      sum(case when c.movement_type = 'dispatch' then c.total_cost else -c.total_cost end)
      / sum(case when c.movement_type = 'dispatch' then c.quantity else -c.quantity end), 6
    )
    else 0
  end as average_unit_cost,
  sum(case when c.movement_type = 'dispatch' then c.quantity else 0 end) as total_dispatched,
  sum(case when c.movement_type = 'receipt' then c.quantity else 0 end) as total_returned,
  round(sum(case when c.movement_type = 'receipt' then c.rejected_quantity * c.unit_cost else 0 end), 4) as rejected_value,
  max(c.transaction_date) as last_movement_date,
  count(*)::bigint as movement_count,
  case
    when sum(case when c.movement_type = 'dispatch' then c.quantity else -c.quantity end) < 0 then 'negative'
    when sum(case when c.movement_type = 'dispatch' then c.quantity else -c.quantity end) = 0 then 'zero'
    when sum(case when c.movement_type = 'dispatch' then c.total_cost else -c.total_cost end) <= 0 then 'unvalued'
    else 'valued'
  end as valuation_status
from public.subcontract_operation_custody_transactions c
join public.subcontract_jobs j on j.id = c.subcontract_job_id
join public.production_operations op on op.id = c.production_operation_id
join public.parties party on party.id = case when c.movement_type = 'dispatch' then c.destination_party_id else c.source_party_id end
join public.products p on p.id = c.product_id
join public.organizations o on o.id = c.organization_id
left join public.product_variants pv on pv.id = c.variant_id
where (c.movement_type = 'dispatch' and c.destination_party_id is not null)
   or (c.movement_type = 'receipt' and c.source_party_id is not null)
group by
  c.organization_id, c.branch_id, c.subcontract_job_id, j.job_number,
  c.production_operation_id, op.operation_code, op.name_ar, op.name_en,
  case when c.movement_type = 'dispatch' then c.destination_party_id else c.source_party_id end,
  party.party_code, party.name_ar, party.name_en, c.product_id, p.sku,
  p.name_ar, p.name_en, c.variant_id, pv.size_code, pv.color_code, o.base_currency;

revoke all on public.subcontractor_custody_valuation from anon;
grant select on public.subcontractor_custody_valuation to authenticated;

comment on view public.subcontractor_custody_valuation is
'Weighted-average carrying value of products currently held by external subcontractors, derived from dispatch and receipt custody transactions. Amounts are in the organization base currency.';
