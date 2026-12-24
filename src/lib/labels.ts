/** Shared Arabic/English display labels for raw database enum values.
 *  UI must never show raw codes (status, movement_type, payment_method…). */

export function movementTypeLabel(type: string | null | undefined, ar: boolean): string {
  if (!type) return "—";
  const map: Record<string, [string, string]> = {
    opening_balance: ["رصيد افتتاحي", "Opening balance"],
    purchase_in: ["وارد شراء", "Purchase in"],
    purchase: ["وارد شراء", "Purchase in"],
    purchase_return: ["منصرف مرتجع شراء", "Purchase return out"],
    purchase_return_out: ["منصرف مرتجع شراء", "Purchase return out"],
    sales_out: ["منصرف بيع", "Sales out"],
    sales: ["منصرف بيع", "Sales out"],
    sales_return: ["وارد مرتجع بيع", "Sales return in"],
    sales_return_in: ["وارد مرتجع بيع", "Sales return in"],
    production_in: ["وارد إنتاج", "Production in"],
    production_out: ["صرف إنتاج", "Production out"],
    internal_production_in: ["وارد إنتاج", "Production in"],
    internal_production_out: ["صرف إنتاج", "Production out"],
    transfer_in: ["تحويل وارد", "Transfer in"],
    transfer_out: ["تحويل منصرف", "Transfer out"],
    stock_transfer_in: ["تحويل وارد", "Transfer in"],
    stock_transfer_out: ["تحويل منصرف", "Transfer out"],
    adjustment_in: ["تسوية وارد", "Adjustment in"],
    adjustment_out: ["تسوية منصرف", "Adjustment out"],
    stock_count_in: ["تسوية جرد وارد", "Count in"],
    stock_count_out: ["تسوية جرد منصرف", "Count out"],
    stock_count_adjustment: ["تسوية جرد", "Stock count adjustment"],
    stock_write_off: ["شطب مخزون", "Stock write-off"],
    subcontract_in: ["وارد تصنيع لدى الغير", "Subcontract in"],
    subcontract_out: ["صرف تصنيع لدى الغير", "Subcontract out"],
    dispatch: ["صرف للتصنيع لدى الغير", "Dispatch to subcontractor"],
    receipt: ["استلام من الغير", "Received from subcontractor"],
    manual_in: ["إضافة يدوية", "Manual in"],
    manual_out: ["صرف يدوي", "Manual out"],
    count: ["تسوية جرد", "Stock count"],
  };
  const found = map[type];
  return found ? (ar ? found[0] : found[1]) : (ar ? "حركة مخزون" : "Stock movement");
}

/** feminine=true for invoices (مرحّلة/ملغاة), false for vouchers/journals (مرحّل/ملغي). */
export function docStatusLabel(status: string | null | undefined, ar: boolean, feminine = false): string {
  switch (status) {
    case "posted": return ar ? (feminine ? "مرحّلة" : "مرحّل") : "Posted";
    case "cancelled": return ar ? (feminine ? "ملغاة" : "ملغي") : "Cancelled";
    case "draft": return ar ? "مسودة" : "Draft";
    case "approved": return ar ? "معتمد" : "Approved";
    case "released": return ar ? "تم إصداره" : "Released";
    case "pending": return ar ? "قيد الانتظار" : "Pending";
    case "in_progress": return ar ? "قيد التنفيذ" : "In progress";
    case "sent": return ar ? "تم الإرسال" : "Sent";
    case "completed": return ar ? "مكتمل" : "Completed";
    case "active": return ar ? "نشط" : "Active";
    case "inactive": return ar ? "موقوف" : "Inactive";
    case "paid": return ar ? "مسددة" : "Paid";
    case "partially_paid": return ar ? "مسددة جزئياً" : "Partially paid";
    case "unpaid": return ar ? "غير مسددة" : "Unpaid";
    case "open": return ar ? "مفتوح" : "Open";
    case "closed": return ar ? "مغلق" : "Closed";
    case "received": return ar ? "تم الاستلام" : "Received";
    case "delivered": return ar ? "تم التسليم" : "Delivered";
    case "partially_received": return ar ? "استُلم جزئياً" : "Partially received";
    case "partially_delivered": return ar ? "سُلّم جزئياً" : "Partially delivered";
    case "ready_to_receive": return ar ? "جاهز للاستلام" : "Ready to receive";
    case "ready": return ar ? "جاهز" : "Ready";
    case "rejected": return ar ? "مرفوض" : "Rejected";
    case "overdue": return ar ? "متأخر" : "Overdue";
    default: return "—";
  }
}

/** Payment settlement status stored on invoice_register.payment_status. */
export function paymentStatusLabel(status: string | null | undefined, ar: boolean): string {
  switch (status) {
    case "paid": case "settled": return ar ? "مسددة" : "Paid";
    case "partially_paid": case "partial": return ar ? "مسددة جزئياً" : "Partially paid";
    case "unpaid": return ar ? "غير مسددة" : "Unpaid";
    case "overdue": return ar ? "متأخرة" : "Overdue";
    default: return status ? docStatusLabel(status, ar) : "—";
  }
}

export function paymentMethodLabel(method: string | null | undefined, ar: boolean): string {
  switch (method) {
    case "cash": return ar ? "نقدي" : "Cash";
    case "bank": return ar ? "تحويل بنكي" : "Bank transfer";
    case "check": return ar ? "شيك" : "Cheque";
    case "wallet": return ar ? "محفظة إلكترونية" : "E-wallet";
    case "mixed": return ar ? "مختلط" : "Mixed";
    case "card": return ar ? "بطاقة" : "Card";
    default: return method ? (ar ? "وسيلة سداد" : "Payment method") : "—";
  }
}

export function treasuryTypeLabel(type: string | null | undefined, ar: boolean): string {
  switch (type) {
    case "receipt": return ar ? "سند قبض" : "Receipt voucher";
    case "payment": return ar ? "سند صرف" : "Payment voucher";
    case "customer_refund": return ar ? "رد على عميل" : "Customer refund";
    case "supplier_refund": return ar ? "رد إلى مورد" : "Supplier refund";
    case "transfer": return ar ? "تحويل نقدي" : "Cash transfer";
    default: return ar ? "سند خزينة" : "Treasury voucher";
  }
}
