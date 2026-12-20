# Supabase Migration Ledger Reconciliation Map

**Generated:** 2026-12-21  
**Branch:** `main`  
**Source commit:** `6713c67770912d8ce5eb5586b8bad990fb004b0f`  
**Projects:** Test `zscquwqjcjdzswbwzvsc`; Production `kgnucuzqiauufyiageez`

## Safety boundary

Read-only comparison of live Supabase migration ledgers against current `main` SQL files. Normalization removes a leading 14-digit timestamp and the known `_prod_sync` / `_legacy_duplicate` suffix. This is a matching aid, not proof of identical SQL bodies.

No migration was applied, replayed, repaired, or removed. No ledger rows were edited. Do not directly modify `supabase_migrations.schema_migrations` or use `supabase migration repair` until exact historical SQL bodies, effects, and a supported per-environment repair plan are reviewed and explicitly approved.

## Summary

| Metric | Test | Production |
|---|---:|---:|
| Ledger rows | 440 | 453 |
| Distinct raw names | 426 | 450 |
| Distinct normalized names | 426 | 450 |
| Duplicate normalized groups | 10 | 3 |
| Ledger names without current `main` source | 6 | 36 |

- Current `main` SQL migration files: **458**
- Shared normalized ledger names: **391**
- Shared names with matching version value: **1**
- Shared names with non-intersecting version values: **390**
- Test-only normalized names: **35**
- Production-only normalized names: **59**
- Current source names absent from both ledgers: **8**
- Full row-level mapping: [`MIGRATION_LEDGER_MAP.csv`](./MIGRATION_LEDGER_MAP.csv)

## Duplicate normalized groups

### Test
- `accounting_financial_statements`: `20261205151828`, `20261205203400`
- `accounting_report_branch_filter`: `20261205151853`, `20261205203402`
- `accounting_cost_centers`: `20261205152325`, `20261205203404`
- `accounting_cost_center_statement`: `20261205152834`, `20261205203405`
- `revoke_public_execute_from_draft_mutation_impls`: `20261219150332`, `20261219235645`
- `enforce_positive_one_sided_journal_lines`: `20261220000153`, `20261220010709`
- `dashboard_drilldown_display`: `20261220121246`, `20261220121453`
- `report_table_display`: `20261220122903`, `20261220123028`
- `purchase_invoice_display`: `20261220125113`, `20261220125151`, `20261220125252`, `20261220125846`
- `purchase_invoice_register_display`: `20261220125233`, `20261220125255`, `20261220125441`, `20261220125851`

### Production
- `fix_custom_field_value_validation`: `20261207110646`, `20261207114604`
- `manager_purchase_missing_quantity_hold`: `20261207123914`, `20261207133801`
- `enforce_positive_one_sided_journal_lines`: `20261220000158`, `20261220010716`

## Test-only normalized names

`branch_safe_invoice_settlement_security`, `cash_allocation_manual_fifo_guard`, `coa_posting_guards_reviewed_test`, `covering_indexes_perf`, `exclude_waste_from_production_output_cost`, `fix_external_operation_completion_for_upstream_yield`, `fix_import_logs_org_scope`, `fix_invoice_settlement_tax_inclusion`, `fix_production_external_operation_sequence_and_custody`, `fix_purchase_freight_posting_journal`, `fix_return_valuations_header_discount`, `guard_manufacturing_cost_journal_reversal`, `harden_private_mutation_search_paths_and_fk_indexes`, `harden_subcontract_material_dispatch_search_path`, `invoker_expense_voucher_wrapper`, `invoker_wrappers_for_draft_mutations`, `manual_journal_fifo_invoice_settlement`, `move_quality_receipt_link_write_to_private_helper`, `party_balances_tax_inclusion`, `product_branch_balances_rpc`, `purchase_freight_lines`, `purchase_invoice_freight_capitalization`, `report_movement_ledger_rpc`, `report_operational_aggregates`, `restore_branch_safe_invoice_settlement_after_dashboard_sync`, `restore_full_issue_production_costing`, `restore_invoker_manual_journal_wrapper`, `restore_sales_return_delivery_units_after_header_discount`, `restore_tax_inclusive_invoice_settlement_after_security_sync`, `restrict_subcontract_dispatch_impl_execute`, `restrict_subcontract_dispatch_rpc_grants`, `returnable_invoices_rpc`, `revoke_service_role_settlement_access`, `rls_permission_semi_join`, `secure_quality_receipt_link_wrappers`

## Production-only normalized names

