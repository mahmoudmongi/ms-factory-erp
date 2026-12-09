import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(path, "utf8");
const invoiceMigration = read("supabase/migrations/20261208070316_update_draft_invoice_line.sql");
const invoiceFixMigration = read("supabase/migrations/20261208071833_sync_draft_purchase_invoice_allocations.sql");
const salesGuardFixMigration = read("supabase/migrations/20261210120000_fix_draft_invoice_line_sales_guard.sql");
const voucherMigration = read("supabase/migrations/20261208071855_require_journal_for_voucher_invoice_match.sql");
const voucherGlMigration = read("supabase/migrations/20261208072523_cash_voucher_general_ledger_matching.sql");
const voucherMultiMigration = read("supabase/migrations/20261208073611_multi_allocation_cash_vouchers.sql");
const purchase = read("src/modules/trading/PurchaseInvoicePage.tsx");
const sales = read("src/modules/trading/SalesInvoicePage.tsx");
const treasury = read("src/modules/treasury/TreasuryPage.tsx");
const trading = read("src/modules/trading/TradingPage.tsx");
const tradeOrderLineMigration = read("supabase/migrations/20261208081104_update_draft_trade_document_line.sql");
const styles = read("src/styles.css");

for (const sql of [invoiceMigration, invoiceFixMigration]) {
  assert.match(sql, /security definer[\s\S]*set search_path = ''/i);
  assert.match(sql, /v_doc\.status\s*<>\s*'draft'/i);
  assert.match(sql, /private\.has_permission\('purchases\.create'/i);
  assert.match(sql, /private\.has_permission\('sales\.create'/i);
  assert.match(sql, /product_id=p_product_id/);
  assert.match(sql, /Selected variant does not belong/);
  assert.match(sql, /is_purchase_unit else pu\.is_sales_unit/);
  assert.match(sql, /Selected item kind does not match the invoice warehouse type/);
  assert.match(sql, /receipt_line_id is not null/);
  assert.match(sql, /delivery_line_id is not null/);
  assert.doesNotMatch(sql, /insert into public\.(stock_movements|journals)/i);
}
assert.match(invoiceFixMigration, /p_quantity<>p_received_quantity/);
assert.match(invoiceFixMigration, /round\(p_accepted_quantity\*p_unit_price-p_discount_amount,2\)/);
assert.match(invoiceFixMigration, /quantity=case when v_doc\.document_type='purchase_invoice' and p_accepted_quantity>0 then p_accepted_quantity/);
assert.match(invoiceFixMigration, /accepted_quantity is distinct from v_line\.accepted_quantity/);
assert.match(invoiceFixMigration, /delete from public\.purchase_invoice_allocations/);
assert.match(invoiceFixMigration, /round\(\(v_line_total\/\(p_accepted_quantity\*p_conversion_to_base\)\)\*v_doc\.exchange_rate,6\)/);
assert.match(salesGuardFixMigration, /p_quantity is distinct from v_line\.quantity or p_unit_code is distinct from coalesce\(v_line\.unit_code,v_product\.base_unit\)/, "Sales delivery-link guard must compare quantity to quantity and unit_code to unit_code");
assert.doesNotMatch(salesGuardFixMigration, /p_quantity is distinct from coalesce\(v_line\.unit_code/, "Sales guard must never compare numeric quantity to the text unit_code coalesce (42883 in QA)");

for (const ui of [purchase, sales]) {
  assert.match(ui, /draftLineEdits/);
  assert.match(ui, /update_draft_invoice_line/);
  assert.match(ui, /legacy_source_item_name/);
  assert.match(ui, /exactSourceProductMatch/);
  assert.match(ui, /Use match|استخدم المطابقة/);
  assert.match(ui, /dirtyLineIds/);
  assert.match(ui, /Save line|حفظ البند/);
  assert.match(ui, /void post\(selectedInvoice\.id\)/);
  assert.match(ui, /You have unsaved line changes|لديك بنود معدّلة لم تحفظ بعد/);
}

assert.match(voucherMigration, /security definer[\s\S]*set search_path = ''/i);
assert.match(voucherMigration, /v_doc\.status<>'draft'/i);
assert.match(voucherMigration, /treasury\.manage/);
assert.match(voucherMigration, /Selected party does not match the voucher type/);
assert.match(voucherMigration, /Allocation exceeds the remaining invoice balance/);
assert.match(voucherMigration, /Sales invoice has no posted accounting journal/);
assert.match(voucherMigration, /Purchase invoice has no posted accounting journal/);
assert.match(voucherMigration, /treasury\.voucher\.matched/);
assert.match(treasury, /update_cash_document_draft_match/);
assert.match(treasury, /voucherMatchDraft/);
assert.match(treasury, /Save matching|حفظ المطابقة/);
assert.match(voucherMultiMigration, /update_cash_document_draft_match_multi/);
assert.match(voucherMultiMigration, /jsonb_array_elements\(p_invoice_allocations\)/);
assert.match(voucherMultiMigration, /jsonb_array_elements\(p_account_allocations\)/);
assert.match(voucherMultiMigration, /perform private\.validate_cash_document_allocations_impl/);
assert.match(treasury, /update_cash_document_draft_match_multi/);
assert.match(treasury, /invoice_allocations/);
assert.match(treasury, /account_allocations/);
assert.match(treasury, /addVoucherInvoiceAllocation/);
assert.match(treasury, /addVoucherAccountAllocation/);
assert.match(treasury, /voucherMatchReady/);
assert.match(styles, /voucher-match-row/);
assert.match(treasury, /selectedVoucher\.status==="approved"[^]*?void action\(selectedVoucher\.id,"post"\)/);
assert.match(voucherGlMigration, /create table if not exists public\.cash_document_account_allocations/);
assert.match(voucherGlMigration, /cash_document_account_allocations_select/);
assert.match(voucherGlMigration, /validate_cash_document_allocations_with_gl_impl/);
assert.match(voucherGlMigration, /General ledger allocations must equal voucher amount/);
assert.match(voucherGlMigration, /debit',case when v_doc\.document_type='payment'/);
assert.match(voucherGlMigration, /credit',case when v_doc\.document_type='receipt'/);
assert.match(treasury, /cash_document_account_allocations/);
assert.match(treasury, /p_account_allocations/);
assert.match(treasury, /General ledger allocations|توزيع على حسابات دفتر الأستاذ/);
for (const ui of [purchase, sales]) {
  assert.match(ui, /product_search/);
  assert.match(ui, /ProductPicker products=\{candidates\.map/);
  assert.match(ui, /onPick=\{id=>\{const p=candidates\.find/);
  assert.doesNotMatch(ui, /<datalist id=\{`invoice-products-/);
  assert.match(ui, /Search item code or name|ابحث بكود أو اسم الصنف/);
  assert.match(ui, /lineErrors\[line\.id\]/);
  assert.match(ui, /const candidates=products;/);
  assert.doesNotMatch(ui, /warehouseMismatch/, "Any warehouse must be selectable freely — no kind-mismatch warning or save block on draft lines");
  assert.match(ui, /selectedInvoiceDraftTotal/);
  assert.match(ui, /role="alert"/);
}
assert.match(treasury, /exactVoucherInvoiceMatches/);
assert.match(treasury, /Use suggested match|استخدم المطابقة المقترحة/);
assert.match(styles, /invoice-line-error/);
assert.match(styles, /touch-action:pan-y pinch-zoom/);
assert.match(styles, /-webkit-overflow-scrolling:touch/);
assert.match(trading, /productSearchLabel/);
assert.match(trading, /ProductPicker products=\{products\.map/);
assert.doesNotMatch(trading, /trade-products-/);
assert.doesNotMatch(trading, /trade-detail-products-/);
assert.match(trading, /Search item code or name|ابحث بكود أو اسم الصنف/);
assert.match(trading, /update_draft_trade_document_line/);
assert.match(trading, /documentLineErrors/);
assert.match(trading, /selectedDocumentDraftTotal/);
assert.match(trading, /documentDirtyLineIds\.length>0/);
assert.match(tradeOrderLineMigration, /Only draft trade orders can be edited/);
assert.match(tradeOrderLineMigration, /private\.has_permission/);
assert.match(tradeOrderLineMigration, /set search_path = ''/);


assert.match(styles, /@media \(min-width: 761px\)[\s\S]*?\.content \{[\s\S]*?overflow-y: auto/);

console.log("Draft invoice line matching, safe voucher matching and detail-screen posting contracts passed.");
