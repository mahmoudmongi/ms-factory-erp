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
const PRODUCT = randomUUID();
const WAREHOUSE_A = randomUUID();
const CASH_BOX = randomUUID();
const AR_ID = randomUUID();
const CASH_ID = randomUUID();
const MISC_ID = randomUUID();
const SI_A = randomUUID(); // branch A, later invoice of the party
const SI_A2 = randomUUID(); // branch A, earlier invoice (consumes manual FIFO pool first)
const SI_B = randomUUID(); // branch B, same party
const J_SALE_A = randomUUID();
const J_SALE_A2 = randomUUID();
const J_SALE_B = randomUUID();
const J_MANUAL = randomUUID();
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
    values ('${CUSTOMER}','${ORG_ID}','C-STL','عميل تسوية','Settlement Customer','customer',0);
    insert into public.units_of_measure(code,name_ar,name_en) values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG_ID}','finished_good','منتج تام','Finished Good',true) on conflict (organization_id,code) do nothing;
    insert into public.products(id,organization_id,sku,name_ar,name_en,product_kind,base_unit)
    values ('${PRODUCT}','${ORG_ID}','FG-STL','منتج تسوية','Settlement Product','finished_good','piece');
    insert into public.warehouses(id,branch_id,code,name_ar,name_en,warehouse_type)
    values ('${WAREHOUSE_A}','${BRANCH_A}','WH-STL','مخزن تسوية','Settlement Warehouse','finished_goods');
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${AR_ID}','${ORG_ID}','1200','عملاء','AR','asset','debit'),
           ('${CASH_ID}','${ORG_ID}','1000','نقدية','Cash','asset','debit'),
           ('${MISC_ID}','${ORG_ID}','5990','متنوع','Misc','expense','debit');
    insert into public.cash_boxes(id,branch_id,account_code,name_ar,name_en,currency_code,gl_account_id)
    values ('${CASH_BOX}','${BRANCH_A}','CASH-STL','خزينة تسوية','Settlement Cash','EGP','${CASH_ID}');
    -- SI_A2: net 200 (earlier, same party) ; SI_A: 950 - 20 discount + 70 tax = 1000 ; SI_B: net 500 (other branch)
    insert into public.documents(id,organization_id,branch_id,document_type,document_number,document_date,due_date,party_id,currency_code,exchange_rate,status,header_discount_amount,tax_amount)
    values ('${SI_A2}','${ORG_ID}','${BRANCH_A}','sales_invoice','SI-STL-A2','2026-12-04','2026-12-20','${CUSTOMER}','EGP',1,'posted',0,0),
           ('${SI_A}','${ORG_ID}','${BRANCH_A}','sales_invoice','SI-STL-A','2026-12-05','2026-12-20','${CUSTOMER}','EGP',1,'posted',20,70),
           ('${SI_B}','${ORG_ID}','${BRANCH_B}','sales_invoice','SI-STL-B','2026-12-05','2026-12-20','${CUSTOMER}','EGP',1,'posted',0,0);
    insert into public.document_lines(document_id,product_id,quantity,unit_price,discount_amount,line_total)
    values ('${SI_A2}','${PRODUCT}',1,200,0,200),
           ('${SI_A}','${PRODUCT}',2,475,0,950),
           ('${SI_B}','${PRODUCT}',1,500,0,500);
    insert into public.journals(id,organization_id,branch_id,journal_number,journal_date,description,status)
    values ('${J_SALE_A}','${ORG_ID}','${BRANCH_A}','J-STL-A','2026-12-05','sale A','posted'),
           ('${J_SALE_A2}','${ORG_ID}','${BRANCH_A}','J-STL-A2','2026-12-04','sale A2','posted'),
           ('${J_SALE_B}','${ORG_ID}','${BRANCH_B}','J-STL-B','2026-12-05','sale B','posted'),
           ('${J_MANUAL}','${ORG_ID}','${BRANCH_A}','J-STL-MAN','2026-12-06','manual customer settlement','posted');
    insert into public.journal_lines(journal_id,account_code,account_id,debit,credit,currency_code,party_id)
    values ('${J_MANUAL}','1200','${AR_ID}',0,100,'EGP','${CUSTOMER}'),
           ('${J_MANUAL}','5990','${MISC_ID}',100,0,'EGP',null);
    insert into public.sales_invoices(document_id,journal_id,posted_at)
    values ('${SI_A}','${J_SALE_A}',now()), ('${SI_A2}','${J_SALE_A2}',now()), ('${SI_B}','${J_SALE_B}',now());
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
  assert.equal(rows.length, 2, 'branch A RPC must return only branch A invoices');
  const byId = new Map(rows.map(r => [r.invoice_document_id, r]));
  assert.ok(!byId.has(SI_B), 'branch B invoice must not leak into branch A results');

  // SI_A2 (earlier) consumes the 100 manual pool first (FIFO).
  const a2 = byId.get(SI_A2);
  assert.equal(Number(a2.invoice_total), 200);
  assert.equal(Number(a2.paid_amount), 100);
  assert.equal(Number(a2.journal_settled_amount), 100);
  assert.equal(Number(a2.outstanding_amount), 100);

  // SI_A: net 1000, voucher paid 150, returned 100, refunded 25, manual pool exhausted by SI_A2.
  const a = byId.get(SI_A);
  assert.equal(Number(a.invoice_total), 1000);
  assert.equal(Number(a.paid_amount), 150);
  assert.equal(Number(a.returned_amount), 100);
  assert.equal(Number(a.outstanding_amount), 775);
  assert.equal(Number(a.journal_settled_amount), 0);
  assert.equal(a.payment_status, 'partial');

  // Parity with the view for the same user/branch.
  const { rows: viewRows } = await db.query(
    `select * from public.invoice_settlement_status where branch_id='${BRANCH_A}'`);
  assert.equal(viewRows.length, 2, 'view parity fixture: same branch rows');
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
  assert.equal(openRows.length, 2, 'both branch A invoices are open in the fixture');

  const { rows: partyRows } = await db.query(
    `select * from public.invoice_settlement_for_branch('${BRANCH_A}', '${CUSTOMER}')`);
  assert.equal(partyRows.length, 2);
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