`apply_manager_inventory_warehouse_mapping_and_open_jobs`, `attribute_p79_p81_companions_to_hook`, `coa_posting_guards`, `coa_structure_and_cashflow`, `convert_legacy_manager_orders_to_subcontract_jobs`, `covering_indexes_perf_20261215120000`, `delete_duplicate_party_accounts`, `delete_orphan_mgr_accounts`, `delete_wallet_legacy_bank`, `delete_wallet_legacy_gl`, `discharge_rework_materials_a`, `discharge_rework_materials_b`, `discharge_rework_materials_c`, `fix_posted_purchase_edit_header_discount`, `fix_posted_sales_edit_header_discount`, `fix_refund_direction_posting`, `fix_return_valuations_header_discount_a`, `fix_return_valuations_header_discount_b`, `fix_return_valuations_header_discount_c`, `fix_return_valuations_header_discount_d`, `hold_negative_zipper_opening_balance`, `invoice_header_discounts_posting`, `invoice_header_discounts_views`, `invoice_settlement_branch_rpc_20261215130000`, `manager_reconciliation_adjustments`, `manual_fifo_draft_guard`, `manual_fifo_helper`, `manual_fifo_posting_validator`, `manual_journal_fifo_outstanding`, `manual_journal_fifo_settlement_view`, `merge_open_financial_periods`, `party_settlement_cash_vouchers`, `preserve_legacy_manager_order_status`, `product_branch_balances_20261215140000`, `purchase_freight_lines_impl`, `purchase_freight_lines_table`, `purchase_invoice_freight_capitalization_part1`, `purchase_invoice_freight_capitalization_part2`, `qa_foundation_integrity_alignment`, `qa_foundation_reconciliation`, `reopen_m_po_26_27_28`, `report_movement_ledger_20261215170000`, `report_operational_aggregates_20261215160000`, `restore_completed_legacy_subcontract_acceptance`, `restore_party_control_accounts`, `returnable_invoices_rpc_20261215190000`, `revoke_manual_fifo_helper_direct_execute`, `rls_permission_semi_join_20261215180000`, `seed_manager_inventory_snapshot_staging`, `settlement_rpc_security_definer_20261215150000`, `stage_manager_inventory_snapshot`, `subcontract_usage_ready_guard`, `subcontractor_party_kind_only`, `treasury_expense_account_vouchers`, `unify_cash_draft_check`, `unify_dashboard_outstanding`, `unify_party_balances_tax`, `unify_settlement_view`, `wallet_code_retire`

## Production ledger names with no current source file

`covering_indexes_perf_20261215120000`, `discharge_rework_materials_a`, `discharge_rework_materials_b`, `discharge_rework_materials_c`, `fix_refund_direction_posting`, `fix_return_valuations_header_discount_a`, `fix_return_valuations_header_discount_b`, `fix_return_valuations_header_discount_c`, `fix_return_valuations_header_discount_d`, `invoice_header_discounts_posting`, `invoice_header_discounts_views`, `invoice_settlement_branch_rpc_20261215130000`, `link_subcontract_sheet_invoices`, `manual_fifo_draft_guard`, `manual_fifo_helper`, `manual_fifo_posting_validator`, `manual_journal_fifo_outstanding`, `manual_journal_fifo_settlement_view`, `product_branch_balances_20261215140000`, `purchase_freight_lines_impl`, `purchase_freight_lines_table`, `purchase_invoice_freight_capitalization_part1`, `purchase_invoice_freight_capitalization_part2`, `qa_foundation_integrity_alignment`, `qa_foundation_reconciliation`, `report_movement_ledger_20261215170000`, `report_operational_aggregates_20261215160000`, `returnable_invoices_rpc_20261215190000`, `revoke_manual_fifo_helper_direct_execute`, `rls_permission_semi_join_20261215180000`, `settlement_rpc_security_definer_20261215150000`, `subcontract_usage_ready_guard`, `unify_cash_draft_check`, `unify_dashboard_outstanding`, `unify_party_balances_tax`, `unify_settlement_view`

## Test ledger names with no current source file

`coa_posting_guards_reviewed_test`, `link_subcontract_sheet_invoices`, `party_balances_tax_inclusion`, `restore_branch_safe_invoice_settlement_after_dashboard_sync`, `restore_tax_inclusive_invoice_settlement_after_security_sync`, `restrict_subcontract_dispatch_rpc_grants`

## Current main source names absent from both ledgers

`discharge_rework_materials`, `guard_purchase_edit_fifo_rebuild`, `invoice_settlement_branch_rpc`, `journal_line_party_attribution`, `journal_line_party_from_manager_export`, `revoke_public_execute_from_draft_mutation_impls_acl_fix`, `settlement_rpc_security_definer`, `unify_invoice_outstanding_refund_direction`

## Interpretation and safe path

The ledger drift is materially larger than the remaining catalog differences. Similar names and different versions do not establish that a migration is safe to replay or that its effects are missing. Historical migrations include renamed, split, consolidated, data-transforming, security/ACL, and environment-specific changes.

1. Freeze migration application while the reconciliation is reviewed.
2. Recover exact historical SQL bodies from Git history, deployment records, or trusted backups for every ledger-only item.
3. Compare body hashes and classify each migration: schema-only, function replacement, ACL/security, data transform/import, destructive, duplicate, superseded, or environment-specific.
4. Verify intended effects against live catalogs and data invariants; record present/absent/partial/diverged.
5. Build separate Test and Production reconciliation plans. Prefer forward-only idempotent migrations only when desired state and data effects are proven.
6. Do not replay historical data migrations or manually delete duplicate ledger rows.
7. Any Production DDL, ledger repair, or business-data change requires explicit approval, a verified backup, rollback plan, and Test validation first.

## Closure condition

Close R1 only after every ledger-only and source-only item has an evidence-backed disposition, duplicate groups are explained, exact historical bodies are accounted for, and the supported remediation plan is executed and validated.
