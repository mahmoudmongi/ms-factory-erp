import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { asSuperuser, asUser, createTestDb, expectReject } from './harness.mjs';

const ORG = randomUUID();
const BRANCH = randomUUID();
const USER = randomUUID();
const PRODUCT = randomUUID();
const MATERIAL = randomUUID();
const CONTRACTOR = randomUUID();
const BOM = randomUUID();
const WH_FG = randomUUID();

async function openDb() {
  const db = await createTestDb();
  await asSuperuser(db);
  await db.exec(`
    insert into public.currencies(code,name_ar,name_en) values ('EGP','جنيه مصري','Egyptian Pound') on conflict (code) do nothing;
    insert into public.organizations(id,code,name_ar,name_en,base_currency)
    values ('${ORG}','MUC','تكلفة تصنيع','Manufacturing Cost','EGP');
    insert into public.branches(id,organization_id,code,name_ar,name_en)
    values ('${BRANCH}','${ORG}','A','أ','A');
    insert into auth.users(id,email) values ('${USER}','muc@dbtest.local');
    insert into public.roles(code,name_ar,name_en) values ('muc_manager','مدير تصنيع','Manufacturing Manager') on conflict (code) do nothing;
    insert into public.permissions(code,description_ar,description_en) values
      ('production.manage','إدارة الإنتاج','Manage production'),
      ('subcontracting.manage','إدارة التعهيد','Manage subcontracting'),
      ('inventory.move','حركة المخزون','Move inventory'),
      ('accounting.journal.post','ترحيل القيود','Post journals')
      on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id,p.id from public.roles r cross join public.permissions p
    where r.code='muc_manager' on conflict do nothing;
    insert into public.user_roles(user_id,role_id)
    select '${USER}'::uuid,r.id from public.roles r where r.code='muc_manager';
    insert into public.user_branch_access(user_id,branch_id) values ('${USER}','${BRANCH}');
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG}','finished_good','منتج تام','Finished Good',true),
           ('${ORG}','raw_material','خام','Raw Material',true)
    on conflict (organization_id,code) do nothing;
    insert into public.units_of_measure(code,name_ar,name_en) values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.products(id,organization_id,sku,name_ar,product_kind,base_unit)
    values ('${PRODUCT}','${ORG}','FG-MUC','منتج نهائي','finished_good','piece'),
           ('${MATERIAL}','${ORG}','RM-MUC','خامة','raw_material','piece');
    insert into public.boms(id,product_id,version,output_quantity,is_active)
    values ('${BOM}','${PRODUCT}',1,1,true);
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind)
    values ('${CONTRACTOR}','${ORG}','CONT-MUC','مطرز','Subcontractor','subcontractor');
    insert into public.chart_of_accounts(organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${ORG}','1300','مخزون الخامات','Raw Materials','asset','debit'),
           ('${ORG}','1310','تحت التشغيل','WIP','asset','debit'),
           ('${ORG}','1320','منتج تام','Finished Goods','asset','debit'),
           ('${ORG}','2210','تكاليف تصنيع مستحقة','Accrued Manufacturing Costs','liability','credit');
    insert into public.financial_periods(organization_id,period_code,start_date,end_date,status)
    values ('${ORG}','MUC-2026-12','2026-12-01','2026-12-31','open');
    insert into public.warehouses(id,branch_id,code,name_ar,name_en,is_active,warehouse_type)
    values ('${WH_FG}','${BRANCH}','WH-MUC-FG','مخزن تام','Finished',true,'finished_goods');
  `);
  return db;
}