test('invoice_register_page: page rows match invoice_register for sales', async () => {
  const db = await openDb();
  await asUser(db, USER_A);
  const { rows } = await db.query(
    `select * from public.invoice_register_page('${BRANCH_A}', 'sales_invoice', 50, 0)`);
  const { rows: viewRows } = await db.query(
    `select * from public.invoice_register where branch_id='${BRANCH_A}' and document_type='sales_invoice' order by document_date desc, document_id asc limit 50`);
  assert.equal(rows.length, viewRows.length, 'page row count parity');
  const fields = ['document_id','document_number','document_date','status','party_id','party_code','party_name_ar','party_name_en','currency_code','due_date','notes','warehouse_id','warehouse_name_ar','warehouse_name_en','journal_id','header_discount_amount','invoice_total','paid_amount','returned_amount','outstanding_amount','payment_status'];
  for (let i = 0; i < rows.length; i++) {
    for (const field of fields) {
      const a = rows[i][field], b = viewRows[i][field];
      if (['header_discount_amount','invoice_total','paid_amount','returned_amount','outstanding_amount'].includes(field)) {
        assert.equal(Number(a), Number(b), `${field} parity at row ${i}`);
      } else if (['document_date','due_date'].includes(field)) {
        assert.equal(a == null ? null : new Date(a).toISOString(), b == null ? null : new Date(b).toISOString(), `${field} parity at row ${i}`);
      } else {
        assert.equal(a, b, `${field} parity at row ${i}`);
      }
    }
  }
  await db.close();
});

test('invoice_register_page: cross-branch access and anon execution are rejected', async () => {
  const db = await openDb();
  await asUser(db, USER_A);
  await expectReject(
    () => db.query(`select * from public.invoice_register_page('${BRANCH_B}', 'sales_invoice', 50, 0)`),
    'branch without access must be rejected', '42501');
  await asSuperuser(db);
  const { rows } = await db.query(
    `select has_function_privilege('anon','public.invoice_register_page(uuid,text,integer,integer)','EXECUTE') as allowed`);
  assert.equal(rows[0].allowed, false);
  await db.close();
});

test('invoice_register_page: purchase rows match invoice_register', async () => {
  const db = await openDb();
  const SUPPLIER = randomUUID();
  const PI = randomUUID();
  await asSuperuser(db);
  await db.exec(`
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind,credit_limit)
    values ('${SUPPLIER}','${ORG_ID}','S-PERF','مورد أداء','Perf Supplier','supplier',0);
    insert into public.documents(id,organization_id,branch_id,document_type,document_number,document_date,due_date,party_id,currency_code,exchange_rate,status,header_discount_amount,tax_amount)
    values ('${PI}','${ORG_ID}','${BRANCH_A}','purchase_invoice','PI-PERF-1','2026-12-10','2026-12-30','${SUPPLIER}','EGP',1,'posted',10,5);
    insert into public.purchase_invoices(document_id,warehouse_id) values ('${PI}','${WAREHOUSE_A}');
    insert into public.document_lines(document_id,product_id,quantity,unit_price,discount_amount,line_total)
    values ('${PI}','${PRODUCT}',3,100,0,300);
  `);
  await asUser(db, USER_A);
  const { rows } = await db.query(
    `select * from public.invoice_register_page('${BRANCH_A}', 'purchase_invoice', 50, 0)`);
  const { rows: viewRows } = await db.query(
    `select * from public.invoice_register where branch_id='${BRANCH_A}' and document_type='purchase_invoice' order by document_date desc, document_id asc limit 50`);
  assert.equal(rows.length, viewRows.length, 'purchase page row count parity');
  const fields = ['document_id','document_number','document_date','status','party_id','party_code','party_name_ar','party_name_en','currency_code','due_date','notes','warehouse_id','warehouse_name_ar','warehouse_name_en','journal_id','header_discount_amount','invoice_total','paid_amount','returned_amount','outstanding_amount','payment_status'];
  for (let i = 0; i < rows.length; i++) {
    for (const field of fields) {
      const a = rows[i][field], b = viewRows[i][field];
      if (['header_discount_amount','invoice_total','paid_amount','returned_amount','outstanding_amount'].includes(field)) {
        assert.equal(Number(a), Number(b), `purchase ${field} parity at row ${i}`);
      } else if (['document_date','due_date'].includes(field)) {
        assert.equal(a == null ? null : new Date(a).toISOString(), b == null ? null : new Date(b).toISOString(), `purchase ${field} parity at row ${i}`);
      } else {
        assert.equal(a, b, `purchase ${field} parity at row ${i}`);
      }
    }
  }
  await db.close();
});

