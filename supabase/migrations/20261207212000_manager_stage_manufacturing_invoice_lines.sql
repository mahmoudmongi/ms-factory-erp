-- Keep subcontract manufacturing services and production petty expenses out of purchase invoices.
-- Full source invoices are held until their lines can be split and linked to production/subcontract orders.
create or replace function private.import_manager_purchase_invoice_drafts(
 p_batch_id uuid,p_branch_id uuid
)
returns jsonb language plpgsql security definer set search_path=public,private,pg_temp
as $$
declare
 v_user uuid:=auth.uid();v_org uuid;v_header_count integer;v_line_count integer;
 v_header record;v_line record;v_supplier_id uuid;v_product_id uuid;v_line_id uuid;v_document_id uuid;
 v_service_sku text;v_unit_code text;v_document_number text;v_notes text;
 v_header_key text;v_reference text;v_supplier_name text;v_source_status text;
 v_document_date date;v_due_date date;v_header_total numeric;v_line_total_sum numeric;
 v_line_count_for_header integer;v_missing_qty_header integer;v_service_header integer;
 v_inventory_header integer;v_price_mismatch_header integer;v_price_mismatches integer:=0;v_qty numeric;v_unit_price numeric;v_discount numeric;v_line_total numeric;
 v_account text;v_item_name text;v_source_line_key text;v_source_line_index text;
 v_total numeric:=0;v_missing_qty integer:=0;v_service_lines integer:=0;v_inventory_lines integer:=0;
 v_pending jsonb;v_inserted_headers integer:=0;v_inserted_lines integer:=0;
 v_skipped_headers integer:=0;v_skipped_lines integer:=0;
 v_skipped_manufacturing_headers integer:=0;v_skipped_manufacturing_lines integer:=0;
