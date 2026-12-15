import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = readFileSync("supabase/migrations/20261210180000_product_image_attachments.sql", "utf8");
const attachmentsLib = readFileSync("src/lib/attachments.ts", "utf8");
const attachmentsUi = readFileSync("src/components/attachments.tsx", "utf8");
const products = readFileSync("src/modules/products/ProductsPage.tsx", "utf8");
const sales = readFileSync("src/modules/trading/SalesInvoicePage.tsx", "utf8");
const purchase = readFileSync("src/modules/trading/PurchaseInvoicePage.tsx", "utf8");
const invoiceDocument = readFileSync("src/lib/invoiceDocument.ts", "utf8");
const pdf = readFileSync("src/lib/pdf.ts", "utf8");
const format = readFileSync("src/lib/format.ts", "utf8");

// --- Database: product entity type on the attachments system.
assert.match(migration, /document_attachments_entity_type_check/);
assert.match(migration, /'product'/);
assert.match(migration, /when 'product' then/i);
assert.match(migration, /products\.manage/);
assert.match(migration, /default_warehouse_id/);
assert.match(migration, /document_attachments_entity_status_idx/);

// --- Attachments library: create -> upload -> finalize + signed URLs.
assert.match(attachmentsLib, /create_document_attachment/);
assert.match(attachmentsLib, /finalize_document_attachment/);
assert.match(attachmentsLib, /delete_document_attachment/);
assert.match(attachmentsLib, /createSignedUrls/);
assert.match(attachmentsLib, /resolveProductImageUrls/);
assert.match(attachmentsLib, /ATTACHMENT_MAX_BYTES = 20 \* 1024 \* 1024/);

// --- UI components: hidden icon opens proper-sized viewer; panel lists/uploads.
assert.match(attachmentsUi, /ProductImageButton/);
assert.match(attachmentsUi, /AttachmentViewer/);
assert.match(attachmentsUi, /DocumentAttachmentsPanel/);
assert.match(attachmentsUi, /attachment-viewer-image/);
assert.match(attachmentsUi, /attachment-viewer-frame/);

// --- Products screen: image field only for purchased/manufactured kinds,
//     icon column before the code, viewer wired, row click unaffected.
assert.match(products, /resolveProductImageUrls/);
assert.match(products, /draft\.kind==="finished_good"\|\|draft\.kind==="purchased_good"/);
assert.match(products, /ProductImageButton/);
assert.match(products, /uploadAttachment\("product", savedProductId/);
assert.match(products, /<AttachmentViewer/);
assert.match(products, /BarcodeCameraScanner/);
assert.match(products, /setBarcodeScannerOpen\(true\)/);
assert.match(products, /product-barcode-row/);
assert.match(products, /searchCameraOpen/);
// --- Products table: name opens edit card; current-balance column opens movement report.
assert.match(products, /product-name-link/);
assert.match(products, /onClick=\{e=>\{e\.stopPropagation\(\);openEdit\(p\);}}><strong>/);
assert.match(products, /balance:true/);
assert.match(products, /product_branch_balances/, "Products balances must come from the branch-scoped balances RPC (quantity parity with inventory_valuation, tested in tests/db/product-balances-rpc.test.mjs)");
assert.match(products, /quantity_on_hand/);
assert.match(products, /balance-value-link/);
assert.match(products, /onClick=\{e=>\{e\.stopPropagation\(\);setMovementProduct\(p\);}}>/);
assert.match(products, /visibleColumns\.balance&&<th\/>/);
const inventory = readFileSync("src/modules/inventory/InventoryPage.tsx", "utf8");
assert.match(inventory, /BarcodeCameraScanner/);
assert.match(inventory, /setCameraOpen\(true\)/);
assert.match(purchase, /newProductCameraOpen/);
assert.match(purchase, /setNewProductCameraOpen\(true\)/);

// --- Invoice screens: attachments panel + line image icon + document imageUrl.
for (const page of [sales, purchase]) {
  assert.match(page, /DocumentAttachmentsPanel entityType="trade_document"/);
  assert.match(page, /resolveProductImageUrls/);
  assert.match(page, /imageUrl:lineProductImages\[line\.product_id\]/);
  assert.match(page, /ProductImageButton/);
  assert.match(page, /setLineImageViewer/);
}

// --- Invoice document renders the thumbnail beside the item name and EGP
//     always displays as the Arabic label in Arabic documents.
assert.match(invoiceDocument, /imageUrl\?: string/);
assert.match(invoiceDocument, /line\.imageUrl/);
assert.match(invoiceDocument, /currencyLabel\(data\.currency, ar\)/);
assert.match(format, /ج\.م/);

// --- Shared-PDF raster must scale the serialized clone to fill the canvas
//     (otherwise the document renders in the top-left quarter, rest white).
assert.match(pdf, /transform:scale\(/);
assert.match(pdf, /transform-origin:top left/);

console.log("attachments-images guard OK");
