import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { asSuperuser, asUser, createTestDb, expectReject } from './harness.mjs';

const ORG = randomUUID();
const BRANCH = randomUUID();
const USER = randomUUID();
const OUTSIDER = randomUUID();
const FG = randomUUID();
const MAT_A = randomUUID();
const MAT_B = randomUUID();
const MAT_C = randomUUID();
const WH_FG = randomUUID();
const BOM = randomUUID();
const WH = randomUUID();
const WH2 = randomUUID();

const num = (value) => Number(value);

async function openDb() {
  const db = await createTestDb();
  await asSuperuser(db);
  await db.exec(`
    insert into public.currencies(code,name_ar,name_en) values ('EGP','جنيه مصري','Egyptian Pound') on conflict (code) do nothing;
    insert into public.organizations(id,code,name_ar,name_en,base_currency)
    values ('${ORG}','PCE','تعديل الاستهلاك','Consumption Edit','EGP');
    insert into public.branches(id,organization_id,code,name_ar,name_en)
    values ('${BRANCH}','${ORG}','A','أ','A');
    insert into auth.users(id,email) values ('${USER}','pce@dbtest.local'),('${OUTSIDER}','pce-out@dbtest.local');
    insert into public.roles(code,name_ar,name_en) values ('pce_manager','مدير تصنيع','Production Manager') on conflict (code) do nothing;
    insert into public.permissions(code,description_ar,description_en) values
      ('production.manage','إدارة الإنتاج','Manage production'),
      ('inventory.move','حركة المخزون','Move inventory')
      on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id,p.id from public.roles r cross join public.permissions p
    where r.code='pce_manager' on conflict do nothing;
    insert into public.user_roles(user_id,role_id)
    select '${USER}'::uuid,r.id from public.roles r where r.code='pce_manager';
    insert into public.user_branch_access(user_id,branch_id) values ('${USER}','${BRANCH}');
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG}','finished_good','منتج تام','Finished Good',true),
           ('${ORG}','raw_material','خام','Raw Material',true)
    on conflict (organization_id,code) do nothing;
    insert into public.units_of_measure(code,name_ar,name_en) values ('PCS','قطعة','Piece') on conflict (code) do nothing;
    insert into public.products(id,organization_id,sku,name_ar,product_kind,base_unit)
    values ('${FG}','${ORG}','FG-PCE','منتج نهائي','finished_good','PCS'),
           ('${MAT_A}','${ORG}','RM-PCE-A','قماش','raw_material','PCS'),
           ('${MAT_B}','${ORG}','RM-PCE-B','خامة مساعدة','raw_material','PCS'),
           ('${MAT_C}','${ORG}','RM-PCE-C','إكسسوار','raw_material','PCS');
    insert into public.boms(id,product_id,version,output_quantity,is_active)
    values ('${BOM}','${FG}',1,1,true);
    insert into public.warehouses(id,branch_id,code,name_ar,name_en,is_active,warehouse_type)
    values ('${WH}','${BRANCH}','WH-PCE','مخزن الخامات','Raw Store',true,'raw_materials'),
           ('${WH2}','${BRANCH}','WH-PCE-2','مخزن ثانٍ','Second Store',true,'raw_materials'),
           ('${WH_FG}','${BRANCH}','WH-PCE-FG','مخزن تام','Finished Store',true,'finished_goods');
    insert into public.chart_of_accounts(organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${ORG}','1300','مخزون الخامات','Raw Materials','asset','debit'),
           ('${ORG}','1310','تحت التشغيل','WIP','asset','debit'),
           ('${ORG}','1320','منتج تام','Finished Goods','asset','debit'),
           ('${ORG}','2210','تكاليف تصنيع مستحقة','Accrued Manufacturing Costs','liability','credit');
    insert into public.financial_periods(organization_id,period_code,start_date,end_date,status)
    values ('${ORG}','PCE-2027','2026-01-01','2027-12-31','open');
    -- opening stock: 200 of A and 100 of B
    insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,movement_date,movement_type,quantity_in,quantity_out,unit_cost,created_by)
    values ('${ORG}','${BRANCH}','${WH}','${MAT_A}',now(),'purchase_receipt',200,0,10,null),
           ('${ORG}','${BRANCH}','${WH}','${MAT_B}',now(),'purchase_receipt',100,0,4,null),
           ('${ORG}','${BRANCH}','${WH}','${MAT_C}',now(),'purchase_receipt',30,0,7,null);
  `);
  return db;
}

