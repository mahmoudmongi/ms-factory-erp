import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { asSuperuser, asUser, createTestDb, expectReject } from './harness.mjs';

// Parity for the operational report RPCs (migration 20261215160000) against
// hand-computed expectations mirroring the previous browser aggregation.

const ORG_ID = randomUUID();
const BRANCH_A = randomUUID();
const BRANCH_B = randomUUID();
const USER_A = randomUUID();
const CUSTOMER = randomUUID();
const SUPPLIER = randomUUID();
const SUB = randomUUID();
const PRODUCT = randomUUID();
const WH = randomUUID();
const CASH_BOX = randomUUID();
const CASH_ID = randomUUID();
const SI1 = randomUUID();
const SI2 = randomUUID();
const PI1 = randomUUID();
const SR1 = randomUUID();
const PR1 = randomUUID();
const CD_REC = randomUUID();
const CD_REF = randomUUID();
const PO1 = randomUUID();
const JOB1 = randomUUID();

async function seed(db) {
  await asSuperuser(db);
  await db.exec(`
    insert into public.organizations(id,code,name_ar,name_en,base_currency)
    values ('${ORG_ID}','RPTEST','اختبار تقارير','Report Test','EGP');
    insert into public.branches(id,organization_id,code,name_ar,name_en)
    values ('${BRANCH_A}','${ORG_ID}','A','فرع أ','Branch A'),
           ('${BRANCH_B}','${ORG_ID}','B','فرع ب','Branch B');
    insert into auth.users(id,email) values ('${USER_A}','rp@dbtest.local');
    insert into public.roles(code,name_ar,name_en)
    values ('dbtest_reports','محاسب تقارير','Report Accountant') on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id, p.id from public.roles r cross join public.permissions p
    where r.code='dbtest_reports' on conflict do nothing;
    insert into public.user_roles(user_id,role_id)
    select u.id, r.id from (values ('${USER_A}'::uuid)) u(id)
    cross join public.roles r where r.code='dbtest_reports';
    insert into public.user_branch_access(user_id,branch_id) values ('${USER_A}','${BRANCH_A}');
    insert into public.currencies(code,name_ar,name_en) values ('USD','دولار أمريكي','US Dollar') on conflict do nothing;
    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind,credit_limit)
    values ('${CUSTOMER}','${ORG_ID}','C-RP','عميل تقارير','Report Customer','customer',0),
           ('${SUPPLIER}','${ORG_ID}','S-RP','مورد تقارير','Report Supplier','supplier',0),
           ('${SUB}','${ORG_ID}','SUB-RP','مصنع تقارير','Report Plant','subcontractor',0);
    insert into public.units_of_measure(code,name_ar,name_en) values ('piece','قطعة','Piece') on conflict (code) do nothing;
    insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
    values ('${ORG_ID}','finished_good','منتج تام','Finished Good',true) on conflict (organization_id,code) do nothing;
    insert into public.products(id,organization_id,sku,name_ar,name_en,product_kind,base_unit)
    values ('${PRODUCT}','${ORG_ID}','FG-RP','منتج تقارير','Report Product','finished_good','piece');
    insert into public.warehouses(id,branch_id,code,name_ar,name_en,warehouse_type)
    values ('${WH}','${BRANCH_A}','WH-RP','مخزن تقارير','Report WH','finished_goods');
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${CASH_ID}','${ORG_ID}','1000','نقدية','Cash','asset','debit');
    insert into public.cash_boxes(id,branch_id,account_code,name_ar,name_en,currency_code,gl_account_id)
    values ('${CASH_BOX}','${BRANCH_A}','CASH-RP','خزينة تقارير','Report Cash','EGP','${CASH_ID}');
    -- SI1: lines 950, discount 20, tax 70 (excl-tax report total 930), rate 1
    -- SI2: lines 200, rate 2 (report total 400) ; PI1: lines 220, discount 10, rate 2 (420)
    insert into public.documents(id,organization_id,branch_id,document_type,document_number,document_date,due_date,party_id,currency_code,exchange_rate,status,header_discount_amount,tax_amount)
    values ('${SI1}','${ORG_ID}','${BRANCH_A}','sales_invoice','SI-RP-1','2026-12-05','2026-12-20','${CUSTOMER}','EGP',1,'posted',20,70),
           ('${SI2}','${ORG_ID}','${BRANCH_A}','sales_invoice','SI-RP-2','2026-12-06','2026-12-21','${CUSTOMER}','USD',2,'posted',0,0),
           ('${PI1}','${ORG_ID}','${BRANCH_A}','purchase_invoice','PI-RP-1','2026-12-06','2026-12-21','${SUPPLIER}','USD',2,'posted',10,0);
    insert into public.document_lines(document_id,product_id,quantity,unit_price,discount_amount,line_total)
    values ('${SI1}','${PRODUCT}',2,475,0,950),
           ('${SI2}','${PRODUCT}',1,200,0,200),
           ('${PI1}','${PRODUCT}',3,100,0,220);
    insert into public.journals(id,organization_id,branch_id,journal_number,journal_date,description,status)
    values ('${randomUUID()}','${ORG_ID}','${BRANCH_A}','J-RP-SI1','2026-12-05','sale','posted'),
           ('${randomUUID()}','${ORG_ID}','${BRANCH_A}','J-RP-SI2','2026-12-06','sale','posted');
    insert into public.sales_invoices(document_id,journal_id,posted_at)
    select '${SI1}', id, now() from public.journals where journal_number='J-RP-SI1';
    insert into public.sales_invoices(document_id,journal_id,posted_at)
    select '${SI2}', id, now() from public.journals where journal_number='J-RP-SI2';
    insert into public.purchase_invoices(document_id,warehouse_id) values ('${PI1}','${WH}');
    insert into public.sales_returns(id,organization_id,branch_id,party_id,sales_invoice_document_id,warehouse_id,return_number,return_date,currency_code,exchange_rate,total_amount,status)
    values ('${SR1}','${ORG_ID}','${BRANCH_A}','${CUSTOMER}','${SI1}','${WH}','SR-RP-1','2026-12-07','EGP',1,100,'posted');
    insert into public.purchase_returns(id,organization_id,branch_id,party_id,purchase_invoice_document_id,warehouse_id,return_number,return_date,currency_code,exchange_rate,total_amount,status)
    values ('${PR1}','${ORG_ID}','${BRANCH_A}','${SUPPLIER}','${PI1}','${WH}','PR-RP-1','2026-12-08','USD',2,30,'posted');
    insert into public.cash_documents(id,organization_id,branch_id,document_type,document_number,document_date,payment_method,cash_box_id,party_id,currency_code,exchange_rate,amount,status,journal_id)
    values ('${CD_REC}','${ORG_ID}','${BRANCH_A}','receipt','REC-RP-1','2026-12-09','cash','${CASH_BOX}','${CUSTOMER}','EGP',1,150,'posted',null),
           ('${CD_REF}','${ORG_ID}','${BRANCH_A}','customer_refund','REF-RP-1','2026-12-11','cash','${CASH_BOX}','${CUSTOMER}','EGP',1,25,'posted',null);
    insert into public.cash_document_allocations(cash_document_id,invoice_document_id,allocated_amount)
    values ('${CD_REC}','${SI1}',150);
    insert into public.cash_document_return_allocations(cash_document_id,sales_return_id,allocated_amount)
    values ('${CD_REF}','${SR1}',25);
    insert into public.production_orders(id,organization_id,branch_id,order_number,product_id,planned_quantity,status,created_at)
    values ('${PO1}','${ORG_ID}','${BRANCH_A}','PO-RP-1','${PRODUCT}',10,'released','2026-12-01T00:00:00Z');
    insert into public.production_receipts(id,production_order_id,product_id,warehouse_id,receipt_date,received_quantity,accepted_quantity,rejected_quantity,unit_cost)
    values ('${randomUUID()}','${PO1}','${PRODUCT}','${WH}','2026-12-10',4,3,1,50);
    insert into public.subcontract_jobs(id,organization_id,branch_id,job_number,subcontractor_id,product_id,planned_quantity,labor_cost,status,created_at)
    values ('${JOB1}','${ORG_ID}','${BRANCH_A}','JOB-RP-1','${SUB}','${PRODUCT}',10,50,'in_progress','2026-12-01T00:00:00Z');
    insert into public.subcontract_job_receipts(id,subcontract_job_id,product_id,warehouse_id,receipt_date,received_quantity,accepted_quantity,rejected_quantity,unit_cost)
    values ('${randomUUID()}','${JOB1}','${PRODUCT}','${WH}','2026-12-12',5,4,1,10);
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${randomUUID()}','${ORG_ID}','1310','إنتاج تحت التشغيل','WIP','asset','debit'),
           ('${randomUUID()}','${ORG_ID}','2210','تكاليف مستحقة','Accrued Costs','liability','credit');
    insert into public.financial_periods(organization_id,period_code,start_date,end_date,status)
    values ('${ORG_ID}','RPTEST-2026-12','2026-12-01','2026-12-31','open');
    select set_config('request.jwt.claim.sub', '${USER_A}', false);
    insert into public.subcontract_job_costs(subcontract_job_id,cost_type,description,amount,currency_code,exchange_rate,cost_date)
    values ('${JOB1}','labor','test cost',100,'USD',2,'2026-12-12');
    select set_config('request.jwt.claim.sub', '', false);
    -- Stock for valuation avg cost: in 10 @ 5 (layer value 50, qty 10 -> avg 5)
    insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,movement_date,movement_type,quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base)
    values ('${ORG_ID}','${BRANCH_A}','${WH}','${PRODUCT}','2026-12-01T10:00:00Z','purchase_in',10,0,5,'${USER_A}',10,'piece',1);
  `);
  // Live Supabase grants SELECT on these to authenticated (verified on QA);
  // the replayed migration history alone does not recreate those grants.
  await asSuperuser(db);
  await db.exec(`grant select on public.stock_movements, public.stock_cost_layers, public.inventory_valuation to authenticated;`);
}

