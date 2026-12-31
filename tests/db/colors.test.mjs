import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { asSuperuser, asUser, createTestDb, expectReject } from './harness.mjs';

// Central colour catalogue (migration 20261231090000): duplicate prevention, permissions,
// item/colour linking, historical "unclassified" balances and the quantity identity
// (item total = sum of its colour rows).

const ORG_ID = randomUUID();
const OTHER_ORG = randomUUID();
const BRANCH = randomUUID();
const OTHER_BRANCH = randomUUID();
const WH = randomUUID();
const RED_PRODUCT = randomUUID();
const PLAIN_PRODUCT = randomUUID();
const OTHER_PRODUCT = randomUUID();
const MANAGER = randomUUID();
const VIEWER = randomUUID();
const OUTSIDER = randomUUID();

async function seed(db) {
  await asSuperuser(db);
  await db.exec(`
    insert into public.organizations(id,code,name_ar,name_en,base_currency)
    values ('${ORG_ID}','COLORG','اختبار ألوان','Colour Test','EGP'),
           ('${OTHER_ORG}','COLORO','منظمة أخرى','Other Org','EGP');
    insert into public.branches(id,organization_id,code,name_ar,name_en)
    values ('${BRANCH}','${ORG_ID}','C','فرع الألوان','Colour Branch'),
           ('${OTHER_BRANCH}','${OTHER_ORG}','O','فرع آخر','Other Branch');
    insert into public.units_of_measure(code,name_ar,name_en) values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG_ID}','finished_good','منتج تام','Finished Good',true),
           ('${OTHER_ORG}','finished_good','منتج تام','Finished Good',true)
    on conflict (organization_id,code) do nothing;
    insert into public.warehouses(id,branch_id,code,name_ar,name_en,warehouse_type)
    values ('${WH}','${BRANCH}','WH-C','مخزن الألوان','Colour WH','finished_goods');
    insert into public.products(id,organization_id,sku,name_ar,name_en,product_kind,base_unit)
    values ('${RED_PRODUCT}','${ORG_ID}','TSHIRT','تيشيرت','T-Shirt','finished_good','piece'),
           ('${PLAIN_PRODUCT}','${ORG_ID}','BAG','شنطة','Bag','finished_good','piece'),
           ('${OTHER_PRODUCT}','${OTHER_ORG}','OTHER','صنف آخر','Other item','finished_good','piece');

    insert into auth.users(id,email) values
      ('${MANAGER}','colours.manager@dbtest.local'),
      ('${VIEWER}','colours.viewer@dbtest.local'),
      ('${OUTSIDER}','colours.outsider@dbtest.local');
    insert into public.profiles(id,display_name,preferred_language) values
      ('${MANAGER}','Colour Manager','ar'),('${VIEWER}','Colour Viewer','ar'),('${OUTSIDER}','Outsider','ar')
      on conflict (id) do nothing;

    insert into public.roles(code,name_ar,name_en) values
      ('colour_manager','مدير ألوان','Colour manager'),
      ('colour_viewer','مشاهد ألوان','Colour viewer'),
      ('colour_none','بلا ألوان','No colours') on conflict (code) do nothing;

    insert into public.role_permissions(role_id,permission_id)
    select r.id,p.id from public.roles r join public.permissions p on p.code = any(array['colors.manage','products.manage','inventory.view'])
    where r.code='colour_manager' on conflict do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id,p.id from public.roles r join public.permissions p on p.code = any(array['colors.view'])
    where r.code='colour_viewer' on conflict do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id,p.id from public.roles r join public.permissions p on p.code = any(array['sales.view'])
    where r.code='colour_none' on conflict do nothing;

    insert into public.user_roles(user_id,role_id)
    select v.uid, r.id from (values ('${MANAGER}'::uuid),('${VIEWER}'::uuid),('${OUTSIDER}'::uuid)) v(uid)
    join public.roles r on r.code = case when v.uid='${MANAGER}'::uuid then 'colour_manager'
      when v.uid='${VIEWER}'::uuid then 'colour_viewer' else 'colour_none' end;
    insert into public.user_branch_access(user_id,branch_id) values
      ('${MANAGER}','${BRANCH}'),('${VIEWER}','${BRANCH}'),('${OUTSIDER}','${BRANCH}');
  `);
}

