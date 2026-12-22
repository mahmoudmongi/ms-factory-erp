-- Test-only reset to default reference data.
-- Clears every transactional table, then all business master data,
-- keeps company/users/roles/chart of accounts/currencies/units,
-- and re-inserts the built-in warehouses, product types, quality defect codes,
-- plus supabase/seed.sql reference rows.
-- Run only through a guarded Test workflow with backup + dry-run.

begin;

truncate table
  public.approval_requests,
  public.audit_log,
  public.bank_reconciliation_lines,
  public.bank_reconciliations,
  public.cash_document_account_allocations,
  public.cash_document_allocations,
  public.cash_document_return_allocations,
  public.cash_document_tenders,
  public.cash_documents,
  public.cash_transfers,
  public.custom_field_values,
  public.document_attachments,
  public.document_lines,
  public.document_number_sequences,
  public.documents,
  public.error_logs,
  public.financial_budget_lines,
  public.financial_budgets,
  public.financial_periods,
  public.fixed_asset_depreciations,
  public.fixed_assets,
  public.hr_advance_repayments,
  public.hr_attendance,
  public.hr_employee_advances,
  public.hr_leave_requests,
  public.hr_payroll_disbursements,
  public.hr_payroll_items,
  public.hr_payroll_journals,
  public.hr_payroll_periods,
  public.import_logs,
  public.journal_lines,
  public.journals,
  public.notifications,
  public.production_cost_entries,
  public.production_material_transactions,
  public.production_operation_transactions,
  public.production_operations,
  public.production_order_materials,
  public.production_orders,
  public.production_receipts,
  public.production_rework_orders,
  public.purchase_invoice_allocations,
  public.purchase_invoice_freight_lines,
  public.purchase_invoices,
  public.purchase_receipt_lines,
  public.purchase_receipts,
  public.purchase_return_lines,
  public.purchase_returns,
  public.quality_dispositions,
  public.quality_inspection_defects,
  public.quality_inspections,
  public.quality_receipt_links,
  public.quality_rework_material_transactions,
  public.sales_deliveries,
  public.sales_delivery_costs,
  public.sales_delivery_lines,
  public.sales_invoice_allocations,
  public.sales_invoices,
  public.sales_return_lines,
  public.sales_returns,
  public.stock_cost_layers,
  public.stock_count_lines,
  public.stock_counts,
  public.stock_movements,
  public.stock_transfer_lines,
  public.stock_transfers,
  public.subcontract_job_costs,
  public.subcontract_job_material_transactions,
  public.subcontract_job_materials,
  public.subcontract_job_receipts,
  public.subcontract_jobs,
  public.subcontract_operation_custody_transactions,
  public.treasury_opening_balances
restart identity cascade;

-- Business master data (not default reference data).
truncate table
  public.boms,
  public.products,
  public.parties,
  public.cost_centers,
  public.hr_employees,
  public.hr_departments,
  public.hr_positions,
  public.hr_shifts,
  public.hr_attendance_penalty_policies,
  public.bank_accounts,
  public.cash_boxes,
  public.wallet_accounts,
  public.custom_field_definitions,
  public.exchange_rates,
  public.warehouses,
  public.product_types,
  public.quality_defect_codes
restart identity cascade;

-- Built-in reference rows (currencies, units, roles, permissions).
\ir ../seed.sql

-- Built-in warehouses for the default MAIN branch.
insert into public.warehouses (branch_id, code, name_ar, name_en, warehouse_type)
select b.id, v.code, v.name_ar, v.name_en, v.warehouse_type
from public.branches b
cross join (values
  ('RAW', 'مخزن الخامات', 'Raw Materials', 'raw_materials'),
  ('WIP', 'مخزن تحت التشغيل', 'Work in Progress', 'work_in_progress'),
  ('FG', 'مخزن المنتج التام', 'Finished Goods', 'finished_goods'),
  ('PUR', 'مخزن البضاعة الجاهزة المشتراة', 'Purchased Goods', 'purchased_goods'),
  ('SCR', 'مخزن الهالك', 'Scrap', 'scrap'),
  ('SUB', 'عهدة التصنيع لدى الغير', 'Subcontractor Custody', 'subcontractor')
) as v(code, name_ar, name_en, warehouse_type)
where b.code = 'MAIN'
on conflict (branch_id, code) do update
set name_ar = excluded.name_ar,
    name_en = excluded.name_en,
    warehouse_type = excluded.warehouse_type,
    is_active = true;

-- Built-in product types for every organization.
insert into public.product_types(organization_id, code, name_ar, name_en, is_system)
select o.id, v.code, v.name_ar, v.name_en, true
from public.organizations o
cross join (values
  ('raw_material', 'خامة', 'Raw Material'),
  ('accessory', 'إكسسوار', 'Accessory'),
  ('finished_good', 'منتج مصنع', 'Finished Good'),
  ('purchased_good', 'بضاعة مشتراة', 'Purchased Good'),
  ('service', 'خدمة', 'Service')
) as v(code, name_ar, name_en)
on conflict (organization_id, code) do update
set name_ar = excluded.name_ar,
    name_en = excluded.name_en,
    is_system = true;

-- Built-in quality defect codes for every organization.
insert into public.quality_defect_codes(organization_id, code, name_ar, name_en, category, default_severity)
select o.id, v.code, v.name_ar, v.name_en, v.category, v.default_severity
from public.organizations o
cross join (values
  ('FABRIC_STAIN', 'بقعة بالقماش', 'Fabric stain', 'fabric', 'medium'),
  ('FABRIC_HOLE', 'قطع أو ثقب بالقماش', 'Fabric hole / tear', 'fabric', 'high'),
  ('MEASUREMENT', 'مقاس غير مطابق', 'Measurement mismatch', 'measurement', 'high'),
  ('SEWING_OPEN', 'غرز مفتوحة', 'Open seam', 'sewing', 'high'),
  ('SEWING_SKIP', 'غرز ساقطة', 'Skipped stitches', 'sewing', 'medium'),
  ('COLOR_MISMATCH', 'اختلاف اللون', 'Color mismatch', 'color', 'medium'),
  ('PRINT_DEFECT', 'عيب طباعة', 'Printing defect', 'printing', 'medium'),
  ('FINISHING', 'عيب تشطيب', 'Finishing defect', 'finishing', 'medium'),
  ('OTHER', 'عيب آخر', 'Other defect', 'other', 'low')
) as v(code, name_ar, name_en, category, default_severity)
on conflict (organization_id, code) do update
set name_ar = excluded.name_ar,
    name_en = excluded.name_en,
    category = excluded.category,
    default_severity = excluded.default_severity,
    is_active = true;

commit;
