import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { asSuperuser, createTestDb } from './harness.mjs';

const ORG_ID = randomUUID();
const BRANCH_ID = randomUUID();
const CASH_GL = randomUUID();
const WALLET_GL = randomUUID();
const RECEIVABLE_GL = randomUUID();
const BANK_ID = randomUUID();
const CASH_BANK_ID = randomUUID();
const WALLET_ID = randomUUID();
const WALLET_DOC_ID = randomUUID();
const CASH_DOC_ID = randomUUID();
const WALLET_JOURNAL_ID = randomUUID();
const CASH_JOURNAL_ID = randomUUID();

const migration = readFileSync(
  'supabase/migrations/20261224160000_reclassify_wallet_journal_lines.sql',
  'utf8',
);

async function seed(db) {
  await asSuperuser(db);
  await db.exec(`
    insert into public.organizations(id,code,name_ar,name_en,base_currency)
    values ('${ORG_ID}','WALLETREPAIR','اختبار','Test','EGP');

    insert into public.branches(id,organization_id,code,name_ar,name_en)
    values ('${BRANCH_ID}','${ORG_ID}','W','فرع','Branch');

    insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance,allow_posting)
    values
      ('${CASH_GL}','${ORG_ID}','1100','الخزينة','Cash','asset','debit',true),
      ('${WALLET_GL}','${ORG_ID}','112001','محفظة اختبار','Test wallet','asset','debit',true),
      ('${RECEIVABLE_GL}','${ORG_ID}','1200','عملاء','Receivables','asset','debit',true);

    insert into public.bank_accounts(id,branch_id,bank_code,bank_name_ar,bank_name_en,account_name,currency_code,gl_account_id)
    values ('${BANK_ID}','${BRANCH_ID}','LEGACY-WALLET','محفظة قديمة','Legacy wallet','Legacy wallet','EGP','${CASH_GL}'),
           ('${CASH_BANK_ID}','${BRANCH_ID}','CASH-BANK','بنك نقدي','Cash bank','Cash bank','EGP','${CASH_GL}');

    insert into public.wallet_accounts(id,organization_id,branch_id,wallet_code,provider_code,name_ar,name_en,currency_code,gl_account_id,legacy_bank_account_id)
    values ('${WALLET_ID}','${ORG_ID}','${BRANCH_ID}','WALLET-TEST','other','محفظة اختبار','Test wallet','EGP','${WALLET_GL}','${BANK_ID}');

    insert into public.journals(id,organization_id,branch_id,journal_number,journal_date,status)
    values
      ('${WALLET_JOURNAL_ID}','${ORG_ID}','${BRANCH_ID}','JV-WALLET','2026-12-24','posted'),
      ('${CASH_JOURNAL_ID}','${ORG_ID}','${BRANCH_ID}','JV-CASH','2026-12-24','posted');

    insert into public.parties(id,organization_id,party_code,name_ar,name_en,party_kind,credit_limit)
    values ('11111111-1111-1111-1111-111111111111','${ORG_ID}','WALLET-P','طرف محفظة','Wallet party','customer',0);

    insert into public.journal_lines(journal_id,account_code,account_id,party_id,debit,credit,currency_code)
    values
      ('${WALLET_JOURNAL_ID}','1100','${CASH_GL}',null,500,0,'EGP'),
      ('${WALLET_JOURNAL_ID}','1200','${RECEIVABLE_GL}','11111111-1111-1111-1111-111111111111',0,500,'EGP'),
      ('${CASH_JOURNAL_ID}','1100','${CASH_GL}',null,100,0,'EGP'),
      ('${CASH_JOURNAL_ID}','1200','${RECEIVABLE_GL}','11111111-1111-1111-1111-111111111111',0,100,'EGP');

    insert into public.cash_documents(
      id,organization_id,branch_id,document_type,document_number,document_date,
      payment_method,bank_account_id,wallet_account_id,currency_code,amount,status,journal_id
    ) values
      ('${WALLET_DOC_ID}','${ORG_ID}','${BRANCH_ID}','receipt','WALLET-1','2026-12-24',
       'wallet','${BANK_ID}','${WALLET_ID}','EGP',500,'posted','${WALLET_JOURNAL_ID}'),
      ('${CASH_DOC_ID}','${ORG_ID}','${BRANCH_ID}','receipt','CASH-1','2026-12-24',
       'bank','${CASH_BANK_ID}',null,'EGP',100,'posted','${CASH_JOURNAL_ID}');
  `);
}

test('wallet journal reclassification moves only posted wallet control lines', async () => {
  const db = await createTestDb();
  await seed(db);
  await db.exec(migration);

  const walletLines = await db.query(`
    select account_code, account_id, debit, credit
    from public.journal_lines where journal_id='${WALLET_JOURNAL_ID}'
    order by account_code
  `);
  assert.deepEqual(walletLines.rows, [
    { account_code: '112001', account_id: WALLET_GL, debit: '500.0000', credit: '0.0000' },
    { account_code: '1200', account_id: RECEIVABLE_GL, debit: '0.0000', credit: '500.0000' },
  ]);

  const cashLines = await db.query(`
    select account_code, account_id
    from public.journal_lines where journal_id='${CASH_JOURNAL_ID}'
    order by account_code
  `);
  assert.deepEqual(cashLines.rows, [
    { account_code: '1100', account_id: CASH_GL },
    { account_code: '1200', account_id: RECEIVABLE_GL },
  ]);

  const audit = await db.query(`
    select action, entity_type, entity_id, before_data, after_data
    from public.audit_log where entity_id='${WALLET_DOC_ID}'
  `);
  assert.equal(audit.rows.length, 1);
  assert.equal(audit.rows[0].action, 'wallet.journal_reclassified');
  assert.equal(audit.rows[0].entity_type, 'cash_documents');
  assert.equal(audit.rows[0].before_data.account_code, '1100');
  assert.equal(audit.rows[0].after_data.account_code, '112001');
  assert.equal(audit.rows[0].after_data.wallet_code, 'WALLET-TEST');

  await db.exec(migration);
  const auditAfterSecondRun = await db.query(`
    select count(*)::int as n from public.audit_log where entity_id='${WALLET_DOC_ID}'
  `);
  assert.equal(auditAfterSecondRun.rows[0].n, 1);

  await db.close();
});
