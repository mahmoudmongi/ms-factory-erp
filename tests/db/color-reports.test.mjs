import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { asSuperuser, asUser, createTestDb, expectReject } from './harness.mjs';

// Colour reports (migration 20270101230000): stock balances per colour and the period flow
// (purchased / received from production / sold / consumed / returned) split by colour. Both read
// stock_movements only, so an item's colour rows always add up to its own balance.

const ORG = randomUUID();
const BRANCH = randomUUID();
const WH_A = randomUUID();
const WH_FG = randomUUID();
const CLOTH = randomUUID();
const SHIRT = randomUUID();
const SUPPLIER = randomUUID();
const CUSTOMER = randomUUID();
const MANAGER = randomUUID();
const SALES_ONLY = randomUUID();

async function seed(db) {
  await asSuperuser(db);
  await db.exec(`
    insert into public.organizations(id,code,name_ar,name_en,base_currency)
    values ('${ORG}','CREP','تقارير ألوان','Colour reports','EGP');
    insert into public.branches(id,organization_id,code,name_ar,name_en)
    values ('${BRANCH}','${ORG}','B','فرع التقارير','Reports branch');
    insert into public.units_of_measure(code,name_ar,name_en)
    values ('piece','قطعة','Piece'),('meter','متر','Meter') on conflict (code) do nothing;
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG}','raw_material','خامة','Raw material',true),
           ('${ORG}','finished_good','منتج تام','Finished good',true)
    on conflict (organization_id,code) do nothing;
    insert into public.warehouses(id,branch_id,code,name_ar,name_en,warehouse_type)
    values ('${WH_A}','${BRANCH}','WH-A','المخزن الرئيسي','Main warehouse','raw_materials'),
           ('${WH_FG}','${BRANCH}','WH-FG','مخزن التام','Finished goods','finished_goods');
    insert into public.products(id,organization_id,sku,name_ar,name_en,product_kind,base_unit)
    values ('${CLOTH}','${ORG}','RM-CLOTH','قماش','Fabric','raw_material','meter'),
           ('${SHIRT}','${ORG}','FG-TSHIRT','تيشيرت','T-Shirt','finished_good','piece');
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind)
    values ('${SUPPLIER}','${ORG}','SUP-1','مورد الأقمشة','Fabric supplier','supplier'),
           ('${CUSTOMER}','${ORG}','CUS-1','عميل الجملة','Wholesale customer','customer');

    insert into auth.users(id,email) values
      ('${MANAGER}','crep.manager@dbtest.local'),('${SALES_ONLY}','crep.sales@dbtest.local');
    insert into public.profiles(id,display_name,preferred_language)
    values ('${MANAGER}','Colour reports manager','ar'),('${SALES_ONLY}','Sales only','ar')
    on conflict (id) do nothing;

    insert into public.roles(code,name_ar,name_en)
    values ('crep_manager','مدير تقارير الألوان','Colour reports manager'),
           ('crep_sales','مبيعات فقط','Sales only') on conflict (code) do nothing;

    insert into public.permissions(code,description_ar,description_en)
    values ('colors.manage','إدارة الألوان','Manage colours'),
           ('colors.view','عرض الألوان','View colours'),
           ('products.manage','إدارة الأصناف','Manage items'),
           ('inventory.view','عرض المخزون','View inventory'),
           ('reports.view','عرض التقارير','View reports'),
           ('purchases.create','إنشاء المشتريات','Create purchases'),
           ('purchases.post','ترحيل المشتريات','Post purchases'),
           ('production.manage','إدارة التصنيع','Manage production'),
           ('sales.create','إنشاء المبيعات','Create sales'),
           ('sales.post','ترحيل المبيعات','Post sales'),
           ('sales.manage','إدارة المبيعات','Manage sales'),
           ('sales.view','عرض المبيعات','View sales')
    on conflict (code) do nothing;

    insert into public.role_permissions(role_id,permission_id)
    select r.id,p.id from public.roles r cross join public.permissions p
    where r.code='crep_manager' on conflict do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id,p.id from public.roles r cross join public.permissions p
    where r.code='crep_sales' and p.code in ('sales.view','sales.create') on conflict do nothing;

    insert into public.user_roles(user_id,role_id)
    select v.uid, r.id from (values ('${MANAGER}'::uuid),('${SALES_ONLY}'::uuid)) v(uid)
    join public.roles r on r.code = case when v.uid='${MANAGER}'::uuid then 'crep_manager' else 'crep_sales' end;
    insert into public.user_branch_access(user_id,branch_id)
    values ('${MANAGER}','${BRANCH}'),('${SALES_ONLY}','${BRANCH}');

    insert into public.chart_of_accounts(organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${ORG}','1300','مخزون الخامات','Raw inventory','asset','debit'),
           ('${ORG}','1320','مخزون التام','Finished goods','asset','debit'),
           ('${ORG}','1310','تحت التشغيل','WIP','asset','debit'),
           ('${ORG}','2100','الموردون','Suppliers','liability','credit'),
           ('${ORG}','1200','العملاء','Customers','asset','debit'),
           ('${ORG}','4100','المبيعات','Sales','revenue','credit'),
           ('${ORG}','5100','تكلفة المبيعات','Cost of sales','cost_of_sales','debit'),
           ('${ORG}','2210','تكاليف تصنيع مستحقة','Accrued manufacturing','liability','credit'),
           ('${ORG}','7300','هالك التصنيع','Production scrap','expense','debit'),
           ('${ORG}','4200','مردودات المبيعات','Sales returns','revenue','debit')
    on conflict (organization_id,account_code) do nothing;
    insert into public.financial_periods(organization_id,period_code,start_date,end_date,status)
    values ('${ORG}','CREP-CURRENT',date_trunc('month',current_date)::date,(date_trunc('month',current_date)+interval '1 month - 1 day')::date,'open');
  `);
}

