import test from 'node:test';
import assert from 'node:assert/strict';
import { createTestDb } from './harness.mjs';

const PAYROLL_RPCS = [
  'hr_create_payroll_draft(uuid)',
  'hr_update_payroll_item(uuid,numeric,numeric,numeric,numeric)',
  'hr_approve_payroll(uuid)',
  'hr_post_payroll(uuid)',
  'hr_create_payroll_disbursement(uuid,date,text,uuid,uuid,text,numeric,numeric,text,text)',
  'hr_approve_payroll_disbursement(uuid)',
  'hr_post_payroll_disbursement(uuid)',
  'hr_cancel_payroll_disbursement(uuid)',
];

test('payroll: anon cannot execute payroll RPCs', async () => {
  const db = await createTestDb();
  for (const signature of PAYROLL_RPCS) {
    const { rows } = await db.query(`
      select has_function_privilege('anon', 'public.${signature}', 'EXECUTE') as allowed
    `);
    assert.equal(rows[0].allowed, false, `anon must not execute ${signature}`);
  }
  await db.close();
});

test('payroll: RLS is enabled on payroll tables', async () => {
  const db = await createTestDb();
  const { rows } = await db.query(`
    select c.relname from pg_class c
    join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relkind='r'
      and c.relname in (
        'hr_payroll_periods','hr_payroll_items','hr_payroll_disbursements',
        'hr_employees','hr_attendance_penalty_policies'
      ) and not c.relrowsecurity
    order by c.relname
  `);
  assert.deepEqual(rows.map(r => r.relname), []);
  await db.close();
});
