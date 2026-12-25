import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { asSuperuser, asUser, createTestDb, expectReject } from './harness.mjs';

const ORG_ID = randomUUID();
const BRANCH_A = randomUUID();
const BRANCH_B = randomUUID();
const USER_A = randomUUID();
const USER_B = randomUUID();
const CASH_ID = randomUUID();
const REVENUE_ID = randomUUID();

async function seedFixture(db) {
  await asSuperuser(db);
  await db.exec(`
    insert into public.organizations(id,code,name_ar,name_en,base_currency)
    values ('${ORG_ID}','DBTEST','اختبار','Test','EGP');

    insert into public.branches(id,organization_id,code,name_ar,name_en)
    values ('${BRANCH_A}','${ORG_ID}','A','فرع أ','Branch A'),
           ('${BRANCH_B}','${ORG_ID}','B','فرع ب','Branch B');

    -- The auth.users trigger creates the matching public.profiles rows.
    insert into auth.users(id,email) values
      ('${USER_A}','a@dbtest.local'), ('${USER_B}','b@dbtest.local');

    insert into public.roles(code,name_ar,name_en)
    values ('dbtest_accountant','محاسب اختبار','Test Accountant')
    on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id, p.id from public.roles r cross join public.permissions p
    where r.code='dbtest_accountant' on conflict do nothing;
    insert into public.user_roles(user_id,role_id)
    select u.id, r.id from (values ('${USER_A}'::uuid),('${USER_B}'::uuid)) u(id)
    cross join public.roles r where r.code='dbtest_accountant';
    insert into public.user_branch_access(user_id,branch_id) values
      ('${USER_A}','${BRANCH_A}'), ('${USER_B}','${BRANCH_B}');

    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${CASH_ID}','${ORG_ID}','1000','نقدية','Cash','asset','debit'),
           ('${REVENUE_ID}','${ORG_ID}','4000','مبيعات','Sales','revenue','credit');

    insert into public.financial_periods(organization_id,period_code,start_date,end_date,status)
    values ('${ORG_ID}','DBTEST-2026-12','2026-12-01','2026-12-31','open');
  `);
}

async function createJournal(db, branchId, { unbalanced = false, date = '2026-12-09' } = {}) {
  const id = randomUUID();
  await asSuperuser(db);
  await db.exec(`
    insert into public.journals(id,organization_id,branch_id,journal_number,journal_date,description)
    values ('${id}','${ORG_ID}','${branchId}','J-${id}','${date}','test');
    insert into public.journal_lines(journal_id,account_code,account_id,debit,credit,currency_code)
    values ('${id}','1000','${CASH_ID}',100,0,'EGP'),
           ('${id}','4000','${REVENUE_ID}',0,${unbalanced ? 90 : 100},'EGP');
  `);
  return id;
}

async function openDb() {
  const db = await createTestDb();
  await seedFixture(db);
  return db;
}

test('schema replay: all public tables have RLS enabled', async () => {
  const db = await openDb();
  const SHIMMED = ['wallet_accounts', 'custom_field_definitions', 'custom_field_values', 'fixed_assets'];
  const { rows } = await db.query(`
    select c.relname from pg_class c
    join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relkind='r'
      and not c.relrowsecurity
  `);
  const missing = rows.map(r => r.relname).filter(name => !SHIMMED.includes(name));
  assert.deepEqual(missing, [], `RLS missing on: ${missing.join(', ')}`);
  await db.close();
});

test('schema replay: authenticated has no direct INSERT on stock_movements', async () => {
  const db = await openDb();
  const { rows } = await db.query(`
    select has_table_privilege('authenticated','public.stock_movements','INSERT') as allowed
  `);
  assert.equal(rows[0].allowed, false);
  await db.close();
});

test('profile ui_preferences can be updated by its owner', async () => {
  const db = await openDb();
  const { rows } = await db.query(`
    select has_column_privilege('authenticated','public.profiles','ui_preferences','UPDATE') as allowed
  `);
  assert.equal(rows[0].allowed, true);
  await asUser(db, USER_A);
  await db.exec(`update public.profiles set ui_preferences='{"darkMode":true}'::jsonb where id='${USER_A}'`);
  await asSuperuser(db);
  const after = await db.query(`select ui_preferences from public.profiles where id='${USER_A}'`);
  assert.equal(after.rows[0].ui_preferences.darkMode, true);
  await db.close();
});

test('journal posting rejects unbalanced lines (SQLSTATE 23514)', async () => {
  const db = await openDb();
  const journalId = await createJournal(db, BRANCH_A, { unbalanced: true });
  await asUser(db, USER_A);
  await expectReject(
    () => db.exec(`select public.post_journal('${journalId}')`),
    'unbalanced journal must be rejected',
    '23514',
  );
  await db.close();
});

test('journal posting succeeds for a balanced journal in an open period', async () => {
  const db = await openDb();
  const journalId = await createJournal(db, BRANCH_A);
  await asUser(db, USER_A);
  await db.exec(`select public.post_journal('${journalId}')`);
  await asSuperuser(db);
  const { rows } = await db.query(`select status from public.journals where id='${journalId}'`);
  assert.equal(rows[0].status, 'posted');
  await db.close();
});

test('journal posting rejects a second post of an already posted journal (SQLSTATE 22023)', async () => {
  const db = await openDb();
  const journalId = await createJournal(db, BRANCH_A);
  await asUser(db, USER_A);
  await db.exec(`select public.post_journal('${journalId}')`);
  await expectReject(
    () => db.exec(`select public.post_journal('${journalId}')`),
    'second post must be rejected',
    '22023',
  );
  await db.close();
});

test('journal posting rejects a date outside an open period (SQLSTATE 23514)', async () => {
  const db = await openDb();
  const journalId = await createJournal(db, BRANCH_A, { date: '2026-11-15' });
  await asUser(db, USER_A);
  await expectReject(
    () => db.exec(`select public.post_journal('${journalId}')`),
    'closed/absent period must be rejected',
    '23514',
  );
  await db.close();
});

test('generic reversal is blocked for journals owned by a treasury document (ACC-H05)', async () => {
  const db = await openDb();
  const journalId = await createJournal(db, BRANCH_A);
  await asUser(db, USER_A);
  await db.exec(`select public.post_journal('${journalId}')`);
  await asSuperuser(db);
  const CASH_BOX = randomUUID();
  await db.exec(`
    insert into public.cash_boxes(id,branch_id,account_code,name_ar,name_en,currency_code,gl_account_id)
    values ('${CASH_BOX}','${BRANCH_A}','ACC-H05-CASH','خزينة اختبار','Test Cash','EGP','${CASH_ID}');
    insert into public.cash_documents(organization_id,branch_id,document_type,document_number,document_date,payment_method,cash_box_id,currency_code,amount,status,journal_id)
    values ('${ORG_ID}','${BRANCH_A}','receipt','RCP-H05-1','2026-12-09','cash','${CASH_BOX}','EGP',100,'posted','${journalId}');
  `);
  await asUser(db, USER_A);
  await expectReject(
    () => db.exec(`select public.reverse_journal('${journalId}','2026-12-10','trying to reverse a treasury journal')`),
    'system journal reversal must be rejected',
    '23514',
  );
  await db.close();
});

test('generic reversal still works for a free manual journal (ACC-H05)', async () => {
  const db = await openDb();
  const journalId = await createJournal(db, BRANCH_A);
  await asUser(db, USER_A);
  await db.exec(`select public.post_journal('${journalId}')`);
  await db.exec(`select public.reverse_journal('${journalId}','2026-12-10','manual correction')`);
  const { rows } = await db.query(
    `select count(*)::int as reversals from public.journals where reversal_of = '${journalId}' and status = 'posted'`,
  );
  assert.equal(rows[0].reversals, 1);
  await db.close();
});

test('generic reversal is blocked for production receipt manufacturing-cost journal (ACC-H05)', async () => {
  const db = await openDb();
  const PRODUCT = randomUUID();
  const WAREHOUSE = randomUUID();
  const ORDER = randomUUID();
  const journalId = await createJournal(db, BRANCH_A);
  await asUser(db, USER_A);
  await db.exec(`select public.post_journal('${journalId}')`);
  await asSuperuser(db);
  await db.exec(`
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG_ID}','finished_good','منتج تام','Finished Good',true)
    on conflict (organization_id,code) do nothing;
    insert into public.products(id,organization_id,sku,name_ar,name_en,product_kind,base_unit,can_manufacture)
    values ('${PRODUCT}','${ORG_ID}','FG-REV-GUARD','منتج اختبار','Test Product','finished_good','piece',true);
    insert into public.warehouses(id,branch_id,code,name_ar,name_en,warehouse_type)
    values ('${WAREHOUSE}','${BRANCH_A}','WH-REV-GUARD','مخزن تام','Finished Goods','finished_goods');
    insert into public.production_orders(id,organization_id,branch_id,order_number,product_id,planned_quantity,status)
    values ('${ORDER}','${ORG_ID}','${BRANCH_A}','PO-REV-GUARD','${PRODUCT}',10,'completed');
    insert into public.production_receipts(
      production_order_id,product_id,warehouse_id,receipt_date,
      received_quantity,accepted_quantity,rejected_quantity,unit_cost,
      manufacturing_cost_journal_id
    ) values (
      '${ORDER}','${PRODUCT}','${WAREHOUSE}','2026-12-09',
      10,10,0,5,'${journalId}'
    );
  `);
  await asUser(db, USER_A);
  await expectReject(
    () => db.exec(`select public.reverse_journal('${journalId}','2026-12-10','generic reversal must not break production cost accrual')`),
    'production receipt manufacturing-cost journal reversal must be rejected',
    '23514',
  );
  await asSuperuser(db);
  const { rows } = await db.query(`select count(*)::int as reversals from public.journals where reversal_of='${journalId}'`);
  assert.equal(rows[0].reversals, 0, 'no reversal journal may be created for a linked manufacturing-cost accrual');
  await db.close();
});

test('editing a posted sales invoice honours the header discount (ACC-H01)', async () => {
  const db = await openDb();
  const PARTY = randomUUID();
  const PRODUCT = randomUUID();
  const LINE = randomUUID();
  const INVOICE = randomUUID();
  const JOURNAL = randomUUID();
  const ACCT = Object.fromEntries(
    ['1200', '4100', '4110', '5100', '1320'].map(code => [code, randomUUID()]),
  );
  await asSuperuser(db);
  await db.exec(`
    update public.financial_periods set end_date = '2027-12-31' where organization_id = '${ORG_ID}';
    insert into public.units_of_measure(code,name_ar,name_en)
    values ('piece','قطعة','Piece')
    on conflict (code) do nothing;
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG_ID}','finished_good','منتج تام','Finished Good',true)
    on conflict (organization_id,code) do nothing;
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind,credit_limit)
    values ('${PARTY}','${ORG_ID}','CUST-H01','عميل اختبار','Test Customer','customer',0);
    insert into public.products(id,organization_id,sku,name_ar,product_kind,base_unit)
    values ('${PRODUCT}','${ORG_ID}','FG-H01','منتج اختبار','finished_good','piece');
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${ACCT['1200']}','${ORG_ID}','1200','عملاء','AR','asset','debit'),
           ('${ACCT['4100']}','${ORG_ID}','4100','مبيعات','Sales','revenue','credit'),
           ('${ACCT['4110']}','${ORG_ID}','4110','خصومات مسموح بها','Sales Discounts','revenue','debit'),
           ('${ACCT['5100']}','${ORG_ID}','5100','تكلفة بضاعة مباعة','COGS','cost_of_sales','debit'),
           ('${ACCT['1320']}','${ORG_ID}','1320','مخزون إنتاج تام','Finished Goods','asset','debit');
    -- Original posting (gross-up presentation): 10 x 100, line discount 50,
    -- header discount 20 -> AR 930, revenue 1000, discounts 70, COGS 400.
    insert into public.documents(id,organization_id,branch_id,document_type,document_number,document_date,party_id,currency_code,exchange_rate,status,header_discount_amount)
    values ('${INVOICE}','${ORG_ID}','${BRANCH_A}','sales_invoice','SI-H01-1','2026-12-05','${PARTY}','EGP',1,'posted',20);
    insert into public.document_lines(id,document_id,product_id,quantity,unit_price,discount_amount,line_total)
    values ('${LINE}','${INVOICE}','${PRODUCT}',10,100,50,950);
    insert into public.journals(id,organization_id,branch_id,journal_number,journal_date,description,status)
    values ('${JOURNAL}','${ORG_ID}','${BRANCH_A}','SI-JV-SI-H01-1','2026-12-05','Sales invoice SI-H01-1','posted');
    insert into public.journal_lines(journal_id,account_code,account_id,debit,credit,currency_code,exchange_rate,description)
    values ('${JOURNAL}','1200','${ACCT['1200']}',930,0,'EGP',1,'Accounts receivable'),
           ('${JOURNAL}','4100','${ACCT['4100']}',0,1000,'EGP',1,'Sales revenue'),
           ('${JOURNAL}','4110','${ACCT['4110']}',70,0,'EGP',1,'Sales discounts given'),
           ('${JOURNAL}','5100','${ACCT['5100']}',400,0,'EGP',1,'Cost of goods sold'),
           ('${JOURNAL}','1320','${ACCT['1320']}',0,400,'EGP',1,'Inventory issued');
    insert into public.sales_invoices(document_id,journal_id,posted_at)
    values ('${INVOICE}','${JOURNAL}',now());
  `);
  // 'sales.post' exists on live projects but is not seeded by the replayed
  // migrations; grant it to the test role explicitly.
  await db.exec(`
    insert into public.permissions(code,description_ar,description_en)
    values ('sales.post','ترحيل المبيعات','Post sales')
    on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id, p.id from public.roles r cross join public.permissions p
    where r.code = 'dbtest_accountant' and p.code = 'sales.post'
    on conflict do nothing;
  `);
  await asUser(db, USER_A);
  // Revise the price to 120: gross 1200, line discount still 50, header
  // discount still 20 -> AR 1130, revenue 1200, discounts 70.
  await db.exec(`
    select public.edit_posted_sales_invoice(
      '${INVOICE}',
      '[{"id":"${LINE}","unit_price":120,"discount_amount":50}]'::jsonb,
      'price correction'
    )
  `);
  await asSuperuser(db);
  const adjusted = await db.query(`
    select jl.account_code, jl.debit, jl.credit
    from public.sales_invoices si
    join public.journal_lines jl on jl.journal_id = si.journal_id
    where si.document_id = '${INVOICE}'
    order by jl.account_code, jl.id
  `);
  const byCode = code => adjusted.rows.find(r => r.account_code === code);
  assert.equal(Number(byCode('1200').debit), 1130);
  assert.equal(Number(byCode('4100').credit), 1200);
  assert.equal(Number(byCode('4110').debit), 70);
  const totals = adjusted.rows.reduce(
    (acc, r) => ({ d: acc.d + Number(r.debit), c: acc.c + Number(r.credit) }),
    { d: 0, c: 0 },
  );
  assert.equal(totals.d, totals.c, 'adjusted journal must balance');
  await db.close();
});

test('cash allocation validator uses the net-of-header-discount total (ACC-H02)', async () => {
  const db = await openDb();
  const PARTY = randomUUID();
  const PRODUCT = randomUUID();
  const LINE = randomUUID();
  const INVOICE = randomUUID();
  const JOURNAL = randomUUID();
  const CASH_BOX = randomUUID();
  const DOC = randomUUID();
  await asSuperuser(db);
  await db.exec(`
    insert into public.units_of_measure(code,name_ar,name_en) values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG_ID}','finished_good','منتج تام','Finished Good',true) on conflict (organization_id,code) do nothing;
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind,credit_limit)
    values ('${PARTY}','${ORG_ID}','CUST-H02V','عميل','Customer','customer',0);
    insert into public.products(id,organization_id,sku,name_ar,product_kind,base_unit)
    values ('${PRODUCT}','${ORG_ID}','FG-H02V','منتج','finished_good','piece');
    -- Lines total 950, header discount 20 -> net receivable 930.
    insert into public.documents(id,organization_id,branch_id,document_type,document_number,document_date,party_id,currency_code,exchange_rate,status,header_discount_amount)
    values ('${INVOICE}','${ORG_ID}','${BRANCH_A}','sales_invoice','SI-H02V-1','2026-12-05','${PARTY}','EGP',1,'posted',20);
    insert into public.document_lines(id,document_id,product_id,quantity,unit_price,discount_amount,line_total)
    values ('${LINE}','${INVOICE}','${PRODUCT}',10,100,50,950);
    insert into public.journals(id,organization_id,branch_id,journal_number,journal_date,description,status)
    values ('${JOURNAL}','${ORG_ID}','${BRANCH_A}','SI-JV-SI-H02V-1','2026-12-05','Sales invoice','posted');
    insert into public.sales_invoices(document_id,journal_id,posted_at) values ('${INVOICE}','${JOURNAL}',now());
    insert into public.cash_boxes(id,branch_id,account_code,name_ar,name_en,currency_code,gl_account_id)
    values ('${CASH_BOX}','${BRANCH_A}','CB-H02V','خزينة','Cash','EGP','${CASH_ID}');
    -- Allocate 940: below the gross 950, above the net 930 -> must reject.
    insert into public.cash_documents(id,organization_id,branch_id,document_type,document_number,document_date,party_id,payment_method,cash_box_id,currency_code,amount,status)
    values ('${DOC}','${ORG_ID}','${BRANCH_A}','receipt','RCP-H02V-1','2026-12-10','${PARTY}','cash','${CASH_BOX}','EGP',940,'draft');
    insert into public.cash_document_allocations(cash_document_id,invoice_document_id,allocated_amount)
    values ('${DOC}','${INVOICE}',940);
  `);
  await expectReject(
    () => db.exec(`select private.validate_cash_document_allocations_impl('${DOC}')`),
    'over-allocation above the net total must be rejected',
    '23514',
  );
  await db.close();
});

test('sales return credits only the net-of-header-discount share (ACC-H02)', async () => {
  const db = await openDb();
  const PARTY = randomUUID();
  const PRODUCT = randomUUID();
  const LINE = randomUUID();
  const INVOICE = randomUUID();
  const JOURNAL = randomUUID();
  const WAREHOUSE = randomUUID();
  const ACCT = Object.fromEntries(
    ['1200', '4200', '5100', '1320'].map(code => [code, randomUUID()]),
  );
  await asSuperuser(db);
  await db.exec(`
    update public.financial_periods set end_date = '2027-12-31' where organization_id = '${ORG_ID}';
    insert into public.units_of_measure(code,name_ar,name_en) values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG_ID}','finished_good','منتج تام','Finished Good',true) on conflict (organization_id,code) do nothing;
    insert into public.permissions(code,description_ar,description_en) values ('sales.post','ترحيل المبيعات','Post sales'),('sales.manage','إدارة المبيعات','Manage sales'),('inventory.move','حركة المخزون','Move inventory') on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id,p.id from public.roles r cross join public.permissions p
    where r.code='dbtest_accountant' and p.code in ('sales.post','sales.manage','inventory.move') on conflict do nothing;
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind,credit_limit)
    values ('${PARTY}','${ORG_ID}','CUST-H02S','عميل','Customer','customer',0);
    insert into public.products(id,organization_id,sku,name_ar,product_kind,base_unit)
    values ('${PRODUCT}','${ORG_ID}','FG-H02S','منتج','finished_good','piece');
    insert into public.warehouses(id,branch_id,code,name_ar,name_en,warehouse_type)
    values ('${WAREHOUSE}','${BRANCH_A}','WH-H02S','مخزن','Warehouse','finished_goods');
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${ACCT['1200']}','${ORG_ID}','1200','عملاء','AR','asset','debit'),
           ('${ACCT['4200']}','${ORG_ID}','4200','مردودات مبيعات','Sales Returns','revenue','debit'),
           ('${ACCT['5100']}','${ORG_ID}','5100','تكلفة بضاعة مباعة','COGS','cost_of_sales','debit'),
           ('${ACCT['1320']}','${ORG_ID}','1320','مخزون إنتاج تام','Finished Goods','asset','debit');
    insert into public.documents(id,organization_id,branch_id,document_type,document_number,document_date,party_id,currency_code,exchange_rate,status,header_discount_amount)
    values ('${INVOICE}','${ORG_ID}','${BRANCH_A}','sales_invoice','SI-H02S-1','2026-12-05','${PARTY}','EGP',1,'posted',20);
    insert into public.document_lines(id,document_id,product_id,quantity,unit_price,discount_amount,line_total)
    values ('${LINE}','${INVOICE}','${PRODUCT}',10,100,50,950);
    insert into public.journals(id,organization_id,branch_id,journal_number,journal_date,description,status)
    values ('${JOURNAL}','${ORG_ID}','${BRANCH_A}','SI-JV-SI-H02S-1','2026-12-05','Sales invoice','posted');
    insert into public.sales_invoices(document_id,journal_id,posted_at) values ('${INVOICE}','${JOURNAL}',now());
  `);
  const { rows: allocRows } = await db.query(`
    insert into public.sales_invoice_allocations(invoice_line_id,quantity,unit_cost)
    values ('${LINE}',10,40) returning id
  `);
  const ALLOC = allocRows[0].id;
  await asUser(db, USER_A);
  const { rows } = await db.query(`
    select public.create_sales_return_draft(
      '${INVOICE}','SR-H02S-1','2026-12-10','${WAREHOUSE}',
      '[{"allocation_id":"${ALLOC}","returned_quantity":10,"accepted_quantity":10,"rejected_quantity":0}]'::jsonb,
      'test return') as id
  `);
  await db.exec(`select public.post_sales_return('${rows[0].id}')`);
  await asSuperuser(db);
  const j = await db.query(`
    select jl.account_code, jl.debit, jl.credit from public.sales_returns sr
    join public.journal_lines jl on jl.journal_id = sr.journal_id
    where sr.id = '${rows[0].id}' order by jl.account_code, jl.id
  `);
  const byCode = code => j.rows.find(r => r.account_code === code);
  assert.equal(Number(byCode('4200').debit), 930, 'returns debit must be net of header discount');
  assert.equal(Number(byCode('1200').credit), 930, 'AR credit must be net of header discount');
  assert.equal(Number(byCode('1320').debit), 400);
  assert.equal(Number(byCode('5100').credit), 400);
  await db.close();
});

