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
