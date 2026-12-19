import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { asSuperuser, asUser, createTestDb, expectReject } from './harness.mjs';

// Parity + branch isolation for public.invoice_settlement_for_branch
// (migration 20261215130000) against public.invoice_settlement_status.

const ORG_ID = randomUUID();
const BRANCH_A = randomUUID();
const BRANCH_B = randomUUID();
const USER_A = randomUUID();
const CUSTOMER = randomUUID();
const SUPPLIER = randomUUID();
const PRODUCT = randomUUID();
const WAREHOUSE_A = randomUUID();
const CASH_BOX = randomUUID();
const AR_ID = randomUUID();
const AP_ID = randomUUID();
const CASH_ID = randomUUID();
const MISC_ID = randomUUID();
const SI_A = randomUUID(); // branch A, later invoice of the party
const SI_A2 = randomUUID(); // branch A, earlier invoice (consumes manual FIFO pool first)
const SI_B = randomUUID(); // branch B, same party
const PI_A = randomUUID();
const PI_A2 = randomUUID();
const PI_B = randomUUID();
const J_SALE_A = randomUUID();
const J_SALE_A2 = randomUUID();
const J_SALE_B = randomUUID();
const J_MANUAL = randomUUID();
const J_MANUAL_B = randomUUID();
const J_PURCHASE_A = randomUUID();
const J_PURCHASE_A2 = randomUUID();
const J_PURCHASE_B = randomUUID();
const J_MANUAL_AP_A = randomUUID();
const J_MANUAL_AP_B = randomUUID();
const SR_A = randomUUID();
const CD_REC = randomUUID();
const CD_REF = randomUUID();

