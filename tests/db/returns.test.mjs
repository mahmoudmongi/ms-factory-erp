import test from 'node:test';
import assert from 'node:assert/strict';
import { createTestDb } from './harness.mjs';

const RETURN_RPCS = [
  'create_sales_return_draft(uuid,text,date,uuid,jsonb,text,text)',
  'post_sales_return(uuid)',
  'cancel_sales_return_draft(uuid)',
  'create_purchase_return_draft(uuid,text,date,uuid,jsonb,text,text)',
  'post_purchase_return(uuid)',
  'cancel_purchase_return_draft(uuid)',
  'edit_draft_sales_return(uuid,date,text,text,jsonb)',
  'edit_draft_purchase_return(uuid,date,text,text,jsonb)',
  'update_draft_trade_document_line_with_reason(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text)',
  'update_draft_invoice_line_with_reason(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text,numeric,numeric,numeric,numeric,text)',
];

test('returns: RLS is enabled on return headers and lines', async () => {
  const db = await createTestDb();
  const { rows } = await db.query(`
    select c.relname from pg_class c
    join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relkind='r'
      and c.relname in ('sales_returns','sales_return_lines','purchase_returns','purchase_return_lines')
      and not c.relrowsecurity
  `);
  assert.deepEqual(rows.map(r => r.relname), []);
  await db.close();
});

test('returns: anon cannot execute any return RPC', async () => {
  const db = await createTestDb();
  for (const signature of RETURN_RPCS) {
    const { rows } = await db.query(`
      select has_function_privilege('anon', 'public.${signature}', 'EXECUTE') as allowed
    `);
    assert.equal(rows[0].allowed, false, `anon must not execute ${signature}`);
  }
  await db.close();
});

test('returns: authenticated can execute return RPCs', async () => {
  const db = await createTestDb();
  for (const signature of RETURN_RPCS) {
    const { rows } = await db.query(`
      select has_function_privilege('authenticated', 'public.${signature}', 'EXECUTE') as allowed
    `);
    assert.equal(rows[0].allowed, true, `authenticated must execute ${signature}`);
  }
  await db.close();
});

test('returns: accepted + rejected must equal returned quantity', async () => {
  const db = await createTestDb();
  const { rows } = await db.query(`
    select pg_get_constraintdef(oid) as def
    from pg_constraint
    where conname='sales_return_lines_check' and conrelid='public.sales_return_lines'::regclass
  `);
  assert.equal(rows.length, 1);
  assert.match(rows[0].def, /accepted_quantity\s*\+\s*rejected_quantity\s*\)\s*=\s*returned_quantity/);
  await db.close();
});
