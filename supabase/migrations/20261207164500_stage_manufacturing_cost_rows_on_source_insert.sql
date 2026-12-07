create or replace function private.stage_manager_manufacturing_cost_source_row()
returns trigger
language plpgsql
security definer
set search_path = public, private, pg_temp
as $function$
begin
  if new.document_type = 'purchase_invoice'
     and new.document_subtype = 'manager-api2-line'
     and coalesce(trim(new.raw_cells->>'account'),'') in ('مصروفات التصنيع لدى الغير','نثريات انتاج') then
    insert into private.manager_import_manufacturing_costs(
      batch_id,source_row_number,source_invoice_reference,source_invoice_date,
      source_supplier_name,source_account,source_description,source_quantity,
      source_unit_price,source_amount,currency_code,review_status,review_note
    ) values (
      new.batch_id,new.source_row_number,
      nullif(trim(new.raw_cells->>'reference'),''),
      nullif(new.raw_cells->>'issueDate','')::date,
      nullif(trim(new.raw_cells->>'supplier'),''),
      trim(new.raw_cells->>'account'),
      coalesce(nullif(trim(new.raw_cells->>'item'),''),nullif(trim(new.raw_cells->>'description'),''),trim(new.raw_cells->>'account')),
      nullif(trim(new.raw_cells->>'qty'),'')::numeric,
      nullif(new.raw_cells->'unitPrice'->>'value','')::numeric,
      (new.raw_cells->'amount'->>'value')::numeric,
      case when new.raw_cells->'amount'->>'currency'='001' then 'EGP'
           else coalesce(new.raw_cells->'amount'->>'currency','EGP') end,
      'pending_review',
      'معلق: يلزم تحديد أمر التعهيد أو مرحلة التشغيل الصحيحة قبل تحميل التكلفة'
    )
    on conflict(batch_id,source_row_number) do nothing;
  end if;
  return new;
end;
$function$;

drop trigger if exists manager_import_stage_manufacturing_cost on private.manager_import_source_rows;
create trigger manager_import_stage_manufacturing_cost
after insert on private.manager_import_source_rows
for each row execute function private.stage_manager_manufacturing_cost_source_row();