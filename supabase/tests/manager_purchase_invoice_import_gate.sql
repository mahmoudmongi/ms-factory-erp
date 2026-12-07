-- Synthetic Manager API2 purchase import test; entire transaction rolls back.
begin;
do $qa$
declare
 v_source_batch uuid:='b42c639b-995d-4770-ab49-f1c56d0d1c8b';v_batch uuid;
 v_user uuid;v_branch uuid;v_supplier_name text;v_item_name text;v_header_key text:='00000000-0000-4000-8000-000000000001';
 v_doc_id uuid;v_result jsonb;v_journals_before integer;v_count integer;
begin
 select ur.user_id into v_user from public.user_roles ur join public.roles r on r.id=ur.role_id where r.code='super_admin' limit 1;
 select id into v_branch from public.branches where code='MAIN' and is_active;
 if v_user is null or v_branch is null then raise exception 'Manager import QA user and branch are required'; end if;
 perform set_config('request.jwt.claim.sub',v_user::text,true);
 -- Clone only master-data source rows/maps into a fresh rollback-only batch so prior imports do not block this gate.
 insert into private.manager_import_batches(source_filename,source_sha256,sheet_name,source_format,payload_encoding,
  source_row_count,source_column_count,transaction_group_count,base_currency,imported_by,parse_status,parse_notes)
 select source_filename||'-QA-GATE',md5(gen_random_uuid()::text)||md5(gen_random_uuid()::text),sheet_name,source_format,payload_encoding,
  source_row_count,source_column_count,transaction_group_count,base_currency,v_user,parse_status,parse_notes
 from private.manager_import_batches where id=v_source_batch returning id into v_batch;
 insert into private.manager_import_source_rows(batch_id,source_row_number,document_type,document_subtype,document_number_hint,raw_cells)
 select v_batch,source_row_number,document_type,document_subtype,document_number_hint,raw_cells
 from private.manager_import_source_rows where batch_id=v_source_batch and document_type in ('supplier','inventory_item');
 insert into private.manager_import_entity_map(batch_id,entity_type,source_key,target_table,target_id)
 select v_batch,entity_type,source_key,target_table,target_id
 from private.manager_import_entity_map where batch_id=v_source_batch and entity_type in ('account','inventory_item','supplier');
 select raw_cells->>'name' into v_supplier_name from private.manager_import_source_rows
  where batch_id=v_batch and document_type='supplier' order by source_row_number limit 1;
 select raw_cells->>'name' into v_item_name from private.manager_import_source_rows
  where batch_id=v_batch and document_type='inventory_item' order by source_row_number limit 1;
 if v_supplier_name is null or v_item_name is null then raise exception 'Manager import QA master-data mappings are missing'; end if;
 select count(*) into v_journals_before from public.journals;

 insert into private.manager_import_source_rows(batch_id,source_row_number,document_type,document_subtype,document_number_hint,raw_cells)
 values
 (v_batch,999001,'purchase_invoice','manager-api2-header','QA-IMPORT-001',
  jsonb_build_object('key',v_header_key,'issueDate','2026-12-01','dueDate','2026-12-31',
   'reference','QA-IMPORT-001','supplier',v_supplier_name,'description','Synthetic import gate',
   'invoiceAmount',jsonb_build_object('value',25,'currency','001'),
   'balanceDue',jsonb_build_object('value',25,'currency','001'),'status','Unpaid')),
 (v_batch,999002,'purchase_invoice','manager-api2-line','QA-IMPORT-001',
  jsonb_build_object('source_line_index',1,'issueDate','2026-12-01','reference','QA-IMPORT-001',
   'supplier',v_supplier_name,'item',v_item_name,'account','Inventory on hand — '||v_item_name,
   'qty',2,'unitPrice',jsonb_build_object('value',11,'currency','001'),
   'amount',jsonb_build_object('value',20,'currency','001'))),
 (v_batch,999003,'purchase_invoice','manager-api2-line','QA-IMPORT-001',
  jsonb_build_object('source_line_index',2,'issueDate','2026-12-01','reference','QA-IMPORT-001',
   'supplier',v_supplier_name,'item',null,'account','مصروفات شحن','qty',1,
   'unitPrice',jsonb_build_object('value',5,'currency','001'),
   'amount',jsonb_build_object('value',5,'currency','001'))),
 (v_batch,999004,'purchase_invoice','manager-api2-header','QA-IMPORT-002',
  jsonb_build_object('key','00000000-0000-4000-8000-000000000002','issueDate','2026-12-02','dueDate','2026-12-31',
   'reference','QA-IMPORT-002','supplier',v_supplier_name,'description','Missing quantity hold',
   'invoiceAmount',jsonb_build_object('value',20,'currency','001'),
   'balanceDue',jsonb_build_object('value',20,'currency','001'),'status','Unpaid')),
 (v_batch,999005,'purchase_invoice','manager-api2-line','QA-IMPORT-002',
  jsonb_build_object('source_line_index',1,'issueDate','2026-12-02','reference','QA-IMPORT-002',
   'supplier',v_supplier_name,'item',v_item_name,'account','Inventory on hand','qty',null,
   'unitPrice',jsonb_build_object('value',20,'currency','001'),
   'amount',jsonb_build_object('value',20,'currency','001')));

 v_result:=private.import_manager_purchase_invoice_drafts(v_batch,v_branch);
 if (v_result->>'headers')::integer<>1 or (v_result->>'lines')::integer<>2
  or (v_result->>'invoices_skipped_for_missing_quantity')::integer<>1
   or (v_result->>'lines_skipped_with_missing_quantity')::integer<>1
   or (v_result->>'missing_quantity_lines')::integer<>1
  or (v_result->>'lines_skipped_for_missing_quantity')::integer<>1
  or (v_result->>'total_egp')::numeric<>25
  or (v_result->>'inventory_lines')::integer<>1
  or (v_result->>'service_lines')::integer<>1
  or (v_result->>'price_quantity_mismatch_lines')::integer<>1 then
  raise exception 'Manager purchase import returned unexpected counts: %',v_result;
 end if;
 select target_id into v_doc_id from private.manager_import_entity_map
  where batch_id=v_batch and entity_type='purchase_invoice' and source_key=v_header_key;
 if v_doc_id is null then raise exception 'Imported purchase invoice document map is missing'; end if;
 if not exists(select 1 from public.documents where id=v_doc_id and document_type='purchase_invoice' and status='draft' and party_id is not null) then
  raise exception 'Purchase invoice was not created as a supplier draft';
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
  where batch_id=v_batch and source_row_number between 999001 and 999003 and imported_entity_id is not null;
 if v_count<>3 then raise exception 'Raw purchase source rows were not linked to imported targets'; end if;
 if exists(select 1 from private.manager_import_entity_map where batch_id=v_batch and source_key='00000000-0000-4000-8000-000000000002') then
  raise exception 'Invoice with missing source quantity was incorrectly imported';
 end if;
 if exists(select 1 from private.manager_import_source_rows where batch_id=v_batch and source_row_number in(999004,999005) and imported_entity_id is not null) then
  raise exception 'Missing-quantity source rows must remain in staging';
 end if;
 select count(*) into v_count from private.manager_import_control_totals
  where batch_id=v_batch and document_type='purchase_invoice' and document_subtype='manager-api2' and debit_total=25 and credit_total=25;
 if v_count<>1 then raise exception 'Purchase import control totals are missing or unbalanced'; end if;
 select count(*) into v_count from public.journals;
 if v_count<>v_journals_before then raise exception 'Purchase draft import unexpectedly created a journal'; end if;

 begin
  perform private.import_manager_purchase_invoice_drafts(v_batch,v_branch);
  raise exception 'Repeated Manager purchase import unexpectedly succeeded';
 exception when unique_violation then null;
 end;
 if not exists(select 1 from public.documents where id=v_doc_id and notes like '%فرق الكمية × سعر الوحدة عن مبلغ المصدر: 1%') then
  raise exception 'Source price/quantity mismatch was not recorded for review';
 end if;
 raise notice 'Manager purchase import QA passed: valid invoice imported as draft; missing-quantity invoice retained in staging; source mismatch flagged; no journal/stock/allocation side effects.';
end
$qa$;
rollback;
