import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";

const parser = readFileSync("src/lib/xlsxImport.ts", "utf8");
const button = readFileSync("src/components/ExcelImportButton.tsx", "utf8");
const products = readFileSync("src/modules/products/ProductsPage.tsx", "utf8");
const importer = readFileSync("src/modules/products/ProductExcelImport.tsx", "utf8");
const settings = readFileSync("src/modules/settings/SettingsPage.tsx", "utf8");
const migration = readFileSync("supabase/migrations/20261215240000_import_logs.sql", "utf8");
const hardening = readFileSync("supabase/migrations/20261215250000_classification_and_import_hardening.sql", "utf8");

// Dependency-free reader: zip entries, deflate via DecompressionStream, shared + inline strings.
assert.match(parser, /DecompressionStream\("deflate-raw"\)/, "XLSX reader must inflate deflated entries without a library");
assert.match(parser, /sharedStrings/, "XLSX reader must resolve shared strings (Excel-produced files)");
assert.match(parser, /inlineStr/, "XLSX reader must resolve inline strings (this app's exporter)");
assert.match(button, /readXlsxFirstSheet/, "Reusable import button must use the XLSX reader");
assert.match(products, /ProductExcelImport/, "Products page must expose Excel import via the shared component");
assert.match(importer, /ExcelImportButton/, "Shared product importer must use the reusable Excel button");
assert.match(importer, /create_product_for_warehouse/, "Product import must create items through the existing warehouse RPC");
assert.match(importer, /import_logs/, "Product import must write an import_logs audit row");
assert.match(settings, /ProductExcelImport/, "Settings Import Tools must host the product Excel importer");
assert.match(settings, /أدوات الاستيراد/, "Settings tools tab must be named Import Tools");
assert.match(importer, /downloadTemplate/, "Import engine must offer downloadable templates");
assert.match(importer, /create_sales_invoice_one_step/, "Sales invoice import must create drafts through the existing one-step RPC (never posted)");
assert.match(importer, /create_purchase_invoice_one_step/, "Purchase invoice import must create drafts through the existing one-step RPC (never posted)");
assert.match(importer, /create_cash_document_draft/, "Voucher import must create drafts through the cash-document RPC (never posted)");
assert.match(importer, /from\("parties"\)\.insert/, "Parties import must insert through the parties table like the Parties screen");
assert.match(importer, /from\("warehouses"\)\.insert/, "Warehouses import must insert through the warehouses table like the Warehouses screen");
assert.match(importer, /Template-Sales-Invoices|قالب-فواتير-المبيعات/, "A sales-invoice template must be downloadable");
assert.match(importer, /Template-Receipts|قالب-سندات-القبض/, "A receipt-voucher template must be downloadable");
assert.match(hardening, /import_logs_insert/, "Hardening migration must scope import_logs policies by branch");
assert.match(migration, /create table if not exists public\.import_logs/, "import_logs table migration must exist");
assert.match(migration, /enable row level security/, "import_logs must have RLS enabled");
assert.match(migration, /settings\.view/, "import_logs reads must be permission-gated");

assert.match(importer, /"البيان" : "description"/, "Sales/purchase templates must carry the البيان (description) column so source data is preserved exactly");
assert.match(importer, /desc: colIndex\(headers, "البيان", "description"/, "Invoice import parser must read the البيان column");
assert.match(importer, /descriptions\.join\("\\n"\)/, "Invoice import must persist البيان values verbatim into the draft document notes");
assert.match(importer, /update\(\{ notes: descriptions\.join/, "Invoice import must write البيان to documents.notes on the created draft");
assert.match(importer, /"البيان", "description", "ملاحظات", "notes"/, "Voucher import must accept البيان (and legacy ملاحظات) headers");

console.log("Excel import contracts passed: dependency-free XLSX reader, reusable button, products binding with audit log.");
