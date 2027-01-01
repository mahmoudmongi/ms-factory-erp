import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { asSuperuser, asUser, createTestDb, expectReject } from './harness.mjs';

// Colour issue policies (migration 20261231190000): an item keeps a balance per colour, but the
// operator is not forced to name a colour on every movement. `required` stays strict, `optional`
// and `automatic` allocate from the strategy (oldest colour first, proportional, or a default
// colour) and every allocation is written as real movements carrying the colour it took.

const ORG = randomUUID();
const BRANCH = randomUUID();
const WH = randomUUID();
const CLOTH = randomUUID();
const PLAIN = randomUUID();
const SHIRT = randomUUID();
const SUPPLIER = randomUUID();
const MANAGER = randomUUID();
const VIEWER = randomUUID();

async function seed(db) {
  await asSuperuser(db);
  await db.exec(`
    insert into public.organizations(id,code,name_ar,name_en,base_currency)
    values ('${ORG}','CPOL','سياسات الألوان','Colour Policies','EGP');
    insert into public.branches(id,organization_id,code,name_ar,name_en)
    values ('${BRANCH}','${ORG}','B','فرع السياسات','Policy branch');
    insert into public.units_of_measure(code,name_ar,name_en)
    values ('piece','قطعة','Piece'),('meter','متر','Meter') on conflict (code) do nothing;
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG}','raw_material','خامة','Raw material',true),
           ('${ORG}','finished_good','منتج تام','Finished good',true)
    on conflict (organization_id,code) do nothing;
    insert into public.warehouses(id,branch_id,code,name_ar,name_en,warehouse_type)
    values ('${WH}','${BRANCH}','WH','المخزن الرئيسي','Main warehouse','raw_materials');
    insert into public.products(id,organization_id,sku,name_ar,name_en,product_kind,base_unit)
    values ('${CLOTH}','${ORG}','RM-WPROOF','قماش وتر بروف','Waterproof fabric','raw_material','meter'),
           ('${PLAIN}','${ORG}','RM-THREAD','خيط','Thread','raw_material','piece'),
           ('${SHIRT}','${ORG}','FG-TEE','تيشيرت','T-Shirt','finished_good','piece');
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind)
    values ('${SUPPLIER}','${ORG}','SUP-1','مورد الأقمشة','Fabric supplier','supplier');

    insert into auth.users(id,email) values
      ('${MANAGER}','cpolicies.manager@dbtest.local'),('${VIEWER}','cpolicies.viewer@dbtest.local');
    insert into public.profiles(id,display_name,preferred_language)
    values ('${MANAGER}','Colour policy manager','ar'),('${VIEWER}','Colour policy viewer','ar')
    on conflict (id) do nothing;
    insert into public.roles(code,name_ar,name_en)
    values ('cpol_manager','مدير سياسات','Colour policy manager'),
           ('cpol_viewer','مشاهد','Viewer') on conflict (code) do nothing;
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
    where r.code='cpol_manager' on conflict do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id,p.id from public.roles r cross join public.permissions p
    where r.code='cpol_viewer' and p.code in ('inventory.view','colors.view') on conflict do nothing;
    insert into public.user_roles(user_id,role_id)
    select v.uid, r.id from (values ('${MANAGER}'::uuid),('${VIEWER}'::uuid)) v(uid)
    join public.roles r on r.code = case when v.uid='${MANAGER}'::uuid then 'cpol_manager' else 'cpol_viewer' end;
    insert into public.user_branch_access(user_id,branch_id)
    values ('${MANAGER}','${BRANCH}'),('${VIEWER}','${BRANCH}');

    insert into public.chart_of_accounts(organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${ORG}','1300','مخزون الخامات','Raw inventory','asset','debit'),
           ('${ORG}','1320','مخزون تام','Finished goods','asset','debit'),
           ('${ORG}','1310','تحت التشغيل','WIP','asset','debit'),
           ('${ORG}','2100','الموردون','Suppliers','liability','credit'),
           ('${ORG}','2210','تكاليف تصنيع مستحقة','Accrued manufacturing','liability','credit'),
           ('${ORG}','7300','هالك التصنيع','Scrap','expense','debit')
    on conflict (organization_id,account_code) do nothing;
    insert into public.financial_periods(organization_id,period_code,start_date,end_date,status)
    values ('${ORG}','CPOL-CURRENT',date_trunc('month',current_date)::date,(date_trunc('month',current_date)+interval '1 month - 1 day')::date,'open');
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

async function variantOf(db, productId, colorId) {
  const { rows } = await db.query(
    `select id from public.product_variants where product_id='${productId}' and color_id='${colorId}' and size_code is null`);
  return rows[0]?.id || null;
}

async function enableColors(db, productId, colorIds) {
  await db.query(`select public.set_product_colors('${productId}', array[${colorIds.map(id => `'${id}'`).join(',')}]::uuid[])`);
}

/** Opening balance per colour, written as ordinary movements (oldest first = white, then black, then navy). */
async function stockAt(db, colorId, quantity, dayOffset) {
  const variant = await variantOf(db, CLOTH, colorId);
  await asSuperuser(db);
  await db.exec(`
    insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,variant_id,
      movement_date,movement_type,quantity_in,quantity_out,unit_cost,entered_quantity,unit_code,conversion_to_base)
    values ('${ORG}','${BRANCH}','${WH}','${CLOTH}','${variant}',
      (current_date - ${dayOffset})::timestamptz,'opening',${quantity},0,10,${quantity},'meter',1)`);
  return variant;
}

async function setPolicy(db, context, mode, strategy = 'fifo', productId = null, defaultColorId = null) {
  return db.query(
    `select public.set_color_issue_policy('${ORG}','${context}','${mode}','${strategy}',${productId ? `'${productId}'` : 'null'},${defaultColorId ? `'${defaultColorId}'` : 'null'},true) as id`);
}

/** The public preview is the only door to the allocator; it returns the same split. */
async function allocation(db, quantity, context = 'production_issue', variantId = null) {
  const { rows } = await db.query(
    `select public.preview_color_allocation('${WH}','${CLOTH}',${quantity},'${context}',${variantId ? `'${variantId}'` : 'null'}) as payload`);
  const payload = rows[0].payload;
  if (payload?.error) throw Object.assign(new Error(payload.error), { code: payload.sqlstate });
  return (payload?.lines || []).map(line => ({ color_id: line.color_id, quantity: Number(line.quantity) }));
}

/** The worked example from the requirement: waterproof fabric, 200 white / 150 black / 125 navy. */
async function threeColours(db) {
  const white = await makeColor(db, 'أبيض');
  const black = await makeColor(db, 'أسود');
  const navy = await makeColor(db, 'كحلي');
  await enableColors(db, CLOTH, [white, black, navy]);
  const whiteVariant = await stockAt(db, white, 200, 30);
  const blackVariant = await stockAt(db, black, 150, 20);
  const navyVariant = await stockAt(db, navy, 125, 10);
  await asUser(db, MANAGER);
  return { white, black, navy, whiteVariant, blackVariant, navyVariant };
}

test('a colour-tracked item is strict until a policy relaxes it', async () => {
  const db = await openDb();
  await asUser(db, MANAGER);
  const { white } = await threeColours(db);

  await expectReject(
    () => allocation(db, 100),
    'without a policy the item still demands a colour', '22023');

  await setPolicy(db, 'production_issue', 'optional', 'fifo');
  const splits = await allocation(db, 100);
  assert.deepEqual(splits.map(row => row.color_id), [white], 'the oldest colour is used first');
  assert.equal(splits[0].quantity, 100);
  await db.close();
});

test('optional keeps a manual colour authoritative', async () => {
  const db = await openDb();
  await asUser(db, MANAGER);
  const { black, blackVariant } = await threeColours(db);
  await setPolicy(db, 'production_issue', 'optional', 'fifo');

  const splits = await allocation(db, 100, 'production_issue', blackVariant);
  assert.equal(splits.length, 1);
  assert.equal(splits[0].color_id, black, 'the operator colour wins over the strategy');
  assert.equal(splits[0].quantity, 100);
  await db.close();
});

test('fifo takes the oldest colour first and then the next one', async () => {
  const db = await openDb();
  await asUser(db, MANAGER);
  const { white, black, navy } = await threeColours(db);
  await setPolicy(db, 'production_issue', 'automatic', 'fifo');

  const splits = await allocation(db, 230);
  assert.deepEqual(splits.map(row => row.color_id), [white, black], 'oldest balance is consumed first');
  assert.equal(splits[0].quantity, 200);
  assert.equal(splits[1].quantity, 30);
  assert.equal(splits.reduce((sum, row) => sum + row.quantity, 0), 230);
  await db.close();
});

test('proportional splits exactly, down to the last 0.0001', async () => {
  const db = await openDb();
  await asUser(db, MANAGER);
  const { white, black, navy } = await threeColours(db);
  await setPolicy(db, 'production_issue', 'automatic', 'proportional');

  const splits = await allocation(db, 100);
  assert.equal(splits.length, 3);
  const total = splits.reduce((sum, row) => sum + row.quantity, 0);
  assert.equal(Number(total.toFixed(4)), 100, 'rounding never loses or invents quantity');

  const byColor = new Map(splits.map(row => [row.color_id, row.quantity]));
  assert.ok(Math.abs(byColor.get(white) - 42.1053) < 0.0002, 'white share follows its balance');
  assert.ok(Math.abs(byColor.get(black) - 31.5789) < 0.0002);
  assert.ok(Math.abs(byColor.get(navy) - 26.3158) < 0.0002);
  await db.close();
});

test('the default colour is used alone and never borrows from another colour', async () => {
  const db = await openDb();
  await asUser(db, MANAGER);
  const { navy, navyVariant } = await threeColours(db);
  await setPolicy(db, 'production_issue', 'automatic', 'default_color', CLOTH, navy);

  const splits = await allocation(db, 50);
  assert.equal(splits.length, 1);
  assert.equal(splits[0].color_id, navy);
  assert.ok(splits[0].quantity === 50);

  await expectReject(
    () => allocation(db, 500),
    'a default colour cannot cover a shortage from other colours', '23514');
  assert.ok(navyVariant, 'navy variant exists');
  await db.close();
});

test('insufficient colour stock is refused, and the policy differs per movement type', async () => {
  const db = await openDb();
  await asUser(db, MANAGER);
  await threeColours(db);
  await setPolicy(db, 'production_issue', 'automatic', 'fifo');
  await setPolicy(db, 'sales', 'required', 'fifo');

  await expectReject(() => allocation(db, 600), 'more than every colour holds is refused', '23514');
  await expectReject(
    () => allocation(db, 10, 'sales'),
    'sales stays strict while production issue is automatic', '22023');
  await db.close();
});

test('the preview shows the split before anything is written', async () => {
  const db = await openDb();
  await asUser(db, MANAGER);
  await threeColours(db);
  await setPolicy(db, 'sales', 'optional', 'fifo');

  const preview = (await db.query(
    `select public.preview_color_allocation('${WH}','${CLOTH}',100,'sales',null) as payload`)).rows[0].payload;
  assert.equal(preview.mode, 'optional');
  assert.equal(preview.strategy, 'fifo');
  assert.equal(preview.lines.length, 1);
  assert.equal(Number(preview.lines[0].quantity), 100);
  assert.equal(preview.lines[0].color_name_ar, 'أبيض');

  const before = (await db.query(`select count(*)::int as n from public.stock_movements where product_id='${CLOTH}'`)).rows[0].n;
  await db.query(`select public.preview_color_allocation('${WH}','${CLOTH}',100,'sales',null)`);
  const after = (await db.query(`select count(*)::int as n from public.stock_movements where product_id='${CLOTH}'`)).rows[0].n;
  assert.equal(after, before, 'a preview never writes stock');
  await db.close();
});

test('items that do not track colours still move without one', async () => {
  const db = await openDb();
  await asSuperuser(db);
  await db.exec(`
    insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,variant_id,
      movement_date,movement_type,quantity_in,quantity_out,unit_cost,entered_quantity,unit_code,conversion_to_base)
    values ('${ORG}','${BRANCH}','${WH}','${PLAIN}',null,current_date,'opening',20,0,2,20,'piece',1)`);
  await asUser(db, MANAGER);
  const { rows } = await db.query(
    `select public.preview_color_allocation('${WH}','${PLAIN}',12,'production_issue',null) as payload`);
  const rowsPayload = (rows[0].payload?.lines || []).map(line => ({ color_id: line.color_id, quantity: Number(line.quantity) }));
  assert.equal(rowsPayload.length, 1);
  assert.equal(rowsPayload[0].color_id, null);
  assert.equal(rowsPayload[0].quantity, 12);
  await db.close();
});

test('a production issue without a colour is expanded into one movement per colour', async () => {
  const db = await openDb();
  await asUser(db, MANAGER);
  const { white, black } = await threeColours(db);
  await setPolicy(db, 'production_issue', 'optional', 'fifo');

  const orderId = randomUUID();
  const materialId = randomUUID();
  await asSuperuser(db);
  await db.exec(`
    insert into public.production_orders(id,organization_id,branch_id,order_number,product_id,planned_quantity,status,manufacturing_unit_cost)
    values ('${orderId}','${ORG}','${BRANCH}','PO-POL-1','${SHIRT}',100,'released',0);
    insert into public.production_order_materials(id,production_order_id,material_product_id,variant_id,unit_code,planned_quantity)
    values ('${materialId}','${orderId}','${CLOTH}',null,'meter',300);
  `);
  await asUser(db, MANAGER);
  await db.exec(`select public.issue_production_materials_selected('${orderId}','${WH}','[{"material_id":"${materialId}","quantity":230}]'::jsonb)`);

  const issued = (await db.query(`
    select pv.color_id, sum(sm.quantity_out)::float8 as quantity
    from public.stock_movements sm
    join public.product_variants pv on pv.id = sm.variant_id
    where sm.production_order_id='${orderId}'
    group by pv.color_id`)).rows;
  assert.equal(issued.length, 2, 'white and black each got their own movement');
  const byColor = new Map(issued.map(row => [row.color_id, row.quantity]));
  assert.equal(byColor.get(white), 200);
  assert.equal(byColor.get(black), 30);
  assert.equal(issued.reduce((sum, row) => sum + row.quantity, 0), 230, 'nothing was lost in the split');

  const material = (await db.query(`select issued_quantity::float8 as q from public.production_order_materials where id='${materialId}'`)).rows[0];
  assert.equal(material.q, 230, 'the plan still records one issued quantity');
  await db.close();
});

test('policy changes are audited and need the colour permission', async () => {
  const db = await openDb();
  await asUser(db, VIEWER);
  await expectReject(
    () => db.query(`select public.set_color_issue_policy('${ORG}','sales','automatic','fifo',null,null,true)`),
    'a viewer cannot relax the colour policy', '42501');

  await asUser(db, MANAGER);
  await setPolicy(db, 'sales', 'automatic', 'fifo');
  await asSuperuser(db);
  const audit = (await db.query(`
    select action, after_data from public.audit_log
    where action='colors.issue_policy_saved' order by created_at desc limit 1`)).rows[0];
  assert.ok(audit, 'the change is written to the audit log');
  assert.equal(audit.after_data.mode, 'automatic');
  await db.close();
});
