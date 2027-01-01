import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { asSuperuser, asUser, createTestDb, expectReject } from './harness.mjs';

// Colour as a real inventory dimension for every stocked item (migrations 20261231170000 and
// 20261231180000): raw materials track colours exactly like finished goods, a colour-tracked item
// cannot move without a colour, production output may be received under a different colour than
// the issued material, and opening balances are reclassified without changing quantity or value.

const ORG = randomUUID();
const BRANCH = randomUUID();
const WH_A = randomUUID();
const WH_B = randomUUID();
const WH_FG = randomUUID();
const CLOTH = randomUUID();      // raw material that will track colours
const PLAIN = randomUUID();      // raw material that never tracks colours
const SHIRT = randomUUID();      // finished good that tracks colours
const SUPPLIER = randomUUID();
const CUSTOMER = randomUUID();
const MANAGER = randomUUID();
const VIEWER = randomUUID();

async function seed(db) {
  await asSuperuser(db);
  await db.exec(`
    insert into public.organizations(id,code,name_ar,name_en,base_currency)
    values ('${ORG}','CINV','مخزون ألوان','Colour Inventory','EGP');
    insert into public.branches(id,organization_id,code,name_ar,name_en)
    values ('${BRANCH}','${ORG}','B','فرع الألوان','Colour branch');
    insert into public.units_of_measure(code,name_ar,name_en)
    values ('piece','قطعة','Piece'),('meter','متر','Meter') on conflict (code) do nothing;
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG}','raw_material','خامة','Raw material',true),
           ('${ORG}','finished_good','منتج تام','Finished good',true)
    on conflict (organization_id,code) do nothing;
    insert into public.warehouses(id,branch_id,code,name_ar,name_en,warehouse_type)
    values ('${WH_A}','${BRANCH}','WH-A','المخزن الرئيسي','Main warehouse','raw_materials'),
           ('${WH_B}','${BRANCH}','WH-B','مخزن ثانٍ','Second warehouse','raw_materials'),
           ('${WH_FG}','${BRANCH}','WH-FG','مخزن الإنتاج التام','Finished goods','finished_goods');
    insert into public.products(id,organization_id,sku,name_ar,name_en,product_kind,base_unit)
    values ('${CLOTH}','${ORG}','RM-CLOTH','قماش وتر بروف','Waterproof fabric','raw_material','meter'),
           ('${PLAIN}','${ORG}','RM-PLAIN','خيط','Thread','raw_material','piece'),
           ('${SHIRT}','${ORG}','FG-TSHIRT','تيشيرت','T-Shirt','finished_good','piece');
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind)
    values ('${SUPPLIER}','${ORG}','SUP-1','مورد الأقمشة','Fabric supplier','supplier'),
           ('${CUSTOMER}','${ORG}','CUS-1','عميل الجملة','Wholesale customer','customer');

    insert into auth.users(id,email) values
      ('${MANAGER}','cinv.manager@dbtest.local'),('${VIEWER}','cinv.viewer@dbtest.local');
    insert into public.profiles(id,display_name,preferred_language)
    values ('${MANAGER}','Colour inventory manager','ar'),('${VIEWER}','Colour inventory viewer','ar')
    on conflict (id) do nothing;

    insert into public.roles(code,name_ar,name_en)
    values ('cinv_manager','مدير مخزون ألوان','Colour inventory manager'),
           ('cinv_viewer','مشاهد مخزون','Inventory viewer') on conflict (code) do nothing;

    insert into public.permissions(code,description_ar,description_en)
    values ('colors.manage','إدارة الألوان','Manage colours'),
           ('colors.view','عرض الألوان','View colours'),
           ('products.manage','إدارة الأصناف','Manage items'),
           ('inventory.move','حركة المخزون','Move inventory'),
           ('inventory.view','عرض المخزون','View inventory'),
           ('purchases.create','إنشاء المشتريات','Create purchases'),
           ('purchases.post','ترحيل المشتريات','Post purchases'),
           ('production.manage','إدارة التصنيع','Manage production'),
           ('sales.create','إنشاء المبيعات','Create sales'),
           ('sales.post','ترحيل المبيعات','Post sales'),
           ('sales.manage','إدارة المبيعات','Manage sales')
    on conflict (code) do nothing;

    insert into public.role_permissions(role_id,permission_id)
    select r.id,p.id from public.roles r cross join public.permissions p
    where r.code='cinv_manager' on conflict do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id,p.id from public.roles r cross join public.permissions p
    where r.code='cinv_viewer' and p.code in ('inventory.view','colors.view') on conflict do nothing;

    insert into public.user_roles(user_id,role_id)
    select v.uid, r.id from (values ('${MANAGER}'::uuid),('${VIEWER}'::uuid)) v(uid)
    join public.roles r on r.code = case when v.uid='${MANAGER}'::uuid then 'cinv_manager' else 'cinv_viewer' end;
    insert into public.user_branch_access(user_id,branch_id)
    values ('${MANAGER}','${BRANCH}'),('${VIEWER}','${BRANCH}');

    insert into public.chart_of_accounts(organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${ORG}','1300','مخزون الخامات','Raw inventory','asset','debit'),
           ('${ORG}','1320','مخزون الإنتاج التام','Finished goods','asset','debit'),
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
    values ('${ORG}','CINV-CURRENT',date_trunc('month',current_date)::date,(date_trunc('month',current_date)+interval '1 month - 1 day')::date,'open');
  `);
}

