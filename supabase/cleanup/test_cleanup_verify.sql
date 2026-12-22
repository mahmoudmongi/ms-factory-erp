-- Post-cleanup verification. Run only after supabase/cleanup/test_cleanup.sql.
do $$
declare
  t text;
  n bigint;
  tx_tables text[] := array[
    'approval_requests',
    'audit_log',
    'bank_reconciliation_lines',
    'bank_reconciliations',
    'cash_document_account_allocations',
    'cash_document_allocations',
    'cash_document_return_allocations',
    'cash_document_tenders',
    'cash_documents',
    'cash_transfers',
    'custom_field_values',
    'document_attachments',
    'document_lines',
    'document_number_sequences',
    'documents',
    'error_logs',
    'financial_budget_lines',
    'financial_budgets',
    'financial_periods',
    'fixed_asset_depreciations',
    'fixed_assets',
    'hr_advance_repayments',
    'hr_attendance',
    'hr_employee_advances',
    'hr_leave_requests',
    'hr_payroll_disbursements',
    'hr_payroll_items',
    'hr_payroll_journals',
    'hr_payroll_periods',
    'import_logs',
    'journal_lines',
    'journals',
    'notifications',
    'production_cost_entries',
    'production_material_transactions',
    'production_operation_transactions',
    'production_operations',
    'production_order_materials',
    'production_orders',
    'production_receipts',
    'production_rework_orders',
    'purchase_invoice_allocations',
    'purchase_invoice_freight_lines',
    'purchase_invoices',
    'purchase_receipt_lines',
    'purchase_receipts',
    'purchase_return_lines',
    'purchase_returns',
    'quality_dispositions',
    'quality_inspection_defects',
    'quality_inspections',
    'quality_receipt_links',
    'quality_rework_material_transactions',
    'sales_deliveries',
    'sales_delivery_costs',
    'sales_delivery_lines',
    'sales_invoice_allocations',
    'sales_invoices',
    'sales_return_lines',
    'sales_returns',
    'stock_cost_layers',
    'stock_count_lines',
    'stock_counts',
    'stock_movements',
    'stock_transfer_lines',
    'stock_transfers',
    'subcontract_job_costs',
    'subcontract_job_material_transactions',
    'subcontract_job_materials',
    'subcontract_job_receipts',
    'subcontract_jobs',
    'subcontract_operation_custody_transactions',
    'treasury_opening_balances'
  ];
  master_tables text[] := array[
    'organizations',
    'branches',
    'profiles',
    'chart_of_accounts',
    'products',
    'warehouses',
    'parties'
  ];
begin
  foreach t in array tx_tables loop
    execute format('select count(*) from public.%I', t) into n;
    if n <> 0 then
      raise exception 'Test cleanup incomplete: public.% has % rows', t, n;
    end if;
  end loop;

  foreach t in array master_tables loop
    execute format('select count(*) from public.%I', t) into n;
    if n = 0 then
      raise exception 'Test cleanup removed master data: public.% is empty', t;
    end if;
  end loop;

  raise notice 'Test cleanup verified: 0 rows in all transactional tables; master data preserved.';
end $$;
