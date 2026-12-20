import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { asSuperuser, asUser, createTestDb, expectReject } from './harness.mjs';

// Reasoned draft edits (migration 20261218170000): draft return headers/lines
// and draft invoice lines must carry a reason, recompute totals, and audit
// before/after snapshots. The return scenario uses a DIRECT posted sales
// invoice (no sales order / delivery) so the existing
// create_sales_return_draft allocation path (delivery_line_id null + saved
// unit_cost) is exercised without order fixtures.

const ORG = randomUUID();
const BRANCH = randomUUID();
const USER = randomUUID();
const PARTY = randomUUID();
const PRODUCT = randomUUID();
const WH = randomUUID();
const INVOICE = randomUUID();
const INVOICE_LINE = randomUUID();
const ALLOC = randomUUID();
const DRAFT_INVOICE = randomUUID();
const DRAFT_INVOICE_LINE = randomUUID();

async function openDb() {
  const db = await createTestDb();
  await asSuperuser(db);
  await db.exec(`
    insert into public.currencies(code,name_ar,name_en) values ('EGP','جنيه مصري','Egyptian Pound') on conflict (code) do nothing;
    insert into public.organizations(id,code,name_ar,name_en,base_currency) values ('${ORG}','DR reason','سبب','Draft Reason','EGP');
    insert into public.branches(id,organization_id,code,name_ar,name_en) values ('${BRANCH}','${ORG}','A','أ','A');
    insert into auth.users(id,email) values ('${USER}','draft-edit@dbtest.local');
    insert into public.roles(code,name_ar,name_en) values ('draft_editor','محرر','Editor') on conflict (code) do nothing;
    insert into public.permissions(code,description_ar,description_en) values
      ('sales.manage','إدارة المبيعات','Manage sales'),('sales.create','إنشاء مبيعات','Create sales'),('inventory.move','حركة المخزون','Move inventory') on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
      select r.id,p.id from public.roles r cross join public.permissions p where r.code='draft_editor' on conflict do nothing;
    insert into public.user_roles(user_id,role_id) select '${USER}'::uuid,r.id from public.roles r where r.code='draft_editor';
    insert into public.user_branch_access(user_id,branch_id) values ('${USER}','${BRANCH}');
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
      values ('${ORG}','finished_good','منتج','Product',true) on conflict (organization_id,code) do nothing;
    insert into public.units_of_measure(code,name_ar,name_en) values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.products(id,organization_id,sku,name_ar,product_kind,base_unit)
      values ('${PRODUCT}','${ORG}','DR-P','منتج','finished_good','piece');
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind)
      values ('${PARTY}','${ORG}','DR-C','عميل','Customer','customer');
    insert into public.warehouses(id,branch_id,code,name_ar,name_en,is_active,warehouse_type)
      values ('${WH}','${BRANCH}','DR-WH','مخزن','Warehouse',true,'finished_goods');
    insert into public.documents(id,organization_id,branch_id,document_type,document_number,document_date,party_id,currency_code,status)
      values ('${INVOICE}','${ORG}','${BRANCH}','sales_invoice','DR-SI','2026-12-02','${PARTY}','EGP','posted'),
             ('${DRAFT_INVOICE}','${ORG}','${BRANCH}','sales_invoice','DR-DRAFT-SI','2026-12-02','${PARTY}','EGP','draft');
    insert into public.document_lines(id,document_id,product_id,quantity,unit_price,discount_amount,line_total,unit_code,conversion_to_base)
      values ('${INVOICE_LINE}','${INVOICE}','${PRODUCT}',10,100,0,1000,'piece',1),
             ('${DRAFT_INVOICE_LINE}','${DRAFT_INVOICE}','${PRODUCT}',10,100,0,1000,'piece',1);
    insert into public.sales_invoices(document_id,sales_order_id,warehouse_id)
      values ('${INVOICE}',null,'${WH}'),('${DRAFT_INVOICE}',null,'${WH}');
    insert into public.sales_invoice_allocations(id,invoice_line_id,delivery_line_id,quantity,unit_cost)
      values ('${ALLOC}','${INVOICE_LINE}',null,10,40);
  `);
  return db;
}

