import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";

const purchase = readFileSync("src/modules/trading/PurchaseInvoicePage.tsx", "utf8");
const sales = readFileSync("src/modules/trading/SalesInvoicePage.tsx", "utf8");

const purchaseCreate = purchase.indexOf('supabase.rpc("create_purchase_invoice_draft"');
const purchasePost = purchase.indexOf('supabase.rpc("post_purchase_invoice"', purchaseCreate);
assert.ok(purchaseCreate >= 0 && purchasePost > purchaseCreate && purchasePost - purchaseCreate < 1800, "Purchase invoices created from accepted receipts must be posted automatically after creation");
assert.match(purchase, /data:invoiceId,error:createError/);
assert.match(purchase, /error:postError/);
assert.match(purchase, /تم حفظ الفاتورة كمسودة، لكن تعذر ترحيلها تلقائيًا/);
assert.match(purchase, /No journal or stock movement was created/);
assert.match(purchase, /await load\(\);\s*if\(postFailure\)setError\(postFailure\)/, "Purchase posting failure must survive the data refresh");
assert.match(purchase, /create_purchase_invoice_one_step/);

const salesCreate = sales.indexOf('supabase.rpc("create_sales_invoice_draft"');
const salesPost = sales.indexOf('supabase.rpc("post_sales_invoice"', salesCreate);
assert.ok(salesCreate >= 0 && salesPost > salesCreate && salesPost - salesCreate < 1800, "Sales invoices created from posted deliveries must be posted automatically after creation");
assert.match(sales, /data:invoiceId,error:createError/);
assert.match(sales, /error:postError/);
assert.match(sales, /تم حفظ الفاتورة كمسودة، لكن تعذر ترحيلها تلقائيًا/);
assert.match(sales, /No journal or stock movement was created/);
assert.match(sales, /await load\(\);\s*if\(postFailure\)setError\(postFailure\)/, "Sales posting failure must survive the data refresh");
assert.match(sales, /create_sales_invoice_one_step/);

console.log("Order/receipt-derived invoice auto-posting and safe fallback contracts passed.");
