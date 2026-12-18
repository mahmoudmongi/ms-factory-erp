/**
 * Maps a report row back to the single source document/record that produced it.
 * Only reports whose rows are real documents (or document-like records) resolve
 * here; aggregate rows (aging summaries, totals, daily cash flow, inventory
 * balances, product rankings...) have no single source document.
 */
export type ReportSourceKind =
  | "sales_invoice"
  | "purchase_invoice"
  | "sales_return"
  | "purchase_return"
  | "cash_document"
  | "production_order"
  | "subcontract_job"
  | "payroll_period";

export type ReportSourceTarget = { kind: ReportSourceKind; id: string };

const SOURCE_KIND_LABELS: Record<ReportSourceKind, { ar: string; en: string }> = {
  sales_invoice: { ar: "فاتورة بيع", en: "Sales invoice" },
  purchase_invoice: { ar: "فاتورة شراء", en: "Purchase invoice" },
  sales_return: { ar: "مرتجع مبيعات", en: "Sales return" },
  purchase_return: { ar: "مرتجع مشتريات", en: "Purchase return" },
  cash_document: { ar: "سند خزينة", en: "Treasury voucher" },
  production_order: { ar: "أمر إنتاج", en: "Production order" },
  subcontract_job: { ar: "أمر تصنيع", en: "Manufacturing order" },
  payroll_period: { ar: "فترة رواتب", en: "Payroll period" },
};

export function reportSourceKindLabel(kind: ReportSourceKind, ar: boolean): string {
  return ar ? SOURCE_KIND_LABELS[kind].ar : SOURCE_KIND_LABELS[kind].en;
}

export function resolveReportSource(report: string, row: { id?: string | null } | null | undefined): ReportSourceTarget | null {
  const raw = String(row?.id || "").trim();
  if (!raw) return null;
  switch (report) {
    case "sales":
    case "arAging":
    case "invoiceAllocations":
      return { kind: "sales_invoice", id: raw };
    case "purchases":
    case "apAging":
      return { kind: "purchase_invoice", id: raw };
    case "returns":
      if (raw.startsWith("sales-") && raw.length > 6) return { kind: "sales_return", id: raw.slice(6) };
      if (raw.startsWith("purchase-") && raw.length > 9) return { kind: "purchase_return", id: raw.slice(9) };
      return null;
    case "treasury":
      return { kind: "cash_document", id: raw };
    case "production":
      return { kind: "production_order", id: raw };
    case "subcontracting":
      return { kind: "subcontract_job", id: raw };
    case "payroll": {
      const periodId = raw.split("|")[0] || "";
      return periodId ? { kind: "payroll_period", id: periodId } : null;
    }
    default:
      return null;
  }
}
