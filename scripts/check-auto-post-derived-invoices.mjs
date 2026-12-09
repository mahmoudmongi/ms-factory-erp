import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";

const purchase = readFileSync("src/modules/trading/PurchaseInvoicePage.tsx", "utf8");
const sales = readFileSync("src/modules/trading/SalesInvoicePage.tsx", "utf8");
const migration = readFileSync("supabase/migrations/20261208094701_auto_post_linked_invoices.sql", "utf8");

// Invoice creation is direct one-step only in the UI now: the
// "act as delivery/receipt note immediately" flag replaces the former
// existing-delivery/receipt tabs, so the derived-create RPCs must not be
// called from these pages any more. Their DB implementations (and the
// auto-post transaction) are kept for compatibility and asserted below.
function assertDirectInvoiceCompatibility(source, oneStepRpc, postRpc, derivedRpc, label) {
  assert.ok(source.includes(`supabase.rpc("${oneStepRpc}"`), `${label}: direct one-step creation RPC must exist`);
  assert.ok(!source.includes(`supabase.rpc("${derivedRpc}"`), `${label}: derived creation RPC must not be called from the invoice page`);
  assert.ok(!source.includes("t.existingMode") && !source.includes("t.oneStepMode"), `${label}: invoice source tabs must be removed`);
  assert.ok(source.includes(`supabase.rpc("${postRpc}"`), `${label}: manual posting for pre-existing drafts must remain available`);
}

assertDirectInvoiceCompatibility(purchase, "create_purchase_invoice_one_step", "post_purchase_invoice", "create_purchase_invoice_draft", "Purchase");
assertDirectInvoiceCompatibility(sales, "create_sales_invoice_one_step", "post_sales_invoice", "create_sales_invoice_draft", "Sales");
assert.match(migration, /private\.create_purchase_invoice_draft_impl\([\s\S]*?PERFORM private\.post_purchase_invoice_impl\(v_invoice_id\)/, "Purchase create and posting must share one database transaction");
assert.match(migration, /private\.create_sales_invoice_draft_impl\([\s\S]*?PERFORM private\.post_sales_invoice_impl\(v_invoice_id\)/, "Sales create and posting must share one database transaction");

console.log("Purchase/sales direct invoice compatibility checks passed.");
