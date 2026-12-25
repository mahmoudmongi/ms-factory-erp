# Supabase Migration Ledger Reconciliation Map

**Generated:** 2026-12-21  
**Branch:** `main`  
**Source commit used for tree:** `cbaf40bd177a2e79aa3ef18584d807685e108e4c`  
**Projects:** Test `zscquwqjcjdzswbwzvsc`; Production `kgnucuzqiauufyiageez`

> Roles were swapped on 2026-12-24: `zscquw…` is now Production and `kgnuc…` is now Test. The project lines above and every count in this document describe the 2026-12-21 snapshot, not the current mapping.

## Matching rule

Names are normalized by:
1. Removing a leading 14-digit timestamp and underscore.
2. Removing a trailing underscore + 14-digit timestamp (important for environment-applied names such as `invoice_settlement_branch_rpc_20261215130000`).
3. Removing known `_prod_sync` / `_legacy_duplicate` suffixes.

This is a matching aid only. It does not prove identical SQL bodies or equivalent data effects.

## Safety boundary

Read-only comparison only. No migration was applied, replayed, repaired, or removed. No row in `supabase_migrations.schema_migrations` was edited. Do not use direct ledger DML or `supabase migration repair` before a supported, per-environment repair plan and explicit approval.

## Counts

| Metric | Test | Production |
|---|---:|---:|
| Ledger rows | 440 | 453 |
| Distinct raw names | 426 | 450 |
| Distinct normalized names | 426 | 450 |
| Duplicate normalized groups | 10 | 3 |
| Ledger names without current main source | 6 | 30 |

- Current `main` SQL files: **458**
- Shared normalized names: **395**
- Shared names with matching version value: **1**
- Shared names with non-intersecting version sets: **394**
- Test-only names: **31**
- Production-only names: **55**
- Current source names absent from both ledgers: **6**
- Full row mapping: [`MIGRATION_LEDGER_MAP.csv`](./MIGRATION_LEDGER_MAP.csv)

## Duplicate groups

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

## Test-only names
`branch_safe_invoice_settlement_security`, `cash_allocation_manual_fifo_guard`, `coa_posting_guards_reviewed_test`, `exclude_waste_from_production_output_cost`, `fix_external_operation_completion_for_upstream_yield`, `fix_import_logs_org_scope`, `fix_invoice_settlement_tax_inclusion`, `fix_production_external_operation_sequence_and_custody`, `fix_purchase_freight_posting_journal`, `fix_return_valuations_header_discount`, `guard_manufacturing_cost_journal_reversal`, `harden_private_mutation_search_paths_and_fk_indexes`, `harden_subcontract_material_dispatch_search_path`, `invoker_expense_voucher_wrapper`, `invoker_wrappers_for_draft_mutations`, `manual_journal_fifo_invoice_settlement`, `move_quality_receipt_link_write_to_private_helper`, `party_balances_tax_inclusion`, `product_branch_balances_rpc`, `purchase_freight_lines`, `purchase_invoice_freight_capitalization`, `report_movement_ledger_rpc`, `restore_branch_safe_invoice_settlement_after_dashboard_sync`, `restore_full_issue_production_costing`, `restore_invoker_manual_journal_wrapper`, `restore_sales_return_delivery_units_after_header_discount`, `restore_tax_inclusive_invoice_settlement_after_security_sync`, `restrict_subcontract_dispatch_impl_execute`, `restrict_subcontract_dispatch_rpc_grants`, `revoke_service_role_settlement_access`, `secure_quality_receipt_link_wrappers`

