begin;

alter table private.manager_inventory_snapshot_staging
  add column if not exists warehouse_id uuid references public.warehouses(id);

do $$
declare
  v_missing_warehouse integer;
  v_open_jobs integer;
  v_bad_open_jobs integer;
  v_receipts integer;
  v_movements integer;
  v_costs integer;
  v_open_stock_rows integer;
begin
  select count(*) into v_missing_warehouse
  from private.manager_inventory_snapshot_staging s
  join public.products p on p.id = s.product_id
  where s.import_batch = 'manager-inventory-snapshot-20261207'
    and (p.default_warehouse_id is null or not exists (
      select 1 from public.warehouses w
      where w.id = p.default_warehouse_id and w.is_active
    ));
  if v_missing_warehouse <> 0 then
    raise exception 'Cannot assign default warehouses to % staged inventory rows', v_missing_warehouse;
  end if;

  select count(*) into v_open_stock_rows
  from private.manager_inventory_snapshot_staging s
  join public.products p on p.id = s.product_id
  where s.import_batch = 'manager-inventory-snapshot-20261207'
    and p.name_ar in ('جاكت وتر بروف Tommy','جاكت وتربروف Armani','جاكت وتربروف Lacoste')
    and (
      (p.name_ar = 'جاكت وتر بروف Tommy' and s.quantity_on_hand = 374)
      or (p.name_ar = 'جاكت وتربروف Armani' and s.quantity_on_hand = 320)
      or (p.name_ar = 'جاكت وتربروف Lacoste' and s.quantity_on_hand = 481)
    );
  if v_open_stock_rows <> 3 then
    raise exception 'Expected exactly 3 unadjusted finished-goods snapshot rows for the open subcontract jobs; found %', v_open_stock_rows;
  end if;

  select count(*) into v_open_jobs
  from public.subcontract_jobs j
  join public.products p on p.id = j.product_id
  join private.manager_legacy_production_order_conversion m on m.subcontract_job_id = j.id
  where m.legacy_planned_start = date '2026-11-18'
    and p.name_ar in ('جاكت وتر بروف Tommy','جاكت وتربروف Armani','جاكت وتربروف Lacoste')
    and (
      (p.name_ar = 'جاكت وتر بروف Tommy' and j.planned_quantity = 360)
      or (p.name_ar = 'جاكت وتربروف Armani' and j.planned_quantity = 320)
      or (p.name_ar = 'جاكت وتربروف Lacoste' and j.planned_quantity = 480)
    );
  if v_open_jobs <> 3 then
    raise exception 'Expected exactly 3 November 18 subcontract jobs; found %', v_open_jobs;
  end if;

  select count(*) into v_bad_open_jobs
  from public.subcontract_jobs j
  join public.products p on p.id = j.product_id
  join private.manager_legacy_production_order_conversion m on m.subcontract_job_id = j.id
  where m.legacy_planned_start = date '2026-11-18'
    and p.name_ar in ('جاكت وتر بروف Tommy','جاكت وتربروف Armani','جاكت وتربروف Lacoste')
    and (j.status <> 'completed' or j.received_quantity <> j.planned_quantity);
  if v_bad_open_jobs <> 0 then
    raise exception 'Open subcontract jobs have unexpected status/accepted quantities';
  end if;

  select count(*) into v_receipts
  from public.subcontract_job_receipts r
  join public.subcontract_jobs j on j.id = r.subcontract_job_id
  join private.manager_legacy_production_order_conversion m on m.subcontract_job_id = j.id
  where m.legacy_planned_start = date '2026-11-18';
  select count(*) into v_movements
  from public.stock_movements sm
  join public.subcontract_jobs j on j.id = sm.subcontract_job_id
  join private.manager_legacy_production_order_conversion m on m.subcontract_job_id = j.id
  where m.legacy_planned_start = date '2026-11-18';
  select count(*) into v_costs
  from public.subcontract_job_costs c
  join public.subcontract_jobs j on j.id = c.subcontract_job_id
  join private.manager_legacy_production_order_conversion m on m.subcontract_job_id = j.id
  where m.legacy_planned_start = date '2026-11-18';
  if v_receipts + v_movements + v_costs <> 0 then
    raise exception 'Refusing to reopen jobs with existing receipts/movements/costs: receipts %, movements %, costs %', v_receipts, v_movements, v_costs;
  end if;
