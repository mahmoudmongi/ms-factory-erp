import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { asSuperuser, asUser, createTestDb, expectReject } from './harness.mjs';

const ORG = randomUUID();
const BRANCH = randomUUID();
const USER = randomUUID();
const FG = randomUUID();
const RAW_A = randomUUID();
const RAW_B = randomUUID();
const RAW_WH = randomUUID();
const FG_WH = randomUUID();
const CONTRACTOR = randomUUID();

async function openDb() {
  const db = await createTestDb();
  await asSuperuser(db);
  await db.exec(`
    insert into public.units_of_measure(code,name_ar,name_en)
    values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.organizations(id,code,name_ar,name_en) values ('${ORG}','SET','تسوية','Settlement');
    insert into public.branches(id,organization_id,code,name_ar,name_en)
    values ('${BRANCH}','${ORG}','B1','فرع','Branch One');
    insert into auth.users(id,email) values ('${USER}','settle@dbtest.local');
    insert into public.permissions(code,description_ar,description_en) values
      ('subcontracting.manage','إدارة التعهيد','Subcontracting manage'),
      ('inventory.move','حركة المخزون','Inventory move')
      on conflict (code) do nothing;
    insert into public.roles(code,name_ar,name_en) values ('ops_manager','مدير إنتاج','Ops Manager')
      on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id,p.id from public.roles r cross join public.permissions p
    where r.code='ops_manager' on conflict do nothing;
    insert into public.user_roles(user_id,role_id)
    select '${USER}'::uuid,r.id from public.roles r where r.code='ops_manager';
    insert into public.user_branch_access(user_id,branch_id) values ('${USER}','${BRANCH}');

    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind)
    values ('${CONTRACTOR}','${ORG}','CONT-1','مصنع متعاقد','Contractor','subcontractor');

    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG}','finished_good','منتج تام','Finished Good',true),
           ('${ORG}','raw_material','خام','Raw Material',true)
    on conflict (organization_id,code) do nothing;

    insert into public.products(id,organization_id,sku,name_ar,product_kind,base_unit)
    values ('${FG}','${ORG}','FG-SET','قميص تام','finished_good','piece'),
           ('${RAW_A}','${ORG}','RAW-A','قماش','raw_material','piece'),
           ('${RAW_B}','${ORG}','RAW-B','خيط','raw_material','piece');

    insert into public.warehouses(id,branch_id,code,name_ar,name_en,warehouse_type)
    values ('${RAW_WH}','${BRANCH}','RAW','مخزن الخامات','Raw','raw_materials'),
           ('${FG_WH}','${BRANCH}','FG','مخزن التام','Finished','finished_goods');

    insert into public.chart_of_accounts(organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${ORG}','1300','مخزون الخامات','Raw Materials','asset','debit'),
           ('${ORG}','1310','تحت التشغيل','WIP','asset','debit'),
           ('${ORG}','1320','مخزون إنتاج تام','Finished Goods','asset','debit'),
           ('${ORG}','2210','تكاليف تصنيع مستحقة','Accrued Manufacturing','liability','credit'),
           ('${ORG}','7350','فروق تكلفة لاحقة','Post-receipt variance','cost_of_sales','debit')
    on conflict (organization_id,account_code) do update
      set allow_posting = true, is_active = true;

    insert into public.financial_periods(organization_id,period_code,start_date,end_date,status)
    values ('${ORG}','SET-2026-12','2026-12-01','2026-12-31','open');

    insert into public.stock_movements(
      organization_id,branch_id,warehouse_id,product_id,movement_date,movement_type,
      quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base
    ) values
      ('${ORG}','${BRANCH}','${RAW_WH}','${RAW_A}','2026-12-01','opening_balance',100,0,10,'${USER}',100,'piece',1),
      ('${ORG}','${BRANCH}','${RAW_WH}','${RAW_B}','2026-12-01','opening_balance',50,0,4,'${USER}',50,'piece',1);
  `);
  return db;
}

