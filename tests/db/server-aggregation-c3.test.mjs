import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { asSuperuser, asUser, createTestDb, expectReject } from './harness.mjs';

// Parity for the C3 server-side aggregation RPCs (migration 20261218090000)
// against the browser aggregation they replace:
//  - treasury_account_statement: branch/posted/period filter + exchange_rate conversion
//  - dashboard_invoice_list: raw total max(0, lines - header discount) + posted returns
//  - report_movement_timeline: documents + vouchers + transfers merged, invoice totals

const ORG_ID = randomUUID();
const ORG_B = randomUUID();
const BRANCH_A = randomUUID();
const BRANCH_B = randomUUID();
const USER_A = randomUUID();
const USER_NONE = randomUUID();
const CUSTOMER = randomUUID();
const SUPPLIER = randomUUID();
const PRODUCT = randomUUID();
const WH = randomUUID();
const CASH1 = randomUUID();
const CASH2 = randomUUID();
const GL_CASH1 = randomUUID();
const GL_CASH2 = randomUUID();
const GL_REVENUE = randomUUID();
const GL_OTHER_ORG = randomUUID();
const BOX1 = randomUUID();
const BOX2 = randomUUID();
const J_MAIN = randomUUID();
const J_MANUAL = randomUUID();
const J_DRAFT = randomUUID();
const J_OTHER_BRANCH = randomUUID();
const J_REVERSAL = randomUUID();
const J_PREV = randomUUID();
const SI1 = randomUUID();
const SI2 = randomUUID();
const SI3 = randomUUID();
const SI_DRAFT = randomUUID();
const SI_OTHER = randomUUID();
const PI1 = randomUUID();
const SR_POSTED = randomUUID();
const SR_DRAFT = randomUUID();
const PR_POSTED = randomUUID();
const CD_REC = randomUUID();
const CD_PAY = randomUUID();
const TRANSFER = randomUUID();