## Production-only names
`apply_manager_inventory_warehouse_mapping_and_open_jobs`, `attribute_p79_p81_companions_to_hook`, `coa_posting_guards`, `coa_structure_and_cashflow`, `convert_legacy_manager_orders_to_subcontract_jobs`, `delete_duplicate_party_accounts`, `delete_orphan_mgr_accounts`, `delete_wallet_legacy_bank`, `delete_wallet_legacy_gl`, `discharge_rework_materials_a`, `discharge_rework_materials_b`, `discharge_rework_materials_c`, `fix_posted_purchase_edit_header_discount`, `fix_posted_sales_edit_header_discount`, `fix_refund_direction_posting`, `fix_return_valuations_header_discount_a`, `fix_return_valuations_header_discount_b`, `fix_return_valuations_header_discount_c`, `fix_return_valuations_header_discount_d`, `hold_negative_zipper_opening_balance`, `invoice_header_discounts_posting`, `invoice_header_discounts_views`, `invoice_settlement_branch_rpc`, `manager_reconciliation_adjustments`, `manual_fifo_draft_guard`, `manual_fifo_helper`, `manual_fifo_posting_validator`, `manual_journal_fifo_outstanding`, `manual_journal_fifo_settlement_view`, `merge_open_financial_periods`, `party_settlement_cash_vouchers`, `preserve_legacy_manager_order_status`, `product_branch_balances`, `purchase_freight_lines_impl`, `purchase_freight_lines_table`, `purchase_invoice_freight_capitalization_part1`, `purchase_invoice_freight_capitalization_part2`, `qa_foundation_integrity_alignment`, `qa_foundation_reconciliation`, `reopen_m_po_26_27_28`, `report_movement_ledger`, `restore_completed_legacy_subcontract_acceptance`, `restore_party_control_accounts`, `revoke_manual_fifo_helper_direct_execute`, `seed_manager_inventory_snapshot_staging`, `settlement_rpc_security_definer`, `stage_manager_inventory_snapshot`, `subcontract_usage_ready_guard`, `subcontractor_party_kind_only`, `treasury_expense_account_vouchers`, `unify_cash_draft_check`, `unify_dashboard_outstanding`, `unify_party_balances_tax`, `unify_settlement_view`, `wallet_code_retire`

## Production ledger names without a current source file
`discharge_rework_materials_a`, `discharge_rework_materials_b`, `discharge_rework_materials_c`, `fix_refund_direction_posting`, `fix_return_valuations_header_discount_a`, `fix_return_valuations_header_discount_b`, `fix_return_valuations_header_discount_c`, `fix_return_valuations_header_discount_d`, `invoice_header_discounts_posting`, `invoice_header_discounts_views`, `link_subcontract_sheet_invoices`, `manual_fifo_draft_guard`, `manual_fifo_helper`, `manual_fifo_posting_validator`, `manual_journal_fifo_outstanding`, `manual_journal_fifo_settlement_view`, `product_branch_balances`, `purchase_freight_lines_impl`, `purchase_freight_lines_table`, `purchase_invoice_freight_capitalization_part1`, `purchase_invoice_freight_capitalization_part2`, `qa_foundation_integrity_alignment`, `qa_foundation_reconciliation`, `report_movement_ledger`, `revoke_manual_fifo_helper_direct_execute`, `subcontract_usage_ready_guard`, `unify_cash_draft_check`, `unify_dashboard_outstanding`, `unify_party_balances_tax`, `unify_settlement_view`

## Test ledger names without a current source file
`coa_posting_guards_reviewed_test`, `link_subcontract_sheet_invoices`, `party_balances_tax_inclusion`, `restore_branch_safe_invoice_settlement_after_dashboard_sync`, `restore_tax_inclusive_invoice_settlement_after_security_sync`, `restrict_subcontract_dispatch_rpc_grants`

## Current main source names absent from both ledgers
`discharge_rework_materials`, `guard_purchase_edit_fifo_rebuild`, `journal_line_party_attribution`, `journal_line_party_from_manager_export`, `revoke_public_execute_from_draft_mutation_impls_acl_fix`, `unify_invoice_outstanding_refund_direction`

## Historical source/effect review of source-only migrations

The following historical SQL bodies were recovered from Git commit history where available and checked against current live function state:

