import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { asSuperuser, asUser, createTestDb, expectReject } from './harness.mjs';

const ORG = randomUUID();
const BRANCH = randomUUID();
const USER = randomUUID();
const PARTY = randomUUID();
const PRODUCT = randomUUID();
const WH = randomUUID();
const ORDER = randomUUID();
const ORDER_LINE = randomUUID();
const DELIVERY = randomUUID();
const DELIVERY_LINE = randomUUID();
const INVOICE = randomUUID();
const INVOICE_LINE = randomUUID();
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
      values ('${ORDER}','${ORG}','${BRANCH}','sales_order','DR-SO','2026-12-01','${PARTY}','EGP','approved'),
             ('${INVOICE}','${ORG}','${BRANCH}','sales_invoice','DR-SI','2026-12-02','${PARTY}','EGP','posted'),
             ('${DRAFT_INVOICE}','${ORG}','${BRANCH}','sales_invoice','DR-DRAFT-SI','2026-12-02','${PARTY}','EGP','draft');
    insert into public.document_lines(id,document_id,product_id,quantity,unit_price,discount_amount,line_total)
      values ('${ORDER_LINE}','${ORDER}','${PRODUCT}',10,100,0,1000),
             ('${INVOICE_LINE}','${INVOICE}','${PRODUCT}',10,100,0,1000),
             ('${DRAFT_INVOICE_LINE}','${DRAFT_INVOICE}','${PRODUCT}',10,100,0,1000);
    insert into public.sales_deliveries(id,organization_id,branch_id,sales_order_id,warehouse_id,delivery_number,delivery_date,status)
      values ('${DELIVERY}','${ORG}','${BRANCH}','${ORDER}','${WH}','DR-DN','2026-12-02','posted');
    insert into public.sales_delivery_lines(id,delivery_id,sales_order_line_id,quantity)
      values ('${DELIVERY_LINE}','${DELIVERY}','${ORDER_LINE}',10);
    insert into public.sales_delivery_costs(sales_delivery_line_id,sales_delivery_id,quantity,unit_cost,total_cost)
      values ('${DELIVERY_LINE}','${DELIVERY}',10,40,400);
    insert into public.sales_invoices(document_id,sales_order_id) values ('${INVOICE}','${ORDER}');
    insert into public.sales_invoice_allocations(invoice_line_id,delivery_line_id,quantity,unit_cost,unit_code,conversion_to_base)
      values ('${INVOICE_LINE}','${DELIVERY_LINE}',10,40,'piece',1);
  `);
  return db;
}

async function createDraft(db) {
  const allocation = (await db.query(`select id from public.sales_invoice_allocations limit 1`)).rows[0].id;
  const lines = JSON.stringify([{ allocation_id: allocation, returned_quantity: 6, accepted_quantity: 6, rejected_quantity: 0 }]);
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
  assert.equal(header.return_date, '2026-12-11', 'edit must update the return date');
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
