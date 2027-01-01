import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { asSuperuser, asUser, createTestDb, expectReject } from './harness.mjs';

// Colour workflow (migration 20270101090000):
//   * a purchase may arrive without a colour and be split later,
//   * the split never changes the item quantity, its value, the invoice or the ledger,
//   * a file of rows is one transaction,
//   * an item colour can be unlinked only when nothing still depends on it, and linked again,
//   * a reversal always explains itself and cannot run twice.

const ORG = randomUUID();
const BRANCH = randomUUID();
const WH_A = randomUUID();
const WH_B = randomUUID();
const CLOTH = randomUUID();
const SHIRT = randomUUID();
const SUPPLIER = randomUUID();
const CUSTOMER = randomUUID();
const MANAGER = randomUUID();
const VIEWER = randomUUID();

async function seed(db) {
  await asSuperuser(db);
  await db.exec(`
    insert into public.organizations(id,code,name_ar,name_en,base_currency)
    values ('${ORG}','CWF','سير عمل الألوان','Colour workflow','EGP');
    insert into public.branches(id,organization_id,code,name_ar,name_en)
    values ('${BRANCH}','${ORG}','B','فرع سير العمل','Workflow branch');
    insert into public.units_of_measure(code,name_ar,name_en)
    values ('piece','قطعة','Piece'),('meter','متر','Meter') on conflict (code) do nothing;
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG}','raw_material','خامة','Raw material',true),
           ('${ORG}','finished_good','منتج تام','Finished good',true)
    on conflict (organization_id,code) do nothing;
    insert into public.warehouses(id,branch_id,code,name_ar,name_en,warehouse_type)
    values ('${WH_A}','${BRANCH}','WH-A','المخزن الرئيسي','Main warehouse','raw_materials'),
           ('${WH_B}','${BRANCH}','WH-B','مخزن ثانٍ','Second warehouse','raw_materials');
    insert into public.products(id,organization_id,sku,name_ar,name_en,product_kind,base_unit)
    values ('${CLOTH}','${ORG}','WF-CLOTH','قماش سير العمل','Workflow fabric','raw_material','meter'),
           ('${SHIRT}','${ORG}','WF-SHIRT','تيشيرت سير العمل','Workflow shirt','finished_good','piece');
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind)
    values ('${SUPPLIER}','${ORG}','WF-SUP','مورد سير العمل','Workflow supplier','supplier'),
           ('${CUSTOMER}','${ORG}','WF-CUS','عميل سير العمل','Workflow customer','customer');

    insert into auth.users(id,email) values
      ('${MANAGER}','cwf.manager@dbtest.local'),('${VIEWER}','cwf.viewer@dbtest.local');
    insert into public.profiles(id,display_name,preferred_language)
    values ('${MANAGER}','Colour workflow manager','ar'),('${VIEWER}','Colour workflow viewer','ar')
    on conflict (id) do nothing;

    insert into public.roles(code,name_ar,name_en)
    values ('cwf_manager','مدير سير عمل','Workflow manager'),
           ('cwf_viewer','مشاهد سير عمل','Workflow viewer') on conflict (code) do nothing;

    insert into public.permissions(code,description_ar,description_en)
    values ('colors.manage','إدارة الألوان','Manage colours'),
           ('colors.view','عرض الألوان','View colours'),
           ('products.manage','إدارة الأصناف','Manage items'),
           ('inventory.move','حركة المخزون','Move inventory'),
           ('inventory.view','عرض المخزون','View inventory'),
           ('purchases.create','إنشاء المشتريات','Create purchases'),
           ('purchases.post','ترحيل المشتريات','Post purchases'),
           ('sales.create','إنشاء المبيعات','Create sales'),
           ('sales.post','ترحيل المبيعات','Post sales'),
           ('sales.manage','إدارة المبيعات','Manage sales')
    on conflict (code) do nothing;

    insert into public.role_permissions(role_id,permission_id)
    select r.id,p.id from public.roles r cross join public.permissions p
    where r.code='cwf_manager' on conflict do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id,p.id from public.roles r cross join public.permissions p
    where r.code='cwf_viewer' and p.code in ('inventory.view','colors.view') on conflict do nothing;

    insert into public.user_roles(user_id,role_id)
    select v.uid, r.id from (values ('${MANAGER}'::uuid),('${VIEWER}'::uuid)) v(uid)
    join public.roles r on r.code = case when v.uid='${MANAGER}'::uuid then 'cwf_manager' else 'cwf_viewer' end;
    insert into public.user_branch_access(user_id,branch_id)
    values ('${MANAGER}','${BRANCH}'),('${VIEWER}','${BRANCH}');

    insert into public.chart_of_accounts(organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${ORG}','1300','مخزون الخامات','Raw inventory','asset','debit'),
           ('${ORG}','1320','مخزون الإنتاج التام','Finished goods','asset','debit'),
           ('${ORG}','2100','الموردون','Suppliers','liability','credit'),
           ('${ORG}','1200','العملاء','Customers','asset','debit'),
           ('${ORG}','4100','المبيعات','Sales','revenue','credit'),
           ('${ORG}','5100','تكلفة المبيعات','Cost of sales','cost_of_sales','debit')
    on conflict (organization_id,account_code) do nothing;
    insert into public.financial_periods(organization_id,period_code,start_date,end_date,status)
    values ('${ORG}','CWF-CURRENT',date_trunc('month',current_date)::date,(date_trunc('month',current_date)+interval '1 month - 1 day')::date,'open');
  `);
}