async function seed(db) {
  await asSuperuser(db);
  await db.exec(`
    -- Marker journals for aggregation only: single-sided lines are the fixture's point,
    -- so the balance and attribution guards are off while the seed is written.
    alter table public.journals disable trigger journals_assert_integrity;
    alter table public.journal_lines disable trigger journal_lines_assert_integrity;
    alter table public.sales_invoices disable trigger sales_invoices_assert_link;
    alter table public.purchase_invoices disable trigger purchase_invoices_assert_link;
  `);
  await db.exec(`
    insert into public.organizations(id,code,name_ar,name_en,base_currency)
    values ('${ORG_ID}','C3TEST','اختبار تجميع','C3 Test','EGP'),
           ('${ORG_B}','C3OTHER','منظمة أخرى','Other Org','EGP');
    insert into public.branches(id,organization_id,code,name_ar,name_en)
    values ('${BRANCH_A}','${ORG_ID}','A','فرع أ','Branch A'),
           ('${BRANCH_B}','${ORG_ID}','B','فرع ب','Branch B');
    insert into auth.users(id,email)
    values ('${USER_A}','c3@dbtest.local'),('${USER_NONE}','c3none@dbtest.local');
    insert into public.roles(code,name_ar,name_en)
    values ('dbtest_c3','محاسب C3','C3 Accountant') on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id, p.id from public.roles r cross join public.permissions p
    where r.code='dbtest_c3' on conflict do nothing;
    insert into public.user_roles(user_id,role_id)
    select '${USER_A}'::uuid, r.id from public.roles r where r.code='dbtest_c3';
    insert into public.user_branch_access(user_id,branch_id) values ('${USER_A}','${BRANCH_A}');
    insert into public.currencies(code,name_ar,name_en) values ('USD','دولار أمريكي','US Dollar') on conflict do nothing;
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind,credit_limit)
    values ('${CUSTOMER}','${ORG_ID}','C-C3','عميل C3','C3 Customer','customer',0),
           ('${SUPPLIER}','${ORG_ID}','S-C3','مورد C3','C3 Supplier','supplier',0);
    insert into public.units_of_measure(code,name_ar,name_en) values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG_ID}','finished_good','منتج تام','Finished Good',true) on conflict (organization_id,code) do nothing;
    insert into public.products(id,organization_id,sku,name_ar,name_en,product_kind,base_unit)
    values ('${PRODUCT}','${ORG_ID}','FG-C3','منتج C3','C3 Product','finished_good','piece');
    insert into public.warehouses(id,branch_id,code,name_ar,name_en,warehouse_type)
    values ('${WH}','${BRANCH_A}','WH-C3','مخزن C3','C3 WH','finished_goods');
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${GL_CASH1}','${ORG_ID}','1000','نقدية C3','C3 Cash','asset','debit'),
           ('${GL_CASH2}','${ORG_ID}','1001','نقدية 2 C3','C3 Cash 2','asset','debit'),
           ('${GL_REVENUE}','${ORG_ID}','4000','إيراد C3','C3 Revenue','revenue','credit'),
           ('${GL_OTHER_ORG}','${ORG_B}','1000','نقدية أخرى','Other Cash','asset','debit');
    insert into public.cash_boxes(id,branch_id,account_code,name_ar,name_en,currency_code,gl_account_id)
    values ('${BOX1}','${BRANCH_A}','CASH-C3-1','خزينة C3','C3 Cash Box','EGP','${GL_CASH1}'),
           ('${BOX2}','${BRANCH_A}','CASH-C3-2','خزينة C3 2','C3 Cash Box 2','EGP','${GL_CASH2}');

    -- Journals for the account statement (all lines on GL_CASH1, branch A
    -- unless noted).
    insert into public.journals(id,organization_id,branch_id,journal_number,journal_date,description,status,is_manual_entry,is_closing_entry,reversal_of)
    values
      ('${J_MAIN}','${ORG_ID}','${BRANCH_A}','J-C3-1','2026-12-05','Main journal','posted',false,false,null),
      ('${J_MANUAL}','${ORG_ID}','${BRANCH_A}','J-C3-2','2026-12-10','Manual journal','posted',true,false,null),
      ('${J_DRAFT}','${ORG_ID}','${BRANCH_A}','J-C3-3','2026-12-11','Draft journal','draft',false,false,null),
      ('${J_OTHER_BRANCH}','${ORG_ID}','${BRANCH_B}','J-C3-4','2026-12-12','Other branch','posted',false,false,null),
      ('${J_REVERSAL}','${ORG_ID}','${BRANCH_A}','J-C3-5','2026-12-12','Reversal','posted',false,false,'${J_MAIN}'),
      ('${J_PREV}','${ORG_ID}','${BRANCH_A}','J-C3-0','2026-11-30','Previous period','posted',false,false,null);
    insert into public.journal_lines(journal_id,account_code,account_id,description,debit,credit,currency_code,exchange_rate,party_id)
    values
      ('${J_MAIN}','1000','${GL_CASH1}','Main debit',200,0,'USD',2,'${CUSTOMER}'),
      ('${J_MAIN}','1000','${GL_CASH1}','Main credit',0,50,'USD',2,null),
      ('${J_MANUAL}','1000','${GL_CASH1}','Manual debit',300,0,'USD',2,null),
      ('${J_DRAFT}','1000','${GL_CASH1}','Draft debit',100,0,'EGP',1,null),
      ('${J_OTHER_BRANCH}','1000','${GL_CASH1}','Branch B debit',50,0,'EGP',1,null),
      ('${J_REVERSAL}','1000','${GL_CASH1}','Reversal debit',20,0,'EGP',1,null),
      ('${J_PREV}','1000','${GL_CASH1}','Previous debit',500,0,'EGP',1,null);

    -- Invoices for the dashboard drilldown.
    insert into public.documents(id,organization_id,branch_id,document_type,document_number,document_date,due_date,party_id,currency_code,exchange_rate,status,header_discount_amount,tax_amount)
    values
      ('${SI1}','${ORG_ID}','${BRANCH_A}','sales_invoice','SI-C3-1','2026-12-05','2026-12-20','${CUSTOMER}','EGP',1,'posted',20,0),
      ('${SI2}','${ORG_ID}','${BRANCH_A}','sales_invoice','SI-C3-2','2026-12-06','2026-12-21','${CUSTOMER}','USD',2,'posted',0,0),
      ('${SI3}','${ORG_ID}','${BRANCH_A}','sales_invoice','SI-C3-3','2026-12-07','2026-12-22','${CUSTOMER}','EGP',1,'posted',500,0),
      ('${SI_DRAFT}','${ORG_ID}','${BRANCH_A}','sales_invoice','SI-C3-D','2026-12-08','2026-12-23','${CUSTOMER}','EGP',1,'draft',0,0),
      ('${SI_OTHER}','${ORG_ID}','${BRANCH_B}','sales_invoice','SI-C3-B','2026-12-05','2026-12-20','${CUSTOMER}','EGP',1,'posted',0,0),
      ('${PI1}','${ORG_ID}','${BRANCH_A}','purchase_invoice','PI-C3-1','2026-12-06','2026-12-21','${SUPPLIER}','USD',2,'posted',10,0);
    insert into public.document_lines(document_id,product_id,quantity,unit_price,discount_amount,line_total)
    values
      ('${SI1}','${PRODUCT}',2,475,0,950),
      ('${SI2}','${PRODUCT}',1,200,0,200),
      ('${SI3}','${PRODUCT}',1,100,0,100),
      ('${SI_DRAFT}','${PRODUCT}',1,50,0,50),
      ('${SI_OTHER}','${PRODUCT}',1,70,0,70),
      ('${PI1}','${PRODUCT}',2,110,0,220);
    insert into public.sales_invoices(document_id,warehouse_id)
    values
      ('${SI1}','${WH}'), ('${SI2}','${WH}'), ('${SI3}','${WH}'),
      ('${SI_DRAFT}','${WH}'), ('${SI_OTHER}','${WH}');
    insert into public.purchase_invoices(document_id,warehouse_id)
    values ('${PI1}','${WH}');
    insert into public.sales_returns(id,organization_id,branch_id,party_id,sales_invoice_document_id,warehouse_id,return_number,return_date,currency_code,exchange_rate,total_amount,status)
    values
      ('${SR_POSTED}','${ORG_ID}','${BRANCH_A}','${CUSTOMER}','${SI1}','${WH}','SR-C3-1','2026-12-07','EGP',1,100,'posted'),
      ('${SR_DRAFT}','${ORG_ID}','${BRANCH_A}','${CUSTOMER}','${SI1}','${WH}','SR-C3-D','2026-12-07','EGP',1,500,'draft');
    insert into public.purchase_returns(id,organization_id,branch_id,party_id,purchase_invoice_document_id,warehouse_id,return_number,return_date,currency_code,exchange_rate,total_amount,status)
    values ('${PR_POSTED}','${ORG_ID}','${BRANCH_A}','${SUPPLIER}','${PI1}','${WH}','PR-C3-1','2026-12-08','USD',2,30,'posted');

    -- Vouchers and transfer for the movement timeline.
    insert into public.cash_documents(id,organization_id,branch_id,document_type,document_number,document_date,payment_method,cash_box_id,party_id,currency_code,exchange_rate,amount,status,journal_id)
    values
      ('${CD_REC}','${ORG_ID}','${BRANCH_A}','receipt','REC-C3-1','2026-12-09','cash','${BOX1}','${CUSTOMER}','EGP',1,150,'posted',null),
      ('${CD_PAY}','${ORG_ID}','${BRANCH_A}','payment','PAY-C3-1','2026-12-11','cash','${BOX1}','${SUPPLIER}','EGP',1,40,'draft',null);
    insert into public.cash_transfers(id,organization_id,branch_id,transfer_number,transfer_date,source_type,source_cash_box_id,destination_type,destination_cash_box_id,currency_code,exchange_rate,amount,status)
    values ('${TRANSFER}','${ORG_ID}','${BRANCH_A}','TR-C3-1','2026-12-12','cash','${BOX1}','cash','${BOX2}','EGP',1,60,'posted');
    alter table public.journals enable trigger journals_assert_integrity;
    alter table public.journal_lines enable trigger journal_lines_assert_integrity;
    alter table public.sales_invoices enable trigger sales_invoices_assert_link;
    alter table public.purchase_invoices enable trigger purchase_invoices_assert_link;
  `);
}

