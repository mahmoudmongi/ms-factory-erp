import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { asSuperuser, asUser, createTestDb } from './harness.mjs';

// Regression for migration 20261219120000: the delivery-based branch of
// private.create_sales_return_draft_impl read v_alloc.unit_code /
// v_alloc.conversion_to_base without loading them, so every return created
// against a delivery-linked posted sales invoice failed with
// record "v_alloc" has no field "unit_code". This test rebuilds that exact
// scenario (order -> posted delivery -> posted invoice -> allocation with
// delivery_line_id) and asserts the draft return is created with the
// invoice line's unit/conversion and the delivery cost.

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
const ALLOC = randomUUID();

test('delivery-based sales return draft is created with the invoice line unit/conversion', async () => {
  const db = await createTestDb();
  await asSuperuser(db);
  await db.exec(`
    insert into public.currencies(code,name_ar,name_en) values ('EGP','جنيه مصري','Egyptian Pound') on conflict (code) do nothing;
    insert into public.organizations(id,code,name_ar,name_en,base_currency) values ('${ORG}','DR dunits','سبب','Delivery Units','EGP');
    insert into public.branches(id,organization_id,code,name_ar,name_en) values ('${BRANCH}','${ORG}','A','أ','A');
    insert into auth.users(id,email) values ('${USER}','return-units@dbtest.local');
    insert into public.roles(code,name_ar,name_en) values ('return_units_editor','محرر مرتجعات','Return Editor') on conflict (code) do nothing;
    insert into public.permissions(code,description_ar,description_en) values
      ('sales.manage','إدارة المبيعات','Manage sales'),('inventory.move','حركة المخزون','Move inventory') on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
      select r.id,p.id from public.roles r cross join public.permissions p where r.code='return_units_editor' on conflict do nothing;
    insert into public.user_roles(user_id,role_id) select '${USER}'::uuid,r.id from public.roles r where r.code='return_units_editor';
    insert into public.user_branch_access(user_id,branch_id) values ('${USER}','${BRANCH}');
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
      values ('${ORG}','finished_good','منتج','Product',true) on conflict (organization_id,code) do nothing;
    insert into public.units_of_measure(code,name_ar,name_en) values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.products(id,organization_id,sku,name_ar,product_kind,base_unit)
      values ('${PRODUCT}','${ORG}','DR-DU','منتج','finished_good','piece');
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind)
      values ('${PARTY}','${ORG}','DR-DU-C','عميل','Customer','customer');
    insert into public.warehouses(id,branch_id,code,name_ar,name_en,is_active,warehouse_type)
      values ('${WH}','${BRANCH}','DR-DU-WH','مخزن','Warehouse',true,'finished_goods');
    insert into public.documents(id,organization_id,branch_id,document_type,document_number,document_date,party_id,currency_code,status)
      values ('${ORDER}','${ORG}','${BRANCH}','sales_order','DR-DU-SO','2026-12-01','${PARTY}','EGP','approved'),
             ('${INVOICE}','${ORG}','${BRANCH}','sales_invoice','DR-DU-SI','2026-12-02','${PARTY}','EGP','posted');
    insert into public.document_lines(id,document_id,product_id,quantity,unit_price,discount_amount,line_total,unit_code,conversion_to_base)
      values ('${ORDER_LINE}','${ORDER}','${PRODUCT}',10,100,0,1000,'piece',1),
             ('${INVOICE_LINE}','${INVOICE}','${PRODUCT}',10,100,0,1000,'piece',1);
    insert into public.sales_deliveries(id,organization_id,branch_id,sales_order_id,warehouse_id,delivery_number,delivery_date,status)
      values ('${DELIVERY}','${ORG}','${BRANCH}','${ORDER}','${WH}','DR-DU-DN','2026-12-02','posted');
    insert into public.sales_delivery_lines(id,delivery_id,sales_order_line_id,quantity)
      values ('${DELIVERY_LINE}','${DELIVERY}','${ORDER_LINE}',10);
    insert into public.sales_delivery_costs(sales_delivery_line_id,sales_delivery_id,quantity,unit_cost,total_cost)
      values ('${DELIVERY_LINE}','${DELIVERY}',10,40,400);
    insert into public.sales_invoices(document_id,sales_order_id,warehouse_id)
      values ('${INVOICE}','${ORDER}','${WH}');
    insert into public.sales_invoice_allocations(id,invoice_line_id,delivery_line_id,quantity,unit_cost)
      values ('${ALLOC}','${INVOICE_LINE}','${DELIVERY_LINE}',10,40);
  `);

  await asUser(db, USER);
  const lines = JSON.stringify([{ allocation_id: ALLOC, returned_quantity: 4, accepted_quantity: 4, rejected_quantity: 0 }]);
  const { rows } = await db.query(`
    select public.create_sales_return_draft(
      '${INVOICE}','DR-DU-SR','2026-12-10','${WH}','${lines}'::jsonb,'سبب الإرجاع') as id
  `);
  const returnId = rows[0].id;
  assert.ok(returnId, 'draft return must be created');

  const line = (await db.query(`
    select returned_quantity,accepted_quantity,rejected_quantity,unit_price,unit_cost,unit_code,conversion_to_base,line_total
    from public.sales_return_lines where sales_return_id='${returnId}'
  `)).rows[0];
  assert.equal(Number(line.returned_quantity), 4);
  assert.equal(Number(line.accepted_quantity), 4);
  assert.equal(Number(line.rejected_quantity), 0);
  assert.equal(Number(line.unit_price), 100, 'unit price must be the net invoice line price');
  assert.equal(Number(line.unit_cost), 40, 'unit cost must come from the delivery cost row');
  assert.equal(line.unit_code, 'piece', 'unit_code must be loaded from the invoice line');
  assert.equal(Number(line.conversion_to_base), 1, 'conversion_to_base must be loaded from the invoice line');
  assert.equal(Number(line.line_total), 400);

  const header = (await db.query(`select total_amount,reason from public.sales_returns where id='${returnId}'`)).rows[0];
  assert.equal(Number(header.total_amount), 400);
  assert.equal(header.reason, 'سبب الإرجاع');
  await db.close();
});
