import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";

const purchase = readFileSync("src/modules/trading/PurchaseInvoicePage.tsx", "utf8");
const sales = readFileSync("src/modules/trading/SalesInvoicePage.tsx", "utf8");
const migration = readFileSync("supabase/migrations/20261208094701_auto_post_linked_invoices.sql", "utf8");

function assertAutoPostCompatibility(source, createRpc, postRpc, label) {
  const createAt = source.indexOf(`const {data:invoiceId,error:createError}=await supabase.rpc("${createRpc}"`);
  assert.ok(createAt >= 0, `${label}: derived invoice creation RPC must exist`);
  const handlerEnd = source.indexOf("\n  }catch(e)", createAt);
  assert.ok(handlerEnd > createAt, `${label}: create handler must have a bounded error path`);
  const handler = source.slice(createAt, handlerEnd);
  assert.match(handler, /data:invoiceId,error:createError/, `${label}: returned invoice id must be checked`);
  assert.match(handler, /select\("status"\).*maybeSingle\(\)/s, `${label}: status must be read after create to avoid duplicate posting`);
  const draftGuard = handler.indexOf('if(createdInvoice.status==="draft"){');
  const conditionalPost = handler.indexOf(`supabase.rpc("${postRpc}"`, draftGuard);
  assert.ok(draftGuard >= 0 && conditionalPost > draftGuard, `${label}: legacy draft creation must still be posted`);
  assert.equal(handler.split(`supabase.rpc("${postRpc}"`).length - 1, 1, `${label}: create flow must not post an already-posted invoice twice`);
  assert.match(handler, /else if\(createdInvoice\.status!=="posted"\)/, `${label}: unexpected states must not be reported as successful`);
  assert.match(handler, /setNotice\(t\.postedMsg\);await load\((?:true)?\)/, `${label}: successful creation must refresh and show posted state`);
  assert.ok(!handler.includes("postFailure"), `${label}: obsolete post-failure branch must be removed`);
  assert.ok(source.includes(`supabase.rpc("${postRpc}"`), `${label}: manual posting for pre-existing drafts must remain available`);
}

assertAutoPostCompatibility(purchase, "create_purchase_invoice_draft", "post_purchase_invoice", "Purchase");
assertAutoPostCompatibility(sales, "create_sales_invoice_draft", "post_sales_invoice", "Sales");
assert.match(purchase, /create_purchase_invoice_one_step/);
assert.match(sales, /create_sales_invoice_one_step/);
assert.match(migration, /private\.create_purchase_invoice_draft_impl\([\s\S]*?PERFORM private\.post_purchase_invoice_impl\(v_invoice_id\)/, "Purchase create and posting must share one database transaction");
assert.match(migration, /private\.create_sales_invoice_draft_impl\([\s\S]*?PERFORM private\.post_sales_invoice_impl\(v_invoice_id\)/, "Sales create and posting must share one database transaction");

console.log("Purchase/sales derived invoice auto-post compatibility checks passed.");
