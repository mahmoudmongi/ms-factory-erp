// Manual phase-2 scale measurement (NOT part of check:all): replays all
// migrations on PGlite, seeds synthetic data at two sizes, and times the
// hot aggregates (trial balance, treasury balance conversion, inventory
// valuation, account-statement fetch) with EXPLAIN ANALYZE evidence.
// Run: node scripts/perf-scale.mjs
import { randomUUID } from "node:crypto";
import { createTestDb, asSuperuser } from "../tests/db/harness.mjs";

const ORG = randomUUID(), BRANCH = randomUUID(), WH = randomUUID(), PROD = randomUUID();
const ACC_BANK = randomUUID(), ACC_AR = randomUUID(), ACC_COGS = randomUUID();

const db = await createTestDb();
await asSuperuser(db);
await db.exec(`
  insert into public.organizations(id,code,name_ar,name_en,base_currency) values ('${ORG}','SCALE','اختبار قياس','Scale Test','EGP');
  insert into public.branches(id,organization_id,code,name_ar,name_en) values ('${BRANCH}','${ORG}','MAIN','الرئيسي','Main');
  insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance,allow_posting,is_active) values
    ('${ACC_BANK}','${ORG}','112001','بنك القياس','Scale Bank','asset','debit',true,true),
    ('${ACC_AR}','${ORG}','1200','عملاء القياس','Scale AR','asset','debit',true,true),
    ('${ACC_COGS}','${ORG}','5100','تكلفة القياس','Scale COGS','expense','debit',true,true);
  insert into public.warehouses(id,branch_id,code,name_ar,name_en,warehouse_type,is_active) values ('${WH}','${BRANCH}','WH-SCALE','مخزن القياس','Scale WH','raw_materials',true);
  insert into public.units_of_measure(code,name_ar,name_en) values ('piece','قطعة','Piece') on conflict do nothing;
  insert into public.product_types(organization_id,code,name_ar,name_en,is_system) values ('${ORG}','finished_good','منتج','Finished',true) on conflict do nothing;
  insert into public.products(id,organization_id,sku,name_ar,name_en,product_kind,base_unit,is_active) values ('${PROD}','${ORG}','SCALE-1','صنف القياس','Scale Item','finished_good','piece',true);
`);

async function seedJournals(from, count) {
  await db.exec(`
    insert into public.journals(organization_id,branch_id,journal_number,journal_date,description,status)
    select '${ORG}','${BRANCH}','JV-SCALE-'||g, date '2025-01-01' + (g % 700), 'scale journal','posted' from generate_series(${from}, ${from + count - 1}) g;
    insert into public.journal_lines(journal_id,account_id,account_code,debit,credit,currency_code,exchange_rate,description)
    select j.id,'${ACC_BANK}','112001',100,0,'EGP',1,'scale' from public.journals j where j.journal_number like 'JV-SCALE-%' and j.id not in (select journal_id from public.journal_lines);
    insert into public.journal_lines(journal_id,account_id,account_code,debit,credit,currency_code,exchange_rate,description)
    select j.id,'${ACC_AR}','1200',0,100,'EGP',1,'scale' from public.journals j where j.journal_number like 'JV-SCALE-%' and j.id not in (select journal_id from public.journal_lines where account_code='1200');
  `);
}
async function seedMovements(from, count) {
  await db.exec(`
    insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,movement_type,movement_date,quantity_in,quantity_out,unit_cost,unit_code)
    select '${ORG}','${BRANCH}','${WH}','${PROD}','receipt', date '2025-01-01' + (g % 700), 1, 0, 10, 'piece' from generate_series(${from}, ${from + count - 1}) g;
  `);
}

async function measure(label, sql) {
  const t0 = performance.now();
  const res = await db.query(sql);
  const ms = Math.round(performance.now() - t0);
  console.log(`${label}: ${ms}ms rows=${res.rows?.length ?? 0}`);
  return res;
}
async function explain(label, sql) {
  const res = await db.query(`explain analyze ${sql}`);
  const times = res.rows.map(r => r["QUERY PLAN"]).filter(l => /Execution Time/.test(l));
  console.log(`${label} EXPLAIN -> ${times.join(" | ")}`);
}

const trial = `select jl.account_code, sum(jl.debit) as d, sum(jl.credit) as c from public.journal_lines jl join public.journals j on j.id=jl.journal_id where j.branch_id='${BRANCH}' and j.status='posted' group by jl.account_code order by jl.account_code`;
const treasury = `select jl.account_id, coalesce(sum((jl.debit-jl.credit)/nullif(jl.exchange_rate,0)),0) as balance_currency from public.journal_lines jl join public.journals j on j.id=jl.journal_id where j.branch_id='${BRANCH}' and j.status='posted' group by jl.account_id`;
const valuation = `select product_id, warehouse_id, sum(quantity_in-quantity_out) as qty, sum((quantity_in-quantity_out)*coalesce(unit_cost,0)) as val from public.stock_movements where branch_id='${BRANCH}' group by product_id, warehouse_id`;
const statement = `select id, journal_id, debit, credit from public.journal_lines where account_id='${ACC_BANK}' order by id`;

console.log("seeding stage 1: 20000 journals / 40000 lines / 25000 movements");
await seedJournals(1, 20000);
await seedMovements(1, 25000);
await measure("stage1 trial-balance aggregate", trial);
await measure("stage1 treasury-balance conversion", treasury);
await measure("stage1 inventory valuation aggregate", valuation);
await measure("stage1 statement fetch (all bank lines)", statement);
await explain("stage1 trial-balance", trial);

console.log("seeding stage 2: +80000 journals / +160000 lines / +75000 movements");
await seedJournals(20001, 80000);
await seedMovements(25001, 75000);
await measure("stage2 trial-balance aggregate", trial);
await measure("stage2 treasury-balance conversion", treasury);
await measure("stage2 inventory valuation aggregate", valuation);
await measure("stage2 statement fetch (all bank lines)", statement);
await explain("stage2 trial-balance", trial);
await explain("stage2 valuation", valuation);
console.log("done");