test('a sales return without a saved cost is rejected instead of posting revenue only (ACC-R03)', async () => {
  const db = await openDb();
  const PARTY = randomUUID();
  const PRODUCT = randomUUID();
  const LINE = randomUUID();
  const INVOICE = randomUUID();
  const JOURNAL = randomUUID();
  const WAREHOUSE = randomUUID();
  const ACCT = Object.fromEntries(
    ['1200', '4200', '5100', '1320'].map(code => [code, randomUUID()]),
  );
  await asSuperuser(db);
  await db.exec(`
    update public.financial_periods set end_date = '2027-12-31' where organization_id = '${ORG_ID}';
    insert into public.units_of_measure(code,name_ar,name_en) values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG_ID}','finished_good','منتج تام','Finished Good',true) on conflict (organization_id,code) do nothing;
    insert into public.permissions(code,description_ar,description_en) values ('sales.post','ترحيل المبيعات','Post sales'),('sales.manage','إدارة المبيعات','Manage sales'),('inventory.move','حركة المخزون','Move inventory') on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id,p.id from public.roles r cross join public.permissions p
    where r.code='dbtest_accountant' and p.code in ('sales.post','sales.manage','inventory.move') on conflict do nothing;
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind,credit_limit)
    values ('${PARTY}','${ORG_ID}','CUST-R03','عميل','Customer','customer',0);
    insert into public.products(id,organization_id,sku,name_ar,product_kind,base_unit)
    values ('${PRODUCT}','${ORG_ID}','FG-R03','منتج','finished_good','piece');
    insert into public.warehouses(id,branch_id,code,name_ar,name_en,warehouse_type)
    values ('${WAREHOUSE}','${BRANCH_A}','WH-R03','مخزن','Warehouse','finished_goods');
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${ACCT['1200']}','${ORG_ID}','1200','عملاء','AR','asset','debit'),
           ('${ACCT['4200']}','${ORG_ID}','4200','مردودات مبيعات','Sales Returns','revenue','debit'),
           ('${ACCT['5100']}','${ORG_ID}','5100','تكلفة بضاعة مباعة','COGS','cost_of_sales','debit'),
           ('${ACCT['1320']}','${ORG_ID}','1320','مخزون إنتاج تام','Finished Goods','asset','debit')
    on conflict (organization_id,account_code) do nothing;
    insert into public.documents(id,organization_id,branch_id,document_type,document_number,document_date,party_id,currency_code,exchange_rate,status)
    values ('${INVOICE}','${ORG_ID}','${BRANCH_A}','sales_invoice','SI-R03-1','2026-12-05','${PARTY}','EGP',1,'posted');
    insert into public.document_lines(id,document_id,product_id,quantity,unit_price,discount_amount,line_total)
    values ('${LINE}','${INVOICE}','${PRODUCT}',4,100,0,400);
    insert into public.journals(id,organization_id,branch_id,journal_number,journal_date,description,status)
    values ('${JOURNAL}','${ORG_ID}','${BRANCH_A}','SI-JV-SI-R03-1','2026-12-05','Sales invoice','posted');
    insert into public.sales_invoices(document_id,journal_id,posted_at) values ('${INVOICE}','${JOURNAL}',now());
  `);
  const { rows: allocRows } = await db.query(`
    insert into public.sales_invoice_allocations(invoice_line_id,quantity,unit_cost)
    values ('${LINE}',4,40) returning id
  `);
  const ALLOC = allocRows[0].id;
  await asUser(db, USER_A);
  const { rows } = await db.query(`
    select public.create_sales_return_draft(
      '${INVOICE}','SR-R03-1','2026-12-10','${WAREHOUSE}',
      '[{"allocation_id":"${ALLOC}","returned_quantity":4,"accepted_quantity":4,"rejected_quantity":0}]'::jsonb,
      'test return') as id
  `);
  // Simulate a legacy draft whose cost was never captured (column is not null, so 0).
  await asSuperuser(db);
  await db.exec(`update public.sales_return_lines set unit_cost = 0 where sales_return_id = '${rows[0].id}'`);
  await asUser(db, USER_A);
  await expectReject(
    () => db.exec(`select public.post_sales_return('${rows[0].id}')`),
    'a return without a saved cost must be rejected',
    '23514',
  );
  await asSuperuser(db);
  const st = (await db.query(`select status from public.sales_returns where id='${rows[0].id}'`)).rows[0];
  assert.equal(st.status, 'draft', 'the rejected return must stay a draft');
  await db.close();
});

test('purchase return on a discounted direct invoice posts at net cost (ACC-H02)', async () => {
  const db = await openDb();
  const PARTY = randomUUID();
  const PRODUCT = randomUUID();
  const LINE = randomUUID();
  const INVOICE = randomUUID();
  const JOURNAL = randomUUID();
  const WAREHOUSE = randomUUID();
  const ACCT = Object.fromEntries(['2100', '1300'].map(code => [code, randomUUID()]));
  await asSuperuser(db);
  await db.exec(`
    update public.financial_periods set end_date = '2027-12-31' where organization_id = '${ORG_ID}';
    insert into public.units_of_measure(code,name_ar,name_en) values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG_ID}','raw_material','خامة','Raw Material',true) on conflict (organization_id,code) do nothing;
    insert into public.permissions(code,description_ar,description_en) values ('purchases.post','ترحيل المشتريات','Post purchases'),('purchases.manage','إدارة المشتريات','Manage purchases'),('inventory.move','حركة المخزون','Move inventory') on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id,p.id from public.roles r cross join public.permissions p
    where r.code='dbtest_accountant' and p.code in ('purchases.post','inventory.move','purchases.manage') on conflict do nothing;
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind)
    values ('${PARTY}','${ORG_ID}','SUP-H02P','مورد','Supplier','supplier');
    insert into public.products(id,organization_id,sku,name_ar,product_kind,base_unit)
    values ('${PRODUCT}','${ORG_ID}','RM-H02P','خامة','raw_material','piece');
    insert into public.warehouses(id,branch_id,code,name_ar,name_en,warehouse_type)
    values ('${WAREHOUSE}','${BRANCH_A}','WH-H02P','مخزن','Warehouse','raw_materials');
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${ACCT['2100']}','${ORG_ID}','2100','موردون','AP','liability','credit'),
           ('${ACCT['1300']}','${ORG_ID}','1300','مخزون خامات','Raw Inventory','asset','debit');
    -- Lines total 950, header discount 20 -> net payable 930; direct
    -- allocation unit cost already spread net: 95 * 930/950 = 93.
    insert into public.documents(id,organization_id,branch_id,document_type,document_number,document_date,party_id,currency_code,exchange_rate,status,header_discount_amount)
    values ('${INVOICE}','${ORG_ID}','${BRANCH_A}','purchase_invoice','PI-H02P-1','2026-12-05','${PARTY}','EGP',1,'posted',20);
    insert into public.document_lines(id,document_id,product_id,quantity,unit_price,discount_amount,line_total,received_quantity,accepted_quantity,rejected_quantity,unit_code,conversion_to_base)
    values ('${LINE}','${INVOICE}','${PRODUCT}',10,100,50,950,10,10,0,'piece',1);
    insert into public.journals(id,organization_id,branch_id,journal_number,journal_date,description,status)
    values ('${JOURNAL}','${ORG_ID}','${BRANCH_A}','PI-JV-PI-H02P-1','2026-12-05','Supplier invoice','posted');
    insert into public.purchase_invoices(document_id,purchase_order_id,warehouse_id,journal_id,posted_at)
    values ('${INVOICE}',null,'${WAREHOUSE}','${JOURNAL}',now());
    insert into public.purchase_invoice_allocations(invoice_line_id,receipt_line_id,quantity,unit_cost,unit_code,conversion_to_base)
    values ('${LINE}',null,10,93,'piece',1);
    -- Existing stock so the return can leave the warehouse.
    insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,movement_date,movement_type,quantity_in,quantity_out,unit_cost,source_document_id,created_by,entered_quantity,unit_code,conversion_to_base)
    values ('${ORG_ID}','${BRANCH_A}','${WAREHOUSE}','${PRODUCT}','2026-12-05T00:00:00Z','purchase_invoice',10,0,93,'${INVOICE}','${USER_A}',10,'piece',1);
  `);
  const { rows: allocRows } = await db.query(`
    select id from public.purchase_invoice_allocations where invoice_line_id = '${LINE}'
  `);
  const ALLOC = allocRows[0].id;
  await asUser(db, USER_A);
  const { rows } = await db.query(`
    select public.create_purchase_return_draft(
      '${INVOICE}','PR-H02P-1','2026-12-10','${WAREHOUSE}',
      '[{"allocation_id":"${ALLOC}","returned_quantity":10}]'::jsonb,
      'test return') as id
  `);
  await db.exec(`select public.post_purchase_return('${rows[0].id}')`);
  await asSuperuser(db);
  const j = await db.query(`
    select jl.account_code, jl.debit, jl.credit from public.purchase_returns pr
    join public.journal_lines jl on jl.journal_id = pr.journal_id
    where pr.id = '${rows[0].id}' order by jl.account_code, jl.id
  `);
  const byCode = code => j.rows.find(r => r.account_code === code);
  assert.equal(Number(byCode('2100').debit), 930, 'AP debit must be the net returned value');
  assert.equal(Number(byCode('1300').credit), 930, 'inventory credit must equal net cost');
  assert.equal(j.rows.length, 2, 'no 4910 line on the net basis');
  await db.close();
});

test('editing a posted purchase invoice honours the header discount (ACC-H02)', async () => {
  const db = await openDb();
  const PARTY = randomUUID();
  const PRODUCT = randomUUID();
  const LINE = randomUUID();
  const INVOICE = randomUUID();
  const JOURNAL = randomUUID();
  const WAREHOUSE = randomUUID();
  const ACCT = Object.fromEntries(['2100', '1300'].map(code => [code, randomUUID()]));
  await asSuperuser(db);
  await db.exec(`
    update public.financial_periods set end_date = '2027-12-31' where organization_id = '${ORG_ID}';
    insert into public.units_of_measure(code,name_ar,name_en) values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG_ID}','raw_material','خامة','Raw Material',true) on conflict (organization_id,code) do nothing;
    insert into public.permissions(code,description_ar,description_en) values ('purchases.post','ترحيل المشتريات','Post purchases') on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id,p.id from public.roles r cross join public.permissions p
    where r.code='dbtest_accountant' and p.code='purchases.post' on conflict do nothing;
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind)
    values ('${PARTY}','${ORG_ID}','SUP-H02E','مورد','Supplier','supplier');
    insert into public.products(id,organization_id,sku,name_ar,product_kind,base_unit)
    values ('${PRODUCT}','${ORG_ID}','RM-H02E','خامة','raw_material','piece');
    insert into public.warehouses(id,branch_id,code,name_ar,name_en,warehouse_type)
    values ('${WAREHOUSE}','${BRANCH_A}','WH-H02E','مخزن','Warehouse','raw_materials');
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${ACCT['2100']}','${ORG_ID}','2100','موردون','AP','liability','credit'),
           ('${ACCT['1300']}','${ORG_ID}','1300','مخزون خامات','Raw Inventory','asset','debit');
    -- Original posting (direct, net basis): lines 950, header 20, AP 930,
    -- inventory 930 (unit cost spread net = 93).
    insert into public.documents(id,organization_id,branch_id,document_type,document_number,document_date,party_id,currency_code,exchange_rate,status,header_discount_amount)
    values ('${INVOICE}','${ORG_ID}','${BRANCH_A}','purchase_invoice','PI-H02E-1','2026-12-05','${PARTY}','EGP',1,'posted',20);
    insert into public.document_lines(id,document_id,product_id,quantity,unit_price,discount_amount,line_total,received_quantity,accepted_quantity,rejected_quantity,unit_code,conversion_to_base)
    values ('${LINE}','${INVOICE}','${PRODUCT}',10,100,50,950,10,10,0,'piece',1);
    insert into public.journals(id,organization_id,branch_id,journal_number,journal_date,description,status)
    values ('${JOURNAL}','${ORG_ID}','${BRANCH_A}','PI-JV-PI-H02E-1','2026-12-05','Supplier invoice','posted');
    insert into public.journal_lines(journal_id,account_code,account_id,debit,credit,currency_code,exchange_rate,description)
    values ('${JOURNAL}','1300','${ACCT['1300']}',930,0,'EGP',1,'Accepted inventory received'),
           ('${JOURNAL}','2100','${ACCT['2100']}',0,930,'EGP',1,'Accounts payable');
    insert into public.purchase_invoices(document_id,purchase_order_id,warehouse_id,journal_id,posted_at)
    values ('${INVOICE}',null,'${WAREHOUSE}','${JOURNAL}',now());
    insert into public.purchase_invoice_allocations(invoice_line_id,receipt_line_id,quantity,unit_cost,unit_code,conversion_to_base)
    values ('${LINE}',null,10,93,'piece',1);
    insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,movement_date,movement_type,quantity_in,quantity_out,unit_cost,source_document_id,created_by,entered_quantity,unit_code,conversion_to_base,journal_id)
    values ('${ORG_ID}','${BRANCH_A}','${WAREHOUSE}','${PRODUCT}','2026-12-05T00:00:00Z','purchase_invoice',10,0,93,'${INVOICE}','${USER_A}',10,'piece',1,'${JOURNAL}');
  `);
  await asUser(db, USER_A);
  // Revise price to 120: lines 1150, header still 20 -> net payable 1130,
  // inventory 1130 (unit cost re-spread net = 113), no 4910 line.
  await db.exec(`
    select public.edit_posted_purchase_invoice(
      '${INVOICE}','2026-12-05',null,'',
      '[{"id":"${LINE}","received_quantity":10,"accepted_quantity":10,"rejected_quantity":0,"unit_price":120,"discount_amount":50}]'::jsonb,
      'price correction'
    )
  `);
  await asSuperuser(db);
  const j = await db.query(`
    select jl.account_code, jl.debit, jl.credit from public.purchase_invoices pi
    join public.journal_lines jl on jl.journal_id = pi.journal_id
    where pi.document_id = '${INVOICE}' order by jl.account_code, jl.id
  `);
  const byCode = code => j.rows.find(r => r.account_code === code);
  assert.equal(Number(byCode('2100').credit), 1130, 'AP must be net of the header discount');
  assert.equal(Number(byCode('1300').debit), 1130, 'inventory must stay on the net basis');
  assert.equal(byCode('4910'), undefined, 'no discount-income line on the net basis');
  const alloc = await db.query(`
    select unit_cost from public.purchase_invoice_allocations where invoice_line_id = '${LINE}'
  `);
  assert.equal(Number(alloc.rows[0].unit_cost), 113);
  await db.close();
});

test('full edit of a posted purchase invoice: product change, added line, header discount (ACC-H14)', async () => {
  const db = await openDb();
  const PARTY = randomUUID();
  const PRODUCT_A = randomUUID();
  const PRODUCT_B = randomUUID();
  const LINE = randomUUID();
  const INVOICE = randomUUID();
  const JOURNAL = randomUUID();
  const WAREHOUSE = randomUUID();
  const ACCT = Object.fromEntries(['2100', '1300', '1320', '4910'].map(code => [code, randomUUID()]));
  await asSuperuser(db);
  await db.exec(`
    update public.financial_periods set end_date = '2027-12-31' where organization_id = '${ORG_ID}';
    insert into public.units_of_measure(code,name_ar,name_en) values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG_ID}','raw_material','خامة','Raw Material',true),
           ('${ORG_ID}','finished_good','منتج تام','Finished Good',true)
    on conflict (organization_id,code) do nothing;
    insert into public.permissions(code,description_ar,description_en) values ('purchases.post','ترحيل المشتريات','Post purchases') on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id,p.id from public.roles r cross join public.permissions p
    where r.code='dbtest_accountant' and p.code='purchases.post' on conflict do nothing;
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind)
    values ('${PARTY}','${ORG_ID}','SUP-H14','مورد','Supplier','supplier');
    insert into public.products(id,organization_id,sku,name_ar,product_kind,base_unit)
    values ('${PRODUCT_A}','${ORG_ID}','RM-H14A','خامة أ','raw_material','piece'),
           ('${PRODUCT_B}','${ORG_ID}','FG-H14B','منتج ب','finished_good','piece');
    insert into public.warehouses(id,branch_id,code,name_ar,name_en,warehouse_type)
    values ('${WAREHOUSE}','${BRANCH_A}','WH-H14','مخزن','Warehouse','raw_materials');
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${ACCT['2100']}','${ORG_ID}','2100','موردون','AP','liability','credit'),
           ('${ACCT['1300']}','${ORG_ID}','1300','مخزون خامات','Raw Inventory','asset','debit'),
           ('${ACCT['1320']}','${ORG_ID}','1320','مخزون إنتاج تام','Finished Goods','asset','debit'),
           ('${ACCT['4910']}','${ORG_ID}','4910','خصومات مكتسبة','Purchase Discounts','revenue','credit');
    -- Original posting: 10 x 100 on raw material, header 20 -> AP/inventory 980.
    insert into public.documents(id,organization_id,branch_id,document_type,document_number,document_date,party_id,currency_code,exchange_rate,status,header_discount_amount)
    values ('${INVOICE}','${ORG_ID}','${BRANCH_A}','purchase_invoice','PI-H14-1','2026-12-05','${PARTY}','EGP',1,'posted',20);
    insert into public.document_lines(id,document_id,product_id,quantity,unit_price,discount_amount,line_total,received_quantity,accepted_quantity,rejected_quantity,unit_code,conversion_to_base)
    values ('${LINE}','${INVOICE}','${PRODUCT_A}',10,100,0,1000,10,10,0,'piece',1);
    insert into public.journals(id,organization_id,branch_id,journal_number,journal_date,description,status)
    values ('${JOURNAL}','${ORG_ID}','${BRANCH_A}','PI-JV-PI-H14-1','2026-12-05','Supplier invoice','posted');
    insert into public.journal_lines(journal_id,account_code,account_id,debit,credit,currency_code,exchange_rate,description)
    values ('${JOURNAL}','1300','${ACCT['1300']}',980,0,'EGP',1,'Accepted inventory received'),
           ('${JOURNAL}','2100','${ACCT['2100']}',0,980,'EGP',1,'Accounts payable');
    insert into public.purchase_invoices(document_id,purchase_order_id,warehouse_id,journal_id,posted_at)
    values ('${INVOICE}',null,'${WAREHOUSE}','${JOURNAL}',now());
    insert into public.purchase_invoice_allocations(invoice_line_id,receipt_line_id,quantity,unit_cost,unit_code,conversion_to_base)
    values ('${LINE}',null,10,98,'piece',1);
    insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,movement_date,movement_type,quantity_in,quantity_out,unit_cost,source_document_id,created_by,entered_quantity,unit_code,conversion_to_base,journal_id)
    values ('${ORG_ID}','${BRANCH_A}','${WAREHOUSE}','${PRODUCT_A}','2026-12-05T00:00:00Z','purchase_invoice',10,0,98,'${INVOICE}','${USER_A}',10,'piece',1,'${JOURNAL}');
  `);
  await asUser(db, USER_A);
  // Full edit: line 1 becomes the finished good, a new raw-material line is
  // added (5 x 50), header discount 20 -> 100. Gross 1250, net 1150; free
  // allocations re-spread by 1150/1250 so inventory stays on the net basis:
  // 1320 = 920, 1300 = 230, AP = 1150, no 4910.
  await db.exec(`
    select public.edit_posted_purchase_invoice(
      '${INVOICE}','2026-12-05',null,'',
      '[{"id":"${LINE}","product_id":"${PRODUCT_B}","received_quantity":10,"accepted_quantity":10,"rejected_quantity":0,"unit_price":100,"discount_amount":0},
        {"product_id":"${PRODUCT_A}","received_quantity":5,"accepted_quantity":5,"rejected_quantity":0,"unit_price":50,"discount_amount":0,"unit_code":"piece","conversion_to_base":1}]'::jsonb,
      'full edit correction', 100
    )
  `);
  await asSuperuser(db);
  const j = await db.query(`
    select jl.account_code, jl.debit, jl.credit from public.purchase_invoices pi
    join public.journal_lines jl on jl.journal_id = pi.journal_id
    where pi.document_id = '${INVOICE}' order by jl.account_code, jl.id
  `);
  const byCode = code => j.rows.find(r => r.account_code === code);
  assert.equal(Number(byCode('2100').credit), 1150, 'AP must be net of the revised header discount');
  assert.equal(Number(byCode('1320').debit), 920, 'changed finished-good line must land on 1320 net');
  assert.equal(Number(byCode('1300').debit), 230, 'added raw-material line must land on 1300 net');
  assert.equal(byCode('4910'), undefined, 'no discount-income line on the net basis');
  const lines = await db.query(`
    select count(*)::int as n from public.document_lines where document_id = '${INVOICE}'
  `);
  assert.equal(lines.rows[0].n, 2, 'the added line must exist');
  const changed = await db.query(`select product_id from public.document_lines where id = '${LINE}'`);
  assert.equal(changed.rows[0].product_id, PRODUCT_B, 'the existing line product must be changed');
  const doc = await db.query(`select header_discount_amount from public.documents where id = '${INVOICE}'`);
  assert.equal(Number(doc.rows[0].header_discount_amount), 100);
  const moves = await db.query(`
    select coalesce(sum(quantity_in),0)::float as qty_in, count(*)::int as n
    from public.stock_movements where source_document_id = '${INVOICE}' and movement_type = 'purchase_invoice'
  `);
  assert.equal(moves.rows[0].n, 2, 'stock movements must be rebuilt for both lines');
  assert.equal(moves.rows[0].qty_in, 15);
  await db.close();
});