async function createDraft(db) {
  const lines = JSON.stringify([{ allocation_id: ALLOC, returned_quantity: 6, accepted_quantity: 6, rejected_quantity: 0 }]);
  const { rows } = await db.query(`
    select public.create_sales_return_draft(
      '${INVOICE}','DR-SR','2026-12-10','${WH}','${lines}'::jsonb,'original reason') as id
  `);
  return rows[0].id;
}

test('draft return edit requires a reason, recomputes totals and audits before/after', async () => {
  const db = await openDb();
  await asUser(db, USER);
  const id = await createDraft(db);
  const line = (await db.query(`select id from public.sales_return_lines where sales_return_id='${id}'`)).rows[0];
  const lines = JSON.stringify([{ id: line.id, returned_quantity: 8, accepted_quantity: 7, rejected_quantity: 1 }]);

  await expectReject(
    () => db.query(`select public.edit_draft_sales_return('${id}','2026-12-11','   ',null,'${lines}'::jsonb)`),
    'blank edit reason',
    '22023'
  );
  await db.query(`select public.edit_draft_sales_return('${id}','2026-12-11','تصحيح الكمية',null,'${lines}'::jsonb)`);

  const header = (await db.query(`select return_date,total_amount,reason from public.sales_returns where id='${id}'`)).rows[0];
  assert.equal(new Date(header.return_date).toISOString().slice(0, 10), '2026-12-11', 'edit must update the return date');
  assert.equal(header.reason, 'تصحيح الكمية', 'edit must store the reason on the header');
  assert.equal(Number(header.total_amount), 800, 'header total must be recomputed from the edited lines');

  const edited = (await db.query(`select returned_quantity,accepted_quantity,rejected_quantity,line_total from public.sales_return_lines where id='${line.id}'`)).rows[0];
  assert.equal(Number(edited.returned_quantity), 8);
  assert.equal(Number(edited.accepted_quantity), 7);
  assert.equal(Number(edited.rejected_quantity), 1);
  assert.equal(Number(edited.line_total), 800);

  const audit = (await db.query(`select before_data,after_data from public.audit_log where entity_id='${id}' and action='sales_return.edited'`)).rows[0];
  assert.ok(audit, 'edit must be audited');
  assert.equal(audit.after_data['reason'], 'تصحيح الكمية');
  assert.equal(Number(audit.after_data['lines'][0]['returned_quantity']), 8);
  assert.equal(Number(audit.before_data['lines'][0]['returned_quantity']), 6);
  await db.close();
});

test('draft return edit rejects quantity beyond the allocation and a posted return', async () => {
  const db = await openDb();
  await asUser(db, USER);
  const id = await createDraft(db);
  const line = (await db.query(`select id from public.sales_return_lines where sales_return_id='${id}'`)).rows[0];
  const tooMany = JSON.stringify([{ id: line.id, returned_quantity: 11, accepted_quantity: 11, rejected_quantity: 0 }]);
  await expectReject(
    () => db.query(`select public.edit_draft_sales_return('${id}','2026-12-11','زيادة',null,'${tooMany}'::jsonb)`),
    'quantity beyond allocation',
    '23514'
  );
  await asSuperuser(db);
  await db.exec(`update public.sales_returns set status='posted' where id='${id}'`);
  await asUser(db, USER);
  const ok = JSON.stringify([{ id: line.id, returned_quantity: 5, accepted_quantity: 5, rejected_quantity: 0 }]);
  await expectReject(
    () => db.query(`select public.edit_draft_sales_return('${id}','2026-12-11','بعد الترحيل',null,'${ok}'::jsonb)`),
    'posted return is immutable',
    '23514'
  );
  await db.close();
});