async function openDb() {
  const db = await createTestDb();
  await seed(db);
  return db;
}

test('report RPCs: document totals, returns, treasury, daily flow match browser math', async () => {
  const db = await openDb();
  await asUser(db, USER_A);
  const { rows: sales } = await db.query(`select * from public.report_document_totals('${BRANCH_A}','sales_invoice')`);
  assert.equal(sales.length, 2);
  assert.equal(Number(sales.find(r => r.id === SI1).amount_base), 930);
  assert.equal(Number(sales.find(r => r.id === SI2).amount_base), 400);
  const { rows: purchases } = await db.query(`select * from public.report_document_totals('${BRANCH_A}','purchase_invoice')`);
  assert.equal(Number(purchases[0].amount_base), 420);

  const { rows: top } = await db.query(`select * from public.report_top_parties('${BRANCH_A}','sales_invoice')`);
  assert.equal(top.length, 1);
  assert.equal(Number(top[0].amount_base), 1330);
  assert.equal(Number(top[0].doc_count), 2);

  const { rows: returns } = await db.query(`select * from public.report_returns_rows('${BRANCH_A}')`);
  assert.equal(returns.length, 2);
  assert.equal(Number(returns.find(r => r.kind === 'sales').amount_base), 100);
  assert.equal(Number(returns.find(r => r.kind === 'purchase').amount_base), 60);

  const { rows: treasury } = await db.query(`select * from public.report_treasury_rows('${BRANCH_A}')`);
  assert.equal(treasury.length, 2);
  assert.equal(Number(treasury.find(r => r.id === CD_REC).amount_base), 150);

  const { rows: daily } = await db.query(`select * from public.report_daily_cash_flow('${BRANCH_A}')`);
  const isoDay = (v) => v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10);
  const d09 = daily.find(r => isoDay(r.doc_date) === '2026-12-09');
  assert.equal(Number(d09.inflow_base), 150);
  assert.equal(Number(d09.outflow_base), 0);
  const d11 = daily.find(r => isoDay(r.doc_date) === '2026-12-11');
  assert.equal(Number(d11.inflow_base), 0);
  assert.equal(Number(d11.outflow_base), 25);
  await db.close();
});