async function openDb() {
  const db = await createTestDb();
  await seed(db);
  return db;
}

const makeColor = async (db, nameAr) => (await db.query(`select public.create_color('${ORG}', $1, null, null, null) as id`, [nameAr])).rows[0].id;

async function enableColors(db, productId, colorIds) {
  await db.query(`select public.set_product_colors('${productId}', array[${colorIds.map(id => `'${id}'`).join(',')}]::uuid[])`);
}

async function variantOf(db, productId, colorId) {
  const { rows } = await db.query(
    `select id, is_active from public.product_variants where product_id='${productId}' and color_id='${colorId}' and size_code is null`);
  return rows[0] || null;
}

async function balance(db, productId, variantId = null, warehouseId = WH_A) {
  const { rows } = await db.query(`
    select coalesce(sum(quantity_in - quantity_out),0)::float8 as q
    from public.stock_movements
    where product_id='${productId}' and warehouse_id='${warehouseId}'
      and variant_id is not distinct from ${variantId ? `'${variantId}'` : 'null'}`);
  return rows[0].q;
}

async function productQuantity(db, productId) {
  const { rows } = await db.query(`
    select coalesce(sum(quantity_in - quantity_out),0)::float8 as q
    from public.stock_movements where product_id='${productId}'`);
  return rows[0].q;
}

async function productValue(db, productId) {
  const { rows } = await db.query(`
    select coalesce(sum((quantity_in - quantity_out) * unit_cost),0)::float8 as v
    from public.stock_movements where product_id='${productId}'`);
  return rows[0].v;
}

async function purchase(db, number, lines, warehouseId = WH_A) {
  const { rows } = await db.query(
    `select public.create_purchase_invoice_one_step('${ORG}','${BRANCH}','${SUPPLIER}','${warehouseId}','${number}',current_date,'EGP',1,$1::jsonb,true,0,0,'[]'::jsonb) as id`,
    [JSON.stringify(lines)]);
  return rows[0].id;
}

const purchaseLine = (quantity, price = 5, variantId = null) => ({
  product_id: CLOTH, variant_id: variantId, received_quantity: quantity, accepted_quantity: quantity,
  rejected_quantity: 0, unit_price: price, discount_amount: 0, unit_code: "meter", conversion_to_base: 1,
});

async function allocate(db, lines, options = {}) {
  const { rows } = await db.query(`select public.post_stock_color_allocation($1,$2,$3::jsonb,$4,$5) as id`, [
    options.warehouseId || WH_A, options.productId || CLOTH, JSON.stringify(lines),
    options.notes ?? null, options.keepRemainder ?? false,
  ]);
  return rows[0].id;
}