async function seed(db) {
  await asSuperuser(db);
  await db.exec(`
    insert into public.organizations(id,code,name_ar,name_en,base_currency)
    values ('${ORG_ID}','STLTEST','اختبار تسوية','Settlement Test','EGP');
    insert into public.branches(id,organization_id,code,name_ar,name_en)
    values ('${BRANCH_A}','${ORG_ID}','A','فرع أ','Branch A'),
           ('${BRANCH_B}','${ORG_ID}','B','فرع ب','Branch B');
    insert into auth.users(id,email) values ('${USER_A}','stl@dbtest.local');
    insert into public.roles(code,name_ar,name_en)
    values ('dbtest_settlement','محاسب تسوية','Settlement Accountant') on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id, p.id from public.roles r cross join public.permissions p
    where r.code='dbtest_settlement' on conflict do nothing;
    insert into public.user_roles(user_id,role_id)
    select u.id, r.id from (values ('${USER_A}'::uuid)) u(id)
    cross join public.roles r where r.code='dbtest_settlement';
    insert into public.user_branch_access(user_id,branch_id) values ('${USER_A}','${BRANCH_A}');
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind,credit_limit)
    values ('${CUSTOMER}','${ORG_ID}','C-STL','عميل تسوية','Settlement Customer','customer',0),
           ('${SUPPLIER}','${ORG_ID}','S-STL','مورد تسوية','Settlement Supplier','supplier',0);
    insert into public.units_of_measure(code,name_ar,name_en) values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG_ID}','finished_good','منتج تام','Finished Good',true) on conflict (organization_id,code) do nothing;
    insert into public.products(id,organization_id,sku,name_ar,name_en,product_kind,base_unit)
    values ('${PRODUCT}','${ORG_ID}','FG-STL','منتج تسوية','Settlement Product','finished_good','piece');
    insert into public.warehouses(id,branch_id,code,name_ar,name_en,warehouse_type)
    values ('${WAREHOUSE_A}','${BRANCH_A}','WH-STL','مخزن تسوية','Settlement Warehouse','finished_goods');
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${AR_ID}','${ORG_ID}','1200','عملاء','AR','asset','debit'),
           ('${AP_ID}','${ORG_ID}','2100','موردون','AP','liability','credit'),
           ('${CASH_ID}','${ORG_ID}','1000','نقدية','Cash','asset','debit'),
           ('${MISC_ID}','${ORG_ID}','5990','متنوع','Misc','expense','debit');
    insert into public.cash_boxes(id,branch_id,account_code,name_ar,name_en,currency_code,gl_account_id)
    values ('${CASH_BOX}','${BRANCH_A}','CASH-STL','خزينة تسوية','Settlement Cash','EGP','${CASH_ID}');
    -- SI_A2: net 200 (earlier, same party) ; SI_A: 950 - 20 discount + 70 tax = 1000 ; SI_B: net 500 (other branch)
    insert into public.documents(id,organization_id,branch_id,document_type,document_number,document_date,due_date,party_id,currency_code,exchange_rate,status,header_discount_amount,tax_amount)
    values ('${SI_A2}','${ORG_ID}','${BRANCH_A}','sales_invoice','SI-STL-A2','2026-12-04','2026-12-20','${CUSTOMER}','EGP',1,'posted',0,0),
           ('${SI_A}','${ORG_ID}','${BRANCH_A}','sales_invoice','SI-STL-A','2026-12-05','2026-12-20','${CUSTOMER}','EGP',1,'posted',20,70),
           ('${SI_B}','${ORG_ID}','${BRANCH_B}','sales_invoice','SI-STL-B','2026-12-05','2026-12-20','${CUSTOMER}','EGP',1,'posted',0,0),
           ('${PI_A2}','${ORG_ID}','${BRANCH_A}','purchase_invoice','PI-STL-A2','2026-12-04','2026-12-20','${SUPPLIER}','EGP',1,'posted',0,0),
           ('${PI_A}','${ORG_ID}','${BRANCH_A}','purchase_invoice','PI-STL-A','2026-12-05','2026-12-20','${SUPPLIER}','EGP',1,'posted',0,0),
           ('${PI_B}','${ORG_ID}','${BRANCH_B}','purchase_invoice','PI-STL-B','2026-12-05','2026-12-20','${SUPPLIER}','EGP',1,'posted',0,0);
    insert into public.document_lines(document_id,product_id,quantity,unit_price,discount_amount,line_total)
    values ('${SI_A2}','${PRODUCT}',1,200,0,200),
           ('${SI_A}','${PRODUCT}',2,475,0,950),
           ('${SI_B}','${PRODUCT}',1,500,0,500),
           ('${PI_A2}','${PRODUCT}',1,300,0,300),
           ('${PI_A}','${PRODUCT}',1,1000,0,1000),
           ('${PI_B}','${PRODUCT}',1,600,0,600);
    insert into public.journals(id,organization_id,branch_id,journal_number,journal_date,description,status)
    values ('${J_SALE_A}','${ORG_ID}','${BRANCH_A}','J-STL-A','2026-12-05','sale A','posted'),
           ('${J_SALE_A2}','${ORG_ID}','${BRANCH_A}','J-STL-A2','2026-12-04','sale A2','posted'),
           ('${J_SALE_B}','${ORG_ID}','${BRANCH_B}','J-STL-B','2026-12-05','sale B','posted'),
           ('${J_MANUAL}','${ORG_ID}','${BRANCH_A}','J-STL-MAN','2026-12-06','manual customer settlement','posted'),
           ('${J_MANUAL_B}','${ORG_ID}','${BRANCH_B}','J-STL-MAN-B','2026-12-06','manual customer settlement in branch B','posted'),
           ('${J_PURCHASE_A}','${ORG_ID}','${BRANCH_A}','J-STL-PI-A','2026-12-05','purchase A','posted'),
           ('${J_PURCHASE_A2}','${ORG_ID}','${BRANCH_A}','J-STL-PI-A2','2026-12-04','purchase A2','posted'),
           ('${J_PURCHASE_B}','${ORG_ID}','${BRANCH_B}','J-STL-PI-B','2026-12-05','purchase B','posted'),
           ('${J_MANUAL_AP_A}','${ORG_ID}','${BRANCH_A}','J-STL-MAN-AP-A','2026-12-06','manual supplier settlement branch A','posted'),
           ('${J_MANUAL_AP_B}','${ORG_ID}','${BRANCH_B}','J-STL-MAN-AP-B','2026-12-06','manual supplier settlement branch B','posted');
    insert into public.journal_lines(journal_id,account_code,account_id,debit,credit,currency_code,party_id)
    values ('${J_MANUAL}','1200','${AR_ID}',0,100,'EGP','${CUSTOMER}'),
           ('${J_MANUAL}','5990','${MISC_ID}',100,0,'EGP',null),
           ('${J_MANUAL_B}','1200','${AR_ID}',0,500,'EGP','${CUSTOMER}'),
           ('${J_MANUAL_B}','5990','${MISC_ID}',500,0,'EGP',null),
           ('${J_PURCHASE_A2}','5990','${MISC_ID}',300,0,'EGP',null),
           ('${J_PURCHASE_A2}','2100','${AP_ID}',0,300,'EGP','${SUPPLIER}'),
           ('${J_PURCHASE_A}','5990','${MISC_ID}',1000,0,'EGP',null),
           ('${J_PURCHASE_A}','2100','${AP_ID}',0,1000,'EGP','${SUPPLIER}'),
           ('${J_PURCHASE_B}','5990','${MISC_ID}',600,0,'EGP',null),
           ('${J_PURCHASE_B}','2100','${AP_ID}',0,600,'EGP','${SUPPLIER}'),
           ('${J_MANUAL_AP_A}','2100','${AP_ID}',120,0,'EGP','${SUPPLIER}'),
           ('${J_MANUAL_AP_A}','5990','${MISC_ID}',0,120,'EGP',null),
           ('${J_MANUAL_AP_B}','2100','${AP_ID}',300,0,'EGP','${SUPPLIER}'),
           ('${J_MANUAL_AP_B}','5990','${MISC_ID}',0,300,'EGP',null);
    insert into public.sales_invoices(document_id,journal_id,posted_at)
    values ('${SI_A}','${J_SALE_A}',now()), ('${SI_A2}','${J_SALE_A2}',now()), ('${SI_B}','${J_SALE_B}',now());
    insert into public.purchase_invoices(document_id,journal_id,posted_at)
    values ('${PI_A}','${J_PURCHASE_A}',now()), ('${PI_A2}','${J_PURCHASE_A2}',now()), ('${PI_B}','${J_PURCHASE_B}',now());
    insert into public.sales_returns(id,organization_id,branch_id,party_id,sales_invoice_document_id,warehouse_id,return_number,return_date,currency_code,exchange_rate,total_amount,status)
    values ('${SR_A}','${ORG_ID}','${BRANCH_A}','${CUSTOMER}','${SI_A}','${WAREHOUSE_A}','SR-STL-1','2026-12-07','EGP',1,100,'posted');
    insert into public.cash_documents(id,organization_id,branch_id,document_type,document_number,document_date,payment_method,cash_box_id,party_id,currency_code,exchange_rate,amount,status,journal_id)
    values ('${CD_REC}','${ORG_ID}','${BRANCH_A}','receipt','REC-STL-1','2026-12-09','cash','${CASH_BOX}','${CUSTOMER}','EGP',1,150,'posted',null),
           ('${CD_REF}','${ORG_ID}','${BRANCH_A}','customer_refund','REF-STL-1','2026-12-11','cash','${CASH_BOX}','${CUSTOMER}','EGP',1,25,'posted',null);
    insert into public.cash_document_allocations(cash_document_id,invoice_document_id,allocated_amount)
    values ('${CD_REC}','${SI_A}',150);
    insert into public.cash_document_return_allocations(cash_document_id,sales_return_id,allocated_amount)
    values ('${CD_REF}','${SR_A}',25);
  `);
}

