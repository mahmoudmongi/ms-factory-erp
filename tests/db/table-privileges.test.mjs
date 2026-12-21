import test from 'node:test';
import assert from 'node:assert/strict';
import { createTestDb } from './harness.mjs';

// Guards two delivery-blocking privilege defects found in the final review:
// 1. cost_centers never received authenticated table privileges because it was
//    created after the bulk grant, so the accounting workspace failed to load.
// 2. Display/report RPCs inherited PUBLIC EXECUTE, leaving 31 anon-callable
//    routines contrary to the project's anon-hardening invariant.
test('table privileges: cost centers usable by authenticated, no anon-executable routines', async () => {
  const db = await createTestDb();

  const cost = (await db.query(`
    select has_table_privilege('authenticated','public.cost_centers','SELECT') s,
           has_table_privilege('authenticated','public.cost_centers','INSERT') i,
           has_table_privilege('authenticated','public.cost_centers','UPDATE') u,
           has_table_privilege('authenticated','public.cost_centers','DELETE') d
  `)).rows[0];
  assert.equal(cost.s, true, 'authenticated must read cost centers');
  assert.equal(cost.i, true, 'authenticated must create cost centers');
  assert.equal(cost.u, true, 'authenticated must update cost centers');
  assert.equal(cost.d, false, 'delete stays revoked project-wide');

  const anon = (await db.query(`
    select count(*)::int n from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public','private') and has_function_privilege('anon', p.oid, 'EXECUTE')
  `)).rows[0];
  assert.equal(anon.n, 0, 'no public/private routine may be executable by anon');

  for (const fn of ['dashboard_core_display(uuid)', 'report_table_display(uuid,text,date,date,date,timestamptz,timestamptz,timestamptz,text,text[],boolean)', 'treasury_statement_display(uuid,uuid,date,date)']) {
    const [name, args] = [fn.slice(0, fn.indexOf('(')), fn.slice(fn.indexOf('(') + 1, -1)];
    const ok = (await db.query(`select has_function_privilege('authenticated', 'public.${name}(${args})', 'EXECUTE') ok`)).rows[0].ok;
    assert.equal(ok, true, `${name} must stay executable by authenticated`);
  }

  await db.close();
});