async function completedJob(db) {
  const job = randomUUID();
  const receipt = randomUUID();
  await asSuperuser(db);
  // The manufacturing trigger authorizes on auth.uid(), so keep superuser rights
  // while impersonating the operator for the seeded receipt movement.
  await db.exec(`select set_config('request.jwt.claim.sub','${USER}',false)`);
  // Mirrors a job that was received and closed before the settlement feature
  // existed: materials dispatched and consumed, output received, no settlement.
  await db.exec(`
    insert into public.subcontract_jobs(id,organization_id,branch_id,job_number,subcontractor_id,product_id,planned_quantity,received_quantity,status)
    values ('${job}','${ORG}','${BRANCH}','SPO-T-1','${CONTRACTOR}','${FG}',100,100,'completed');
    insert into public.subcontract_job_materials(subcontract_job_id,material_product_id,unit_code,planned_quantity,sent_quantity,consumed_quantity,unit_cost)
    values ('${job}','${RAW_A}','piece',100,100,100,10);
    insert into public.subcontract_job_receipts(id,subcontract_job_id,product_id,warehouse_id,receipt_date,received_quantity,accepted_quantity,rejected_quantity,unit_cost,received_by)
    values ('${receipt}','${job}','${FG}','${FG_WH}','2026-12-21',100,100,0,10,'${USER}');
    insert into public.stock_movements(
      organization_id,branch_id,warehouse_id,product_id,movement_date,movement_type,
      quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base,
      subcontract_job_id,subcontract_job_receipt_id
    ) values ('${ORG}','${BRANCH}','${FG_WH}','${FG}','2026-12-21','subcontract_receipt',100,0,10,'${USER}',100,'piece',1,'${job}','${receipt}');
    update public.subcontract_job_receipts
    set stock_movement_id = (select id from public.stock_movements where subcontract_job_receipt_id='${receipt}')
    where id='${receipt}';
  `);
  return job;
}

test('settlement: a completed job accepts late materials and charges them to the finished-good cost', async () => {
  const db = await openDb();
  const job = await completedJob(db);
  const line = (await db.query(
    `select id, sent_quantity, consumed_quantity from public.subcontract_job_materials where subcontract_job_id='${job}'`,
  )).rows[0];

  const layerBefore = Number((await db.query(
    `select unit_cost from public.stock_cost_layers where product_id='${FG}' and warehouse_id='${FG_WH}'`,
  )).rows[0].unit_cost);
  const rawBefore = Number((await db.query(
    `select coalesce(sum(quantity_in-quantity_out),0) q from public.stock_movements where warehouse_id='${RAW_WH}' and product_id='${RAW_B}'`,
  )).rows[0].q);

  await asUser(db, USER);
  const result = (await db.query(
    `select public.settle_subcontract_job_materials('${job}','${RAW_WH}','[
       {"material_id":"${line.id}","sent_quantity":110},
       {"material_product_id":"${RAW_B}","quantity":5,"unit_code":"piece","conversion_to_base":1}
     ]'::jsonb,'خامات وصلت بعد الاستلام','2026-12-22') r`,
  )).rows[0].r;
  assert.equal(Number(result.settled_lines), 2);
  assert.equal(Number(result.total_value), 120, '10 pieces at 10 plus 5 pieces at 4');
  assert.equal(Number(result.capitalized_value), 120, 'the whole batch is still in stock');
  assert.equal(Number(result.variance_value), 0);
  assert.equal(Number(result.cost_per_unit_increase), 1.2);
  assert.ok(result.journal_finished_goods, 'the settlement posts a finished-good revaluation journal');
  assert.equal(result.journal_variance, null);

  await asSuperuser(db);
  const updated = (await db.query(
    `select sent_quantity, consumed_quantity, planned_quantity from public.subcontract_job_materials where id='${line.id}'`,
  )).rows[0];
  assert.equal(Number(updated.sent_quantity), 110);
  assert.equal(Number(updated.consumed_quantity), 110);
  assert.equal(Number(updated.planned_quantity), 110);
  const added = (await db.query(
    `select sent_quantity, consumed_quantity, unit_cost from public.subcontract_job_materials
     where subcontract_job_id='${job}' and material_product_id='${RAW_B}'`,
  )).rows[0];
  assert.equal(Number(added.sent_quantity), 5);
  assert.equal(Number(added.consumed_quantity), 5);

  const layerAfter = Number((await db.query(
    `select unit_cost from public.stock_cost_layers where product_id='${FG}' and warehouse_id='${FG_WH}'`,
  )).rows[0].unit_cost);
  assert.ok(Math.abs(layerAfter - (layerBefore + 1.2)) < 1e-6, 'the finished-good layer absorbs the settlement');

  const rawAfter = Number((await db.query(
    `select coalesce(sum(quantity_in-quantity_out),0) q from public.stock_movements where warehouse_id='${RAW_WH}' and product_id='${RAW_B}'`,
  )).rows[0].q);
  assert.equal(rawAfter, rawBefore - 5, 'the extra material leaves raw stock');

  const receipt = (await db.query(
    `select unit_cost from public.subcontract_job_receipts where subcontract_job_id='${job}'`,
  )).rows[0];
  assert.ok(Math.abs(Number(receipt.unit_cost) - 11.2) < 1e-6, 'the order cost per piece rises by the settled share');

  const journals = (await db.query(
    `select j.status, sum(l.debit)::numeric debit, sum(l.credit)::numeric credit
     from public.journals j join public.journal_lines l on l.journal_id=j.id
     where j.id='${result.journal_finished_goods}' group by j.status`,
  )).rows[0];
  assert.equal(journals.status, 'posted');
  assert.equal(Number(journals.debit), Number(journals.credit));

  const audit = (await db.query(
    `select count(*) n from public.audit_log where action='subcontract_job.materials_settled' and entity_id='${job}'`,
  )).rows[0];
  assert.equal(Number(audit.n), 1);
  await db.close();
});