test('full edit of a posted direct sales invoice: quantity delta and header discount (ACC-H15)', async () => {
  const db = await openDb();
  const PARTY = randomUUID();
  const PRODUCT = randomUUID();
  const LINE = randomUUID();
  const INVOICE = randomUUID();
  const JOURNAL = randomUUID();
  const WAREHOUSE = randomUUID();
  const ACCT = Object.fromEntries(['1200', '4100', '4110', '5100', '1320'].map(code => [code, randomUUID()]));
  await asSuperuser(db);
  await db.exec(`
    update public.financial_periods set end_date = '2027-12-31' where organization_id = '${ORG_ID}';
    insert into public.units_of_measure(code,name_ar,name_en) values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG_ID}','finished_good','منتج تام','Finished Good',true) on conflict (organization_id,code) do nothing;
    insert into public.permissions(code,description_ar,description_en) values ('sales.post','ترحيل المبيعات','Post sales') on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id,p.id from public.roles r cross join public.permissions p
    where r.code='dbtest_accountant' and p.code='sales.post' on conflict do nothing;
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind,credit_limit)
    values ('${PARTY}','${ORG_ID}','CUST-H15','عميل اختبار','Test Customer','customer',0);
    insert into public.products(id,organization_id,sku,name_ar,product_kind,base_unit)
    values ('${PRODUCT}','${ORG_ID}','FG-H15','منتج اختبار','finished_good','piece');
    insert into public.warehouses(id,branch_id,code,name_ar,name_en,warehouse_type)
    values ('${WAREHOUSE}','${BRANCH_A}','WH-H15','مخزن','Warehouse','finished_goods');
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${ACCT['1200']}','${ORG_ID}','1200','عملاء','AR','asset','debit'),
           ('${ACCT['4100']}','${ORG_ID}','4100','مبيعات','Sales','revenue','credit'),
           ('${ACCT['4110']}','${ORG_ID}','4110','خصومات مسموح بها','Sales Discounts','revenue','debit'),
           ('${ACCT['5100']}','${ORG_ID}','5100','تكلفة بضاعة مباعة','COGS','cost_of_sales','debit'),
           ('${ACCT['1320']}','${ORG_ID}','1320','مخزون إنتاج تام','Finished Goods','asset','debit');
    -- Original direct posting: 10 x 100, line discount 50, header 20 ->
    -- AR 930, revenue 1000, discounts 70, COGS 400 (allocation cost 40).
    insert into public.documents(id,organization_id,branch_id,document_type,document_number,document_date,party_id,currency_code,exchange_rate,status,header_discount_amount)
    values ('${INVOICE}','${ORG_ID}','${BRANCH_A}','sales_invoice','SI-H15-1','2026-12-05','${PARTY}','EGP',1,'posted',20);
    insert into public.document_lines(id,document_id,product_id,quantity,unit_price,discount_amount,line_total,unit_code,conversion_to_base)
    values ('${LINE}','${INVOICE}','${PRODUCT}',10,100,50,950,'piece',1);
    insert into public.journals(id,organization_id,branch_id,journal_number,journal_date,description,status)
    values ('${JOURNAL}','${ORG_ID}','${BRANCH_A}','SI-JV-SI-H15-1','2026-12-05','Sales invoice SI-H15-1','posted');
    insert into public.journal_lines(journal_id,account_code,account_id,debit,credit,currency_code,exchange_rate,description)
    values ('${JOURNAL}','1200','${ACCT['1200']}',930,0,'EGP',1,'Accounts receivable'),
           ('${JOURNAL}','4100','${ACCT['4100']}',0,1000,'EGP',1,'Sales revenue'),
           ('${JOURNAL}','4110','${ACCT['4110']}',70,0,'EGP',1,'Sales discounts given'),
           ('${JOURNAL}','5100','${ACCT['5100']}',400,0,'EGP',1,'Cost of goods sold'),
           ('${JOURNAL}','1320','${ACCT['1320']}',0,400,'EGP',1,'Inventory issued');
    insert into public.sales_invoices(document_id,warehouse_id,journal_id,posted_at)
    values ('${INVOICE}','${WAREHOUSE}','${JOURNAL}',now());
    insert into public.sales_invoice_allocations(invoice_line_id,delivery_line_id,quantity,unit_cost)
    values ('${LINE}',null,10,40);
    -- Stock: a 100-unit layer at 40, of which the original posting took 10.
    insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,movement_date,movement_type,quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base)
    values ('${ORG_ID}','${BRANCH_A}','${WAREHOUSE}','${PRODUCT}','2026-12-01T00:00:00Z','purchase_invoice',100,0,40,'${USER_A}',100,'piece',1);
    insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,movement_date,movement_type,quantity_in,quantity_out,unit_cost,source_document_id,created_by,entered_quantity,unit_code,conversion_to_base,journal_id)
    values ('${ORG_ID}','${BRANCH_A}','${WAREHOUSE}','${PRODUCT}','2026-12-05T00:00:00Z','sales_invoice',0,10,40,'${INVOICE}','${USER_A}',10,'piece',1,'${JOURNAL}');
  `);
  await asUser(db, USER_A);
  // Increase quantity 10 -> 12 and header discount 20 -> 50: gross 1200,
  // discounts 100, AR 1100, COGS 400 + 2 x 40 = 480 via a compensating
  // outbound movement dated today; the original movement stays untouched.
  await db.exec(`
    select public.edit_posted_sales_invoice(
      p_invoice_id => '${INVOICE}',
      p_lines => '[{"id":"${LINE}","quantity":12,"unit_price":100,"discount_amount":50}]'::jsonb,
      p_reason => 'quantity and header discount correction',
      p_header_discount => 50
    )
  `);
  await asSuperuser(db);
  let j = await db.query(`
    select jl.account_code, jl.debit, jl.credit from public.sales_invoices si
    join public.journal_lines jl on jl.journal_id = si.journal_id
    where si.document_id = '${INVOICE}' order by jl.account_code, jl.id
  `);
  let byCode = code => j.rows.find(r => r.account_code === code);
  assert.equal(Number(byCode('1200').debit), 1100, 'AR must reflect quantity and header-discount changes');
  assert.equal(Number(byCode('4100').credit), 1200);
  assert.equal(Number(byCode('4110').debit), 100);
  assert.equal(Number(byCode('5100').debit), 480, 'COGS must absorb the compensating outbound cost');
  assert.equal(Number(byCode('1320').credit), 480);
  let moves = await db.query(`
    select coalesce(sum(quantity_out),0)::float as qty_out, coalesce(sum(quantity_in),0)::float as qty_in
    from public.stock_movements where source_document_id = '${INVOICE}' and movement_type = 'sales_invoice'
  `);
  assert.equal(moves.rows[0].qty_out, 12, 'original 10 plus compensating 2 outbound');
  assert.equal(moves.rows[0].qty_in, 0);
  const alloc = await db.query(`
    select quantity, unit_cost from public.sales_invoice_allocations where invoice_line_id = '${LINE}'
  `);
  assert.equal(Number(alloc.rows[0].quantity), 12);
  assert.equal(Number(alloc.rows[0].unit_cost), 40);
  const layer = await db.query(`
    select coalesce(sum(quantity_remaining),0)::float as remaining from public.stock_cost_layers
    where warehouse_id = '${WAREHOUSE}' and product_id = '${PRODUCT}'
  `);
  assert.equal(layer.rows[0].remaining, 88, 'FIFO layer must be relieved by the compensating outbound');

  // Decrease back 12 -> 11: compensating inbound 1 at the original cost 40,
  // gross 1050, discounts 100, AR 1000, COGS 440.
  await asUser(db, USER_A);
  await db.exec(`
    select public.edit_posted_sales_invoice(
      p_invoice_id => '${INVOICE}',
      p_lines => '[{"id":"${LINE}","quantity":11,"unit_price":100,"discount_amount":50}]'::jsonb,
      p_reason => 'quantity decrease correction'
    )
  `);
  await asSuperuser(db);
  j = await db.query(`
    select jl.account_code, jl.debit, jl.credit from public.sales_invoices si
    join public.journal_lines jl on jl.journal_id = si.journal_id
    where si.document_id = '${INVOICE}' order by jl.account_code, jl.id
  `);
  byCode = code => j.rows.find(r => r.account_code === code);
  assert.equal(Number(byCode('1200').debit), 1000);
  assert.equal(Number(byCode('5100').debit), 440, 'COGS must release the returned unit cost');
  assert.equal(Number(byCode('1320').credit), 440);
  moves = await db.query(`
    select coalesce(sum(quantity_out),0)::float as qty_out, coalesce(sum(quantity_in),0)::float as qty_in
    from public.stock_movements where source_document_id = '${INVOICE}' and movement_type = 'sales_invoice'
  `);
  assert.equal(moves.rows[0].qty_out, 12);
  assert.equal(moves.rows[0].qty_in, 1, 'decrease must arrive as a compensating inbound movement');
  const layer2 = await db.query(`
    select coalesce(sum(quantity_remaining),0)::float as remaining from public.stock_cost_layers
    where warehouse_id = '${WAREHOUSE}' and product_id = '${PRODUCT}'
  `);
  assert.equal(layer2.rows[0].remaining, 89, 'the returned unit must create a fresh layer');
  await db.close();
});

test('posting re-validates cost-center scope (ACC-H11)', async () => {
  const db = await openDb();
  const JOURNAL = randomUUID();
  const CC_A = randomUUID();
  const CC_B = randomUUID();
  await asSuperuser(db);
  await db.exec(`
    insert into public.cost_centers(id,organization_id,branch_id,code,name_ar,name_en)
    values ('${CC_A}','${ORG_ID}','${BRANCH_A}','CC-A','مركز أ','CC A'),
           ('${CC_B}','${ORG_ID}','${BRANCH_B}','CC-B','مركز ب','CC B');
    insert into public.journals(id,organization_id,branch_id,journal_number,journal_date,description)
    values ('${JOURNAL}','${ORG_ID}','${BRANCH_A}','J-CC-H11','2026-12-09','cost center scope test');
    insert into public.journal_lines(journal_id,account_code,account_id,cost_center_id,debit,credit,currency_code)
    values ('${JOURNAL}','1000','${CASH_ID}','${CC_B}',100,0,'EGP'),
           ('${JOURNAL}','4000','${REVENUE_ID}',null,0,100,'EGP');
  `);
  await asUser(db, USER_A);
  await expectReject(
    () => db.exec(`select public.post_journal('${JOURNAL}')`),
    'cross-branch cost center must be rejected at posting',
    '23514',
  );
  await asSuperuser(db);
  await db.exec(`update public.journal_lines set cost_center_id='${CC_A}' where journal_id='${JOURNAL}' and debit>0`);
  await asUser(db, USER_A);
  await db.exec(`select public.post_journal('${JOURNAL}')`);
  await db.close();
});

test('period auto-renewal never extends into the next period (ACC-H03)', async () => {
  const db = await openDb();
  await asSuperuser(db);
  await db.exec(`
    insert into public.financial_periods(organization_id,period_code,start_date,end_date,status)
    values ('${ORG_ID}','H03-P1','2026-01-01','2026-01-31','open'),
           ('${ORG_ID}','H03-P2','2026-02-01','2026-02-28','open');
    select private.renew_open_financial_periods();
  `);
  const { rows } = await db.query(`
    select period_code, end_date::text as end_date from public.financial_periods
    where period_code in ('H03-P1','H03-P2') order by period_code
  `);
  assert.equal(rows[0].end_date.slice(0, 10), '2026-01-31', 'first period must not swallow the second');
  assert.ok(rows[1].end_date.slice(0, 10) < '2026-12-01', 'second period capped before the December period');
  await db.close();
});

test('rework waste and consumed materials discharge WIP (ACC-H08)', async () => {
  const db = await openDb();
  const RAW = randomUUID();
  const FG = randomUUID();
  const ORDER = randomUUID();
  const INSP = randomUUID();
  const DISP = randomUUID();
  const REWORK = randomUUID();
  const WH_RAW = randomUUID();
  const WH_FG = randomUUID();
  const ACCT = Object.fromEntries(
    ['1300', '1310', '1320', '7300'].map(code => [code, randomUUID()]),
  );
  await asSuperuser(db);
  await db.exec(`
    update public.financial_periods set end_date = '2027-12-31' where organization_id = '${ORG_ID}';
    insert into public.units_of_measure(code,name_ar,name_en) values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG_ID}','raw_material','خامة','Raw Material',true),('${ORG_ID}','finished_good','منتج تام','Finished Good',true)
    on conflict (organization_id,code) do nothing;
    insert into public.permissions(code,description_ar,description_en)
    values ('quality.rework.manage','إدارة إعادة التشغيل','Manage rework'),
           ('production.manage','إدارة الإنتاج','Manage production'),
           ('inventory.move','حركة المخزون','Move inventory'),
           ('accounting.journal.post','ترحيل القيود','Post journals')
    on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id,p.id from public.roles r cross join public.permissions p
    where r.code='dbtest_accountant'
      and p.code in ('quality.rework.manage','production.manage','inventory.move','accounting.journal.post')
    on conflict do nothing;
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${ACCT['1300']}','${ORG_ID}','1300','مخزون خامات','Raw Inventory','asset','debit'),
           ('${ACCT['1310']}','${ORG_ID}','1310','تحت التشغيل','WIP','asset','debit'),
           ('${ACCT['1320']}','${ORG_ID}','1320','مخزون إنتاج تام','Finished Goods','asset','debit'),
           ('${ACCT['7300']}','${ORG_ID}','7300','هالك تصنيع','Manufacturing Scrap','expense','debit');
    insert into public.products(id,organization_id,sku,name_ar,product_kind,base_unit)
    values ('${RAW}','${ORG_ID}','RM-H08','خامة','raw_material','piece'),
           ('${FG}','${ORG_ID}','FG-H08','منتج','finished_good','piece');
    insert into public.warehouses(id,branch_id,code,name_ar,name_en,warehouse_type)
    values ('${WH_RAW}','${BRANCH_A}','WH-H08R','مخزن خامات','Raw','raw_materials'),
           ('${WH_FG}','${BRANCH_A}','WH-H08F','مخزن تام','Finished','finished_goods');
    insert into public.production_orders(id,organization_id,branch_id,order_number,product_id,planned_quantity,status)
    values ('${ORDER}','${ORG_ID}','${BRANCH_A}','PO-H08-1','${FG}',10,'ready_to_receive');
    insert into public.quality_inspections(id,organization_id,branch_id,source_type,source_id,inspection_number,presented_quantity,status,inspector_id,created_by)
    values ('${INSP}','${ORG_ID}','${BRANCH_A}','production_order','${ORDER}','INSP-H08-1',10,'finalized','${USER_A}','${USER_A}');
    insert into public.quality_dispositions(id,inspection_id,decision,quantity,created_by)
    values ('${DISP}','${INSP}','rework',2,'${USER_A}');
    insert into public.production_rework_orders(id,organization_id,branch_id,source_type,source_id,source_inspection_id,source_disposition_id,rework_number,rework_quantity,created_by)
    values ('${REWORK}','${ORG_ID}','${BRANCH_A}','production_order','${ORDER}','${INSP}','${DISP}','RW-H08-1',2,'${USER_A}');
    insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,movement_date,movement_type,quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base)
    values ('${ORG_ID}','${BRANCH_A}','${WH_RAW}','${RAW}','2026-12-05T00:00:00Z','purchase_invoice',10,0,50,'${USER_A}',10,'piece',1);
  `);
  await asUser(db, USER_A);
  await db.exec(`
    select public.record_quality_rework_materials('${REWORK}',
      '[{"reference_code":"H08-ISS","movement_type":"issued","product_id":"${RAW}","quantity":3,"warehouse_id":"${WH_RAW}"}]'::jsonb);
    select public.record_quality_rework_materials('${REWORK}',
      '[{"reference_code":"H08-WST","movement_type":"waste","product_id":"${RAW}","quantity":1}]'::jsonb);
    select public.record_quality_rework_materials('${REWORK}',
      '[{"reference_code":"H08-CON","movement_type":"consumed","product_id":"${RAW}","quantity":2}]'::jsonb);
  `);
  await db.exec(`
    select private.receive_production_output_impl('${ORDER}','${WH_FG}',10,8,2,'2026-12-10','test receipt')
  `);
  await asSuperuser(db);
  const sum = async code => {
    const { rows } = await db.query(
      `select coalesce(sum(debit-credit),0) as net from public.journal_lines where account_code='${code}'`,
    );
    return Number(rows[0].net);
  };
  assert.equal(await sum('1320'), 80, 'consumed rework cost reaches finished goods');
  assert.equal(await sum('7300'), 70, 'waste 50 + rejected-share 20 must hit scrap');
  assert.equal(await sum('1310'), 0, 'WIP must be fully discharged');
  await db.close();
});

test('manual journal direction is enforced, supplier debit stays allowed (ACC-H10)', async () => {
  const db = await openDb();
  const AP = randomUUID();
  await asSuperuser(db);
  await db.exec(`
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${AP}','${ORG_ID}','2100','موردون','AP','liability','credit');
  `);
  await asUser(db, USER_A);
  const mk = (number, debitId, creditId) => db.query(`
    select public.create_journal_draft('${ORG_ID}','${BRANCH_A}','${number}','2026-12-09','direction test',
      '[{"account_id":"${debitId}","debit":100,"credit":0},{"account_id":"${creditId}","debit":0,"credit":100}]'::jsonb) as id
  `);
  // Debit to a credit-normal revenue account contradicts its nature -> reject.
  const bad = await mk('JV-DIR-BAD', REVENUE_ID, CASH_ID);
  await expectReject(
    () => db.exec(`select public.post_journal('${bad.rows[0].id}')`),
    'credit to cash / debit to revenue must be rejected for manual journals',
    '23514',
  );
  // Debit to 2100 (settling/advancing a supplier) remains allowed (Q5).
  const ok = await mk('JV-DIR-OK', AP, CASH_ID);
  await db.exec(`select public.post_journal('${ok.rows[0].id}')`);
  await asSuperuser(db);
  const { rows } = await db.query(`select status,is_manual_entry from public.journals where id='${ok.rows[0].id}'`);
  assert.equal(rows[0].status, 'posted');
  assert.equal(rows[0].is_manual_entry, true);
  await db.close();
});

test('system journals are exempt from manual direction (ACC-H10)', async () => {
  const db = await openDb();
  // Direct-inserted journal keeps is_manual_entry=false; posting a credit to
  // cash (debit-normal) is a system-style correction and must still pass.
  const journalId = await createJournal(db, BRANCH_A);
  await asUser(db, USER_A);
  await db.exec(`select public.post_journal('${journalId}')`);
  await asSuperuser(db);
  const { rows } = await db.query(`select status,is_manual_entry from public.journals where id='${journalId}'`);
  assert.equal(rows[0].status, 'posted');
  assert.equal(rows[0].is_manual_entry, false);
  await db.close();
});

test('RLS: a branch user cannot read another branch’s journals', async () => {
  const db = await openDb();
  await createJournal(db, BRANCH_A);
  await createJournal(db, BRANCH_B);

  await asUser(db, USER_A);
  const a = await db.query(`select id, branch_id from public.journals`);
  assert.ok(a.rows.length >= 1);
  assert.ok(a.rows.every(r => r.branch_id === BRANCH_A));

  await asUser(db, USER_B);
  const b = await db.query(`select id, branch_id from public.journals`);
  assert.ok(b.rows.length >= 1);
  assert.ok(b.rows.every(r => r.branch_id === BRANCH_B));
  await db.close();
});

async function seedTaxSalesInvoice(db, suffix) {
  const PARTY = randomUUID(); const PRODUCT = randomUUID(); const LINE = randomUUID();
  const INVOICE = randomUUID(); const WAREHOUSE = randomUUID();
  const ACCT = Object.fromEntries(['1200','4100','5100','1320','2200'].map(c => [c, randomUUID()]));
  await asSuperuser(db);
  await db.exec(`
    update public.financial_periods set end_date = '2027-12-31' where organization_id = '${ORG_ID}';
    insert into public.units_of_measure(code,name_ar,name_en) values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG_ID}','finished_good','منتج تام','Finished Good',true) on conflict (organization_id,code) do nothing;
    insert into public.permissions(code,description_ar,description_en)
    values ('sales.post','ترحيل المبيعات','Post sales'),('accounting.journal.post','ترحيل القيود','Post journals') on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id,p.id from public.roles r cross join public.permissions p
    where r.code='dbtest_accountant' and p.code in ('sales.post','accounting.journal.post') on conflict do nothing;
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind,credit_limit)
    values ('${PARTY}','${ORG_ID}','CUST-${suffix}','عميل','Customer','customer',0);
    insert into public.products(id,organization_id,sku,name_ar,product_kind,base_unit)
    values ('${PRODUCT}','${ORG_ID}','FG-${suffix}','منتج','finished_good','piece');
    insert into public.warehouses(id,branch_id,code,name_ar,name_en,warehouse_type)
    values ('${WAREHOUSE}','${BRANCH_A}','WH-${suffix}','مخزن','Warehouse','finished_goods');
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${ACCT['1200']}','${ORG_ID}','1200','عملاء','AR','asset','debit'),
           ('${ACCT['4100']}','${ORG_ID}','4100','مبيعات','Sales','revenue','credit'),
           ('${ACCT['5100']}','${ORG_ID}','5100','تكلفة بضاعة مباعة','COGS','cost_of_sales','debit'),
           ('${ACCT['1320']}','${ORG_ID}','1320','مخزون إنتاج تام','FG','asset','debit'),
           ('${ACCT['2200']}','${ORG_ID}','2200','ضريبة مخرجات','Output VAT','liability','credit')
    on conflict (organization_id,account_code) do nothing;
    insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,movement_date,movement_type,quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base)
    values ('${ORG_ID}','${BRANCH_A}','${WAREHOUSE}','${PRODUCT}','2026-12-01T00:00:00Z','purchase_invoice',10,0,40,'${USER_A}',10,'piece',1);
    insert into public.documents(id,organization_id,branch_id,document_type,document_number,document_date,party_id,currency_code,exchange_rate,status)
    values ('${INVOICE}','${ORG_ID}','${BRANCH_A}','sales_invoice','SI-${suffix}-1','2026-12-05','${PARTY}','EGP',1,'draft');
    insert into public.document_lines(id,document_id,product_id,quantity,unit_price,discount_amount,line_total,unit_code,conversion_to_base)
    values ('${LINE}','${INVOICE}','${PRODUCT}',10,100,0,1000,'piece',1);
    insert into public.sales_invoices(document_id,sales_order_id,warehouse_id)
    values ('${INVOICE}',null,'${WAREHOUSE}');
    insert into public.sales_invoice_allocations(invoice_line_id,delivery_line_id,quantity)
    values ('${LINE}',null,10);
  `);
  return { PARTY, PRODUCT, LINE, INVOICE, WAREHOUSE, ACCT };
}

test('VAT is dormant by default and posts correctly when enabled (ACC-C01)', async () => {
  const db = await openDb();
  const a = await seedTaxSalesInvoice(db, 'TAXOFF');
  await asUser(db, USER_A);
  await db.exec(`select private.post_sales_invoice_impl('${a.INVOICE}')`);
  await asSuperuser(db);
  let inv = await db.query(`select status,tax_amount from public.documents where id='${a.INVOICE}'`);
  assert.equal(inv.rows[0].status, 'posted');
  assert.equal(Number(inv.rows[0].tax_amount), 0, 'dormant org must store zero VAT');
  let lines = await db.query(`
    select jl.account_code,jl.debit,jl.credit from public.journal_lines jl
    join public.sales_invoices si on si.journal_id=jl.journal_id where si.document_id='${a.INVOICE}'`);
  assert.equal(lines.rows.some(r => r.account_code === '2200'), false, 'no VAT line while dormant');
  assert.equal(Number(lines.rows.find(r => r.account_code === '1200').debit), 1000);
  assert.equal(Number(lines.rows.find(r => r.account_code === '4100').credit), 1000);

  // Enable VAT at 10% exclusive and post a second invoice: AR 1100, VAT 100.
  const b = await seedTaxSalesInvoice(db, 'TAXON');
  await db.exec(`update public.organizations set tax_enabled=true, default_tax_rate=10, tax_prices_inclusive=false where id='${ORG_ID}'`);
  await asUser(db, USER_A);
  await db.exec(`select private.post_sales_invoice_impl('${b.INVOICE}')`);
  await asSuperuser(db);
  inv = await db.query(`select tax_amount from public.documents where id='${b.INVOICE}'`);
  assert.equal(Number(inv.rows[0].tax_amount), 100);
  lines = await db.query(`
    select jl.account_code,jl.debit,jl.credit from public.journal_lines jl
    join public.sales_invoices si on si.journal_id=jl.journal_id where si.document_id='${b.INVOICE}'`);
  assert.equal(Number(lines.rows.find(r => r.account_code === '1200').debit), 1100);
  assert.equal(Number(lines.rows.find(r => r.account_code === '4100').credit), 1000);
  assert.equal(Number(lines.rows.find(r => r.account_code === '2200').credit), 100);
  const totals = lines.rows.reduce((acc, r) => ({ d: acc.d + Number(r.debit), c: acc.c + Number(r.credit) }), { d: 0, c: 0 });
  assert.equal(totals.d, totals.c, 'taxed journal must balance');
  await db.close();
});

test('purchase VAT posts input VAT when enabled (ACC-C01)', async () => {
  const db = await openDb();
  const PARTY = randomUUID(); const PRODUCT = randomUUID(); const LINE = randomUUID();
  const INVOICE = randomUUID(); const WAREHOUSE = randomUUID();
  const ACCT = Object.fromEntries(['2100','1300','1210'].map(c => [c, randomUUID()]));
  await asSuperuser(db);
  await db.exec(`
    update public.financial_periods set end_date = '2027-12-31' where organization_id = '${ORG_ID}';
    update public.organizations set tax_enabled=true, default_tax_rate=10, tax_prices_inclusive=false where id='${ORG_ID}';
    insert into public.units_of_measure(code,name_ar,name_en) values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG_ID}','raw_material','خامة','Raw Material',true) on conflict (organization_id,code) do nothing;
    insert into public.permissions(code,description_ar,description_en)
    values ('purchases.post','ترحيل المشتريات','Post purchases'),('accounting.journal.post','ترحيل القيود','Post journals') on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id,p.id from public.roles r cross join public.permissions p
    where r.code='dbtest_accountant' and p.code in ('purchases.post','accounting.journal.post') on conflict do nothing;
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind)
    values ('${PARTY}','${ORG_ID}','SUP-TAX','مورد','Supplier','supplier');
    insert into public.products(id,organization_id,sku,name_ar,product_kind,base_unit)
    values ('${PRODUCT}','${ORG_ID}','RM-TAX','خامة','raw_material','piece');
    insert into public.warehouses(id,branch_id,code,name_ar,name_en,warehouse_type)
    values ('${WAREHOUSE}','${BRANCH_A}','WH-TAX','مخزن','Warehouse','raw_materials');
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${ACCT['2100']}','${ORG_ID}','2100','موردون','AP','liability','credit'),
           ('${ACCT['1300']}','${ORG_ID}','1300','مخزون خامات','Raw Inventory','asset','debit'),
           ('${ACCT['1210']}','${ORG_ID}','1210','ضريبة مدخلات','Input VAT','asset','debit')
    on conflict (organization_id,account_code) do nothing;
    insert into public.documents(id,organization_id,branch_id,document_type,document_number,document_date,party_id,currency_code,exchange_rate,status)
    values ('${INVOICE}','${ORG_ID}','${BRANCH_A}','purchase_invoice','PI-TAX-1','2026-12-05','${PARTY}','EGP',1,'draft');
    insert into public.document_lines(id,document_id,product_id,quantity,unit_price,discount_amount,line_total,received_quantity,accepted_quantity,rejected_quantity,unit_code,conversion_to_base)
    values ('${LINE}','${INVOICE}','${PRODUCT}',10,100,0,1000,10,10,0,'piece',1);
    insert into public.purchase_invoices(document_id,purchase_order_id,warehouse_id)
    values ('${INVOICE}',null,'${WAREHOUSE}');
    insert into public.purchase_invoice_allocations(invoice_line_id,receipt_line_id,quantity,unit_cost,unit_code,conversion_to_base)
    values ('${LINE}',null,10,100,'piece',1);
  `);
  await asUser(db, USER_A);
  await db.exec(`select private.post_purchase_invoice_impl('${INVOICE}')`);
  await asSuperuser(db);
  const lines = await db.query(`
    select jl.account_code,jl.debit,jl.credit from public.journal_lines jl
    join public.purchase_invoices pi on pi.journal_id=jl.journal_id where pi.document_id='${INVOICE}'`);
  assert.equal(Number(lines.rows.find(r => r.account_code === '1300').debit), 1000);
  assert.equal(Number(lines.rows.find(r => r.account_code === '1210').debit), 100);
  assert.equal(Number(lines.rows.find(r => r.account_code === '2100').credit), 1100);
  const inv = await db.query(`select tax_amount from public.documents where id='${INVOICE}'`);
  assert.equal(Number(inv.rows[0].tax_amount), 100);
  await db.close();
});