async function createOrder(db, number) {
  await asUser(db, USER);
  const created = await db.query(`
    select public.create_production_order_with_variant(
      p_organization_id => '${ORG}', p_branch_id => '${BRANCH}', p_order_number => '${number}',
      p_product_id => '${FG}', p_variant_id => null, p_bom_id => '${BOM}', p_planned_quantity => 100,
      p_planned_start => '2027-01-01', p_planned_end => '2027-01-10'
    ) as id`);
  const orderId = created.rows[0].id;
  await asSuperuser(db);
  await db.exec(`
    insert into public.production_order_materials(
      production_order_id, material_product_id, unit_code, planned_quantity, issued_quantity, unit_cost)
    values ('${orderId}','${MAT_A}','PCS',50,0,10),
           ('${orderId}','${MAT_B}','PCS',20,0,4);
    update public.production_orders set status='in_progress' where id='${orderId}';
  `);
  await asUser(db, USER);
  return orderId;
}

async function issue(db, orderId, lines) {
  await db.query(`select public.issue_production_materials_selected(
    p_order_id => '${orderId}', p_warehouse_id => '${WH}', p_lines => '${JSON.stringify(lines)}'::jsonb)`);
}

async function stockOf(db, productId, warehouseId = WH) {
  const row = (await db.query(`select coalesce(sum(quantity_in-quantity_out),0) as q from public.stock_movements
    where product_id='${productId}' and warehouse_id='${warehouseId}'`)).rows[0];
  return num(row.q);
}

async function materialRow(db, orderId, productId) {
  return (await db.query(`select * from public.production_order_materials
    where production_order_id='${orderId}' and material_product_id='${productId}'`)).rows[0];
}

test('consumption can be raised above the issued quantity and the extra issue hits stock', async () => {
  const db = await openDb();
  const orderId = await createOrder(db, 'MO-PCE-1');
  const lines = (await db.query(`select id, material_product_id from public.production_order_materials
    where production_order_id='${orderId}'`)).rows;
  const lineA = lines.find((l) => l.material_product_id === MAT_A);
  const lineB = lines.find((l) => l.material_product_id === MAT_B);

  await issue(db, orderId, [{ material_id: lineA.id, quantity: 50 }, { material_id: lineB.id, quantity: 20 }]);
  assert.equal(await stockOf(db, MAT_A), 150, '50 issued leaves 150');

  const result = await db.query(`select public.edit_production_material_consumption(
    p_order_id => '${orderId}',
    p_lines => '${JSON.stringify([
      { material_id: lineA.id, consumed_quantity: 55 },
      { material_id: lineB.id, consumed_quantity: 22 },
    ])}'::jsonb,
    p_reason => 'الاستهلاك الفعلي أعلى من المخطط') as result`);
  assert.equal(result.rows[0].result.changed_lines, 2);

  const a = await materialRow(db, orderId, MAT_A);
  const b = await materialRow(db, orderId, MAT_B);
  assert.equal(num(a.issued_quantity), 55, 'the 5 extra units are issued automatically');
  assert.equal(num(a.consumed_quantity), 55);
  assert.equal(num(b.issued_quantity), 22);
  assert.equal(num(b.consumed_quantity), 22);
  assert.equal(await stockOf(db, MAT_A), 145, 'stock reflects the real 55 consumed');
  assert.equal(await stockOf(db, MAT_B), 78, 'stock reflects the real 22 consumed');

  const moves = (await db.query(`select movement_type, quantity_out from public.stock_movements
    where production_order_id='${orderId}' and product_id='${MAT_A}' order by created_at`)).rows;
  assert.deepEqual(moves.map((m) => [m.movement_type, num(m.quantity_out)]), [['production_issue', 50], ['production_issue', 5]],
    'each extra issue is its own posted movement, nothing is rewritten');

  const tx = (await db.query(`select movement_type, quantity from public.production_material_transactions
    where production_order_material_id='${lineA.id}' order by created_at`)).rows;
  assert.deepEqual(tx.map((t) => [t.movement_type, num(t.quantity)]), [['issued', 50], ['issued', 5], ['consumed', 55]]);

  const audit = (await db.query(`select before_data, after_data from public.audit_log
    where entity_id='${orderId}' and action='production_materials.consumption_edited'`)).rows[0];
  assert.ok(audit, 'the edit must be audited');
  assert.equal(audit.after_data.reason, 'الاستهلاك الفعلي أعلى من المخطط');
  assert.ok(Array.isArray(audit.before_data.materials));
  await db.close();
});

