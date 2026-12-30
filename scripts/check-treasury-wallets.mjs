import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";

const treasury = readFileSync("src/modules/treasury/TreasuryPage.tsx", "utf8");
const styles = readFileSync("src/ux-polish.css", "utf8");
const baseStyles = readFileSync("src/styles.css", "utf8");

assert.match(treasury, /from\("wallet_accounts"\)[\s\S]*?wallet_code[\s\S]*?legacy_bank_account_id/, "Treasury must load dedicated wallet accounts");
// Legacy wallet cash boxes are inactive; the cash tab must show only active
// cash boxes so they do not reappear beside the dedicated wallet tab.
assert.match(treasury, /const activeCashBoxes=useMemo\(\(\)=>cashBoxes\.filter\(x=>x\.is_active\)/, "Cash tab must derive active cash boxes");
assert.match(treasury, /sortTableRows\(activeCashBoxes,/, "Cash tab sorting must use active cash boxes");
assert.match(treasury, /Cash-Boxes[\s\S]{0,120}activeCashBoxes\.map/, "Cash export must use active cash boxes");
assert.match(treasury, /الإجمالي[\s\S]{0,40}activeCashBoxes\.length/, "Cash tab footer must count active cash boxes");
assert.match(treasury, /payment_method==="cash"\?activeCashBoxes\.some/, "Cash tenders must validate against active cash boxes");
assert.match(treasury, /source_type==="cash"\?activeCashBoxes/, "Cash transfer sources must use active cash boxes");
assert.match(treasury, /from\("bank_accounts"\)[\s\S]*?is\("wallet_account_id",null\)/, "Legacy wallet aliases must not be counted as bank accounts");
assert.match(treasury, /"wallets"\|"vouchers"/, "Wallets must be a separate treasury tab");
assert.match(treasury, /walletTotal=treasuryTotals\.wallets/, "Wallet balances must have a separate server total");
assert.match(readFileSync("supabase/migrations/20261220111359_dashboard_finance_display.sql","utf8"), /public\.wallet_accounts/, "Treasury display must aggregate wallet balances separately");
assert.match(treasury, /onClick=\{\(\)=>setTab\("wallets"\)\}/, "Wallet total must navigate to wallet details");
assert.match(treasury, /method==="wallet"\?wallets:line\.payment_method==="bank"\|\|line\.payment_method==="check"\?banks:\[\]/, "Wallet tender selection must use dedicated wallet records and unchosen methods must offer no accounts");
assert.match(treasury, /source_type==="wallet"\?wallets:transferDraft\.source_type==="bank"\?banks:\[\]/, "Transfer source accounts must come from the explicitly chosen type with no preset accounts");
assert.doesNotMatch(treasury, /payment_method:"cash",account_id:""/, "Tender lines must not preset the cash method");
assert.doesNotMatch(treasury, /account_code:"CASH-01"|bank_code:"BANK-01"/, "New cash/bank forms must not preset codes");
assert.match(treasury, /payment_method==="wallet"\?\(wallets\.find\(w=>w\.id===line\.account_id\)\?\.legacy_bank_account_id\|\|null\)/, "Wallet vouchers must pass the mapped ledger-compatible bank account to existing RPCs");
assert.match(treasury, /wallet_account_id,currency_code,exchange_rate,amount,reference_number/, "Voucher details must read the explicit wallet reference");
assert.match(treasury, /from\("wallet_accounts"\)\.update\(\{is_active:!x\.is_active\}\)/, "Wallets must be deactivatable/reactivatable through the guarded database update");
assert.match(treasury, /line\.payment_method==="wallet"\?wallets\.some/, "Wallet tenders must validate against dedicated wallet accounts");
assert.match(treasury, /source_type==="wallet"\?"bank":transferDraft\.source_type/, "Wallet transfers must map through the existing ledger-compatible bank RPC contract");
assert.match(treasury, /destination_type==="wallet"\?"bank":transferDraft\.destination_type/, "Wallet transfer destinations must map through the existing ledger-compatible bank RPC contract");
assert.match(treasury, /source_wallet_account_id\?\(ar\?wallets\.find/, "Transfer register must display wallet source names");
assert.match(treasury, /destination_wallet_account_id\?\(ar\?wallets\.find/, "Transfer register must display wallet destination names");
// Summary cards share one row and fill it whatever the count: four treasury
// totals sit side by side (no empty track, no card dropped alone on a new line).
assert.match(baseStyles, /\.catalog-summary \{ display:flex; flex-wrap:wrap;/, "Treasury summary must show its totals in one wrapping row");
assert.match(baseStyles, /\.catalog-summary>\* \{ flex:1 1 calc\(20% - 7px\); min-width:0; \}/, "Summary cards must share the row width equally");
assert.match(baseStyles, /\.catalog-summary:has\(>\*:nth-child\(5n\+1\):last-child\)>\* \{ flex-basis:calc\(100%\/6 - 8px\); \}/, "A sixth total must not drop alone onto its own row");
assert.match(styles, /\.catalog-summary \.treasury-summary-card:hover/, "Summary cards must visibly communicate navigation");

console.log("Dedicated wallet UI, ledger mapping, and balance separation checks passed.");
