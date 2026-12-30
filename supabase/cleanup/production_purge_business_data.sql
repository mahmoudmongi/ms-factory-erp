-- Production: remove every business/transaction row and keep the company setup only.
--
-- KEPT  : organization, branches, users/profiles/roles/permissions/grants,
--         currencies, units_of_measure, product_types, warehouses, quality_defect_codes,
--         cost_centers, custom_field_definitions, chart_of_accounts, cash_boxes,
--         bank_accounts, wallet_accounts, financial_periods, document_number_sequences,
--         login_rate_limits, HR master tables.
-- PURGED: all documents, journals, stock, production, subcontracting, quality, treasury
--         transactions, returns, payroll transactions, notifications, logs, attachments
--         and (unless app.purge_catalog = 'false') products / variants / BOMs / parties.
--
-- Preconditions, both set by scripts/purge-production-business-data.mjs inside one
-- transaction that the script commits or rolls back:
--   app.purge_confirm          = 'PURGE_PRODUCTION_BUSINESS_DATA'
--   session_replication_role   = replica   (bypasses the posted-journal immutability guard)
--
-- The script also rejects any connection string that is not the Production project.
-- This file contains statements only: the caller owns BEGIN / COMMIT / ROLLBACK.

do $guard$
begin
  if coalesce(current_setting('app.purge_confirm', true), '') <> 'PURGE_PRODUCTION_BUSINESS_DATA' then
    raise exception 'production purge refused: app.purge_confirm is not set';
  end if;
end;
$guard$;

create temp table _purge_keep_before on commit drop as
select 'chart_of_accounts' as t, count(*)::bigint as n from public.chart_of_accounts
union all select 'units_of_measure', count(*) from public.units_of_measure
union all select 'warehouses', count(*) from public.warehouses
union all select 'product_types', count(*) from public.product_types
union all select 'quality_defect_codes', count(*) from public.quality_defect_codes
union all select 'currencies', count(*) from public.currencies
union all select 'cost_centers', count(*) from public.cost_centers
union all select 'cash_boxes', count(*) from public.cash_boxes
union all select 'bank_accounts', count(*) from public.bank_accounts
union all select 'wallet_accounts', count(*) from public.wallet_accounts
union all select 'financial_periods', count(*) from public.financial_periods
union all select 'organizations', count(*) from public.organizations
union all select 'branches', count(*) from public.branches
union all select 'profiles', count(*) from public.profiles
union all select 'roles', count(*) from public.roles
union all select 'permissions', count(*) from public.permissions
union all select 'role_permissions', count(*) from public.role_permissions
union all select 'user_roles', count(*) from public.user_roles
union all select 'user_module_access', count(*) from public.user_module_access
union all select 'user_branch_access', count(*) from public.user_branch_access;

-- financial_periods is kept, so its link to the journal table must be released first.
update public.financial_periods set closing_journal_id = null where closing_journal_id is not null;

-- 1) cash / treasury
delete from public.cash_document_return_allocations;
delete from public.cash_document_allocations;
delete from public.cash_document_account_allocations;
delete from public.cash_document_tenders;
delete from public.bank_reconciliation_lines;
delete from public.bank_reconciliations;
delete from public.cash_documents;
delete from public.cash_transfers;

-- 2) sales
delete from public.sales_delivery_costs;
delete from public.sales_delivery_lines;
delete from public.sales_deliveries;
delete from public.sales_invoice_allocations;
delete from public.sales_return_lines;
delete from public.sales_returns;
delete from public.sales_invoices;

-- 3) purchases
delete from public.purchase_invoice_freight_lines;
delete from public.purchase_invoice_allocations;
delete from public.purchase_return_lines;
delete from public.purchase_returns;
delete from public.purchase_receipt_lines;
delete from public.purchase_receipts;
delete from public.purchase_invoices;

-- 4) production and subcontracting
delete from public.production_cost_entries;
delete from public.production_operation_transactions;
delete from public.production_material_transactions;
delete from public.production_operations;
delete from public.production_order_materials;
delete from public.production_rework_orders;
delete from public.production_receipts;
delete from public.production_orders;
delete from public.subcontract_operation_custody_transactions;
delete from public.subcontract_job_material_transactions;
delete from public.subcontract_job_materials;
delete from public.subcontract_job_costs;
delete from public.subcontract_job_receipts;
delete from public.subcontract_jobs;

-- 5) quality
delete from public.quality_rework_material_transactions;
delete from public.quality_inspection_defects;
delete from public.quality_dispositions;
delete from public.quality_receipt_links;
delete from public.quality_inspections;

-- 6) stock (stock_movements is the only quantity source; layers are its valuation)
delete from public.stock_count_lines;
delete from public.stock_counts;
delete from public.stock_transfer_lines;
delete from public.stock_transfers;
delete from public.stock_movements;
delete from public.stock_cost_layers;

-- 7) accounting
delete from public.document_attachments;
delete from public.document_lines;
delete from public.documents;
delete from public.journal_lines;
delete from public.journals;
delete from public.treasury_opening_balances;
delete from public.financial_budget_lines;
delete from public.financial_budgets;
delete from public.fixed_asset_depreciations;
delete from public.fixed_assets;

-- 8) HR transactions (master tables stay)
delete from public.hr_advance_repayments;
delete from public.hr_employee_advances;
delete from public.hr_leave_requests;
delete from public.hr_attendance;
delete from public.hr_payroll_disbursements;
delete from public.hr_payroll_items;
delete from public.hr_payroll_journals;
delete from public.hr_payroll_periods;
delete from public.hr_employees;

-- 9) workflow, logs, misc
delete from public.approval_requests;
delete from public.custom_field_values;
delete from public.notifications;
delete from public.import_logs;
delete from public.error_logs;
delete from public.audit_log;

-- 10) catalog (products / variants / BOMs / parties) — skipped when app.purge_catalog = 'false'
do $catalog$
begin
  if coalesce(current_setting('app.purge_catalog', true), 'true') <> 'false' then
    delete from public.bom_lines;
    delete from public.boms;
    delete from public.product_units;
    delete from public.product_variants;
    delete from public.products;
    delete from public.parties;
  end if;
end;
$catalog$;

-- Verification: business tables empty, reference counts untouched, no dangling links.
do $verify$
declare
  r record;
  leftover bigint;
begin
  for r in select t from _purge_keep_before where t in (
    'chart_of_accounts','units_of_measure','warehouses','product_types','quality_defect_codes','currencies',
    'cost_centers','cash_boxes','bank_accounts','wallet_accounts','financial_periods','organizations',
    'branches','profiles','roles','permissions','role_permissions','user_roles',
    'user_module_access','user_branch_access')
  loop
    execute format('select count(*) from public.%I', r.t) into leftover;
    if leftover <> (select n from _purge_keep_before where t = r.t) then
      raise exception 'purge aborted: reference table % changed (% rows)', r.t, leftover;
    end if;
  end loop;

  for r in select unnest(array[
      'documents','document_lines','journals','journal_lines','cash_documents','stock_movements',
      'stock_cost_layers','sales_invoices','purchase_invoices','sales_returns','purchase_returns',
      'subcontract_jobs','production_orders','quality_inspections','fixed_assets','hr_employees',
      'audit_log','error_logs']) as t
  loop
    execute format('select count(*) from public.%I', r.t) into leftover;
    if leftover <> 0 then
      raise exception 'purge aborted: % still has % rows', r.t, leftover;
    end if;
  end loop;

  if exists (select 1 from public.financial_periods where closing_journal_id is not null) then
    raise exception 'purge aborted: financial_periods still points at a journal';
  end if;
end;
$verify$;