test('a material that was consumed but never planned can be added, and consumption can be lowered', async () => {
  const db = await openDb();
  const orderId = await createOrder(db, 'MO-PCE-2');
  const lineA = (await db.query(`select id from public.production_order_materials
    where production_order_id='${orderId}' and material_product_id='${MAT_A}'`)).rows[0];
  await issue(db, orderId, [{ material_id: lineA.id, quantity: 50 }]);

  await db.query(`select public.edit_production_material_consumption(
    p_order_id => '${orderId}',
    p_lines => '${JSON.stringify([
      { material_id: lineA.id, consumed_quantity: 50 },
      { material_product_id: MAT_C, unit_code: 'PCS', consumed_quantity: 5, warehouse_id: WH },
    ])}'::jsonb,
    p_reason => 'خامة إضافية مستهلكة فعلياً')`);

  await db.query(`select public.edit_production_material_consumption(
    p_order_id => '${orderId}',
    p_lines => '${JSON.stringify([{ material_id: lineA.id, consumed_quantity: 40 }])}'::jsonb,
    p_reason => 'تصحيح القماش المستهلك بعد المراجعة')`);

  const added = await materialRow(db, orderId, MAT_C);
  assert.ok(added, 'the newly consumed material gets its own line');
  assert.equal(num(added.issued_quantity), 5);
  assert.equal(num(added.consumed_quantity), 5);
  assert.equal(await stockOf(db, MAT_C), 25, 'the new material left the store once');

  const a = await materialRow(db, orderId, MAT_A);
  assert.equal(num(a.consumed_quantity), 40, 'consumption lowered without touching issued stock');
  assert.equal(num(a.issued_quantity), 50);
  assert.equal(await stockOf(db, MAT_A), 150, 'lowering consumption does not fake stock back');

  const reversal = (await db.query(`select movement_type, quantity from public.production_material_transactions
    where production_order_material_id='${lineA.id}' and movement_type='consumed_reversal'`)).rows[0];
  assert.equal(num(reversal.quantity), 10, 'the reduction is logged as a reversal, not a rewrite');
  await db.close();
});

test('returning the unused balance puts the material back into the chosen warehouse', async () => {
  const db = await openDb();
  const orderId = await createOrder(db, 'MO-PCE-3');
  const lineA = (await db.query(`select id from public.production_order_materials
    where production_order_id='${orderId}' and material_product_id='${MAT_A}'`)).rows[0];
  await issue(db, orderId, [{ material_id: lineA.id, quantity: 50 }]);

  await db.query(`select public.edit_production_material_consumption(
    p_order_id => '${orderId}',
    p_lines => '${JSON.stringify([{ material_id: lineA.id, consumed_quantity: 45, returned_quantity: 5, warehouse_id: WH2 }])}'::jsonb,
    p_reason => 'إرجاع المتبقي للمخزن الثاني')`);

  const row = await materialRow(db, orderId, MAT_A);
  assert.equal(num(row.consumed_quantity), 45);
  assert.equal(num(row.returned_quantity), 5);
  assert.equal(num(row.issued_quantity), 50, 'a return does not change the issued total');
  assert.equal(await stockOf(db, MAT_A, WH), 150);
  assert.equal(await stockOf(db, MAT_A, WH2), 5, 'the return landed in the warehouse chosen by the user');
  await db.close();
});

