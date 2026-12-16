import { fetchRowsInChunks } from "./erp";

/**
 * Source-document details behind a journal entry, resolved from the tables
 * that carry a journal_id FK (cash documents/transfers, trade documents,
 * returns, production/subcontract receipts, stock counts, treasury
 * openings). Used by the treasury account statement and the general-ledger
 * journal/ledger screens so every movement can show WHAT it is (receipt,
 * payment, invoice, return, manual entry...) and WHO the party is — the
 * same enrichment everywhere instead of per-screen guesses.
 */
export type JournalSourceKind =
  | "receipt" | "payment" | "customer_refund" | "supplier_refund"
  | "cash_transfer" | "sales_invoice" | "purchase_invoice" | "sales_order" | "purchase_order"
  | "sales_return" | "purchase_return" | "production_receipt" | "subcontract_receipt"
  | "stock_count" | "treasury_opening" | "manual" | "closing" | "reversal" | "other";

export type JournalSourceDetail = {
  journalId: string;
  kind: JournalSourceKind;
  documentNumber: string;
  documentDate: string;
  partyId: string | null;
  partyNameAr: string;
  partyNameEn: string;
  amount: number | null;
  currency: string;
  status: string;
  reference: string;
  notes: string;
  method: string;
  counterparty: string;
  sourceType: string;
  destinationType: string;
  sourceCashBoxId: string | null;
  sourceBankAccountId: string | null;
  sourceWalletAccountId: string | null;
  destinationCashBoxId: string | null;
  destinationBankAccountId: string | null;
  destinationWalletAccountId: string | null;
};

export const JOURNAL_SOURCE_LABELS: Record<JournalSourceKind, { ar: string; en: string }> = {
  receipt: { ar: "سند قبض", en: "Receipt voucher" },
  payment: { ar: "سند صرف", en: "Payment voucher" },
  customer_refund: { ar: "رد نقدي لعميل", en: "Customer refund" },
  supplier_refund: { ar: "تحصيل رد مورد", en: "Supplier refund collection" },
  cash_transfer: { ar: "تحويل داخلي", en: "Internal transfer" },
  sales_invoice: { ar: "فاتورة بيع", en: "Sales invoice" },
  purchase_invoice: { ar: "فاتورة شراء", en: "Purchase invoice" },
  sales_order: { ar: "أمر بيع", en: "Sales order" },
  purchase_order: { ar: "أمر شراء", en: "Purchase order" },
  sales_return: { ar: "مرتجع مبيعات", en: "Sales return" },
  purchase_return: { ar: "مرتجع مشتريات", en: "Purchase return" },
  production_receipt: { ar: "استلام إنتاج", en: "Production receipt" },
  subcontract_receipt: { ar: "استلام تعهيد", en: "Subcontract receipt" },
  stock_count: { ar: "تسوية جرد مخزون", en: "Stock count adjustment" },
  treasury_opening: { ar: "رصيد افتتاحي", en: "Opening balance" },
  manual: { ar: "قيد محاسبي يدوي", en: "Manual journal" },
  closing: { ar: "قيد إقفال", en: "Closing journal" },
  reversal: { ar: "قيد عكسي", en: "Reversal journal" },
  other: { ar: "قيد محاسبي", en: "Journal entry" },
};

export function journalSourceLabel(kind: JournalSourceKind, ar: boolean): string {
  return ar ? JOURNAL_SOURCE_LABELS[kind].ar : JOURNAL_SOURCE_LABELS[kind].en;
}

const base = (row: any, kind: JournalSourceKind): JournalSourceDetail => ({
  journalId: row.journal_id,
  kind,
  documentNumber: row.document_number || row.transfer_number || row.return_number || row.count_number || "",
  documentDate: row.document_date || row.transfer_date || row.return_date || row.receipt_date || row.count_date || row.opening_date || "",
  partyId: row.party_id || null,
  partyNameAr: "",
  partyNameEn: "",
  amount: row.amount !== undefined && row.amount !== null ? Number(row.amount) : row.total_amount !== undefined && row.total_amount !== null ? Number(row.total_amount) : null,
  currency: row.currency_code || "",
  status: row.status || "",
  reference: row.reference_number || "",
  notes: row.notes || row.reason || "",
  method: row.payment_method || "",
  counterparty: "",
  sourceType: row.source_type || "",
  destinationType: row.destination_type || "",
  sourceCashBoxId: row.source_cash_box_id || null,
  sourceBankAccountId: row.source_bank_account_id || null,
  sourceWalletAccountId: row.source_wallet_account_id || null,
  destinationCashBoxId: row.destination_cash_box_id || null,
  destinationBankAccountId: row.destination_bank_account_id || null,
  destinationWalletAccountId: row.destination_wallet_account_id || null,
});