async function openDb() {
  const db = await createTestDb();
  await seed(db);
  return db;
}

async function createColor(db, nameAr, { nameEn = null, hex = null } = {}) {
  const { rows } = await db.query(
    `select public.create_color('${ORG_ID}', $1, $2, $3, null) as id`, [nameAr, nameEn, hex]);
  return rows[0].id;
}

test('colour catalogue rejects duplicates and invalid input', async () => {
  const db = await openDb();
  await asUser(db, MANAGER);

  const redId = await createColor(db, 'أحمر', { nameEn: 'Red', hex: '#FF0000' });
  assert.ok(redId, 'colour created');

  await expectReject(() => createColor(db, ' أحمر '), 'duplicate Arabic name (trimmed)', '23505');
  await expectReject(() => createColor(db, 'أحمر داكن', { nameEn: 'red' }), 'duplicate English name', '23505');
  await expectReject(() => createColor(db, '   '), 'blank Arabic name', '22023');
  await expectReject(() => createColor(db, 'أخضر', { hex: 'green' }), 'invalid hex', '22023');

  const { rows } = await db.query(`select name_ar, name_en, hex_code, is_active from public.colors where id='${redId}'`);
  assert.deepEqual(rows[0], { name_ar: 'أحمر', name_en: 'Red', hex_code: '#FF0000', is_active: true });
});

test('colour permissions gate viewing, creating and linking', async () => {
  const db = await openDb();
  await asUser(db, MANAGER);
  const redId = await createColor(db, 'أحمر');

  await asUser(db, VIEWER);
  const { rows: viewerRows } = await db.query(`select id from public.colors`);
  assert.equal(viewerRows.length, 1, 'colors.view can read the catalogue');
  await expectReject(() => createColor(db, 'أزرق'), 'colors.view cannot create', '42501');
  await expectReject(
    () => db.query(`select public.ensure_product_color_variant('${RED_PRODUCT}','${redId}',null)`),
    'colors.view cannot link a colour to an item', '42501');

  await asUser(db, OUTSIDER);
  const { rows: outsiderRows } = await db.query(`select id from public.colors`);
  assert.equal(outsiderRows.length, 0, 'a role without colour or product permission sees no colours');

  await asUser(db, VIEWER);
  await expectReject(
    () => db.query(`insert into public.colors(organization_id,name_ar) values ('${ORG_ID}','أصفر')`),
    'direct insert is not granted to authenticated', '42501');
});

test('linking a colour to an item is idempotent and adopts legacy text variants', async () => {
  const db = await openDb();
  await asUser(db, MANAGER);
  const redId = await createColor(db, 'أحمر');
  const blueId = await createColor(db, 'أزرق');

  const first = await db.query(`select public.ensure_product_color_variant('${RED_PRODUCT}','${redId}',null) as id`);
  const second = await db.query(`select public.ensure_product_color_variant('${RED_PRODUCT}','${redId}',null) as id`);
  assert.equal(first.rows[0].id, second.rows[0].id, 'same item+colour resolves to one variant');

  const sized = await db.query(`select public.ensure_product_color_variant('${RED_PRODUCT}','${redId}',' xl ') as id`);
  assert.notEqual(sized.rows[0].id, first.rows[0].id, 'size is a separate variant');

  const { rows: productRows } = await db.query(`select has_colors from public.products where id='${RED_PRODUCT}'`);
  assert.equal(productRows[0].has_colors, true, 'item is marked as colour managed');

  const { rows: variantRows } = await db.query(
    `select color_id, color_code, size_code from public.product_variants where id='${first.rows[0].id}'`);
  assert.deepEqual(variantRows[0], { color_id: redId, color_code: 'أحمر', size_code: null });

  await asSuperuser(db);
  const legacyId = randomUUID();
  await db.exec(`insert into public.product_variants(id,product_id,size_code,color_code,attributes)
    values ('${legacyId}','${RED_PRODUCT}',null,'أزرق','{}'::jsonb)`);
  await asUser(db, MANAGER);
  const adopted = await db.query(`select public.ensure_product_color_variant('${RED_PRODUCT}','${blueId}',null) as id`);
  assert.equal(adopted.rows[0].id, legacyId, 'legacy text variant is adopted, not duplicated');
  const { rows: adoptedRows } = await db.query(`select color_id from public.product_variants where id='${legacyId}'`);
  assert.equal(adoptedRows[0].color_id, blueId);
});

