import { useEffect, useMemo, useRef, useState } from "react";
import { Ban, Printer, RotateCcw, Share2, Trash2, X } from "lucide-react";
import type { Language } from "../../i18n";
import { supabase } from "../../lib/supabase";
import { fetchAllRows, fetchAllRpc, fetchRowsInChunks, getDatabaseError, getErpScope } from "../../lib/erp";
import { useErpRealtimeRefresh } from "../../lib/realtime";
import { currencyLabel, formatDate, shortDocumentNumber, shortJournalNumber, cleanDisplayNote } from "../../lib/format";
import DateRangeFilter from "../../components/DateRangeFilter";
import { companyDisplayName, getCachedBranding } from "../../lib/branding";
import { printInvoiceDocument, shareInvoiceDocument, type InvoiceDocumentData } from "../../lib/invoiceDocument";
import { printElementAsA4 } from "../../lib/pdf";
import { shareDocumentPdf } from "../../lib/shareForm";
import { downloadExcelFile } from "../../lib/export";

type Kind = "sales_invoice" | "purchase_invoice" | "cash_document" | "cash_transfer";
type Row = { kind: Kind; subType?: string; id: string; number: string; date: string; status: string; party: string; amount: number | null; currency: string };
type Action = "cancel" | "restore" | "delete";