test('insufficient stock rejects the whole edit atomically', async () => {
  const db = await openDb();
  const orderId = await createOrder(db, 'MO-PCE-4');
  const lineA = (await db.query(`select id from public.production_order_materials
    where production_order_id='${orderId}' and material_product_id='${MAT_A}'`)).rows[0];
  await issue(db, orderId, [{ material_id: lineA.id, quantity: 50 }]);

  await expectReject(
    () => db.query(`select public.edit_production_material_consumption(
      p_order_id => '${orderId}',
      p_lines => '${JSON.stringify([{ material_id: lineA.id, consumed_quantity: 500 }])}'::jsonb,
      p_reason => 'طلب أكبر من المتاح')`),
    'consuming more than the warehouse holds',
    '23514',
  );
  const row = await materialRow(db, orderId, MAT_A);
  assert.equal(num(row.issued_quantity), 50, 'the failed edit must not leave a partial issue behind');
  assert.equal(num(row.consumed_quantity), 0);
  assert.equal(await stockOf(db, MAT_A), 150);
  await db.close();
});

test('a reason, a permission and an open (unreceived) order are all required', async () => {
  const db = await openDb();
  const orderId = await createOrder(db, 'MO-PCE-5');
  const lineA = (await db.query(`select id from public.production_order_materials
    where production_order_id='${orderId}' and material_product_id='${MAT_A}'`)).rows[0];
  await issue(db, orderId, [{ material_id: lineA.id, quantity: 50 }]);

  await expectReject(
    () => db.query(`select public.edit_production_material_consumption(
      p_order_id => '${orderId}',
      p_lines => '${JSON.stringify([{ material_id: lineA.id, consumed_quantity: 50 }])}'::jsonb,
      p_reason => '   ')`),
    'missing reason',
    '22023',
  );

  await asUser(db, OUTSIDER);
  await expectReject(
    () => db.query(`select public.edit_production_material_consumption(
      p_order_id => '${orderId}',
      p_lines => '${JSON.stringify([{ material_id: lineA.id, consumed_quantity: 50 }])}'::jsonb,
      p_reason => 'بدون صلاحية')`),
    'user without production.manage',
    '42501',
  );

  await asSuperuser(db);
  await db.exec(`insert into public.production_receipts(production_order_id, product_id, warehouse_id, received_quantity, accepted_quantity, rejected_quantity, receipt_date, created_by)
    values ('${orderId}','${FG}','${WH_FG}',1,1,0,current_date,'${USER}')`);
  await asUser(db, USER);
  await expectReject(
    () => db.query(`select public.edit_production_material_consumption(
      p_order_id => '${orderId}',
      p_lines => '${JSON.stringify([{ material_id: lineA.id, consumed_quantity: 50 }])}'::jsonb,
      p_reason => 'بعد الاستلام')`),
    'order already received',
    '22023',
  );
  await db.close();
});

test('a line with issue history cannot be deleted, a never-issued line can', async () => {
  const db = await openDb();
  const orderId = await createOrder(db, 'MO-PCE-6');
  const rows = (await db.query(`select id, material_product_id from public.production_order_materials
    where production_order_id='${orderId}'`)).rows;
  const lineA = rows.find((r) => r.material_product_id === MAT_A);
  const lineB = rows.find((r) => r.material_product_id === MAT_B);
  await issue(db, orderId, [{ material_id: lineA.id, quantity: 50 }]);

  await expectReject(
    () => db.query(`select public.edit_production_material_consumption(
      p_order_id => '${orderId}',
      p_lines => '${JSON.stringify([{ material_id: lineA.id, remove: true }])}'::jsonb,
      p_reason => 'حذف خامة مصروفة')`),
    'removing an issued line',
    '23514',
  );

  await db.query(`select public.edit_production_material_consumption(
    p_order_id => '${orderId}',
    p_lines => '${JSON.stringify([{ material_id: lineB.id, remove: true }])}'::jsonb,
    p_reason => 'خامة غير مطلوبة')`);
  const remaining = (await db.query(`select count(*)::int as c from public.production_order_materials
    where production_order_id='${orderId}'`)).rows[0];
  assert.equal(remaining.c, 1, 'the untouched line is gone, the issued one stays');
  await db.close();
});