- `journal_line_party_attribution` and `journal_line_party_from_manager_export`: recovered from commit `dc3464847779914b79a22d62c91afdaf6b6e686a`. They include explicit journal-line party attribution and a Manager export-driven data backfill. Production currently has 166 attributed journal lines across 152 journals in the audited organization; Test has 10 journal lines and zero attributed lines. This is dataset-specific accounting data, not a schema parity gap. Do not replay the backfill or fabricate Test journal attribution.
- `discharge_rework_materials`: recovered from commit `1bdeb23a737ef10ffb0359e0025ac6e7b336bedd` (file `20261213132000_discharge_rework_materials.sql`). The three affected private function bodies are identical in Test and Production by live body hash; Production ledger records split `_a/_b/_c` variants, Test does not. Final behavior is present in both; do not replay.
- `guard_purchase_edit_fifo_rebuild`: recovered from commit `1bdeb23a737ef10ffb0359e0025ac6e7b336bedd`. The live `private.edit_posted_purchase_invoice_impl` body hash is identical in both environments; effect is present, no replay needed.
- `unify_invoice_outstanding_refund_direction`: recovered from commit `29f0b9752d1ba9fb792429f7c32a9182ec1c1b91`. Live `party_balances`, `post_cash_document_impl`, and `create_cash_document_draft_impl` bodies have matching semantic hashes after whitespace/comment normalization. Effect is present in both; no replay needed.
- `revoke_public_execute_from_draft_mutation_impls_acl_fix`: no historical file was recovered by path history. Current live private SECURITY DEFINER catalog shows zero routines executable by anon/PUBLIC in either environment; authenticated EXECUTE grants remain and must be assessed only with wrapper/dependency review. Do not infer this proves every intended grant is correct.
- The other similarly named production ledger entries with trailing timestamp suffixes now correctly map to current `main` files; they are not source-only migrations after normalization.

## Additional live security/function evidence

- Production private SECURITY DEFINER functions: 235 total; Test: 227.
- No function in either environment lacks an explicit `search_path`.
- Empty search_path: 143 Production / 135 Test; non-empty pinned search_path: 92 in each. These 92 are not automatically classified as exploitable: `anon`/PUBLIC cannot execute them and authenticated/anon cannot CREATE in `public` or `private`. Keep least-privilege and helper dependency review open; do not mass-rewrite without tests.
- Authenticated can execute 198 Production / 199 Test private SECURITY DEFINER routines; `private` schema USAGE remains granted to authenticated. PostgREST exposed-schema configuration is a separate dashboard allowlist and was not independently readable through the connector.

## Safe remediation strategy

1. Freeze migration application during review.
2. Recover exact SQL bodies for every ledger-only item where possible; where unavailable, preserve the fact as unrecovered rather than infer SQL from a slug.
3. Compare historical bodies to live catalogs and data; classify as present, absent, partial, superseded, renamed, split, data-only, or environment-specific.
4. Keep Production Manager/accounting backfills and historical financial data migrations separate from schema parity.
5. Build a forward-only plan only for proven missing desired state; test on Test with representative fixtures.
6. Require explicit approval, verified backup, and rollback plan before any Production DDL, ledger repair, or data-changing reconciliation.

## Closure condition

Close R1 only when every ledger-only and source-only item has an evidence-backed disposition, duplicate groups are explained, exact historical bodies are accounted for or explicitly marked unrecoverable, and any approved remediation is validated.


## Live function-catalog comparison — 2026-12-21

- Production has 487 public/private function/procedure signatures; Test has 479. There are 478 shared signatures, nine Production-only helpers (all `private.mgr_import_*` import helpers), and one Test-only helper (`private.create_manual_journal_draft_impl`).
- Across the 478 shared signatures, SECURITY DEFINER status, `proconfig`/search_path, and `anon`/`authenticated` EXECUTE flags match exactly (zero ACL/security-config mismatches).
- Raw `prosrc` hashes differ on 51 shared functions. Most are formatting/comments/case differences. After case/comment/whitespace normalization, only three wrappers differ: `public.create_journal_draft`, `public.edit_draft_purchase_return`, and `public.edit_draft_sales_return`.
  - The two return wrappers differ only in terminal `END` semicolon formatting; their delegated implementation is the same.
  - The journal wrapper is behaviorally equivalent: Production calls `private.create_journal_draft_impl` then marks the journal `is_manual_entry=true`; Test calls `private.create_manual_journal_draft_impl`, which calls the same implementation and performs the same update. Both helpers use empty search_path and the public wrapper is SECURITY INVOKER.