test('a purchase without a colour is split later without touching quantity, value, invoice or ledger', async () => {
  const db = await openDb();
  await asUser(db, MANAGER);
  const black = await makeColor(db, 'أسود');
  const white = await makeColor(db, 'أبيض');
  await enableColors(db, CLOTH, [black, white]);

  await purchase(db, 'PI-WF-1', [purchaseLine(1000)]);
  assert.equal(await balance(db, CLOTH, null), 1000, 'the whole receipt is unclassified');
  const valueBefore = await productValue(db, CLOTH);
  const journalsBefore = (await db.query(`select count(*)::int as n from public.journals`)).rows[0].n;
  const invoiceLines = async () => (await db.query(`
    select count(*)::int as lines, coalesce(sum(quantity),0)::float8 as quantity, coalesce(sum(unit_price),0)::float8 as price
    from public.document_lines l join public.documents d on d.id = l.document_id
    where d.document_number='PI-WF-1'`)).rows[0];
  const invoiceBefore = await invoiceLines();

  await allocate(db, [{ color_id: black, quantity: 600 }, { color_id: white, quantity: 400 }]);

  const unclassifiedAll = (await db.query(`
    select coalesce(sum(quantity_in - quantity_out),0)::float8 as q from public.stock_movements
    where product_id='${CLOTH}' and variant_id is null`)).rows[0].q;
  assert.equal(unclassifiedAll, 0, 'nothing is left unclassified');
  assert.equal(await balance(db, CLOTH, (await variantOf(db, CLOTH, black)).id), 600);
  assert.equal(await balance(db, CLOTH, (await variantOf(db, CLOTH, white)).id), 400);
  assert.equal(await productQuantity(db, CLOTH), 1000, 'item quantity is unchanged');
  assert.equal(await productValue(db, CLOTH), valueBefore, 'item value is unchanged');
  assert.equal((await db.query(`select count(*)::int as n from public.journals`)).rows[0].n, journalsBefore, 'no journal is created');
  assert.deepEqual(await invoiceLines(), invoiceBefore, 'the purchase invoice keeps its lines and prices');
  assert.equal((await db.query(`select count(*)::int as n from public.documents where document_number='PI-WF-1'`)).rows[0].n, 1,
    'no extra purchase document is created');
  await db.close();
});

test('a partial allocation keeps the remainder and a second pass completes it', async () => {
  const db = await openDb();
  await asUser(db, MANAGER);
  const black = await makeColor(db, 'أسود');
  const white = await makeColor(db, 'أبيض');
  const navy = await makeColor(db, 'كحلي');
  await enableColors(db, CLOTH, [black, white, navy]);
  await purchase(db, 'PI-WF-2', [purchaseLine(1000)]);

  await expectReject(
    () => allocate(db, [{ color_id: black, quantity: 400 }]),
    'a partial allocation needs the explicit remainder flag', '23514');

  await allocate(db, [{ color_id: black, quantity: 400 }], { keepRemainder: true });
  assert.equal(await balance(db, CLOTH, null), 600);
  assert.equal(await productQuantity(db, CLOTH), 1000);

  await allocate(db, [{ color_id: white, quantity: 300 }], { keepRemainder: true });
  assert.equal(await balance(db, CLOTH, null), 300);

  await allocate(db, [{ color_id: navy, quantity: 300 }]);
  assert.equal(await balance(db, CLOTH, null), 0);
  assert.equal(await productQuantity(db, CLOTH), 1000, 'the item total never moved');
  await db.close();
});

test('an allocation cannot exceed the unclassified balance or repeat a colour', async () => {
  const db = await openDb();
  await asUser(db, MANAGER);
  const black = await makeColor(db, 'أسود');
  await enableColors(db, CLOTH, [black]);
  await purchase(db, 'PI-WF-3', [purchaseLine(100)]);

  await expectReject(() => allocate(db, [{ color_id: black, quantity: 120 }]),
    'allocating more than the unclassified balance is refused', '23514');
  await expectReject(() => allocate(db, [{ color_id: black, quantity: 10 }, { color_id: black, quantity: 10 }]),
    'the same colour twice in one allocation is refused', '22023');
  await expectReject(() => allocate(db, [{ color_id: black, quantity: 0 }]),
    'a zero quantity line is refused', '22023');
  assert.equal(await balance(db, CLOTH, null), 100, 'nothing was written by the rejected attempts');
  await db.close();
});