test('report RPCs: production, subcontracting and top-products aggregates', async () => {
  const db = await openDb();
  await asUser(db, USER_A);
  const { rows: prod } = await db.query(`select * from public.report_production_rows('${BRANCH_A}')`);
  assert.equal(prod.length, 1);
  assert.equal(Number(prod[0].received_sum), 4);
  assert.equal(Number(prod[0].accepted_sum), 3);
  assert.equal(Number(prod[0].rejected_sum), 1);

  const { rows: sub } = await db.query(`select * from public.report_subcontracting_rows('${BRANCH_A}')`);
  assert.equal(sub.length, 1);
  assert.equal(Number(sub[0].accepted_sum), 4);
  assert.equal(Number(sub[0].cost_base), 250); // labor 50 + cost 100*2

  const { rows: top } = await db.query(`select * from public.report_top_products('${BRANCH_A}')`);
  assert.equal(top.length, 1);
  assert.equal(Number(top[0].quantity), 3);
  assert.equal(Number(top[0].revenue_base), 1330); // (950-20)*1 + 200*2
  assert.equal(Number(top[0].cost_base), 15); // qty 3 * avg cost 5
  assert.equal(Number(top[0].profit_base), 1315);
  await db.close();
});

test('report RPCs: movement ledger joins names and values server-side', async () => {
  const db = await openDb();
  await asUser(db, USER_A);
  const { rows } = await db.query(`select * from public.report_movement_ledger('${BRANCH_A}')`);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].sku, 'FG-RP');
  assert.equal(Number(rows[0].quantity_in), 10);
  assert.equal(Number(rows[0].value_base), 50); // (10-0)*5
  const { rows: ranged } = await db.query(
    `select * from public.report_movement_ledger('${BRANCH_A}','2026-12-02T00:00:00Z','2026-12-31T00:00:00Z')`);
  assert.equal(ranged.length, 0);
  await db.close();
});