test('late production cost splits sold variance from on-hand inventory (ACC-H09)', async () => {
  const db = await openDb();
  const FG = randomUUID(); const ORDER = randomUUID();
  const WH_FG = randomUUID();
  const ACCT = Object.fromEntries(['1310','1320','2210','7300','7350'].map(c => [c, randomUUID()]));
  await asSuperuser(db);
  await db.exec(`
    update public.financial_periods set end_date = '2027-12-31' where organization_id = '${ORG_ID}';
    insert into public.units_of_measure(code,name_ar,name_en) values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG_ID}','finished_good','منتج تام','Finished Good',true) on conflict (organization_id,code) do nothing;
    insert into public.permissions(code,description_ar,description_en)
    values ('production.manage','إدارة الإنتاج','Manage production'),('inventory.move','حركة المخزون','Move inventory'),('accounting.journal.post','ترحيل القيود','Post journals') on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id,p.id from public.roles r cross join public.permissions p
    where r.code='dbtest_accountant' and p.code in ('production.manage','inventory.move','accounting.journal.post') on conflict do nothing;
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${ACCT['1310']}','${ORG_ID}','1310','تحت التشغيل','WIP','asset','debit'),
           ('${ACCT['1320']}','${ORG_ID}','1320','مخزون إنتاج تام','FG','asset','debit'),
           ('${ACCT['2210']}','${ORG_ID}','2210','مصروفات تصنيع مستحقة','Manufacturing accruals','liability','credit'),
           ('${ACCT['7300']}','${ORG_ID}','7300','هالك تصنيع','Scrap','cost_of_sales','debit'),
           ('${ACCT['7350']}','${ORG_ID}','7350','فروق تكلفة لاحقة','Late variance','cost_of_sales','debit')
    on conflict (organization_id,account_code) do nothing;
    insert into public.products(id,organization_id,sku,name_ar,product_kind,base_unit)
    values ('${FG}','${ORG_ID}','FG-H09','منتج','finished_good','piece');
    insert into public.warehouses(id,branch_id,code,name_ar,name_en,warehouse_type)
    values ('${WH_FG}','${BRANCH_A}','WH-H09F','مخزن تام','Finished','finished_goods');
    insert into public.production_orders(id,organization_id,branch_id,order_number,product_id,planned_quantity,status)
    values ('${ORDER}','${ORG_ID}','${BRANCH_A}','PO-H09-1','${FG}',10,'ready_to_receive');
  `);
  await asUser(db, USER_A);
  await db.exec(`select private.receive_production_output_impl('${ORDER}','${WH_FG}',10,8,2,'2026-12-10','test receipt')`);
  await asSuperuser(db);
  const before = await db.query(`
    select (select unit_cost from public.production_receipts where production_order_id='${ORDER}' limit 1) as receipt_cost,
           (select unit_cost from public.stock_movements where production_order_id='${ORDER}' and movement_type='production_receipt' limit 1) as movement_cost`);
  // Sell 3 of the 8 accepted units after receipt.
  await db.exec(`
    insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,movement_date,movement_type,quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base)
    values ('${ORG_ID}','${BRANCH_A}','${WH_FG}','${FG}','2026-12-11T00:00:00Z','sales_delivery',0,3,${Number(before.rows[0].movement_cost)},'${USER_A}',3,'piece',1);
  `);
  await asUser(db, USER_A);
  // Late cost 100 over planned 10 -> delta 10/unit. Sold 3 -> Dr7350 30;
  // on hand 5 -> Dr1320 50; rejected 2 -> Dr7300 20.
  await db.exec(`select public.add_production_cost_after_receipt('${ORDER}','other','late freight',100,'EGP',1,'2026-12-15')`);
  await asSuperuser(db);
  const sumDesc = async (code, like) => {
    const r = await db.query(`
      select coalesce(sum(jl.debit),0) as d from public.journal_lines jl
      join public.journals j on j.id=jl.journal_id
      where jl.account_code='${code}' and j.description like '${like}%'`);
    return Number(r.rows[0].d);
  };
  assert.equal(await sumDesc('1320', 'Production cost revaluation /'), 50);
  assert.equal(await sumDesc('7350', 'Production cost variance on units already sold'), 30);
  assert.equal(await sumDesc('7300', 'Production cost revaluation (waste)'), 20);
  const after = await db.query(`
    select (select unit_cost from public.production_receipts where production_order_id='${ORDER}' limit 1) as receipt_cost,
           (select unit_cost from public.stock_movements where production_order_id='${ORDER}' and movement_type='production_receipt' limit 1) as movement_cost`);
  assert.equal(Number(after.rows[0].receipt_cost), Number(before.rows[0].receipt_cost), 'receipt row must not be rewritten');
  assert.equal(Number(after.rows[0].movement_cost) - Number(before.rows[0].movement_cost), 6.25,
    'stock movement raised only for the on-hand share: 10 * 5/8');
  await db.close();
});

test('payment voucher settles a party without any purchase invoice (ACC-H12/Q5/Q6)', async () => {
  const db = await openDb();
  const CONTRACTOR = randomUUID(); const SUPPLIER = randomUUID(); const CASH_BOX = randomUUID();
  const AP = randomUUID(); const FUND_JOURNAL = randomUUID();
  await asSuperuser(db);
  await db.exec(`
    insert into public.permissions(code,description_ar,description_en)
    values ('settings.manage','x','x') on conflict (code) do nothing;
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${AP}','${ORG_ID}','2100','موردون','AP','liability','credit');
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind)
    values ('${CONTRACTOR}','${ORG_ID}','CON-H12','مقاول','Contractor','subcontractor'),
           ('${SUPPLIER}','${ORG_ID}','SUP-H12','مورد','Supplier','supplier');
    insert into public.cash_boxes(id,branch_id,account_code,name_ar,name_en,currency_code,gl_account_id)
    values ('${CASH_BOX}','${BRANCH_A}','CB-H12','خزينة','Cash','EGP','${CASH_ID}');
    -- Funding journal so the treasury source balance check passes.
    insert into public.journals(id,organization_id,branch_id,journal_number,journal_date,description)
    values ('${FUND_JOURNAL}','${ORG_ID}','${BRANCH_A}','J-H12-FUND','2026-12-02','funding');
    insert into public.journal_lines(journal_id,account_code,account_id,debit,credit,currency_code)
    values ('${FUND_JOURNAL}','1000','${CASH_ID}',10000,0,'EGP'),
           ('${FUND_JOURNAL}','4000','${REVENUE_ID}',0,10000,'EGP');
  `);
  const fund = { rows: [{ id: FUND_JOURNAL }] };
  await asUser(db, USER_A);
  await db.exec(`select public.post_journal('${fund.rows[0].id}')`);
  const payContractor = await db.query(`
    select private.create_cash_document_draft_impl('${ORG_ID}','${BRANCH_A}','payment','CP-H12-1','2026-12-10','${CONTRACTOR}','cash','${CASH_BOX}',null,'EGP',1,500,null,'contractor settlement','[]'::jsonb) as id`);
  await db.exec(`select public.approve_cash_document('${payContractor.rows[0].id}')`);
  await db.exec(`select public.post_cash_document('${payContractor.rows[0].id}')`);
  // Q5: advance/overpayment to a supplier, also without an invoice.
  const advance = await db.query(`
    select private.create_cash_document_draft_impl('${ORG_ID}','${BRANCH_A}','payment','CP-H12-2','2026-12-10','${SUPPLIER}','cash','${CASH_BOX}',null,'EGP',1,700,null,'supplier advance','[]'::jsonb) as id`);
  await db.exec(`select public.approve_cash_document('${advance.rows[0].id}')`);
  await db.exec(`select public.post_cash_document('${advance.rows[0].id}')`);
  await asSuperuser(db);
  const lines = await db.query(`
    select jl.account_code,jl.debit,jl.credit,jl.party_id from public.journal_lines jl
    join public.cash_documents cd on cd.journal_id=jl.journal_id
    where cd.id in ('${payContractor.rows[0].id}','${advance.rows[0].id}')
    order by cd.document_number,jl.account_code`);
  const apLines = lines.rows.filter(r => r.account_code === '2100');
  assert.equal(apLines.length, 2);
  assert.equal(Number(apLines[0].debit), 500);
  assert.equal(apLines[0].party_id, CONTRACTOR, 'contractor settlement must carry party attribution');
  assert.equal(Number(apLines[1].debit), 700);
  assert.equal(apLines[1].party_id, SUPPLIER, 'supplier advance must carry party attribution');
  await db.close();
});

test('refund vouchers post control accounts in the correct direction and revalidate at posting (20261214120000)', async () => {
  const db = await openDb();
  const AR = randomUUID(); const AP = randomUUID(); const CUST = randomUUID(); const SUPP = randomUUID();
  const CASH_BOX = randomUUID(); const WH = randomUUID(); const PROD = randomUUID();
  const SI2 = randomUUID(); const PI2 = randomUUID(); const SR2 = randomUUID(); const PR2 = randomUUID();
  const J_SI = randomUUID(); const J_SR = randomUUID(); const J_PR = randomUUID(); const FUND = randomUUID();
  const REC = randomUUID(); const PAY = randomUUID(); const CREF = randomUUID(); const SREF = randomUUID();
  await asSuperuser(db);
  await db.exec(`
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${AR}','${ORG_ID}','1200','عملاء','AR','asset','debit'),
           ('${AP}','${ORG_ID}','2100','موردون','AP','liability','credit');
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind)
    values ('${CUST}','${ORG_ID}','C-REF','عميل استرداد','Refund Customer','customer'),
           ('${SUPP}','${ORG_ID}','S-REF','مورد استرداد','Refund Supplier','supplier');
    insert into public.cash_boxes(id,branch_id,account_code,name_ar,name_en,currency_code,gl_account_id)
    values ('${CASH_BOX}','${BRANCH_A}','CB-REF','خزينة استرداد','Refund Cash','EGP','${CASH_ID}');
    insert into public.warehouses(id,branch_id,code,name_ar,name_en,warehouse_type)
    values ('${WH}','${BRANCH_A}','WH-REF','مخزن استرداد','Refund WH','finished_goods');
    insert into public.units_of_measure(code,name_ar,name_en) values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG_ID}','finished_good','منتج تام','Finished Good',true) on conflict (organization_id,code) do nothing;
    insert into public.products(id,organization_id,sku,name_ar,name_en,product_kind,base_unit)
    values ('${PROD}','${ORG_ID}','FG-REF','منتج استرداد','Refund Product','finished_good','piece');
    insert into public.documents(id,organization_id,branch_id,document_type,document_number,document_date,party_id,currency_code,exchange_rate,status)
    values ('${SI2}','${ORG_ID}','${BRANCH_A}','sales_invoice','SI-REF-1','2026-12-05','${CUST}','EGP',1,'posted'),
           ('${PI2}','${ORG_ID}','${BRANCH_A}','purchase_invoice','PI-REF-1','2026-12-05','${SUPP}','EGP',1,'posted');
    insert into public.document_lines(document_id,product_id,quantity,unit_price,discount_amount,line_total)
    values ('${SI2}','${PROD}',1,100,0,100),('${PI2}','${PROD}',1,100,0,100);
    insert into public.journals(id,organization_id,branch_id,journal_number,journal_date,description,status)
    values ('${J_SI}','${ORG_ID}','${BRANCH_A}','J-REF-SI','2026-12-05','sale','posted'),
           ('${J_SR}','${ORG_ID}','${BRANCH_A}','J-REF-SR','2026-12-06','sales return','posted'),
           ('${J_PR}','${ORG_ID}','${BRANCH_A}','J-REF-PR','2026-12-06','purchase return','posted'),
           ('${FUND}','${ORG_ID}','${BRANCH_A}','J-REF-FUND','2026-12-02','funding','posted');
    insert into public.journal_lines(journal_id,account_code,account_id,debit,credit,currency_code)
    values ('${FUND}','1000','${CASH_ID}',10000,0,'EGP'),
           ('${FUND}','4000','${REVENUE_ID}',0,10000,'EGP');
    insert into public.sales_invoices(document_id,journal_id,posted_at) values ('${SI2}','${J_SI}',now());
    insert into public.purchase_invoices(document_id,warehouse_id) values ('${PI2}','${WH}');
    insert into public.sales_returns(id,organization_id,branch_id,party_id,sales_invoice_document_id,warehouse_id,return_number,return_date,currency_code,exchange_rate,total_amount,status,journal_id)
    values ('${SR2}','${ORG_ID}','${BRANCH_A}','${CUST}','${SI2}','${WH}','SR-REF-1','2026-12-06','EGP',1,40,'posted','${J_SR}');
    insert into public.purchase_returns(id,organization_id,branch_id,party_id,purchase_invoice_document_id,warehouse_id,return_number,return_date,currency_code,exchange_rate,total_amount,status,journal_id)
    values ('${PR2}','${ORG_ID}','${BRANCH_A}','${SUPP}','${PI2}','${WH}','PR-REF-1','2026-12-06','EGP',1,40,'posted','${J_PR}');
    insert into public.cash_documents(id,organization_id,branch_id,document_type,document_number,document_date,payment_method,cash_box_id,party_id,currency_code,exchange_rate,amount,status)
    values ('${REC}','${ORG_ID}','${BRANCH_A}','receipt','REC-REF-1','2026-12-07','cash','${CASH_BOX}','${CUST}','EGP',1,100,'posted'),
           ('${PAY}','${ORG_ID}','${BRANCH_A}','payment','PAY-REF-1','2026-12-07','cash','${CASH_BOX}','${SUPP}','EGP',1,100,'posted'),
           ('${CREF}','${ORG_ID}','${BRANCH_A}','customer_refund','CREF-1','2026-12-10','cash','${CASH_BOX}','${CUST}','EGP',1,40,'approved'),
           ('${SREF}','${ORG_ID}','${BRANCH_A}','supplier_refund','SREF-1','2026-12-10','cash','${CASH_BOX}','${SUPP}','EGP',1,40,'approved');
    insert into public.cash_document_allocations(cash_document_id,invoice_document_id,allocated_amount)
    values ('${REC}','${SI2}',100),('${PAY}','${PI2}',100);
    insert into public.cash_document_return_allocations(cash_document_id,sales_return_id,allocated_amount)
    values ('${CREF}','${SR2}',40);
    insert into public.cash_document_return_allocations(cash_document_id,purchase_return_id,allocated_amount)
    values ('${SREF}','${PR2}',40);
  `);
  await asUser(db, USER_A);
  await expectReject(
    () => db.exec(`select private.create_cash_document_draft_impl('${ORG_ID}','${BRANCH_A}','receipt','REC-OVER','2026-12-10','${CUST}','cash','${CASH_BOX}',null,'EGP',1,10,null,'over allocation','[{"invoice_document_id":"${SI2}","allocated_amount":10}]'::jsonb)`),
    'draft allocation above the unified net outstanding must be rejected at creation',
    '23514',
  );
  await db.exec(`select public.post_cash_document('${CREF}')`);
  await db.exec(`select public.post_cash_document('${SREF}')`);
  await asSuperuser(db);
  const lines = await db.query(`
    select cd.document_number,jl.account_code,jl.debit,jl.credit,jl.party_id from public.journal_lines jl
    join public.cash_documents cd on cd.journal_id=jl.journal_id
    where cd.id in ('${CREF}','${SREF}') order by cd.document_number,jl.account_code`);
  const custControl = lines.rows.find(r => r.document_number === 'CREF-1' && r.account_code === '1200');
  assert.ok(custControl, 'customer refund journal must hit 1200');
  assert.equal(Number(custControl.debit), 40, 'customer_refund must DEBIT 1200 (receivable reinstated)');
  assert.equal(Number(custControl.credit), 0);
  assert.equal(custControl.party_id, CUST);
  const suppControl = lines.rows.find(r => r.document_number === 'SREF-1' && r.account_code === '2100');
  assert.ok(suppControl, 'supplier refund journal must hit 2100');
  assert.equal(Number(suppControl.credit), 40, 'supplier_refund must CREDIT 2100 (payable reduced)');
  assert.equal(Number(suppControl.debit), 0);
  assert.equal(suppControl.party_id, SUPP);
  await db.close();
});

test('period closing transfers the result to retained earnings (ACC-H04)', async () => {
  const db = await openDb();
  const EXP = randomUUID(); const RET = randomUUID();
  const J1 = randomUUID(); const J2 = randomUUID();
  await asSuperuser(db);
  await db.exec(`
    update public.financial_periods set end_date='2026-12-10' where organization_id='${ORG_ID}';
    insert into public.permissions(code,description_ar,description_en)
    values ('settings.manage','إدارة الإعدادات','Manage settings'),('reports.view','عرض التقارير','View reports'),('accounting.view','عرض المحاسبة','View accounting') on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id,p.id from public.roles r cross join public.permissions p
    where r.code='dbtest_accountant' and p.code in ('settings.manage','reports.view','accounting.view') on conflict do nothing;
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${EXP}','${ORG_ID}','5000','مصروفات','Expenses','expense','debit'),
           ('${RET}','${ORG_ID}','3200','أرباح محتجزة','Retained Earnings','equity','credit');
    insert into public.journals(id,organization_id,branch_id,journal_number,journal_date,description)
    values ('${J1}','${ORG_ID}','${BRANCH_A}','J-H04-1','2026-12-05','sale');
    insert into public.journal_lines(journal_id,account_code,account_id,debit,credit,currency_code)
    values ('${J1}','1000','${CASH_ID}',1000,0,'EGP'),
           ('${J1}','4000','${REVENUE_ID}',0,1000,'EGP');
    insert into public.journals(id,organization_id,branch_id,journal_number,journal_date,description)
    values ('${J2}','${ORG_ID}','${BRANCH_A}','J-H04-2','2026-12-06','expense');
    insert into public.journal_lines(journal_id,account_code,account_id,debit,credit,currency_code)
    values ('${J2}','5000','${EXP}',300,0,'EGP'),
           ('${J2}','1000','${CASH_ID}',0,300,'EGP');
  `);
  await asUser(db, USER_A);
  await db.exec(`select public.post_journal('${J1}')`);
  await db.exec(`select public.post_journal('${J2}')`);
  const closed = await db.query(`
    select public.close_financial_period_with_closing(
      (select id from public.financial_periods where organization_id='${ORG_ID}' limit 1),'CLOSE_PERIOD') as id`);
  await asSuperuser(db);
  const period = await db.query(`select status,closing_journal_id from public.financial_periods where organization_id='${ORG_ID}'`);
  assert.equal(period.rows[0].status, 'closed');
  assert.ok(period.rows[0].closing_journal_id);
  const lines = await db.query(`
    select jl.account_code,jl.debit,jl.credit from public.journal_lines jl
    where jl.journal_id='${period.rows[0].closing_journal_id}' order by jl.account_code`);
  const byCode = c => lines.rows.find(r => r.account_code === c);
  assert.equal(Number(byCode('4000').debit), 1000, 'revenue closed by debit');
  assert.equal(Number(byCode('5000').credit), 300, 'expense closed by credit');
  assert.equal(Number(byCode('3200').credit), 700, 'net profit to retained earnings');
  // Income statement of the closed period still shows the result (closing
  // journals excluded), and the balance sheet does not double-count profit.
  await asUser(db, USER_A);
  const inc = await db.query(`select account_code,period_debit,period_credit from public.accounting_financial_statement('${BRANCH_A}','2026-12-01','2026-12-10','income_statement')`);
  assert.equal(Number(inc.rows.find(r => r.account_code === '4000').period_credit), 1000);
  assert.equal(Number(inc.rows.find(r => r.account_code === '5000').period_debit), 300);
  const bal = await db.query(`select account_code,closing_credit,is_synthetic from public.accounting_financial_statement('${BRANCH_A}','2026-12-01','2026-12-10','balance_sheet')`);
  assert.equal(bal.rows.some(r => r.account_code === '3999'), false, 'profit already in 3200 must not repeat as 3999');
  assert.equal(Number(bal.rows.find(r => r.account_code === '3200').closing_credit), 700);
  await db.close();
});

test('FIFO: a later dearer receipt does not reprice older layers (ACC-H06 follow-up)', async () => {
  const db = await openDb();
  // seedTaxSalesInvoice stocks 10 units @40 (2026-12-01) with a draft direct
  // sales invoice for 10. Add a second, dearer layer 10 @60 (2026-12-02) and
  // raise the sale to 15 units: FIFO COGS = 10*40 + 5*60 = 700, whereas the
  // old weighted average would charge 15*50 = 750.
  const a = await seedTaxSalesInvoice(db, 'FIFO');
  await asSuperuser(db);
  await db.exec(`
    insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,movement_date,movement_type,quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base)
    values ('${ORG_ID}','${BRANCH_A}','${a.WAREHOUSE}','${a.PRODUCT}','2026-12-02T00:00:00Z','purchase_invoice',10,0,60,'${USER_A}',10,'piece',1);
    update public.document_lines set quantity=15, line_total=1500 where id='${a.LINE}';
    update public.sales_invoice_allocations set quantity=15 where invoice_line_id='${a.LINE}';
  `);
  await asUser(db, USER_A);
  await db.exec(`select private.post_sales_invoice_impl('${a.INVOICE}')`);
  await asSuperuser(db);
  const cogs = await db.query(`
    select jl.debit from public.journal_lines jl
    join public.sales_invoices si on si.journal_id=jl.journal_id
    where si.document_id='${a.INVOICE}' and jl.account_code='5100'`);
  assert.equal(Number(cogs.rows[0].debit), 700, 'FIFO relief must consume the old 40 layer first');
  const layers = await db.query(`
    select coalesce(sum(quantity_remaining),0) as qty, coalesce(sum(quantity_remaining*unit_cost),0) as val
    from public.stock_cost_layers where warehouse_id='${a.WAREHOUSE}' and product_id='${a.PRODUCT}'`);
  assert.equal(Number(layers.rows[0].qty), 5);
  assert.equal(Number(layers.rows[0].val), 300, 'remaining stock is 5 units of the 60 layer');
  const valuation = await db.query(`
    select quantity_on_hand, inventory_value from public.inventory_valuation
    where warehouse_id='${a.WAREHOUSE}' and product_id='${a.PRODUCT}'`);
  assert.equal(Number(valuation.rows[0].quantity_on_hand), 5);
  assert.equal(Number(valuation.rows[0].inventory_value), 300, 'valuation view must read FIFO layers');
  await db.close();
});