test('cash_voucher_register_page: receipt rows match cash_voucher_register', async () => {
  const db = await openDb();
  await asUser(db, USER_A);
  const { rows } = await db.query(
    `select * from public.cash_voucher_register_page('${BRANCH_A}', array['receipt','supplier_refund'], null, null, null, 'document_date', 'desc', 50, 0)`);
  const { rows: viewRows } = await db.query(
    `select * from public.cash_voucher_register where branch_id='${BRANCH_A}' and document_type in ('receipt','supplier_refund') order by document_date desc, id asc limit 50`);
  assert.equal(rows.length, viewRows.length, 'receipt row count parity');
  const fields = ['id','organization_id','branch_id','document_type','document_number','document_date','party_id','party_code','party_name_ar','party_name_en','payment_method','cash_box_id','bank_account_id','wallet_account_id','currency_code','exchange_rate','amount','reference_number','notes','status','journal_id','posted_at','production_order_id','subcontract_job_id','production_order_number','subcontract_job_number'];
  for (let i = 0; i < rows.length; i++) {
    for (const field of fields) {
      const a = rows[i][field], b = viewRows[i][field];
      if (['exchange_rate','amount'].includes(field)) {
        assert.equal(Number(a), Number(b), `${field} parity at row ${i}`);
      } else if (['document_date','posted_at'].includes(field)) {
        assert.equal(a == null ? null : new Date(a).toISOString(), b == null ? null : new Date(b).toISOString(), `${field} parity at row ${i}`);
      } else {
        assert.equal(a, b, `${field} parity at row ${i}`);
      }
    }
    assert.equal(Number(rows[i].total_count), viewRows.length, 'total_count parity');
  }
  const { rows: searched } = await db.query(
    `select * from public.cash_voucher_register_page('${BRANCH_A}', array['receipt','supplier_refund'], 'REC-STL-1', null, null, 'amount', 'asc', 50, 0)`);
  assert.equal(searched.length, 1, 'server search parity');
  assert.equal(searched[0].document_number, 'REC-STL-1');
  await db.close();
});

test('cash_voucher_register_page: cross-branch access and anon execution are rejected', async () => {
  const db = await openDb();
  await asUser(db, USER_A);
  await expectReject(
    () => db.query(`select * from public.cash_voucher_register_page('${BRANCH_B}', array['receipt'], null, null, null, 'document_date', 'desc', 50, 0)`),
    'branch without access must be rejected', '42501');
  await asSuperuser(db);
  const { rows } = await db.query(
    `select has_function_privilege('anon','public.cash_voucher_register_page(uuid,text[],text,date,date,text,text,integer,integer)','EXECUTE') as allowed`);
  assert.equal(rows[0].allowed, false);
  await db.close();
});

test('manual settlement pool: the scalar helper and the set-based helper agree', async () => {
  const db = await openDb();
  await asUser(db, USER_A);
  const { rows } = await db.query(`
    select k.branch_id, k.party_id, k.account_code,
           private.invoice_manual_settlement_pool(k.branch_id, k.party_id, k.account_code) as scalar_pool,
           coalesce(p.pool_base, 0) as set_based_pool
    from (
      select d.branch_id, d.party_id,
             case when d.document_type = 'sales_invoice' then '1200' else '2100' end as account_code
      from public.documents d
      where d.status = 'posted' and d.document_type in ('sales_invoice','purchase_invoice')
      group by 1, 2, 3
    ) k
    left join private.invoice_manual_settlement_pools() p
      on p.branch_id = k.branch_id and p.party_id = k.party_id and p.account_code = k.account_code`);
  assert.ok(rows.length > 0, 'the seed must produce invoice keys to compare');
  let nonZero = 0;
  for (const row of rows) {
    assert.equal(Number(row.scalar_pool), Number(row.set_based_pool),
      `manual pool parity for ${row.account_code} at branch ${row.branch_id}`);
    if (Number(row.scalar_pool) > 0) nonZero += 1;
  }
  assert.ok(nonZero > 0, 'the manual-settlement scenario must keep a non-zero pool');
  await db.close();
});