test('report RPCs: invoice remaining excludes tax and manual journals (aging math)', async () => {
  const db = await openDb();
  await asUser(db, USER_A);
  const { rows } = await db.query(`select * from public.report_invoice_remaining('${BRANCH_A}','sales_invoice','2026-12-31')`);
  const byId = new Map(rows.map(r => [r.id, r]));
  // SI1: excl-tax net 930 - paid 150 - returned 100 + refunded 25 = 705
  assert.equal(Number(byId.get(SI1).remaining_base), 705);
  // SI2: 200 * rate 2 = 400
  assert.equal(Number(byId.get(SI2).remaining_base), 400);
  await expectReject(() => db.query(`select * from public.report_document_totals('${BRANCH_B}','sales_invoice')`),
    'branch without access must be rejected', '42501');
  await asSuperuser(db);
  const { rows: priv } = await db.query(
    `select has_function_privilege('anon','public.report_document_totals(uuid,text,date,date)','EXECUTE') as allowed`);
  assert.equal(priv[0].allowed, false);
  await db.close();
});

test('dashboard summary RPCs: inventory totals and party kinds are server-side', async () => {
  const db = await openDb();
  await asUser(db, USER_A);
  const { rows } = await db.query(`select * from public.dashboard_inventory_summary('${BRANCH_A}')`);
  assert.equal(rows.length, 1);
  assert.equal(Number(rows[0].total_value), 50);
  assert.equal(Number(rows[0].item_count), 1);
  assert.equal(Number(rows[0].total_units), 10);
  assert.equal(Number(rows[0].low_stock_count), 0);
  assert.equal(rows[0].warehouses.length, 1);
  assert.equal(Number(rows[0].warehouses[0].value), 50);

  const { rows: kinds } = await db.query(`select * from public.dashboard_party_kind_counts('${ORG_ID}')`);
  assert.equal(Number(kinds[0].customers), 1);
  assert.equal(Number(kinds[0].suppliers), 1);

  const { rows: priv } = await db.query(`
    select has_function_privilege('anon','public.dashboard_inventory_summary(uuid)','EXECUTE') as inventory_allowed,
           has_function_privilege('anon','public.dashboard_party_kind_counts(uuid)','EXECUTE') as parties_allowed`);
  assert.equal(priv[0].inventory_allowed, false);
  assert.equal(priv[0].parties_allowed, false);
  await db.close();
});
test('report RPCs: returnable invoices picker lists only invoices with available quantity', async () => {


  const db = await openDb();
  await asSuperuser(db);
  const { rows: lineRows } = await db.query(`select id from public.document_lines where document_id='${SI1}'`);
  await db.exec(`insert into public.sales_invoice_allocations(invoice_line_id,quantity) values ('${lineRows[0].id}',2)`);
  await asUser(db, USER_A);
  const { rows } = await db.query(`select * from public.report_returnable_invoices('${BRANCH_A}','sales')`);
  assert.deepEqual(rows.map(r => r.id), [SI1], 'only the invoice with a returnable allocation is listed (SI2 has none)');
  const { rows: purch } = await db.query(`select * from public.report_returnable_invoices('${BRANCH_A}','purchase')`);
  assert.equal(purch.length, 0, 'no purchase allocations seeded -> empty picker');
  await expectReject(() => db.query(`select * from public.report_returnable_invoices('${BRANCH_A}','bogus')`),
    'invalid kind must be rejected', '22023');
  await db.close();
});

test('display metrics: document activity is grouped without transferring documents', async () => {
  const db = await openDb();
  await asUser(db, USER_A);
  const { rows: activity } = await db.query(`select * from public.dashboard_document_activity('${BRANCH_A}',null,null)`);
  const { rows: docs } = await db.query(`select count(*) as n from public.documents where branch_id='${BRANCH_A}'`);
  assert.equal(Number(activity.find(r => r.row_kind === 'total').document_count), Number(docs[0].n));
  assert.equal(activity.filter(r => r.row_kind === 'month').reduce((n,r) => n+Number(r.document_count),0), Number(docs[0].n));
  const { rows: range } = await db.query(`select * from public.dashboard_document_activity('${BRANCH_A}','2026-12-05','2026-12-05')`);
  assert.equal(Number(range.find(r => r.row_kind === 'total').document_count), 1);
  await db.close();
});