test('a file of colour allocations is one transaction', async () => {
  const db = await openDb();
  await asUser(db, MANAGER);
  const black = await makeColor(db, 'أسود');
  const white = await makeColor(db, 'أبيض');
  const navy = await makeColor(db, 'كحلي');
  await enableColors(db, CLOTH, [black, white]);
  await purchase(db, 'PI-WF-4', [purchaseLine(700)]);

  const rows = [
    { sku: 'WF-CLOTH', warehouse_code: 'WH-A', color_name: 'أسود', quantity: 300 },
    { sku: 'WF-CLOTH', warehouse_code: 'WH-A', color_name: 'أبيض', quantity: 200 },
    { sku: 'WF-CLOTH', warehouse_code: 'WH-A', color_name: 'كحلي', quantity: 100 },
  ];

  await expectReject(
    () => db.query(`select public.import_stock_color_allocations($1::jsonb, null)`, [JSON.stringify(rows)]),
    'an unlinked colour fails the whole file', '23514');
  assert.equal(await balance(db, CLOTH, null), 700, 'the two valid rows rolled back with the bad one');
  assert.equal((await db.query(`select count(*)::int as n from public.stock_color_allocations`)).rows[0].n, 0);

  await expectReject(
    () => db.query(`select public.import_stock_color_allocations($1::jsonb, null)`, [JSON.stringify([...rows.slice(0, 2), rows[0]])]),
    'the same item, warehouse and colour twice is refused', '23505');

  await expectReject(
    () => db.query(`select public.import_stock_color_allocations($1::jsonb, null)`, [JSON.stringify([{ sku: 'WF-CLOTH', warehouse_code: 'WH-A', color_name: 'أسود', quantity: 900 }])]),
    'the file cannot take more than the unclassified balance', '23514');

  await expectReject(
    () => db.query(`select public.import_stock_color_allocations($1::jsonb, null)`, [JSON.stringify([{ sku: 'NO-SUCH', warehouse_code: 'WH-A', color_name: 'أسود', quantity: 10 }])]),
    'an unknown item code is refused', 'P0002');

  const posted = (await db.query(`select public.import_stock_color_allocations($1::jsonb, 'ملف') as result`, [
    JSON.stringify(rows.slice(0, 2))])).rows[0].result;
  assert.equal(posted.rows, 2);
  assert.equal(posted.quantity, 500);
  assert.equal(await balance(db, CLOTH, (await variantOf(db, CLOTH, black)).id), 300);
  assert.equal(await balance(db, CLOTH, (await variantOf(db, CLOTH, white)).id), 200);
  assert.equal(await balance(db, CLOTH, null), 200, 'the rest stays unclassified on purpose');
  assert.equal(await productQuantity(db, CLOTH), 700);
  await db.close();
});

test('an unused item colour can be unlinked, the catalogue keeps it, and it can come back', async (t) => {
  const db = await openDb();
  await asUser(db, MANAGER);
  const black = await makeColor(db, 'أسود');
  const white = await makeColor(db, 'أبيض');
  await enableColors(db, CLOTH, [black, white]);
  const whiteVariant = await variantOf(db, CLOTH, white);

  const result = (await db.query(`select public.unlink_product_color('${CLOTH}','${white}') as r`)).rows[0].r;
  assert.equal(result.removed_variants, 1, 'the unused variant is removed');
  assert.equal(await variantOf(db, CLOTH, white), null);
  assert.equal((await db.query(`select count(*)::int as n from public.colors where id='${white}'`)).rows[0].n, 1,
    'the catalogue colour itself is never deleted');
  assert.ok(await variantOf(db, CLOTH, black), 'the other colours are untouched');
  assert.equal((await db.query(`select has_colors from public.products where id='${CLOTH}'`)).rows[0].has_colors, true,
    'the item still tracks colours');

  await db.query(`select public.link_product_color('${CLOTH}','${white}')`);
  const relinked = await variantOf(db, CLOTH, white);
  assert.ok(relinked, 'the colour can be linked again');
  assert.equal(relinked.is_active, true);
  assert.notEqual(relinked.id, whiteVariant, 'a colour with no history comes back as a fresh row');
  await db.close();
});