export async function fetchJournalSourceDetails(db: any, journalIds: string[]): Promise<Map<string, JournalSourceDetail>> {
  const result = new Map<string, JournalSourceDetail>();
  const unique = [...new Set(journalIds.filter(Boolean))];
  if (!unique.length || !db) return result;
  const add = (detail: JournalSourceDetail) => {
    if (detail.journalId && !result.has(detail.journalId)) result.set(detail.journalId, detail);
  };
  // Each source table is loaded on its own (best effort) and all tables load
  // in parallel: one slow/denied table must neither discard the details the
  // others resolved nor serialize the whole enrichment chain.
  const load = async (build: (chunk: string[]) => any, mapRow: (row: any) => JournalSourceDetail): Promise<JournalSourceDetail[]> => {
    try {
      const res = await fetchRowsInChunks<any>(build, unique);
      if (res.error) return [];
      return (res.data || []).map(mapRow);
    } catch { /* keep whatever other tables resolved */ return []; }
  };

  const [
    cashDocs, transfers, invoices, salesReturns, purchaseReturns,
    productionReceipts, subcontractReceipts, stockCounts, treasuryOpenings, partyRows,
  ] = await Promise.all([
    load(
      (chunk) => db.from("cash_documents").select("journal_id,document_number,document_date,document_type,party_id,payment_method,amount,currency_code,reference_number,notes,status").in("journal_id", chunk),
      (row) => base(row, (["receipt", "payment", "customer_refund", "supplier_refund"].includes(row.document_type) ? row.document_type : "other") as JournalSourceKind),
    ),
    load(
      (chunk) => db.from("cash_transfers").select("journal_id,transfer_number,transfer_date,amount,currency_code,reference_number,notes,status,source_type,destination_type,source_cash_box_id,source_bank_account_id,source_wallet_account_id,destination_cash_box_id,destination_bank_account_id,destination_wallet_account_id").in("journal_id", chunk),
      (row) => ({ ...base(row, "cash_transfer"), counterparty: `${row.source_type || ""} → ${row.destination_type || ""}` }),
    ),
    // Invoices keep the journal id on sales_invoices/purchase_invoices, never
    // on documents (documents has no journal_id). invoice_register would give
    // the header in one query but its COALESCE journal join makes every chunk
    // scan all invoices, so this walks the indexed journal_id -> document_id
    // -> document header path instead and computes the total the same way
    // (sum of line totals minus the header discount, clamped at zero).
    (async (): Promise<JournalSourceDetail[]> => {
      try {
        const [salesInv, purchaseInv] = await Promise.all([
          fetchRowsInChunks<any>((chunk) => db.from("sales_invoices").select("journal_id,document_id").in("journal_id", chunk), unique),
          fetchRowsInChunks<any>((chunk) => db.from("purchase_invoices").select("journal_id,document_id").in("journal_id", chunk), unique),
        ]);
        const links = [...(salesInv.data || []), ...(purchaseInv.data || [])].filter((l: any) => l.journal_id && l.document_id);
        if (!links.length) return [];
        const documentIds = [...new Set(links.map((l: any) => l.document_id as string))];
        const [docsRes, linesRes] = await Promise.all([
          fetchRowsInChunks<any>((chunk) => db.from("documents").select("id,document_number,document_date,document_type,party_id,currency_code,status,notes,header_discount_amount").in("id", chunk), documentIds),
          fetchRowsInChunks<any>((chunk) => db.from("document_lines").select("document_id,line_total").in("document_id", chunk), documentIds),
        ]);
        const docs = new Map<string, any>(((docsRes.data || []) as any[]).map((d: any) => [d.id, d]));
        const totals = new Map<string, number>();
        for (const line of (linesRes.data || []) as any[]) totals.set(line.document_id, (totals.get(line.document_id) || 0) + Number(line.line_total || 0));
        return links.map((link: any) => {
          const doc = docs.get(link.document_id) || {};
          const total = Math.max((totals.get(link.document_id) || 0) - Number(doc.header_discount_amount || 0), 0);
          const kind = (["sales_invoice", "purchase_invoice"].includes(doc.document_type) ? doc.document_type : "other") as JournalSourceKind;
          return base({ ...doc, journal_id: link.journal_id, amount: total }, kind);
        });
      } catch { return []; }
    })(),
    load(
      (chunk) => db.from("sales_returns").select("journal_id,return_number,return_date,party_id,total_amount,currency_code,status,notes").in("journal_id", chunk),
      (row) => base(row, "sales_return"),
    ),
    load(
      (chunk) => db.from("purchase_returns").select("journal_id,return_number,return_date,party_id,total_amount,currency_code,status,notes").in("journal_id", chunk),
      (row) => base(row, "purchase_return"),
    ),
    load(
      (chunk) => db.from("production_receipts").select("journal_id,receipt_date,notes").in("journal_id", chunk),
      (row) => base(row, "production_receipt"),
    ),
    load(
      (chunk) => db.from("subcontract_job_receipts").select("journal_id,receipt_date,notes").in("journal_id", chunk),
      (row) => base(row, "subcontract_receipt"),
    ),
    load(
      (chunk) => db.from("stock_counts").select("journal_id,count_number,count_date,status,notes").in("journal_id", chunk),
      (row) => base(row, "stock_count"),
    ),
    load(
      (chunk) => db.from("treasury_opening_balances").select("journal_id,opening_date,amount,currency_code").in("journal_id", chunk),
      (row) => base(row, "treasury_opening"),
    ),
    // Migrated/imported vouchers may carry no party_id on the document while
    // journal_lines.party_id has the attribution.
    (async (): Promise<Array<{ journal_id: string; party_id: string }>> => {
      try {
        const lineRes = await fetchRowsInChunks<any>((chunk) => db.from("journal_lines").select("journal_id,party_id").in("journal_id", chunk).not("party_id", "is", null), unique);
        return lineRes.error ? [] : ((lineRes.data || []) as any[]);
      } catch { return []; }
    })(),
  ]);

  // Priority order stays deterministic (first resolved kind wins): vouchers,
  // transfers, invoices, returns, production receipts, stock counts, openings.
  for (const list of [cashDocs, transfers, invoices, salesReturns, purchaseReturns, productionReceipts, subcontractReceipts, stockCounts, treasuryOpenings]) {
    for (const detail of list) add(detail);
  }

  for (const row of partyRows) {
    const detail = result.get(row.journal_id);
    if (detail && !detail.partyId) detail.partyId = row.party_id;
  }

  const partyIds = [...new Set([...result.values()].map((d) => d.partyId).filter((id): id is string => Boolean(id)))];
  if (partyIds.length) {
    const partiesRes = await fetchRowsInChunks<any>((chunk) => db.from("parties").select("id,name_ar,name_en").in("id", chunk), partyIds);
    if (!partiesRes.error) {
      const partyMap = new Map(((partiesRes.data || []) as any[]).map((p) => [p.id, p]));
      for (const detail of result.values()) {
        const party = detail.partyId ? partyMap.get(detail.partyId) : null;
        if (party) { detail.partyNameAr = party.name_ar || ""; detail.partyNameEn = party.name_en || party.name_ar || ""; }
      }
    }
  }
  return result;
}

/** Fallback classification from the journal row itself (manual/closing/reversal). */
export function journalKindFromRow(row: { is_manual_entry?: boolean | null; is_closing_entry?: boolean | null; reversal_of?: string | null }): JournalSourceKind {
  if (row?.is_closing_entry) return "closing";
  if (row?.reversal_of) return "reversal";
  if (row?.is_manual_entry) return "manual";
  return "other";
}
