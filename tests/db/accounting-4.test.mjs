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

test('dashboard server aggregates use control-account party balances', async () => {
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
  // Party balances now come from the 1200/2100 control accounts, so they tie
  // to GL even when an imported voucher amount differs from its journal line.
  assert.equal(balanceByParty[CUSTOMER], 1849, 'GL 1200: 930 sale +999 linked receipt +20 manual debit -100 manual credit settlement');
  assert.equal(balanceByParty[SUPPLIER], 60, 'GL 2100: 60 manual debit settlement');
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
    insert into public.journal_lines(journal_id,account_code,account_id,party_id,debit,credit,currency_code,exchange_rate,description)
    values ('${JOURNAL}','1300','${ACCT['1300']}',null,930,0,'EGP',1,'Accepted inventory received'),
           ('${JOURNAL}','2100','${ACCT['2100']}','${PARTY}',0,930,'EGP',1,'Accounts payable');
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
    insert into public.journal_lines(journal_id,account_code,account_id,party_id,debit,credit,currency_code,exchange_rate,description)
    values ('${JOURNAL}','1300','${ACCT['1300']}',null,1000,0,'EGP',1,'Inventory'),
           ('${JOURNAL}','2100','${ACCT['2100']}','${PARTY}',0,1000,'EGP',1,'Accounts payable');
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
