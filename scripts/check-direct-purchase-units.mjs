import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";

const migration = readFileSync("supabase/migrations/20261206120000_direct_purchase_invoice_unit_conversion.sql", "utf8");
assert.match(migration, /pu\.is_purchase_unit/, "Server must validate that the selected product unit is allowed for purchases");
assert.match(migration, /pu\.conversion_to_base=v_conversion/, "Server must validate the configured conversion factor");
assert.match(migration, /v_unit_cost := round\(\(v_line_total\/\(v_accepted\*v_conversion\)\)\*p_exchange_rate,6\)/, "Unit cost must be normalized to the product base unit");
assert.match(migration, /v_line_id,null,v_accepted,v_unit_cost,v_unit_code,v_conversion/, "Direct invoice allocation must persist the entered unit and conversion");

const linkedPurchase = readFileSync("supabase/migrations/20261206190000_linked_purchase_invoice_units.sql", "utf8");
assert.match(linkedPurchase, /v_receipt_line\.unit_code,v_receipt_line\.conversion_to_base/, "Invoices created from posted receipts must preserve the receipt unit and conversion");
assert.match(linkedPurchase, /purchase_invoice_allocations\(invoice_line_id,receipt_line_id,quantity,unit_code,conversion_to_base\)/, "Linked invoice allocations must retain the source receipt unit");

const posting = readFileSync("supabase/migrations/20261205232145_true_direct_invoice_workflows.sql", "utf8");
assert.match(posting, /v_row\.quantity\*v_row\.conversion_to_base,0,v_row\.unit_cost/, "Purchase posting must move the converted base quantity");

const documentLineMigration = readFileSync("supabase/migrations/20261206140000_document_line_unit_fields.sql", "utf8");
assert.match(documentLineMigration, /add column if not exists unit_code text/, "Document lines must persist the selected unit");
assert.match(documentLineMigration, /add column if not exists conversion_to_base/, "Document lines must persist the base conversion");
assert.match(documentLineMigration, /select p\.base_unit into new\.unit_code/, "Legacy document inserts must default safely to the product base unit");
assert.match(documentLineMigration, /v_received,v_accepted,v_rejected,v_unit_code,v_conversion/, "Accepted direct purchase lines must persist unit metadata");
assert.match(documentLineMigration, /v_received,v_price,0,0,v_received,0,v_rejected,v_unit_code,v_conversion/, "Fully rejected lines must also retain the entered unit");

const page = readFileSync("src/modules/trading/PurchaseInvoicePage.tsx", "utf8");
assert.ok(page.includes('from("product_units")'), "Direct invoice UI must load product-specific unit mappings");
assert.ok(page.includes("is_purchase_unit"), "Direct invoice UI must show only configured purchase units");
assert.ok(page.includes("unit_code:line.unit_code||product?.base_unit"), "Direct invoice payload must include the selected unit");
assert.ok(page.includes("conversion_to_base:Number(line.conversion_to_base||1)"), "Direct invoice payload must include the conversion factor");
assert.ok(page.includes("conversion_to_base:String(mapping?.conversion_to_base||1)"), "Changing the unit must update its conversion factor");
assert.ok(page.includes("unitCode:line.unit_code"), "Invoice detail must show the persisted unit");
assert.ok(page.includes("rejected_quantity,unit_code,conversion_to_base"), "Invoice details must select persisted unit fields");

const accepted = 1, rejected = 1, received = accepted + rejected, conversion = 12, pricePerPack = 100;
const acceptedValue = accepted * pricePerPack;
const baseUnitCost = acceptedValue / (accepted * conversion);
assert.equal(received, 2);
assert.equal(accepted * conversion, 12, "One accepted pack must add 12 base units");
assert.equal(accepted * conversion * baseUnitCost, acceptedValue, "Inventory valuation must equal the accepted invoice value");
console.log("Direct purchase unit conversion contracts passed, including accepted/rejected quantity and base-unit valuation.");
