# Production Security Remediation Runbook — 2026-12-19

## Status and scope

This is a preparation document only. It does not authorize or perform a Production change.

- Production: `MS-Factory-ERP`, project ref `kgnucuzqiauufyiageez`.
- Approved Test: `ms-factory-erp-Test`, project ref `zscquwqjcjdzswbwzvsc`.

> Roles were swapped on 2026-12-24: Production is now `zscquwqjcjdzswbwzvsc` and Test is now `kgnucuzqiauufyiageez`. The two lines above are the historical 2026-12-19 scope; apply any remediation to the project that currently holds live data.
- Both projects were observed as `ACTIVE_HEALTHY` on 2026-12-19, PostgreSQL 17.12.0.002.
- Production remains read-only for this work. Do not run migrations, DDL, DML, Auth-setting changes, or deployment against it without a separate explicit release authorization.
- Do not reset, truncate, reseed, or replace Test. Use isolated fixtures and rollback-only tests.

## Verified live state

### Approved Test

Catalog inspection confirms the following seven public RPCs are SECURITY INVOKER, have an empty search_path, are executable by `authenticated`, and are not executable by `anon` or `service_role`:

1. `create_expense_voucher_draft`
2. `create_journal_draft`
3. `edit_draft_purchase_return`
4. `edit_draft_sales_return`
5. `invoice_settlement_for_branch`
6. `update_draft_invoice_line_with_reason`
7. `update_draft_trade_document_line_with_reason`

The `public.invoice_settlement_status` view has `security_barrier=true` and `security_invoker=true`; SELECT is denied to `anon` and allowed to `authenticated`.

The latest Test Security Advisor snapshot reported no Critical/Error or authenticated SECURITY DEFINER findings. It still reports:
- Leaked Password Protection disabled (Auth warning).
- Five INFO findings for RLS-enabled private manager-import tables with no policies. These tables must remain unexposed; separately recheck schema usage/table grants before any policy change.

Test migration history contains 352 entries, including the invoker-wrapper, branch-safe settlement, private-helper hardening, and grant-revocation migrations listed below.

### Production

Catalog inspection confirms all seven RPCs above remain SECURITY DEFINER and executable by `authenticated`; `service_role` also has EXECUTE on these public RPCs. The four draft-edit functions have `search_path=public, private, pg_temp`; the other three have an empty search_path. `anon` does not have EXECUTE.

The `public.invoice_settlement_status` view has no security options (`reloptions IS NULL`); SELECT is denied to `anon` and allowed to `authenticated`.

The latest Production Security Advisor snapshot reports:
- 1 ERROR: SECURITY DEFINER view `public.invoice_settlement_status`.
- 7 WARN: the authenticated-executable SECURITY DEFINER RPCs listed above.
- 1 WARN: Leaked Password Protection disabled.
- 5 INFO findings for the same private manager-import tables.

Production migration history has 391 entries and does not contain the Test security-fix migration versions below. Migration counts alone are not a safe migration plan: the two histories have diverged and contain differently timestamped/renamed versions.

## Candidate source migrations already present on development-next and applied on Test

The following files/versions are present in the development branch and represented in Test history:

- `20261219141500_invoker_wrappers_for_draft_mutations.sql`
- `20261219141502_harden_private_mutation_search_paths_and_fk_indexes.sql`
- `20261219141604_invoker_expense_voucher_wrapper.sql`
- `20261219141606_branch_safe_invoice_settlement_security.sql`
- `20261219142045_revoke_service_role_settlement_access.sql`
- `20261219142215_manual_journal_direction.sql`
- `20261219142431_restore_invoker_manual_journal_wrapper.sql`
- `20261219143904_revoke_anon_cancel_journal_draft.sql`
- `20261219150332_revoke_public_execute_from_draft_mutation_impls.sql`

Do not copy these migrations to Production as a blind batch. Some later migrations redefine functions or grants; ordering and the complete current function bodies must be reviewed together. In particular, the manual-journal direction migration is followed by a restoration migration that re-establishes the invoker wrapper.

## Required pre-release review

1. Reconcile the exact Production schema and migration history against the current repository baseline, including all seven public function definitions, dependent private implementations, ownership, ACLs, and view definition.
2. Review every candidate migration in timestamp order and trace every later CREATE OR REPLACE / ALTER / GRANT / REVOKE affecting the seven RPCs, the settlement helpers, and the view.
3. Build a Production-specific forward migration bundle only after proving it is compatible with Production's actual definitions. Do not edit already-applied Test migration files or replay historical migrations.
4. Add automated SQL tests for:
   - unauthenticated/anon denied;
   - authenticated without permission denied;
   - authenticated with permission on the target branch succeeds;
   - authenticated from another branch is denied;
   - no cross-branch invoice/settlement leakage;
   - service_role is denied on public user-facing RPCs unless a documented machine caller requires it;
   - private helper execution is restricted to the intended wrapper/maintenance role;
   - view invoker semantics and branch RLS are preserved.
5. Test the complete forward bundle on a fresh isolated clone matching Production's schema, then on approved Test with isolated fixtures and rollback/cleanup. PGlite alone is insufficient proof for role/ACL behavior that depends on Supabase roles and PostgREST.
6. Obtain a verified Production backup and complete an isolated restore drill before scheduling a release. The existing backup PR remains blocked until secret metadata, a real backup, manifest verification, and restore evidence are available.
7. Prepare a reviewed rollback/containment plan. SECURITY INVOKER rollback must not simply restore SECURITY DEFINER exposure without an explicit risk decision.
8. Obtain a separate explicit Production release authorization. Until then, Production stays read-only.

## Current blockers / non-authorization

- No Production migration or setting change has been performed.
- No verified real backup plus isolated restore drill is evidenced.
- No fresh Production-equivalent clone has been validated with the complete security bundle.
- The current automated settlement test covers branch scoping, parity, and anon denial, but does not by itself prove all seven RPC ACL/authorization paths or service_role denial.
- Leaked Password Protection is an Auth dashboard setting and is not part of this SQL migration bundle. Do not change it without an explicit settings/cost decision.
- Private manager-import RLS INFO findings need grant/exposure verification, not blanket policy creation.

## Go / no-go gate

**NO-GO** until all eight pre-release review items above are evidenced and independently reviewed. Test passing does not mean Production is remediated. Never infer Production readiness from the Test Security Advisor.