async function openDb() {
  const db = await createTestDb();
  await seed(db);
  return db;
}

async function makeColor(db, nameAr, hex = null) {
  const { rows } = await db.query(`select public.create_color('${ORG}', $1, null, $2, null) as id`, [nameAr, hex]);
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

async function balanceOf(db, productId, variantId = null) {
  const { rows } = await db.query(`
    select coalesce(sum(quantity_in - quantity_out),0)::float8 as quantity
    from public.stock_movements
    where product_id='${productId}' and warehouse_id='${WH_A}'
      and variant_id is not distinct from ${variantId ? `'${variantId}'` : 'null'}`);
  return rows[0].quantity;
}

test('a raw material can be switched to colour tracking at any time', async () => {
  const db = await openDb();
  await asUser(db, MANAGER);
  const white = await makeColor(db, 'أبيض');
  const black = await makeColor(db, 'أسود');

  await enableColors(db, CLOTH, [white, black]);

  const product = (await db.query(`select has_colors from public.products where id='${CLOTH}'`)).rows[0];
  assert.equal(product.has_colors, true, 'raw material is marked colour managed');
  assert.ok(await variantOf(db, CLOTH, white), 'white variant exists on the raw material');
  assert.ok(await variantOf(db, CLOTH, black), 'black variant exists on the raw material');

  await enableColors(db, CLOTH, [white, black]);
  const count = (await db.query(`select count(*)::int as n from public.product_variants where product_id='${CLOTH}'`)).rows[0].n;
  assert.equal(count, 2, 'enabling the same colours twice creates no duplicates');

  await expectReject(
    () => db.query(`select public.set_product_colors('${CLOTH}', array['${randomUUID()}']::uuid[], true)`),
    'a colour that is not in the item organization is refused', '23514');

  await asUser(db, VIEWER);
  await expectReject(
    () => db.query(`select public.set_product_colors('${CLOTH}', array['${white}']::uuid[], true)`),
    'a viewer cannot change item colours', '42501');
  await db.close();
});

test('a colour-tracked item cannot move stock without a colour, and imports still can', async () => {
  const db = await openDb();
  await asUser(db, MANAGER);
  const white = await makeColor(db, 'أبيض');
  await enableColors(db, CLOTH, [white]);
  const whiteVariant = await variantOf(db, CLOTH, white);

  const line = (variant) => `[{"product_id":"${CLOTH}"${variant ? `,"variant_id":"${variant}"` : ''},"received_quantity":10,"accepted_quantity":10,"rejected_quantity":0,"unit_price":5,"discount_amount":0,"unit_code":"meter","conversion_to_base":1}]`;
  const buy = (variant, number) => db.query(
    `select public.create_purchase_invoice_one_step('${ORG}','${BRANCH}','${SUPPLIER}','${WH_A}','${number}',current_date,'EGP',1,'${line(variant)}'::jsonb,true,0,0,'[]'::jsonb) as id`);

  // A purchase may arrive before its colours are known: the receipt lands unclassified and the
  // allocation screen splits it later (20270101090000 makes the purchase context optional).
  await buy(null, 'PI-GUARD-1');
  assert.equal(await balanceOf(db, CLOTH, null), 10, 'the uncoloured purchase lands in the unclassified bucket');

  await buy(whiteVariant, 'PI-GUARD-2');
  assert.equal(await balanceOf(db, CLOTH, whiteVariant), 10);

  // An issue still leaves by colour: selling this item without one stays refused.
  await expectReject(
    () => db.query(`select public.create_sales_invoice_one_step('${ORG}','${BRANCH}','${CUSTOMER}','${WH_A}','SI-GUARD-1',current_date,'EGP',1,'[{"product_id":"${CLOTH}","quantity":1,"unit_price":80,"discount_amount":0,"unit_code":"meter","conversion_to_base":1}]'::jsonb,true,0)`),
    'a sale without the colour is still refused', '23514');

  // Imports and repairs run without a user session, so historical rows can still be loaded.
  await asSuperuser(db);
  await db.exec(`
    insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,variant_id,
      movement_date,movement_type,quantity_in,quantity_out,unit_cost,entered_quantity,unit_code,conversion_to_base)
    values ('${ORG}','${BRANCH}','${WH_A}','${CLOTH}',null,current_date,'opening',5,0,5,5,'meter',1)`);
  assert.equal(await balanceOf(db, CLOTH, null), 15, 'the import keeps its unclassified bucket');

  await asUser(db, MANAGER);
  await expectReject(
    () => db.query(`select public.set_product_colors('${CLOTH}', null, false)`),
    'tracking cannot be switched off once colour movements exist', '23514');
  await db.close();
});

test('buying one raw material in three colours fills three colour balances', async () => {
  const db = await openDb();
  await asUser(db, MANAGER);
  const white = await makeColor(db, 'أبيض');
  const black = await makeColor(db, 'أسود');
  const navy = await makeColor(db, 'كحلي');
  await enableColors(db, CLOTH, [white, black, navy]);

  const lines = [
    { color: white, quantity: 200, price: 10 },
    { color: black, quantity: 150, price: 10 },
    { color: navy, quantity: 125, price: 10 },
  ].map(line => `{"product_id":"${CLOTH}","variant_id":"${null}","received_quantity":${line.quantity},"accepted_quantity":${line.quantity},"rejected_quantity":0,"unit_price":${line.price},"discount_amount":0,"unit_code":"meter","conversion_to_base":1}`);

  // One purchase line per colour, each pointing at its own colour variant.
  const linePayload = [];
  for (const line of [
    { color: white, quantity: 200, price: 10 },
    { color: black, quantity: 150, price: 10 },
    { color: navy, quantity: 125, price: 10 },
  ]) {
    const variant = await variantOf(db, CLOTH, line.color);
    linePayload.push(`{"product_id":"${CLOTH}","variant_id":"${variant}","received_quantity":${line.quantity},"accepted_quantity":${line.quantity},"rejected_quantity":0,"unit_price":${line.price},"discount_amount":0,"unit_code":"meter","conversion_to_base":1}`);
  }
  assert.equal(lines.length, 3);

  await db.query(`select public.create_purchase_invoice_one_step('${ORG}','${BRANCH}','${SUPPLIER}','${WH_A}','PI-COL-1',current_date,'EGP',1,'[${linePayload.join(',')}]'::jsonb,true,0,0,'[]'::jsonb) as id`);

  const whiteVariant = await variantOf(db, CLOTH, white);
  const blackVariant = await variantOf(db, CLOTH, black);
  const navyVariant = await variantOf(db, CLOTH, navy);
  assert.equal(await balanceOf(db, CLOTH, whiteVariant), 200);
  assert.equal(await balanceOf(db, CLOTH, blackVariant), 150);
  assert.equal(await balanceOf(db, CLOTH, navyVariant), 125);

  const total = (await db.query(`
    select coalesce(sum(quantity_in - quantity_out),0)::float8 as q
    from public.stock_movements where product_id='${CLOTH}'`)).rows[0].q;
  assert.equal(total, 475, 'item total equals the sum of its colour balances');

  const perColor = await db.query(`
    select color_name_ar, quantity::float8 as quantity, quantity_in::float8 as quantity_in
    from public.stock_balances_by_color where product_id='${CLOTH}' and warehouse_id='${WH_A}'
    order by color_name_ar`);
  assert.deepEqual(perColor.rows.map(row => [row.color_name_ar, row.quantity, row.quantity_in]).sort(), [
    ['أسود', 150, 150], ['أبيض', 200, 200], ['كحلي', 125, 125],
  ].sort());
  await db.close();
});

test('stock transfer moves one colour between warehouses without touching the item total', async () => {
  const db = await openDb();
  await asUser(db, MANAGER);
  const white = await makeColor(db, 'أبيض');
  await enableColors(db, CLOTH, [white]);
  const whiteVariant = await variantOf(db, CLOTH, white);

  await db.query(`select public.create_purchase_invoice_one_step('${ORG}','${BRANCH}','${SUPPLIER}','${WH_A}','PI-COL-2',current_date,'EGP',1,'[{"product_id":"${CLOTH}","variant_id":"${whiteVariant}","received_quantity":100,"accepted_quantity":100,"rejected_quantity":0,"unit_price":10,"discount_amount":0,"unit_code":"meter","conversion_to_base":1}]'::jsonb,true,0,0,'[]'::jsonb) as id`);

  const transferId = randomUUID();
  await asSuperuser(db);
  await db.exec(`
    insert into public.stock_transfers(id,organization_id,branch_id,transfer_number,transfer_date,source_warehouse_id,destination_warehouse_id,status)
    values ('${transferId}','${ORG}','${BRANCH}','TR-COL-1',current_date,'${WH_A}','${WH_B}','draft');
    insert into public.stock_transfer_lines(transfer_id,product_id,variant_id,entered_quantity,unit_code,conversion_to_base)
    values ('${transferId}','${CLOTH}','${whiteVariant}',40,'meter',1);
  `);
  await asUser(db, MANAGER);
  await db.exec(`select public.post_stock_transfer('${transferId}')`);

  assert.equal(await balanceOf(db, CLOTH, whiteVariant), 60, 'source warehouse keeps the remainder');
  const destination = (await db.query(`
    select coalesce(sum(quantity_in - quantity_out),0)::float8 as q from public.stock_movements
    where product_id='${CLOTH}' and warehouse_id='${WH_B}' and variant_id='${whiteVariant}'`)).rows[0].q;
  assert.equal(destination, 40, 'destination warehouse holds the same colour');
  await db.close();
});

test('materials are issued by colour and the output is received under a different colour', async () => {
  const db = await openDb();
  await asUser(db, MANAGER);
  const white = await makeColor(db, 'أبيض');
  const red = await makeColor(db, 'أحمر');
  await enableColors(db, CLOTH, [white]);
  await enableColors(db, SHIRT, [red]);
  const whiteVariant = await variantOf(db, CLOTH, white);
  const redVariant = await variantOf(db, SHIRT, red);

  await db.query(`select public.create_purchase_invoice_one_step('${ORG}','${BRANCH}','${SUPPLIER}','${WH_A}','PI-COL-3',current_date,'EGP',1,'[{"product_id":"${CLOTH}","variant_id":"${whiteVariant}","received_quantity":100,"accepted_quantity":100,"rejected_quantity":0,"unit_price":10,"discount_amount":0,"unit_code":"meter","conversion_to_base":1}]'::jsonb,true,0,0,'[]'::jsonb) as id`);

  const orderId = randomUUID();
  const materialId = randomUUID();
  await asSuperuser(db);
  await db.exec(`
    insert into public.production_orders(id,organization_id,branch_id,order_number,product_id,variant_id,planned_quantity,status,manufacturing_unit_cost)
    values ('${orderId}','${ORG}','${BRANCH}','PO-COL-1','${SHIRT}','${redVariant}',100,'released',0);
    insert into public.production_order_materials(id,production_order_id,material_product_id,variant_id,unit_code,planned_quantity)
    values ('${materialId}','${orderId}','${CLOTH}','${whiteVariant}','meter',50);
  `);
  await asUser(db, MANAGER);
  await db.exec(`select public.issue_production_materials_selected('${orderId}','${WH_A}','[{"material_id":"${materialId}","quantity":50}]'::jsonb)`);

  assert.equal(await balanceOf(db, CLOTH, whiteVariant), 50, 'white material was issued, not the red shirt colour');

  await asSuperuser(db);
  await db.exec(`update public.production_orders set status='ready_to_receive' where id='${orderId}'`);
  await asUser(db, MANAGER);

  await expectReject(
    () => db.query(`select private.receive_production_output_impl('${orderId}','${WH_FG}',10,10,0,current_date,null,'${whiteVariant}')`),
    'a colour from another item cannot be received', '23514');

  // Receiving in red while the material was white is the normal case, not an exception.
  await db.query(`select private.receive_production_output_impl('${orderId}','${WH_FG}',100,100,0,current_date,null,'${redVariant}')`);
  const redBalance = (await db.query(`
    select coalesce(sum(quantity_in - quantity_out),0)::float8 as q from public.stock_movements
    where product_id='${SHIRT}' and variant_id='${redVariant}'`)).rows[0].q;
  assert.equal(redBalance, 100, 'finished goods arrived under the red colour');

  // The public wrapper must forward the chosen colour to the implementation.
  const wrapper = (await db.query(`select pg_get_functiondef('public.receive_production_output(uuid,uuid,numeric,numeric,numeric,date,text,uuid)'::regprocedure) as d`)).rows[0].d;
  assert.match(wrapper, /receive_production_output_impl\(p_order_id,p_warehouse_id,p_received_quantity,p_accepted_quantity,p_rejected_quantity,p_receipt_date,p_notes,p_variant_id\)/);
  assert.match(wrapper, /link_quality_receipt_impl/);
  await db.close();
});

test('selling and returning a colour keeps the right colour balance', async () => {
  const db = await openDb();
  await asUser(db, MANAGER);
  const red = await makeColor(db, 'أحمر');
  await enableColors(db, SHIRT, [red]);
  const redVariant = await variantOf(db, SHIRT, red);

  await db.query(`select public.create_purchase_invoice_one_step('${ORG}','${BRANCH}','${SUPPLIER}','${WH_A}','PI-COL-4',current_date,'EGP',1,'[{"product_id":"${SHIRT}","variant_id":"${redVariant}","received_quantity":100,"accepted_quantity":100,"rejected_quantity":0,"unit_price":50,"discount_amount":0,"unit_code":"piece","conversion_to_base":1}]'::jsonb,true,0,0,'[]'::jsonb) as id`);

  const invoiceId = (await db.query(`select public.create_sales_invoice_one_step('${ORG}','${BRANCH}','${CUSTOMER}','${WH_A}','SI-COL-1',current_date,'EGP',1,'[{"product_id":"${SHIRT}","variant_id":"${redVariant}","quantity":30,"unit_price":80,"discount_amount":0,"unit_code":"piece","conversion_to_base":1}]'::jsonb,true,0) as id`)).rows[0].id;
  assert.equal(await balanceOf(db, SHIRT, redVariant), 70, 'sale took the red colour');

  await expectReject(
    () => db.query(`select public.create_sales_invoice_one_step('${ORG}','${BRANCH}','${CUSTOMER}','${WH_A}','SI-COL-2',current_date,'EGP',1,'[{"product_id":"${SHIRT}","variant_id":"${redVariant}","quantity":500,"unit_price":80,"discount_amount":0,"unit_code":"piece","conversion_to_base":1}]'::jsonb,true,0)`),
    'a sale cannot exceed the colour balance', '23514');

  const allocationId = (await db.query(`
    select a.id from public.sales_invoice_allocations a
    join public.document_lines il on il.id=a.invoice_line_id
    where il.document_id='${invoiceId}' and il.variant_id='${redVariant}'`)).rows[0].id;
  const returnId = (await db.query(`select public.create_sales_return_draft('${invoiceId}','SR-COL-1',current_date,'${WH_A}','[{"allocation_id":"${allocationId}","returned_quantity":10,"accepted_quantity":10,"rejected_quantity":0}]'::jsonb,'مرتجع لون',null) as id`)).rows[0].id;
  await db.exec(`select public.post_sales_return('${returnId}')`);
  assert.equal(await balanceOf(db, SHIRT, redVariant), 80, 'the return came back to the red colour');
  await db.close();
});

test('opening balances are allocated to colours without changing quantity or value', async () => {
  const db = await openDb();
  await asUser(db, MANAGER);
  const white = await makeColor(db, 'أبيض');
  const black = await makeColor(db, 'أسود');
  const navy = await makeColor(db, 'كحلي');
  await enableColors(db, CLOTH, [white, black, navy]);

  // Historical balance: 475 m at 12 per metre, still unclassified.
  await asSuperuser(db);
  await db.exec(`
    insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,variant_id,
      movement_date,movement_type,quantity_in,quantity_out,unit_cost,entered_quantity,unit_code,conversion_to_base)
    values ('${ORG}','${BRANCH}','${WH_A}','${CLOTH}',null,current_date - 30,'opening',475,0,12,475,'meter',1);
  `);
  const valueBefore = (await db.query(`select coalesce(sum(quantity_in*unit_cost - quantity_out*unit_cost),0)::float8 as v from public.stock_movements where product_id='${CLOTH}'`)).rows[0].v;
  assert.equal(valueBefore, 5700);

  await asUser(db, MANAGER);
  // A partial allocation must be explicit about leaving the remainder unclassified.
  await expectReject(
    () => db.query(`select public.post_stock_color_allocation('${WH_A}','${CLOTH}','[{"color_id":"${white}","quantity":200}]'::jsonb, null, false)`),
    'partial allocation without an explicit remainder is refused', '23514');
  await expectReject(
    () => db.query(`select public.post_stock_color_allocation('${WH_A}','${CLOTH}','[{"color_id":"${white}","quantity":500}]'::jsonb, null, true)`),
    'allocation cannot exceed the unclassified balance', '23514');

  // Allocate part of the balance on purpose and keep the rest unclassified...
  const allocationId = (await db.query(`
    select public.post_stock_color_allocation('${WH_A}','${CLOTH}',
      '[{"color_id":"${white}","quantity":200},{"color_id":"${black}","quantity":100}]'::jsonb,
      'توزيع أولي', true) as id`)).rows[0].id;
  assert.ok(allocationId);
  assert.equal(await balanceOf(db, CLOTH, await variantOf(db, CLOTH, white)), 200);
  assert.equal(await balanceOf(db, CLOTH, null), 175, 'the remainder stays unclassified on purpose');

  // ...then complete it later with the rest of the balance.
  await db.query(`select public.post_stock_color_allocation('${WH_A}','${CLOTH}','[{"color_id":"${navy}","quantity":175}]'::jsonb, 'استكمال التوزيع', false)`);

  const total = (await db.query(`select coalesce(sum(quantity_in - quantity_out),0)::float8 as q from public.stock_movements where product_id='${CLOTH}'`)).rows[0].q;
  assert.equal(total, 475, 'item quantity is unchanged by the allocation');
  const valueAfter = (await db.query(`select coalesce(sum(quantity_in*unit_cost - quantity_out*unit_cost),0)::float8 as v from public.stock_movements where product_id='${CLOTH}'`)).rows[0].v;
  assert.equal(valueAfter, valueBefore, 'item value is unchanged by the allocation');
  assert.equal(await balanceOf(db, CLOTH, null), 0, 'the unclassified bucket is emptied by a full allocation');

  const perColor = await db.query(`
    select color_name_ar, quantity::float8 as quantity from public.stock_balances_by_color
    where product_id='${CLOTH}' and warehouse_id='${WH_A}'`);
  assert.deepEqual(perColor.rows.filter(row => row.quantity !== 0).map(row => [row.color_name_ar, row.quantity]).sort(), [
    ['أسود', 100], ['أبيض', 200], ['كحلي', 175],
  ].sort());

  const audit = (await db.query(`
    select count(*)::int as n from public.audit_log
    where entity_id='${allocationId}' and action='inventory.color_allocation_posted'`)).rows[0].n;
  assert.equal(audit, 1, 'the allocation is audited');

  // Reversing the first allocation returns its quantities to the unclassified bucket.
  await db.query(`select public.reverse_stock_color_allocation('${allocationId}', 'تصحيح التوزيع')`);
  assert.equal(await balanceOf(db, CLOTH, await variantOf(db, CLOTH, white)), 0, 'reversal removes the allocated white');
  assert.equal(await balanceOf(db, CLOTH, null), 300, 'reversed quantities return to the unclassified bucket');
  const reversed = (await db.query(`select status from public.stock_color_allocations where id='${allocationId}'`)).rows[0];
  assert.equal(reversed.status, 'reversed');
  await db.close();
});

test('items without colour tracking keep working exactly as before', async () => {
  const db = await openDb();
  await asUser(db, MANAGER);
  const { rows } = await db.query(`select has_colors from public.products where id='${PLAIN}'`);
  assert.equal(rows[0].has_colors, false);

  await db.query(`select public.create_purchase_invoice_one_step('${ORG}','${BRANCH}','${SUPPLIER}','${WH_A}','PI-PLAIN-1',current_date,'EGP',1,'[{"product_id":"${PLAIN}","received_quantity":25,"accepted_quantity":25,"rejected_quantity":0,"unit_price":2,"discount_amount":0,"unit_code":"piece","conversion_to_base":1}]'::jsonb,true,0,0,'[]'::jsonb) as id`);
  assert.equal(await balanceOf(db, PLAIN), 25, 'a plain item moves without any colour');

  await expectReject(
    () => db.query(`select public.post_stock_color_allocation('${WH_A}','${PLAIN}','[{"color_id":"${randomUUID()}","quantity":1}]'::jsonb, null, true)`),
    'allocating an item that does not track colours is refused', '22023');
  await db.close();
});
