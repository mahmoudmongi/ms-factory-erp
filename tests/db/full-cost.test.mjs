import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { asSuperuser, createTestDb } from './harness.mjs';

const ORG = randomUUID();
const BRANCH_A = randomUUID();
const PRODUCT = randomUUID();
const MATERIAL = randomUUID();
const CONTRACTOR = randomUUID();
const USER = randomUUID();
const INSP = randomUUID();
const DISP = randomUUID();
const WH_FINISHED = randomUUID();

// Keep the owner role (bypasses RLS on write-locked ledger tables) while
// presenting a real auth.uid() so manufacturing journal triggers accept the seed.
async function asOwnerWithClaim(db, userId) {
  await db.exec('reset role');
  await db.exec(`select set_config('request.jwt.claim.sub', '${userId}', false)`);
}

async function openDb() {
  const db = await createTestDb();
  await asSuperuser(db);
  await db.exec(`
    insert into public.organizations(id,code,name_ar,name_en) values ('${ORG}','FULLCOST','ملاحظات','FullCost');
    insert into public.branches(id,organization_id,code,name_ar,name_en)
    values ('${BRANCH_A}','${ORG}','A','أ','A');
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG}','finished_good','منتج تام','Finished Good',true),
           ('${ORG}','raw_material','خام','Raw Material',true)
      on conflict (organization_id,code) do nothing;
    insert into public.units_of_measure(code,name_ar,name_en) values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.products(id,organization_id,sku,name_ar,product_kind,base_unit)
    values ('${PRODUCT}','${ORG}','FG-1','منتج نهائي','finished_good','piece'),
           ('${MATERIAL}','${ORG}','RM-1','خامة','raw_material','piece');
    insert into public.chart_of_accounts(organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${ORG}','1300','مخزون الخامات','Raw Materials','asset','debit'),
           ('${ORG}','1310','تحت التشغيل','WIP','asset','debit'),
           ('${ORG}','1320','منتج تام','Finished Goods','asset','debit'),
           ('${ORG}','2210','تكاليف تصنيع مستحقة','Accrued Manufacturing Costs','liability','credit');
    insert into public.financial_periods(organization_id,period_code,start_date,end_date,status)
    values ('${ORG}','FC-2026-12','2026-12-01','2026-12-31','open');
    insert into public.production_orders(organization_id,branch_id,order_number,product_id,planned_quantity,status,manufacturing_unit_cost)
    values ('${ORG}','${BRANCH_A}','PO-FC-1','${PRODUCT}',10,'released',5);
    insert into auth.users(id,email) values ('${USER}','fullcost@dbtest.local');
    insert into public.roles(code,name_ar,name_en) values ('fc_manager','مدير تكلفة','Full Cost Manager') on conflict (code) do nothing;
    insert into public.permissions(code,description_ar,description_en) values
      ('production.manage','إدارة التصنيع','Manage production'),
      ('subcontracting.manage','إدارة التعهيد','Manage subcontracting'),
      ('inventory.move','حركة المخزون','Move inventory')
      on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
      select r.id,p.id from public.roles r cross join public.permissions p where r.code='fc_manager'
      on conflict do nothing;
    insert into public.user_roles(user_id,role_id) select '${USER}'::uuid,r.id from public.roles r where r.code='fc_manager';
    insert into public.user_branch_access(user_id,branch_id) values ('${USER}','${BRANCH_A}');
    insert into public.warehouses(id,branch_id,code,name_ar,name_en,is_active,warehouse_type)
    values ('${WH_FINISHED}','${BRANCH_A}','WH-FC-FG','مخزن التام','Finished Goods',true,'finished_goods');
  `);
  await asOwnerWithClaim(db, USER);
  return db;
}