async function openDb() {
  const db = await createTestDb();
  await seed(db);
  return db;
}

test('C3 treasury_account_statement: branch/posted/period filter + exchange_rate conversion', async () => {
  const db = await openDb();
  await asUser(db, USER_A);
  const { rows } = await db.query(`select * from public.treasury_account_statement('${BRANCH_A}','${GL_CASH1}',null,null)`);
  // J_MAIN (2 lines), J_MANUAL, J_REVERSAL, J_PREV — never draft or other branch.
  assert.equal(rows.length, 5);
  assert.deepEqual([...new Set(rows.map(r => r.journal_id))].sort(), [J_MAIN, J_MANUAL, J_REVERSAL, J_PREV].sort());
  const mainDebit = rows.find(r => r.journal_id === J_MAIN && Number(r.debit) > 0);
  const mainCredit = rows.find(r => r.journal_id === J_MAIN && Number(r.credit) > 0);
  const manual = rows.find(r => r.journal_id === J_MANUAL);
  const reversal = rows.find(r => r.journal_id === J_REVERSAL);
  assert.equal(Number(mainDebit.debit), 100, 'base debit 200 at rate 2 must convert to 100');
  assert.equal(Number(mainCredit.credit), 25, 'base credit 50 at rate 2 must convert to 25');
  assert.equal(mainDebit.party_id, CUSTOMER);
  assert.equal(Number(mainDebit.exchange_rate), 2);
  assert.equal(mainDebit.journal_status, 'posted');
  assert.equal(mainDebit.is_manual_entry, false);
  assert.equal(manual.is_manual_entry, true);
  assert.equal(Number(manual.debit), 150);
  assert.equal(reversal.reversal_of, J_MAIN);
  assert.equal(Number(reversal.debit), 20);

  const { rows: period } = await db.query(`select * from public.treasury_account_statement('${BRANCH_A}','${GL_CASH1}','2026-12-06','2026-12-31')`);
  assert.equal(period.length, 2);
  assert.ok(period.every(r => r.journal_id === J_MANUAL || r.journal_id === J_REVERSAL));

  await expectReject(
    () => db.query(`select * from public.treasury_account_statement('${BRANCH_A}','${GL_OTHER_ORG}',null,null)`),
    'account from another organization must be rejected',
    '22023',
  );
  await asUser(db, USER_NONE);
  await expectReject(
    () => db.query(`select * from public.treasury_account_statement('${BRANCH_A}','${GL_CASH1}',null,null)`),
    'statement requires treasury read permission',
    '42501',
  );
  await db.close();
});