test('a colour cannot be linked to an item from another organization', async () => {
  const db = await openDb();
  await asUser(db, MANAGER);
  const redId = await createColor(db, 'أحمر');
  await expectReject(
    () => db.query(`select public.ensure_product_color_variant('${OTHER_PRODUCT}','${redId}',null)`),
    'cross-organization link', '42501');

  await asSuperuser(db);
  await expectReject(
    () => db.exec(`insert into public.product_variants(product_id,color_code,color_id,attributes)
      values ('${OTHER_PRODUCT}','أحمر','${redId}','{}'::jsonb)`),
    'trigger refuses a foreign colour even for a superuser', '23514');
});

test('renaming a colour keeps variant text in step and deactivation blocks new links', async () => {
  const db = await openDb();
  await asUser(db, MANAGER);
  const redId = await createColor(db, 'أحمر');
  const variant = await db.query(`select public.ensure_product_color_variant('${RED_PRODUCT}','${redId}',null) as id`);

  await db.query(`select public.update_color('${redId}','أحمر غامق','Dark red','#AA0000',null)`);
  const { rows } = await db.query(`select color_code from public.product_variants where id='${variant.rows[0].id}'`);
  assert.equal(rows[0].color_code, 'أحمر غامق', 'variant text follows the catalogue rename');

  await db.query(`select public.set_color_active('${redId}', false)`);
  const { rows: inactive } = await db.query(`select is_active from public.colors where id='${redId}'`);
  assert.equal(inactive[0].is_active, false);
  await expectReject(
    () => db.query(`select public.ensure_product_color_variant('${RED_PRODUCT}','${redId}','L')`),
    'inactive colour cannot create a new variant', '22023');
  const existing = await db.query(`select public.ensure_product_color_variant('${RED_PRODUCT}','${redId}',null) as id`);
  assert.equal(existing.rows[0].id, variant.rows[0].id, 'existing variant of an inactive colour still resolves');
});