test('settlement: the sold share of the batch goes to the post-receipt variance account', async () => {
  const db = await openDb();
  const job = await completedJob(db);
  const line = (await db.query(
    `select id from public.subcontract_job_materials where subcontract_job_id='${job}'`,
  )).rows[0];

  await asSuperuser(db);
  await db.exec(`
    insert into public.stock_movements(
      organization_id,branch_id,warehouse_id,product_id,movement_date,movement_type,
      quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base
    ) values ('${ORG}','${BRANCH}','${FG_WH}','${FG}','2026-12-23','sales_issue',0,60,11,'${USER}',60,'piece',1);
  `);

  await asUser(db, USER);
  const result = (await db.query(
    `select public.settle_subcontract_job_materials('${job}','${RAW_WH}','[
       {"material_id":"${line.id}","sent_quantity":110}
     ]'::jsonb,'نقص خامة','2026-12-24') r`,
  )).rows[0].r;
  assert.equal(Number(result.total_value), 100);
  assert.equal(Number(result.capitalized_value), 40, '40 pieces remain in stock');
  assert.equal(Number(result.variance_value), 60, 'the 60 sold pieces pass through 7350');
  assert.ok(result.journal_variance, 'a variance journal is posted');

  await asSuperuser(db);
  const variance = (await db.query(
    `select sum(l.debit)::numeric debit from public.journal_lines l
     where l.journal_id='${result.journal_variance}' and l.account_code='7350'`,
  )).rows[0];
  assert.equal(Number(variance.debit), 60);
  await db.close();
});

test('settlement: guards reject a missing reason, an open job, a lower quantity and missing stock', async () => {
  const db = await openDb();
  const job = await completedJob(db);
  const line = (await db.query(
    `select id from public.subcontract_job_materials where subcontract_job_id='${job}'`,
  )).rows[0];

  await asUser(db, USER);
  await expectReject(
    () => db.exec(`select public.settle_subcontract_job_materials('${job}','${RAW_WH}','[{"material_id":"${line.id}","sent_quantity":110}]'::jsonb,' ')`),
    'a settlement without a reason must be rejected', '22023');
  await expectReject(
    () => db.exec(`select public.settle_subcontract_job_materials('${job}','${RAW_WH}','[{"material_id":"${line.id}","sent_quantity":90}]'::jsonb,'تقليل')`),
    'a settlement cannot reduce the dispatched quantity', '23514');
  await expectReject(
    () => db.exec(`select public.settle_subcontract_job_materials('${job}','${RAW_WH}','[{"material_product_id":"${RAW_B}","quantity":500}]'::jsonb,'رصيد غير كافٍ')`),
    'a settlement cannot exceed available stock', '23514');
  await expectReject(
    () => db.exec(`select public.settle_subcontract_job_materials('${job}','${RAW_WH}','[{"material_product_id":"${FG}","quantity":1}]'::jsonb,'منتج تام')`),
    'a finished good cannot be settled as material', '23514');

  await asSuperuser(db);
  await db.exec(`update public.subcontract_jobs set status='ready_to_receive' where id='${job}'`);
  await asUser(db, USER);
  await expectReject(
    () => db.exec(`select public.settle_subcontract_job_materials('${job}','${RAW_WH}','[{"material_id":"${line.id}","sent_quantity":110}]'::jsonb,'أمر مفتوح')`),
    'an open job must use the plan editor, not the settlement', '22023');
  await db.close();
});