async function openDb() {
  const db = await createTestDb();
  await seed(db);
  return db;
}

test('settlement RPC: branch-scoped totals match the view (incl. manual FIFO)', async () => {
  const db = await openDb();
  await asUser(db, USER_A);
  const { rows } = await db.query(`select * from public.invoice_settlement_for_branch('${BRANCH_A}')`);
  assert.equal(rows.length, 4, 'branch A RPC must return sales and purchase invoices from branch A only');
  const byId = new Map(rows.map(r => [r.invoice_document_id, r]));
  assert.ok(!byId.has(SI_B), 'branch B invoice must not leak into branch A results');

  // SI_A2 (earlier) consumes the 100 manual pool first (FIFO).
  const a2 = byId.get(SI_A2);
  assert.equal(Number(a2.invoice_total), 200);
  assert.equal(Number(a2.paid_amount), 100);
  assert.equal(Number(a2.journal_settled_amount), 100);
  assert.equal(Number(a2.outstanding_amount), 100);

  // Selecting a later invoice must not recalculate FIFO using only the selected
  // row; the earlier invoice still consumes the branch's manual pool first.
  const { rows: selectedLater } = await db.query(
    `select * from public.invoice_settlement_for_branch('${BRANCH_A}', null, array['${SI_A}'::uuid], false, 1, 0)`);
  assert.equal(selectedLater.length, 1, 'selected-invoice filter must return exactly the requested invoice');
  assert.equal(selectedLater[0].invoice_document_id, SI_A);
  assert.equal(Number(selectedLater[0].journal_settled_amount), 0,
    'FIFO allocation must include earlier unselected invoices before filtering to selected IDs');

  // SI_A: net 1000, voucher paid 150, returned 100, refunded 25, manual pool exhausted by SI_A2.
  const a = byId.get(SI_A);
  assert.equal(Number(a.invoice_total), 1000);
  assert.equal(Number(a.paid_amount), 150);
  assert.equal(Number(a.returned_amount), 100);
  assert.equal(Number(a.outstanding_amount), 775);
  assert.equal(Number(a.journal_settled_amount), 0);
  assert.equal(a.payment_status, 'partial');

  // Purchase 2100 FIFO is branch-scoped independently from sales 1200 FIFO.
  const piA2 = byId.get(PI_A2);
  assert.equal(Number(piA2.invoice_total), 300);
  assert.equal(Number(piA2.paid_amount), 120);
  assert.equal(Number(piA2.journal_settled_amount), 120);
  assert.equal(Number(piA2.outstanding_amount), 180);
  const piA = byId.get(PI_A);
  assert.equal(Number(piA.paid_amount), 0, 'branch B supplier journal must not settle branch A purchase invoice');
  assert.equal(Number(piA.outstanding_amount), 1000);

  const { rows: dashboardRows } = await db.query(
    `select * from public.dashboard_invoice_outstanding('${BRANCH_A}', null)`);
  const dashboardById = new Map(dashboardRows.map(r => [r.invoice_id, r]));
  assert.equal(Number(dashboardById.get(SI_A2).paid_amount), 100,
    'dashboard sales manual FIFO must not include branch B manual journals');
  assert.equal(Number(dashboardById.get(PI_A2).paid_amount), 120,
    'dashboard purchase manual FIFO must be scoped to branch A');
  assert.equal(Number(dashboardById.get(SI_A).remaining), 775);

  // Parity with the view for the same user/branch.
  const { rows: viewRows } = await db.query(
    `select * from public.invoice_settlement_status where branch_id='${BRANCH_A}'`);
  const { rows: viewOptions } = await db.query(
    `select reloptions from pg_class where oid='public.invoice_settlement_status'::regclass`);
  assert.ok(String(viewOptions[0]?.reloptions || '').includes('security_invoker=true'),
    'invoice_settlement_status must enforce caller RLS through security_invoker');
  const { rows: rpcSecurity } = await db.query(
    `select prosecdef from pg_proc where oid='public.invoice_settlement_for_branch(uuid,uuid,uuid[],boolean,integer,integer)'::regprocedure`);
  assert.equal(rpcSecurity[0]?.prosecdef, false,
    'invoice_settlement_for_branch must execute as invoker, not as definer');
  const { rows: dashboardSecurity } = await db.query(
    `select prosecdef from pg_proc where oid='public.dashboard_invoice_outstanding(uuid,date)'::regprocedure`);
  assert.equal(dashboardSecurity[0]?.prosecdef, false,
    'dashboard_invoice_outstanding must execute as invoker, not as definer');
  assert.equal(viewRows.length, 4, 'view parity fixture: same branch sales and purchase rows');
  for (const viewRow of viewRows) {
    const rpcRow = byId.get(viewRow.invoice_document_id);
    assert.ok(rpcRow, `RPC missing view row ${viewRow.invoice_document_id}`);
    for (const field of ['invoice_total', 'paid_amount', 'returned_amount', 'outstanding_amount', 'journal_settled_amount']) {
      assert.equal(Number(rpcRow[field]), Number(viewRow[field]), `${field} parity for ${viewRow.invoice_document_id}`);
    }
    assert.equal(rpcRow.payment_status, viewRow.payment_status);
  }
  await db.close();
});

