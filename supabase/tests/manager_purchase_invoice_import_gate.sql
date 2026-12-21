-- Synthetic, rollback-only gate for Manager purchase invoice draft import.
-- Run only against the isolated Test/QA project. No real Manager batch is used.
begin;
do $qa$
declare
 v_batch uuid:=gen_random_uuid();
 v_user uuid;v_branch uuid;v_org uuid;
 v_supplier_id uuid;v_product_id uuid;v_service_id uuid;
 v_supplier_name text:='QA Manager Import Supplier';
 v_item_name text:='QA Manager Import Item';
 v_header_key text:='00000000-0000-4000-8000-000000000001';
 v_missing_header_key text:='00000000-0000-4000-8000-000000000002';
 v_doc_id uuid;v_result jsonb;v_journals_before integer;v_count integer;
begin
 select ur.user_id into v_user from public.user_roles ur
 join public.roles r on r.id=ur.role_id where r.code='super_admin' limit 1;
 select id,organization_id into v_branch,v_org from public.branches where code='MAIN' and is_active;
 if v_user is null or v_branch is null or v_org is null then
  raise exception 'Manager import QA user/branch prerequisites are missing';
 end if;
 perform set_config('request.jwt.claim.sub',v_user::text,true);
 insert into public.parties(organization_id,party_code,name_ar,party_kind)
 values(v_org,'QA-MGR-IMPORT-SUPPLIER',v_supplier_name,'supplier') returning id into v_supplier_id;
 insert into public.products(organization_id,sku,name_ar,product_kind,base_unit)
 values(v_org,'QA-MGR-IMPORT-ITEM',v_item_name,'raw_material','PCS') returning id into v_product_id;
 insert into public.products(organization_id,sku,name_ar,product_kind,base_unit)
 values(v_org,'MGR-SVC-SHIPPING','QA Manager Shipping','service','PCS') returning id into v_service_id;
 insert into private.manager_import_batches(
  id,source_filename,source_sha256,sheet_name,source_format,payload_encoding,
  source_row_count,source_column_count,transaction_group_count,imported_by
 ) values(v_batch,'qa-manager-import.json',repeat('a',64),'manager-api2',
  'manager-api2-json','identity',7,20,2,v_user);
 insert into private.manager_import_source_rows(batch_id,source_row_number,document_type,document_subtype,raw_cells)
 values
 (v_batch,1,'supplier','manager-api2-entity',jsonb_build_object('source_key','QA-SUPPLIER-001','name',v_supplier_name)),
 (v_batch,2,'inventory_item','manager-api2-entity',jsonb_build_object('source_key','QA-ITEM-001','name',v_item_name)),
 (v_batch,3,'purchase_invoice','manager-api2-header',
  jsonb_build_object('key',v_header_key,'issueDate','2026-12-01','dueDate','2026-12-31','reference','QA-IMPORT-001','supplier',v_supplier_name,'description','Synthetic import gate','invoiceAmount',jsonb_build_object('value',25,'currency','001'),'balanceDue',jsonb_build_object('value',25,'currency','001'),'status','Unpaid')),
 (v_batch,4,'purchase_invoice','manager-api2-line',
  jsonb_build_object('source_line_index',1,'issueDate','2026-12-01','reference','QA-IMPORT-001','supplier',v_supplier_name,'item',v_item_name,'account','Inventory on hand','qty',2,'unitPrice',jsonb_build_object('value',11,'currency','001'),'amount',jsonb_build_object('value',20,'currency','001'))),
 (v_batch,5,'purchase_invoice','manager-api2-line',
  jsonb_build_object('source_line_index',2,'issueDate','2026-12-01','reference','QA-IMPORT-001','supplier',v_supplier_name,'item',null,'account','مصروفات شحن','qty',1,'unitPrice',jsonb_build_object('value',5,'currency','001'),'amount',jsonb_build_object('value',5,'currency','001'))),
 (v_batch,6,'purchase_invoice','manager-api2-header',
  jsonb_build_object('key',v_missing_header_key,'issueDate','2026-12-02','dueDate','2026-12-31','reference','QA-IMPORT-002','supplier',v_supplier_name,'description','Missing quantity hold','invoiceAmount',jsonb_build_object('value',20,'currency','001'),'balanceDue',jsonb_build_object('value',20,'currency','001'),'status','Unpaid')),
 (v_batch,7,'purchase_invoice','manager-api2-line',
  jsonb_build_object('source_line_index',1,'issueDate','2026-12-02','reference','QA-IMPORT-002','supplier',v_supplier_name,'item',v_item_name,'account','Inventory on hand','qty',null,'unitPrice',jsonb_build_object('value',20,'currency','001'),'amount',jsonb_build_object('value',20,'currency','001')));
 insert into private.manager_import_entity_map(batch_id,entity_type,source_key,target_table,target_id)
 values(v_batch,'supplier','QA-SUPPLIER-001','public.parties',v_supplier_id),
       (v_batch,'inventory_item','QA-ITEM-001','public.products',v_product_id);
 select count(*) into v_journals_before from public.journals;
 v_result:=private.import_manager_purchase_invoice_drafts(v_batch,v_branch);
 if (v_result->>'headers')::integer<>1 or (v_result->>'lines')::integer<>2
  or (v_result->>'invoices_skipped_for_missing_quantity')::integer<>1
  or (v_result->>'lines_skipped_for_missing_quantity')::integer<>1
  or (v_result->>'missing_quantity_lines')::integer<>1
  or (v_result->>'total_egp')::numeric<>25
  or (v_result->>'inventory_lines')::integer<>1
  or (v_result->>'service_lines')::integer<>1
  or (v_result->>'price_quantity_mismatch_lines')::integer<>1 then
  raise exception 'Manager purchase import returned unexpected counts: %',v_result;
 end if;
 select target_id into v_doc_id from private.manager_import_entity_map
 where batch_id=v_batch and entity_type='purchase_invoice' and source_key=v_header_key;
 if v_doc_id is null then raise exception 'Imported purchase invoice document map is missing'; end if;
 if not exists(select 1 from public.documents where id=v_doc_id and document_type='purchase_invoice' and status='draft' and party_id=v_supplier_id) then
  raise exception 'Purchase invoice was not created as a supplier draft';
 end if;
 if not exists(select 1 from public.documents where id=v_doc_id and document_number='QA-IMPORT-001') then
  raise exception 'Imported purchase invoice did not preserve the exact Manager source reference';
 end if;
 if exists(select 1 from public.documents where branch_id=v_branch and document_type='purchase_invoice' and document_number='QA-IMPORT-002') then
  raise exception 'Invoice with missing quantity was incorrectly created as a draft';
 end if;
 if (select count(*) from public.document_lines where document_id=v_doc_id)<>2
  or (select sum(line_total) from public.document_lines where document_id=v_doc_id)<>25 then
  raise exception 'Purchase invoice line details did not reconcile to the source total';
 end if;
 if not exists(select 1 from public.purchase_invoices where document_id=v_doc_id and journal_id is null and posted_at is null) then
  raise exception 'Purchase invoice was unexpectedly posted or lacks its subtype row';
 end if;
 if exists(select 1 from public.purchase_invoice_allocations a join public.document_lines l on l.id=a.invoice_line_id where l.document_id=v_doc_id) then
  raise exception 'Purchase invoice allocations must remain empty during draft import';
 end if;
 if exists(select 1 from public.stock_movements where source_document_id=v_doc_id) then
  raise exception 'Draft import unexpectedly created stock movements';
 end if;
 select count(*) into v_count from private.manager_import_source_rows
 where batch_id=v_batch and source_row_number between 3 and 5 and imported_entity_id is not null;
 if v_count<>3 then raise exception 'Valid purchase source rows were not linked to imported targets'; end if;
 if exists(select 1 from private.manager_import_entity_map where batch_id=v_batch and entity_type='purchase_invoice' and source_key=v_missing_header_key) then
  raise exception 'Invoice with missing source quantity was incorrectly imported';
 end if;
 if exists(select 1 from private.manager_import_source_rows where batch_id=v_batch and source_row_number in(6,7) and imported_entity_id is not null) then
  raise exception 'Missing-quantity source rows must remain in staging';
 end if;
 if not exists(select 1 from private.manager_import_batches where id=v_batch and jsonb_typeof(parse_notes->'pending_operational_import')='array') then
  raise exception 'Missing-quantity invoice was not recorded in pending operational review';
 end if;
 if not exists(select 1 from private.manager_import_batches where id=v_batch and parse_notes::text like '%QA-IMPORT-002 held in staging%') then
  raise exception 'Per-invoice missing-quantity hold note is missing';
 end if;
 if not exists(select 1 from private.manager_import_batches where id=v_batch and parse_notes::text like '%no quantity is inferred%') then
  raise exception 'Import review notes do not explicitly prohibit quantity inference';
 end if;
 select count(*) into v_count from private.manager_import_control_totals
 where batch_id=v_batch and document_type='purchase_invoice' and document_subtype='manager-api2'
  and transaction_count=1 and source_row_count=5 and debit_total=25 and credit_total=25 and unmarked_detail_rows=1;
 if v_count<>1 then raise exception 'Purchase import control totals are missing or unbalanced'; end if;
 select count(*) into v_count from public.journals;
 if v_count<>v_journals_before then raise exception 'Purchase draft import unexpectedly created a journal'; end if;
 begin
  perform private.import_manager_purchase_invoice_drafts(v_batch,v_branch);
  raise exception 'Repeated Manager purchase import unexpectedly succeeded';
 exception when unique_violation then null;
 end;
 raise notice 'Manager purchase import QA passed: source reference preserved; missing-quantity invoice retained in staging; no quantity inferred; no journal/stock/allocation side effects.';
end
$qa$;
rollback;
