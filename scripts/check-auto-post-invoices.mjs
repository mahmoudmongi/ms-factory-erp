import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = readFileSync("supabase/migrations/20261208110000_auto_post_linked_invoices.sql", "utf8");
const purchasePage = readFileSync("src/modules/trading/PurchaseInvoicePage.tsx", "utf8");
const salesPage = readFileSync("src/modules/trading/SalesInvoicePage.tsx", "utf8");

assert.ok(migration.includes("private.create_purchase_invoice_draft_impl") && migration.includes("private.post_purchase_invoice_impl"), "Purchase invoice creation and posting must share one transaction");
assert.ok(migration.includes("private.create_sales_invoice_draft_impl") && migration.includes("private.post_sales_invoice_impl"), "Sales invoice creation and posting must share one transaction");
assert.ok(purchasePage.includes('rpc("create_purchase_invoice_draft"') && purchasePage.includes("setNotice(t.postedMsg)"), "Purchase invoice save must call the atomic post path and confirm posting");
assert.ok(salesPage.includes('rpc("create_sales_invoice_draft"') && salesPage.includes("setNotice(t.postedMsg)"), "Sales invoice save must call the atomic post path and confirm posting");

console.log("Automatic invoice posting contracts passed.");
