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

  // 4. Security review 2026-12-26 (P1-1): Supabase's default table privileges hand
  //    authenticated TRUNCATE/REFERENCES/TRIGGER on every table, and TRUNCATE ignores
  //    RLS, so one SQL-level statement could wipe the ledger. They must stay revoked.
  const destructive = (await db.query(`
    select count(*)::int n from pg_class c join pg_namespace ns on ns.oid = c.relnamespace
    where ns.nspname = 'public' and c.relkind = 'r'
      and (has_table_privilege('authenticated', c.oid, 'TRUNCATE')
        or has_table_privilege('authenticated', c.oid, 'TRIGGER')
        or has_table_privilege('authenticated', c.oid, 'REFERENCES')
        or has_table_privilege('anon', c.oid, 'TRUNCATE'))
  `)).rows[0];
  assert.equal(destructive.n, 0, 'no public table may grant TRUNCATE/TRIGGER/REFERENCES to authenticated or anon');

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

  // 3. 20261223150000_schema_parity_union recreated every view without its WITH
  //    options, silently dropping security_invoker (owner-rights execution that
  //    bypasses RLS). Every public view must keep the caller's rights.
  const views = (await db.query(`
    select c.relname, array_to_string(coalesce(c.reloptions,'{}'),',') opts
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'v'
    order by 1
  `)).rows;
  assert.ok(views.length > 0, 'public views must exist');
  for (const view of views) {
    assert.match(view.opts, /security_invoker=true/, `${view.relname} must stay security_invoker (RLS must apply to the caller)`);
  }

  await db.close();
});