test('server report aggregates: journal totals, account ledger, cash flow and inventory balances', async () => {
  const db = await openDb();
  const PRODUCT = randomUUID(); const WAREHOUSE = randomUUID();
  const J_OLD = randomUUID(); const J_NEW = randomUUID(); const J_DRAFT = randomUUID();
  await asSuperuser(db);
  await db.exec(`
    insert into public.permissions(code,description_ar,description_en)
    values ('reports.view','عرض التقارير','View reports'),('accounting.view','عرض المحاسبة','View accounting'),('inventory.view','عرض المخزون','View inventory') on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id,p.id from public.roles r cross join public.permissions p
    where r.code='dbtest_accountant' and p.code in ('reports.view','accounting.view','inventory.view') on conflict do nothing;
    insert into public.units_of_measure(code,name_ar,name_en) values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG_ID}','raw_material','خامة','Raw Material',true) on conflict (organization_id,code) do nothing;
    insert into public.products(id,organization_id,sku,name_ar,name_en,product_kind,base_unit,reorder_level)
    values ('${PRODUCT}','${ORG_ID}','RM-AGG','خامة مجمعة','Aggregated Material','raw_material','piece',10);
    insert into public.warehouses(id,branch_id,code,name_ar,name_en,warehouse_type)
    values ('${WAREHOUSE}','${BRANCH_A}','WH-AGG','مخزن أ','Warehouse A','raw_materials');
    insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,movement_date,movement_type,quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base)
    values ('${ORG_ID}','${BRANCH_A}','${WAREHOUSE}','${PRODUCT}','2026-12-01T00:00:00Z','purchase_invoice',10,0,40,'${USER_A}',10,'piece',1),
           ('${ORG_ID}','${BRANCH_A}','${WAREHOUSE}','${PRODUCT}','2026-12-05T00:00:00Z','sales_delivery',0,3,40,'${USER_A}',3,'piece',1);
    insert into public.journals(id,organization_id,branch_id,journal_number,journal_date,description,status)
    values ('${J_OLD}','${ORG_ID}','${BRANCH_A}','J-AGG-OLD','2026-11-15','old sale','posted'),
           ('${J_NEW}','${ORG_ID}','${BRANCH_A}','J-AGG-NEW','2026-12-09','new sale','posted'),
           ('${J_DRAFT}','${ORG_ID}','${BRANCH_A}','J-AGG-DRAFT','2026-12-10','draft only','draft');
    insert into public.journal_lines(journal_id,account_code,account_id,debit,credit,currency_code)
    values ('${J_OLD}','1000','${CASH_ID}',50,0,'EGP'),('${J_OLD}','4000','${REVENUE_ID}',0,50,'EGP'),
           ('${J_NEW}','1000','${CASH_ID}',100,0,'EGP'),('${J_NEW}','4000','${REVENUE_ID}',0,100,'EGP'),
           ('${J_DRAFT}','1000','${CASH_ID}',999,0,'EGP'),('${J_DRAFT}','4000','${REVENUE_ID}',0,999,'EGP');
  `);
  await asUser(db, USER_A);
  const totals = await db.query(`select * from public.accounting_journal_totals('${BRANCH_A}','2026-12-01','2026-12-31')`);
  assert.equal(Number(totals.rows[0].total_count), 2, 'draft + posted in range');
  assert.equal(Number(totals.rows[0].posted_count), 1);
  assert.equal(Number(totals.rows[0].total_debit), 100, 'draft lines must not enter totals');
  assert.equal(Number(totals.rows[0].total_credit), 100);
  const ledger = await db.query(`select * from public.accounting_account_ledger('${BRANCH_A}','${CASH_ID}','2026-12-01','2026-12-31')`);
  assert.equal(ledger.rows.length, 1, 'only the December posted cash line');
  assert.equal(ledger.rows[0].journal_number, 'J-AGG-NEW');
  assert.equal(Number(ledger.rows[0].opening_balance), 50, 'November movement is the opening balance');
  const flow = await db.query(`select * from public.accounting_cash_account_flow('${BRANCH_A}','2026-12-01','2026-12-31')`);
  const cash = flow.rows.find(r => r.account_code === '1000');
  assert.equal(Number(cash.opening_balance), 50);
  assert.equal(Number(cash.cash_inflow), 100);
  assert.equal(Number(cash.cash_outflow), 0);
  assert.equal(Number(cash.closing_balance), 150);
  const balances = await db.query(`select * from public.inventory_branch_balances('${BRANCH_A}','2026-12-31T23:59:59Z'::timestamptz)`);
  assert.equal(balances.rows.length, 1);
  assert.equal(Number(balances.rows[0].quantity_on_hand), 7);
  assert.equal(Number(balances.rows[0].inventory_value), 280);
  assert.equal(Number(balances.rows[0].reorder_level), 10);
  await asUser(db, USER_B);
  await expectReject(
    () => db.query(`select * from public.accounting_account_ledger('${BRANCH_A}','${CASH_ID}','2026-12-01','2026-12-31')`),
    'branch B user must not read branch A ledger (RLS hides branch A, so it reports not found)',
    'P0002',
  );
  await db.close();
});

test('dashboard server aggregates match the previous client aggregation semantics', async () => {
  const db = await openDb();
  const AR = randomUUID(); const AP = randomUUID(); const EXP = randomUUID(); const COGS = randomUUID(); const BANK = randomUUID();
  const CUSTOMER = randomUUID(); const SUPPLIER = randomUUID(); const SUB = randomUUID();
  const PRODUCT = randomUUID(); const WAREHOUSE = randomUUID(); const CASH_BOX = randomUUID();
  const SI = randomUUID(); const PI = randomUUID(); const SR = randomUUID(); const PR = randomUUID(); const SRD = randomUUID();
  const CD_REC = randomUUID(); const CD_PAY = randomUUID(); const CD_REF = randomUUID();
  const J_SALE = randomUUID(); const J_CASH_IN = randomUUID(); const J_CASH_OUT = randomUUID(); const J_NOV = randomUUID(); const J_MANUAL = randomUUID(); const J_LINKED = randomUUID(); const J_MAN_C = randomUUID(); const J_MAN_P = randomUUID(); const MISC = randomUUID();
  const PO_DEC = randomUUID(); const PO_NOV = randomUUID(); const JOB_DEC = randomUUID(); const JOB_NOV = randomUUID();
  const WIP = randomUUID(); const FG_ACCT = randomUUID();
  const PRC_DEC = randomUUID(); const PRC_NOV = randomUUID(); const SJRC_DEC = randomUUID(); const SJRC_NOV = randomUUID();
  await asSuperuser(db);
  await db.exec(`
    insert into public.permissions(code,description_ar,description_en)
    values ('subcontracting.manage','إدارة التصنيع لدى الغير','Manage subcontracting') on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id,p.id from public.roles r cross join public.permissions p
    where r.code='dbtest_accountant' and p.code='subcontracting.manage' on conflict do nothing;
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${AR}','${ORG_ID}','1200','عملاء','AR','asset','debit'),
           ('${AP}','${ORG_ID}','2100','موردون','AP','liability','credit'),
           ('${EXP}','${ORG_ID}','5000','مصروفات','Expenses','expense','debit'),
           ('${COGS}','${ORG_ID}','5100','تكلفة مبيعات','COGS','cost_of_sales','debit'),
           ('${BANK}','${ORG_ID}','1010','بنك','Bank','asset','debit'),
           ('${WIP}','${ORG_ID}','1310','تحت التشغيل','WIP','asset','debit'),
           ('${FG_ACCT}','${ORG_ID}','1320','مخزون إنتاج تام','Finished Goods','asset','debit'),
           ('${MISC}','${ORG_ID}','5990','متنوع','Miscellaneous','expense','debit');
    insert into public.financial_periods(organization_id,period_code,start_date,end_date,status)
    values ('${ORG_ID}','DBTEST-2026-11','2026-11-01','2026-11-30','open');
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind,credit_limit)
    values ('${CUSTOMER}','${ORG_ID}','C-DASH','عميل لوحة','Dash Customer','customer',0),
           ('${SUPPLIER}','${ORG_ID}','S-DASH','مورد لوحة','Dash Supplier','supplier',0),
           ('${SUB}','${ORG_ID}','SUB-DASH','مصنع لوحة','Dash Subcontractor','subcontractor',0);
    insert into public.units_of_measure(code,name_ar,name_en) values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG_ID}','finished_good','منتج تام','Finished Good',true) on conflict (organization_id,code) do nothing;
    insert into public.products(id,organization_id,sku,name_ar,name_en,product_kind,base_unit)
    values ('${PRODUCT}','${ORG_ID}','FG-DASH','منتج لوحة','Dash Product','finished_good','piece');
    insert into public.warehouses(id,branch_id,code,name_ar,name_en,warehouse_type)
    values ('${WAREHOUSE}','${BRANCH_A}','WH-DASH','مخزن لوحة','Dash Warehouse','finished_goods');
    insert into public.cash_boxes(id,branch_id,account_code,name_ar,name_en,currency_code,gl_account_id)
    values ('${CASH_BOX}','${BRANCH_A}','CASH-DASH','خزينة لوحة','Dash Cash','EGP','${CASH_ID}');
    insert into public.currencies(code,name_ar,name_en) values ('USD','دولار أمريكي','US Dollar') on conflict do nothing;
    insert into public.documents(id,organization_id,branch_id,document_type,document_number,document_date,due_date,party_id,currency_code,exchange_rate,status,header_discount_amount,tax_amount)
    values ('${SI}','${ORG_ID}','${BRANCH_A}','sales_invoice','SI-DASH-1','2026-12-05','2026-12-20','${CUSTOMER}','EGP',1,'posted',20,70),
           ('${PI}','${ORG_ID}','${BRANCH_A}','purchase_invoice','PI-DASH-1','2026-12-06','2026-12-25','${SUPPLIER}','USD',2,'posted',10,0);
    insert into public.document_lines(document_id,product_id,quantity,unit_price,discount_amount,line_total)
    values ('${SI}','${PRODUCT}',2,475,0,950),
           ('${PI}','${PRODUCT}',3,100,0,220);
    insert into public.journals(id,organization_id,branch_id,journal_number,journal_date,description,status)
    values ('${J_SALE}','${ORG_ID}','${BRANCH_A}','J-DASH-SALE','2026-12-05','sale','posted'),
           ('${J_CASH_IN}','${ORG_ID}','${BRANCH_A}','J-DASH-IN','2026-12-09','cash in','posted'),
           ('${J_CASH_OUT}','${ORG_ID}','${BRANCH_A}','J-DASH-OUT','2026-12-10','cash out','posted'),
           ('${J_NOV}','${ORG_ID}','${BRANCH_A}','J-DASH-NOV','2026-11-15','nov bank','posted'),
           ('${J_MANUAL}','${ORG_ID}','${BRANCH_A}','J-DASH-MAN','2026-12-15','manual party','posted'),
           ('${J_LINKED}','${ORG_ID}','${BRANCH_A}','J-DASH-LINK','2026-12-16','linked party','posted'),
           ('${J_MAN_C}','${ORG_ID}','${BRANCH_A}','J-DASH-MANC','2026-12-17','manual customer settlement','posted'),
           ('${J_MAN_P}','${ORG_ID}','${BRANCH_A}','J-DASH-MANP','2026-12-18','manual supplier settlement','posted');
    insert into public.journal_lines(journal_id,account_code,account_id,debit,credit,currency_code,party_id)
    values ('${J_SALE}','1200','${AR}',930,0,'EGP','${CUSTOMER}'),
           ('${J_SALE}','4000','${REVENUE_ID}',0,1000,'EGP',null),
           ('${J_SALE}','5000','${EXP}',70,0,'EGP',null),
           ('${J_CASH_IN}','1000','${CASH_ID}',300,0,'EGP',null),
           ('${J_CASH_IN}','4000','${REVENUE_ID}',0,300,'EGP',null),
           ('${J_CASH_OUT}','5000','${EXP}',40,0,'EGP',null),
           ('${J_CASH_OUT}','1000','${CASH_ID}',0,40,'EGP',null),
           ('${J_NOV}','1010','${BANK}',100,0,'EGP',null),
           ('${J_NOV}','4000','${REVENUE_ID}',0,100,'EGP',null),
           ('${J_MANUAL}','1200','${AR}',20,0,'EGP','${CUSTOMER}'),
           ('${J_MANUAL}','4000','${REVENUE_ID}',0,20,'EGP',null),
           ('${J_LINKED}','1200','${AR}',999,0,'EGP','${CUSTOMER}'),
           ('${J_LINKED}','4000','${REVENUE_ID}',0,999,'EGP',null),
           ('${J_MAN_C}','1200','${AR}',0,100,'EGP','${CUSTOMER}'),
           ('${J_MAN_C}','5990','${MISC}',100,0,'EGP',null),
           ('${J_MAN_P}','2100','${AP}',60,0,'EGP','${SUPPLIER}'),
           ('${J_MAN_P}','5990','${MISC}',0,60,'EGP',null);
    insert into public.sales_invoices(document_id,journal_id,posted_at) values ('${SI}','${J_SALE}',now());
    insert into public.purchase_invoices(document_id,warehouse_id) values ('${PI}','${WAREHOUSE}');
    insert into public.sales_returns(id,organization_id,branch_id,party_id,sales_invoice_document_id,warehouse_id,return_number,return_date,currency_code,exchange_rate,total_amount,status)
    values ('${SR}','${ORG_ID}','${BRANCH_A}','${CUSTOMER}','${SI}','${WAREHOUSE}','SR-DASH-1','2026-12-07','EGP',1,100,'posted');
    insert into public.purchase_returns(id,organization_id,branch_id,party_id,purchase_invoice_document_id,warehouse_id,return_number,return_date,currency_code,exchange_rate,total_amount,status)
    values ('${PR}','${ORG_ID}','${BRANCH_A}','${SUPPLIER}','${PI}','${WAREHOUSE}','PR-DASH-1','2026-12-08','USD',2,30,'posted');
    -- Draft return: must NOT reduce outstanding anywhere (20261214120000).
    insert into public.sales_returns(id,organization_id,branch_id,party_id,sales_invoice_document_id,warehouse_id,return_number,return_date,currency_code,exchange_rate,total_amount,status)
    values ('${SRD}','${ORG_ID}','${BRANCH_A}','${CUSTOMER}','${SI}','${WAREHOUSE}','SR-DASH-DRAFT','2026-12-08','EGP',1,50,'draft');
    insert into public.cash_documents(id,organization_id,branch_id,document_type,document_number,document_date,payment_method,cash_box_id,party_id,currency_code,exchange_rate,amount,status,journal_id)
    values ('${CD_REC}','${ORG_ID}','${BRANCH_A}','receipt','REC-DASH-1','2026-12-09','cash','${CASH_BOX}','${CUSTOMER}','EGP',1,200,'posted','${J_LINKED}'),
           ('${CD_PAY}','${ORG_ID}','${BRANCH_A}','payment','PAY-DASH-1','2026-12-10','cash','${CASH_BOX}','${SUPPLIER}','EGP',1,100,'posted',null),
           ('${CD_REF}','${ORG_ID}','${BRANCH_A}','customer_refund','REF-DASH-1','2026-12-11','cash','${CASH_BOX}','${CUSTOMER}','EGP',1,25,'posted',null);
    insert into public.cash_document_allocations(cash_document_id,invoice_document_id,allocated_amount)
    values ('${CD_REC}','${SI}',150), ('${CD_PAY}','${PI}',80);
    insert into public.cash_document_return_allocations(cash_document_id,sales_return_id,allocated_amount)
    values ('${CD_REF}','${SR}',25);
    insert into public.production_orders(id,organization_id,branch_id,order_number,product_id,planned_quantity,status,created_at)
    values ('${PO_DEC}','${ORG_ID}','${BRANCH_A}','PO-DASH-DEC','${PRODUCT}',10,'released','2026-12-01T00:00:00Z'),
           ('${PO_NOV}','${ORG_ID}','${BRANCH_A}','PO-DASH-NOV','${PRODUCT}',99,'released','2026-11-01T00:00:00Z');
    insert into public.production_receipts(id,production_order_id,product_id,warehouse_id,receipt_date,received_quantity,accepted_quantity,rejected_quantity,unit_cost)
    values ('${PRC_DEC}','${PO_DEC}','${PRODUCT}','${WAREHOUSE}','2026-12-10',8,8,0,50),
           ('${PRC_NOV}','${PO_NOV}','${PRODUCT}','${WAREHOUSE}','2026-12-11',77,77,0,50);
    insert into public.subcontract_jobs(id,organization_id,branch_id,job_number,subcontractor_id,product_id,planned_quantity,status,created_at)
    values ('${JOB_DEC}','${ORG_ID}','${BRANCH_A}','JOB-DASH-DEC','${SUB}','${PRODUCT}',20,'in_progress','2026-12-01T00:00:00Z'),
           ('${JOB_NOV}','${ORG_ID}','${BRANCH_A}','JOB-DASH-NOV','${SUB}','${PRODUCT}',88,'in_progress','2026-11-01T00:00:00Z');
    insert into public.subcontract_job_receipts(id,subcontract_job_id,product_id,warehouse_id,receipt_date,received_quantity,accepted_quantity,rejected_quantity,unit_cost)
    values ('${SJRC_DEC}','${JOB_DEC}','${PRODUCT}','${WAREHOUSE}','2026-12-12',15,15,0,10),
           ('${SJRC_NOV}','${JOB_NOV}','${PRODUCT}','${WAREHOUSE}','2026-12-13',66,66,0,10);
  `);
  // Manufacturing movement triggers authorize against auth.uid(); keep the
  // superuser role for the direct inserts but present USER_A as the actor.
  await db.exec(`select set_config('request.jwt.claim.sub', '${USER_A}', false)`);
  await db.exec(`
    insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,movement_date,movement_type,quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base,production_order_id,production_receipt_id,subcontract_job_id,subcontract_job_receipt_id,source_document_id)
    values ('${ORG_ID}','${BRANCH_A}','${WAREHOUSE}','${PRODUCT}','2026-12-10T00:00:00Z','production_receipt',8,0,50,'${USER_A}',8,'piece',1,'${PO_DEC}','${PRC_DEC}',null,null,null),
           ('${ORG_ID}','${BRANCH_A}','${WAREHOUSE}','${PRODUCT}','2026-12-12T00:00:00Z','subcontract_receipt',15,0,10,'${USER_A}',15,'piece',1,null,null,'${JOB_DEC}','${SJRC_DEC}',null),
           ('${ORG_ID}','${BRANCH_A}','${WAREHOUSE}','${PRODUCT}','2026-12-10T00:00:00Z','purchase_invoice',3,0,70,'${USER_A}',3,'piece',1,null,null,null,null,'${PI}'),
           ('${ORG_ID}','${BRANCH_A}','${WAREHOUSE}','${PRODUCT}','2026-11-10T00:00:00Z','production_receipt',8,0,50,'${USER_A}',8,'piece',1,'${PO_NOV}','${PRC_NOV}',null,null,null);
  `);
  await asUser(db, USER_A);
  const balances = await db.query(`select * from public.party_balances('${ORG_ID}','2026-12-31')`);
  const balanceByParty = Object.fromEntries(balances.rows.map(r => [r.party_id, Number(r.balance)]));
  assert.equal(balanceByParty[CUSTOMER], 645, 'customer: 1000 (950 lines -20 header +70 tax) -200 -100 +25 +20 manual debit -100 manual credit settlement, linked 999 excluded');
  assert.equal(balanceByParty[SUPPLIER], -200, 'supplier: -420 +100 +60 return +60 manual debit settlement');
  const outstanding = await db.query(`select * from public.dashboard_invoice_outstanding('${BRANCH_A}','2026-12-31')`);
  const si = outstanding.rows.find(r => r.invoice_id === SI); const pi = outstanding.rows.find(r => r.invoice_id === PI);
  assert.equal(Number(si.invoice_total), 1000, 'net total includes tax_amount (dormant-zero on live data)');
  assert.equal(Number(si.remaining), 695, 'draft return SRD (50) must not reduce outstanding; manual FIFO pool 80 (100 credit - 20 debit) applies to SI');
  assert.equal(Number(si.paid_amount), 230, 'paid includes the 80 manual-journal FIFO settlement');
  assert.equal(Number(si.returned_amount), 100); assert.equal(Number(si.refunded_amount), 25);
  const settlement = await db.query(`select * from public.invoice_settlement_status where invoice_document_id='${SI}'`);
  assert.equal(settlement.rows.length, 1);
  assert.equal(Number(settlement.rows[0].invoice_total), 1000, 'settlement view uses the same unified net total');
  assert.equal(Number(settlement.rows[0].paid_amount), 230);
  assert.equal(Number(settlement.rows[0].journal_settled_amount), 80, 'settlement view exposes the manual FIFO portion separately');
  assert.equal(Number(settlement.rows[0].returned_amount), 100);
  assert.equal(Number(settlement.rows[0].outstanding_amount), 695, 'settlement view adds posted refunds back and nets manual settlements like the dashboard function');
  assert.equal(settlement.rows[0].payment_status, 'partial');
  // Helper is definer-only (no direct EXECUTE for authenticated users):
  // assert its values as superuser — SI 80 EGP, PI 60 base / rate 2 = 30.
  await asSuperuser(db);
  assert.equal(Number((await db.query(`select private.invoice_manual_settlement_amount('${SI}') as amt`)).rows[0].amt), 80, 'manual FIFO helper matches the settlement view allocation');
  assert.equal(Number((await db.query(`select private.invoice_manual_settlement_amount('${PI}') as amt`)).rows[0].amt), 30, 'manual FIFO helper converts base pool 60 at PI rate 2');
  await asUser(db, USER_A);
  await expectReject(
    () => db.exec(`select private.create_cash_document_draft_impl('${ORG_ID}','${BRANCH_A}','receipt','REC-MANUAL-OVER','2026-12-20','${CUSTOMER}','cash','${CASH_BOX}',null,'EGP',1,700,null,null,'[{"invoice_document_id":"${SI}","allocated_amount":700}]'::jsonb)`),
    'draft allocation must not exceed outstanding after manual FIFO settlement (695)',
    '23514',
  );
  // Exactly at the post-FIFO outstanding (695) must be accepted.
  const exactDraftId = (await db.query(`select private.create_cash_document_draft_impl('${ORG_ID}','${BRANCH_A}','receipt','REC-MANUAL-EXACT','2026-12-20','${CUSTOMER}','cash','${CASH_BOX}',null,'EGP',1,695,null,null,'[{"invoice_document_id":"${SI}","allocated_amount":695}]'::jsonb)`)).rows[0].create_cash_document_draft_impl;
  assert.ok(exactDraftId, 'draft allocation exactly at the post-FIFO outstanding must be accepted');
  // Posting-time validator must reject the same over-allocation (700)
  // when a voucher reaches it with allocations already attached.
  const badVoucher = randomUUID();
  await asSuperuser(db);
  await db.exec(`
    insert into public.cash_documents(id,organization_id,branch_id,document_type,document_number,document_date,payment_method,cash_box_id,party_id,currency_code,exchange_rate,amount,status)
    values ('${badVoucher}','${ORG_ID}','${BRANCH_A}','receipt','REC-MANUAL-BAD','2026-12-20','cash','${CASH_BOX}','${CUSTOMER}','EGP',1,700,'approved');
    insert into public.cash_document_allocations(cash_document_id,invoice_document_id,allocated_amount)
    values ('${badVoucher}','${SI}',700);
  `);
  await asUser(db, USER_A);
  await expectReject(
    () => db.exec(`select private.validate_cash_document_allocations_impl('${badVoucher}')`),
    'posting validator must reject allocations above outstanding after manual FIFO settlement',
    '23514',
  );
  assert.equal(si.document_number, 'SI-DASH-1'); assert.equal(si.currency_code, 'EGP');
  assert.equal(Number(pi.invoice_total), 210); assert.equal(Number(pi.remaining), 70, 'manual debit pool 60 base = 30 USD at rate 2 applies FIFO to PI'); assert.equal(Number(pi.paid_amount), 110); assert.equal(Number(pi.exchange_rate), 2);
  const finance = await db.query(`select * from public.dashboard_finance_summary('${BRANCH_A}','2026-12-01','2026-12-31')`);
  const egp = finance.rows.find(r => r.row_kind === 'currency' && r.currency_code === 'EGP');
  const usd = finance.rows.find(r => r.row_kind === 'currency' && r.currency_code === 'USD');
  assert.equal(Number(egp.sales_amount), 930); assert.equal(Number(egp.sales_returns), 100);
  assert.equal(Number(usd.purchase_amount), 210); assert.equal(Number(usd.purchase_returns), 30);
  const month = finance.rows.find(r => r.row_kind === 'month' && r.month_key === '2026-12');
  assert.equal(Number(month.sales_amount), 930); assert.equal(Number(month.purchase_amount), 420);
  assert.equal(Number(month.sales_returns), 100); assert.equal(Number(month.purchase_returns), 60);
  const party = finance.rows.find(r => r.row_kind === 'party' && r.ref_id === CUSTOMER);
  assert.equal(Number(party.total_amount), 930);
  const pq = finance.rows.find(r => r.row_kind === 'product_qty' && r.ref_id === PRODUCT);
  assert.equal(Number(pq.quantity), 2);
  const counts = finance.rows.find(r => r.row_kind === 'counts');
  assert.equal(Number(counts.sales_count), 1); assert.equal(Number(counts.purchase_count), 1);
  const totals = await db.query(`select * from public.dashboard_journal_account_totals('${BRANCH_A}','2026-12-01','2026-12-31')`);
  const byCode = Object.fromEntries(totals.rows.map(r => [r.account_code, r]));
  assert.equal(Number(byCode['4000'].period_credit), 2319, 'December revenue includes manual and linked journals');
  assert.equal(Number(byCode['5000'].period_debit), 110);
  assert.equal(Number(byCode['1000'].period_debit), 300); assert.equal(Number(byCode['1000'].period_credit), 40);
  assert.equal(byCode['1010'], undefined, 'November bank journal stays out of the December totals');
  const monthly = await db.query(`select * from public.dashboard_cash_monthly('${BRANCH_A}','2026-12-31',array['${CASH_ID}']::uuid[],array['${BANK}']::uuid[])`);
  assert.deepEqual(monthly.rows.map(r => [r.month_key, Number(r.cash_net), Number(r.bank_net)]), [['2026-11', 0, 100], ['2026-12', 260, 0]]);
  const prod = await db.query(`select * from public.dashboard_production_summary('${BRANCH_A}','2026-12-01','2026-12-31')`);
  const prodByKind = Object.fromEntries(prod.rows.map(r => [r.row_kind, r]));
  assert.equal(Number(prodByKind.production.planned_quantity), 10); assert.equal(Number(prodByKind.production.accepted_quantity), 8);
  assert.equal(Number(prodByKind.subcontract.planned_quantity), 20); assert.equal(Number(prodByKind.subcontract.accepted_quantity), 15);
  const moves = await db.query(`select * from public.dashboard_stock_movement_summary('${BRANCH_A}','2026-12-01','2026-12-31')`);
  const moveByType = Object.fromEntries(moves.rows.map(r => [r.movement_type, r]));
  assert.equal(Number(moveByType.production_receipt.total_value), 400); assert.equal(Number(moveByType.production_receipt.movement_count), 1);
  assert.equal(Number(moveByType.subcontract_receipt.total_value), 150);
  assert.equal(Number(moveByType.purchase_invoice.total_value), 210);
  await asUser(db, USER_B);
  await expectReject(
    () => db.query(`select * from public.dashboard_journal_account_totals('${BRANCH_A}','2026-12-01','2026-12-31')`),
    'branch B user must not read branch A journal totals (RLS hides branch A, so it reports not found)',
    'P0002',
  );
  await expectReject(
    () => db.query(`select * from public.dashboard_finance_summary('${BRANCH_A}','2026-12-01','2026-12-31')`),
    'branch B user must not read branch A finance summary (RLS hides branch A, so it reports not found)',
    'P0002',
  );
  await db.close();
});