test('settlement RPC: invoice-id scope keeps party FIFO parity; open-only filter works', async () => {
  const db = await openDb();
  await asUser(db, USER_A);
  const { rows } = await db.query(
    `select * from public.invoice_settlement_for_branch('${BRANCH_A}', null, array['${SI_A}']::uuid[])`);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].invoice_document_id, SI_A);
  // FIFO must still see SI_A2 ahead of SI_A even though only SI_A was requested.
  assert.equal(Number(rows[0].paid_amount), 150);
  assert.equal(Number(rows[0].journal_settled_amount), 0);

  const { rows: openRows } = await db.query(
    `select * from public.invoice_settlement_for_branch('${BRANCH_A}', null, null, true)`);
  assert.equal(openRows.length, 4, 'all branch A sales and purchase invoices are open in the fixture');

  const { rows: partyRows } = await db.query(
    `select * from public.invoice_settlement_for_branch('${BRANCH_A}', '${CUSTOMER}')`);
  assert.equal(partyRows.length, 2);
  const { rows: supplierRows } = await db.query(
    `select * from public.invoice_settlement_for_branch('${BRANCH_A}', '${SUPPLIER}')`);
  assert.equal(supplierRows.length, 2);
  await db.close();
});

test('settlement RPC: narrow sales-only role parity with the view', async () => {
  const db = await openDb();
  const NARROW = randomUUID();
  await asSuperuser(db);
  await db.exec(`
    insert into auth.users(id,email) values ('${NARROW}','narrow@dbtest.local');
    insert into public.roles(code,name_ar,name_en)
    values ('dbtest_narrow','بائع فقط','Sales Only') on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id, p.id from public.roles r join public.permissions p on p.code='sales.view'
    where r.code='dbtest_narrow' on conflict do nothing;
    insert into public.user_roles(user_id,role_id)
    select u.id, r.id from (values ('${NARROW}'::uuid)) u(id)
    cross join public.roles r where r.code='dbtest_narrow';
    insert into public.user_branch_access(user_id,branch_id) values ('${NARROW}','${BRANCH_A}');
  `);
  await asUser(db, NARROW);
  const { rows: rpcRows } = await db.query(
    `select * from public.invoice_settlement_for_branch('${BRANCH_A}')`);
  const { rows: viewRows } = await db.query(
    `select * from public.invoice_settlement_status where branch_id='${BRANCH_A}'`);
  const rpcById = new Map(rpcRows.map(r => [r.invoice_document_id, r]));
  assert.equal(rpcRows.length, viewRows.length,
    `narrow-role RPC/view row-count parity (rpc=${rpcRows.length}, view=${viewRows.length})`);
  for (const viewRow of viewRows) {
    const rpcRow = rpcById.get(viewRow.invoice_document_id);
    assert.ok(rpcRow, `narrow-role RPC missing view row ${viewRow.invoice_document_id}`);
    for (const field of ['invoice_total', 'paid_amount', 'returned_amount', 'outstanding_amount', 'journal_settled_amount']) {
      assert.equal(Number(rpcRow[field]), Number(viewRow[field]),
        `narrow-role ${field} parity for ${viewRow.invoice_document_id}`);
    }
  }
  await db.close();
});

