-- Phase-2 audit (2026-12-16): every public FK column gets a leading index.
-- Measured live on QA: 34 FKs across 18 tables had no index starting with
-- the FK column (the brief's 493 figure was stale; total FKs = 457).
-- Index-only: no data, formula, RLS or behavior change. IF NOT EXISTS
-- keeps replay idempotent on a clean database.

create index if not exists bom_lines_source_unit_code_fk_idx on public.bom_lines(source_unit_code);
create index if not exists document_lines_unit_code_fk_idx on public.document_lines(unit_code);
create index if not exists error_logs_branch_id_fk_idx on public.error_logs(branch_id);
create index if not exists error_logs_organization_id_fk_idx on public.error_logs(organization_id);
create index if not exists error_logs_user_id_fk_idx on public.error_logs(user_id);
create index if not exists financial_periods_closing_journal_id_fk_idx on public.financial_periods(closing_journal_id);
create index if not exists fixed_asset_depreciations_branch_id_fk_idx on public.fixed_asset_depreciations(branch_id);
create index if not exists fixed_asset_depreciations_created_by_fk_idx on public.fixed_asset_depreciations(created_by);
create index if not exists fixed_asset_depreciations_organization_id_fk_idx on public.fixed_asset_depreciations(organization_id);
create index if not exists fixed_assets_accum_depr_account_fk_idx on public.fixed_assets(accumulated_depreciation_account_id);
create index if not exists fixed_assets_asset_account_id_fk_idx on public.fixed_assets(asset_account_id);
create index if not exists fixed_assets_cost_center_id_fk_idx on public.fixed_assets(cost_center_id);
create index if not exists fixed_assets_created_by_fk_idx on public.fixed_assets(created_by);
create index if not exists fixed_assets_depr_expense_account_fk_idx on public.fixed_assets(depreciation_expense_account_id);
create index if not exists fixed_assets_disposal_journal_id_fk_idx on public.fixed_assets(disposal_journal_id);
create index if not exists fixed_assets_disposed_by_fk_idx on public.fixed_assets(disposed_by);
create index if not exists import_logs_branch_id_fk_idx on public.import_logs(branch_id);
create index if not exists import_logs_organization_id_fk_idx on public.import_logs(organization_id);
create index if not exists import_logs_user_id_fk_idx on public.import_logs(user_id);
create index if not exists journals_closing_period_id_fk_idx on public.journals(closing_period_id);
create index if not exists production_material_transactions_source_unit_code_fk_idx on public.production_material_transactions(source_unit_code);
create index if not exists production_order_materials_source_unit_code_fk_idx on public.production_order_materials(source_unit_code);
create index if not exists purchase_invoice_allocations_unit_code_fk_idx on public.purchase_invoice_allocations(unit_code);
create index if not exists purchase_invoices_warehouse_id_fk_idx on public.purchase_invoices(warehouse_id);
create index if not exists sales_invoices_warehouse_id_fk_idx on public.sales_invoices(warehouse_id);
create index if not exists sales_return_lines_unit_code_fk_idx on public.sales_return_lines(unit_code);
create index if not exists stock_cost_layers_organization_id_fk_idx on public.stock_cost_layers(organization_id);
create index if not exists stock_cost_layers_product_id_fk_idx on public.stock_cost_layers(product_id);
create index if not exists stock_cost_layers_variant_id_fk_idx on public.stock_cost_layers(variant_id);
create index if not exists subcontract_job_material_transactions_source_unit_code_fk_idx on public.subcontract_job_material_transactions(source_unit_code);
create index if not exists subcontract_job_materials_source_unit_code_fk_idx on public.subcontract_job_materials(source_unit_code);
create index if not exists wallet_accounts_currency_code_fk_idx on public.wallet_accounts(currency_code);
create index if not exists wallet_accounts_gl_account_id_fk_idx on public.wallet_accounts(gl_account_id);
create index if not exists wallet_accounts_organization_id_fk_idx on public.wallet_accounts(organization_id);
