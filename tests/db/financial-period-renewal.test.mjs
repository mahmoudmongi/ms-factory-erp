import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { asSuperuser, asUser, createTestDb } from './harness.mjs';

// Owner decision 2026-12-25: one rolling open period that stays open until it is closed
// by hand, always keeping 90 days of headroom so documents dated ahead post normally.
// private.renew_open_financial_periods runs once a day, private.ensure_financial_period_health
// repairs a missed run every 30 minutes and alerts through error_logs when it cannot.

const ORG = randomUUID();
const BRANCH = randomUUID();
const USER = randomUUID();
const CASH = randomUUID();
const REVENUE = randomUUID();
const JOURNAL = randomUUID();

const HEADROOM_DAYS = 90;

function cairoToday() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });
}

function cairoTargetDays(days) {
  const date = new Date(`${cairoToday()}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function cairoTarget() {
  return cairoTargetDays(HEADROOM_DAYS);
}

async function seed(db) {
  await asSuperuser(db);
  await db.exec(`
    insert into public.organizations(id,code,name_ar,name_en) values ('${ORG}','REN','تجديد','Renewal');
    insert into public.branches(id,organization_id,code,name_ar,name_en)
    values ('${BRANCH}','${ORG}','A','أ','A');
    insert into auth.users(id,email) values ('${USER}','renew@dbtest.local');
    insert into public.permissions(code,description_ar,description_en)
    values ('settings.manage','إدارة الإعدادات','Manage settings'),
           ('accounting.view','عرض المحاسبة','View accounting'),
           ('reports.view','عرض التقارير','View reports')
    on conflict (code) do nothing;
    insert into public.roles(code,name_ar,name_en)
    values ('dbtest_period_manager','مدير فترات','Period Manager') on conflict (code) do nothing;
    insert into public.role_permissions(role_id,permission_id)
    select r.id,p.id from public.roles r cross join public.permissions p
    where r.code='dbtest_period_manager' and p.code in ('settings.manage','accounting.view','reports.view') on conflict do nothing;
    insert into public.user_roles(user_id,role_id)
    select u.id,r.id from (values ('${USER}'::uuid)) u(id)
    cross join public.roles r where r.code='dbtest_period_manager';
    insert into public.user_branch_access(user_id,branch_id) values ('${USER}','${BRANCH}');
    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
    values ('${CASH}','${ORG}','1000','نقدية','Cash','asset','debit'),
           ('${REVENUE}','${ORG}','4000','مبيعات','Sales','revenue','credit'),
           ('${randomUUID()}','${ORG}','3200','أرباح محتجزة','Retained Earnings','equity','credit');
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

test('expired open period rolls forward to today + 90 days and leaves the ledger untouched', async () => {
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
  assert.equal(period.end_date, cairoTarget(), 'open period keeps a 90-day headroom from today (Cairo)');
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
  assert.equal(rows[1].end_date, cairoTarget(), 'latest open period keeps the full headroom');
  await db.close();
});

test('renewal ignores closed periods and is a no-op when the headroom is already there', async () => {
  const db = await createTestDb();
  await seed(db);
  await db.exec(`
    insert into public.financial_periods(organization_id,period_code,start_date,end_date,status)
    values ('${ORG}','REN-CLOSED','2024-01-01','2024-12-31','closed'),
           ('${ORG}','REN-OPEN','2025-01-01',current_date + 120,'open');
  `);
  await asSuperuser(db);
  const { rows } = await db.query('select private.renew_open_financial_periods() as updated');
  assert.equal(Number(rows[0].updated), 1, 'a period sitting above the target is pulled back to it');

  const again = await db.query('select private.renew_open_financial_periods() as updated');
  assert.equal(Number(again.rows[0].updated), 0, 'nothing to do once the target is reached');

  const periods = await periodRows(db);
  assert.equal(periods.find(p => p.period_code === 'REN-CLOSED').end_date, '2024-12-31', 'closed periods keep their end date');
  assert.equal(periods.find(p => p.period_code === 'REN-OPEN').end_date, cairoTarget());
  await db.close();
});

test('watchdog repairs a missed renewal and reports a healthy period', async () => {
  const db = await createTestDb();
  await seed(db);
  await db.exec(`
    insert into public.financial_periods(organization_id,period_code,start_date,end_date,status)
    values ('${ORG}','REN-1','2025-01-01','2025-06-30','open');
  `);
  await asSuperuser(db);
  const { rows } = await db.query('select private.ensure_financial_period_health() as health');
  const health = rows[0].health;
  assert.equal(Number(health.renewed), 1, 'watchdog applies the renewal itself');
  assert.equal(Number(health.periods_below_target), 0);
  assert.ok(!(health.organization_ids ?? []).includes(ORG), 'our organization is not reported as missing a period');

  const alerts = await db.query(`
    select context from public.error_logs where source='financial_period_watchdog'
      and context->'organization_ids' ? $1`, [ORG]);
  assert.equal(alerts.rows.length, 0, 'a healthy period raises no alert for this organization');
  await db.close();
});

test('watchdog alerts through error_logs when an organization with journals has no open period', async () => {
  const db = await createTestDb();
  await seed(db);
  await asSuperuser(db);
  const { rows } = await db.query('select private.ensure_financial_period_health() as health');
  assert.ok(Number(rows[0].health.organizations_without_open_period) >= 1);

  const alerts = await db.query(`
    select level, message, context from public.error_logs
    where source='financial_period_watchdog'
      and context->'organization_ids' ? $1
    order by occurred_at desc limit 1`, [ORG]);
  assert.equal(alerts.rows.length, 1, 'missing open period must be visible in the error log');
  assert.equal(alerts.rows[0].level, 'error');
  assert.ok(alerts.rows[0].context.explanation_ar, 'alert carries an Arabic explanation');
  assert.ok(alerts.rows[0].context.organization_ids.includes(ORG), 'alert names the organization that cannot post');

  await db.query('select private.ensure_financial_period_health()');
  const deduped = await db.query(`
    select count(*)::int as n from public.error_logs
    where source='financial_period_watchdog' and message=$1`, [alerts.rows[0].message]);
  assert.equal(deduped.rows[0].n, 1, 'the same alert is not repeated within 24 hours');
  await db.close();
});

test('closing a period trims the headroom so closing entries stay dated today', async () => {
  const db = await createTestDb();
  await seed(db);
  await asSuperuser(db);
  await db.exec(`
    delete from public.journal_lines where journal_id='${JOURNAL}';
    delete from public.journals where id='${JOURNAL}';
    insert into public.financial_periods(organization_id,period_code,start_date,end_date,status)
    values ('${ORG}','REN-1','2025-01-01', current_date + 90, 'open');
  `);
  await asUser(db, USER);
  await db.query(`
    select public.close_financial_period(
      (select id from public.financial_periods where organization_id='${ORG}'))`);
  await asSuperuser(db);

  const [period] = await periodRows(db);
  assert.equal(period.status, 'closed');
  assert.equal(period.end_date, cairoToday(), 'a closed period must not claim future days');

  const audit = await db.query(`
    select after_data from public.audit_log
    where action='financial_period.end_date_trimmed' order by created_at desc limit 1`);
  assert.equal(audit.rows[0].after_data.reason, 'manual close');
  await db.close();
});

test('headroom is a per-organization setting applied through the settings screen', async () => {
  const db = await createTestDb();
  await seed(db);
  await db.exec(`
    insert into public.financial_periods(organization_id,period_code,start_date,end_date,status)
    values ('${ORG}','REN-1','2025-01-01','2025-06-30','open');
  `);
  await asSuperuser(db);

  await db.exec(`update public.organizations set financial_period_headroom_days=30 where id='${ORG}'`);
  assert.equal((await periodRows(db))[0].end_date, cairoTargetDays(30), 'new headroom applies immediately');

  const audit = await db.query(`
    select before_data, after_data from public.audit_log
    where action='organization.financial_period_headroom_changed' order by created_at desc limit 1`);
  assert.equal(Number(audit.rows[0].before_data.financial_period_headroom_days), 90);
  assert.equal(Number(audit.rows[0].after_data.financial_period_headroom_days), 30);

  await db.exec(`update public.organizations set financial_period_headroom_days=0 where id='${ORG}'`);
  assert.equal((await periodRows(db))[0].end_date, cairoToday(), '0 keeps the period ending today');

  await assert.rejects(
    () => db.exec(`update public.organizations set financial_period_headroom_days=5000 where id='${ORG}'`),
    /organizations_headroom_days_range/,
    'out-of-range headroom is rejected by the database');
  await db.close();
});