test('display metrics: financial and aging totals match source reports', async () => {
  const db = await openDb();
  await asUser(db, USER_A);
  const { rows: accounts } = await db.query(`select * from public.dashboard_journal_account_totals('${BRANCH_A}',null,null)`);
  const { rows: perf } = await db.query(`select * from public.dashboard_financial_performance('${BRANCH_A}',null,null)`);
  const sum = (kind, sign) => accounts.filter(r=>r.account_type===kind)
    .reduce((n,r)=>n+sign*(Number(r.period_credit)-Number(r.period_debit)),0);
  assert.equal(Number(perf[0].revenue),sum('revenue',1));
  assert.equal(Number(perf[0].costs),sum('cost_of_sales',-1));
  assert.equal(Number(perf[0].expenses),sum('expense',-1));
  assert.equal(Number(perf[0].net),sum('revenue',1)-sum('cost_of_sales',-1)-sum('expense',-1));
  const { rows: invoices } = await db.query(`select * from public.dashboard_invoice_outstanding('${BRANCH_A}','2026-12-31')`);
  const { rows: aging } = await db.query(`select * from public.dashboard_invoice_aging('${BRANCH_A}','2026-12-31')`);
  const base = r => Number(r.remaining)*Number(r.exchange_rate||1);
  assert.equal(Number(aging[0].receivables),invoices.filter(r=>r.document_type==='sales_invoice').reduce((n,r)=>n+base(r),0));
  assert.equal(Number(aging[0].payables),invoices.filter(r=>r.document_type!=='sales_invoice').reduce((n,r)=>n+base(r),0));
  const { rows: overdue } = await db.query(`select count(*) as n from public.dashboard_invoice_outstanding('${BRANCH_A}','2026-12-31') where remaining>0.005 and due_date<'2026-12-31'`);
  assert.equal(Number(aging[0].overdue_count),Number(overdue[0].n));
  const { rows: ledger } = await db.query(`select * from public.party_balances('${ORG_ID}','2026-12-31')`);
  const { rows: totals } = await db.query(`select * from public.dashboard_party_balance_totals('${ORG_ID}','2026-12-31')`);
  assert.equal(Number(totals[0].receivables),ledger.reduce((n,r)=>n+Math.max(Number(r.balance),0),0));
  assert.equal(Number(totals[0].payables),ledger.reduce((n,r)=>n+Math.max(-Number(r.balance),0),0));
  const { rows: parties } = await db.query(`select * from public.report_party_aging_summary('${BRANCH_A}','2026-12-31')`);
  const customer = parties.find(r=>r.party_id===CUSTOMER);
  assert.equal(Number(customer.document_count),2);
  assert.equal(Number(customer.receivable),Math.max(Number(ledger.find(r=>r.party_id===CUSTOMER)?.balance||0),0));
  await db.close();
});

test('display metrics: cash history supplies running balances', async () => {
  const db = await openDb();
  await asUser(db, USER_A);
  const { rows: original } = await db.query(`select * from public.dashboard_cash_monthly('${BRANCH_A}','2026-12-31',array['${CASH_ID}'::uuid],array[]::uuid[])`);
  const { rows: history } = await db.query(`select * from public.dashboard_cash_history('${BRANCH_A}','2026-12-31')`);
  let cash=0,bank=0;
  assert.equal(history.length,original.length);
  for(let i=0;i<history.length;i++){
    cash+=Number(original[i].cash_net);bank+=Number(original[i].bank_net);
    assert.equal(history[i].month_key,original[i].month_key);
    assert.equal(Number(history[i].cash_balance),cash);
    assert.equal(Number(history[i].bank_balance),bank);
    assert.equal(Number(history[i].balance),cash+bank);
  }
  await db.close();
});

test('display metrics: compact finance and treasury contracts match source values', async () => {
  const db = await openDb();
  await asUser(db, USER_A);
  const { rows: display } = await db.query(`select * from public.dashboard_finance_display('${BRANCH_A}',null,null,true)`);
  const { rows: source } = await db.query(`select * from public.dashboard_finance_summary('${BRANCH_A}',null,null)`);
  const counts=source.find(r=>r.row_kind==='counts');
  assert.equal(Number(display[0].metrics.sales_count),Number(counts.sales_count));
  assert.equal(Number(display[0].metrics.purchase_count),Number(counts.purchase_count));
  assert.equal(Number(display[0].metrics.sales_returns),source.filter(r=>r.row_kind==='month').reduce((n,r)=>n+Number(r.sales_returns),0));
  const currency=display[0].summary_rows.find(r=>r.row_kind==='currency'&&r.currency_code==='EGP');
  assert.equal(Number(currency.net_sales),Number(currency.sales_amount)-Number(currency.sales_returns));
  const { rows: noRanks } = await db.query(`select * from public.dashboard_finance_display('${BRANCH_A}',null,null,false)`);
  assert.ok(noRanks[0].summary_rows.every(r=>['currency','month'].includes(r.row_kind)));
  const { rows: balances } = await db.query(`select * from public.get_treasury_balances('${BRANCH_A}')`);
  const { rows: treasury } = await db.query(`select * from public.dashboard_treasury_display('${BRANCH_A}')`);
  const cash=balances.find(r=>r.account_id===CASH_ID);
  assert.equal(Number(treasury[0].cash),Number(cash?.balance_base||0));
  const { rows: aging } = await db.query(`select * from public.dashboard_receivables_display('${BRANCH_A}','2026-12-31')`);
  const { rows: ledger } = await db.query(`select * from public.dashboard_party_balance_totals('${ORG_ID}','2026-12-31')`);
  assert.equal(Number(aging[0].result.net),Number(ledger[0].receivables)-Number(ledger[0].payables));
  await db.close();
});