test('order becomes ready to receive once every material is issued and classified', async () => {
  const db = await openDb();
  const orderId = await createOrder(db, 'MO-PCE-7');
  const rows = (await db.query(`select id, material_product_id from public.production_order_materials
    where production_order_id='${orderId}'`)).rows;
  const lineA = rows.find((r) => r.material_product_id === MAT_A);
  const lineB = rows.find((r) => r.material_product_id === MAT_B);
  await issue(db, orderId, [{ material_id: lineA.id, quantity: 50 }, { material_id: lineB.id, quantity: 20 }]);

  await db.query(`select public.edit_production_material_consumption(
    p_order_id => '${orderId}',
    p_lines => '${JSON.stringify([
      { material_id: lineA.id, consumed_quantity: 48, waste_quantity: 2 },
      { material_id: lineB.id, consumed_quantity: 20 },
    ])}'::jsonb,
    p_reason => 'إغلاق استهلاك الأمر')`);

  const status = (await db.query(`select status from public.production_orders where id='${orderId}'`)).rows[0].status;
  assert.equal(status, 'ready_to_receive');

  // The accounting identity the reports rely on: issued = consumed + returned + waste + still in the workshop.
  for (const row of (await db.query(`select * from public.production_order_materials where production_order_id='${orderId}'`)).rows) {
    const classified = num(row.consumed_quantity) + num(row.returned_quantity) + num(row.waste_quantity);
    assert.ok(classified <= num(row.issued_quantity) + 0.000001, 'classified quantities never exceed the issued quantity');
  }
  await db.close();
});

test('the order header (dates, notes, draft number) is editable with an audited reason', async () => {
  const db = await openDb();
  const orderId = await createOrder(db, 'MO-PCE-8');

  await db.query(`select public.edit_production_order_header(
    p_order_id => '${orderId}', p_planned_start => '2027-02-01', p_planned_end => '2027-02-20',
    p_notes => 'تأجيل التشغيل أسبوعين', p_order_number => null, p_reason => 'تعديل جدول التشغيل')`);

  const row = (await db.query(`select planned_start, planned_end, notes from public.production_orders where id='${orderId}'`)).rows[0];
  const iso = (value) => (value instanceof Date ? value.toISOString() : String(value)).slice(0, 10);
  assert.equal(iso(row.planned_start), '2027-02-01');
  assert.equal(iso(row.planned_end), '2027-02-20');
  assert.equal(row.notes, 'تأجيل التشغيل أسبوعين');

  const audit = (await db.query(`select before_data, after_data from public.audit_log
    where entity_id='${orderId}' and action='production_order.header_edited'`)).rows[0];
  assert.ok(audit, 'header edits must be audited');
  assert.equal(audit.after_data.reason, 'تعديل جدول التشغيل');

  await expectReject(
    () => db.query(`select public.edit_production_order_header(
      p_order_id => '${orderId}', p_planned_start => '2027-03-10', p_planned_end => '2027-03-01',
      p_notes => null, p_order_number => null, p_reason => 'تواريخ مقلوبة')`),
    'start after end',
    '22023',
  );

  await expectReject(
    () => db.query(`select public.edit_production_order_header(
      p_order_id => '${orderId}', p_planned_start => null, p_planned_end => null,
      p_notes => null, p_order_number => 'MO-PCE-8-RENAMED', p_reason => 'تغيير الرقم بعد الاعتماد')`),
    'renaming a non-draft order',
    '22023',
  );

  await asSuperuser(db);
  await db.exec(`update public.production_orders set status='completed' where id='${orderId}'`);
  await asUser(db, USER);
  await expectReject(
    () => db.query(`select public.edit_production_order_header(
      p_order_id => '${orderId}', p_planned_start => null, p_planned_end => null,
      p_notes => 'ملاحظة', p_order_number => null, p_reason => 'تعديل أمر مكتمل')`),
    'editing a completed order',
    '22023',
  );
  await db.close();
});