test('production receipt and plan edit are guarded by the sold/consumed quantity', async () => {
  const db = await openDb();
  const FG = randomUUID(); const ORDER = randomUUID();
  const WH_FG = randomUUID();
  const ACCT = Object.fromEntries(['1310', '1320', '7300'].map(c => [c, randomUUID()]));
  await asSuperuser(db);
  await db.exec(`
    update public.financial_periods set end_date = '2027-12-31' where organization_id = '${ORG_ID}';
    insert into public.units_of_measure(code,name_ar,name_en) values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG_ID}','finished_good','منتج تام','Finished Good',true) on conflict (organization_id,code) do nothing;
    insert into public.permissions(code,description_ar,description_en)
    values ('production.manage','إدارة الإنتاج','Manage production'),('inventory.move','حركة المخزون','Move inventory'),('accounting.journal.post','ترحيل القيود','Post journals') on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id,p.id from public.roles r cross join public.permissions p
    where r.code='dbtest_accountant' and p.code in ('production.manage','inventory.move','accounting.journal.post') on conflict do nothing;
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${ACCT['1310']}','${ORG_ID}','1310','تحت التشغيل','WIP','asset','debit'),
           ('${ACCT['1320']}','${ORG_ID}','1320','مخزون إنتاج تام','FG','asset','debit'),
           ('${ACCT['7300']}','${ORG_ID}','7300','هالك تصنيع','Scrap','cost_of_sales','debit');
    insert into public.products(id,organization_id,sku,name_ar,product_kind,base_unit)
    values ('${FG}','${ORG_ID}','FG-EDIT','منتج','finished_good','piece');
    insert into public.warehouses(id,branch_id,code,name_ar,name_en,warehouse_type)
    values ('${WH_FG}','${BRANCH_A}','WH-EDIT','مخزن تام','Finished','finished_goods');
    insert into public.production_orders(id,organization_id,branch_id,order_number,product_id,planned_quantity,status)
    values ('${ORDER}','${ORG_ID}','${BRANCH_A}','PO-EDIT-1','${FG}',10,'ready_to_receive');
  `);
  await asUser(db, USER_A);
  const receipt = await db.query(`select private.receive_production_output_impl('${ORDER}','${WH_FG}',10,8,2,'2026-12-10','test receipt') as id`);
  const receiptId = receipt.rows[0].id;
  await asSuperuser(db);
  // Sell 6 of the 8 accepted units: consumed (sold) = 6, on-hand layer = 2.
  await db.exec(`
    insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,movement_date,movement_type,quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base)
    values ('${ORG_ID}','${BRANCH_A}','${WH_FG}','${FG}','2026-12-11T00:00:00Z','sales_delivery',0,6,0,'${USER_A}',6,'piece',1);
  `);
  await asUser(db, USER_A);
  await expectReject(
    () => db.exec(`select public.edit_production_receipt('${receiptId}',7,5,2,'خفض المقبول بعد البيع')`),
    'accepted below the sold quantity must be rejected with the Arabic guard',
    'P0001',
  );
  await expectReject(
    () => db.exec(`select public.edit_production_order_plan('${ORDER}',5,'خفض المخطط بعد الاستلام')`),
    'plan below the received quantity must be rejected',
    'P0001',
  );
  // Accepted 8 -> 7 stays above the sold 6: movement and layer shrink by 1.
  await db.exec(`select public.edit_production_receipt('${receiptId}',9,7,2,'تصحيح كمية الدفعة')`);
  await asSuperuser(db);
  const r = await db.query(`select received_quantity,accepted_quantity,rejected_quantity from public.production_receipts where id='${receiptId}'`);
  assert.equal(Number(r.rows[0].accepted_quantity), 7);
  assert.equal(Number(r.rows[0].received_quantity), 9);
  const m = await db.query(`
    select quantity_in from public.stock_movements where production_receipt_id='${receiptId}'`);
  assert.equal(Number(m.rows[0].quantity_in), 7, 'receipt movement must shrink by the accepted delta');
  const layer = await db.query(`
    select quantity_remaining from public.stock_cost_layers
    where source_movement_id in (select id from public.stock_movements where production_receipt_id='${receiptId}')`);
  assert.equal(Number(layer.rows[0].quantity_remaining), 1, 'layer remaining = on-hand 2 - delta 1');
  const ord = await db.query(`select status,produced_quantity from public.production_orders where id='${ORDER}'`);
  assert.equal(ord.rows[0].status, 'ready_to_receive');
  assert.equal(Number(ord.rows[0].produced_quantity), 7);
  // Plan 10 -> 9 now equals the received total: order completes.
  await asUser(db, USER_A);
  await db.exec(`select public.edit_production_order_plan('${ORDER}',9,'مطابقة المخطط للمستلم')`);
  await asSuperuser(db);
  const ord2 = await db.query(`select planned_quantity,status from public.production_orders where id='${ORDER}'`);
  assert.equal(Number(ord2.rows[0].planned_quantity), 9);
  assert.equal(ord2.rows[0].status, 'completed');
  await db.close();
});

test('subcontract receipt/plan and external operation plan edits are guarded by linked quantities', async () => {
  const db = await openDb();
  const FG = randomUUID(); const JOB = randomUUID(); const ORDER = randomUUID(); const OP = randomUUID();
  const SUB = randomUUID(); const WH_FG = randomUUID();
  await asSuperuser(db);
  await db.exec(`
    update public.financial_periods set end_date = '2027-12-31' where organization_id = '${ORG_ID}';
    insert into public.units_of_measure(code,name_ar,name_en) values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG_ID}','finished_good','منتج تام','Finished Good',true) on conflict (organization_id,code) do nothing;
    insert into public.permissions(code,description_ar,description_en)
    values ('subcontracting.manage','إدارة التعهيد','Manage subcontracting'),('production.manage','إدارة الإنتاج','Manage production'),('inventory.move','حركة المخزون','Move inventory'),('accounting.journal.post','ترحيل القيود','Post journals') on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id,p.id from public.roles r cross join public.permissions p
    where r.code='dbtest_accountant' and p.code in ('subcontracting.manage','production.manage','inventory.move','accounting.journal.post') on conflict do nothing;
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind)
    values ('${SUB}','${ORG_ID}','SUB-EDIT','متعهد','Subcontractor','subcontractor');
    insert into public.products(id,organization_id,sku,name_ar,product_kind,base_unit)
    values ('${FG}','${ORG_ID}','FG-SUBEDIT','منتج','finished_good','piece');
    insert into public.warehouses(id,branch_id,code,name_ar,name_en,warehouse_type)
    values ('${WH_FG}','${BRANCH_A}','WH-SUBEDIT','مخزن تام','Finished','finished_goods');
    insert into public.subcontract_jobs(id,organization_id,branch_id,job_number,subcontractor_id,product_id,planned_quantity,status)
    values ('${JOB}','${ORG_ID}','${BRANCH_A}','JOB-EDIT-1','${SUB}','${FG}',10,'ready_to_receive');
    insert into public.production_orders(id,organization_id,branch_id,order_number,product_id,planned_quantity,status)
    values ('${ORDER}','${ORG_ID}','${BRANCH_A}','PO-EXT-1','${FG}',10,'released');
    insert into public.production_operations(id,production_order_id,operation_type,operation_code,name_ar,sequence_no,planned_quantity,completed_quantity,rejected_quantity,sent_quantity,status)
    values ('${OP}','${ORDER}','external','EXT-1','خدمة خارجية',1,10,4,1,6,'in_progress');
  `);
  await asUser(db, USER_A);
  const receipt = await db.query(`select private.receive_subcontract_output_impl('${JOB}','${WH_FG}',10,8,2,'2026-12-10','test receipt') as id`);
  const receiptId = receipt.rows[0].id;
  await asSuperuser(db);
  // Sell 6 of the 8 accepted units from the receipt layer.
  await db.exec(`
    insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,movement_date,movement_type,quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base)
    values ('${ORG_ID}','${BRANCH_A}','${WH_FG}','${FG}','2026-12-11T00:00:00Z','sales_delivery',0,6,0,'${USER_A}',6,'piece',1);
  `);
  await asUser(db, USER_A);
  await expectReject(
    () => db.exec(`select public.edit_subcontract_receipt('${receiptId}',7,5,2,'خفض المقبول بعد البيع')`),
    'accepted below the sold quantity must be rejected',
    'P0001',
  );
  await expectReject(
    () => db.exec(`select public.edit_subcontract_job_plan('${JOB}',5,'خفض المخطط بعد الاستلام')`),
    'plan below the received quantity must be rejected',
    'P0001',
  );
  await expectReject(
    () => db.exec(`select public.edit_external_operation_plan('${OP}',5,'خفض خطة الخدمة الخارجية')`),
    'external plan below the dispatched quantity must be rejected',
    'P0001',
  );
  await db.exec(`select public.edit_subcontract_receipt('${receiptId}',9,7,2,'تصحيح كمية الدفعة')`);
  await db.exec(`select public.edit_external_operation_plan('${OP}',6,'مطابقة الخطة للكمية المرسلة')`);
  await asSuperuser(db);
  const r = await db.query(`select accepted_quantity,received_quantity from public.subcontract_job_receipts where id='${receiptId}'`);
  assert.equal(Number(r.rows[0].accepted_quantity), 7);
  assert.equal(Number(r.rows[0].received_quantity), 9);
  const op = await db.query(`select planned_quantity from public.production_operations where id='${OP}'`);
  assert.equal(Number(op.rows[0].planned_quantity), 6, 'plan equal to the dispatched quantity is accepted');
  await db.close();
});

test('posted purchase invoice party/warehouse edit moves dimensions and refuses consumed stock', async () => {
  const db = await openDb();
  const PARTY_A = randomUUID(); const PARTY_B = randomUUID();
  const PRODUCT = randomUUID(); const LINE = randomUUID(); const INVOICE = randomUUID(); const JOURNAL = randomUUID();
  const WH_A = randomUUID(); const WH_B = randomUUID();
  const ACCT = Object.fromEntries(['2100', '1300'].map(code => [code, randomUUID()]));
  await asSuperuser(db);
  await db.exec(`
    update public.financial_periods set end_date = '2027-12-31' where organization_id = '${ORG_ID}';
    insert into public.units_of_measure(code,name_ar,name_en) values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG_ID}','raw_material','خامة','Raw Material',true) on conflict (organization_id,code) do nothing;
    insert into public.permissions(code,description_ar,description_en)
    values ('purchases.post','ترحيل المشتريات','Post purchases'),('accounting.journal.create','إنشاء القيود','Create journals'),('accounting.journal.post','ترحيل القيود','Post journals') on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id,p.id from public.roles r cross join public.permissions p
    where r.code='dbtest_accountant' and p.code in ('purchases.post','accounting.journal.create','accounting.journal.post') on conflict do nothing;
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind)
    values ('${PARTY_A}','${ORG_ID}','SUP-PW-A','مورد أ','Supplier A','supplier'),
           ('${PARTY_B}','${ORG_ID}','SUP-PW-B','مورد ب','Supplier B','supplier');
    insert into public.products(id,organization_id,sku,name_ar,product_kind,base_unit)
    values ('${PRODUCT}','${ORG_ID}','RM-PW','خامة','raw_material','piece');
    insert into public.warehouses(id,branch_id,code,name_ar,name_en,warehouse_type)
    values ('${WH_A}','${BRANCH_A}','WH-PW-A','مخزن أ','Warehouse A','raw_materials'),
           ('${WH_B}','${BRANCH_A}','WH-PW-B','مخزن ب','Warehouse B','raw_materials');
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${ACCT['2100']}','${ORG_ID}','2100','موردون','AP','liability','credit'),
           ('${ACCT['1300']}','${ORG_ID}','1300','مخزون خامات','Raw Inventory','asset','debit');
    insert into public.documents(id,organization_id,branch_id,document_type,document_number,document_date,party_id,currency_code,exchange_rate,status)
    values ('${INVOICE}','${ORG_ID}','${BRANCH_A}','purchase_invoice','PI-PW-1','2026-12-05','${PARTY_A}','EGP',1,'posted');
    insert into public.document_lines(id,document_id,product_id,quantity,unit_price,discount_amount,line_total,received_quantity,accepted_quantity,rejected_quantity,unit_code,conversion_to_base)
    values ('${LINE}','${INVOICE}','${PRODUCT}',10,100,0,1000,10,10,0,'piece',1);
    insert into public.journals(id,organization_id,branch_id,journal_number,journal_date,description,status)
    values ('${JOURNAL}','${ORG_ID}','${BRANCH_A}','PI-JV-PI-PW-1','2026-12-05','Supplier invoice','posted');
    insert into public.journal_lines(journal_id,account_code,account_id,debit,credit,currency_code,exchange_rate,description,party_id)
    values ('${JOURNAL}','1300','${ACCT['1300']}',1000,0,'EGP',1,'Inventory','${PARTY_A}'),
           ('${JOURNAL}','2100','${ACCT['2100']}',0,1000,'EGP',1,'Accounts payable','${PARTY_A}');
    insert into public.purchase_invoices(document_id,purchase_order_id,warehouse_id,journal_id,posted_at)
    values ('${INVOICE}',null,'${WH_A}','${JOURNAL}',now());
    insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,movement_date,movement_type,quantity_in,quantity_out,unit_cost,source_document_id,created_by,entered_quantity,unit_code,conversion_to_base,journal_id)
    values ('${ORG_ID}','${BRANCH_A}','${WH_A}','${PRODUCT}','2026-12-05T00:00:00Z','purchase_invoice',10,0,100,'${INVOICE}','${USER_A}',10,'piece',1,'${JOURNAL}');
  `);
  await asUser(db, USER_A);
  // Part of the received quantity was consumed: the warehouse move must be
  // refused, then the party-only correction still succeeds.
  await asSuperuser(db);
  await db.exec(`
    insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,movement_date,movement_type,quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base)
    values ('${ORG_ID}','${BRANCH_A}','${WH_A}','${PRODUCT}','2026-12-06T00:00:00Z','sales_delivery',0,3,100,'${USER_A}',3,'piece',1);
  `);
  await asUser(db, USER_A);
  await expectReject(
    () => db.exec(`select public.edit_posted_purchase_invoice_party_warehouse('${INVOICE}',null,'${WH_B}','نقل مخزن بعد الاستهلاك')`),
    'warehouse move with consumed stock must be rejected',
    'P0001',
  );
  await db.exec(`select public.edit_posted_purchase_invoice_party_warehouse('${INVOICE}','${PARTY_B}',null,'تصحيح المورد')`);
  await asSuperuser(db);
  const doc = await db.query(`select party_id from public.documents where id='${INVOICE}'`);
  assert.equal(doc.rows[0].party_id, PARTY_B);
  const jl = await db.query(`select party_id from public.journal_lines where journal_id='${JOURNAL}' and account_code='2100'`);
  assert.equal(jl.rows[0].party_id, PARTY_B, 'AP line must follow the corrected supplier');
  const meta = await db.query(`select warehouse_id from public.purchase_invoices where document_id='${INVOICE}'`);
  assert.equal(meta.rows[0].warehouse_id, WH_A, 'rejected warehouse move must leave the warehouse untouched');
  await db.close();
});

test('posted purchase invoice warehouse edit succeeds when the stock is unconsumed', async () => {
  const db = await openDb();
  const PARTY = randomUUID(); const PRODUCT = randomUUID(); const LINE = randomUUID();
  const INVOICE = randomUUID(); const JOURNAL = randomUUID();
  const WH_A = randomUUID(); const WH_B = randomUUID();
  const ACCT = Object.fromEntries(['2100', '1300'].map(code => [code, randomUUID()]));
  await asSuperuser(db);
  await db.exec(`
    update public.financial_periods set end_date = '2027-12-31' where organization_id = '${ORG_ID}';
    insert into public.units_of_measure(code,name_ar,name_en) values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG_ID}','raw_material','خامة','Raw Material',true) on conflict (organization_id,code) do nothing;
    insert into public.permissions(code,description_ar,description_en)
    values ('purchases.post','ترحيل المشتريات','Post purchases'),('accounting.journal.create','إنشاء القيود','Create journals'),('accounting.journal.post','ترحيل القيود','Post journals') on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id,p.id from public.roles r cross join public.permissions p
    where r.code='dbtest_accountant' and p.code in ('purchases.post','accounting.journal.create','accounting.journal.post') on conflict do nothing;
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind)
    values ('${PARTY}','${ORG_ID}','SUP-WH','مورد','Supplier','supplier');
    insert into public.products(id,organization_id,sku,name_ar,product_kind,base_unit)
    values ('${PRODUCT}','${ORG_ID}','RM-WH','خامة','raw_material','piece');
    insert into public.warehouses(id,branch_id,code,name_ar,name_en,warehouse_type)
    values ('${WH_A}','${BRANCH_A}','WH-A2','مخزن أ','Warehouse A','raw_materials'),
           ('${WH_B}','${BRANCH_A}','WH-B2','مخزن ب','Warehouse B','raw_materials');
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${ACCT['2100']}','${ORG_ID}','2100','موردون','AP','liability','credit'),
           ('${ACCT['1300']}','${ORG_ID}','1300','مخزون خامات','Raw Inventory','asset','debit');
    insert into public.documents(id,organization_id,branch_id,document_type,document_number,document_date,party_id,currency_code,exchange_rate,status)
    values ('${INVOICE}','${ORG_ID}','${BRANCH_A}','purchase_invoice','PI-WH-1','2026-12-05','${PARTY}','EGP',1,'posted');
    insert into public.document_lines(id,document_id,product_id,quantity,unit_price,discount_amount,line_total,received_quantity,accepted_quantity,rejected_quantity,unit_code,conversion_to_base)
    values ('${LINE}','${INVOICE}','${PRODUCT}',10,100,0,1000,10,10,0,'piece',1);
    insert into public.journals(id,organization_id,branch_id,journal_number,journal_date,description,status)
    values ('${JOURNAL}','${ORG_ID}','${BRANCH_A}','PI-JV-PI-WH-1','2026-12-05','Supplier invoice','posted');
    insert into public.journal_lines(journal_id,account_code,account_id,debit,credit,currency_code,exchange_rate,description)
    values ('${JOURNAL}','1300','${ACCT['1300']}',1000,0,'EGP',1,'Inventory'),
           ('${JOURNAL}','2100','${ACCT['2100']}',0,1000,'EGP',1,'Accounts payable');
    insert into public.purchase_invoices(document_id,purchase_order_id,warehouse_id,journal_id,posted_at)
    values ('${INVOICE}',null,'${WH_A}','${JOURNAL}',now());
    insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,movement_date,movement_type,quantity_in,quantity_out,unit_cost,source_document_id,created_by,entered_quantity,unit_code,conversion_to_base,journal_id)
    values ('${ORG_ID}','${BRANCH_A}','${WH_A}','${PRODUCT}','2026-12-05T00:00:00Z','purchase_invoice',10,0,100,'${INVOICE}','${USER_A}',10,'piece',1,'${JOURNAL}');
  `);
  await asUser(db, USER_A);
  await db.exec(`select public.edit_posted_purchase_invoice_party_warehouse('${INVOICE}',null,'${WH_B}','تصحيح مخزن الاستلام')`);
  await asSuperuser(db);
  const meta = await db.query(`select warehouse_id from public.purchase_invoices where document_id='${INVOICE}'`);
  assert.equal(meta.rows[0].warehouse_id, WH_B);
  const move = await db.query(`select warehouse_id from public.stock_movements where source_document_id='${INVOICE}'`);
  assert.equal(move.rows[0].warehouse_id, WH_B, 'inbound movement must follow the corrected warehouse');
  const layer = await db.query(`
    select warehouse_id from public.stock_cost_layers
    where source_movement_id in (select id from public.stock_movements where source_document_id='${INVOICE}')`);
  assert.equal(layer.rows[0].warehouse_id, WH_B, 'FIFO layer must follow the corrected warehouse');
  await db.close();
});