test('display metrics: recent documents and party aging expose server totals', async () => {
  const db = await openDb();
  await asUser(db, USER_A);
  const { rows: recent } = await db.query(`select * from public.dashboard_recent_document_display('${BRANCH_A}',array['${SI1}'::uuid])`);
  const { rows: lines } = await db.query(`select sum(line_total) as total from public.document_lines where document_id='${SI1}'`);
  const { rows: doc } = await db.query(`select header_discount_amount from public.documents where id='${SI1}'`);
  assert.equal(recent.length,1);
  assert.equal(Number(recent[0].total),Math.max(0,Number(lines[0].total)-Number(doc[0].header_discount_amount||0)));
  const { rows: display } = await db.query(`select * from public.report_party_aging_display('${BRANCH_A}','2026-12-31')`);
  const { rows: source } = await db.query(`select * from public.report_party_aging_summary('${BRANCH_A}','2026-12-31')`);
  assert.equal(Number(display[0].metrics.count),source.length);
  assert.equal(Number(display[0].metrics.total),source.reduce((n,r)=>n+Number(r.receivable),0));
  assert.equal(display[0].rows.length,source.length);
  await db.close();
});

test('display metrics: operational summaries match stock movement totals', async () => {
  const db = await openDb();
  await asUser(db, USER_A);
  const { rows: display } = await db.query(`select * from public.dashboard_operational_display('${BRANCH_A}',null,null)`);
  const { rows: movements } = await db.query(`select * from public.dashboard_stock_movement_summary('${BRANCH_A}',null,null)`);
  const production=movements.filter(r=>r.movement_type==='production_receipt');
  assert.equal(Number(display[0].metrics.manufactured),production.reduce((n,r)=>n+Number(r.total_value),0));
  assert.equal(Number(display[0].metrics.production_count),production.reduce((n,r)=>n+Number(r.movement_count),0));
  await db.close();
});

test('display metrics: initial dashboard returns counts and only recent headers', async () => {
  const db = await openDb();
  await asUser(db, USER_A);
  const { rows: display } = await db.query(`select * from public.dashboard_core_display('${BRANCH_A}')`);
  const { rows: docs } = await db.query(`select count(*) as n from public.documents where branch_id='${BRANCH_A}'`);
  assert.equal(Number(display[0].stats.documents),Number(docs[0].n));
  assert.ok(display[0].recent.length<=8);
  await db.close();
});

test('display metrics: accounting statements and cash flow match source rows', async () => {
  const db=await openDb();
  await asUser(db,USER_A);
  const { rows: source }=await db.query(`select * from public.accounting_financial_statement('${BRANCH_A}','1900-01-01','2026-12-31','trial_balance')`);
  const { rows: display }=await db.query(`select * from public.accounting_statement_display('${BRANCH_A}','1900-01-01','2026-12-31','trial_balance')`);
  assert.equal(Number(display[0].metrics.total),source.reduce((n,r)=>n+Number(r.closing_debit||0),0));
  assert.equal(Number(display[0].metrics.secondary),source.reduce((n,r)=>n+Number(r.closing_credit||0),0));
  const { rows: flow }=await db.query(`select * from public.report_cash_flow_display('${BRANCH_A}','1900-01-01','2026-12-31')`);
  assert.equal(Number(flow[0].metrics.count),flow[0].rows.length);
  const { rows: aging }=await db.query(`select * from public.report_invoice_aging_display('${BRANCH_A}','sales_invoice','2026-12-31')`);
  assert.equal(Number(aging[0].metrics.total),aging[0].rows.reduce((n,r)=>n+Number(r.remaining_base),0));
  await db.close();
});

test('display metrics: accounting workspace totals agree with statement rows', async () => {
  const db=await openDb();
  await asUser(db,USER_A);
  const { rows: display }=await db.query(`select * from public.accounting_workspace_display('${BRANCH_A}','1900-01-01','2026-12-31','income_statement')`);
  const d=display[0];
  assert.equal(Number(d.metrics.periodDebit),d.rows.reduce((n,r)=>n+Number(r.period_debit||0),0));
  assert.equal(Number(d.metrics.periodCredit),d.rows.reduce((n,r)=>n+Number(r.period_credit||0),0));
  await db.close();
});