- Additional important functions are identical by raw/semantic hash across environments: `invoice_settlement_for_branch`, `product_branch_balances`, `report_movement_ledger`, `report_subcontracting_rows`, `edit_posted_purchase_invoice_impl`, `post_cash_document_impl`, and the three rework material/receipt implementations. This confirms several differently named ledger migrations have the same final function state in both databases.
- Production's nine Manager import helpers are private-only and were not exposed through public RPC; do not drop or synchronize them blindly. The Test-only manual journal helper is used by the Test wrapper as described above.


## Live refresh — 2026-12-21 06:21 UTC

A fresh read-only `list_migrations` comparison after the purchase-invoice Test work found the following current counts (the original sections above are the earlier snapshot and are retained for traceability):

| Metric | Test | Production |
|---|---:|---:|
| Ledger rows | 443 | 453 |
| Distinct raw / normalized names | 428 | 450 |
| Duplicate normalized-name groups | 11 | 3 |
| Ledger names without a current main source | 6 | 30 |

- Current `main` SQL migration files: **460**.
- Shared normalized names: **395**; shared names with matching version values: **1**; shared names with non-intersecting version sets: **394**.
- Test-only normalized names: **33**; Production-only: **55**; source-only: **6**.
- New Test duplicate group: `purchase_invoice_companion_settlement_parity` has versions `20261221055158` and `20261221055230`. Current `main` contains only `20261221055158_purchase_invoice_companion_settlement_parity.sql`; the second ledger version is a historical/provisional filename application and has no current source file. Do not delete or repair either ledger row without a documented per-environment migration-history plan and explicit approval.
- New Test-only migration: `20261221055607_exclude_mgr_purchase_companion_from_manual_pool`. Its source exists on `main`; it has not been applied to Production.

The new duplicate was not included in the original map snapshot above. The live counts supersede the earlier Test row count and duplicate-group count for current-state reporting; the prior reconciliation dispositions remain unchanged. No migration ledger rows were edited.


## Live refresh — 2026-12-21 13:32 +02

Fresh read-only inventory after the latest Test and Production workspaces were rechecked:

| Metric | Test | Production |
|---|---:|---:|
| Ledger rows | 444 | 454 |
| Distinct normalized names | 429 | 451 |
| Duplicate normalized groups | 11 | 3 |
| Ledger names without current source file | 6 | 30 |

- Current `main` SQL files: **461**.
- Shared normalized names: **396**.
- Shared names with any overlapping version value: **1**; the other **395** shared names have disjoint version sets. Version equality is not a semantic-effect proof.
- Test-only names: **33**; Production-only names: **55**.
- Current source names absent from both ledgers: **6**: `journal_line_party_attribution`, `journal_line_party_from_manager_export`, `discharge_rework_materials`, `guard_purchase_edit_fifo_rebuild`, `unify_invoice_outstanding_refund_direction`, `revoke_public_execute_from_draft_mutation_impls_acl_fix`. Prior historical-source/function-effect review remains relevant; do not replay any of these by slug alone.
- Test duplicate normalized groups: 11. The previously documented ten groups remain, and the newly observed group is `purchase_invoice_companion_settlement_parity` with ledger versions `20261221055158` and `20261221055230`.
- Production duplicate groups remain the three previously documented: `fix_custom_field_value_validation`, `manager_purchase_missing_quantity_hold`, and `enforce_positive_one_sided_journal_lines`.
- Test ledger-only names remain the six previously listed. Production ledger-only names remain 30; the existing list is retained above.
- No migration ledger rows, schema objects, business data, or migration files were changed in this refresh. No migration was applied, repaired, replayed, or removed.

**Disposition:** R1 remains open. The normalized counts are inventory evidence only. Every ledger-only migration still needs exact historical SQL/effect evidence or an explicit unrecoverable/environment-specific disposition, and any desired-state remediation must be forward-only, Test-validated, and separately approved before Production.


## Source-alias inventory — 2026-12-21

The refreshed CSV now includes **490 normalized names** across current source and both live ledgers, based on 461 SQL files (455 normalized source names). For 26 Production-only ledger names with no exact same-name source file, the map records a **candidate consolidated/current source file** rather than leaving the source blank. These are search/review leads only; the mapping does not prove byte-identical SQL, full effect equivalence, or safe replay.