test('posted sales invoice warehouse edit reissues stock from the new warehouse at its FIFO cost', async () => {
  const db = await openDb();
  const PARTY = randomUUID(); const PRODUCT = randomUUID(); const LINE = randomUUID();
  const INVOICE = randomUUID(); const JOURNAL = randomUUID();
  const WH_OLD = randomUUID(); const WH_NEW = randomUUID();
  const ACCT = Object.fromEntries(['1200', '4100', '5100', '1320'].map(code => [code, randomUUID()]));
  await asSuperuser(db);
  await db.exec(`
    update public.financial_periods set end_date = '2027-12-31' where organization_id = '${ORG_ID}';
    insert into public.units_of_measure(code,name_ar,name_en) values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG_ID}','finished_good','منتج تام','Finished Good',true) on conflict (organization_id,code) do nothing;
    insert into public.permissions(code,description_ar,description_en)
    values ('sales.post','ترحيل المبيعات','Post sales'),('accounting.journal.create','إنشاء القيود','Create journals'),('accounting.journal.post','ترحيل القيود','Post journals') on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id,p.id from public.roles r cross join public.permissions p
    where r.code='dbtest_accountant' and p.code in ('sales.post','accounting.journal.create','accounting.journal.post') on conflict do nothing;
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind,credit_limit)
    values ('${PARTY}','${ORG_ID}','CUST-PW','عميل اختبار','Test Customer','customer',0);
    insert into public.products(id,organization_id,sku,name_ar,product_kind,base_unit)
    values ('${PRODUCT}','${ORG_ID}','FG-PW','منتج اختبار','finished_good','piece');
    insert into public.warehouses(id,branch_id,code,name_ar,name_en,warehouse_type)
    values ('${WH_OLD}','${BRANCH_A}','WH-SOLD','مخزن قديم','Old Warehouse','finished_goods'),
           ('${WH_NEW}','${BRANCH_A}','WH-SNEW','مخزن جديد','New Warehouse','finished_goods');
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${ACCT['1200']}','${ORG_ID}','1200','عملاء','AR','asset','debit'),
           ('${ACCT['4100']}','${ORG_ID}','4100','مبيعات','Sales','revenue','credit'),
           ('${ACCT['5100']}','${ORG_ID}','5100','تكلفة بضاعة مباعة','COGS','cost_of_sales','debit'),
           ('${ACCT['1320']}','${ORG_ID}','1320','مخزون إنتاج تام','Finished Goods','asset','debit');
    -- Original direct posting from WH_OLD: 10 x 100, COGS 400 (cost 40).
    insert into public.documents(id,organization_id,branch_id,document_type,document_number,document_date,party_id,currency_code,exchange_rate,status)
    values ('${INVOICE}','${ORG_ID}','${BRANCH_A}','sales_invoice','SI-PW-1','2026-12-05','${PARTY}','EGP',1,'posted');
    insert into public.document_lines(id,document_id,product_id,quantity,unit_price,discount_amount,line_total,unit_code,conversion_to_base)
    values ('${LINE}','${INVOICE}','${PRODUCT}',10,100,0,1000,'piece',1);
    insert into public.journals(id,organization_id,branch_id,journal_number,journal_date,description,status)
    values ('${JOURNAL}','${ORG_ID}','${BRANCH_A}','SI-JV-SI-PW-1','2026-12-05','Sales invoice SI-PW-1','posted');
    insert into public.journal_lines(journal_id,account_code,account_id,debit,credit,currency_code,exchange_rate,description,party_id)
    values ('${JOURNAL}','1200','${ACCT['1200']}',1000,0,'EGP',1,'Accounts receivable','${PARTY}'),
           ('${JOURNAL}','4100','${ACCT['4100']}',0,1000,'EGP',1,'Sales revenue',null),
           ('${JOURNAL}','5100','${ACCT['5100']}',400,0,'EGP',1,'COGS',null),
           ('${JOURNAL}','1320','${ACCT['1320']}',0,400,'EGP',1,'Inventory issued',null);
    insert into public.sales_invoices(document_id,warehouse_id,journal_id,posted_at)
    values ('${INVOICE}','${WH_OLD}','${JOURNAL}',now());
    insert into public.sales_invoice_allocations(invoice_line_id,delivery_line_id,quantity,unit_cost)
    values ('${LINE}',null,10,40);
    insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,movement_date,movement_type,quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base)
    values ('${ORG_ID}','${BRANCH_A}','${WH_OLD}','${PRODUCT}','2026-12-01T00:00:00Z','purchase_invoice',100,0,40,'${USER_A}',100,'piece',1);
    insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,movement_date,movement_type,quantity_in,quantity_out,unit_cost,source_document_id,created_by,entered_quantity,unit_code,conversion_to_base,journal_id)
    values ('${ORG_ID}','${BRANCH_A}','${WH_OLD}','${PRODUCT}','2026-12-05T00:00:00Z','sales_invoice',0,10,40,'${INVOICE}','${USER_A}',10,'piece',1,'${JOURNAL}');
  `);
  await asUser(db, USER_A);
  await expectReject(
    () => db.exec(`select public.edit_posted_sales_invoice_party_warehouse('${INVOICE}',null,'${WH_NEW}','نقل قبل توفر الكمية')`),
    'insufficient stock in the new warehouse must be rejected',
    'P0001',
  );
  await asSuperuser(db);
  // Stock the new warehouse at a different FIFO cost (50).
  await db.exec(`
    insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,movement_date,movement_type,quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base)
    values ('${ORG_ID}','${BRANCH_A}','${WH_NEW}','${PRODUCT}','2026-12-02T00:00:00Z','purchase_invoice',100,0,50,'${USER_A}',100,'piece',1);
  `);
  await asUser(db, USER_A);
  await db.exec(`select public.edit_posted_sales_invoice_party_warehouse('${INVOICE}',null,'${WH_NEW}','تصحيح مخزن الفاتورة')`);
  await asSuperuser(db);
  const meta = await db.query(`select warehouse_id,journal_id from public.sales_invoices where document_id='${INVOICE}'`);
  assert.equal(meta.rows[0].warehouse_id, WH_NEW);
  assert.notEqual(meta.rows[0].journal_id, JOURNAL, 'an adjusted journal must be linked');
  const j = await db.query(`
    select account_code,debit,credit from public.journal_lines
    where journal_id='${meta.rows[0].journal_id}' order by id`);
  const byCode = code => j.rows.find(r => r.account_code === code);
  assert.equal(Number(byCode('5100').debit), 500, 'COGS must absorb the new-warehouse FIFO cost 10 x 50');
  assert.equal(Number(byCode('1320').credit), 500);
  assert.equal(Number(byCode('1200').debit), 1000, 'revenue side is unchanged');
  const alloc = await db.query(`select unit_cost from public.sales_invoice_allocations where invoice_line_id='${LINE}'`);
  assert.equal(Number(alloc.rows[0].unit_cost), 50);
  const moves = await db.query(`
    select warehouse_id, quantity_in, quantity_out from public.stock_movements
    where source_document_id='${INVOICE}' and movement_type='sales_invoice' and journal_id='${meta.rows[0].journal_id}'
    order by movement_date, id`);
  assert.equal(moves.rows.length, 3, 'original outbound relinked plus restore-to-old and issue-from-new compensating movements');
  assert.equal(moves.rows.reduce((s, r) => s + Number(r.quantity_in), 0), 10);
  assert.equal(moves.rows.reduce((s, r) => s + Number(r.quantity_out), 0), 20);
  const oldRemaining = await db.query(`
    select coalesce(sum(quantity_remaining),0)::float as q from public.stock_cost_layers
    where warehouse_id='${WH_OLD}' and product_id='${PRODUCT}'`);
  assert.equal(oldRemaining.rows[0].q, 100, 'old warehouse stock is fully restored');
  const newRemaining = await db.query(`
    select coalesce(sum(quantity_remaining),0)::float as q from public.stock_cost_layers
    where warehouse_id='${WH_NEW}' and product_id='${PRODUCT}'`);
  assert.equal(newRemaining.rows[0].q, 90, 'new warehouse layer is relieved by the reissue');
  await db.close();
});

test('posted cash receipt edit reverses and reposts with corrected party, source and amount', async () => {
  const db = await openDb();
  const CUST_A = randomUUID(); const CUST_B = randomUUID();
  const CB_A = randomUUID(); const CB_B = randomUUID();
  const DOC = randomUUID(); const DOC2 = randomUUID(); const INVOICE = randomUUID();
  const JOURNAL = randomUUID(); const JOURNAL2 = randomUUID();
  const ACCT = Object.fromEntries(['1000', '1011', '1200'].map(code => [code, randomUUID()]));
  await asSuperuser(db);
  await db.exec(`
    update public.financial_periods set end_date = '2027-12-31' where organization_id = '${ORG_ID}';
    insert into public.permissions(code,description_ar,description_en)
    values ('treasury.manage','إدارة الخزينة','Manage treasury'),('accounting.journal.create','إنشاء القيود','Create journals'),('accounting.journal.post','ترحيل القيود','Post journals') on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id,p.id from public.roles r cross join public.permissions p
    where r.code='dbtest_accountant' and p.code in ('treasury.manage','accounting.journal.create','accounting.journal.post') on conflict do nothing;
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind)
    values ('${CUST_A}','${ORG_ID}','CUST-CA','عميل أ','Customer A','customer'),
           ('${CUST_B}','${ORG_ID}','CUST-CB','عميل ب','Customer B','customer');
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${ACCT['1011']}','${ORG_ID}','1011','خزينة فرعية','Sub Cash','asset','debit'),
           ('${ACCT['1200']}','${ORG_ID}','1200','عملاء','AR','asset','debit');
    insert into public.cash_boxes(id,branch_id,account_code,name_ar,name_en,currency_code,gl_account_id)
    values ('${CB_A}','${BRANCH_A}','CB-PW-A','خزينة أ','Cash A','EGP','${CASH_ID}'),
           ('${CB_B}','${BRANCH_A}','CB-PW-B','خزينة ب','Cash B','EGP','${ACCT['1011']}');
    insert into public.journals(id,organization_id,branch_id,journal_number,journal_date,description,status)
    values ('${JOURNAL}','${ORG_ID}','${BRANCH_A}','JV-REC-PW-1','2026-12-05','Cash receipt REC-PW-1','posted'),
           ('${JOURNAL2}','${ORG_ID}','${BRANCH_A}','JV-REC-PW-2','2026-12-05','Cash receipt REC-PW-2','posted');
    insert into public.journal_lines(journal_id,account_code,account_id,debit,credit,currency_code,exchange_rate,description,party_id)
    values ('${JOURNAL}','1000','${CASH_ID}',100,0,'EGP',1,'Cash receipt','${CUST_A}'),
           ('${JOURNAL}','1200','${ACCT['1200']}',0,100,'EGP',1,'Cash receipt','${CUST_A}'),
           ('${JOURNAL2}','1000','${CASH_ID}',200,0,'EGP',1,'Cash receipt','${CUST_A}'),
           ('${JOURNAL2}','1200','${ACCT['1200']}',0,200,'EGP',1,'Cash receipt','${CUST_A}');
    insert into public.cash_documents(id,organization_id,branch_id,document_type,document_number,document_date,payment_method,cash_box_id,party_id,currency_code,exchange_rate,amount,status,journal_id,reference_number)
    values ('${DOC}','${ORG_ID}','${BRANCH_A}','receipt','REC-PW-1','2026-12-05','cash','${CB_A}','${CUST_A}','EGP',1,100,'posted','${JOURNAL}','REF-1'),
           ('${DOC2}','${ORG_ID}','${BRANCH_A}','receipt','REC-PW-2','2026-12-05','cash','${CB_A}','${CUST_A}','EGP',1,200,'posted','${JOURNAL2}',null);
    insert into public.documents(id,organization_id,branch_id,document_type,document_number,document_date,party_id,currency_code,exchange_rate,status)
    values ('${INVOICE}','${ORG_ID}','${BRANCH_A}','sales_invoice','SI-PW-1','2026-12-04','${CUST_A}','EGP',1,'posted');
    insert into public.cash_document_allocations(cash_document_id,invoice_document_id,allocated_amount)
    values ('${DOC2}','${INVOICE}',200);
  `);
  await asUser(db, USER_A);
  await expectReject(
    () => db.exec(`select public.edit_posted_cash_document('${DOC2}','${CUST_B}',null,null,null,null,null,null,'تغيير الطرف مع توزيع فواتير')`),
    'party change on an invoice-allocated voucher must be rejected',
    'P0001',
  );
  await db.exec(`
    select public.edit_posted_cash_document(
      '${DOC}','${CUST_B}','${CB_B}',null,'2026-12-06',120,'REF-2','corrected','تصحيح السند المرحل')
  `);
  await asSuperuser(db);
  const doc = await db.query(`select party_id,cash_box_id,amount,document_date,journal_id,reference_number from public.cash_documents where id='${DOC}'`);
  assert.equal(doc.rows[0].party_id, CUST_B);
  assert.equal(doc.rows[0].cash_box_id, CB_B);
  assert.equal(Number(doc.rows[0].amount), 120);
  assert.notEqual(doc.rows[0].journal_id, JOURNAL, 'an adjusted journal must be linked');
  const rev = await db.query(`select count(*)::int as n from public.journals where reversal_of='${JOURNAL}'`);
  assert.equal(rev.rows[0].n, 1, 'the original journal must be reversed exactly once');
  const j = await db.query(`select account_code,debit,credit,party_id from public.journal_lines where journal_id='${doc.rows[0].journal_id}' order by id`);
  const cashLine = j.rows.find(r => r.account_code === '1011');
  const arLine = j.rows.find(r => r.account_code === '1200');
  assert.equal(Number(cashLine.debit), 120, 'adjusted journal debits the new cash box GL');
  assert.equal(Number(arLine.credit), 120);
  assert.equal(arLine.party_id, CUST_B, 'control line carries the corrected customer');
  await db.close();
});

test('posted cash transfer edit reverses, re-guards the source balance and reposts', async () => {
  const db = await openDb();
  const CB_SRC = randomUUID(); const BANK_A = randomUUID(); const BANK_B = randomUUID();
  const TRANSFER = randomUUID(); const JOURNAL = randomUUID(); const OPENING = randomUUID();
  const ACCT = Object.fromEntries(['1000', '1100', '1101', '4000'].map(code => [code, randomUUID()]));
  await asSuperuser(db);
  await db.exec(`
    update public.financial_periods set end_date = '2027-12-31' where organization_id = '${ORG_ID}';
    insert into public.permissions(code,description_ar,description_en)
    values ('treasury.manage','إدارة الخزينة','Manage treasury'),('accounting.journal.create','إنشاء القيود','Create journals'),('accounting.journal.post','ترحيل القيود','Post journals') on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id,p.id from public.roles r cross join public.permissions p
    where r.code='dbtest_accountant' and p.code in ('treasury.manage','accounting.journal.create','accounting.journal.post') on conflict do nothing;
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${ACCT['1100']}','${ORG_ID}','1100','بنك أ','Bank A','asset','debit'),
           ('${ACCT['1101']}','${ORG_ID}','1101','بنك ب','Bank B','asset','debit');
    insert into public.cash_boxes(id,branch_id,account_code,name_ar,name_en,currency_code,gl_account_id)
    values ('${CB_SRC}','${BRANCH_A}','CB-TR-SRC','خزينة رئيسية','Main Cash','EGP','${CASH_ID}');
    insert into public.bank_accounts(id,branch_id,bank_code,bank_name_ar,bank_name_en,account_name,currency_code,gl_account_id)
    values ('${BANK_A}','${BRANCH_A}','BANK-A','بنك أ','Bank A','Operating A','EGP','${ACCT['1100']}'),
           ('${BANK_B}','${BRANCH_A}','BANK-B','بنك ب','Bank B','Operating B','EGP','${ACCT['1101']}');
    insert into public.journals(id,organization_id,branch_id,journal_number,journal_date,description,status)
    values ('${OPENING}','${ORG_ID}','${BRANCH_A}','JV-OPEN-PW','2026-12-01','Opening cash','posted'),
           ('${JOURNAL}','${ORG_ID}','${BRANCH_A}','JV-TR-PW-1','2026-12-05','Transfer TR-PW-1','posted');
    insert into public.journal_lines(journal_id,account_code,account_id,debit,credit,currency_code,exchange_rate,description)
    values ('${OPENING}','1000','${CASH_ID}',1000,0,'EGP',1,'Opening'),
           ('${OPENING}','4000','${REVENUE_ID}',0,1000,'EGP',1,'Opening'),
           ('${JOURNAL}','1100','${ACCT['1100']}',100,0,'EGP',1,'Transfer in'),
           ('${JOURNAL}','1000','${CASH_ID}',0,100,'EGP',1,'Transfer out');
    insert into public.cash_transfers(id,organization_id,branch_id,transfer_number,transfer_date,source_type,source_cash_box_id,destination_type,destination_bank_account_id,currency_code,exchange_rate,amount,status,journal_id)
    values ('${TRANSFER}','${ORG_ID}','${BRANCH_A}','TR-PW-1','2026-12-05','cash','${CB_SRC}','bank','${BANK_A}','EGP',1,100,'posted','${JOURNAL}');
  `);
  await asUser(db, USER_A);
  await expectReject(
    () => db.exec(`select public.edit_posted_cash_transfer('${TRANSFER}',null,null,null,null,'${BANK_B}',2000,null,null,'مبلغ يتجاوز الرصيد')`),
    'amount above the reversed source balance must be rejected',
    'P0001',
  );
  await db.exec(`
    select public.edit_posted_cash_transfer(
      '${TRANSFER}','2026-12-06',null,null,null,'${BANK_B}',150,'TR-REF-2','corrected','تصحيح التحويل المرحل')
  `);
  await asSuperuser(db);
  const tr = await db.query(`select amount,destination_bank_account_id,transfer_date,journal_id from public.cash_transfers where id='${TRANSFER}'`);
  assert.equal(Number(tr.rows[0].amount), 150);
  assert.equal(tr.rows[0].destination_bank_account_id, BANK_B);
  assert.equal(new Date(tr.rows[0].transfer_date).toISOString().slice(0, 10), '2026-12-06');
  assert.notEqual(tr.rows[0].journal_id, JOURNAL, 'an adjusted journal must be linked');
  const rev = await db.query(`select count(*)::int as n from public.journals where reversal_of='${JOURNAL}'`);
  assert.equal(rev.rows[0].n, 1, 'the original transfer journal must be reversed exactly once');
  const j = await db.query(`select account_code,debit,credit from public.journal_lines where journal_id='${tr.rows[0].journal_id}' order by id`);
  const destLine = j.rows.find(r => r.account_code === '1101');
  const srcLine = j.rows.find(r => r.account_code === '1000');
  assert.equal(Number(destLine.debit), 150, 'adjusted journal debits the new destination bank GL');
  assert.equal(Number(srcLine.credit), 150);
  await db.close();
});

test('purchase freight is capitalized into inventory cost and accrued to 2240, never to the supplier payable', async () => {
  const db = await openDb();
  const PARTY = randomUUID(); const PRODUCT = randomUUID(); const WAREHOUSE = randomUUID();
  const ACCT = Object.fromEntries(['2100','1300','2240'].map(c => [c, randomUUID()]));
  await asSuperuser(db);
  await db.exec(`
    update public.financial_periods set end_date = '2027-12-31' where organization_id = '${ORG_ID}';
    insert into public.currencies(code,name_ar,name_en) values ('EGP','جنيه مصري','Egyptian Pound') on conflict (code) do nothing;
    insert into public.units_of_measure(code,name_ar,name_en) values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG_ID}','raw_material','خامة','Raw Material',true) on conflict (organization_id,code) do nothing;
    insert into public.permissions(code,description_ar,description_en)
    values ('purchases.create','إنشاء المشتريات','Create purchases'),('purchases.post','ترحيل المشتريات','Post purchases'),
           ('inventory.move','حركة المخزون','Move inventory'),('accounting.journal.post','ترحيل القيود','Post journals')
    on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id,p.id from public.roles r cross join public.permissions p
    where r.code='dbtest_accountant' and p.code in ('purchases.create','purchases.post','inventory.move','accounting.journal.post') on conflict do nothing;
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind)
    values ('${PARTY}','${ORG_ID}','SUP-FRT','مورد','Supplier','supplier');
    insert into public.products(id,organization_id,sku,name_ar,product_kind,base_unit)
    values ('${PRODUCT}','${ORG_ID}','RM-FRT','خامة','raw_material','piece');
    insert into public.warehouses(id,branch_id,code,name_ar,name_en,warehouse_type)
    values ('${WAREHOUSE}','${BRANCH_A}','WH-FRT','مخزن','Warehouse','raw_materials');
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${ACCT['2100']}','${ORG_ID}','2100','موردون','AP','liability','credit'),
           ('${ACCT['1300']}','${ORG_ID}','1300','مخزون خامات','Raw Inventory','asset','debit'),
           ('${ACCT['2240']}','${ORG_ID}','2240','شحن وبضائع مستحقة','Freight Payable','liability','credit')
    on conflict (organization_id,account_code) do nothing;
  `);
  const line = (qty, price) => `[{"product_id":"${PRODUCT}","received_quantity":${qty},"accepted_quantity":${qty},"rejected_quantity":0,"unit_price":${price},"discount_amount":0,"unit_code":"piece","conversion_to_base":1}]`;

  // One-step with immediate posting: goods 10 x 50 = 500, freight 100 itemized.
  await asUser(db, USER_A);
  await expectReject(
    () => db.exec(`select public.create_purchase_invoice_one_step('${ORG_ID}','${BRANCH_A}','${PARTY}','${WAREHOUSE}','PI-FRT-X','2026-12-05','EGP',1,'${line(10, 50)}'::jsonb,true,0,100,'[{"description":"شحن","amount":90}]'::jsonb)`),
    'freight lines total must equal the freight amount', '22023');
  const created = await db.query(`select public.create_purchase_invoice_one_step('${ORG_ID}','${BRANCH_A}','${PARTY}','${WAREHOUSE}','PI-FRT-1','2026-12-05','EGP',1,'${line(10, 50)}'::jsonb,true,0,100,'[{"description":"شحن","amount":70},{"description":"إكراميات","amount":30}]'::jsonb) as id`);
  const invoiceId = created.rows[0].id;
  await asSuperuser(db);
  const doc = (await db.query(`select status,freight_amount from public.documents where id='${invoiceId}'`)).rows[0];
  assert.equal(doc.status, 'posted');
  assert.equal(Number(doc.freight_amount), 100);
  const freightRows = (await db.query(`select description,amount,currency_code,sort_order from public.purchase_invoice_freight_lines where document_id='${invoiceId}' order by sort_order`)).rows;
  assert.equal(freightRows.length, 2, 'both freight items are recorded on the invoice');
  assert.equal(freightRows[0].description, 'شحن');
  assert.equal(Number(freightRows[0].amount), 70);
  assert.equal(freightRows[1].description, 'إكراميات');
  assert.equal(Number(freightRows[1].amount), 30);
  assert.equal(freightRows[0].currency_code, 'EGP');
  const movement = (await db.query(`select quantity_in,unit_cost from public.stock_movements where source_document_id='${invoiceId}' and movement_type='purchase_invoice'`)).rows;
  assert.equal(movement.length, 1);
  assert.equal(Number(movement[0].quantity_in), 10);
  assert.equal(Number(movement[0].unit_cost), 60, 'freight is capitalized pro-rata into the received unit cost');
  let jlines = (await db.query(`
    select jl.account_code,jl.debit,jl.credit from public.journal_lines jl
    join public.purchase_invoices pi on pi.journal_id=jl.journal_id where pi.document_id='${invoiceId}'`)).rows;
  assert.equal(Number(jlines.find(r => r.account_code === '1300').debit), 600);
  assert.equal(Number(jlines.find(r => r.account_code === '2100').credit), 500, 'supplier payable excludes freight');
  assert.equal(Number(jlines.find(r => r.account_code === '2240').credit), 100, 'freight accrues to Freight Payable');
  assert.equal(jlines.some(r => r.account_code === '4910'), false, 'no purchase-discount line on a freight invoice');
  let totals = jlines.reduce((acc, r) => ({ d: acc.d + Number(r.debit), c: acc.c + Number(r.credit) }), { d: 0, c: 0 });
  assert.equal(totals.d, totals.c, 'freight journal must balance');

  // Draft first (no stock effect), then post from the register path.
  await asUser(db, USER_A);
  const draft = await db.query(`select public.create_purchase_invoice_one_step('${ORG_ID}','${BRANCH_A}','${PARTY}','${WAREHOUSE}','PI-FRT-2','2026-12-06','EGP',1,'${line(4, 50)}'::jsonb,false,0,50,'[{"description":"شحن","amount":50}]'::jsonb) as id`);
  const draftId = draft.rows[0].id;
  await asSuperuser(db);
  assert.equal((await db.query(`select count(*) n from public.stock_movements where source_document_id='${draftId}'`)).rows[0].n, 0, 'draft creates no stock movement');
  await asUser(db, USER_A);
  await db.exec(`select public.post_purchase_invoice('${draftId}')`);
  await asSuperuser(db);
  const draftMovement = (await db.query(`select unit_cost from public.stock_movements where source_document_id='${draftId}' and movement_type='purchase_invoice'`)).rows;
  assert.equal(Number(draftMovement[0].unit_cost), 62.5, 'draft freight capitalizes at posting time');
  jlines = (await db.query(`
    select jl.account_code,jl.debit,jl.credit from public.journal_lines jl
    join public.purchase_invoices pi on pi.journal_id=jl.journal_id where pi.document_id='${draftId}'`)).rows;
  assert.equal(Number(jlines.find(r => r.account_code === '1300').debit), 250);
  assert.equal(Number(jlines.find(r => r.account_code === '2100').credit), 200);
  assert.equal(Number(jlines.find(r => r.account_code === '2240').credit), 50);
  totals = jlines.reduce((acc, r) => ({ d: acc.d + Number(r.debit), c: acc.c + Number(r.credit) }), { d: 0, c: 0 });
  assert.equal(totals.d, totals.c, 'draft-posted freight journal must balance');

  await asUser(db, USER_A);
  const noted = await db.query(`select public.create_purchase_invoice_one_step_with_notes('${ORG_ID}','${BRANCH_A}','${PARTY}','${WAREHOUSE}','PI-NOTE-1','2026-12-07','EGP',1,'${line(2, 50)}'::jsonb,false,0,0,'[]'::jsonb,'ملاحظة فاتورة') as id`);
  await asSuperuser(db);
  const notedDoc = (await db.query(`select status,notes from public.documents where id='${noted.rows[0].id}'`)).rows[0];
  assert.equal(notedDoc.status, 'draft');
  assert.equal(notedDoc.notes, 'ملاحظة فاتورة');
  await db.close();
});