test('display metrics: journal totals match the journal lines', async () => {
  const db=await openDb();
  await asUser(db,USER_A);
  const { rows: journals }=await db.query(`select id from public.journals where branch_id='${BRANCH_A}' limit 1`);
  if(journals.length){
    const id=journals[0].id;
    const { rows: display }=await db.query(`select * from public.accounting_journal_display('${BRANCH_A}',array['${id}'::uuid])`);
    const { rows: lines }=await db.query(`select sum(debit) as debit,sum(credit) as credit from public.journal_lines where journal_id='${id}'`);
    assert.equal(Number(display[0].debit),Number(lines[0].debit||0));
    assert.equal(Number(display[0].credit),Number(lines[0].credit||0));
  }
  await db.close();
});

test('display metrics: treasury statement provides running balances', async () => {
  const db=await openDb();
  await asUser(db,USER_A);
  const { rows: display }=await db.query(`select * from public.treasury_statement_display('${BRANCH_A}','${CASH_ID}','2026-01-01','2026-12-31')`);
  if(display.length){
    let balance=Number(display[0].opening_balance);
    for(const row of display){
      balance+=Number(row.row_data.debit||0)-Number(row.row_data.credit||0);
      assert.equal(Number(row.running_balance),balance);
    }
  }
  await db.close();
});

test('display metrics: voucher picker supplies collectible amounts', async () => {
  const db=await openDb();
  await asUser(db,USER_A);
  const { rows: display }=await db.query(`select * from public.treasury_invoice_picker_display('${BRANCH_A}',array['${SI1}'::uuid])`);
  const { rows: source }=await db.query(`select * from public.invoice_settlement_for_branch('${BRANCH_A}',p_invoice_ids=>array['${SI1}'::uuid])`);
  assert.equal(display.length,source.length);
  assert.equal(Number(display[0].collectible_total),Math.max(0,Number(source[0].outstanding_amount)+Number(source[0].paid_amount)-Number(source[0].journal_settled_amount)));
  await db.close();
});

test('display metrics: operational reports supply headline totals', async () => {
  const db=await openDb();
  await asUser(db,USER_A);
  const { rows: display }=await db.query(`select * from public.report_operational_finance_display('${BRANCH_A}','sales',null,null)`);
  const { rows: source }=await db.query(`select * from public.report_document_totals('${BRANCH_A}','sales_invoice',null,null)`);
  assert.equal(Number(display[0].metrics.total),source.reduce((n,r)=>n+Number(r.amount_base||0),0));
  assert.equal(Number(display[0].metrics.count),source.length);
  const { rows: products }=await db.query(`select * from public.report_operational_finance_display('${BRANCH_A}','profitability',null,null)`);
  assert.equal(Number(products[0].metrics.average),Number(products[0].metrics.total)-Number(products[0].metrics.secondary));
  await db.close();
});

test('display metrics: cash and settlement reports return matching totals', async () => {
  const db=await openDb();
  await asUser(db,USER_A);
  const { rows: cash }=await db.query(`select * from public.report_cash_settlement_display('${BRANCH_A}','dailyCashFlow',null,null)`);
  assert.equal(Number(cash[0].metrics.total),cash[0].rows.reduce((n,r)=>n+Number(r.inflow_base||0),0));
  const { rows: invoices }=await db.query(`select * from public.report_cash_settlement_display('${BRANCH_A}','invoiceAllocations',null,null)`);
  assert.equal(Number(invoices[0].metrics.secondary),invoices[0].rows.reduce((n,r)=>n+Number(r.outstanding_amount||0),0));
  await db.close();
});

test('display metrics: workflow summaries match their rows', async () => {
  const db=await openDb();
  await asUser(db,USER_A);
  const { rows: production }=await db.query(`select * from public.report_workflow_display('${BRANCH_A}','production',null,null,'2026-12-31','EGP')`);
  assert.equal(Number(production[0].metrics.total),production[0].rows.reduce((n,r)=>n+Number(r.planned_quantity||0),0));
  const { rows: sub }=await db.query(`select * from public.report_workflow_display('${BRANCH_A}','subcontracting',null,null,'2026-12-31','EGP')`);
  assert.equal(Number(sub[0].metrics.total),sub[0].rows.reduce((n,r)=>n+Number(r.cost_base||0),0));
  const { rows: inv }=await db.query(`select * from public.report_workflow_display('${BRANCH_A}','inventory',null,null,'2026-12-31','EGP')`);
  assert.equal(Number(inv[0].metrics.total),inv[0].rows.reduce((n,r)=>n+Number(r.inventory_value||0),0));
  await db.close();
});

