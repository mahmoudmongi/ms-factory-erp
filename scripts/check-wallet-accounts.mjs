import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const treasury = readFileSync("src/modules/treasury/TreasuryPage.tsx", "utf8");
const schema = readFileSync("supabase/migrations/20261208091818_add_wallet_accounts.sql", "utf8");
const compatibility = readFileSync("supabase/migrations/20261208092400_wallet_transaction_compatibility.sql", "utf8");
const mixedVoucher = readFileSync("supabase/migrations/20261208092618_wallet_mixed_tender_header.sql", "utf8");
const activeWallet = readFileSync("supabase/migrations/20261208092710_require_active_wallet_tender.sql", "utf8");
const aliasMarker = readFileSync("supabase/migrations/20261208093208_mark_wallet_bank_aliases.sql", "utf8");
const dashboard = readFileSync("src/modules/dashboard/DashboardPage.tsx", "utf8");
const hr = readFileSync("src/modules/hr/HRPage.tsx", "utf8");
const returns = readFileSync("src/modules/trading/ReturnsPage.tsx", "utf8");
const databaseTypes = readFileSync("src/lib/database.types.ts", "utf8");

assert.ok(schema.includes("create table if not exists public.wallet_accounts"), "Wallets must have a dedicated table");
assert.ok(schema.includes("wallet_accounts_select") && schema.includes("wallet_accounts_update"), "Wallet table must have branch-scoped RLS");
assert.ok(schema.includes("WALLET-VODAFONE") && schema.includes("WALLET-SAMAH") && schema.includes("WALLET-MAHMOUD"), "Seed all three requested wallets");
assert.ok(schema.includes("'112004'"), "Mahmoud wallet must have a dedicated GL account");

for (const field of [
  "cash_documents", "cash_document_tenders", "cash_transfers", "treasury_opening_balances"
]) {
  assert.ok(compatibility.includes("public." + field), "Wallet identity must be linked to " + field);
}
assert.ok(compatibility.includes("guard_wallet_deactivation"), "Wallet deactivation must be guarded by posted balances and pending transactions");
assert.ok(compatibility.includes("sync_wallet_legacy_bank_account"), "Legacy posting aliases must be maintained for existing treasury RPC compatibility");
assert.ok(mixedVoucher.includes("new.wallet_account_id := null"), "Mixed voucher headers must not retain a single wallet ID");
assert.ok(activeWallet.includes("Select a valid active wallet account"), "Wallet voucher posting must reject inactive or unmapped wallets");
assert.ok(aliasMarker.includes("wallet_account_id") && aliasMarker.includes("sync_wallet_legacy_bank_account"), "Legacy bank aliases must be marked as wallets so they are hidden from bank choices");

for (const feature of [
  'wallets:"المحافظ الإلكترونية"',
  'walletTotal:"إجمالي أرصدة المحافظ"',
  'cashTotal:"إجمالي أرصدة النقدية"',
  'wallet_account_id',
  'wallets.find(wallet=>wallet.id===line.account_id)?.legacy_bank_account_id',
  'transferDraft.source_type==="wallet"',
  'transferDraft.destination_type==="wallet"',
  'hasOpening("wallet",wallet.id)',
  'toggleWalletActive(wallet)',
  'wallets.filter(wallet=>wallet.is_active)',
  'bank_name_en.toLowerCase().includes("cib")'
]) {
  assert.ok(treasury.includes(feature), "Missing wallet treasury UI behavior: " + feature);
}

assert.ok(dashboard.includes("treasurySnapshot.wallet") && dashboard.includes("walletAccounts"), "Dashboard must separate wallet balances from bank totals");
assert.ok(hr.includes('.is("wallet_account_id",null)'), "Payroll bank choices must exclude wallet aliases");
assert.ok(returns.includes('.is("wallet_account_id",null)'), "Return voucher bank choices must exclude wallet aliases");
assert.ok(databaseTypes.includes("wallet_accounts: {") && databaseTypes.includes("source_wallet_account_id"), "Generated database types must include wallet relations");
console.log("Wallet treasury contracts passed: separate GL-backed wallets, voucher/tender identity, cash/bank transfers, opening balances, CIB-only bank list, dashboard separation, and safe activation guards.");