test('import logs cannot cross the organization boundary of an authorized branch', async () => {
  const db = await openDb();
  const OTHER_ORG = randomUUID();
  const LOG_ID = randomUUID();
  await asSuperuser(db);
  await db.exec(`
    insert into public.organizations(id,code,name_ar,name_en,base_currency)
    values ('${OTHER_ORG}','DBTEST-OTHER','منظمة أخرى','Other Organization','EGP');
    -- Simulate a malformed historical row: the user's branch is valid, but
    -- the row claims a different organization.
    insert into public.import_logs(id,organization_id,branch_id,user_id,entity_type,file_name)
    values ('${LOG_ID}','${OTHER_ORG}','${BRANCH_A}','${USER_A}','products','malformed.xlsx');
  `);
  await asUser(db, USER_A);
  const visible = await db.query(`select count(*)::int as n from public.import_logs where id='${LOG_ID}'`);
  assert.equal(visible.rows[0].n, 0, 'branch access must not expose a row owned by another organization');
  await db.exec(`delete from public.import_logs where id='${LOG_ID}'`);
  await expectReject(
    () => db.exec(`
      insert into public.import_logs(organization_id,branch_id,user_id,entity_type,file_name)
      values ('${OTHER_ORG}','${BRANCH_A}','${USER_A}','products','forged.xlsx')
    `),
    'import log insert with a branch/organization mismatch must be rejected',
    '42501',
  );
  await asSuperuser(db);
  const remaining = await db.query(`select count(*)::int as n from public.import_logs where id='${LOG_ID}'`);
  assert.equal(remaining.rows[0].n, 1, 'RLS must also prevent deleting the mismatched historical row');
  await db.close();
});

test('quality receipt links are written only through a private permission-checked definer helper (ACC-H09)', async () => {
  const db = await openDb();
  const { rows } = await db.query(`
    select p.proname,p.prosecdef,p.proconfig,
      has_function_privilege('anon',p.oid,'EXECUTE') as anon_execute,
      has_function_privilege('authenticated',p.oid,'EXECUTE') as authenticated_execute,
      has_function_privilege('service_role',p.oid,'EXECUTE') as service_role_execute,
      pg_get_functiondef(p.oid) as definition
    from pg_proc p
    where p.oid in (
      'public.receive_production_output(uuid,uuid,numeric,numeric,numeric,date,text)'::regprocedure,
      'public.receive_subcontract_output(uuid,uuid,numeric,numeric,numeric,date,text)'::regprocedure
    )
    order by p.proname
  `);
  assert.equal(rows.length, 2, 'both production and subcontract receipt wrappers must exist');
  for (const row of rows) {
    assert.equal(row.prosecdef, false, `${row.proname} must remain SECURITY INVOKER`);
    assert.ok((row.proconfig ?? []).some(x => x === 'search_path=""' || x === 'search_path='), `${row.proname} must pin an empty search_path`);
    assert.equal(row.anon_execute, false, `${row.proname} must not be callable by anon`);
    assert.equal(row.authenticated_execute, true, `${row.proname} must remain callable by authenticated users`);
    assert.equal(row.service_role_execute, true, `${row.proname} must remain callable by service_role`);
    assert.match(row.definition, /private\.quality_inspection_for_receipt/);
    assert.match(row.definition, /private\.receive_(production|subcontract)_output_impl/);
    assert.match(row.definition, /private\.link_quality_receipt_impl/);
  }
  const { rows: helperRows } = await db.query(`
    select p.prosecdef,p.proconfig,
      has_function_privilege('anon',p.oid,'EXECUTE') as anon_execute,
      has_function_privilege('authenticated',p.oid,'EXECUTE') as authenticated_execute,
      has_function_privilege('service_role',p.oid,'EXECUTE') as service_role_execute,
      pg_get_functiondef(p.oid) as definition
    from pg_proc p
    where p.oid='private.link_quality_receipt_impl(uuid,text,uuid,uuid,numeric,numeric,numeric)'::regprocedure
  `);
  assert.equal(helperRows.length, 1, 'private link helper must exist');
  assert.equal(helperRows[0].prosecdef, true, 'only the private helper may run as SECURITY DEFINER');
  assert.ok((helperRows[0].proconfig ?? []).some(x => x === 'search_path=""' || x === 'search_path='), 'private helper must pin an empty search_path');
  assert.equal(helperRows[0].anon_execute, false, 'anon must not call the private helper');
  assert.equal(helperRows[0].authenticated_execute, true, 'authenticated receipt workflow must call the helper');
  assert.equal(helperRows[0].service_role_execute, true, 'service role compatibility must be retained');
  assert.match(helperRows[0].definition, /Only the receipt creator can link its quality inspection/);
  assert.match(helperRows[0].definition, /Quality dispositions do not match receipt accepted\/rejected quantities/);
  const tableAccess = await db.query(`
    select has_table_privilege('authenticated','public.quality_receipt_links','INSERT') as authenticated_insert,
           has_table_privilege('anon','public.quality_receipt_links','INSERT') as anon_insert
  `);
  assert.equal(tableAccess.rows[0].authenticated_insert, false, 'do not expose direct quality link insertion');
  assert.equal(tableAccess.rows[0].anon_insert, false, 'anon must never insert quality links');
  await db.close();
});

test('editing a posted sales invoice recognises the 6120 discount account (ACC-H01b)', async () => {
  const db = await openDb();
  const PARTY = randomUUID();
  const PRODUCT = randomUUID();
  const LINE = randomUUID();
  const INVOICE = randomUUID();
  const JOURNAL = randomUUID();
  const ACCT = Object.fromEntries(
    ['1200', '4100', '6120', '5100', '1320'].map(code => [code, randomUUID()]),
  );
  await asSuperuser(db);
  await db.exec(`
    update public.financial_periods set end_date = '2027-12-31' where organization_id = '${ORG_ID}';
    insert into public.units_of_measure(code,name_ar,name_en)
    values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG_ID}','finished_good','منتج تام','Finished Good',true)
    on conflict (organization_id,code) do nothing;
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind,credit_limit)
    values ('${PARTY}','${ORG_ID}','CUST-H01B','عميل اختبار','Test Customer','customer',0);
    insert into public.products(id,organization_id,sku,name_ar,product_kind,base_unit)
    values ('${PRODUCT}','${ORG_ID}','FG-H01B','منتج اختبار','finished_good','piece');
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${ACCT['1200']}','${ORG_ID}','1200','عملاء','AR','asset','debit'),
           ('${ACCT['4100']}','${ORG_ID}','4100','مبيعات','Sales','revenue','credit'),
           ('${ACCT['6120']}','${ORG_ID}','6120','خصومات مبيعات','Sales Discounts','expense','debit'),
           ('${ACCT['5100']}','${ORG_ID}','5100','تكلفة بضاعة مباعة','COGS','cost_of_sales','debit'),
           ('${ACCT['1320']}','${ORG_ID}','1320','مخزون إنتاج تام','Finished Goods','asset','debit');
    insert into public.documents(id,organization_id,branch_id,document_type,document_number,document_date,party_id,currency_code,exchange_rate,status,header_discount_amount)
    values ('${INVOICE}','${ORG_ID}','${BRANCH_A}','sales_invoice','SI-H01B-1','2026-12-05','${PARTY}','EGP',1,'posted',20);
    insert into public.document_lines(id,document_id,product_id,quantity,unit_price,discount_amount,line_total)
    values ('${LINE}','${INVOICE}','${PRODUCT}',10,100,50,950);
    insert into public.journals(id,organization_id,branch_id,journal_number,journal_date,description,status)
    values ('${JOURNAL}','${ORG_ID}','${BRANCH_A}','SI-JV-SI-H01B-1','2026-12-05','Sales invoice SI-H01B-1','posted');
    insert into public.journal_lines(journal_id,account_code,account_id,debit,credit,currency_code,exchange_rate,description)
    values ('${JOURNAL}','1200','${ACCT['1200']}',930,0,'EGP',1,'Accounts receivable'),
           ('${JOURNAL}','4100','${ACCT['4100']}',0,1000,'EGP',1,'Sales revenue'),
           ('${JOURNAL}','6120','${ACCT['6120']}',70,0,'EGP',1,'Sales discounts given'),
           ('${JOURNAL}','5100','${ACCT['5100']}',400,0,'EGP',1,'Cost of goods sold'),
           ('${JOURNAL}','1320','${ACCT['1320']}',0,400,'EGP',1,'Inventory issued');
    insert into public.sales_invoices(document_id,journal_id,posted_at)
    values ('${INVOICE}','${JOURNAL}',now());
    insert into public.permissions(code,description_ar,description_en)
    values ('sales.post','ترحيل المبيعات','Post sales') on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id, p.id from public.roles r cross join public.permissions p
    where r.code = 'dbtest_accountant' and p.code = 'sales.post'
    on conflict do nothing;
  `);
  await asUser(db, USER_A);
  await db.exec(`
    select public.edit_posted_sales_invoice(
      '${INVOICE}',
      '[{"id":"${LINE}","unit_price":120,"discount_amount":50}]'::jsonb,
      'price correction'
    )
  `);
  await asSuperuser(db);
  const adjusted = await db.query(`
    select jl.account_code, jl.debit, jl.credit
    from public.sales_invoices si
    join public.journal_lines jl on jl.journal_id = si.journal_id
    where si.document_id = '${INVOICE}'
    order by jl.account_code, jl.id
  `);
  const byCode = code => adjusted.rows.find(r => r.account_code === code);
  assert.equal(Number(byCode('1200').debit), 1130);
  assert.equal(Number(byCode('4100').credit), 1200);
  assert.equal(Number(byCode('6120').debit), 70);
  const totals = adjusted.rows.reduce(
    (acc, r) => ({ d: acc.d + Number(r.debit), c: acc.c + Number(r.credit) }),
    { d: 0, c: 0 },
  );
  assert.equal(totals.d, totals.c, 'adjusted journal must balance');
  await db.close();
});

test('editing a tax-bearing posted sales invoice is refused (ACC-H01c)', async () => {
  const db = await openDb();
  const PARTY = randomUUID();
  const PRODUCT = randomUUID();
  const LINE = randomUUID();
  const INVOICE = randomUUID();
  const JOURNAL = randomUUID();
  const ACCT = Object.fromEntries(
    ['1200', '4100', '2200', '5100', '1320'].map(code => [code, randomUUID()]),
  );
  await asSuperuser(db);
  await db.exec(`
    update public.financial_periods set end_date = '2027-12-31' where organization_id = '${ORG_ID}';
    insert into public.units_of_measure(code,name_ar,name_en)
    values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG_ID}','finished_good','منتج تام','Finished Good',true)
    on conflict (organization_id,code) do nothing;
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind,credit_limit)
    values ('${PARTY}','${ORG_ID}','CUST-H01C','عميل اختبار','Test Customer','customer',0);
    insert into public.products(id,organization_id,sku,name_ar,product_kind,base_unit)
    values ('${PRODUCT}','${ORG_ID}','FG-H01C','منتج اختبار','finished_good','piece');
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${ACCT['1200']}','${ORG_ID}','1200','عملاء','AR','asset','debit'),
           ('${ACCT['4100']}','${ORG_ID}','4100','مبيعات','Sales','revenue','credit'),
           ('${ACCT['2200']}','${ORG_ID}','2200','ضريبة مبيعات','VAT','liability','credit'),
           ('${ACCT['5100']}','${ORG_ID}','5100','تكلفة بضاعة مباعة','COGS','cost_of_sales','debit'),
           ('${ACCT['1320']}','${ORG_ID}','1320','مخزون إنتاج تام','Finished Goods','asset','debit');
    insert into public.documents(id,organization_id,branch_id,document_type,document_number,document_date,party_id,currency_code,exchange_rate,status,header_discount_amount,tax_amount)
    values ('${INVOICE}','${ORG_ID}','${BRANCH_A}','sales_invoice','SI-H01C-1','2026-12-05','${PARTY}','EGP',1,'posted',0,140);
    insert into public.document_lines(id,document_id,product_id,quantity,unit_price,discount_amount,line_total)
    values ('${LINE}','${INVOICE}','${PRODUCT}',10,100,0,1000);
    insert into public.journals(id,organization_id,branch_id,journal_number,journal_date,description,status)
    values ('${JOURNAL}','${ORG_ID}','${BRANCH_A}','SI-JV-SI-H01C-1','2026-12-05','Sales invoice SI-H01C-1','posted');
    insert into public.journal_lines(journal_id,account_code,account_id,debit,credit,currency_code,exchange_rate,description)
    values ('${JOURNAL}','1200','${ACCT['1200']}',1140,0,'EGP',1,'Accounts receivable'),
           ('${JOURNAL}','4100','${ACCT['4100']}',0,1000,'EGP',1,'Sales revenue'),
           ('${JOURNAL}','2200','${ACCT['2200']}',0,140,'EGP',1,'Output VAT payable'),
           ('${JOURNAL}','5100','${ACCT['5100']}',400,0,'EGP',1,'Cost of goods sold'),
           ('${JOURNAL}','1320','${ACCT['1320']}',0,400,'EGP',1,'Inventory issued');
    insert into public.sales_invoices(document_id,journal_id,posted_at)
    values ('${INVOICE}','${JOURNAL}',now());
    insert into public.permissions(code,description_ar,description_en)
    values ('sales.post','ترحيل المبيعات','Post sales') on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id, p.id from public.roles r cross join public.permissions p
    where r.code = 'dbtest_accountant' and p.code = 'sales.post'
    on conflict do nothing;
  `);
  await asUser(db, USER_A);
  await expectReject(
    () => db.exec(`
      select public.edit_posted_sales_invoice(
        '${INVOICE}',
        '[{"id":"${LINE}","unit_price":120,"discount_amount":0}]'::jsonb,
        'price correction'
      )
    `),
    'tax-bearing sales invoice edit must be refused',
    '23514',
  );
  await db.close();
});

test('every organization carries the required control accounts (ACC-R02)', async () => {
  const db = await openDb();
  const rows = (await db.query(`
    select account_code,account_type,normal_balance,is_active,allow_posting
    from public.chart_of_accounts
    where organization_id='${ORG_ID}' and account_code in ('1210','2240','7350')
    order by account_code
  `)).rows;
  assert.deepEqual(rows.map(r => r.account_code), ['1210', '2240', '7350']);
  assert.ok(rows.every(r => r.is_active && r.allow_posting), 'control accounts must stay postable');
  const vat = rows.find(r => r.account_code === '1210');
  assert.equal(vat.account_type, 'asset');
  assert.equal(vat.normal_balance, 'debit');
  const freight = rows.find(r => r.account_code === '2240');
  assert.equal(freight.account_type, 'liability');
  assert.equal(freight.normal_balance, 'credit');
  await db.close();
});

test('posting rejects a journal that overdraws a treasury account (TRE-R01)', async () => {
  const db = await openDb();
  const CASH_GL = randomUUID();
  const EXPENSE = randomUUID();
  const EQUITY = randomUUID();
  const BOX = randomUUID();
  await asSuperuser(db);
  await db.exec(`
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${CASH_GL}','${ORG_ID}','1100','نقدية بالصندوق','Cash Box','asset','debit'),
           ('${EXPENSE}','${ORG_ID}','6200','مصروفات عمومية','G&A Expense','expense','debit'),
           ('${EQUITY}','${ORG_ID}','3900','حساب معلق','Suspense','equity','credit');
    insert into public.cash_boxes(id,branch_id,account_code,name_ar,name_en,currency_code,gl_account_id,is_active)
    values ('${BOX}','${BRANCH_A}','CASH-A','صندوق','Cash','EGP','${CASH_GL}',true);
  `);
  const draft = async (drAccount, drAmount, crAccount, crAmount, number) => {
    const id = randomUUID();
    await asSuperuser(db);
    await db.exec(`
      insert into public.journals(id,organization_id,branch_id,journal_number,journal_date,description,is_manual_entry)
      values ('${id}','${ORG_ID}','${BRANCH_A}','${number}','2026-12-12','treasury guard','true');
      insert into public.journal_lines(journal_id,account_code,account_id,debit,credit,currency_code)
      values ('${id}',(select account_code from public.chart_of_accounts where id='${drAccount}'),'${drAccount}',${drAmount},0,'EGP'),
             ('${id}',(select account_code from public.chart_of_accounts where id='${crAccount}'),'${crAccount}',0,${crAmount},'EGP');
    `);
    return id;
  };

  const spend = await draft(EXPENSE, 5000, CASH_GL, 5000, 'TRE-GUARD-1');
  await asUser(db, USER_A);
  await expectReject(
    () => db.exec(`select public.post_journal('${spend}')`),
    'a journal crediting an empty cash box must be rejected',
    '23514',
  );

  const fund = await draft(CASH_GL, 5000, EQUITY, 5000, 'TRE-GUARD-2');
  await asUser(db, USER_A);
  await db.exec(`select public.post_journal('${fund}')`);
  await db.exec(`select public.post_journal('${spend}')`);

  await asSuperuser(db);
  const bal = (await db.query(`
    select round(sum(l.debit-l.credit),2) as v from public.journal_lines l
    join public.journals j on j.id=l.journal_id and j.status='posted'
    where l.account_id='${CASH_GL}'
  `)).rows[0];
  assert.equal(Number(bal.v), 0, 'funded cash box nets to zero after the expense');
  await db.close();
});

test('final subcontract receipt closes the material custody loop (INV-R01)', async () => {
  const db = await openDb();
  const FG = randomUUID();
  const MATERIAL = randomUUID();
  const JOB = randomUUID();
  const SUB = randomUUID();
  const WH_FG = randomUUID();
  await asSuperuser(db);
  await db.exec(`
    insert into public.units_of_measure(code,name_ar,name_en) values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG_ID}','finished_good','منتج تام','Finished Good',true),
           ('${ORG_ID}','raw_material','خام','Raw Material',true)
    on conflict (organization_id,code) do nothing;
    insert into public.permissions(code,description_ar,description_en)
    values ('subcontracting.manage','إدارة التعهيد','Manage subcontracting'),('inventory.move','حركة المخزون','Move inventory')
    on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id,p.id from public.roles r cross join public.permissions p
    where r.code='dbtest_accountant' and p.code in ('subcontracting.manage','inventory.move') on conflict do nothing;
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind)
    values ('${SUB}','${ORG_ID}','SUB-CUSTODY','متعهد','Subcontractor','subcontractor');
    insert into public.products(id,organization_id,sku,name_ar,product_kind,base_unit)
    values ('${FG}','${ORG_ID}','FG-CUSTODY','منتج','finished_good','piece'),
           ('${MATERIAL}','${ORG_ID}','RM-CUSTODY','خامة','raw_material','piece');
    insert into public.warehouses(id,branch_id,code,name_ar,name_en,warehouse_type)
    values ('${WH_FG}','${BRANCH_A}','WH-CUSTODY','مخزن تام','Finished','finished_goods');
    insert into public.chart_of_accounts(organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${ORG_ID}','1320','مخزون إنتاج تام','Finished Goods','asset','debit'),
           ('${ORG_ID}','1310','تحت التشغيل','WIP','asset','debit')
    on conflict (organization_id,account_code) do nothing;
    insert into public.subcontract_jobs(id,organization_id,branch_id,job_number,subcontractor_id,product_id,planned_quantity,status)
    values ('${JOB}','${ORG_ID}','${BRANCH_A}','JOB-CUSTODY-1','${SUB}','${FG}',10,'ready_to_receive');
    insert into public.subcontract_job_materials(subcontract_job_id,material_product_id,unit_code,planned_quantity,sent_quantity,consumed_quantity,returned_quantity,waste_quantity,unit_cost)
    values ('${JOB}','${MATERIAL}','piece',10,10,0,0,0,12);
  `);
  await asUser(db, USER_A);
  await db.exec(`select private.receive_subcontract_output_impl('${JOB}','${WH_FG}',10,10,0,'2026-12-12','custody loop')`);
  await asSuperuser(db);
  const mat = (await db.query(`
    select sent_quantity,consumed_quantity,returned_quantity,waste_quantity
    from public.subcontract_job_materials where subcontract_job_id='${JOB}'
  `)).rows[0];
  assert.equal(Number(mat.consumed_quantity), Number(mat.sent_quantity), 'custody must be fully consumed at completion');
  const tx = (await db.query(`
    select movement_type,quantity from public.subcontract_job_material_transactions where subcontract_job_id='${JOB}'
  `)).rows;
  assert.equal(tx.length, 1);
  assert.equal(tx[0].movement_type, 'consumed');
  assert.equal(Number(tx[0].quantity), 10);
  const job = (await db.query(`select status from public.subcontract_jobs where id='${JOB}'`)).rows[0];
  assert.equal(job.status, 'completed');
  await db.close();
});
