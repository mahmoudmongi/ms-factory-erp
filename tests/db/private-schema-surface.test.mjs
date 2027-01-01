import test from 'node:test';
import assert from 'node:assert/strict';
import { createTestDb } from './harness.mjs';

// The `private` schema is not reachable through PostgREST (404 on /rpc/post_journal_impl),
// so these grants are defence in depth: they only matter if the schema ever leaks.
// Revoking them wholesale is not possible today — 181 of them are called by public
// SECURITY INVOKER wrappers or by RLS policies that run as the caller. What must hold
// instead: anything `authenticated` can execute either checks authorization itself,
// or is a trigger/pure helper whose caller checks. The frozen list below pins exactly
// that, so a new unguarded function cannot slip in unnoticed.

const NO_INLINE_CHECK = new Set([
  'create_production_order_impl', // delegator: forwards to create_production_order_with_variant_impl
  'document_net_amount', 'document_net_amounts', 'fifo_unit_cost', 'erp_today', 'normalize_document_notes',
  'ensure_control_accounts', 'fill_document_line_unit_defaults', 'set_invoice_due_date_default',
  // trigger functions
  'guard_organization_base_currency_change', 'guard_unmapped_manager_sales_invoice_posting',
  'handle_new_auth_user', 'set_party_code', 'stock_cost_layers_tg', 'sync_auth_user_confirmation',
  'sync_production_receipt_movement_variant', 'sync_production_receipt_variant',
  'sync_subcontract_custody_variant', 'sync_subcontract_receipt_movement_variant',
  'sync_subcontract_receipt_variant', 'trg_organizations_ensure_control_accounts',
  'assert_sales_invoice_prices',
  // pure helpers (code generation, variant validation, scope validation)
  'generate_party_code', 'party_code_letter', 'party_code_prefix',
  // colour workflow (20270101090000): read-only usage summary called after unlink_product_color_impl
  // has already checked the caller, and the policy resolver used by the movement trigger.
  'product_color_usage',
  'refresh_subcontract_job_labor_cost',
  'validate_bom_material_variant', 'validate_bom_output_variant', 'validate_cash_document_allocations_impl',
  'validate_hr_branch_scope', 'validate_production_material_variant',
  'validate_production_order_variant', 'validate_subcontract_job_variant',
  // CRM (20261230310000 + 20261230320000): normalisers, score band, numbering and
  // assignee pickers are pure helpers; the report/duplicate impls guard themselves
  // (crm_report_guard / has_org_permission) and the RLS helper is policy-only.
  'crm_ensure_settings', 'crm_lead_child_visible', 'crm_next_lead_number',
  'crm_norm_name', 'crm_norm_phone', 'crm_pick_assignee', 'crm_recompute_score_impl',
  'crm_report_collectors_impl', 'crm_report_loss_reasons_impl', 'crm_report_sources_impl',
  'crm_report_summary_impl', 'crm_report_telesales_impl', 'crm_score_band', 'crm_user_receives_leads',
]);

const AUTH_CHECK = /has_permission|has_any_permission|auth\.uid|is_super|require_|can_view|can_manage|erp_today|assert_/i;

test('no function in public or private is executable by anon', async () => {
  const db = await createTestDb();
  const { rows } = await db.query(`
    select n.nspname || '.' || p.proname as name
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'private') and has_function_privilege('anon', p.oid, 'EXECUTE')
    order by 1`);
  assert.deepEqual(rows.map(row => row.name), [], 'anon must not execute any routine');
});

test('every private function reachable by authenticated checks authorization', async () => {
  const db = await createTestDb();
  const { rows } = await db.query(`
    select p.proname as name, p.prosrc as body
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'private' and has_function_privilege('authenticated', p.oid, 'EXECUTE')
    order by 1`);
  assert.ok(rows.length > 150, 'expected the private helper surface to be replayable');
  const unguarded = rows.filter(row => !AUTH_CHECK.test(row.body)).map(row => row.name);
  assert.deepEqual([...new Set(unguarded)].sort(), [...NO_INLINE_CHECK].sort(),
    'a new private function without an inline authorization check must be reviewed and added to the frozen list');
});

test('the posting and deletion entry points do check permission and identity', async () => {
  const db = await createTestDb();
  for (const name of ['post_journal_impl', 'post_sales_invoice_impl', 'post_purchase_invoice_impl', 'delete_operation_permanently_impl']) {
    const { rows } = await db.query(`
      select p.prosrc as body from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'private' and p.proname = $1`, [name]);
    assert.equal(rows.length, 1, `${name} must exist`);
    assert.match(rows[0].body, /auth\.uid\(\)/, `${name} must require an authenticated caller`);
    assert.match(rows[0].body, /has_permission|has_any_permission/, `${name} must check a permission`);
  }
});
