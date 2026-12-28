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

test('schema replay: authenticated has no direct INSERT on stock_movements', async () => {
  const db = await openDb();
  const { rows } = await db.query(`
    select has_table_privilege('authenticated','public.stock_movements','INSERT') as allowed
  `);
  assert.equal(rows[0].allowed, false);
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
    insert into public.journal_lines(journal_id,account_code,account_id,party_id,debit,credit,currency_code,exchange_rate,description)
    values ('${JOURNAL}','1200','${ACCT['1200']}','${PARTY}',930,0,'EGP',1,'Accounts receivable'),
           ('${JOURNAL}','4100','${ACCT['4100']}',null,0,1000,'EGP',1,'Sales revenue'),
           ('${JOURNAL}','4110','${ACCT['4110']}',null,70,0,'EGP',1,'Sales discounts given'),
           ('${JOURNAL}','5100','${ACCT['5100']}',null,400,0,'EGP',1,'Cost of goods sold'),
           ('${JOURNAL}','1320','${ACCT['1320']}',null,0,400,'EGP',1,'Inventory issued');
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