test('manufacturing unit cost defaults to zero, rounds to 4 decimals and is audited', async () => {
  const db = await openDb();
  await asUser(db, USER);

  const withCost = await db.query(`
    select public.create_production_order_with_variant(
      p_organization_id => '${ORG}', p_branch_id => '${BRANCH}', p_order_number => 'MO-MUC-1',
      p_product_id => '${PRODUCT}', p_variant_id => null, p_bom_id => '${BOM}',
      p_planned_quantity => 10, p_planned_start => '2026-12-18', p_planned_end => '2026-12-20',
      p_manufacturing_unit_cost => 1.23456
    ) as id
  `);
  const orderId = withCost.rows[0].id;
  const order = (await db.query(`select manufacturing_unit_cost from public.production_orders where id='${orderId}'`)).rows[0];
  assert.equal(Number(order.manufacturing_unit_cost), 1.2346, 'creation must round per-piece cost to 4 decimals');

  const audit = (await db.query(`
    select after_data from public.audit_log
    where entity_id='${orderId}' and action='production_order.created'
  `)).rows[0];
  assert.equal(Number(audit.after_data['manufacturing_unit_cost']), 1.2346, 'creation audit must carry the committed cost');

  const withoutCost = await db.query(`
    select public.create_production_order(
      p_organization_id => '${ORG}', p_branch_id => '${BRANCH}', p_order_number => 'MO-MUC-2',
      p_product_id => '${PRODUCT}', p_bom_id => '${BOM}', p_planned_quantity => 5
    ) as id
  `);
  const defaultOrder = (await db.query(`select manufacturing_unit_cost from public.production_orders where id='${withoutCost.rows[0].id}'`)).rows[0];
  assert.equal(Number(defaultOrder.manufacturing_unit_cost), 0, 'omitted manufacturing unit cost must default to zero');

  const job = await db.query(`
    select public.create_subcontract_job(
      p_organization_id => '${ORG}', p_branch_id => '${BRANCH}', p_job_number => 'SC-MUC-1',
      p_subcontractor_id => '${CONTRACTOR}', p_product_id => '${PRODUCT}', p_planned_quantity => 8,
      p_expected_return_date => '2026-12-25',
      p_materials => '[{"material_product_id":"${MATERIAL}","quantity":4}]'::jsonb,
      p_manufacturing_unit_cost => 1.23456
    ) as id
  `);
  const jobRow = (await db.query(`select manufacturing_unit_cost from public.subcontract_jobs where id='${job.rows[0].id}'`)).rows[0];
  assert.equal(Number(jobRow.manufacturing_unit_cost), 1.2346, 'subcontract creation must round to 4 decimals too');
  await db.close();
});

test('negative manufacturing unit cost is rejected by RPCs and the check constraint', async () => {
  const db = await openDb();
  await asUser(db, USER);
  await expectReject(
    () => db.query(`
      select public.create_production_order(
        p_organization_id => '${ORG}', p_branch_id => '${BRANCH}', p_order_number => 'MO-MUC-NEG',
        p_product_id => '${PRODUCT}', p_bom_id => '${BOM}', p_planned_quantity => 5,
        p_manufacturing_unit_cost => -1
      )`),
    'negative production manufacturing cost',
    '23514'
  );
  await expectReject(
    () => db.query(`
      select public.create_subcontract_job(
        p_organization_id => '${ORG}', p_branch_id => '${BRANCH}', p_job_number => 'SC-MUC-NEG',
        p_subcontractor_id => '${CONTRACTOR}', p_product_id => '${PRODUCT}', p_planned_quantity => 5,
        p_expected_return_date => '2026-12-25',
        p_materials => '[{"material_product_id":"${MATERIAL}","quantity":4}]'::jsonb,
        p_manufacturing_unit_cost => -1
      )`),
    'negative subcontract manufacturing cost',
    '23514'
  );
  await asSuperuser(db);
  await expectReject(
    () => db.exec(`
      insert into public.production_orders(organization_id,branch_id,order_number,product_id,planned_quantity,status,manufacturing_unit_cost)
      values ('${ORG}','${BRANCH}','MO-MUC-NEG-2','${PRODUCT}',5,'draft',-1)`),
    'negative manufacturing cost check constraint',
    '23514'
  );
  await db.close();
});

