// Dashboard quick-action shortcuts: important operations reachable in one
// click from the dashboard. Each entry navigates to its module page (where
// the create action lives). Which shortcuts appear — and in which order —
// is a per-user preference configured in Settings (Appearance tab) and
// persisted like the other dashboard preferences (ui_preferences).
export type DashboardShortcut = { key: string; page: string; labelAr: string; labelEn: string; voucherSide?: "receipt" | "payment" };

export const DASHBOARD_SHORTCUTS: DashboardShortcut[] = [
  { key: "newPurchaseInvoice", page: "purchases", labelAr: "فاتورة شراء جديدة", labelEn: "New Purchase Invoice" },
  { key: "newSalesInvoice", page: "sales", labelAr: "فاتورة بيع جديدة", labelEn: "New Sales Invoice" },
  { key: "newReceiptVoucher", page: "vouchers", voucherSide: "receipt", labelAr: "سند قبض جديد", labelEn: "New Receipt Voucher" },
  { key: "newPaymentVoucher", page: "vouchers", voucherSide: "payment", labelAr: "سند صرف جديد", labelEn: "New Payment Voucher" },
  { key: "newTransfer", page: "treasury", labelAr: "تحويل خزينة جديد", labelEn: "New Treasury Transfer" },
  { key: "purchaseOrder", page: "purchases", labelAr: "أمر شراء جديد", labelEn: "New Purchase Order" },
  { key: "salesOrder", page: "sales", labelAr: "أمر بيع جديد", labelEn: "New Sales Order" },
  { key: "goodsReceipt", page: "purchases", labelAr: "إذن استلام جديد", labelEn: "New Goods Receipt" },
  { key: "salesReturn", page: "sales", labelAr: "مرتجع بيع جديد", labelEn: "New Sales Return" },
  { key: "purchaseReturn", page: "purchases", labelAr: "مرتجع شراء جديد", labelEn: "New Purchase Return" },
  { key: "newProduct", page: "products", labelAr: "صنف جديد", labelEn: "New Item" },
  { key: "productionOrder", page: "manufacturing", labelAr: "طلب إنتاج جديد", labelEn: "New Production Order" },
  { key: "stockCount", page: "inventory", labelAr: "جرد المخزون", labelEn: "Stock Count" },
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
];

export function dashboardShortcutLabel(key: string, arabic: boolean): string {
  const found = DASHBOARD_SHORTCUTS.find((s) => s.key === key);
  if (!found) return key;
  return arabic ? found.labelAr : found.labelEn;
}
