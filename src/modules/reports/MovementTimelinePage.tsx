import { useEffect, useMemo, useState } from "react";
import { Ban, RotateCcw, Trash2 } from "lucide-react";
import type { Language } from "../../i18n";
import { supabase } from "../../lib/supabase";
import { fetchAllRows, getDatabaseError, getErpScope } from "../../lib/erp";
import { useErpRealtimeRefresh } from "../../lib/realtime";
import { currencyLabel, formatDate, shortDocumentNumber } from "../../lib/format";
import DateRangeFilter from "../../components/DateRangeFilter";

type Kind = "sales_invoice" | "purchase_invoice" | "cash_document" | "cash_transfer";
type Row = { kind: Kind; subType?: string; id: string; number: string; date: string; status: string; party: string; amount: number | null; currency: string };
type Action = "cancel" | "restore" | "delete";

export default function MovementTimelinePage({ language, canSalesWrite, canPurchasesWrite, canTreasuryWrite }: { language: Language; canSalesWrite: boolean; canPurchasesWrite: boolean; canTreasuryWrite: boolean }) {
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
  const t = {
    title: ar ? "سجل الحركات الزمني" : "Movement Timeline",
    subtitle: ar ? "كل الفواتير والسندات والتحويلات مرتبة من الأحدث للأقدم، مع التراجع عن أي حركة أو حذفها نهائياً بكل آثارها." : "All invoices, vouchers and transfers newest first, with undo or permanent deletion of any operation and all its effects.",
    total: ar ? "إجمالي الحركات" : "Total operations", posted: ar ? "مرحّلة" : "Posted", cancelled: ar ? "ملغية" : "Cancelled", drafts: ar ? "مسودات / معتمدة" : "Drafts / approved",
    kind: ar ? "النوع" : "Type", date: ar ? "التاريخ" : "Date", number: ar ? "الرقم" : "Number", party: ar ? "الطرف" : "Party", amount: ar ? "المبلغ" : "Amount", status: ar ? "الحالة" : "Status", actions: ar ? "الإجراءات" : "Actions",
    all: ar ? "الكل" : "All", search: ar ? "بحث برقم المستند أو الطرف" : "Search document number or party",
    cancelOp: ar ? "إلغاء الحركة" : "Cancel operation", restore: ar ? "استعادة" : "Restore", deleteFinal: ar ? "حذف نهائي" : "Delete permanently",
    confirmCancel: ar ? "تأكيد الإلغاء" : "Confirm cancel", confirmRestore: ar ? "تأكيد الاستعادة" : "Confirm restore", confirmDelete: ar ? "تأكيد الحذف النهائي" : "Confirm permanent deletion",
    cancel: ar ? "إلغاء" : "Cancel", empty: ar ? "لا توجد حركات مطابقة." : "No matching operations.", loading: ar ? "جارٍ تحميل الحركات…" : "Loading operations…",
    done: ar ? "تم تنفيذ الإجراء بنجاح." : "Operation completed successfully.",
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
      const ranged = (q: any, field: string) => {
        if (dateRange.from) q = q.gte(field, dateRange.from);
        if (dateRange.to) q = q.lte(field, dateRange.to);
        return q;
      };
      const [docsR, vouchersR, transfersR, partiesR] = await Promise.all([
        fetchAllRows(ranged(db.from("documents").select("id,document_number,document_date,document_type,party_id,status,currency_code").eq("branch_id", scope.branchId).in("document_type", ["sales_invoice", "purchase_invoice"]).order("document_date", { ascending: false }).order("id", { ascending: false }).limit(500), "document_date")),
        fetchAllRows(ranged(db.from("cash_documents").select("id,document_number,document_date,document_type,party_id,status,amount,currency_code").eq("branch_id", scope.branchId).order("document_date", { ascending: false }).order("id", { ascending: false }).limit(500), "document_date")),
        fetchAllRows(ranged(db.from("cash_transfers").select("id,transfer_number,transfer_date,status,amount,currency_code").eq("branch_id", scope.branchId).order("transfer_date", { ascending: false }).order("id", { ascending: false }).limit(500), "transfer_date")),
        fetchAllRows(db.from("parties").select("id,name_ar,name_en").eq("organization_id", scope.organizationId)),
      ]);
      if (docsR.error) throw docsR.error;
      if (vouchersR.error) throw vouchersR.error;
      if (transfersR.error) throw transfersR.error;
      const partyMap = new Map<string, string>(((partiesR.data || []) as any[]).map((p: any) => [p.id, ar ? p.name_ar : (p.name_en || p.name_ar)]));
      const docs = (docsR.data || []) as any[];
      const totals = new Map<string, number>();
      for (let i = 0; i < docs.length; i += 100) {
        const part = docs.slice(i, i + 100).map((d: any) => d.id);
        const { data: lines } = await fetchAllRows(db.from("document_lines").select("document_id,line_total").in("document_id", part));
        for (const l of (lines || []) as any[]) totals.set(l.document_id, (totals.get(l.document_id) || 0) + Number(l.line_total || 0));
      }
      const merged: Row[] = [
        ...docs.map((d: any) => ({ kind: d.document_type as Kind, id: d.id, number: d.document_number, date: d.document_date, status: d.status, party: partyMap.get(d.party_id) || "—", amount: totals.get(d.id) ?? null, currency: d.currency_code || "" })),
        ...(((vouchersR.data || []) as any[]).map((v: any) => ({ kind: "cash_document" as Kind, subType: v.document_type, id: v.id, number: v.document_number, date: v.document_date, status: v.status, party: partyMap.get(v.party_id) || "—", amount: Number(v.amount || 0), currency: v.currency_code || "" }))),
        ...(((transfersR.error ? [] : transfersR.data || []) as any[]).map((v: any) => ({ kind: "cash_transfer" as Kind, id: v.id, number: v.transfer_number, date: v.transfer_date, status: v.status, party: "—", amount: Number(v.amount || 0), currency: v.currency_code || "" }))),
      ];
      merged.sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
      setRows(merged);
    } catch (loadError) { setError(getDatabaseError(loadError, language)); }
    setLoading(false);
  }

  useEffect(() => { void load(); }, [dateRange.from, dateRange.to]);
  useErpRealtimeRefresh(() => { void load(); }, ["documents", "cash_documents", "cash_transfers", "document_lines"]);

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

  return <section className="reports-page">
    <div className="module-toolbar"><div><h2>{t.title}</h2><p>{t.subtitle}</p></div></div>
    <div className="report-filters"><div className="report-filter-fields">
      <label>{ar ? "الفترة" : "Period"}<DateRangeFilter language={language} onChange={(from, to) => setDateRange({ from, to })}/></label>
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
        return <tr key={key}>
          <td>{formatDate(row.date)}</td><td>{kindLabel(row)}</td><td className="document-number">{shortDocumentNumber(row.number)}</td><td>{row.party}</td>
          <td>{row.amount === null ? "—" : <>{fmt(row.amount)} <span className="currency-suffix">{currencyLabel(row.currency, ar)}</span></>}</td>
          <td><span className={`status ${row.status === "posted" ? "status-completed" : row.status === "cancelled" ? "status-open" : "status-inProgress"}`}>{statusLabel(row.status)}</span></td>
          <td><div className="catalog-actions">
            {!isConfirm && <>
              {cancelAvailable(row) && <button type="button" className="catalog-button" disabled={busyKey === key} onClick={() => setConfirm({ key, action: "cancel" })} title={t.cancelOp} aria-label={t.cancelOp}><Ban size={15}/>{t.cancelOp}</button>}
              {restoreAvailable(row) && <button type="button" className="catalog-button" disabled={busyKey === key} onClick={() => setConfirm({ key, action: "restore" })} title={t.restore} aria-label={t.restore}><RotateCcw size={15}/>{t.restore}</button>}
              {writer && <button type="button" className="catalog-button" disabled={busyKey === key} onClick={() => setConfirm({ key, action: "delete" })} title={t.deleteFinal} aria-label={t.deleteFinal}><Trash2 size={15}/></button>}
              {!writer && "—"}
            </>}
            {isConfirm && <>
              <button type="button" className="catalog-button primary" disabled={busyKey === key} onClick={() => void act(row, confirm.action)}>{confirm.action === "delete" ? t.confirmDelete : confirm.action === "cancel" ? t.confirmCancel : t.confirmRestore}</button>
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
  </section>;
}