test('a colour that still holds stock cannot be unlinked, and one with history is only deactivated', async () => {
  const db = await openDb();
  await asUser(db, MANAGER);
  const black = await makeColor(db, 'أسود');
  const white = await makeColor(db, 'أبيض');
  await enableColors(db, CLOTH, [black, white]);
  await purchase(db, 'PI-WF-5', [purchaseLine(50, 5, (await variantOf(db, CLOTH, black)).id)]);
  await purchase(db, 'PI-WF-6', [purchaseLine(50)]);

  const blocked = await db.query(`select public.unlink_product_color('${CLOTH}','${black}')`).then(() => null, error => error);
  assert.ok(blocked, 'a colour with a balance cannot be unlinked');
  assert.equal(blocked.code, '23514');
  assert.match(String(blocked.detail || ''), /WH-A|المخزن الرئيسي/, 'the refusal names the warehouse holding the stock');

  // White has only an unclassified purchase, so it has no colour history at all.
  const whiteResult = (await db.query(`select public.unlink_product_color('${CLOTH}','${white}') as r`)).rows[0].r;
  assert.equal(whiteResult.removed_variants, 1);

  // Sell the black stock, then unlink: history exists, so the row is kept but deactivated.
  await db.query(`select public.create_sales_invoice_one_step('${ORG}','${BRANCH}','${CUSTOMER}','${WH_A}','SI-WF-1',current_date,'EGP',1,$1::jsonb,true,0)`, [
    JSON.stringify([{ product_id: CLOTH, variant_id: (await variantOf(db, CLOTH, black)).id, quantity: 50, unit_price: 20, discount_amount: 0, unit_code: 'meter', conversion_to_base: 1 }])]);
  assert.equal(await balance(db, CLOTH, (await variantOf(db, CLOTH, black)).id), 0);

  const deactivated = (await db.query(`select public.unlink_product_color('${CLOTH}','${black}') as r`)).rows[0].r;
  assert.equal(deactivated.deactivated_variants, 1);
  const kept = await variantOf(db, CLOTH, black);
  assert.ok(kept, 'the historical variant is kept');
  assert.equal(kept.is_active, false, 'it is hidden from new selections');
  assert.ok((await db.query(`select count(*)::int as n from public.stock_movements where variant_id='${kept.id}'`)).rows[0].n > 0,
    'old movements keep their colour');

  await db.query(`select public.link_product_color('${CLOTH}','${black}')`);
  assert.equal((await variantOf(db, CLOTH, black)).is_active, true, 'linking it back reactivates the same row');
  await db.close();
});

test('a reversing entry needs a reason, runs once and refuses when the colour was already issued', async () => {
  const db = await openDb();
  await asUser(db, MANAGER);
  const black = await makeColor(db, 'أسود');
  await enableColors(db, CLOTH, [black]);
  await purchase(db, 'PI-WF-7', [purchaseLine(100)]);
  const allocationId = await allocate(db, [{ color_id: black, quantity: 100 }]);
  const blackVariant = (await variantOf(db, CLOTH, black)).id;

  await expectReject(() => db.query(`select public.reverse_stock_color_allocation('${allocationId}', ' ')`),
    'a reversal without a reason is refused', '22023');

  await db.query(`select public.create_sales_invoice_one_step('${ORG}','${BRANCH}','${CUSTOMER}','${WH_A}','SI-WF-2',current_date,'EGP',1,$1::jsonb,true,0)`, [
    JSON.stringify([{ product_id: CLOTH, variant_id: blackVariant, quantity: 40, unit_price: 20, discount_amount: 0, unit_code: 'meter', conversion_to_base: 1 }])]);

  await expectReject(() => db.query(`select public.reverse_stock_color_allocation('${allocationId}', 'محاولة')`),
    'only the quantity still in that colour can come back', '23514');

  await asSuperuser(db);
  await db.exec(`insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,variant_id,movement_date,movement_type,quantity_in,quantity_out,unit_cost,entered_quantity,unit_code,conversion_to_base)
    values ('${ORG}','${BRANCH}','${WH_A}','${CLOTH}','${blackVariant}',current_date,'opening',40,0,5,40,'meter',1)`);
  await asUser(db, MANAGER);
  await db.query(`select public.reverse_stock_color_allocation('${allocationId}', 'تصحيح توزيع')`);
  assert.equal(await balance(db, CLOTH, blackVariant), 0);
  assert.equal(await balance(db, CLOTH, null), 100, 'the quantity returns to the unclassified bucket');
  assert.equal(await productQuantity(db, CLOTH), 100, 'the item total is unchanged by the reversal');
  await expectReject(() => db.query(`select public.reverse_stock_color_allocation('${allocationId}', 'مرة أخرى')`),
    'the same allocation cannot be reversed twice', '22023');

  const audit = await db.query(`select after_data from public.audit_log where action='inventory.color_allocation_reversed' order by created_at desc limit 1`);
  assert.ok(audit.rows[0].after_data.colours.length > 0, 'the reversal records the colour balance trail');
  await db.close();
});