test('unit cost edit requires a reason, audits before/after and is blocked after output receipt', async () => {
  const db = await openDb();
  await asUser(db, USER);
  const created = await db.query(`
    select public.create_production_order(
      p_organization_id => '${ORG}', p_branch_id => '${BRANCH}', p_order_number => 'MO-MUC-EDIT',
      p_product_id => '${PRODUCT}', p_bom_id => '${BOM}', p_planned_quantity => 10,
      p_manufacturing_unit_cost => 1
    ) as id
  `);
  const id = created.rows[0].id;

  await expectReject(
    () => db.query(`select public.edit_production_order_unit_cost('${id}',2,'   ')`),
    'blank edit reason',
    '22023'
  );
  await db.query(`select public.edit_production_order_unit_cost('${id}',2.34567,'تصحيح التكلفة')`);
  const edited = (await db.query(`select manufacturing_unit_cost from public.production_orders where id='${id}'`)).rows[0];
  assert.equal(Number(edited.manufacturing_unit_cost), 2.3457, 'edit must round to 4 decimals');

  const editAudit = (await db.query(`
    select before_data,after_data from public.audit_log
    where entity_id='${id}' and action='production_order.unit_cost_edited'
  `)).rows[0];
  assert.equal(Number(editAudit.before_data['manufacturing_unit_cost']), 1, 'audit before_data must carry previous cost');
  assert.equal(Number(editAudit.after_data['manufacturing_unit_cost']), 2.3457, 'audit after_data must carry new cost');
  assert.equal(editAudit.after_data['reason'], 'تصحيح التكلفة', 'audit after_data must carry the reason');

  await asSuperuser(db);
  await db.exec(`update public.production_orders set status='ready_to_receive' where id='${id}'`);
  await asUser(db, USER);
  await db.query(`select private.receive_production_output_impl('${id}','${WH_FG}',10,10,0,'2026-12-18','receipt')`);
  await expectReject(
    () => db.query(`select public.edit_production_order_unit_cost('${id}',3,'بعد الاستلام')`),
    'edit after output receipt',
    '22023'
  );
  await db.close();
});

test('output receipt accrues the received manufacturing share as Dr 1310 / Cr 2210', async () => {
  const db = await openDb();
  await asUser(db, USER);
  const created = await db.query(`
    select public.create_production_order(
      p_organization_id => '${ORG}', p_branch_id => '${BRANCH}', p_order_number => 'MO-MUC-JOURNAL',
      p_product_id => '${PRODUCT}', p_bom_id => '${BOM}', p_planned_quantity => 10,
      p_manufacturing_unit_cost => 5
    ) as id
  `);
  const id = created.rows[0].id;
  await asSuperuser(db);
  await db.exec(`update public.production_orders set status='ready_to_receive' where id='${id}'`);
  await asUser(db, USER);

  const receiptId = (await db.query(`
    select private.receive_production_output_impl('${id}','${WH_FG}',10,10,0,'2026-12-18','receipt') as id
  `)).rows[0].id;
  const receipt = (await db.query(`
    select unit_cost, manufacturing_cost_journal_id from public.production_receipts where id='${receiptId}'
  `)).rows[0];
  assert.equal(Number(receipt.unit_cost), 5, 'committed piece cost must enter the full unit cost: 10*5/10 = 5');
  assert.ok(receipt.manufacturing_cost_journal_id, 'receipt must reference its manufacturing cost journal');

  const lines = (await db.query(`
    select account_code,debit,credit from public.journal_lines where journal_id='${receipt.manufacturing_cost_journal_id}'
  `)).rows;
  const debit = lines.find(l => l.account_code === '1310');
  const credit = lines.find(l => l.account_code === '2210');
  assert.equal(Number(debit.debit), 50, 'Dr WIP 1310 must equal received quantity * manufacturing unit cost');
  assert.equal(Number(credit.credit), 50, 'Cr accrued manufacturing 2210 must balance the same amount');
  assert.equal(lines.length, 2, 'the accrual journal must have exactly one debit and one credit line');

  const audit = (await db.query(`
    select after_data from public.audit_log
    where entity_id='${id}' and action='production_order.partial_receipt'
       or entity_id='${id}' and action='production_order.completed'
  `)).rows[0];
  assert.equal(Number(audit.after_data['manufacturing_cost_amount']), 50, 'receipt audit must record the accrued cost');
  await db.close();
});
