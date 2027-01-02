import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { asSuperuser, createTestDb, expectReject } from './harness.mjs';

test('critical accounting, manufacturing, settlement, and RPC parity contracts', async () => {
  const db = await createTestDb();
  try {
    const { rows } = await db.query(`
      select
        pg_get_functiondef('private.edit_subcontract_job_materials_impl(uuid,jsonb,text)'::regprocedure) as subcontract_edit,
        pg_get_functiondef('private.edit_production_order_materials_impl(uuid,jsonb,text)'::regprocedure) as production_edit,
        pg_get_functiondef('private.dispatch_subcontract_materials_impl(uuid,uuid)'::regprocedure) as subcontract_dispatch,
        pg_get_functiondef('private.post_purchase_invoice_impl(uuid)'::regprocedure) as purchase_post,
        pg_get_functiondef('private.post_sales_invoice_impl(uuid)'::regprocedure) as sales_post,
        pg_get_functiondef('private.post_journal_impl(uuid)'::regprocedure) as journal_post,
        pg_get_functiondef('private.reverse_journal_impl(uuid,date,text)'::regprocedure) as journal_reverse,
        pg_get_functiondef('public.dashboard_invoice_outstanding(uuid,date)'::regprocedure) as dashboard_outstanding,
        pg_get_functiondef('public.report_subcontracting_rows(uuid,timestamptz,timestamptz)'::regprocedure) as subcontract_report,
        pg_get_functiondef('public.edit_posted_cash_document(uuid,uuid,uuid,uuid,uuid,date,numeric,text,text,text,numeric)'::regprocedure) as cash_edit,
        pg_get_functiondef('private.renew_open_financial_periods()'::regprocedure) as period_renewal,
        pg_get_functiondef('private.create_sales_return_draft_impl(uuid,text,date,uuid,jsonb,text,text)'::regprocedure) as sales_return,
        pg_get_functiondef('public.update_draft_invoice_line(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text,numeric,numeric,numeric,numeric)'::regprocedure) as legacy_invoice,
        pg_get_functiondef('public.update_draft_invoice_line_with_reason(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text,numeric,numeric,numeric,numeric,text)'::regprocedure) as reasoned_invoice,
        pg_get_functiondef('public.update_draft_trade_document_line_with_reason(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text)'::regprocedure) as reasoned_trade
    `);
    const d = rows[0];

    assert.match(d.subcontract_edit, /v_mat\.sent_quantity > 0 or v_mat\.consumed_quantity > 0[\s\S]*v_mat\.returned_quantity > 0 or v_mat\.waste_quantity > 0/);
    assert.match(d.subcontract_edit, /m\.sent_quantity <> m\.consumed_quantity \+ m\.returned_quantity \+ m\.waste_quantity/);

    assert.match(d.production_edit, /v_mat\.issued_quantity > 0 or v_mat\.consumed_quantity > 0[\s\S]*v_mat\.returned_quantity > 0 or v_mat\.waste_quantity > 0/);
    assert.match(d.production_edit, /m\.issued_quantity <> m\.consumed_quantity \+ m\.returned_quantity \+ m\.waste_quantity/);

    assert.match(d.subcontract_dispatch, /pg_catalog\.pg_advisory_xact_lock/);
    assert.match(d.subcontract_dispatch, /pg_catalog\.hashtextextended/);

    assert.match(d.purchase_post, /v_freight_base/);
    assert.match(d.purchase_post, /v_tax_doc/);
    assert.match(d.purchase_post, /v_tax_inclusive/);
    assert.match(d.purchase_post, /Freight Payable account 2240 is not configured/);
    assert.match(d.purchase_post, /Input VAT account 1210 is not configured/);
    assert.match(d.purchase_post, /Suspected duplicate: this service cost was already accrued to the contractor/);

    assert.match(d.sales_post, /private\.fifo_unit_cost/);
    assert.doesNotMatch(d.sales_post, /sum\(sm\.quantity_in\s*\*\s*sm\.unit_cost\s*-\s*sm\.quantity_out\s*\*\s*sm\.unit_cost\)/);

    assert.match(d.journal_post, /v_journal\.is_manual_entry/);
    assert.match(d.journal_post, /normal_balance/);
    assert.match(d.journal_post, /Manual journal line direction contradicts account nature/);

    assert.match(d.journal_reverse, /production_receipts[\s\S]*manufacturing_cost_journal_id/);
    assert.match(d.journal_reverse, /subcontract_job_receipts[\s\S]*manufacturing_cost_journal_id/);

    assert.match(d.dashboard_outstanding, /private\.invoice_manual_settlement_pools\(\)/);
    assert.match(d.dashboard_outstanding, /partition by b\.branch_id, b\.party_id, b\.document_type/);
    assert.match(d.dashboard_outstanding, /private\.has_any_permission/);

    assert.match(d.subcontract_report, /coalesce\(j\.planned_quantity\s*\*\s*j\.manufacturing_unit_cost,\s*0\)/);
    assert.match(d.cash_edit, /Payment vouchers linked to a cost order cannot be edited after posting/);
    assert.match(d.cash_edit, /production_order_id is not null or subcontract_job_id is not null/);
    assert.equal((d.period_renewal.match(/nx\.status = 'open'/g) || []).length, 1);
    assert.match(d.period_renewal, /Africa\/Cairo/);
    assert.match(d.period_renewal, /financial_period_headroom_days/);

    const lookup = d.sales_return.match(/select a\.quantity as allocated_quantity[\s\S]*?into v_alloc/i)?.[0] || '';
    assert.ok(lookup, 'sales-return invoice-line lookup must exist');
    assert.equal((lookup.match(/il\.unit_code/g) || []).length, 1);
    assert.equal((lookup.match(/il\.conversion_to_base/g) || []).length, 1);

    assert.match(d.legacy_invoice, /public\.update_draft_invoice_line_with_reason/);
    assert.match(d.legacy_invoice, /Legacy compatibility: client did not provide an edit reason/);
    assert.match(d.reasoned_invoice, /p_reason/);
    assert.match(d.reasoned_trade, /p_reason/);

    const { rows: grants } = await db.query(`
      select
        has_function_privilege('anon','public.update_draft_invoice_line(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text,numeric,numeric,numeric,numeric)','EXECUTE') as anon_invoice,
        has_function_privilege('authenticated','public.update_draft_invoice_line(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text,numeric,numeric,numeric,numeric)','EXECUTE') as auth_invoice,
        has_function_privilege('service_role','public.update_draft_invoice_line(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text,numeric,numeric,numeric,numeric)','EXECUTE') as service_invoice,
        has_function_privilege('authenticated','private.update_draft_invoice_line(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text,numeric,numeric,numeric,numeric)','EXECUTE') as auth_invoice_impl,
        has_function_privilege('authenticated','public.update_draft_trade_document_line(uuid,uuid,uuid,uuid,numeric,numeric,numeric)','EXECUTE') as auth_trade,
        has_function_privilege('authenticated','private.update_draft_trade_document_line(uuid,uuid,uuid,uuid,numeric,numeric,numeric)','EXECUTE') as auth_trade_impl,
        has_function_privilege('authenticated','public.update_draft_invoice_line_with_reason(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text,numeric,numeric,numeric,numeric,text)','EXECUTE') as auth_reasoned_invoice,
        has_function_privilege('authenticated','public.update_draft_trade_document_line_with_reason(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text)','EXECUTE') as auth_reasoned_trade,
        has_function_privilege('postgres','private.update_draft_invoice_line(uuid,uuid,uuid,uuid,numeric,numeric,numeric,text,numeric,numeric,numeric,numeric)','EXECUTE') as owner_invoice_impl,
        has_table_privilege('anon','public.invoice_settlement_status','SELECT') as anon_settlement_view,
        has_table_privilege('authenticated','public.invoice_settlement_status','SELECT') as auth_settlement_view,
        has_table_privilege('service_role','public.invoice_settlement_status','SELECT') as service_settlement_view,
        has_function_privilege('service_role','public.dashboard_invoice_outstanding(uuid,date)','EXECUTE') as service_dashboard
    `);
    assert.equal(grants[0].anon_invoice, false);
    assert.equal(grants[0].auth_invoice, true);
    assert.equal(grants[0].service_invoice, false);
    assert.equal(grants[0].auth_invoice_impl, false);
    assert.equal(grants[0].auth_trade, false);
    assert.equal(grants[0].auth_trade_impl, false);
    assert.equal(grants[0].auth_reasoned_invoice, true);
    assert.equal(grants[0].auth_reasoned_trade, true);
    assert.equal(grants[0].owner_invoice_impl, true);
    assert.equal(grants[0].anon_settlement_view, false);
    assert.equal(grants[0].auth_settlement_view, true);
    assert.equal(grants[0].service_settlement_view, false);
    assert.equal(grants[0].service_dashboard, false);

    const { rows: security } = await db.query(`
      select
        count(*) filter(where p.prosecdef and has_function_privilege('anon',p.oid,'EXECUTE'))::int as anon_definer_count,
        count(*) filter(where n.nspname='private' and p.proname like 'mgr_import_%'
          and (has_function_privilege('anon',p.oid,'EXECUTE')
            or has_function_privilege('authenticated',p.oid,'EXECUTE')
            or has_function_privilege('service_role',p.oid,'EXECUTE')))::int as manager_import_app_execute_count
      from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname in ('public','private')
    `);
    assert.equal(security[0].anon_definer_count, 0);
    assert.equal(security[0].manager_import_app_execute_count, 0);

    const { rows: managerIndexes } = await db.query(`
      select
        to_regclass('private.idx_manager_import_mfg_costs_production_cost_entry_id') is not null as production_fk_index,
        to_regclass('private.idx_manager_import_mfg_costs_subcontract_job_cost_id') is not null as subcontract_fk_index
    `);
    assert.equal(managerIndexes[0].production_fk_index, true);
    assert.equal(managerIndexes[0].subcontract_fk_index, true);

    const { rows: constraint } = await db.query(`
      select pg_get_constraintdef(oid) as definition, convalidated
      from pg_constraint
      where conrelid='public.journal_lines'::regclass
        and conname='journal_lines_exactly_one_side_positive'
    `);
    assert.equal(constraint.length, 1);
    assert.equal(constraint[0].convalidated, true);

    const orgId = randomUUID();
    const branchId = randomUUID();
    const accountId = randomUUID();
    const journalId = randomUUID();
    await asSuperuser(db);
    await db.exec(`
      insert into public.organizations(id,code,name_ar,name_en,base_currency)
      values ('${orgId}','PARITY','اختبار','Parity Test','EGP');
      insert into public.branches(id,organization_id,code,name_ar,name_en)
      values ('${branchId}','${orgId}','P','فرع اختبار','Parity Branch');
      insert into public.chart_of_accounts(id,organization_id,account_code,name_ar,name_en,account_type,normal_balance)
      values ('${accountId}','${orgId}','1000','نقدية','Cash','asset','debit');
      insert into public.journals(id,organization_id,branch_id,journal_number,journal_date,description)
      values ('${journalId}','${orgId}','${branchId}','J-PARITY-${journalId}','2026-12-09','zero line guard');
    `);
    await expectReject(
      () => db.exec(`
        insert into public.journal_lines(journal_id,account_code,account_id,debit,credit,currency_code)
        values ('${journalId}','1000','${accountId}',0,0,'EGP')
      `),
      'zero/zero journal line must be rejected',
      '23514',
    );
  } finally {
    await db.close();
  }
});
