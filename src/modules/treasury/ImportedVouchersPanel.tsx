import { useEffect, useState } from "react";
import type { Language } from "../../i18n";
import { supabase } from "../../lib/supabase";
import { fetchAllRows, fetchRowsInChunks, getDatabaseError, getErpScope } from "../../lib/erp";
import { currencyLabel, formatDate, originalNote, shortJournalNumber } from "../../lib/format";

type ImportedVoucher = { id: string; number: string; date: string; description: string; party: string; amount: number; currency: string };

/**
 * Manager payments/receipts were imported as posted journals only, so they never
 * exist in `cash_documents` and the voucher register cannot list them. This panel
 * shows them read-only, next to the register, so a supplier's payments are not
 * invisible to the user. Nothing here writes: corrections stay in accounting.
 */
export default function ImportedVouchersPanel({ language, side, dateRange, search, isActive = true }: { language: Language; side: "receipt" | "payment"; dateRange: { from: string; to: string }; search: string; isActive?: boolean }) {
  const ar = language === "ar";
  const [rows, setRows] = useState<ImportedVoucher[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!isActive || !supabase) return;
    let cancelled = false;
    (async () => {
      setLoading(true); setError("");
      try {
        const scope = await getErpScope();
        const prefix = side === "payment" ? "MGR-PV-" : "MGR-RV-";
        let query = (supabase as any).from("journals").select("id,journal_number,journal_date,description")
          .eq("branch_id", scope.branchId).eq("status", "posted")
          .like("journal_number", `${prefix}%`).is("reversal_of", null);
        if (dateRange.from) query = query.gte("journal_date", dateRange.from);
        if (dateRange.to) query = query.lte("journal_date", dateRange.to);
        const journals = await fetchAllRows<any>(query.order("journal_date", { ascending: false }).limit(300));
        if (cancelled) return;
        if (journals.error) throw journals.error;
        const heads = (journals.data || []) as any[];
        if (!heads.length) { setRows([]); return; }
        const lines = await fetchRowsInChunks<any>((chunk) => (supabase as any).from("journal_lines").select("journal_id,account_code,debit,credit,party_id,currency_code").in("journal_id", chunk), heads.map((h) => h.id));
        if (cancelled) return;
        const partyIds = [...new Set(((lines.data || []) as any[]).map((line) => line.party_id).filter(Boolean))] as string[];
        const parties = partyIds.length ? await fetchRowsInChunks<any>((chunk) => (supabase as any).from("parties").select("id,name_ar,name_en").in("id", chunk), partyIds) : { data: [], error: null };
        if (cancelled) return;
        const partyName = new Map<string, string>(((parties.data || []) as any[]).map((p) => [p.id, ar ? p.name_ar : (p.name_en || p.name_ar)]));
        const built: ImportedVoucher[] = heads.map((head) => {
          const journalLines = ((lines.data || []) as any[]).filter((line) => line.journal_id === head.id);
          const cashLine = journalLines.find((line) => line.account_code === "1100") || journalLines[0];
          const partyLine = journalLines.find((line) => line.party_id);
          return {
            id: head.id,
            number: head.journal_number || "",
            date: String(head.journal_date || ""),
            description: (originalNote(head.description) || "").replace(/^manager\s+(?:payment|receipt)\s*/i, "").trim(),
            party: partyLine ? (partyName.get(partyLine.party_id) || "") : "",
            amount: Number(cashLine ? (Number(cashLine.debit || 0) || Number(cashLine.credit || 0)) : 0),
            currency: cashLine?.currency_code || "",
          };
        }).filter((row) => row.amount > 0);
        setRows(built);
      } catch (loadError) {
        if (!cancelled) setError(getDatabaseError(loadError, language));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [isActive, side, dateRange.from, dateRange.to, language]);

  const term = search.trim().toLowerCase();
  const visible = term
    ? rows.filter((row) => [row.number, row.party, row.description, row.date].some((value) => value.toLowerCase().includes(term)))
    : rows;
  if (!loading && !error && !rows.length) return null;

  return <div className="panel catalog-table-panel imported-vouchers-panel">
    <div className="panel-heading-row"><strong>{side === "payment" ? (ar ? "سندات صرف مستوردة من Manager" : "Imported Manager payments") : (ar ? "سندات قبض مستوردة من Manager" : "Imported Manager receipts")}</strong><span className="caption">{ar ? `${visible.length} سند — قيود محاسبية فقط، للعرض والمراجعة` : `${visible.length} vouchers — journals only, read-only`}</span></div>
    <p className="caption imported-vouchers-hint">{ar ? "هذه سندات وصلت من Manager كقيود محاسبية بدون مستند خزنة، لذلك لا تظهر في السجل أعلاه ولا يمكن تعديلها من هنا. أي تصحيح يتم بقيد عكسي من شاشة الحسابات." : "These vouchers arrived from Manager as journals without a treasury document, so they are not part of the register above and cannot be edited here. Corrections go through a reversing journal in accounting."}</p>
    {error && <div className="auth-message error">{error}</div>}
    {loading ? <div className="empty-state">{ar ? "جارٍ تحميل السندات المستوردة…" : "Loading imported vouchers…"}</div> : <div className="table-wrap"><table><thead><tr><th>{ar ? "التاريخ" : "Date"}</th><th>{ar ? "رقم السند" : "Voucher"}</th><th>{ar ? "الطرف" : "Party"}</th><th>{ar ? "البيان" : "Description"}</th><th>{ar ? "المبلغ" : "Amount"}</th><th>{ar ? "المصدر" : "Source"}</th></tr></thead><tbody>
      {visible.map((row) => <tr key={row.id}><td>{formatDate(row.date)}</td><td className="document-number">{shortJournalNumber(row.number)}</td><td>{row.party || "—"}</td><td className="register-notes">{row.description || "—"}</td><td>{row.amount.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}{"\u00A0"}{currencyLabel(row.currency, ar)}</td><td><span className="type-chip">{ar ? "مستورد" : "Imported"}</span></td></tr>)}
    </tbody><tfoot><tr><th>{ar ? "الإجمالي" : "Total"}: {visible.length}</th><th/><th/><th/><th>{new Set(visible.map((row) => row.currency)).size <= 1 ? visible.reduce((sum, row) => sum + row.amount, 0).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 }) + "\u00A0" + currencyLabel(visible[0]?.currency || "", ar) : "—"}</th><th/></tr></tfoot></table></div>}
  </div>;
}
