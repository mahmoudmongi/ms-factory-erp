import test from 'node:test';
import assert from 'node:assert/strict';
import { createTestDb } from './harness.mjs';

test('e-wallet columns exist on treasury documents and transfers', async () => {
  const db = await createTestDb();
  const { rows } = await db.query(`
    select table_name, column_name
    from information_schema.columns
    where table_schema='public'
      and (table_name,column_name) in (
        ('cash_documents','wallet_account_id'),
        ('cash_transfers','source_wallet_account_id'),
        ('cash_transfers','destination_wallet_account_id')
      )
    order by table_name, column_name
  `);
  assert.deepEqual(rows.map(r => `${r.table_name}.${r.column_name}`), [
    'cash_documents.wallet_account_id',
    'cash_transfers.destination_wallet_account_id',
    'cash_transfers.source_wallet_account_id',
  ]);
  await db.close();
});

test('treasury register views are security_invoker and expose wallet columns', async () => {
  const db = await createTestDb();
  const { rows } = await db.query(`
    select c.relname,
           c.reloptions::text as options
    from pg_class c
    join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public'
      and c.relname in ('cash_voucher_register','cash_transfer_register')
    order by c.relname
  `);
  assert.equal(rows.length, 2);
  for (const view of rows) {
    assert.match(view.options, /security_invoker=true/, `${view.relname} must be security_invoker`);
  }

  const cols = await db.query(`
    select column_name from information_schema.columns
    where table_schema='public' and table_name='cash_voucher_register'
      and column_name='wallet_account_id'
  `);
  assert.equal(cols.rows.length, 1, 'voucher register must expose wallet_account_id');
  await db.close();
});

test('all SECURITY DEFINER functions pin a search_path', async () => {
  const db = await createTestDb();
  const { rows } = await db.query(`
    select p.proname,
           coalesce(array_to_string(p.proconfig, ','), '') as config
    from pg_proc p
    join pg_namespace n on n.oid=p.pronamespace
    where p.prosecdef and n.nspname in ('public','private')
      and p.proconfig is not null
  `);
  const missing = rows.filter(r => !r.config.toLowerCase().includes('search_path')).map(r => r.proname);
  assert.deepEqual(missing, [], `SECURITY DEFINER without search_path: ${missing.join(', ')}`);
  await db.close();
});
