create table if not exists private.manager_legacy_production_order_conversion (
  legacy_production_order_id uuid primary key,
  subcontract_job_id uuid not null unique references public.subcontract_jobs(id) on delete restrict,
  legacy_order_number text not null,
  legacy_planned_start date,
  legacy_planned_end date,
  legacy_planned_quantity numeric not null,
  legacy_product_id uuid not null,
  converted_at timestamptz not null default now(),
  conversion_note text not null default 'Converted from legacy Manager production order; treated as subcontracting by user instruction.'
);

alter table private.manager_legacy_production_order_conversion enable row level security;
revoke all on private.manager_legacy_production_order_conversion from public, anon, authenticated;

do $$
declare
  v_count integer;
  v_ms_factory uuid := '74e78ea6-6cbe-4a60-84da-cdc65dc63e02';
  v_org uuid := '23de778d-b852-42d5-9403-da2b56849425';
begin
  select count(*) into v_count from public.production_orders;
  if v_count <> 28 then
    raise exception 'Expected 28 legacy production orders, found %; conversion aborted', v_count;
  end if;

  if exists (
    select 1 from public.production_orders po
    left join public.products p on p.id=po.product_id
    where po.organization_id <> v_org
       or p.id is null or not p.is_active or p.product_kind <> 'finished_good'
  ) then
    raise exception 'Legacy order product/organization validation failed; conversion aborted';
  end if;

  if not exists (
    select 1 from public.parties
    where id=v_ms_factory and organization_id=v_org and is_active
      and party_kind in ('subcontractor','supplier','both')
  ) then
    raise exception 'MS Factory party validation failed; conversion aborted';
  end if;

  if exists (select 1 from public.production_cost_entries)
     or exists (select 1 from public.production_material_transactions)
     or exists (select 1 from public.production_operations where production_order_id is not null)
     or exists (select 1 from public.production_order_materials)
     or exists (select 1 from public.production_receipts)
     or exists (select 1 from public.stock_movements where production_order_id is not null)
     or exists (select 1 from private.manager_import_manufacturing_costs where production_order_id is not null) then
    raise exception 'Legacy production orders have dependent transactions; conversion aborted';
  end if;

  if exists (select 1 from public.subcontract_jobs) then
    raise exception 'Subcontract jobs already exist; duplicate conversion is not allowed';
  end if;

  insert into public.subcontract_jobs (
    organization_id, branch_id, job_number, subcontractor_id, product_id,
    planned_quantity, status, expected_return_date, variant_id
  )
  select po.organization_id, po.branch_id, po.order_number, v_ms_factory,
         po.product_id, po.planned_quantity, 'draft', po.planned_end, po.variant_id
  from public.production_orders po
  order by po.order_number;

  insert into private.manager_legacy_production_order_conversion (
    legacy_production_order_id, subcontract_job_id, legacy_order_number,
    legacy_planned_start, legacy_planned_end, legacy_planned_quantity, legacy_product_id
  )
  select po.id, sj.id, po.order_number, po.planned_start, po.planned_end,
         po.planned_quantity, po.product_id
  from public.production_orders po
  join public.subcontract_jobs sj
    on sj.branch_id=po.branch_id and sj.job_number=po.order_number;

  if (select count(*) from private.manager_legacy_production_order_conversion) <> 28 then
    raise exception 'Conversion mapping count mismatch; transaction rolled back';
  end if;

  delete from public.production_orders;
  if exists (select 1 from public.production_orders) then
    raise exception 'Legacy production order cleanup failed';
  end if;
end $$;
