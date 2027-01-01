import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { asSuperuser, createTestDb, expectReject } from './harness.mjs';

// Duplicate unit of measure (migration 20270101130000): the hand-added `piece` row
// duplicated the seeded `PCS` ("قطعة"), so the units screen listed the unit twice.
// The migration removes the duplicate, refuses to remove an in-use unit, and stops
// a second row from carrying the same Arabic name.

const MIGRATION = readFileSync('supabase/migrations/20270101130000_dedupe_units_of_measure.sql', 'utf8');

const ORG_ID = randomUUID();
const BRANCH = randomUUID();
const PRODUCT = randomUUID();

async function seed(db) {
  await asSuperuser(db);
  await db.exec(`
    insert into public.organizations(id,code,name_ar,name_en,base_currency)
    values ('${ORG_ID}','UOMTEST','اختبار وحدات','Units Test','EGP');
    insert into public.branches(id,organization_id,code,name_ar,name_en)
    values ('${BRANCH}','${ORG_ID}','U','فرع الوحدات','Units Branch');
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG_ID}','finished_good','منتج تام','Finished Good',true)
    on conflict (organization_id,code) do nothing;
    insert into public.units_of_measure(code,name_ar,name_en,decimal_places)
    values ('PCS','قطعة','Piece',0);
  `);
}

async function allowDuplicate(db) {
  await db.exec(`drop index if exists public.units_of_measure_name_ar_key;`);
  await db.exec(`insert into public.units_of_measure(code,name_ar,name_en,decimal_places) values ('piece','قطعة','Piece',2);`);
}

test('the duplicate "قطعة" row is removed and the canonical one is kept', async () => {
  const db = await createTestDb();
  await seed(db);
  await allowDuplicate(db);

  await db.exec(MIGRATION);

  const { rows } = await db.query(`select code, name_ar, decimal_places from public.units_of_measure order by code`);
  assert.deepEqual(rows.map((r) => r.code), ['PCS'], 'only the canonical piece unit remains');
  assert.equal(rows[0].decimal_places, 0);
});

test('the same Arabic name cannot be entered twice afterwards', async () => {
  const db = await createTestDb();
  await seed(db);
  await allowDuplicate(db);
  await db.exec(MIGRATION);

  await expectReject(
    () => db.exec(`insert into public.units_of_measure(code,name_ar,name_en) values ('piece2','قطعة','Piece')`),
    'a second unit named قطعة',
    '23505'
  );
  await db.exec(`insert into public.units_of_measure(code,name_ar,name_en) values ('pce','قطعة كبيرة','Big Piece')`);
});

test('a unit still in use is never removed silently', async () => {
  const db = await createTestDb();
  await seed(db);
  await allowDuplicate(db);
  await db.exec(`
    insert into public.products(id,organization_id,sku,name_ar,name_en,product_kind,base_unit)
    values ('${PRODUCT}','${ORG_ID}','UOM-P1','منتج','Product','finished_good','piece');
  `);

  await assert.rejects(() => db.exec(MIGRATION), /still referenced/);
  // The migration wraps itself in begin/commit, so the raise leaves an aborted
  // transaction behind; unwind it before inspecting the catalogue.
  await db.exec('rollback;').catch(() => {});
  const { rows } = await db.query(`select code from public.units_of_measure where code in ('PCS','piece') order by code`);
  assert.deepEqual(rows.map((r) => r.code), ['PCS', 'piece'], 'both rows survive when the duplicate is in use');
});

test('replaying the migration on a clean catalogue changes nothing', async () => {
  const db = await createTestDb();
  await seed(db);
  await db.exec(MIGRATION);
  await db.exec(MIGRATION);
  const { rows } = await db.query(`select code from public.units_of_measure order by code`);
  assert.deepEqual(rows.map((r) => r.code), ['PCS']);
});