test('quantity balances per colour add up to the item balance', async () => {
  const db = await openDb();
  await asUser(db, MANAGER);
  const redId = await createColor(db, 'أحمر');
  const blueId = await createColor(db, 'أزرق');
  const redVariant = (await db.query(`select public.ensure_product_color_variant('${RED_PRODUCT}','${redId}',null) as id`)).rows[0].id;
  const blueVariant = (await db.query(`select public.ensure_product_color_variant('${RED_PRODUCT}','${blueId}',null) as id`)).rows[0].id;

  await asSuperuser(db);
  await db.exec(`
    insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,variant_id,movement_date,movement_type,quantity_in,quantity_out,unit_cost,entered_quantity,unit_code,conversion_to_base)
    values
      ('${ORG_ID}','${BRANCH}','${WH}','${RED_PRODUCT}','${redVariant}','2026-12-01T10:00:00Z','purchase_in',10,0,5,10,'piece',1),
      ('${ORG_ID}','${BRANCH}','${WH}','${RED_PRODUCT}','${blueVariant}','2026-12-01T10:00:00Z','purchase_in',4,0,5,4,'piece',1),
      ('${ORG_ID}','${BRANCH}','${WH}','${RED_PRODUCT}','${redVariant}','2026-12-02T10:00:00Z','sale_out',0,3,5,3,'piece',1),
      ('${ORG_ID}','${BRANCH}','${WH}','${RED_PRODUCT}',null,'2026-12-03T10:00:00Z','purchase_in',2,0,5,2,'piece',1),
      ('${ORG_ID}','${BRANCH}','${WH}','${PLAIN_PRODUCT}',null,'2026-12-03T10:00:00Z','purchase_in',7,0,5,7,'piece',1);
  `);
  await asUser(db, MANAGER);

  const { rows } = await db.query(`
    select coalesce(color_name_ar, 'غير مصنف') as colour, color_source, quantity::float8 as quantity
    from public.stock_balances_by_color
    where product_id = '${RED_PRODUCT}'
    order by colour`);
  assert.deepEqual(rows, [
    { colour: 'أحمر', color_source: 'catalog', quantity: 7 },
    { colour: 'أزرق', color_source: 'catalog', quantity: 4 },
    { colour: 'غير مصنف', color_source: 'unclassified', quantity: 2 },
  ]);

  const colourTotal = rows.reduce((sum, row) => sum + row.quantity, 0);
  const { rows: itemRows } = await db.query(`
    select sum(quantity_in - quantity_out)::float8 as quantity
    from public.stock_movements where product_id = '${RED_PRODUCT}'`);
  assert.equal(colourTotal, itemRows[0].quantity, 'item total equals the sum of its colour rows');
  assert.equal(itemRows[0].quantity, 13);
});

test('historical variants are linked to the catalogue without moving balances', async () => {
  const db = await openDb();
  await asSuperuser(db);
  const legacyVariant = randomUUID();
  await db.exec(`
    insert into public.product_variants(id,product_id,size_code,color_code,attributes)
    values ('${legacyVariant}','${PLAIN_PRODUCT}','M','أحمر','{}'::jsonb);
    insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,variant_id,movement_date,movement_type,quantity_in,quantity_out,unit_cost,entered_quantity,unit_code,conversion_to_base)
    values ('${ORG_ID}','${BRANCH}','${WH}','${PLAIN_PRODUCT}','${legacyVariant}','2026-11-01T10:00:00Z','purchase_in',5,0,5,5,'piece',1);
  `);
  const before = await db.query(`select sum(quantity_in-quantity_out)::float8 as q from public.stock_movements where product_id='${PLAIN_PRODUCT}'`);

  // Re-running the historical backfill block of the migration is idempotent.
  await db.exec(`
    insert into public.colors(organization_id, name_ar)
    select distinct p.organization_id, btrim(pv.color_code)
    from public.product_variants pv join public.products p on p.id = pv.product_id
    where nullif(btrim(coalesce(pv.color_code, '')), '') is not null and pv.color_id is null
    on conflict (organization_id, lower(btrim(name_ar))) do nothing;
    update public.product_variants pv set color_id = c.id
    from public.products p, public.colors c
    where p.id = pv.product_id and pv.color_id is null
      and c.organization_id = p.organization_id
      and lower(btrim(c.name_ar)) = lower(btrim(pv.color_code));
  `);

  const after = await db.query(`select sum(quantity_in-quantity_out)::float8 as q from public.stock_movements where product_id='${PLAIN_PRODUCT}'`);
  assert.equal(after.rows[0].q, before.rows[0].q, 'backfill never touches movement quantities');
  const { rows } = await db.query(`select color_id from public.product_variants where id='${legacyVariant}'`);
  assert.ok(rows[0].color_id, 'legacy text variant linked to its catalogue colour');
  const { rows: colourRows } = await db.query(
    `select color_source, quantity::float8 as quantity from public.stock_balances_by_color where product_id='${PLAIN_PRODUCT}'`);
  assert.deepEqual(colourRows, [{ color_source: 'catalog', quantity: 5 }]);
});