test('settlement RPC: narrow purchase-only role sees its own manual FIFO pool', async () => {
  const db = await openDb();
  const NARROW_PURCHASE = randomUUID();
  await asSuperuser(db);
  await db.exec(`
    insert into auth.users(id,email) values ('${NARROW_PURCHASE}','purchase-only@dbtest.local');
    insert into public.roles(code,name_ar,name_en)
    values ('dbtest_purchase_narrow','مشتريات فقط','Purchase Only') on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id, p.id from public.roles r join public.permissions p on p.code='purchases.view'
    where r.code='dbtest_purchase_narrow' on conflict do nothing;
    insert into public.user_roles(user_id,role_id)
    select u.id, r.id from (values ('${NARROW_PURCHASE}'::uuid)) u(id)
    cross join public.roles r where r.code='dbtest_purchase_narrow';
    insert into public.user_branch_access(user_id,branch_id) values ('${NARROW_PURCHASE}','${BRANCH_A}');
  `);
  await asUser(db, NARROW_PURCHASE);
  const { rows: rpcRows } = await db.query(
    `select * from public.invoice_settlement_for_branch('${BRANCH_A}')`);
  const { rows: viewRows } = await db.query(
    `select * from public.invoice_settlement_status where branch_id='${BRANCH_A}'`);
  assert.equal(rpcRows.length, 2, 'purchase-only role must not receive sales invoices');
  assert.equal(viewRows.length, 2, 'invoker view must expose only purchase invoices');
  const purchaseA2 = rpcRows.find(r => r.invoice_document_id === PI_A2);
  assert.ok(purchaseA2, 'purchase FIFO result must include the earlier branch A invoice');
  assert.equal(Number(purchaseA2.journal_settled_amount), 120);
  assert.equal(Number(purchaseA2.outstanding_amount), 180);
  for (const row of viewRows) {
    const rpc = rpcRows.find(r => r.invoice_document_id === row.invoice_document_id);
    assert.ok(rpc, 'purchase-only view row must have an RPC counterpart');
    assert.equal(Number(row.journal_settled_amount), Number(rpc.journal_settled_amount));
  }
  await db.close();
});