test('reasoned draft line RPCs require a reason and write an audit row', async () => {
  const db = await openDb();
  await asUser(db, USER);
  const line = (await db.query(`select id from public.document_lines where document_id='${DRAFT_INVOICE}'`)).rows[0];
  await expectReject(
    () => db.query(`select public.update_draft_invoice_line_with_reason(
      p_invoice_id=>'${DRAFT_INVOICE}',p_line_id=>'${line.id}',p_product_id=>'${PRODUCT}',p_variant_id=>null,
      p_quantity=>12,p_unit_price=>100,p_discount_amount=>0,p_unit_code=>'piece',p_conversion_to_base=>1,
      p_received_quantity=>null,p_accepted_quantity=>null,p_rejected_quantity=>null,p_reason=>'  ')`),
    'blank invoice line edit reason',
    '22023'
  );
  await db.query(`select public.update_draft_invoice_line_with_reason(
    p_invoice_id=>'${DRAFT_INVOICE}',p_line_id=>'${line.id}',p_product_id=>'${PRODUCT}',p_variant_id=>null,
    p_quantity=>12,p_unit_price=>100,p_discount_amount=>0,p_unit_code=>'piece',p_conversion_to_base=>1,
    p_received_quantity=>null,p_accepted_quantity=>null,p_rejected_quantity=>null,p_reason=>'تصحيح السعر')`);
  const audit = (await db.query(`select before_data,after_data from public.audit_log
    where entity_id='${line.id}' and action='invoice.line_edited'`)).rows[0];
  assert.ok(audit, 'invoice draft edit must be audited');
  assert.equal(audit.after_data['reason'], 'تصحيح السعر');
  assert.equal(Number(audit.before_data['quantity']), 10);
  assert.equal(Number(audit.after_data['quantity']), 12);
  await db.close();
});


test('legacy reasonless draft-line RPCs are not executable by application roles', async () => {
  const db = await createTestDb();
  const { rows } = await db.query(`
    select
      has_function_privilege('anon','public.update_draft_invoice_line(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text,numeric,numeric,numeric,numeric)','EXECUTE') as anon_invoice,
      has_function_privilege('authenticated','public.update_draft_invoice_line(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text,numeric,numeric,numeric,numeric)','EXECUTE') as auth_invoice,
      has_function_privilege('service_role','public.update_draft_invoice_line(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text,numeric,numeric,numeric,numeric)','EXECUTE') as service_invoice,
      has_function_privilege('authenticated','private.update_draft_invoice_line(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text,numeric,numeric,numeric,numeric)','EXECUTE') as auth_invoice_impl,
      has_function_privilege('authenticated','public.update_draft_trade_document_line(uuid,uuid,uuid,uuid,numeric,numeric,numeric)','EXECUTE') as auth_trade,
      has_function_privilege('authenticated','private.update_draft_trade_document_line(uuid,uuid,uuid,uuid,numeric,numeric,numeric)','EXECUTE') as auth_trade_impl,
      has_function_privilege('authenticated','public.update_draft_invoice_line_with_reason(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text,numeric,numeric,numeric,numeric,text)','EXECUTE') as auth_reasoned_invoice,
      has_function_privilege('authenticated','public.update_draft_trade_document_line_with_reason(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text)','EXECUTE') as auth_reasoned_trade,
      has_function_privilege('postgres','private.update_draft_invoice_line(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text,numeric,numeric,numeric,numeric)','EXECUTE') as owner_invoice_impl
  `);
  assert.equal(rows[0].anon_invoice, false);
  assert.equal(rows[0].auth_invoice, false);
  assert.equal(rows[0].service_invoice, false);
  assert.equal(rows[0].auth_invoice_impl, false);
  assert.equal(rows[0].auth_trade, false);
  assert.equal(rows[0].auth_trade_impl, false);
  assert.equal(rows[0].auth_reasoned_invoice, true);
  assert.equal(rows[0].auth_reasoned_trade, true);
  assert.equal(rows[0].owner_invoice_impl, true, 'reasoned SECURITY DEFINER implementation must retain owner access');
  await db.close();
});
