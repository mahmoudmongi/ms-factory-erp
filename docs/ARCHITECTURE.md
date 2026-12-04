# MS Factory ERP — Architecture & Workflow Notes

## Application structure

- Frontend: React + TypeScript + Vite.
- UI language: Arabic by default, English fully supported; RTL/LTR switches with language.
- Font: Times New Roman with Arabic fallback fonts, including Noto Naskh Arabic and Traditional Arabic.
- Backend target: a dedicated Supabase project for MS Factory ERP.
- Hosting target: Cloudflare.
- Source control: private GitHub repository.

## Important environment boundary

The unrelated Supabase project previously discovered is intentionally not used. No migration has been applied to it. The SQL files in this repository are prepared migrations only. A dedicated MS Factory project and its organization must be confirmed before database provisioning or applying any migration.

## Current UI implementation status

The catalog, warehouse, unit, inventory, parties, sales, purchases, manufacturing, subcontracting, accounting, treasury, users, settings and reports screens currently use local sample state. They demonstrate the intended workflows but do not persist data, post stock, issue accounting entries, invite users or enforce permissions. The interface labels this clearly.

## Inventory invariants

1. Posted stock movements are the source of truth for on-hand quantity.
2. Do not update a warehouse balance directly.
3. A warehouse transfer posts an outbound movement from the source and an inbound movement to the destination in one database transaction.
4. A physical count posts an adjustment movement for the approved variance; it never overwrites the balance.
5. Quantities are stored in a product's base unit. Alternative purchase/issue units use product-specific conversion factors.
6. Size and color are represented as product variants, not separate duplicate products.

## Manufacturing invariants

### In-house
- Production orders reference the finished product and a versioned bill of materials.
- Material issues, operation completions, output receipts, scrap and production costs are recorded separately.
- Only approved/posted movements affect inventory and production cost.

### Subcontracting
- A subcontract job is a distinct workflow, not a note on a purchase order.
- Record material dispatch to the subcontractor, actual consumption, returns and waste independently.
- Record receipts with accepted and rejected quantities.
- Record labor, transport and other costs separately.
- Reconcile sent quantity against consumed + returned + waste + remaining custody before closing the job.
- Dispatch/return and accepted receipt must create their corresponding stock movements only when posted.

## Accounting invariants

1. Every posted journal must balance: total debit equals total credit.
2. Posting requires an open financial period and an authorized user.
3. Posted journals and inventory movements are immutable; corrections use reversing/adjustment entries.
4. Cash receipts/payments must be linked to the correct cash box or bank account and produce a balanced journal on posting.
5. Customer/supplier allocations cannot exceed the receipt/payment amount or the outstanding invoice balance.
6. Currency and exchange rate are stored on the source document; base-currency values are calculated consistently.

## Security plan

- Enable RLS on all exposed tables (already enabled in the prepared migrations).
- Keep policies closed by default until organization and branch membership rules are implemented.
- Never expose service-role keys in the browser.
- Use authenticated profile/role/permission records, with branch-level access checks.
- Audit sensitive changes and posting/approval actions.
- Apply least privilege to all user roles.

## Prepared migrations

1. `0001_initial_schema.sql`: organization, branch, master data, documents, stock ledger, production, subcontracting, journals and audit foundation.
2. `0002_inventory_foundation.sql`: units of measure, product unit conversions, warehouse transfers and physical stock counts.
3. `0003_manufacturing_subcontracting.sql`: production material issues, production receipts/costs, subcontract material reconciliation, receipts and costs.
4. `0004_accounting_treasury_foundation.sql`: chart of accounts, financial periods, cash boxes, bank accounts, receipts/payments and bank reconciliation.
5. `0005_access_control_and_first_admin_bootstrap.sql`: branch-aware permission helpers, RLS policies, default organization/branch/warehouses, and first-account administrator bootstrap.
6. `0006_transactional_write_guards.sql`: document-type-specific write permissions and blocks direct client inserts into the stock ledger and production/subcontract receipt ledgers until atomic posting routines are implemented.
7. `0007_confirmed_admin_bootstrap.sql`: grants the initial administrator role only after the first account's email is confirmed.
8. `0008_live_master_data_fields.sql`: adds product reorder levels and warehouse locations, plus a permission-checked transactional RPC to create a product and its size/color variants together.

The eight migrations have been applied to the dedicated project `zscquwqjcjdzswbwzvsc` and verified. RLS is enabled on all 46 public tables; every table has at least one policy; anonymous table access is revoked. Direct client writes to stock ledger and receipt ledgers are blocked until validated transactional posting functions are available. The initial account bootstrap grants the administrator role only when no administrator exists. The policies are a secure foundation and still require end-to-end tests with real user accounts before production use.
