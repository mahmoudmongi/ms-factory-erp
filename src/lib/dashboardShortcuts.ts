// Dashboard quick-action shortcuts: important operations reachable in one
// click from the dashboard. A shortcut both navigates to its module page
// AND carries a create intent (action) so the target page performs the
// exact same action as its own "New …" button (see createIntent.ts).
// Which shortcuts appear — and in which order — is a per-user preference
// configured in Settings (Appearance tab) and persisted like the other
// dashboard preferences (ui_preferences).
export type DashboardShortcut = { key: string; page: string; action?: string; labelAr: string; labelEn: string; voucherSide?: "receipt" | "payment" };

export const DASHBOARD_SHORTCUTS: DashboardShortcut[] = [
  { key: "newPurchaseInvoice", page: "purchases", action: "newPurchaseInvoice", labelAr: "فاتورة شراء جديدة", labelEn: "New Purchase Invoice" },
  { key: "newSalesInvoice", page: "sales", action: "newSalesInvoice", labelAr: "فاتورة بيع جديدة", labelEn: "New Sales Invoice" },
  { key: "newReceiptVoucher", page: "vouchers", action: "newReceiptVoucher", voucherSide: "receipt", labelAr: "سند قبض جديد", labelEn: "New Receipt Voucher" },
  { key: "newPaymentVoucher", page: "vouchers", action: "newPaymentVoucher", voucherSide: "payment", labelAr: "سند صرف جديد", labelEn: "New Payment Voucher" },
  { key: "newTransfer", page: "treasury", action: "newTransfer", labelAr: "تحويل خزينة جديد", labelEn: "New Treasury Transfer" },
  { key: "purchaseOrder", page: "purchases", action: "purchaseOrder", labelAr: "أمر شراء جديد", labelEn: "New Purchase Order" },
  { key: "salesOrder", page: "sales", action: "salesOrder", labelAr: "أمر بيع جديد", labelEn: "New Sales Order" },
  { key: "goodsReceipt", page: "purchases", action: "goodsReceipt", labelAr: "إذن استلام جديد", labelEn: "New Goods Receipt" },
  { key: "salesReturn", page: "sales", action: "salesReturn", labelAr: "مرتجع بيع جديد", labelEn: "New Sales Return" },
  { key: "purchaseReturn", page: "purchases", action: "purchaseReturn", labelAr: "مرتجع شراء جديد", labelEn: "New Purchase Return" },
  { key: "newProduct", page: "products", action: "newProduct", labelAr: "صنف جديد", labelEn: "New Item" },
  { key: "productionOrder", page: "manufacturing", action: "productionOrder", labelAr: "أمر إنتاج جديد", labelEn: "New Production Order" },
  { key: "subcontractingOrder", page: "manufacturing", action: "subcontractingOrder", labelAr: "أمر تصنيع جديد", labelEn: "New Subcontracting Order" },
  { key: "stockCount", page: "inventory", action: "stockCount", labelAr: "جرد المخزون", labelEn: "Stock Count" },
  { key: "partyStatement", page: "parties", labelAr: "كشف حساب طرف", labelEn: "Party Statement" },
  { key: "reports", page: "reports", labelAr: "التقارير", labelEn: "Reports" },
  { key: "timeline", page: "timeline", labelAr: "سجل الحركات", labelEn: "Movement Timeline" },
];

export const DEFAULT_DASHBOARD_SHORTCUTS: string[] = [
  "newPurchaseInvoice",
  "newSalesInvoice",
  "newReceiptVoucher",
  "newPaymentVoucher",
  "newProduct",
  "productionOrder",
  "subcontractingOrder",
];

export function dashboardShortcutLabel(key: string, arabic: boolean): string {
  const found = DASHBOARD_SHORTCUTS.find((s) => s.key === key);
  if (!found) return key;
  return arabic ? found.labelAr : found.labelEn;
}
