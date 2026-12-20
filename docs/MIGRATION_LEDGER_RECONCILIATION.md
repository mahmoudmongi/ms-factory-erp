# Supabase Migration Ledger Reconciliation Map

**Generated:** 2026-12-20  
**Branch:** `development-next`  
**Projects:** Test `zscquwqjcjdzswbwzvsc`; Production `kgnucuzqiauufyiageez`

## Summary

| Metric | Test | Production |
|---|---:|---:|
| Ledger rows | 400 | 421 |
| Unique normalized names | 394 | 418 |
| Duplicate normalized names | 6 | 3 |
| Ledger names without a matching current branch source file | 6 | 36 |

- Shared normalized names: **357**
- Test-only normalized names: **37**
- Production-only normalized names: **61**
- Shared names with at least one identical version value: **1**
- Shared names whose version values differ: **356**
- Development branch migration files not represented in either ledger: **12**
- Full mapping, including duplicate rows and source-file versions: `docs/MIGRATION_LEDGER_MAP.csv`.

## Interpretation

The 356 shared-name version mismatches show that the same named migrations were independently recorded with different version values. This is not proof that their SQL effects differ. The live catalog comparison is substantially aligned (103 public tables, 11 views, 193 RLS policies, 626 indexes, 68 public user triggers, 943 constraints), but there are two Production-only `created_at` columns and data differences such as 166 Production `journal_lines.party_id` assignments vs zero in Test.

The 12 current branch files absent from both ledgers must be classified individually. Some are duplicates/superseded by live objects; others are data migrations and must not be replayed blindly:
- `journal_line_party_attribution`, `journal_line_party_from_manager_export`: data attribution; Test has no Manager journal dataset, Production has 166 attributed lines.
- `fifo_layer_rebuild_and_valuation`, `restore_fifo_sales_invoice_costing`: layer/FIFO objects and current function definitions already exist and match across Test/Production; do not replay without a source/version plan.
- `invoice_settlement_branch_rpc`, `settlement_rpc_security_definer`: current branch RPC and invoker view are already present; the SECURITY DEFINER version is superseded.
- `revoke_public_execute_from_draft_mutation_impls_acl_fix`: current reviewed grants already exclude PUBLIC/anon for the sensitive private helpers.
- `guard_purchase_edit_fifo_rebuild`, `unify_invoice_outstanding_refund_direction`, `discharge_rework_materials`: compare current live definitions/data before deciding whether the file is redundant or still needed.
- Four `*_legacy_duplicate` files are explicitly marked as duplicates.

## No-op migration ledger side effect

The idempotent `enforce_positive_one_sided_journal_lines` migration was re-applied via the Supabase API on both environments. The equivalent constraint already existed, so no business-data or constraint change occurred, but duplicate same-name ledger rows were added:
- Test: `20261220010709`
- Production: `20261220010716`

Do not delete/edit these ledger rows manually. Include them in the supported migration repair plan.

## Safe next steps

1. Freeze migration application while the ledger map is reviewed.
2. Compare source SQL for every unique/test-only/production-only migration and record whether it is identical, renamed, superseded, data-changing, or genuinely missing.
3. Obtain a supported Supabase CLI `migration repair` plan with backups and dry-run evidence; never edit `supabase_migrations.schema_migrations` directly.
4. Apply only forward-only migrations that have been validated on a production-like sanitized Test fixture.
5. Recheck live schema, functions, grants, RLS, and business invariants after each approved batch.
