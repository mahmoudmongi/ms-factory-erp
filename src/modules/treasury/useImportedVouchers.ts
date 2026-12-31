import { useEffect, useState } from "react";
import type { Language } from "../../i18n";
import { supabase } from "../../lib/supabase";
import { fetchAllRows, fetchRowsInChunks, getErpScope } from "../../lib/erp";
import { originalNote } from "../../lib/format";

export type ImportedVoucherRow = {
  id: string; document_number: string; document_date: string; document_type: "receipt" | "payment";
  party_id: string | null; payment_method: string; cash_box_id: null; bank_account_id: null;
  currency_code: string; exchange_rate: number; amount: number; reference_number: null; notes: string;
  status: string; journal_id: string; posted_at: null; production_order_id: null; subcontract_job_id: null;
  imported: true;
};

/** Manager payments/receipts that were imported as posted journals but have no
 *  cash document are returned as read-only register rows. Journals already linked
 *  to a cash document are excluded so the register never shows the same voucher
 *  twice. */
export function useImportedVouchers({ language, side, dateRange, search, isActive = true }: { language: Language; side: "receipt" | "payment"; dateRange: { from: string; to: string }; search: string; isActive?: boolean }) {
  const [rows, setRows] = useState<ImportedVoucherRow[]>([]);

  useEffect(() => {
    if (!isActive || !supabase) { setRows([]); return; }
    let cancelled = false;
    (async () => {
      try {
        const scope = await getErpScope();
        const prefix = side === "payment" ? "MGR-PV-" : "MGR-RV-";
        let query = (supabase as any).from("journals").select("id,journal_number,journal_date,description")
          .eq("branch_id", scope.branchId).eq("status", "posted")
          .like("journal_number", `${prefix}%`).is("reversal_of", null);
        if (dateRange.from) query = query.gte("journal_date", dateRange.from);
        if (dateRange.to) query = query.lte("journal_date", dateRange.to);
        const journals = await fetchAllRows<any>(query.order("journal_date", { ascending: false }).limit(400));
        if (cancelled || journals.error) return;
        const heads = (journals.data || []) as any[];
        if (!heads.length) { setRows([]); return; }
        const linked = await fetchRowsInChunks<any>((chunk) => (supabase as any).from("cash_documents").select("journal_id").in("journal_id", chunk), heads.map((head) => head.id));
        if (cancelled || linked.error) return;
        const linkedIds = new Set(((linked.data || []) as any[]).map((row) => row.journal_id));
        const unlinkedHeads = heads.filter((head) => !linkedIds.has(head.id));
        if (!unlinkedHeads.length) { setRows([]); return; }
        const lines = await fetchRowsInChunks<any>((chunk) => (supabase as any).from("journal_lines").select("journal_id,account_code,debit,credit,party_id,currency_code").in("journal_id", chunk), unlinkedHeads.map((head) => head.id));
        if (cancelled || lines.error) return;
        const allLines = (lines.data || []) as any[];
        const partyIds = [...new Set(allLines.map((line) => line.party_id).filter(Boolean))] as string[];
        const partiesResult = partyIds.length
          ? await fetchRowsInChunks<any>((chunk) => (supabase as any).from("parties").select("id,name_ar,name_en").in("id", chunk), partyIds)
          : { data: [], error: null };
        if (cancelled) return;
        const partyNames = new Map<string, string>(((partiesResult.data || []) as any[]).map((party) => [party.id, `${party.name_ar || ""} ${party.name_en || ""}`.trim()]));
        const term = search.trim().toLowerCase();
        setRows(unlinkedHeads.map((head) => {
          const journalLines = allLines.filter((line) => line.journal_id === head.id);
          const cashLine = journalLines.find((line) => line.account_code === "1100") || journalLines[0];
          const partyLine = journalLines.find((line) => line.party_id);
          return {
            id: head.id,
            document_number: head.journal_number || "",
            document_date: String(head.journal_date || ""),
            document_type: side,
            party_id: partyLine ? partyLine.party_id : null,
            payment_method: "cash",
            cash_box_id: null,
            bank_account_id: null,
            currency_code: cashLine?.currency_code || "",
            exchange_rate: 1,
            amount: Number(cashLine ? (Number(cashLine.debit || 0) || Number(cashLine.credit || 0)) : 0),
            reference_number: null,
            notes: (originalNote(head.description) || "").replace(/^manager\s+(?:payment|receipt)\s*/i, "").trim(),
            status: "posted",
            journal_id: head.id,
            posted_at: null,
            production_order_id: null,
            subcontract_job_id: null,
            imported: true as const,
          };
        }).filter((row) => row.amount > 0 && (!term || [
          row.document_number,
          row.notes,
          row.party_id ? partyNames.get(row.party_id) || "" : "",
          row.document_date,
          row.document_date.split("-").reverse().join("/"),
          String(row.amount),
        ].some((value) => value.toLowerCase().includes(term)))));
      } catch { if (!cancelled) setRows([]); }
    })();
    return () => { cancelled = true; };
  }, [isActive, side, dateRange.from, dateRange.to, search, language]);

  return rows;
}
