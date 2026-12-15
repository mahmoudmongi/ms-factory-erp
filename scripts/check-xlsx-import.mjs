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
assert.match(hardening, /import_logs_insert/, "Hardening migration must scope import_logs policies by branch");
assert.match(migration, /create table if not exists public\.import_logs/, "import_logs table migration must exist");
assert.match(migration, /enable row level security/, "import_logs must have RLS enabled");
assert.match(migration, /settings\.view/, "import_logs reads must be permission-gated");

console.log("Excel import contracts passed: dependency-free XLSX reader, reusable button, products binding with audit log.");