test('display metrics: account drilldown supplies running balances', async () => {
  const db=await openDb();
  await asUser(db,USER_A);
  const { rows: display }=await db.query(`select * from public.report_account_ledger_display('${BRANCH_A}','${CASH_ID}','1900-01-01','2026-12-31')`);
  const d=display[0];
  assert.equal(Number(d.metrics.count),d.rows.length);
  assert.equal(Number(d.metrics.balance),Number(d.metrics.debit)-Number(d.metrics.credit));
  if(d.rows.length)assert.equal(Number(d.rows[d.rows.length-1].running_balance),Number(d.metrics.balance));
  await db.close();
});

test('dashboard drilldowns return rows and server column totals', async () => {
  const db=await openDb();
  await asUser(db,USER_A);
  const keys=['products','warehouses','parties','customersOnly','suppliersOnly','documents',
    'salesInvoices','purchaseInvoices','currency:EGP','cash','bank','wallets','cashBankCombined','cashBoxes',
    'inventoryValue','inventoryItems','lowStock','revenue','net','cashIn','cashOut','expenses','netCash','grossMargin',
    'overdue','dueSoon','overdueSales','overduePurchases','salesReturns','purchaseReturns','periodMoves',
    'receivables','payables','working','openOrders','manufactured','producedReceipts','stockMovements'];
  for(const key of keys){
    const {rows}=await db.query('select * from public.dashboard_drilldown_display($1,$2,null,$3)',[BRANCH_A,key,'2026-12-31']);
    assert.ok(Array.isArray(rows[0].rows),key);
    assert.equal(typeof rows[0].totals,'object',key);
    for(const [column,total] of Object.entries(rows[0].totals)){
      const expected=rows[0].rows.reduce((n,r)=>n+(typeof r[column]==='number'?r[column]:0),0);
      assert.ok(Math.abs(Number(total)-expected)<0.00001, key+': '+column);
    }
  }
  await db.close();
});

test('report table display returns server totals for every report and filtered selection', async () => {
  const db=await openDb();
  await asUser(db,USER_A);
  const kinds=['sales','purchases','returns','treasury','payroll','inventory','production','subcontracting',
    'topCustomers','topSuppliers','topProducts','profitability','partyAging','dailyCashFlow','lowStock',
    'movementLedger','treasuryBalances','invoiceAllocations','arAging','apAging','cashFlow',
    'trialBalance','incomeStatement','balanceSheet','financialPosition'];
  for(const kind of kinds){
    const {rows}=await db.query('select * from public.report_table_display($1,$2,null,null,$3,null,null,$4,$5)',
      [BRANCH_A,kind,'2026-12-31','2026-12-31T23:59:59Z','EGP']);
    assert.ok(Array.isArray(rows[0].rows),kind);
    assert.equal(typeof rows[0].totals,'object',kind);
    const {rows: filtered}=await db.query('select * from public.report_table_display($1,$2,null,null,$3,null,null,$4,$5,$6,true)',
      [BRANCH_A,kind,'2026-12-31','2026-12-31T23:59:59Z','EGP',[]]);
    assert.deepEqual(filtered[0].rows,[],kind);
    assert.deepEqual(filtered[0].totals,{},kind);
  }
  const {rows: sales}=await db.query('select * from public.report_table_display($1,$2,null,null,$3,null,null,$4,$5)',
    [BRANCH_A,'sales','2026-12-31','2026-12-31T23:59:59Z','EGP']);
  if(sales[0].rows.length){
    const first=sales[0].rows[0];
    const {rows: selected}=await db.query('select * from public.report_table_display($1,$2,null,null,$3,null,null,$4,$5,$6,true)',
      [BRANCH_A,'sales','2026-12-31','2026-12-31T23:59:59Z','EGP',[first.id]]);
    assert.equal(Number(selected[0].totals.amount),Number(first.amount_base||0));
  }
  await db.close();
});

test('purchase register provides server totals and page summaries', async () => {
  const db=await openDb();
  await asUser(db,USER_A);
  const {rows}=await db.query('select * from public.purchase_invoice_register_display($1,$2)',[BRANCH_A,[PI1]]);
  assert.equal(rows.length,1);
  assert.equal(Number(rows[0].invoice_total),210);
  assert.equal(Number(rows[0].additional_cost),0);
  assert.equal(Number(rows[0].page_summary.total),210);
  assert.equal(Number(rows[0].page_summary.outstanding),Number(rows[0].outstanding));
  const {rows:detail}=await db.query('select * from public.purchase_invoice_display($1,$2,true)',[BRANCH_A,[PI1]]);
  assert.deepEqual(detail[0].costs,[]);
  await db.close();
});