| Production-only ledger name | Candidate current source file |
|---|---|
| `discharge_rework_materials_a` | `20261213132000_discharge_rework_materials.sql` |
| `discharge_rework_materials_b` | `20261213132000_discharge_rework_materials.sql` |
| `discharge_rework_materials_c` | `20261213132000_discharge_rework_materials.sql` |
| `fix_refund_direction_posting` | `20261214120000_unify_invoice_outstanding_refund_direction.sql` |
| `fix_return_valuations_header_discount_a` | `20261213124000_fix_return_valuations_header_discount.sql` |
| `fix_return_valuations_header_discount_b` | `20261213124000_fix_return_valuations_header_discount.sql` |
| `fix_return_valuations_header_discount_c` | `20261213124000_fix_return_valuations_header_discount.sql` |
| `fix_return_valuations_header_discount_d` | `20261213124000_fix_return_valuations_header_discount.sql` |
| `invoice_header_discounts_posting` | `20261212150000_invoice_header_discounts.sql` |
| `invoice_header_discounts_views` | `20261212150000_invoice_header_discounts.sql` |
| `manual_fifo_draft_guard` | `20261214132000_cash_allocation_manual_fifo_guard.sql` |
| `manual_fifo_helper` | `20261214132000_cash_allocation_manual_fifo_guard.sql` |
| `manual_fifo_posting_validator` | `20261214132000_cash_allocation_manual_fifo_guard.sql` |
| `manual_journal_fifo_outstanding` | `20261214131000_manual_journal_fifo_invoice_settlement.sql` |
| `manual_journal_fifo_settlement_view` | `20261214131000_manual_journal_fifo_invoice_settlement.sql` |
| `product_branch_balances` | `20261215140000_product_branch_balances_rpc.sql` |
| `purchase_freight_lines_impl` | `20261214144000_purchase_freight_lines.sql` |
| `purchase_freight_lines_table` | `20261214144000_purchase_freight_lines.sql` |
| `purchase_invoice_freight_capitalization_part1` | `20261214142000_purchase_invoice_freight_capitalization.sql` |
| `purchase_invoice_freight_capitalization_part2` | `20261214142000_purchase_invoice_freight_capitalization.sql` |
| `report_movement_ledger` | `20261215170000_report_movement_ledger_rpc.sql` |
| `revoke_manual_fifo_helper_direct_execute` | `20261214132000_cash_allocation_manual_fifo_guard.sql` |
| `unify_cash_draft_check` | `20261214132000_cash_allocation_manual_fifo_guard.sql` |
| `unify_dashboard_outstanding` | `20261214131000_manual_journal_fifo_invoice_settlement.sql` |
| `unify_party_balances_tax` | `20261214120000_unify_invoice_outstanding_refund_direction.sql` |
| `unify_settlement_view` | `20261214131000_manual_journal_fifo_invoice_settlement.sql` |

Additional non-aliased ledger-only entries (including QA foundation/data-only items and entries with no defensible current-source candidate) remain intentionally unmapped. Do not replay any candidate source or alter migration history based on this alias table. Close each item only after historical SQL or commit-tree evidence, catalog/data effect comparison, and an explicit disposition (combined, superseded, data-only, environment-specific, unrecoverable, or missing desired state).


## Latest live schema/function comparison — 2026-12-21 (current snapshot)

**Source commit:** `cbaf40bd177a2e79aa3ef18584d807685e108e4c`. The live ledger inventory remains Test **444** rows / Production **454** rows; `main` contains **461** SQL files and **455** normalized source names. The existing 490-row CSV map was compared with both current live ledgers: **zero row/version mismatches**. Counts in the earlier sections are historical snapshots; the `13:32 +02` refresh and this section supersede them for current state.

### Structural comparison

- Columns: Test **1,588**, Production **1,590**. No Test-only columns and no changed shared column definitions were found. Production alone has:
  - `public.journals.created_at timestamptz NOT NULL DEFAULT now()`
  - `public.stock_movements.created_at timestamptz NOT NULL DEFAULT now()`