test('production order full-cost formula matches authoritative DB formula', async () => {
  const db = await openDb();
  
  // Seed production order materials with mixed issued/returned/consumed
  // Line A: issued=5, returned=0, consumed=5, unit_cost=10  => net (5-0)*10 = 50
  // Line B: issued=3, returned=1, consumed=2, unit_cost=12  => net (3-1)*12 = 24
  // materials_net_value = 50 + 24 = 74
  await db.exec(`
    insert into public.production_order_materials(production_order_id,material_product_id,unit_code,planned_quantity,issued_quantity,returned_quantity,consumed_quantity,unit_cost)
    values ((select id from public.production_orders limit 1),'${MATERIAL}','piece',10,5,0,5,10),
           ((select id from public.production_orders limit 1),'${MATERIAL}','piece',10,3,1,2,12);
  `);
  
  // Additional costs: one entry of 500 with exchange_rate 1 => 500
  await db.exec(`
    insert into public.production_cost_entries(production_order_id,amount,exchange_rate,cost_type,description,currency_code,cost_date,created_by)
    select id,500,1,'labor','labor test','EGP','2026-12-18',auth.uid() from public.production_orders limit 1;
  `);
  
  // Rework: order referencing the production order (source_type/source_id),
  // with a consumed movement of quantity 3 at unit_cost 10 => 30
  await db.exec(`
    insert into public.quality_inspections(id,organization_id,branch_id,source_type,source_id,inspection_number,presented_quantity,status,inspector_id,created_by)
    select '${INSP}','${ORG}','${BRANCH_A}','production_order',o.id,'INSP-FC-1',10,'finalized','${USER}','${USER}' from public.production_orders o limit 1;
    insert into public.quality_dispositions(id,inspection_id,decision,quantity,created_by)
    values ('${DISP}','${INSP}','rework',3,'${USER}');
    insert into public.production_rework_orders(organization_id,branch_id,source_type,source_id,source_inspection_id,source_disposition_id,rework_number,rework_quantity,created_by)
    select '${ORG}','${BRANCH_A}','production_order',o.id,'${INSP}','${DISP}','RW-FC-1',3,'${USER}' from public.production_orders o limit 1;
    insert into public.quality_rework_material_transactions(rework_order_id,reference_code,movement_type,product_id,quantity,unit_code,unit_cost,created_by)
    select rw.id,'RW-FC-CONS','consumed','${MATERIAL}',3,'piece',10,'${USER}' from public.production_rework_orders rw limit 1;
  `);
  
  // Also add a non-consumed rework movement (waste) that must NOT count
  await db.exec(`
    insert into public.quality_rework_material_transactions(rework_order_id,reference_code,movement_type,product_id,quantity,unit_code,unit_cost,created_by)
    select rw.id,'RW-FC-WASTE','waste','${MATERIAL}',7,'piece',10,'${USER}' from public.production_rework_orders rw limit 1;
  `);
  
  // The authoritative full-cost query (as implemented in the receipt RPCs):
  const costResult = await db.query(`
    select 
      (select coalesce(sum((m.issued_quantity - m.returned_quantity) * m.unit_cost),0) from public.production_order_materials m where m.production_order_id = o.id) as materials_net_value,
      (select coalesce(sum(c.amount * c.exchange_rate),0) from public.production_cost_entries c where c.production_order_id = o.id) as additional_costs_total,
      (select coalesce(sum(t.quantity * t.unit_cost),0) from public.production_rework_orders rw
        join public.quality_rework_material_transactions t on t.rework_order_id = rw.id
        where rw.source_type='production_order' and rw.source_id = o.id and t.movement_type='consumed') as rework_value
    from public.production_orders o
    where o.order_number='PO-FC-1'
  `);
  
  const cost = costResult.rows[0];
  assert.ok(cost, 'Full cost calculation should return values');
  assert.equal(Number(cost.materials_net_value), 74, 'Materials net value should be Σ(issued-returned)*unit_cost = 74');
  assert.equal(Number(cost.additional_costs_total), 500, 'Additional costs total should be Σ amount*exchange_rate = 500');
  assert.equal(Number(cost.rework_value), 30, 'Rework value should be Σ quantity*unit_cost for consumed movements only = 30');
  
  const pieceCost = (await db.query(`select round(planned_quantity * manufacturing_unit_cost, 4) as v from public.production_orders where order_number='PO-FC-1'`)).rows[0];
  assert.equal(Number(pieceCost.v), 50, 'Committed piece cost should be planned_quantity * manufacturing_unit_cost = 50');

  const total = Number(cost.materials_net_value) + Number(cost.additional_costs_total) + Number(cost.rework_value) + Number(pieceCost.v);
  assert.equal(total, 654, 'Full order cost total should be materials + additional + rework + piece cost = 654');

  // Exercise the real receipt RPC with all cost components in one scenario.
  // 654 total cost / 10 planned units = 65.4 per received unit.
  await db.exec(`update public.production_orders set status='ready_to_receive' where order_number='PO-FC-1'`);
  const receiptId = (await db.query(`
    select private.receive_production_output_impl(
      (select id from public.production_orders where order_number='PO-FC-1'),
      '${WH_FINISHED}',10,10,0,'2026-12-18','integrated full-cost receipt test'
    ) as id
  `)).rows[0].id;
  const receipt = (await db.query(`
    select unit_cost,stock_movement_id from public.production_receipts where id='${receiptId}'
  `)).rows[0];
  assert.equal(Number(receipt.unit_cost),65.4,'receipt RPC must allocate materials + additional + consumed rework + manufacturing unit cost');
  assert.ok(receipt.stock_movement_id,'accepted output must create a stock movement');
  const movement = (await db.query(`
    select unit_cost,quantity_in from public.stock_movements where id='${receipt.stock_movement_id}'
  `)).rows[0];
  assert.equal(Number(movement.unit_cost),65.4,'stock movement FIFO layer must use the integrated full unit cost');
  assert.equal(Number(movement.quantity_in),10,'stock movement must record the accepted quantity');
  
  await db.close();
});