test('settlement RPC: narrow sales-only role sees only its own manual FIFO pool', async () => {
  const db = await openDb();
  const NARROW_SALES = randomUUID();
  await asSuperuser(db);
  await db.exec(`
    insert into auth.users(id,email) values ('${NARROW_SALES}','sales-only@dbtest.local');
    insert into public.roles(code,name_ar,name_en)
    values ('dbtest_sales_narrow','مبيعات فقط','Sales Only') on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id, p.id from public.roles r join public.permissions p on p.code='sales.view'
    where r.code='dbtest_sales_narrow' on conflict do nothing;
    insert into public.user_roles(user_id,role_id)
    select u.id, r.id from (values ('${NARROW_SALES}'::uuid)) u(id)
    cross join public.roles r where r.code='dbtest_sales_narrow';
    insert into public.user_branch_access(user_id,branch_id) values ('${NARROW_SALES}','${BRANCH_A}');
  `);
  await asUser(db, NARROW_SALES);
  const { rows: rpcRows } = await db.query(
    `select * from public.invoice_settlement_for_branch('${BRANCH_A}')`);
  const { rows: viewRows } = await db.query(
    `select * from public.invoice_settlement_status where branch_id='${BRANCH_A}'`);
  const { rows: dashboardRows } = await db.query(
    `select * from public.dashboard_invoice_outstanding('${BRANCH_A}', null)`);
  assert.equal(rpcRows.length, 2, 'sales-only role must not receive purchase invoices');
  assert.equal(viewRows.length, 2, 'invoker view must expose only sales invoices');
  assert.equal(dashboardRows.length, 2, 'dashboard must expose only sales invoices');
  for (const id of [PI_A, PI_A2]) {
    assert.ok(!rpcRows.some(row => row.invoice_document_id === id), 'sales-only RPC must not expose purchase invoices');
    assert.ok(!viewRows.some(row => row.invoice_document_id === id), 'sales-only view must not expose purchase invoices');
    assert.ok(!dashboardRows.some(row => row.invoice_id === id), 'sales-only dashboard must not expose purchase invoices');
  }
  const earlierSale = rpcRows.find(row => row.invoice_document_id === SI_A2);
  const laterSale = rpcRows.find(row => row.invoice_document_id === SI_A);
  assert.equal(Number(earlierSale.journal_settled_amount), 100);
  assert.equal(Number(laterSale.paid_amount), 150);
  assert.equal(Number(laterSale.returned_amount), 100);
  assert.equal(Number(laterSale.outstanding_amount), 775);
  const laterDashboard = dashboardRows.find(row => row.invoice_id === SI_A);
  assert.equal(Number(laterDashboard.refunded_amount), 25,
    'sales-only dashboard must retain the authorized refund amount');
  await db.close();
});

test('settlement RPC: cross-branch access and anon execution are rejected', async () => {
  const db = await openDb();
  await asUser(db, USER_A);
  await expectReject(
    () => db.query(`select * from public.invoice_settlement_for_branch('${BRANCH_B}')`),
    'branch without access must be rejected', '42501');
  await asSuperuser(db);
  const { rows } = await db.query(
    `select has_function_privilege('anon','public.invoice_settlement_for_branch(uuid,uuid,uuid[],boolean,integer,integer)','EXECUTE') as allowed`);
  assert.equal(rows[0].allowed, false);
  await db.close();
});