- Both columns are present in the current `20261204085942_initial_schema.sql` source, but are absent from the live Test schema despite its initial-schema ledger row. This is a real Test schema gap; the precise historical cause is not established. Do not patch the old ledger entry. Any correction should be a new forward-only migration, first validated on Test.
- Constraints: **972** in each environment. The differing names on `journal_lines` and `stock_movements` are mostly naming drift:
  - Both environments enforce the strong journal invariant “exactly one positive debit or credit”; Test names the strong constraint `journal_lines_exactly_one_side_positive`, while Production has it as `journal_lines_check`. Both also retain a weaker legacy constraint.
  - Both environments have the same weaker stock-movement direction check under different constraint names.
- The source-only `journal_line_party_attribution` effect is present in both schemas (`journal_lines.party_id` and its indexes). Production has 166 attributed lines out of 2,844; Test has 0 rows after the approved Test cleanup. Do not replay or synthesize historical attribution in Test.

### Function catalog comparison

Scope: PostgreSQL functions (`pg_proc.prokind = 'f'`) in `public` and `private`.

- Test: **483** functions; Production: **491**; **482** signatures are shared.
- One Test-only helper: `private.create_manual_journal_draft_impl`.
- Nine Production-only helpers are private `mgr_import_*` routines. They are not executable by `anon` or `authenticated`; preserve them during the Manager-import hold.
- Raw `prosrc` hashes differ for **56** shared signatures. After case, comment, and whitespace normalization, **8** definitions still differ. There are **zero** differences in `SECURITY DEFINER`, function `proconfig`/search-path, or `anon`/`authenticated` EXECUTE flags for shared signatures.
- The eight normalized differences are:
  - `private.invoice_manual_settlement_pool`
  - `public.dashboard_invoice_outstanding`
  - `public.invoice_settlement_for_branch`
  - `public.purchase_invoice_additional_cost_for_document`
  - `public.purchase_invoice_display`
  - `public.create_journal_draft`
  - `public.edit_draft_purchase_return`
  - `public.edit_draft_sales_return`
- The two return-edit wrapper differences are terminal `END;` formatting only. The journal-draft wrapper uses a Test-only helper but delegates to the same implementation and sets the same manual-entry flag, as documented in the earlier function review.
- The five remaining differences are functional review candidates, not permission mismatches. They align with Test-only branch/tax-settlement and purchase-companion parity migrations, including `20261221055158_purchase_invoice_companion_settlement_parity.sql` and `20261221055607_exclude_mgr_purchase_companion_from_manual_pool.sql`. These are intentionally not synchronized to Production during this audit; do not apply them to Production without separate accounting/settlement review and approval.
- `public.create_purchase_invoice_draft` and `public.create_sales_invoice_draft` differ only by case/formatting and normalize identically.

### Additional live security evidence

- Both environments still have 103/103 public base tables with RLS enabled and zero public tables granting `anon` SELECT.
- `private.manager_import_exceptions` has RLS disabled in both environments, but neither `anon` nor `authenticated` has SELECT privilege. Keep the schema unexposed; independently verify the Dashboard Exposed Schemas setting before closing this control.
- `public.dashboard_drilldown_display` and `public.report_table_display` are SECURITY INVOKER functions with `anon` EXECUTE in both environments. Public tables still grant no `anon` SELECT, so this is not evidence of direct row exposure; retain it as a least-privilege review item rather than changing grants during this audit.
- The source-only `revoke_public_execute_from_draft_mutation_impls_acl_fix` effect is present for the checked internal draft-mutation helpers: `anon` cannot execute them in either environment.
- The current rework helper functions, settlement views/RPCs, purchase freight-line table, and product/movement reporting RPCs exist in both environments. Their presence supports final-state parity for those objects, but does not reconstruct every historical migration body.

### Disposition

The historical ledger review has progressed beyond name matching: live table columns, constraints, function signatures, selected function definitions, and grants have been compared. It is **not closed**. Remaining evidence gaps are the unrecovered historical SQL/effects for the nine distinct unaliased ledger names, a line-level disposition for the five functional function-body differences, and the two missing Test columns. No ledger row, schema object, function, business row, or Production setting was changed by this audit. CI run `50789997411` is fully green, including `db-invariants`.


## Live refresh — 2026-12-21 14:xx +02 (read-only)

Fresh `list_migrations` reads from both live projects:

| Metric | Test | Production |
|---|---:|---:|
| Ledger rows | 444 | 454 |
| Distinct migration names | 429 | 451 |
| Duplicate-name groups | 11 | 3 |

- Test duplicate groups remain: `accounting_financial_statements`, `accounting_report_branch_filter`, `accounting_cost_centers`, `accounting_cost_center_statement`, `revoke_public_execute_from_draft_mutation_impls`, `enforce_positive_one_sided_journal_lines`, `dashboard_drilldown_display`, `report_table_display`, `purchase_invoice_display`, `purchase_invoice_register_display`, and `purchase_invoice_companion_settlement_parity`.
- The last group has two live Test versions: `20261221055158` and `20261221055230`; current main contains one source migration, `20261221055158_purchase_invoice_companion_settlement_parity.sql`. Its SQL defines/replaces settlement and companion-cost functions, so replay/repair or deleting either ledger row is not justified by the name alone. Treat the second version as historical/provisional duplicate until its exact applied body and application history are recovered.
- Production duplicate groups remain: `fix_custom_field_value_validation`, `manager_purchase_missing_quantity_hold`, and `enforce_positive_one_sided_journal_lines`.
- `manager_manufacturing_cost_component_review` is present in both live ledgers (Test `20261221085623`, Production `20261221093637`) and has one current source file. The source is review/staging integrity work: it adds component/source-line identity, constraints, indexes, and validation/staging triggers; it explicitly does not post costs or clear invoices. Different ledger versions are not evidence of different final effects.
- The Test-only `exclude_mgr_purchase_companion_from_manual_pool` remains at `20261221055607`; its source excludes original/reversal MGRJV-P companion journals from manual FIFO settlement pools. It is not present in Production. Do not sync this accounting behavior to Production without a separate accounting review and explicit approval.
- This refresh confirms the previously documented row/name/duplicate counts; it does not resolve all historical duplicate groups. R1 remains OPEN pending per-group historical SQL/body and effect evidence, especially the multiple purchase display/register entries and repeated security/journal guard entries.
- No ledger DML, migration replay/repair, schema change, business-data write, or Production mutation was performed.


## Reconciliation by stored SQL bodies — 2026-12-21

### Evidence source and completeness

- Confirmed that `supabase_migrations.schema_migrations` stores the original SQL in `statements`, allowing body-level comparison rather than relying only on version/name.
- After the new Test-only importer safety migration, Test has 445 ledger rows and all 445 have non-empty SQL bodies. Production has 454 rows; 451 have SQL bodies and 3 have empty `statements`.
- Neither environment stores rollback SQL in the `rollback` array. A rollback plan must therefore be authored and reviewed separately for any future Production schema change.
- The three Production rows without stored statements are not unresolved source gaps: matching source files exist on `main`, and the resulting effects were verified live in both environments:
  - `20261218162221 / 20261218150000_manufacturing_unit_cost`: manufacturing-cost columns and nonnegative checks exist; the related production/subcontract creation, edit, and receipt functions exist in both projects.
  - `20261218170000 / 20261218170000_draft_edit_reason_and_returns`: draft edit-reason and return-edit functions exist; normalized return-edit definitions match.
  - `20261219120000 / 20261219120000_fix_sales_return_draft_delivery_units`: `private.create_sales_return_draft_impl` exists identically in both projects and includes delivery-line, delivery-cost, unit-code and conversion references.
- The 3 rows above have no SQL body in the ledger, but their source and live effects are independently established; no ledger repair is required.

### Duplicate-name groups: recovered bodies and disposition

All duplicate bodies were retrieved from `statements`, hashed, and compared. No row was deleted, repaired, or replayed.