test('C3 dashboard_invoice_list: aggregated totals, posted returns only, type/currency/period filters', async () => {
  const db = await openDb();
  await asUser(db, USER_A);
  const { rows: sales } = await db.query(`select * from public.dashboard_invoice_list('${BRANCH_A}','sales_invoice',null,null,null)`);
  assert.deepEqual(sales.map(r => r.id).sort(), [SI1, SI2, SI3].sort(), 'draft and other-branch invoices are excluded');
  const si1 = sales.find(r => r.id === SI1);
  const si2 = sales.find(r => r.id === SI2);
  const si3 = sales.find(r => r.id === SI3);
  assert.equal(Number(si1.total), 930, '950 lines - 20 header discount');
  assert.equal(Number(si1.returned_total), 100, 'only posted returns count');
  assert.equal(si1.party_name_ar, 'عميل C3');
  assert.equal(si1.party_name_en, 'C3 Customer');
  assert.equal(Number(si2.total), 200);
  assert.equal(Number(si2.returned_total), 0);
  assert.equal(Number(si3.total), 0, 'total clamps at zero when discount exceeds lines');

  const { rows: usd } = await db.query(`select * from public.dashboard_invoice_list('${BRANCH_A}',null,'USD',null,null)`);
  assert.deepEqual(usd.map(r => r.id).sort(), [SI2, PI1].sort());
  assert.equal(Number(usd.find(r => r.id === PI1).total), 210);
  assert.equal(Number(usd.find(r => r.id === PI1).returned_total), 30);

  const { rows: period } = await db.query(`select * from public.dashboard_invoice_list('${BRANCH_A}',null,null,'2026-12-06','2026-12-31')`);
  assert.deepEqual(period.map(r => r.id).sort(), [SI2, SI3, PI1].sort());
  await expectReject(
    () => db.query(`select * from public.dashboard_invoice_list('${BRANCH_A}','invalid',null,null,null)`),
    'invoice type must be sales_invoice or purchase_invoice',
    '22023',
  );
  await asUser(db, USER_NONE);
  await expectReject(
    () => db.query(`select * from public.dashboard_invoice_list('${BRANCH_A}','sales_invoice',null,null,null)`),
    'invoice list requires a dashboard/reports permission',
    '42501',
  );
  await db.close();
});

