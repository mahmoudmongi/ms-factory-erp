import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { asSuperuser, createTestDb } from './harness.mjs';

// The owner keeps one rolling open period that the hourly pg_cron job
// (renew-open-financial-periods) extends to "today, Cairo" until it is closed by hand.
// These tests pin that behaviour: renewal never closes a period, never writes anything
// except end_date, and still refuses to let one open period swallow the next.

const ORG = randomUUID();
const BRANCH = randomUUID();
const USER = randomUUID();
const CASH = randomUUID();
const REVENUE = randomUUID();
const JOURNAL = randomUUID();

function cairoToday() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });
}

async function seed(db) {
  await asSuperuser(db);
  await db.exec(`
    insert into public.organizations(id,code,name_ar,name_en) values ('${ORG}','REN','تجديد','Renewal');
    insert into public.branches(id,organization_id,code,name_ar,name_en)
    values ('${BRANCH}','${ORG}','A','أ','A');
    insert into auth.users(id,email) values ('${USER}','renew@dbtest.local');
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${CASH}','${ORG}','1000','نقدية','Cash','asset','debit'),
           ('${REVENUE}','${ORG}','4000','مبيعات','Sales','revenue','credit');
    insert into public.journals(id,organization_id,branch_id,journal_number,journal_date,description)
    values ('${JOURNAL}','${ORG}','${BRANCH}','J-REN-1','2025-02-01','seed');
    insert into public.journal_lines(journal_id,account_code,account_id,debit,credit,currency_code)
    values ('${JOURNAL}','1000','${CASH}',250,0,'EGP'),
           ('${JOURNAL}','4000','${REVENUE}',0,250,'EGP');
  `);
}

async function periodRows(db) {
  const { rows } = await db.query(`
    select period_code, start_date::text as start_date, end_date::text as end_date, status
    from public.financial_periods where organization_id='${ORG}' order by period_code
  `);
  return rows.map(r => ({ ...r, start_date: r.start_date.slice(0, 10), end_date: r.end_date.slice(0, 10) }));
}

async function ledgerSnapshot(db) {
  const { rows } = await db.query(`
    select (select count(*) from public.journals) as journals,
           (select count(*) from public.journal_lines) as lines,
           (select coalesce(sum(debit),0) from public.journal_lines) as debit,
           (select coalesce(sum(credit),0) from public.journal_lines) as credit,
           (select count(*) from public.audit_log) as audit
  `);
  return {
    journals: Number(rows[0].journals),
    lines: Number(rows[0].lines),
    debit: Number(rows[0].debit),
    credit: Number(rows[0].credit),
    audit: Number(rows[0].audit),
  };
}

test('expired open period rolls forward to today and leaves the ledger untouched', async () => {
  const db = await createTestDb();
  await seed(db);
  await db.exec(`
    insert into public.financial_periods(organization_id,period_code,start_date,end_date,status)
    values ('${ORG}','REN-1','2025-01-01','2025-06-30','open');
  `);
  const before = await ledgerSnapshot(db);

  await asSuperuser(db);
  await db.exec('select private.renew_open_financial_periods();');

  const [period] = await periodRows(db);
  assert.equal(period.status, 'open', 'renewal must never close a period');
  assert.equal(period.end_date, cairoToday(), 'open period must be extended to today (Cairo)');
  assert.deepEqual(await ledgerSnapshot(db), before, 'renewal may only touch financial_periods.end_date');
  await db.close();
});

test('renewal keeps an open period from swallowing the next open period', async () => {
  const db = await createTestDb();
  await seed(db);
  await db.exec(`
    insert into public.financial_periods(organization_id,period_code,start_date,end_date,status)
    values ('${ORG}','REN-A','2025-01-01','2025-03-31','open'),
           ('${ORG}','REN-B','2025-04-01','2025-04-30','open');
  `);
  await asSuperuser(db);
  await db.exec('select private.renew_open_financial_periods();');

  const rows = await periodRows(db);
  assert.equal(rows[0].end_date, '2025-03-31', 'earlier period stops the day before the next one starts');
  assert.equal(rows[1].end_date, cairoToday(), 'latest open period extends to today');
  await db.close();
});

test('renewal ignores closed periods and is a no-op when the open period already covers today', async () => {
  const db = await createTestDb();
  await seed(db);
  await db.exec(`
    insert into public.financial_periods(organization_id,period_code,start_date,end_date,status)
    values ('${ORG}','REN-CLOSED','2024-01-01','2024-12-31','closed'),
           ('${ORG}','REN-OPEN','2025-01-01',current_date + 30,'open');
  `);
  await asSuperuser(db);
  const { rows } = await db.query('select private.renew_open_financial_periods() as updated');
  assert.equal(Number(rows[0].updated), 0, 'nothing to do when the open period already reaches today');

  const periods = await periodRows(db);
  assert.equal(periods.find(p => p.period_code === 'REN-CLOSED').end_date, '2024-12-31', 'closed periods keep their end date');
  await db.close();
});