| Migration name | Body-level finding | Effect classification |
|---|---|---|
| `accounting_cost_center_statement` | Both Test versions have identical 3,047-character SQL body and MD5 `da191c5052e4d886477caf786f96174c`. | Exact duplicate body; repeated function definition is idempotent. |
| `accounting_financial_statements` | Both Test versions have identical 6,172-character body and MD5 `1aa8d0018e89044861ebdf2c9561072a`. | Exact duplicate body; idempotent function/index DDL. |
| `accounting_report_branch_filter` | Both Test versions have identical 6,258-character body and MD5 `ccadb03836525316089e662f2d033664`. | Exact duplicate body; no distinct second effect. |
| `accounting_cost_centers` | Test versions differ: 6,242 chars / `7fd4ec3dd45d30b8efcaa3fe0b1661e1` versus 7,127 chars / `837776cd51bb3c95af023d3753abc9d4`. The later body adds policy drops before recreation. | Real idempotency hardening, not an identical replay. The earlier body is recoverable from the ledger; do not replay it. |
| `dashboard_drilldown_display` | Test versions differ (13,123 vs 13,186 chars); later body fixes the payables balance sign. | Functional correction. Current live function uses the corrected sign. |
| `report_table_display` | Test versions differ (10,066 vs 10,431 chars); later body changes revenue/expense section classification. | Functional evolution. Current live definition uses a consistent grouping expression. |
| `enforce_positive_one_sided_journal_lines` | Test and Production each have two distinct guard bodies. | Constraint-only evolution; current Test and Production both have the strong one-sided-positive guard. Constraint names differ, but the intended invariant is present. No journal data was changed. |
| `purchase_invoice_companion_settlement_parity` | Test versions differ (27,170 vs 26,878 chars); the later body adds `public.invoice_settlement_for_branch` (3 functions become 4; both versions define 2 views). | Functional extension, not a no-op. Current main source contains the branch settlement function. |
| `purchase_invoice_display` | Four Test bodies: 3,760; 3,831; 3,831; 3,830 chars. Earlier versions differ in posted-document filtering and additional-cost clamping; the last two are equivalent apart from a trailing character/newline. | Sequential function evolution; current source and later tax/refund-parity migrations define the intended current behavior. |
| `purchase_invoice_register_display` | Four Test bodies: 1,501; 1,469; 2,016; 2,015 chars. Later versions remove the earlier total filter and add line-summary output; the last two differ only at the end. | Sequential function evolution; current source is the latest display/register definition. |
| `revoke_public_execute_from_draft_mutation_impls` | Test bodies differ in wrapper/comments (201 vs 605 chars) but perform the same two REVOKEs. | Same effective ACL result; repeat is idempotent. |
| `fix_custom_field_value_validation` | Production bodies differ by the table alias used in the validation query; the later body fixes the alias. | Functional bug fix. Current live function uses the corrected `defs` alias. |
| `manager_purchase_missing_quantity_hold` | Production bodies differ only in the review-message wording (16,750 vs 16,837 chars). | Message-only version difference. The current live importer was later overwritten by a separate definition and is tracked under the Manager import safety correction below. |

### Historical ledger-only SQL recovered

- `link_subcontract_sheet_invoices` was recovered from both ledgers (Test version `20261212170159`, Production `20261212170050`). Production's body contains extra comments, but the executable SQL is the same. It updates null party attribution/descriptions and inserts guarded production-operation rows; it does not change journal debit/credit amounts or create journals. It is data-specific and already applied, so the body is retained as ledger evidence rather than copied into the public migration directory or replayed.
- `qa_foundation_reconciliation` (Production `20261206145450`) and `qa_foundation_integrity_alignment` (Production `20261206150449`) were recovered from stored SQL. The first is a historical baseline reconciliation containing table/constraint work, a data update and a drop of the legacy `audit_logs` table; the second adds integrity constraints. Neither may be replayed.
- `coa_posting_guards_reviewed_test` (Test `20261219215609`) was recovered. It only disables posting for reviewed accounts when no journal lines exist; Test currently has no matching account rows, so it has no remaining data effect.
- The other ledger names previously listed as lacking a same-named file are historical aliases/consolidations whose SQL objects are present in current source migrations (including the consolidated rework-material, return-valuation, invoice-discount, manual-FIFO, freight-line, settlement and movement-report migrations). Their live helper functions/views and relevant grants were checked; no missing body remains.

### R1 disposition

<badge color="success">Historical body recovery complete</badge>

R1's historical SQL-body recovery and duplicate-effect classification are complete. This does **not** authorize synchronization of the remaining Test/Production functional differences: the five accounting/settlement candidates and the two missing `created_at` columns remain separate parity/release gates and require accounting review before Production changes. No migration was replayed, repaired, or deleted from either database.