async function openDb() {
  const db = await createTestDb();
  await seed(db);
  return db;
}

async function makeColor(db, nameAr) {
  const { rows } = await db.query(`select public.create_color('${ORG}', $1, null, null, null) as id`, [nameAr]);
  return rows[0].id;
}

async function enableColors(db, productId, colorIds) {
  await db.query(`select public.set_product_colors('${productId}', array[${colorIds.map(id => `'${id}'`).join(',')}]::uuid[])`);
}

async function variantOf(db, productId, colorId) {
  const { rows } = await db.query(
    `select id from public.product_variants where product_id='${productId}' and color_id='${colorId}' and size_code is null`);
  return rows[0]?.id || null;
}

async function purchase(db, number, lines) {
  return db.query(
    `select public.create_purchase_invoice_one_step('${ORG}','${BRANCH}','${SUPPLIER}','${WH_A}','${number}',current_date,'EGP',1,'${JSON.stringify(lines)}'::jsonb,true,0,0,'[]'::jsonb) as id`);
}

function purchaseLine(productId, variantId, quantity, price, unit) {
  return {
    product_id: productId,
    variant_id: variantId,
    received_quantity: quantity,
    accepted_quantity: quantity,
    rejected_quantity: 0,
    unit_price: price,
    discount_amount: 0,
    unit_code: unit,
    conversion_to_base: 1,
  };
}

async function report(db, kind, from = null, to = null, asOf = null) {
  const { rows } = await db.query(
    `select rows,metrics from public.report_color_display('${BRANCH}','${kind}',
      ${from ? `'${from}'` : 'null'},${to ? `'${to}'` : 'null'},${asOf ? `'${asOf}'` : 'null'},'EGP')`);
  return rows[0];
}

test('colour balances split an item balance into colours and keep the item total', async () => {
  const db = await openDb();
  await asUser(db, MANAGER);
  const white = await makeColor(db, 'أبيض');
  const black = await makeColor(db, 'أسود');
  await enableColors(db, CLOTH, [white, black]);
  const whiteVariant = await variantOf(db, CLOTH, white);
  const blackVariant = await variantOf(db, CLOTH, black);

  await purchase(db, 'PI-CREP-1', [
    purchaseLine(CLOTH, whiteVariant, 10, 5, 'meter'),
    purchaseLine(CLOTH, blackVariant, 5, 5, 'meter'),
    purchaseLine(CLOTH, null, 4, 5, 'meter'),
  ]);

  const balances = await report(db, 'colorBalances');
  const rows = balances.rows;
  assert.equal(rows.length, 3, 'one row per colour plus the unclassified bucket');
  const byColor = new Map(rows.map(row => [row.color_name_ar || 'unclassified', Number(row.quantity)]));
  assert.equal(byColor.get('أبيض'), 10);
  assert.equal(byColor.get('أسود'), 5);
  assert.equal(byColor.get('unclassified'), 4, 'a purchase without a colour stays unclassified');

  const itemTotal = (await db.query(`
    select coalesce(sum(quantity_on_hand),0)::float8 as q from public.inventory_branch_balances('${BRANCH}', now())
    where product_id='${CLOTH}'`)).rows[0].q;
  const colourTotal = rows.reduce((sum, row) => sum + Number(row.quantity), 0);
  assert.equal(colourTotal, itemTotal, 'the colour rows add up to the item balance');
  assert.equal(Number(balances.metrics.secondary), 1, 'one item is reported');
  await db.close();
});

