import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { asSuperuser, asUser, createTestDb } from './harness.mjs';

test('FIFO aging consumes oldest receipt layers and reports remaining value', async () => {
  const db = await createTestDb();
  const ORG = randomUUID(); const BR = randomUUID(); const WH = randomUUID();
  const PRODUCT = randomUUID(); const USER = randomUUID();
  await asSuperuser(db);
  await db.exec(`
    insert into public.currencies(code,name_ar,name_en,decimal_places)
    values ('EGP','جنيه','Egyptian Pound',2) on conflict (code) do nothing;
    insert into public.units_of_measure(code,name_ar,name_en)
    values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.organizations(id,code,name_ar,name_en,base_currency)
    values ('${ORG}','FIFO','اختبار FIFO','FIFO Test','EGP');
    insert into public.branches(id,organization_id,code,name_ar,name_en)
    values ('${BR}','${ORG}','A','فرع أ','Branch A');
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG}','finished_good','منتج تام','Finished Good',true)
    on conflict (organization_id,code) do nothing;
    insert into public.products(id,organization_id,sku,name_ar,name_en,product_kind,base_unit)
    values ('${PRODUCT}','${ORG}','FIFO-1','صنف FIFO','FIFO Item','finished_good','piece');
    insert into public.warehouses(id,branch_id,code,name_ar,name_en,warehouse_type)
    values ('${WH}','${BR}','WH-FIFO','مخزن FIFO','FIFO WH','finished_goods');
    insert into auth.users(id,email) values ('${USER}','fifo@dbtest.local');
    insert into public.roles(code,name_ar,name_en) values ('dbtest_fifo','مخزون FIFO','FIFO Inventory')
    on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id,p.id from public.roles r join public.permissions p on p.code='inventory.view'
    where r.code='dbtest_fifo' on conflict do nothing;
    insert into public.user_roles(user_id,role_id)
    select '${USER}',r.id from public.roles r where r.code='dbtest_fifo';
    insert into public.user_branch_access(user_id,branch_id) values ('${USER}','${BR}');
    insert into public.stock_movements(
      organization_id,branch_id,warehouse_id,product_id,movement_date,movement_type,
      quantity_in,quantity_out,unit_cost,entered_quantity,unit_code,conversion_to_base
    ) values
      ('${ORG}','${BR}','${WH}','${PRODUCT}','2026-11-01T10:00:00Z','purchase_in',10,0,5,10,'piece',1),
      ('${ORG}','${BR}','${WH}','${PRODUCT}','2026-12-01T10:00:00Z','purchase_in',10,0,8,10,'piece',1),
      ('${ORG}','${BR}','${WH}','${PRODUCT}','2026-12-10T10:00:00Z','sales_out',0,12,0,12,'piece',1);
  `);
  await asUser(db, USER);
  const aging = await db.query(`select layer_date,age_days,age_bucket,quantity_remaining,unit_cost,inventory_value from public.inventory_fifo_aging('${BR}','2026-12-31')`);
  assert.equal(aging.rows.length, 1, 'only the unconsumed newer layer remains');
  assert.equal(aging.rows[0].layer_date.toISOString().slice(0, 10), '2026-12-01');
  assert.equal(Number(aging.rows[0].quantity_remaining), 8);
  assert.equal(Number(aging.rows[0].unit_cost), 8);
  assert.equal(Number(aging.rows[0].inventory_value), 64);
  assert.equal(Number(aging.rows[0].age_days), 30);
  assert.equal(aging.rows[0].age_bucket, '0-30');
  await asSuperuser(db);
  const layers = await db.query(`select quantity_remaining,unit_cost from public.stock_cost_layers order by layer_date`);
  assert.deepEqual(layers.rows.map(r => [Number(r.quantity_remaining), Number(r.unit_cost)]), [[0, 5], [8, 8]]);
  await db.close();
});
