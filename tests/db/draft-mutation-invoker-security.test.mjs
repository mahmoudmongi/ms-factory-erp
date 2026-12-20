import test from 'node:test';
import assert from 'node:assert/strict';
import { asSuperuser, createTestDb } from './harness.mjs';

test('public draft mutation RPCs use invoker security and private implementations are scoped', async () => {
  const db = await createTestDb();
  try {
    await asSuperuser(db);
    const { rows } = await db.query(`
    with targets(name, signature, expected_definer) as (
      values
        ('create_journal_draft','public.create_journal_draft(uuid,uuid,text,date,text,jsonb)'::regprocedure,false),
        ('create_expense_voucher_draft','public.create_expense_voucher_draft(uuid,uuid,text,text,date,text,uuid,uuid,text,numeric,numeric,text,text,jsonb,uuid,uuid)'::regprocedure,false),
        ('private_create_expense_voucher_draft_impl','private.create_expense_voucher_draft_impl(uuid,uuid,text,text,date,text,uuid,uuid,text,numeric,numeric,text,text,jsonb,uuid,uuid)'::regprocedure,true),
        ('edit_draft_purchase_return','public.edit_draft_purchase_return(uuid,date,text,text,jsonb)'::regprocedure,false),
        ('edit_draft_sales_return','public.edit_draft_sales_return(uuid,date,text,text,jsonb)'::regprocedure,false),
        ('update_draft_invoice_line_with_reason','public.update_draft_invoice_line_with_reason(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text,numeric,numeric,numeric,numeric,text)'::regprocedure,false),
        ('update_draft_trade_document_line_with_reason','public.update_draft_trade_document_line_with_reason(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text)'::regprocedure,false),
        ('private_create_manual_journal_draft_impl','private.create_manual_journal_draft_impl(uuid,uuid,text,date,text,jsonb)'::regprocedure,true),
        ('private_create_journal_draft_impl','private.create_journal_draft_impl(uuid,uuid,text,date,text,jsonb)'::regprocedure,true),
        ('private_edit_draft_purchase_return_impl','private.edit_draft_purchase_return_impl(uuid,date,text,text,jsonb)'::regprocedure,true),
        ('private_edit_draft_sales_return_impl','private.edit_draft_sales_return_impl(uuid,date,text,text,jsonb)'::regprocedure,true),
        ('private_update_draft_invoice_line_with_reason_impl','private.update_draft_invoice_line_with_reason_impl(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text,numeric,numeric,numeric,numeric,text)'::regprocedure,true),
        ('private_update_draft_invoice_line','private.update_draft_invoice_line(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text,numeric,numeric,numeric,numeric)'::regprocedure,true),
        ('private_update_draft_trade_document_line_with_reason_impl','private.update_draft_trade_document_line_with_reason_impl(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text)'::regprocedure,true),
        ('private_update_draft_trade_document_line','private.update_draft_trade_document_line(uuid,uuid,uuid,uuid,numeric,numeric,numeric)'::regprocedure,true),
        ('dispatch_subcontract_materials','public.dispatch_subcontract_materials(uuid,uuid)'::regprocedure,false),
        ('private_dispatch_subcontract_materials_impl','private.dispatch_subcontract_materials_impl(uuid,uuid)'::regprocedure,true)
    )
    select t.name,p.prosecdef,p.proconfig,pg_get_userbyid(p.proowner) as owner,t.expected_definer,
      has_function_privilege('authenticated',p.oid,'EXECUTE') as authenticated_execute,
      has_function_privilege('anon',p.oid,'EXECUTE') as anon_execute,
      has_function_privilege('service_role',p.oid,'EXECUTE') as service_role_execute
    from targets t join pg_proc p on p.oid=t.signature
    order by t.name
  `);
  assert.equal(rows.length, 17, 'all public wrappers and private implementation functions must exist');
  for (const row of rows) {
    assert.equal(row.prosecdef, row.expected_definer, row.name + ' has the expected security mode');
    const legacyReasonlessImplementation = [
      'private_update_draft_invoice_line',
      'private_update_draft_trade_document_line',
    ].includes(row.name);
    assert.equal(
      row.authenticated_execute,
      !legacyReasonlessImplementation,
      row.name + (legacyReasonlessImplementation
        ? ' legacy reasonless implementation must not be executable by application roles'
        : ' must be executable by authenticated users'),
    );
    assert.equal(row.anon_execute, false, row.name + ' must not be executable by anon');
    assert.equal(row.service_role_execute, false, row.name + ' must not be executable by service_role without private schema usage');
    assert.notEqual(row.owner, 'service_role', row.name + ' must not be owned by service_role');
  }
  for (const row of rows.filter(r => !r.name.startsWith('private_'))) {
    assert.ok((row.proconfig || []).some(v => v === 'search_path=""'), row.name + ' must pin an empty search_path');
  }
  for (const row of rows.filter(r => r.name.startsWith('private_'))) {
    assert.ok((row.proconfig || []).some(v => v === 'search_path=""'), row.name + ' private implementation must pin an empty search_path');
  }
  const { rows: outputFunctions } = await db.query(`
    select p.oid::regprocedure::text as signature,p.prosecdef,p.proconfig,
      pg_get_userbyid(p.proowner) as owner
    from pg_proc p
    where p.oid in (
      'private.receive_production_output_impl(uuid,uuid,numeric,numeric,numeric,date,text)'::regprocedure,
      'private.receive_subcontract_output_impl(uuid,uuid,numeric,numeric,numeric,date,text)'::regprocedure
    )
    order by p.oid::regprocedure::text
  `);
  assert.equal(outputFunctions.length, 2, 'both production-output implementation functions must exist');
  for (const row of outputFunctions) {
    assert.equal(row.prosecdef, true, row.signature + ' must retain its guarded SECURITY DEFINER boundary');
    assert.equal(row.owner, 'postgres', row.signature + ' must be owned by postgres');
    assert.ok((row.proconfig || []).some(v => v === 'search_path=""'),
      row.signature + ' must pin an empty search_path');
  }
  const { rows: indexes } = await db.query(`
    select indexname from pg_indexes
    where schemaname='private'
      and indexname in (
        'idx_manager_import_mfg_costs_production_cost_entry_id',
        'idx_manager_import_mfg_costs_subcontract_job_cost_id'
      )
  `);
  assert.equal(indexes.length, 2, 'both flagged private import foreign keys must be indexed');
  } finally {
    await db.close();
  }
});
