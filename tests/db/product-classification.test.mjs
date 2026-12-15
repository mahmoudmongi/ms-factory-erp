import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { asSuperuser, createTestDb, expectReject } from './harness.mjs';

// Product classification guards (migration 20261215230000):
// explicit false blocks production orders and purchase lines; NULL/true pass.

const ORG_ID = randomUUID();
const BRANCH = randomUUID();
const PARTY = randomUUID();
const PURCHASE_DOC = randomUUID();
const SALES_DOC = randomUUID();
const MFG_ONLY = randomUUID();
const READY_ONLY = randomUUID();
const UNCLASSIFIED = randomUUID();

async function openDb() {
  const db = await createTestDb();
  await asSuperuser(db);
  await db.exec(`
    insert into public.organizations(id,code,name_ar,name_en,base_currency)
    values ('${ORG_ID}','PCLTEST','اختبار تصنيف','Classification Test','EGP');
    insert into public.branches(id,organization_id,code,name_ar,name_en)
    values ('${BRANCH}','${ORG_ID}','A','فرع أ','Branch A');
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind)
    values ('${PARTY}','${ORG_ID}','P-PCL','طرف تصنيف','Classification Party','both');
    insert into public.units_of_measure(code,name_ar,name_en) values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG_ID}','finished_good','منتج تام','Finished Good',true),
           ('${ORG_ID}','raw_material','خامة','Raw Material',true)
    on conflict (organization_id,code) do nothing;
    insert into public.products(id,organization_id,sku,name_ar,name_en,product_kind,base_unit,can_manufacture,can_purchase_ready)
    values ('${MFG_ONLY}','${ORG_ID}','MFG-PCL','مُصنَّع فقط','Manufactured Only','finished_good','piece',true,false),
           ('${READY_ONLY}','${ORG_ID}','RDY-PCL','جاهز فقط','Ready Only','finished_good','piece',false,true),
           ('${UNCLASSIFIED}','${ORG_ID}','UNC-PCL','غير مصنّف','Unclassified','finished_good','piece',null,null);
    insert into public.documents(id,organization_id,branch_id,document_type,document_number,document_date,party_id,currency_code,exchange_rate,status,header_discount_amount,tax_amount)
    values ('${PURCHASE_DOC}','${ORG_ID}','${BRANCH}','purchase_invoice','PI-PCL-1','2026-12-05','${PARTY}','EGP',1,'draft',0,0),
           ('${SALES_DOC}','${ORG_ID}','${BRANCH}','sales_invoice','SI-PCL-1','2026-12-05','${PARTY}','EGP',1,'draft',0,0);
  `);
  return db;
}

test('classification: explicit false blocks production order and purchase line, NULL passes', async () => {
  const db = await openDb();
  await expectReject(
    () => db.query(`insert into public.production_orders(id,organization_id,branch_id,order_number,product_id,planned_quantity,status)
                    values ('${randomUUID()}','${ORG_ID}','${BRANCH}','PO-PCL-1','${READY_ONLY}',1,'draft')`),
    'ready-only product must be blocked from production orders', '23514');

  const okOrder = await db.query(`insert into public.production_orders(id,organization_id,branch_id,order_number,product_id,planned_quantity,status)
                    values ('${randomUUID()}','${ORG_ID}','${BRANCH}','PO-PCL-2','${UNCLASSIFIED}',1,'draft') returning id`);
  assert.ok(okOrder.rows[0].id, 'unclassified product must pass the manufacture guard');

  await expectReject(
    () => db.query(`insert into public.document_lines(document_id,product_id,quantity,unit_price,discount_amount,line_total)
                    values ('${PURCHASE_DOC}','${MFG_ONLY}',1,10,0,10)`),
    'manufactured-only product must be blocked from purchase lines', '23514');

  const okLine = await db.query(`insert into public.document_lines(document_id,product_id,quantity,unit_price,discount_amount,line_total)
                    values ('${PURCHASE_DOC}','${READY_ONLY}',1,10,0,10) returning id`);
  assert.ok(okLine.rows[0].id, 'ready product must pass the purchase guard');

  const salesLine = await db.query(`insert into public.document_lines(document_id,product_id,quantity,unit_price,discount_amount,line_total)
                    values ('${SALES_DOC}','${MFG_ONLY}',1,10,0,10) returning id`);
  assert.ok(salesLine.rows[0].id, 'purchase guard must not affect sales lines');
  await db.close();
});