test('colour flow separates purchases, sales, returns and production issues per colour', async () => {
  const db = await openDb();
  await asUser(db, MANAGER);
  const white = await makeColor(db, 'أبيض');
  await enableColors(db, CLOTH, [white]);
  const whiteVariant = await variantOf(db, CLOTH, white);

  await purchase(db, 'PI-CREP-2', [purchaseLine(CLOTH, whiteVariant, 10, 5, 'meter')]);

  const invoiceId = (await db.query(`select public.create_sales_invoice_one_step('${ORG}','${BRANCH}','${CUSTOMER}','${WH_A}','SI-CREP-1',current_date,'EGP',1,'[{"product_id":"${CLOTH}","variant_id":"${whiteVariant}","quantity":3,"unit_price":9,"discount_amount":0,"unit_code":"meter","conversion_to_base":1}]'::jsonb,true,0) as id`)).rows[0].id;
  const allocationId = (await db.query(`
    select a.id from public.sales_invoice_allocations a
    join public.document_lines il on il.id=a.invoice_line_id
    where il.document_id='${invoiceId}' and il.variant_id='${whiteVariant}'`)).rows[0].id;
  const returnId = (await db.query(`select public.create_sales_return_draft('${invoiceId}','SR-CREP-1',current_date,'${WH_A}','[{"allocation_id":"${allocationId}","returned_quantity":1,"accepted_quantity":1,"rejected_quantity":0}]'::jsonb,'مرتجع لون',null) as id`)).rows[0].id;
  await db.exec(`select public.post_sales_return('${returnId}')`);

  const orderId = randomUUID();
  const materialId = randomUUID();
  await asSuperuser(db);
  await db.exec(`
    insert into public.production_orders(id,organization_id,branch_id,order_number,product_id,planned_quantity,status,manufacturing_unit_cost)
    values ('${orderId}','${ORG}','${BRANCH}','PO-CREP-1','${SHIRT}',10,'released',0);
    insert into public.production_order_materials(id,production_order_id,material_product_id,variant_id,unit_code,planned_quantity)
    values ('${materialId}','${orderId}','${CLOTH}','${whiteVariant}','meter',2);
  `);
  await asUser(db, MANAGER);
  await db.exec(`select public.issue_production_materials_selected('${orderId}','${WH_A}','[{"material_id":"${materialId}","quantity":2}]'::jsonb)`);

  const flow = await report(db, 'colorFlow');
  assert.equal(flow.rows.length, 1);
  const row = flow.rows[0];
  assert.equal(row.color_name_ar, 'أبيض');
  assert.equal(Number(row.purchased), 10, 'purchases are counted as received stock');
  assert.equal(Number(row.sold), 3, 'sales leave the white colour');
  assert.equal(Number(row.returned), 1, 'the sales return comes back to the white colour');
  assert.equal(Number(row.consumed), 2, 'production issue is reported as consumption');
  assert.equal(Number(row.net), 6, 'net movement equals in minus out for the period');
  assert.equal(Number(row.other), 0, 'no unnamed movement type, so the remainder bucket is zero');
  assert.equal(
    Number(row.purchased) + Number(row.received) + Number(row.returned)
      - Number(row.sold) - Number(row.consumed) + Number(row.other),
    Number(row.net),
    'the named buckets plus the remainder add up to the net movement',
  );
  assert.equal(Number(row.balance), 6, 'the closing colour balance matches the ledger');
  assert.equal(Number(flow.metrics.total), 3, 'the headline metric is the sold quantity');
  assert.equal(Number(flow.metrics.average), 2, 'the second metric is the consumed quantity');
  const flowTable = (await db.query(`select * from public.report_table_display('${BRANCH}','colorFlow',null,null,current_date,null,null,null,'EGP')`)).rows[0];
  assert.equal(Number(flowTable.totals.other), 0, 'the totals row sums the remainder bucket as well');
  await db.close();
});

test('colour balances respect the as-of date and the report totals', async () => {
  const db = await openDb();
  await asUser(db, MANAGER);
  const white = await makeColor(db, 'أبيض');
  await enableColors(db, CLOTH, [white]);
  const whiteVariant = await variantOf(db, CLOTH, white);
  await purchase(db, 'PI-CREP-3', [purchaseLine(CLOTH, whiteVariant, 8, 5, 'meter')]);

  const before = await report(db, 'colorBalances', null, null, '2000-01-01');
  assert.equal(before.rows.length, 0, 'nothing existed before the movements');

  const today = await report(db, 'colorBalances');
  assert.equal(today.rows.length, 1);

  const table = (await db.query(`select totals,metrics from public.report_table_display('${BRANCH}','colorBalances',null,null,current_date,
    null,null,now(),'EGP')`)).rows[0];
  assert.equal(Number(table.totals.quantity), 8, 'the report table totals the colour quantities');
  assert.equal(Number(table.metrics.count), 1, 'the report table keeps the row count');
  await db.close();
});

test('colour reports require a report permission and are closed to anon', async () => {
  const db = await openDb();
  await asUser(db, SALES_ONLY);
  await expectReject(
    () => db.query(`select * from public.report_color_display('${BRANCH}','colorBalances',null,null,current_date,'EGP')`),
    'a user without a report or inventory permission is refused', '42501');

  const anon = (await db.query(`select has_function_privilege('anon','public.report_color_display(uuid,text,date,date,date,text)','execute') as ok`)).rows[0].ok;
  assert.equal(anon, false, 'anon cannot execute the colour report');

  const authenticated = (await db.query(`select has_function_privilege('authenticated','public.report_color_display(uuid,text,date,date,date,text)','execute') as ok`)).rows[0].ok;
  assert.equal(authenticated, true, 'authenticated roles can execute the colour report');

  await asUser(db, MANAGER);
  await expectReject(
    () => db.query(`select * from public.report_color_display('${BRANCH}','unknownKind',null,null,current_date,'EGP')`),
    'an unknown colour report kind is refused', '22023');
  await db.close();
});