test('C3 report_movement_timeline: three sources merged, branch/date scoped, invoice totals computed', async () => {
  const db = await openDb();
  await asUser(db, USER_A);
  const { rows } = await db.query(`select * from public.report_movement_timeline('${BRANCH_A}',null,null)`);
  // 5 branch-A invoices incl. draft + 2 vouchers + 1 transfer; branch B excluded.
  const byId = new Map(rows.map(r => [r.id, r]));
  assert.equal(rows.length, 8);
  assert.ok(!byId.has(SI_OTHER), 'other-branch invoice must be excluded');
  assert.ok(byId.has(SI_DRAFT), 'draft invoices remain listed in the movement timeline');
  assert.equal(byId.get(SI1).kind, 'sales_invoice');
  assert.equal(Number(byId.get(SI1).amount), 930, 'timeline invoice total = max(0, lines - discount), returns not subtracted');
  assert.equal(byId.get(SI1).party_name_ar, 'عميل C3');
  assert.equal(byId.get(CD_REC).kind, 'cash_document');
  assert.equal(byId.get(CD_REC).sub_type, 'receipt');
  assert.equal(Number(byId.get(CD_REC).amount), 150);
  assert.equal(byId.get(TRANSFER).kind, 'cash_transfer');
  assert.equal(byId.get(TRANSFER).party_id, null);
  assert.equal(Number(byId.get(TRANSFER).amount), 60);

  const { rows: ranged } = await db.query(`select * from public.report_movement_timeline('${BRANCH_A}','2026-12-09','2026-12-31')`);
  assert.deepEqual(ranged.map(r => r.id).sort(), [CD_REC, CD_PAY, TRANSFER].sort());
  await asUser(db, USER_NONE);
  await expectReject(
    () => db.query(`select * from public.report_movement_timeline('${BRANCH_A}',null,null)`),
    'movement timeline requires a report permission',
    '42501',
  );
  await asUser(db, USER_A);

  // Privileges: authenticated only.
  await asSuperuser(db);
  const { rows: priv } = await db.query(`
    select has_function_privilege('anon','public.treasury_account_statement(uuid,uuid,date,date)','execute') as stmt_anon,
           has_function_privilege('authenticated','public.treasury_account_statement(uuid,uuid,date,date)','execute') as stmt_auth,
           has_function_privilege('anon','public.dashboard_invoice_list(uuid,text,text,date,date)','execute') as inv_anon,
           has_function_privilege('anon','public.report_movement_timeline(uuid,date,date)','execute') as tl_anon
  `);
  assert.equal(priv[0].stmt_anon, false);
  assert.equal(priv[0].stmt_auth, true);
  assert.equal(priv[0].inv_anon, false);
  assert.equal(priv[0].tl_anon, false);
  await db.close();
});