export default function MovementTimelinePage({ language, canSalesWrite, canPurchasesWrite, canTreasuryWrite, isActive = true }: { language: Language; canSalesWrite: boolean; canPurchasesWrite: boolean; canTreasuryWrite: boolean; isActive?: boolean }) {
  const ar = language === "ar";
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [kindFilter, setKindFilter] = useState<"all" | Kind>("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [dateRange, setDateRange] = useState({ from: "", to: "" });
  const [confirm, setConfirm] = useState<{ key: string; action: Action } | null>(null);
  const [busyKey, setBusyKey] = useState("");
  const [detailRow, setDetailRow] = useState<Row | null>(null);
  const [detail, setDetail] = useState<any>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const detailRef = useRef<HTMLDivElement>(null);
  const t = {
    title: ar ? "سجل الحركات الزمني" : "Movement Timeline",
    subtitle: ar ? "كل الفواتير والسندات والتحويلات مرتبة من الأحدث للأقدم. افتح أي حركة لعرض تفاصيلها، وألغِها أو استعدها وفق حالتها، أو احذفها نهائياً عند الحاجة." : "All invoices, vouchers and transfers newest first. Open any operation for its details, cancel or restore it according to its status, or delete it permanently when needed.",
    total: ar ? "إجمالي الحركات" : "Total operations", posted: ar ? "مرحّلة" : "Posted", cancelled: ar ? "ملغية" : "Cancelled", drafts: ar ? "مسودات / معتمدة" : "Drafts / approved",
    kind: ar ? "النوع" : "Type", date: ar ? "التاريخ" : "Date", number: ar ? "الرقم" : "Number", party: ar ? "الطرف" : "Party", amount: ar ? "المبلغ" : "Amount", status: ar ? "الحالة" : "Status", actions: ar ? "الإجراءات" : "Actions",
    all: ar ? "الكل" : "All", search: ar ? "بحث برقم المستند أو الطرف" : "Search document number or party",
    cancelOp: ar ? "إلغاء الحركة" : "Cancel operation", restore: ar ? "استعادة" : "Restore", deleteFinal: ar ? "حذف نهائي" : "Delete permanently",
    confirmCancel: ar ? "تأكيد الإلغاء" : "Confirm cancel", confirmRestore: ar ? "تأكيد الاستعادة" : "Confirm restore", confirmDelete: ar ? "تأكيد الحذف النهائي" : "Confirm permanent deletion",
    deleteWarning: ar ? "ستُحذف هذه الحركة نهائياً مع كل آثارها المحاسبية والمخزنية والنقدية المرتبطة بها، ولا يمكن التراجع عن الحذف.": "This operation will be permanently deleted with all its accounting, stock and cash effects. Deletion cannot be undone.",
    shareL: ar ? "مشاركة PDF" : "Share PDF",
    cancel: ar ? "إلغاء" : "Cancel", empty: ar ? "لا توجد حركات مطابقة." : "No matching operations.", loading: ar ? "جارٍ تحميل الحركات…" : "Loading operations…",
    done: ar ? "تم تنفيذ الإجراء بنجاح." : "Operation completed successfully.",
    details: ar ? "تفاصيل الحركة" : "Operation details", item: ar ? "الصنف" : "Item", variant: ar ? "المقاس/اللون" : "Variant", qty: ar ? "الكمية" : "Qty", unitPrice: ar ? "سعر الوحدة" : "Unit price", discount: ar ? "الخصم" : "Discount", totalL: ar ? "الإجمالي" : "Total",
    printL: ar ? "طباعة" : "Print", closeL: ar ? "إغلاق" : "Close", methodL: ar ? "طريقة الدفع" : "Payment method", referenceL: ar ? "رقم مرجعي" : "Reference", journalL: ar ? "القيد" : "Journal",
    sourceL: ar ? "من حساب" : "From account", destinationL: ar ? "إلى حساب" : "To account", invAlloc: ar ? "توزيع على الفواتير" : "Invoice allocations", acctAlloc: ar ? "توزيع الحسابات المقابلة" : "General ledger allocations", tendersL: ar ? "مصادر التحصيل / السداد" : "Payment sources", accountL: ar ? "الحساب" : "Account", notesL: ar ? "ملاحظات" : "Notes",
  };
  const kindLabel = (row: Row) => row.kind === "sales_invoice" ? (ar ? "فاتورة بيع" : "Sales invoice")
    : row.kind === "purchase_invoice" ? (ar ? "فاتورة شراء" : "Purchase invoice")
    : row.kind === "cash_transfer" ? (ar ? "تحويل خزنة" : "Cash transfer")
    : row.subType === "receipt" ? (ar ? "سند قبض" : "Receipt voucher")
    : row.subType === "payment" ? (ar ? "سند صرف" : "Payment voucher")
    : row.subType === "customer_refund" ? (ar ? "رد نقدي لعميل" : "Customer refund")
    : row.subType === "supplier_refund" ? (ar ? "تحصيل رد مورد" : "Supplier refund collection")
    : (ar ? "سند خزنة" : "Cash voucher");
  const statusLabel = (s: string) => s === "posted" ? t.posted : s === "cancelled" ? t.cancelled : s === "approved" ? (ar ? "معتمد" : "Approved") : (ar ? "مسودة" : "Draft");
  const writerFor = (kind: Kind) => kind === "sales_invoice" ? canSalesWrite : kind === "purchase_invoice" ? canPurchasesWrite : canTreasuryWrite;
  const fmt = (v: number) => v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  async function load() {
    if (!supabase) return;
    setLoading(true); setError("");
    try {
      const scope = await getErpScope();
      const db = supabase as any;
      // One branch/date-scoped RPC returns all three movement sources with
      // invoice totals + party names computed in PostgreSQL, instead of
      // downloading documents, vouchers, transfers, parties and every line.
      const result = await fetchAllRpc<any>(() => db.rpc("report_movement_timeline", {
        p_branch_id: scope.branchId,
        p_from: dateRange.from || null,
        p_to: dateRange.to || null,
      }));
      if (result.error) throw result.error;
      const merged: Row[] = ((result.data || []) as any[]).map((row: any) => ({
        kind: row.kind as Kind,
        subType: row.sub_type || undefined,
        id: row.id,
        number: row.number || "",
        date: row.movement_date,
        status: row.status,
        party: row.party_id ? (ar ? (row.party_name_ar || row.party_name_en) : (row.party_name_en || row.party_name_ar)) || "—" : "—",
        amount: row.amount === null || row.amount === undefined ? null : Number(row.amount),
        currency: row.currency || "",
      }));
      merged.sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number, undefined, { numeric: true }) || b.id.localeCompare(a.id));
      setRows(merged);
    } catch (loadError) { setError(getDatabaseError(loadError, language)); }
    setLoading(false);
  }

  useEffect(() => { const timer = window.setTimeout(() => { if(isActive) void load(); }, 250); return () => window.clearTimeout(timer); }, [dateRange.from, dateRange.to, isActive]);
  useErpRealtimeRefresh(() => { void load(); }, ["documents", "cash_documents", "cash_transfers", "document_lines"], isActive);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter(row =>
      (kindFilter === "all" || row.kind === kindFilter) &&
      (statusFilter === "all" || row.status === statusFilter) &&
      (!q || row.number.toLowerCase().includes(q) || shortDocumentNumber(row.number).toLowerCase().includes(q) || row.party.toLowerCase().includes(q)));
  }, [rows, kindFilter, statusFilter, search]);

  function cancelAvailable(row: Row) {
    if (!writerFor(row.kind)) return false;
    if (row.kind === "sales_invoice" || row.kind === "purchase_invoice") return row.status === "draft";
    if (row.kind === "cash_document") return row.status === "draft" || row.status === "approved";
    return row.status === "draft";
  }
  function restoreAvailable(row: Row) { return writerFor(row.kind) && row.status === "cancelled"; }

  async function act(row: Row, action: Action) {
    if (!supabase) return;
    const key = row.kind + ":" + row.id;
    setBusyKey(key); setError(""); setNotice("");
    try {
      if (action === "delete") {
        const { error } = await (supabase as any).rpc("delete_operation_permanently", { p_kind: row.kind, p_id: row.id });
        if (error) throw error;
      } else if (action === "cancel") {
        const rpc = row.kind === "sales_invoice" ? ["cancel_sales_invoice", { p_invoice_id: row.id }]
          : row.kind === "purchase_invoice" ? ["cancel_purchase_invoice", { p_invoice_id: row.id }]
          : row.kind === "cash_document" ? ["cancel_cash_document", { p_cash_document_id: row.id }]
          : ["cancel_cash_transfer", { p_transfer_id: row.id }];
        const { error } = await (supabase as any).rpc(rpc[0], rpc[1]);
        if (error) throw error;
      } else {
        const rpc = row.kind === "sales_invoice" ? ["restore_cancelled_sales_invoice_draft", { p_invoice_id: row.id }]
          : row.kind === "purchase_invoice" ? ["restore_cancelled_purchase_invoice_draft", { p_invoice_id: row.id }]
          : row.kind === "cash_document" ? ["restore_cancelled_cash_document", { p_cash_document_id: row.id }]
          : ["restore_cancelled_cash_transfer", { p_transfer_id: row.id }];
        const { error } = await (supabase as any).rpc(rpc[0], rpc[1]);
        if (error) throw error;
      }
      setNotice(t.done); setConfirm(null); await load();
    } catch (actionError) { setError(getDatabaseError(actionError, language)); }
    setBusyKey("");
  }

  const methodLabel = (m: string) => m === "cash" ? (ar ? "نقدي" : "Cash") : m === "bank" ? (ar ? "تحويل بنكي" : "Bank transfer") : m === "check" ? (ar ? "شيك" : "Cheque") : m === "wallet" ? (ar ? "محفظة إلكترونية" : "E-wallet") : m === "mixed" ? (ar ? "متعدد المصادر" : "Mixed") : m ? (ar ? "وسيلة سداد" : "Payment method") : "—";

  async function openDetail(row: Row) {
    if (!supabase) return;
    setDetailRow(row); setDetail(null); setDetailError(""); setDetailLoading(true);
    try {
      const db = supabase as any;
      if (row.kind === "sales_invoice" || row.kind === "purchase_invoice") {
        const [doc, lines] = await Promise.all([
          db.from("documents").select("id,document_number,document_type,document_date,status,party_id,currency_code,notes,header_discount_amount").eq("id", row.id).single(),
          db.from("document_lines").select("id,product_id,variant_id,quantity,unit_price,discount_amount,line_total").eq("document_id", row.id),
        ]);
        if (doc.error) throw doc.error;
        if (lines.error) throw lines.error;
        let party: any = null;
        if (doc.data.party_id) { const r = await db.from("parties").select("name_ar,name_en,party_code,phone").eq("id", doc.data.party_id).maybeSingle(); if (!r.error) party = r.data; }
        const lineRows = lines.data || [], productIds = [...new Set(lineRows.map((x: any) => x.product_id))], variantIds = [...new Set(lineRows.map((x: any) => x.variant_id).filter(Boolean))];
        const [products, variants] = await Promise.all([
          productIds.length ? fetchRowsInChunks<any>((chunk)=>db.from("products").select("id,sku,name_ar,name_en").in("id", chunk), productIds as string[]) : Promise.resolve({ data: [], error: null }),
          variantIds.length ? fetchRowsInChunks<any>((chunk)=>db.from("product_variants").select("id,size_code,color_code").in("id", chunk), variantIds as string[]) : Promise.resolve({ data: [], error: null }),
        ]);
        if (products.error) throw products.error;
        if (variants.error) throw variants.error;
        const productMap = new Map((products.data || []).map((x: any) => [x.id, x])), variantMap = new Map((variants.data || []).map((x: any) => [x.id, x]));
        const extTable = row.kind === "sales_invoice" ? "sales_invoices" : "purchase_invoices";
        const ext = await db.from(extTable).select("journal_id").eq("document_id", row.id).maybeSingle();
        let journalNumber: string | null = null;
        if (!ext.error && ext.data?.journal_id) { const jr = await db.from("journals").select("journal_number").eq("id", ext.data.journal_id).maybeSingle(); if (!jr.error) journalNumber = jr.data?.journal_number || null; }
        setDetail({ ...doc.data, party, journalNumber, lines: lineRows.map((line: any) => ({ ...line, product: productMap.get(line.product_id), variant: variantMap.get(line.variant_id || "") })) });
      } else if (row.kind === "cash_document") {
        const scope = await getErpScope();
        const [doc, allocs, acctAllocs, tenders, cashBoxesR, banksR, walletsR] = await Promise.all([
          db.from("cash_documents").select("*").eq("id", row.id).single(),
          fetchAllRows(db.from("cash_document_allocations").select("invoice_document_id,allocated_amount").eq("cash_document_id", row.id)),
          fetchAllRows(db.from("cash_document_account_allocations").select("account_id,allocated_amount,memo").eq("cash_document_id", row.id)),
          fetchAllRows(db.from("cash_document_tenders").select("payment_method,cash_box_id,bank_account_id,wallet_account_id,currency_code,amount,reference_number").eq("cash_document_id", row.id)),
          fetchAllRows(db.from("cash_boxes").select("id,name_ar,name_en").eq("branch_id", scope.branchId)),
          fetchAllRows(db.from("bank_accounts").select("id,account_name,bank_name_ar,bank_name_en").eq("branch_id", scope.branchId)),
          fetchAllRows(db.from("wallet_accounts").select("id,name_ar,name_en").eq("branch_id", scope.branchId)),
        ]);
        if (doc.error) throw doc.error;
        const d: any = doc.data;
        let party: any = null;
        if (d.party_id) { const r = await db.from("parties").select("name_ar,name_en,phone").eq("id", d.party_id).maybeSingle(); if (!r.error) party = r.data; }
        const allocRows = (allocs.data || []) as any[];
        const invoiceNumbers = new Map<string, string>();
        if (allocRows.length) { const inv = await fetchRowsInChunks<any>((chunk)=>db.from("documents").select("id,document_number").in("id", chunk), [...new Set(allocRows.map((a: any) => a.invoice_document_id))]); for (const x of (inv.data || []) as any[]) invoiceNumbers.set(x.id, x.document_number); }
        const acctRows = (acctAllocs.data || []) as any[];
        const accountNames = new Map<string, string>();
        if (acctRows.length) { const acc = await fetchRowsInChunks<any>((chunk)=>db.from("chart_of_accounts").select("id,account_code,name_ar,name_en").in("id", chunk), [...new Set(acctRows.map((a: any) => a.account_id))]); for (const x of (acc.data || []) as any[]) accountNames.set(x.id, `${x.account_code || ""} · ${ar ? x.name_ar : (x.name_en || x.name_ar)}`); }
        let journalNumber: string | null = null;
        if (d.journal_id) { const jr = await db.from("journals").select("journal_number").eq("id", d.journal_id).maybeSingle(); if (!jr.error) journalNumber = jr.data?.journal_number || null; }
        setDetail({ ...d, party, journalNumber, allocations: allocRows, invoiceNumbers, accountAllocations: acctRows, accountNames, tenders: (tenders.data || []) as any[], cashBoxes: (cashBoxesR.data || []) as any[], banks: (banksR.data || []) as any[], wallets: (walletsR.data || []) as any[] });
      } else {
        const scope = await getErpScope();
        const [doc, cashBoxesR, banksR, walletsR] = await Promise.all([
          db.from("cash_transfers").select("*").eq("id", row.id).single(),
          fetchAllRows(db.from("cash_boxes").select("id,name_ar,name_en").eq("branch_id", scope.branchId)),
          fetchAllRows(db.from("bank_accounts").select("id,account_name,bank_name_ar,bank_name_en").eq("branch_id", scope.branchId)),
          fetchAllRows(db.from("wallet_accounts").select("id,name_ar,name_en").eq("branch_id", scope.branchId)),
        ]);
        if (doc.error) throw doc.error;
        let transferJournalNumber: string | null = null;
        if (doc.data.journal_id) { const jr = await db.from("journals").select("journal_number").eq("id", doc.data.journal_id).maybeSingle(); if (!jr.error) transferJournalNumber = jr.data?.journal_number || null; }
        setDetail({ ...doc.data, journalNumber: transferJournalNumber, cashBoxes: (cashBoxesR.data || []) as any[], banks: (banksR.data || []) as any[], wallets: (walletsR.data || []) as any[] });
      }
    } catch (detailErr) { setDetailError(getDatabaseError(detailErr, language)); }
    setDetailLoading(false);
  }

  const accountLabel = (lists: any, cashId?: string, bankId?: string, walletId?: string) => {
    if (cashId) { const x = (lists?.cashBoxes || []).find((c: any) => c.id === cashId); return x ? (ar ? x.name_ar : (x.name_en || x.name_ar)) : "—"; }
    if (walletId) { const x = (lists?.wallets || []).find((c: any) => c.id === walletId); return x ? (ar ? x.name_ar : (x.name_en || x.name_ar)) : "—"; }
    if (bankId) { const x = (lists?.banks || []).find((c: any) => c.id === bankId); return x ? (x.account_name || (ar ? x.bank_name_ar : x.bank_name_en) || "—") : "—"; }
    return "—";
  };

  function printDetail() {
    if (!detailRow || !detail) return;
    if (detailRow.kind === "sales_invoice" || detailRow.kind === "purchase_invoice") {
      const branding = getCachedBranding();
      const partyName = detail.party ? (ar ? detail.party.name_ar : (detail.party.name_en || detail.party.name_ar)) : "—";
      const data: InvoiceDocumentData = { kind: detailRow.kind === "purchase_invoice" ? "purchase" : "sales", language: ar ? "ar" : "en", companyName: companyDisplayName(branding, ar ? "ar" : "en"), logoUrl: branding.logoUrl || undefined,
        partyName, partyPhone: detail.party?.phone || undefined, documentNumber: shortDocumentNumber(detail.document_number || ""), documentDateLabel: formatDate(detail.document_date || ""),
        statusLabel: statusLabel(detail.status || ""), currency: detail.currency_code || detailRow.currency, headerDiscount: Math.max(0, Number(detail.header_discount_amount || 0)),
        lines: (detail.lines || []).map((line: any) => ({ name: (ar ? line.product?.name_ar : (line.product?.name_en || line.product?.name_ar)) || line.product?.sku || "—", variant: [line.variant?.size_code, line.variant?.color_code].filter(Boolean).join(" / ") || undefined, quantity: Number(line.quantity) || 0, unitPrice: Number(line.unit_price) || 0, discount: Number(line.discount_amount) || 0, total: Number(line.line_total) || 0 })),
        notes: cleanDisplayNote(detail.notes) || undefined };
      void printInvoiceDocument(data).then(opened => { if (!opened) window.print(); });
    } else if (detailRef.current) {
      void printElementAsA4(detailRef.current, shortDocumentNumber(detailRow.number)).then(opened => { if (!opened) window.print(); });
    }
  }

  function detailShareMessage(): string {
    if (!detailRow || !detail) return "";
    const partyName = detail.party ? (ar ? detail.party.name_ar : (detail.party.name_en || detail.party.name_ar)) : "";
    const greeting = partyName ? (ar ? `مرحباً ${partyName}` : `Hello ${partyName}`) : (ar ? "مرحباً" : "Hello");
    const dateLabel = formatDate(detail.document_date || detail.transfer_date || detailRow.date);
    const currency = detail.currency_code || detailRow.currency;
    if (detailRow.kind === "sales_invoice" || detailRow.kind === "purchase_invoice") {
      const total = Math.max(0, (detail.lines || []).reduce((s: number, l: any) => s + Number(l.line_total || 0), 0) - Number(detail.header_discount_amount || 0));
      const amount = `${total.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 })} ${currencyLabel(currency, ar)}`;
      return ar
        ? `${greeting}، مرفق فاتورة ${detailRow.kind === "purchase_invoice" ? "المشتريات" : "المبيعات"} بتاريخ ${dateLabel} بإجمالي ${amount}.`
        : `${greeting}, please find the ${detailRow.kind === "purchase_invoice" ? "purchase" : "sales"} invoice dated ${dateLabel} for ${amount}.`;
    }
    const amount = `${Number(detail.amount || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currencyLabel(currency, ar)}`;
    if (detailRow.kind === "cash_document") {
      const typeLabel = detail.document_type === "receipt" ? (ar ? "سند قبض" : "receipt voucher")
        : detail.document_type === "payment" ? (ar ? "سند صرف" : "payment voucher")
        : detail.document_type === "customer_refund" ? (ar ? "سند رد نقدي لعميل" : "customer refund voucher")
        : (ar ? "سند تحصيل رد مورد" : "supplier refund voucher");
      return ar
        ? `${greeting}، مرفق ${typeLabel} بتاريخ ${dateLabel} بقيمة ${amount}.`
        : `${greeting}, please find the ${typeLabel} dated ${dateLabel} for ${amount}.`;
    }
    return ar
      ? `${greeting}، مرفق تحويل بين الخزائن بتاريخ ${dateLabel} بقيمة ${amount}.`
      : `${greeting}, please find the cash transfer dated ${dateLabel} for ${amount}.`;
  }

  function shareDetail() {
    if (!detailRow || !detail) return;
    const message = detailShareMessage();
    if (detailRow.kind === "sales_invoice" || detailRow.kind === "purchase_invoice") {
      const branding = getCachedBranding();
      const partyName = detail.party ? (ar ? detail.party.name_ar : (detail.party.name_en || detail.party.name_ar)) : "—";
      const data: InvoiceDocumentData = { kind: detailRow.kind === "purchase_invoice" ? "purchase" : "sales", language: ar ? "ar" : "en", companyName: companyDisplayName(branding, ar ? "ar" : "en"), logoUrl: branding.logoUrl || undefined,
        partyName, partyPhone: detail.party?.phone || undefined, documentNumber: shortDocumentNumber(detail.document_number || ""), documentDateLabel: formatDate(detail.document_date || ""),
        statusLabel: statusLabel(detail.status || ""), currency: detail.currency_code || detailRow.currency, headerDiscount: Math.max(0, Number(detail.header_discount_amount || 0)),
        lines: (detail.lines || []).map((line: any) => ({ name: (ar ? line.product?.name_ar : (line.product?.name_en || line.product?.name_ar)) || line.product?.sku || "—", variant: [line.variant?.size_code, line.variant?.color_code].filter(Boolean).join(" / ") || undefined, quantity: Number(line.quantity) || 0, unitPrice: Number(line.unit_price) || 0, discount: Number(line.discount_amount) || 0, total: Number(line.line_total) || 0 })),
        notes: cleanDisplayNote(detail.notes) || undefined };
      void shareInvoiceDocument(data, message);
    } else if (detailRef.current) {
      const partyName = detail.party ? (ar ? detail.party.name_ar : (detail.party.name_en || detail.party.name_ar)) : "";
      const dateLabel = formatDate(detail.document_date || detail.transfer_date || detailRow.date);
      const isCash = detailRow.kind === "cash_document";
      const fallbackTitle = ar ? (isCash ? "سند خزينة" : "تحويل بين الخزائن") : (isCash ? "Cash voucher" : "Cash transfer");
      void shareDocumentPdf(detailRef.current, { ar, partyName, dateLabel, phone: detail.party?.phone || "", message, fallbackTitle });
    }
  }

  return <section className="reports-page">
    <div className="module-toolbar"><div><h2>{t.title}</h2><p>{t.subtitle}</p></div></div>
    <div className="report-filters"><div className="report-filter-fields">
      <label>{ar ? "الفترة" : "Period"}<DateRangeFilter language={language} onChange={(from, to) => setDateRange({ from, to })} onExport={() => downloadExcelFile("Movement-Timeline", [t.date, t.kind, t.number, t.party, t.amount, ar ? "العملة" : "Currency", t.status], filtered.map(row => [formatDate(row.date), kindLabel(row), shortDocumentNumber(row.number), row.party, row.amount ?? "", currencyLabel(row.currency, ar), statusLabel(row.status)]))}/></label>
      <label>{t.kind}<select value={kindFilter} onChange={e => setKindFilter(e.target.value as "all" | Kind)}><option value="all">{t.all}</option><option value="sales_invoice">{ar ? "فواتير البيع" : "Sales invoices"}</option><option value="purchase_invoice">{ar ? "فواتير الشراء" : "Purchase invoices"}</option><option value="cash_document">{ar ? "سندات الخزنة" : "Cash vouchers"}</option><option value="cash_transfer">{ar ? "تحويلات الخزنة" : "Cash transfers"}</option></select></label>
      <label>{t.status}<select value={statusFilter} onChange={e => setStatusFilter(e.target.value)}><option value="all">{t.all}</option><option value="draft">{ar ? "مسودة" : "Draft"}</option><option value="approved">{ar ? "معتمد" : "Approved"}</option><option value="posted">{t.posted}</option><option value="cancelled">{t.cancelled}</option></select></label>
      <label>{ar ? "بحث" : "Search"}<input value={search} onChange={e => setSearch(e.target.value)} placeholder={t.search}/></label>
    </div></div>
    <div className="catalog-summary">
      <article><span>{t.total}</span><strong>{rows.length}</strong></article>
      <article><span>{t.posted}</span><strong>{rows.filter(r => r.status === "posted").length}</strong></article>
      <article><span>{t.cancelled}</span><strong>{rows.filter(r => r.status === "cancelled").length}</strong></article>
      <article><span>{t.drafts}</span><strong>{rows.filter(r => r.status === "draft" || r.status === "approved").length}</strong></article>
    </div>
    {notice && <div className="notice"><span className="notice-dot"/>{notice}</div>}
    {error && <div className="auth-message error" role="alert">{error}</div>}
    <div className="panel catalog-table-panel"><div className="table-wrap"><table>
      <thead><tr><th>{t.date}</th><th>{t.kind}</th><th>{t.number}</th><th>{t.party}</th><th>{t.amount}</th><th>{t.status}</th><th>{t.actions}</th></tr></thead>
      <tbody>{filtered.map(row => {
        const key = row.kind + ":" + row.id;
        const writer = writerFor(row.kind);
        const isConfirm = confirm?.key === key;
        return <tr key={key} className="clickable-document-row" tabIndex={0} onClick={e => { if ((e.target as HTMLElement).closest("button")) return; void openDetail(row); }} onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); void openDetail(row); } }}>
          <td>{formatDate(row.date)}</td><td>{kindLabel(row)}</td><td className="document-number">{shortDocumentNumber(row.number)}</td><td>{row.party}</td>
          <td>{row.amount === null ? "—" : <>{fmt(row.amount)} <span className="currency-suffix">{currencyLabel(row.currency, ar)}</span></>}</td>
          <td><span className={`status ${row.status === "posted" ? "status-completed" : row.status === "cancelled" ? "status-open" : "status-inProgress"}`}>{statusLabel(row.status)}</span></td>
          <td><div className="catalog-actions">
            {!isConfirm && <>
              {cancelAvailable(row) && <button type="button" className="catalog-button" disabled={busyKey === key} onClick={() => setConfirm({ key, action: "cancel" })} title={t.cancelOp} aria-label={t.cancelOp}><Ban size={15}/>{t.cancelOp}</button>}
              {restoreAvailable(row) && <button type="button" className="catalog-button" disabled={busyKey === key} onClick={() => setConfirm({ key, action: "restore" })} title={t.restore} aria-label={t.restore}><RotateCcw size={15}/>{t.restore}</button>}
              {writer && <button type="button" className="catalog-button icon-only-action" disabled={busyKey === key} onClick={() => setConfirm({ key, action: "delete" })} title={t.deleteFinal} aria-label={t.deleteFinal}><Trash2 size={15}/></button>}
              {!writer && "—"}
            </>}
            {isConfirm && <>
              <button type="button" className={`catalog-button ${confirm.action === "delete" ? "danger" : "primary"}`} disabled={busyKey === key} title={confirm.action === "delete" ? t.deleteWarning : undefined} onClick={() => void act(row, confirm.action)}>{confirm.action === "delete" ? t.confirmDelete : confirm.action === "cancel" ? t.confirmCancel : t.confirmRestore}</button>
              <button type="button" className="catalog-button" disabled={busyKey === key} onClick={() => setConfirm(null)}>{t.cancel}</button>
            </>}
          </div></td>
        </tr>;
      })}</tbody>
      <tfoot><tr><th>{ar ? "الإجمالي" : "Total"}: {filtered.length}</th><th/><th/><th/><th/><th/><th/></tr></tfoot>
    </table>
    {loading && <div className="empty-state">{t.loading}</div>}
    {!loading && !filtered.length && <div className="empty-state">{t.empty}</div>}
    </div></div>
    {detailRow && <div className="modal-backdrop document-detail-backdrop" role="presentation" onMouseDown={e => { if (e.target === e.currentTarget && !detailLoading) setDetailRow(null); }}><div ref={detailRef} className="catalog-modal wide document-detail-modal" role="dialog" aria-modal="true"><div className="document-detail-heading"><div><span className="eyebrow">{t.details}</span><h2>{shortDocumentNumber(detailRow.number)}</h2><p>{kindLabel(detailRow)} · {formatDate(detailRow.date)}</p></div><div className="catalog-actions"><button type="button" className="catalog-button primary" disabled={detailLoading || !!detailError || !detail} onClick={printDetail} title={t.printL} aria-label={t.printL}><Printer size={15}/>{t.printL}</button><button type="button" className="catalog-button" disabled={detailLoading || !!detailError || !detail} onClick={shareDetail} title={t.shareL} aria-label={t.shareL}><Share2 size={15}/>{t.shareL}</button><button type="button" className="catalog-button icon-only-action" onClick={() => setDetailRow(null)} disabled={detailLoading} title={t.closeL} aria-label={t.closeL}><X size={17}/></button></div></div>
    {detailLoading && <div className="empty-state">{t.loading}</div>}
    {detailError && <div className="auth-message error" role="alert">{detailError}</div>}
    {!detailLoading && !detailError && detail && (detailRow.kind === "sales_invoice" || detailRow.kind === "purchase_invoice") && <>
      <div className="document-detail-meta"><div><small>{t.kind}</small><strong>{kindLabel(detailRow)}</strong></div><div><small>{t.date}</small><strong>{formatDate(detail.document_date)}</strong></div><div><small>{t.party}</small><strong>{detail.party ? (ar ? detail.party.name_ar : (detail.party.name_en || detail.party.name_ar)) : "—"}</strong></div><div><small>{t.status}</small><strong>{statusLabel(detail.status)}</strong></div><div><small>{t.journalL}</small><strong>{shortJournalNumber(detail.journalNumber) || "—"}</strong></div></div>
      {cleanDisplayNote(detail.notes) && <p>{cleanDisplayNote(detail.notes)}</p>}
      <div className="table-wrap document-detail-lines"><table><thead><tr><th>{t.item}</th><th>{t.variant}</th><th>{t.qty}</th><th>{t.unitPrice}</th><th>{t.discount}</th><th>{t.amount}</th></tr></thead><tbody>{(detail.lines || []).map((line: any) => <tr key={line.id}><td data-label={t.item}>{(ar ? line.product?.name_ar : (line.product?.name_en || line.product?.name_ar)) || line.product?.sku || "—"}</td><td data-label={t.variant}>{[line.variant?.size_code, line.variant?.color_code].filter(Boolean).join(" / ") || "—"}</td><td data-label={t.qty}>{Number(line.quantity).toLocaleString("en-US")}</td><td data-label={t.unitPrice}>{fmt(Number(line.unit_price || 0))}</td><td data-label={t.discount}>{fmt(Number(line.discount_amount || 0))}</td><td data-label={t.amount}>{fmt(Number(line.line_total || 0))}</td></tr>)}</tbody><tfoot><tr><th>{`${t.totalL}: ${(detail.lines || []).length}`}</th><th/><th/><th/><th/><th>{fmt((detail.lines || []).reduce((s: number, l: any) => s + Number(l.line_total || 0), 0))} <span className="currency-suffix">{currencyLabel(detail.currency_code || detailRow.currency, ar)}</span></th></tr></tfoot></table></div>{Number(detail.header_discount_amount || 0) > 0 && <div className="document-detail-total"><span>{ar ? "خصم الفاتورة" : "Invoice Discount"}</span><strong>-{fmt(Number(detail.header_discount_amount || 0))} <span className="currency-suffix">{currencyLabel(detail.currency_code || detailRow.currency, ar)}</span></strong></div>}<div className="document-detail-total"><span>{t.totalL}</span><strong>{fmt(Math.max(0, (detail.lines || []).reduce((s: number, l: any) => s + Number(l.line_total || 0), 0) - Number(detail.header_discount_amount || 0)))} <span className="currency-suffix">{currencyLabel(detail.currency_code || detailRow.currency, ar)}</span></strong></div>
    </>}
    {!detailLoading && !detailError && detail && detailRow.kind === "cash_document" && <>
      <div className="document-detail-meta"><div><small>{t.kind}</small><strong>{kindLabel(detailRow)}</strong></div><div><small>{t.party}</small><strong>{detail.party ? (ar ? detail.party.name_ar : (detail.party.name_en || detail.party.name_ar)) : "—"}</strong></div><div><small>{t.methodL}</small><strong>{methodLabel(detail.payment_method || "")}</strong></div><div><small>{t.status}</small><strong>{statusLabel(detail.status)}</strong></div><div><small>{t.accountL}</small><strong>{accountLabel(detail, detail.cash_box_id, detail.bank_account_id, detail.wallet_account_id)}</strong></div><div><small>{t.referenceL}</small><strong>{detail.reference_number || "—"}</strong></div><div><small>{t.journalL}</small><strong>{shortJournalNumber(detail.journalNumber) || "—"}</strong></div></div>
      {cleanDisplayNote(detail.notes) && <p>{cleanDisplayNote(detail.notes)}</p>}
      {(detail.allocations || []).length > 0 && <><h3>{t.invAlloc}</h3><div className="table-wrap document-detail-lines"><table><thead><tr><th>{t.number}</th><th>{t.amount}</th></tr></thead><tbody>{detail.allocations.map((a: any, i: number) => <tr key={i}><td data-label={t.number} className="document-number">{shortDocumentNumber(detail.invoiceNumbers.get(a.invoice_document_id) || "—")}</td><td data-label={t.amount}>{fmt(Number(a.allocated_amount || 0))}</td></tr>)}</tbody><tfoot><tr><th>{`${t.totalL}: ${detail.allocations.length}`}</th><th>{fmt(detail.allocations.reduce((s: number, a: any) => s + Number(a.allocated_amount || 0), 0))} <span className="currency-suffix">{currencyLabel(detail.currency_code || detailRow.currency, ar)}</span></th></tr></tfoot></table></div></>}
      {(detail.accountAllocations || []).length > 0 && <><h3>{t.acctAlloc}</h3><div className="table-wrap document-detail-lines"><table><thead><tr><th>{t.accountL}</th><th>{t.amount}</th><th>{t.notesL}</th></tr></thead><tbody>{detail.accountAllocations.map((a: any, i: number) => <tr key={i}><td data-label={t.accountL}>{detail.accountNames.get(a.account_id) || "—"}</td><td data-label={t.amount}>{fmt(Number(a.allocated_amount || 0))}</td><td data-label={t.notesL}>{cleanDisplayNote(a.memo) || "—"}</td></tr>)}</tbody><tfoot><tr><th>{`${t.totalL}: ${detail.accountAllocations.length}`}</th><th>{fmt(detail.accountAllocations.reduce((s: number, a: any) => s + Number(a.allocated_amount || 0), 0))} <span className="currency-suffix">{currencyLabel(detail.currency_code || detailRow.currency, ar)}</span></th><th/></tr></tfoot></table></div></>}
      {(detail.tenders || []).length > 0 && <><h3>{t.tendersL}</h3><div className="table-wrap document-detail-lines"><table><thead><tr><th>{t.methodL}</th><th>{t.accountL}</th><th>{t.amount}</th><th>{t.referenceL}</th></tr></thead><tbody>{detail.tenders.map((td: any, i: number) => <tr key={i}><td data-label={t.methodL}>{methodLabel(td.payment_method || "")}</td><td data-label={t.accountL}>{accountLabel(detail, td.cash_box_id, td.bank_account_id, td.wallet_account_id)}</td><td data-label={t.amount}>{fmt(Number(td.amount || 0))}</td><td data-label={t.referenceL}>{td.reference_number || "—"}</td></tr>)}</tbody><tfoot><tr><th>{`${t.totalL}: ${detail.tenders.length}`}</th><th/><th>{fmt(detail.tenders.reduce((s: number, x: any) => s + Number(x.amount || 0), 0))} <span className="currency-suffix">{currencyLabel(detail.currency_code || detailRow.currency, ar)}</span></th><th/></tr></tfoot></table></div></>}
      <div className="document-detail-total"><span>{t.amount}</span><strong>{fmt(Number(detail.amount || 0))} <span className="currency-suffix">{currencyLabel(detail.currency_code || detailRow.currency, ar)}</span></strong></div>
    </>}
    {!detailLoading && !detailError && detail && detailRow.kind === "cash_transfer" && <>
      <div className="document-detail-meta"><div><small>{t.kind}</small><strong>{kindLabel(detailRow)}</strong></div><div><small>{t.date}</small><strong>{formatDate(detail.transfer_date)}</strong></div><div><small>{t.status}</small><strong>{statusLabel(detail.status)}</strong></div><div><small>{t.sourceL}</small><strong>{accountLabel(detail, detail.source_cash_box_id, detail.source_bank_account_id, detail.source_wallet_account_id)}</strong></div><div><small>{t.destinationL}</small><strong>{accountLabel(detail, detail.destination_cash_box_id, detail.destination_bank_account_id, detail.destination_wallet_account_id)}</strong></div><div><small>{t.referenceL}</small><strong>{detail.reference_number || "—"}</strong></div><div><small>{t.journalL}</small><strong>{shortJournalNumber(detail.journalNumber) || "—"}</strong></div></div>
      {cleanDisplayNote(detail.notes) && <p>{cleanDisplayNote(detail.notes)}</p>}
      <div className="document-detail-total"><span>{t.amount}</span><strong>{fmt(Number(detail.amount || 0))} <span className="currency-suffix">{currencyLabel(detail.currency_code || detailRow.currency, ar)}</span></strong></div>
    </>}
    </div></div>}
  </section>;
}