test('the draft order number can be corrected and must stay unique', async () => {
  const db = await openDb();
  const first = await createOrder(db, 'MO-PCE-9');
  const second = await createOrder(db, 'MO-PCE-10');
  await asSuperuser(db);
  await db.exec(`update public.production_orders set status='draft' where id in ('${first}','${second}')`);
  await asUser(db, USER);

  await db.query(`select public.edit_production_order_header(
    p_order_id => '${first}', p_planned_start => null, p_planned_end => null,
    p_notes => null, p_order_number => 'mo-pce-9b', p_reason => 'تصحيح الرقم')`);
  const renamed = (await db.query(`select order_number from public.production_orders where id='${first}'`)).rows[0];
  assert.equal(renamed.order_number, 'MO-PCE-9B', 'numbers are stored upper-cased');

  await expectReject(
    () => db.query(`select public.edit_production_order_header(
      p_order_id => '${second}', p_planned_start => null, p_planned_end => null,
      p_notes => null, p_order_number => 'MO-PCE-9B', p_reason => 'رقم مكرر')`),
    'duplicate order number',
    '23505',
  );
  await db.close();
});

test('material lines are editable in draft and ready_to_receive, never after a receipt', async () => {
  const db = await openDb();
  const orderId = await createOrder(db, 'MO-PCE-11');
  await asSuperuser(db);
  await db.exec(`update public.production_orders set status='draft' where id='${orderId}'`);
  await asUser(db, USER);

  const lineA = await materialRow(db, orderId, MAT_A);
  const lineB = await materialRow(db, orderId, MAT_B);

  // draft: raise A, drop the never-issued B, add C — no release required
  await db.query(`select public.edit_production_order_materials(
    p_order_id => '${orderId}',
    p_lines => '${JSON.stringify([
      { material_id: lineA.id, planned_quantity: 60 },
      { material_id: lineB.id, remove: true },
      { material_product_id: MAT_C, unit_code: 'PCS', conversion_to_base: 1, planned_quantity: 5 },
    ])}'::jsonb,
    p_reason => 'تصحيح خامات المسودة')`);
  assert.equal(num((await materialRow(db, orderId, MAT_A)).planned_quantity), 60);
  assert.equal(await materialRow(db, orderId, MAT_B), undefined, 'an unissued draft line can be removed');
  assert.equal(num((await materialRow(db, orderId, MAT_C)).planned_quantity), 5);

  // ready_to_receive: planned may grow above the issued quantity, never below it
  await asSuperuser(db);
  await db.exec(`update public.production_orders set status='ready_to_receive' where id='${orderId}';
    update public.production_order_materials set issued_quantity=60, consumed_quantity=60 where id='${lineA.id}';`);
  await asUser(db, USER);
  await db.query(`select public.edit_production_order_materials(
    p_order_id => '${orderId}',
    p_lines => '${JSON.stringify([{ material_id: lineA.id, planned_quantity: 70 }])}'::jsonb,
    p_reason => 'زيادة الخطة بعد الصرف')`);
  assert.equal(num((await materialRow(db, orderId, MAT_A)).planned_quantity), 70);
  await expectReject(
    () => db.query(`select public.edit_production_order_materials(
      p_order_id => '${orderId}',
      p_lines => '${JSON.stringify([{ material_id: lineA.id, planned_quantity: 10 }])}'::jsonb,
      p_reason => 'خفض أقل من المصروف')`),
    'planned below the issued quantity',
    '23514',
  );

  // a receipt closes the door, because receipt posting capitalises the cost
  await asSuperuser(db);
  await db.exec(`insert into public.production_receipts(
      production_order_id, product_id, warehouse_id, receipt_date,
      received_quantity, accepted_quantity, rejected_quantity)
    values ('${orderId}','${FG}','${WH_FG}','2027-01-05',1,1,0)`);
  await asUser(db, USER);
  await expectReject(
    () => db.query(`select public.edit_production_order_materials(
      p_order_id => '${orderId}',
      p_lines => '${JSON.stringify([{ material_id: lineA.id, planned_quantity: 80 }])}'::jsonb,
      p_reason => 'تعديل بعد الاستلام')`),
    'editing materials after a receipt',
    '22023',
  );
  await db.close();
});
