-- Roll job costs forward into the next external stage without creating a
-- negative contractor-custody balance when service costs are added on receipt.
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
  v_unit_cost numeric := 0;
begin
  if new.movement_type = 'dispatch' then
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

    if v_planned_quantity > 0 and (v_material_value + v_job_cost_value) > 0 then
      -- Use accumulated job cost per planned output unit for every stage,
      -- including costs added by previously completed external operations.
      v_unit_cost := (v_material_value + v_job_cost_value) / v_planned_quantity;
    elsif new.source_warehouse_id is not null then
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
        v_unit_cost := v_open_value / v_open_quantity;
      else
        select
          coalesce(sum(quantity_in - quantity_out), 0),
          coalesce(sum((quantity_in - quantity_out) * unit_cost), 0)
        into v_open_quantity, v_open_value
        from public.stock_movements
        where warehouse_id = new.source_warehouse_id
          and product_id = new.product_id
          and variant_id is not distinct from new.variant_id;
        if v_open_quantity > 0 then
          v_unit_cost := v_open_value / v_open_quantity;
        end if;
      end if;
    end if;
  elsif new.movement_type = 'receipt' then
    -- A receipt removes the original carrying value from the contractor.
    -- Newly incurred service cost remains in subcontract_job_costs and is
    -- rolled into the next dispatch's unit cost above.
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
      v_unit_cost := v_open_value / v_open_quantity;
    end if;
  end if;

  new.unit_cost := round(greatest(0, coalesce(v_unit_cost, 0)), 6);
  new.total_cost := round(new.quantity * new.unit_cost, 4);
  return new;
end;
$function$;