test('settlement: a colour-tracked material settles under a real catalogue colour', async () => {
  const db = await openDb();
  const color = randomUUID();
  await asSuperuser(db);
  await db.exec(`
    insert into public.colors(id,organization_id,name_ar,name_en) values ('${color}','${ORG}','كحلي','Navy');
  `);
  await asUser(db, USER);
  await db.exec(`select public.set_product_colors('${RAW_B}', array['${color}']::uuid[], true)`);
  const variant = (await db.query(
    `select id from public.product_variants where product_id='${RAW_B}' and color_id='${color}'`,
  )).rows[0].id;
  await asSuperuser(db);
  await db.exec(`
    insert into public.stock_movements(
      organization_id,branch_id,warehouse_id,product_id,variant_id,movement_date,movement_type,
      quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base
    ) values ('${ORG}','${BRANCH}','${RAW_WH}','${RAW_B}','${variant}','2026-12-02','opening_balance',50,0,4,'${USER}',50,'piece',1);
  `);

  const job = await completedJob(db);
  // The plan line for the colour-tracked material carries no colour (legacy shape).
  await asSuperuser(db);
  await db.exec(`
    insert into public.subcontract_job_materials(subcontract_job_id,material_product_id,unit_code,planned_quantity,sent_quantity,consumed_quantity,unit_cost)
    values ('${job}','${RAW_B}','piece',10,10,10,4);
  `);
  const line = (await db.query(
    `select id from public.subcontract_job_materials where subcontract_job_id='${job}' and material_product_id='${RAW_B}'`,
  )).rows[0];

  await asUser(db, USER);
  await expectReject(
    () => db.exec(`select public.settle_subcontract_job_materials('${job}','${RAW_WH}','[{"material_id":"${line.id}","sent_quantity":15}]'::jsonb,'بدون لون')`),
    'a colour-tracked material needs its colour', '23514');

  await asUser(db, USER);
  const result = (await db.query(
    `select public.settle_subcontract_job_materials('${job}','${RAW_WH}','[
       {"material_id":"${line.id}","sent_quantity":15,"variant_id":"${variant}"}
     ]'::jsonb,'كمية إضافية بلون كحلي','2026-12-23') r`,
  )).rows[0].r;
  assert.equal(Number(result.total_value), 20, '5 extra pieces at 4');

  await asSuperuser(db);
  const unclassified = (await db.query(
    `select sent_quantity from public.subcontract_job_materials where id='${line.id}'`,
  )).rows[0];
  assert.equal(Number(unclassified.sent_quantity), 10, 'the colour-less line keeps its history');
  const colourLine = (await db.query(
    `select sent_quantity, consumed_quantity, variant_id from public.subcontract_job_materials
     where subcontract_job_id='${job}' and variant_id='${variant}'`,
  )).rows[0];
  assert.equal(Number(colourLine.sent_quantity), 5);
  assert.equal(Number(colourLine.consumed_quantity), 5);
  const movement = (await db.query(
    `select variant_id from public.stock_movements
     where subcontract_job_id='${job}' and movement_type='subcontract_sent' and product_id='${RAW_B}'`,
  )).rows[0];
  assert.equal(movement.variant_id, variant, 'the issue movement carries the catalogue colour');
  await db.close();
});
