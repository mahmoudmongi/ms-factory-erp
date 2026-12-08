import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";

const purchase = readFileSync("src/modules/trading/PurchaseInvoicePage.tsx", "utf8");
const sales = readFileSync("src/modules/trading/SalesInvoicePage.tsx", "utf8");

function assertAtomicDerivedInvoice(source, createRpc, postRpc, label) {
  const createAt = source.indexOf(`const {data:invoiceId,error:createError}=await supabase.rpc("${createRpc}"`);
  assert.ok(createAt >= 0, `${label}: derived invoice creation RPC must exist`);
  const handlerEnd = source.indexOf("\n  }catch(e)", createAt);
  assert.ok(handlerEnd > createAt, `${label}: create handler must have a bounded error path`);
  const handler = source.slice(createAt, handlerEnd);
  assert.ok(!handler.includes(`supabase.rpc("${postRpc}"`), `${label}: create RPC must own posting atomically; UI must not post twice`);
  assert.match(handler, /data:invoiceId,error:createError/, `${label}: returned invoice id must be checked`);
  assert.match(handler, /if\(!invoiceId\)throw new Error/, `${label}: missing invoice id must fail visibly`);
  assert.match(handler, /setNotice\(t\.postedMsg\);await load\(\)/, `${label}: successful atomic creation must refresh and show posted state`);
  assert.ok(!handler.includes("postFailure"), `${label}: obsolete draft-after-post-failure messaging must be removed`);
  assert.ok(source.includes(`supabase.rpc("${postRpc}"`), `${label}: manual posting for pre-existing drafts must remain available`);
}

assertAtomicDerivedInvoice(purchase, "create_purchase_invoice_draft", "post_purchase_invoice", "Purchase");
assertAtomicDerivedInvoice(sales, "create_sales_invoice_draft", "post_sales_invoice", "Sales");
assert.match(purchase, /create_purchase_invoice_one_step/);
assert.match(sales, /create_sales_invoice_one_step/);

console.log("Atomic purchase/sales invoice creation and manual draft posting contracts passed.");