test('a viewer cannot allocate, unlink or reverse', async () => {
  const db = await openDb();
  await asUser(db, MANAGER);
  const black = await makeColor(db, 'أسود');
  await enableColors(db, CLOTH, [black]);
  await purchase(db, 'PI-WF-8', [purchaseLine(100)]);
  const allocationId = await allocate(db, [{ color_id: black, quantity: 100 }]);

  await asUser(db, VIEWER);
  await expectReject(() => db.query(`select public.post_stock_color_allocation('${WH_A}','${CLOTH}','[{"color_id":"${black}","quantity":10}]'::jsonb,null,false)`),
    'a viewer cannot allocate colours', '42501');
  await expectReject(() => db.query(`select public.unlink_product_color('${CLOTH}','${black}')`),
    'a viewer cannot unlink a colour', '42501');
  await expectReject(() => db.query(`select public.reverse_stock_color_allocation('${allocationId}','سبب')`),
    'a viewer cannot reverse an allocation', '42501');
  await expectReject(() => db.query(`select public.import_stock_color_allocations('[{"sku":"WF-CLOTH","warehouse_code":"WH-A","color_name":"أسود","quantity":5}]'::jsonb,null)`),
    'a viewer cannot import allocations', '42501');
  await db.close();
});

test('the per-colour balances always add up to the item balance', async () => {
  const db = await openDb();
  await asUser(db, MANAGER);
  const black = await makeColor(db, 'أسود');
  const white = await makeColor(db, 'أبيض');
  await enableColors(db, CLOTH, [black, white]);
  await purchase(db, 'PI-WF-9', [purchaseLine(500)]);
  await purchase(db, 'PI-WF-10', [purchaseLine(200, 6, (await variantOf(db, CLOTH, black)).id)]);
  await allocate(db, [{ color_id: black, quantity: 200 }, { color_id: white, quantity: 200 }], { keepRemainder: true });

  for (const warehouseId of [WH_A, WH_B]) {
    const rows = (await db.query(`select color_id, quantity::float8 as quantity from public.stock_balances_by_color where product_id='${CLOTH}' and warehouse_id='${warehouseId}'`)).rows;
    const colours = rows.filter(row => row.color_id).reduce((sum, row) => sum + Number(row.quantity), 0);
    const unclassified = rows.filter(row => !row.color_id).reduce((sum, row) => sum + Number(row.quantity), 0);
    const itemTotal = (await db.query(`
      select coalesce(sum(quantity_in - quantity_out),0)::float8 as q from public.stock_movements
      where product_id='${CLOTH}' and warehouse_id='${warehouseId}'`)).rows[0].q;
    assert.equal(colours + unclassified, itemTotal,
      `colour rows plus the unclassified row equal the item balance in ${warehouseId}`);
  }
  assert.equal(await balance(db, CLOTH, null), 100, 'the remainder stayed unclassified');
  await db.close();
});