test('subcontract job full-cost formula matches authoritative DB formula', async () => {
  const db = await createTestDb();
  await asSuperuser(db);
  await db.exec(`
    insert into public.organizations(id,code,name_ar,name_en) values ('${ORG}','FULLCOST','ملاحظات','FullCost');
    insert into public.branches(id,organization_id,code,name_ar,name_en)
    values ('${BRANCH_A}','${ORG}','A','أ','A');
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG}','finished_good','منتج تام','Finished Good',true),
           ('${ORG}','raw_material','خام','Raw Material',true)
      on conflict (organization_id,code) do nothing;
    insert into public.units_of_measure(code,name_ar,name_en) values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.products(id,organization_id,sku,name_ar,product_kind,base_unit)
    values ('${PRODUCT}','${ORG}','FG-1','منتج نهائي','finished_good','piece'),
           ('${MATERIAL}','${ORG}','RM-1','خامة','raw_material','piece');
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind)
    values ('${CONTRACTOR}','${ORG}','CONT-1','مطرز','Embroidery Co','subcontractor');
    insert into public.chart_of_accounts(organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${ORG}','1300','مخزون الخامات','Raw Materials','asset','debit'),
           ('${ORG}','1310','تحت التشغيل','WIP','asset','debit'),
           ('${ORG}','1320','منتج تام','Finished Goods','asset','debit'),
           ('${ORG}','2210','تكاليف تصنيع مستحقة','Accrued Manufacturing Costs','liability','credit');
    insert into public.financial_periods(organization_id,period_code,start_date,end_date,status)
    values ('${ORG}','FC-2026-12','2026-12-01','2026-12-31','open');
    insert into public.subcontract_jobs(organization_id,branch_id,job_number,subcontractor_id,product_id,planned_quantity,expected_return_date,status,manufacturing_unit_cost)
    values ('${ORG}','${BRANCH_A}','SC-FC-1','${CONTRACTOR}','${PRODUCT}',10,'2026-12-25','in_progress',5);
    insert into auth.users(id,email) values ('${USER}','fullcost2@dbtest.local');
    insert into public.roles(code,name_ar,name_en) values ('fc_manager','مدير تكلفة','Full Cost Manager') on conflict (code) do nothing;
    insert into public.permissions(code,description_ar,description_en) values
      ('production.manage','إدارة التصنيع','Manage production'),
      ('subcontracting.manage','إدارة التعهيد','Manage subcontracting')
      on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
      select r.id,p.id from public.roles r cross join public.permissions p where r.code='fc_manager'
      on conflict do nothing;
    insert into public.user_roles(user_id,role_id) select '${USER}'::uuid,r.id from public.roles r where r.code='fc_manager';
    insert into public.user_branch_access(user_id,branch_id) values ('${USER}','${BRANCH_A}');
  `);
  await asOwnerWithClaim(db, USER);
  
  // Seed subcontract job materials: sent/returned with unit costs
  // Line A: sent=6, returned=0, unit_cost=10 => (6-0)*10 = 60
  // Line B: sent=4, returned=2, unit_cost=12 => (4-2)*12 = 24
  // materials_net_value = 60 + 24 = 84
  await db.exec(`
    insert into public.subcontract_job_materials(subcontract_job_id,material_product_id,unit_code,planned_quantity,sent_quantity,returned_quantity,unit_cost)
    values ((select id from public.subcontract_jobs limit 1),'${MATERIAL}','piece',10,6,0,10),
           ((select id from public.subcontract_jobs limit 1),'${MATERIAL}','piece',10,4,2,12);
  `);
  
  // Additional costs: 500 with exchange_rate 1 => 500
  await db.exec(`
    insert into public.subcontract_job_costs(subcontract_job_id,amount,exchange_rate,cost_type,description,currency_code,cost_date,created_by)
    select id,500,1,'labor','labor test','EGP','2026-12-18',auth.uid() from public.subcontract_jobs limit 1;
  `);
  
  // Rework: order referencing the subcontract job
  // consumed quantity 2 at unit_cost 10 => 20
  await db.exec(`
    insert into public.quality_inspections(id,organization_id,branch_id,source_type,source_id,inspection_number,presented_quantity,status,inspector_id,created_by)
    select '${INSP}','${ORG}','${BRANCH_A}','subcontract_job',j.id,'INSP-FCS-1',10,'finalized','${USER}','${USER}' from public.subcontract_jobs j limit 1;
    insert into public.quality_dispositions(id,inspection_id,decision,quantity,created_by)
    values ('${DISP}','${INSP}','rework',2,'${USER}');
    insert into public.production_rework_orders(organization_id,branch_id,source_type,source_id,source_inspection_id,source_disposition_id,rework_number,rework_quantity,created_by)
    select '${ORG}','${BRANCH_A}','subcontract_job',j.id,'${INSP}','${DISP}','RW-FCS-1',2,'${USER}' from public.subcontract_jobs j limit 1;
    insert into public.quality_rework_material_transactions(rework_order_id,reference_code,movement_type,product_id,quantity,unit_code,unit_cost,created_by)
    select rw.id,'RW-FCS-CONS','consumed','${MATERIAL}',2,'piece',10,'${USER}' from public.production_rework_orders rw limit 1;
  `);
  
  // The authoritative full-cost query:
  const costResult = await db.query(`
    select 
      (select coalesce(sum((m.sent_quantity - m.returned_quantity) * m.unit_cost),0) from public.subcontract_job_materials m where m.subcontract_job_id = o.id) as materials_net_value,
      (select coalesce(sum(c.amount * c.exchange_rate),0) from public.subcontract_job_costs c where c.subcontract_job_id = o.id) as additional_costs_total,
      (select coalesce(sum(t.quantity * t.unit_cost),0) from public.production_rework_orders rw
        join public.quality_rework_material_transactions t on t.rework_order_id = rw.id
        where rw.source_type='subcontract_job' and rw.source_id = o.id and t.movement_type='consumed') as rework_value
    from public.subcontract_jobs o
    where o.job_number='SC-FC-1'
  `);
  
  const cost = costResult.rows[0];
  assert.ok(cost, 'Full cost calculation should return values');
  assert.equal(Number(cost.materials_net_value), 84, 'Subcontract materials net value should be Σ(sent-returned)*unit_cost = 84');
  assert.equal(Number(cost.additional_costs_total), 500, 'Subcontract additional costs total should be Σ amount*exchange_rate = 500');
  assert.equal(Number(cost.rework_value), 20, 'Subcontract rework value should be Σ quantity*unit_cost for consumed movements only = 20');
  
  const pieceCost = (await db.query(`select round(planned_quantity * manufacturing_unit_cost, 4) as v from public.subcontract_jobs where job_number='SC-FC-1'`)).rows[0];
  assert.equal(Number(pieceCost.v), 50, 'Committed piece cost should be planned_quantity * manufacturing_unit_cost = 50');

  const total = Number(cost.materials_net_value) + Number(cost.additional_costs_total) + Number(cost.rework_value) + Number(pieceCost.v);
  assert.equal(total, 654, 'Full subcontract job cost total should be materials + additional + rework + piece cost = 654');
  
  await db.close();
});