end $$;

update private.manager_inventory_snapshot_staging s
set warehouse_id = p.default_warehouse_id,
    snapshot_date = date '2026-12-06',
    source_file = 'Items Details.xlsx',
    status = 'ready_for_opening_balance',
    review_note = case
      when p.name_ar = 'سوستة' then 'رصيد سالب -920 كما في المصدر؛ بناءً على تأكيد المستخدم توجد فاتورة مشتريات لم تُسجل بعد؛ لا تسوية ولا إخفاء للعجز.'
      when p.name_ar = 'جاكت وتر بروف Tommy' then 'تم استبعاد 360 قطعة لأمر تعهيد مفتوح تحت التصنيع؛ المتبقي بالمخزن 14 قطعة.'
      when p.name_ar = 'جاكت وتربروف Armani' then 'تم استبعاد 320 قطعة لأمر تعهيد مفتوح تحت التصنيع؛ المتبقي بالمخزن صفر.'
      when p.name_ar = 'جاكت وتربروف Lacoste' then 'تم استبعاد 480 قطعة لأمر تعهيد مفتوح تحت التصنيع؛ المتبقي بالمخزن قطعة واحدة.'
      else 'لقطة رصيد بتاريخ 06/12/2026؛ المخزن محدد من المخزن الافتراضي للصنف في البرنامج.'
    end
from public.products p
where p.id = s.product_id
  and s.import_batch = 'manager-inventory-snapshot-20261207';

update private.manager_inventory_snapshot_staging s
set quantity_on_hand = case p.name_ar
      when 'جاكت وتر بروف Tommy' then 14
      when 'جاكت وتربروف Armani' then 0
      when 'جاكت وتربروف Lacoste' then 1
      else s.quantity_on_hand
    end,
    quantity_owned = case p.name_ar
      when 'جاكت وتر بروف Tommy' then 14
      when 'جاكت وتربروف Armani' then 0
      when 'جاكت وتربروف Lacoste' then 1
      else s.quantity_owned
    end,
    total_cost = case p.name_ar
      when 'جاكت وتر بروف Tommy' then round(s.total_cost * 14 / 374, 2)
      when 'جاكت وتربروف Armani' then 0
      when 'جاكت وتربروف Lacoste' then round(s.total_cost * 1 / 481, 2)
      else s.total_cost
    end,
    source_unit_name = case
      when p.name_ar in ('جاكت وتربروف Armani','جاكت وتربروف Lacoste') then 'قطعة'
      else s.source_unit_name
    end
from public.products p
where p.id = s.product_id
  and s.import_batch = 'manager-inventory-snapshot-20261207'
  and p.name_ar in ('جاكت وتر بروف Tommy','جاكت وتربروف Armani','جاكت وتربروف Lacoste');

update public.products
set base_unit = 'PCS'
where name_ar in ('جاكت وتربروف Armani','جاكت وتربروف Lacoste','سويتشيرت ميلتون')
  and base_unit is distinct from 'PCS';

update public.subcontract_jobs j
set received_quantity = 0,
    status = 'in_progress'
from public.products p,
     private.manager_legacy_production_order_conversion m
where p.id = j.product_id
  and m.subcontract_job_id = j.id
  and m.legacy_planned_start = date '2026-11-18'
  and p.name_ar in ('جاكت وتر بروف Tommy','جاكت وتربروف Armani','جاكت وتربروف Lacoste');

update private.manager_legacy_production_order_conversion m
set conversion_note = concat_ws(E'\\n', nullif(m.conversion_note, ''),
  'تأكيد المستخدم بتاريخ 07/12/2026: الأمر ما زال مفتوحًا وتحت التصنيع رغم أن حالة تصدير المصدر Complete؛ لم يتم استلام المنتج التام، والمقبول الحالي صفر، والتكاليف ستضاف لاحقًا.')
where exists (
  select 1 from public.subcontract_jobs j
  join public.products p on p.id = j.product_id
  where j.id = m.subcontract_job_id
    and p.name_ar in ('جاكت وتر بروف Tommy','جاكت وتربروف Armani','جاكت وتربروف Lacoste')
    and j.status = 'in_progress'
    and j.received_quantity = 0
);

commit;