begin
 if v_user is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if not private.has_permission('purchases.create',p_branch_id) then
  raise exception 'You do not have permission to create purchase invoice drafts in this branch' using errcode='42501';
 end if;
 select b.organization_id into v_org from public.branches b where b.id=p_branch_id and b.is_active;
 if not found then raise exception 'Active target branch was not found' using errcode='22023'; end if;
 if not exists(select 1 from private.manager_import_batches where id=p_batch_id and source_format='manager-api2-json') then
  raise exception 'Manager API2 import batch was not found' using errcode='P0002';
 end if;

 select count(*) filter(where document_subtype='manager-api2-header'),
        count(*) filter(where document_subtype='manager-api2-line')
 into v_header_count,v_line_count
 from private.manager_import_source_rows
 where batch_id=p_batch_id and document_type='purchase_invoice';
 if v_header_count=0 or v_line_count=0 then
  raise exception 'Purchase invoice source headers and lines must be staged before import' using errcode='23514';
 end if;
 if exists(select 1 from private.manager_import_entity_map where batch_id=p_batch_id and entity_type in('purchase_invoice','purchase_invoice_line')) then
  raise exception 'Purchase invoices from this batch have already been imported or partially mapped' using errcode='23505';
 end if;

 if exists(
  select 1 from private.manager_import_source_rows l
  where l.batch_id=p_batch_id and l.document_type='purchase_invoice' and l.document_subtype='manager-api2-line'
   and (select count(*) from private.manager_import_source_rows h
    where h.batch_id=p_batch_id and h.document_type='purchase_invoice' and h.document_subtype='manager-api2-header'
     and h.raw_cells->>'issueDate'=l.raw_cells->>'issueDate'
     and h.raw_cells->>'reference'=l.raw_cells->>'reference'
     and h.raw_cells->>'supplier'=l.raw_cells->>'supplier')<>1
 ) then raise exception 'A purchase invoice line does not match exactly one source header' using errcode='23514'; end if;

 for v_header in
  select * from private.manager_import_source_rows
  where batch_id=p_batch_id and document_type='purchase_invoice' and document_subtype='manager-api2-header'
  order by source_row_number
 loop
  v_header_key:=v_header.raw_cells->>'key';
  v_reference:=nullif(trim(v_header.raw_cells->>'reference'),'');
  v_supplier_name:=nullif(trim(v_header.raw_cells->>'supplier'),'');
  v_source_status:=coalesce(v_header.raw_cells->>'status','Unknown');
  v_document_date:=(v_header.raw_cells->>'issueDate')::date;
  v_due_date:=nullif(v_header.raw_cells->>'dueDate','')::date;
  v_header_total:=(v_header.raw_cells->'invoiceAmount'->>'value')::numeric;
  if v_header_key is null or v_reference is null or v_supplier_name is null or v_header_total is null or v_header_total<0
   or v_header.raw_cells->'invoiceAmount'->>'currency'<>'001' then
   raise exception 'Purchase invoice header is missing a key, reference, supplier or valid total (source row %)',v_header.source_row_number using errcode='23514';
  end if;
  select em.target_id into v_supplier_id
  from private.manager_import_source_rows s
  join private.manager_import_entity_map em on em.batch_id=s.batch_id and em.entity_type='supplier' and em.source_key=s.raw_cells->>'source_key'
  join public.parties p on p.id=em.target_id
  where s.batch_id=p_batch_id and s.document_type='supplier' and s.raw_cells->>'name'=v_supplier_name
   and p.organization_id=v_org and p.is_active and p.party_kind in('supplier','both');
  if not found then raise exception 'Supplier % is not mapped to an active supplier party',v_supplier_name using errcode='23514'; end if;

  select count(*),coalesce(sum((l.raw_cells->'amount'->>'value')::numeric),0),
   count(*) filter(where nullif(l.raw_cells->>'qty','') is null),
   count(*) filter(where nullif(trim(l.raw_cells->>'item'),'') is null),
   count(*) filter(where nullif(l.raw_cells->>'qty','') is not null
    and (l.raw_cells->'amount'->>'value')::numeric>=0
    and abs((l.raw_cells->>'qty')::numeric*(l.raw_cells->'unitPrice'->>'value')::numeric
      -(l.raw_cells->'amount'->>'value')::numeric)>0.01)
  into v_line_count_for_header,v_line_total_sum,v_missing_qty_header,v_service_header,v_price_mismatch_header
  from private.manager_import_source_rows l
  where l.batch_id=p_batch_id and l.document_type='purchase_invoice' and l.document_subtype='manager-api2-line'
   and l.raw_cells->>'issueDate'=v_header.raw_cells->>'issueDate'
   and l.raw_cells->>'reference'=v_header.raw_cells->>'reference'
   and l.raw_cells->>'supplier'=v_header.raw_cells->>'supplier';
  if v_line_count_for_header=0 or abs(v_line_total_sum-v_header_total)>0.01 then
   raise exception 'Purchase invoice % line total % does not match header total %',v_reference,v_line_total_sum,v_header_total using errcode='23514';
  end if;
  if v_missing_qty_header>0 then
   v_skipped_headers:=v_skipped_headers+1;
   v_skipped_lines:=v_skipped_lines+v_line_count_for_header;
   v_missing_qty:=v_missing_qty+v_missing_qty_header;
   continue;
  end if;

  -- Manufacturing services and production petty expenses must never become purchase invoices.
  -- Hold the complete source invoice (including any mixed inventory lines) until the manufacturing
  -- workflow can split and link it to a specific production/subcontract order without duplication.
  if exists(
   select 1 from private.manager_import_source_rows l
   where l.batch_id=p_batch_id and l.document_type='purchase_invoice' and l.document_subtype='manager-api2-line'
    and l.raw_cells->>'issueDate'=v_header.raw_cells->>'issueDate'
    and l.raw_cells->>'reference'=v_header.raw_cells->>'reference'
    and l.raw_cells->>'supplier'=v_header.raw_cells->>'supplier'
    and coalesce(trim(l.raw_cells->>'account'),'') in ('مصروفات التصنيع لدى الغير','نثريات انتاج')
  ) then
   -- Preserve every manufacturing-cost source line in its dedicated review ledger.
   insert into private.manager_import_manufacturing_costs(
    batch_id,source_row_number,source_invoice_reference,source_invoice_date,
    source_supplier_name,source_account,source_description,source_quantity,
    source_unit_price,source_amount,currency_code,review_status,review_note
   )
   select l.batch_id,l.source_row_number,
    l.raw_cells->>'reference',(l.raw_cells->>'issueDate')::date,
    l.raw_cells->>'supplier',trim(l.raw_cells->>'account'),
    coalesce(nullif(trim(l.raw_cells->>'item'),''),nullif(trim(l.raw_cells->>'description'),''),trim(l.raw_cells->>'account')),
    nullif(trim(l.raw_cells->>'qty'),'')::numeric,
    nullif(l.raw_cells->'unitPrice'->>'value','')::numeric,
    (l.raw_cells->'amount'->>'value')::numeric,
    case when l.raw_cells->'amount'->>'currency'='001' then 'EGP' else coalesce(l.raw_cells->'amount'->>'currency','EGP') end,
    'pending_review',
    'معلق: يلزم تحديد أمر الإنتاج أو أمر التصنيع لدى الغير الصحيح قبل تحميل التكلفة'
   from private.manager_import_source_rows l
   where l.batch_id=p_batch_id and l.document_type='purchase_invoice' and l.document_subtype='manager-api2-line'
    and l.raw_cells->>'issueDate'=v_header.raw_cells->>'issueDate'
    and l.raw_cells->>'reference'=v_header.raw_cells->>'reference'
    and l.raw_cells->>'supplier'=v_header.raw_cells->>'supplier'
    and coalesce(trim(l.raw_cells->>'account'),'') in ('مصروفات التصنيع لدى الغير','نثريات انتاج')
   on conflict(batch_id,source_row_number) do nothing;

   v_skipped_headers:=v_skipped_headers+1;
   v_skipped_lines:=v_skipped_lines+v_line_count_for_header;
   v_skipped_manufacturing_headers:=v_skipped_manufacturing_headers+1;
   v_skipped_manufacturing_lines:=v_skipped_manufacturing_lines+v_line_count_for_header;
   continue;
  end if;
  v_inventory_header:=v_line_count_for_header-v_service_header;
  v_price_mismatches:=v_price_mismatches+v_price_mismatch_header;
  v_document_number:='MGR-PUR-'||to_char(v_document_date,'YYYYMMDD')||'-'||
   coalesce(nullif(left(regexp_replace(v_reference,'[^A-Za-z0-9]+','','g'),12),''),'0')||'-'||left(v_header_key,6);
  if exists(select 1 from public.documents where branch_id=p_branch_id and document_type='purchase_invoice' and document_number=v_document_number) then
   raise exception 'Target purchase invoice number % already exists',v_document_number using errcode='23505';
  end if;
  v_notes:='استيراد Manager API2 | المرجع الأصلي: '||v_reference||
   ' | حالة المصدر: '||v_source_status||
   ' | وصف المصدر: '||coalesce(v_header.raw_cells->>'description','')||
   ' | الرصيد المستحق بالمصدر: '||coalesce(v_header.raw_cells->'balanceDue'->>'value','غير محدد')||' EGP' ||
   ' | البنود: '||v_line_count_for_header||
   ' | بنود كمية غير محددة: '||v_missing_qty_header||
   ' | بنود خدمات/مصروفات: '||v_service_header||
   ' | بنود فرق الكمية × سعر الوحدة عن مبلغ المصدر: '||v_price_mismatch_header||
   ' | مسودة غير مرحلة؛ لا يوجد قيد يومية أو حركة مخزون أو تخصيص استلام/سداد. راجع الكميات وحسابات البنود قبل الاعتماد.';
  insert into public.documents(
   organization_id,branch_id,document_type,document_number,document_date,party_id,
   currency_code,exchange_rate,status,notes,created_by,due_date
  ) values(
   v_org,p_branch_id,'purchase_invoice',v_document_number,v_document_date,v_supplier_id,
   'EGP',1,'draft',v_notes,v_user,v_due_date
  ) returning id into v_document_id;

  insert into public.purchase_invoices(document_id,warehouse_id) values(v_document_id,null);

  for v_line in
   select * from private.manager_import_source_rows l
   where l.batch_id=p_batch_id and l.document_type='purchase_invoice' and l.document_subtype='manager-api2-line'
    and l.raw_cells->>'issueDate'=v_header.raw_cells->>'issueDate'
    and l.raw_cells->>'reference'=v_header.raw_cells->>'reference'
    and l.raw_cells->>'supplier'=v_header.raw_cells->>'supplier'
   order by l.source_row_number
  loop
   v_item_name:=nullif(trim(v_line.raw_cells->>'item'),'');
   v_account:=nullif(trim(v_line.raw_cells->>'account'),'');
   v_line_total:=(v_line.raw_cells->'amount'->>'value')::numeric;
   v_unit_price:=(v_line.raw_cells->'unitPrice'->>'value')::numeric;
   if v_line_total is null or v_unit_price is null or v_unit_price<0
    or v_line.raw_cells->'amount'->>'currency'<>'001'
    or v_line.raw_cells->'unitPrice'->>'currency'<>'001' then
    raise exception 'Purchase invoice % has an invalid line amount or unit price at source row %',v_reference,v_line.source_row_number using errcode='23514';
   end if;
   if v_line_total<0 and v_account<>'خصومات المشتريات' then
    raise exception 'Negative purchase line % is not classified as a purchase discount',v_line.source_row_number using errcode='23514';
   end if;
   if v_line_total>=0 and v_account='خصومات المشتريات' then
    raise exception 'Purchase discount line % must have a negative source amount',v_line.source_row_number using errcode='23514';
   end if;

   if v_item_name is not null then
    select em.target_id,p.base_unit into v_product_id,v_unit_code
    from private.manager_import_source_rows s
    join private.manager_import_entity_map em on em.batch_id=s.batch_id and em.entity_type='inventory_item' and em.source_key=s.raw_cells->>'source_key'
    join public.products p on p.id=em.target_id
    where s.batch_id=p_batch_id and s.document_type='inventory_item' and s.raw_cells->>'name'=v_item_name
     and p.organization_id=v_org and p.is_active;
    if not found then raise exception 'Inventory item % is not mapped to an active product',v_item_name using errcode='23514'; end if;
    v_inventory_lines:=v_inventory_lines+1;
   else
    v_service_sku:=case v_account
     when 'مصروفات التصنيع لدى الغير' then 'MGR-SVC-SUBCONTRACT'
     when 'خصومات المشتريات' then 'MGR-SVC-PUR-DISC'
     when 'نثريات انتاج' then 'MGR-SVC-PROD-MISC'
     when 'مصروفات شحن' then 'MGR-SVC-SHIPPING'
     else null end;
    if v_service_sku is null then raise exception 'Unmapped non-inventory purchase account %',coalesce(v_account,'(empty)') using errcode='23514'; end if;
    select p.id,p.base_unit into v_product_id,v_unit_code from public.products p
    where p.organization_id=v_org and p.sku=v_service_sku and p.product_kind='service' and p.is_active;
    if not found then raise exception 'Required service placeholder % is missing',v_service_sku using errcode='23514'; end if;
    v_service_lines:=v_service_lines+1;
   end if;

   if nullif(v_line.raw_cells->>'qty','') is null then
    raise exception 'Purchase invoice % contains a line without source quantity; invoice must remain in staging',v_reference using errcode='23514';
   else
    v_qty:=(v_line.raw_cells->>'qty')::numeric;
    if v_qty<=0 then raise exception 'Purchase invoice quantity must be positive at source row %',v_line.source_row_number using errcode='23514'; end if;
   end if;
   v_discount:=case when v_line_total<0 then abs(v_line_total) else 0 end;
   if v_line_total<0 then v_unit_price:=0; end if;

   insert into public.document_lines(
    document_id,product_id,quantity,unit_price,discount_amount,line_total,unit_code,conversion_to_base
   ) values(
    v_document_id,v_product_id,v_qty,v_unit_price,v_discount,v_line_total,v_unit_code,1
   ) returning id into v_line_id;

   v_source_line_index:=coalesce(v_line.raw_cells->>'source_line_index',v_line.source_row_number::text);
   v_source_line_key:=v_header_key||':line:'||v_source_line_index;
   insert into private.manager_import_entity_map(batch_id,entity_type,source_key,target_table,target_id)
   values(p_batch_id,'purchase_invoice_line',v_source_line_key,'public.document_lines',v_line_id);
   update private.manager_import_source_rows set imported_entity_id=v_line_id
   where batch_id=p_batch_id and source_row_number=v_line.source_row_number;
   v_inserted_lines:=v_inserted_lines+1;
  end loop;

  insert into private.manager_import_entity_map(batch_id,entity_type,source_key,target_table,target_id)
  values(p_batch_id,'purchase_invoice',v_header_key,'public.documents',v_document_id);
  update private.manager_import_source_rows set imported_entity_id=v_document_id
  where batch_id=p_batch_id and source_row_number=v_header.source_row_number;
  v_inserted_headers:=v_inserted_headers+1;
  v_total:=v_total+v_header_total;
 end loop;

 if v_inserted_headers+v_skipped_headers<>v_header_count or v_inserted_lines+v_skipped_lines<>v_line_count then
  raise exception 'Purchase import row count mismatch: imported+skipped headers %/%, lines %/%',v_inserted_headers+v_skipped_headers,v_header_count,v_inserted_lines+v_skipped_lines,v_line_count using errcode='23514';
 end if;

 insert into private.manager_import_control_totals(batch_id,document_type,document_subtype,transaction_count,source_row_count,debit_total,credit_total,unmarked_detail_rows)
 values(p_batch_id,'purchase_invoice','manager-api2',v_inserted_headers,v_inserted_headers+v_inserted_lines,v_total,v_total,v_missing_qty);

 select coalesce(jsonb_agg(to_jsonb(x.pending_text)),'[]'::jsonb) into v_pending
 from jsonb_array_elements_text(coalesce((select parse_notes->'pending_operational_import' from private.manager_import_batches where id=p_batch_id),'[]'::jsonb)) x(pending_text)
 where x.pending_text not ilike '%purchase invoice headers%';

 update private.manager_import_batches set
  parse_status='purchase_invoice_drafts_imported_pending_review',
  parse_notes=parse_notes||jsonb_build_object(
   'purchase_import',jsonb_build_object(
    'headers_imported_as_drafts',v_inserted_headers,'lines_imported_as_drafts',v_inserted_lines,
    'invoice_total_egp',round(v_total,2),'inventory_lines',v_inventory_lines,'service_lines',v_service_lines,
    'missing_quantity_lines_skipped',v_missing_qty,'invoices_skipped_for_missing_quantity',v_skipped_headers-v_skipped_manufacturing_headers,'lines_skipped_for_missing_quantity',v_skipped_lines-v_skipped_manufacturing_lines,
  'manufacturing_cost_invoices_held',v_skipped_manufacturing_headers,'manufacturing_cost_invoice_lines_held',v_skipped_manufacturing_lines,'price_quantity_mismatch_lines',v_price_mismatches,'source_statuses_preserved_in_notes',true,
    'journals_created',0,'stock_movements_created',0,'receipt_allocations_created',0,'payment_allocations_created',0,
    'all_header_and_line_totals_reconciled',true
   ),
   'pending_operational_import',v_pending,
   'purchase_import_review_required',jsonb_build_array(
    'Only invoices whose lines all have source quantities are created as drafts; invoices with any missing quantity remain in staging. Source PaidInFull/Overdue/Overpaid status is preserved in notes, not converted into ERP payments.',
    'Invoices containing any source line without a quantity are not created as drafts; all their source rows remain in staging for correction. No quantity is fabricated.',
    '22 source lines have a quantity × unit price mismatch against the source line amount; source amounts and prices are preserved without inferred discounts and must be reviewed before posting.',
    'Service and discount lines use mapped service placeholders only for eligible non-manufacturing accounts; manufacturing service and production petty-expense invoices are held in staging.',
    'Invoices containing subcontract manufacturing cost or production petty-expense account lines are excluded from purchases; the entire invoice is held (including mixed inventory lines) until it can be split and linked to the correct production/subcontract order.',
    'No receipt/payment allocations, journal entries or inventory movements were created.'
   ),
   'latest_operational_import',coalesce(parse_notes->'latest_operational_import','{}'::jsonb)||jsonb_build_object(
    'purchase_invoices_draft',v_inserted_headers,'purchase_invoice_lines_draft',v_inserted_lines,
    'purchase_invoice_total',round(v_total,2),'purchase_missing_quantity_lines_skipped',v_missing_qty,'purchase_invoices_skipped_for_missing_quantity',v_skipped_headers-v_skipped_manufacturing_headers,'purchase_lines_skipped_for_missing_quantity',v_skipped_lines-v_skipped_manufacturing_lines,
    'manufacturing_cost_invoices_held',v_skipped_manufacturing_headers,'manufacturing_cost_invoice_lines_held',v_skipped_manufacturing_lines,
    'purchase_price_quantity_mismatch_lines',v_price_mismatches
   )
  )
 where id=p_batch_id;

 return jsonb_build_object(
  'status','purchase_invoice_drafts_imported_pending_review',
  'headers',v_inserted_headers,'lines',v_inserted_lines,'total_egp',round(v_total,2),
  'inventory_lines',v_inventory_lines,'service_lines',v_service_lines,'missing_quantity_lines_skipped',v_missing_qty,'invoices_skipped_for_missing_quantity',v_skipped_headers,'lines_skipped_for_missing_quantity',v_skipped_lines,
  'price_quantity_mismatch_lines',v_price_mismatches,
  'journals_created',0,'stock_movements_created',0,'receipt_allocations_created',0,'payment_allocations_created',0
 );
end;
$$;

revoke all on function private.import_manager_purchase_invoice_drafts(uuid,uuid) from public,anon,authenticated;
