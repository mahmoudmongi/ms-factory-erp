import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const app = readFileSync("src/App.tsx", "utf8");
const i18n = readFileSync("src/i18n.ts", "utf8");
const products = readFileSync("src/modules/products/ProductsPage.tsx", "utf8");
const treasury = readFileSync("src/modules/treasury/TreasuryPage.tsx", "utf8");
const warehouses = readFileSync("src/modules/warehouses/WarehousesPage.tsx", "utf8");
const reports = readFileSync("src/modules/reports/ReportsPage.tsx", "utf8");
const timeline = readFileSync("src/modules/reports/MovementTimelinePage.tsx", "utf8");
const migration = readFileSync("supabase/migrations/20261211130000_timeline_restore_permanent_delete.sql", "utf8");
const css = readFileSync("src/ux-polish.css", "utf8");

// --- Modal Back: opening a floating window pushes an erpModal history entry;
//     one back press clicks the topmost window's close (one step back),
//     manual close consumes its entry silently.
assert.match(app, /erpModal/);
assert.match(app, /closeTopModal/);
assert.match(app, /modalEntryCountRef/);
assert.match(app, /modalPopConsumedRef/);
assert.match(app, /MutationObserver/);
assert.match(app, /MovementTimelinePage/);
assert.match(app, /key: "timeline"/);
assert.match(app, /key === "timeline" \? \["sales","purchases","treasury"\]/);
assert.match(i18n, /timeline: "سجل الحركات"/);
assert.match(i18n, /timeline: "Movement Timeline"/);

// --- Product image: camera capture option beside upload + small trash delete.
assert.match(products, /capture/);
assert.match(products, /Trash2/);
assert.match(products, /deleteCurrentImage\(\)/);
assert.match(products, /product-image-delete/);
assert.match(products, /imageDeleteConfirm/);
assert.match(css, /\.product-image-field \.product-image-delete \{ padding: 5px 9px; line-height: 1; \}/);

// --- Newest-first movement reports (product + warehouse + daily cash flow).
assert.match(products, /\[\.\.\.movementProductRows\]\.reverse\(\)\.map/);
assert.match(warehouses, /\[\.\.\.itemMovementRows\]\.reverse\(\)\.map/);
assert.match(reports, /\.sort\(\(a,b\)=>b\[0\]\.localeCompare\(a\[0\]\)\)/);
assert.match(reports, /order\("document_date",\{ascending:false\}\)/);

// --- Treasury: cancelled voucher/transfer restore wired to RPCs.
assert.match(treasury, /restore_cancelled_cash_document/);
assert.match(treasury, /restore_cancelled_cash_transfer/);
assert.match(treasury, /RotateCcw/);

// --- Timeline page: merged operations newest-first + cancel/restore/delete.
assert.match(timeline, /delete_operation_permanently/);
assert.match(timeline, /restore_cancelled_sales_invoice_draft/);
assert.match(timeline, /restore_cancelled_purchase_invoice_draft/);
assert.match(timeline, /restore_cancelled_cash_document/);
assert.match(timeline, /restore_cancelled_cash_transfer/);
assert.match(timeline, /cancel_sales_invoice/);
assert.match(timeline, /cancel_purchase_invoice/);
assert.match(timeline, /cancel_cash_document/);
assert.match(timeline, /cancel_cash_transfer/);
assert.match(timeline, /useErpRealtimeRefresh/);
assert.match(timeline, /b\.date\.localeCompare\(a\.date\)/);
assert.match(timeline, /<tfoot>/);

// --- Migration: restore RPCs + permanent delete with permission gates.
assert.match(migration, /public\.restore_cancelled_cash_document\(/);
assert.match(migration, /public\.restore_cancelled_sales_invoice_draft\(/);
assert.match(migration, /public\.restore_cancelled_cash_transfer\(/);
assert.match(migration, /public\.delete_operation_permanently\(p_kind text,p_id uuid\)/);
assert.match(migration, /private\.delete_operation_permanently_impl\(p_kind text,p_id uuid\)/);

console.log("timeline-history guard OK");
