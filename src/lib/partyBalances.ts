import { createClient } from "@supabase/supabase-js";
import { useEffect, useState } from "react";
import type { Database } from "./database.types";
import { fetchAllRows, fetchRowsInChunks, getErpScope } from "./erp";
import { getOrLoadCached, invalidateQueryCache } from "./queryCache";
import { useErpRealtimeRefresh } from "./realtime";
import { supabase } from "./supabase";
import { formatPartyBalance } from "./money";

/**
 * Unified party balances in the organization base currency.
 *
 * One ledger principle for every party balance (the same way item balances
 * sum every stock movement): the balance is the signed sum of ALL posted
 * movements of the party across the organization — posted sales/purchase
 * invoices (net of the header discount), posted cash documents (receipts,
 * payments and cash refunds of returns) and posted sales/purchase returns,
 * each converted at its exchange rate. Example for a customer: sales
 * invoice 1,000 -> balance 1,000; receipt voucher 200 -> 800; sales return
 * 100 -> 700. Suppliers mirror it (purchase invoice -, payment +,
 * purchase return + in raw debit-positive terms).
 *
 * Manual journal lines carrying an explicit party attribution
 * (journal_lines.party_id, the Manager.io way) on the 1200/2100 control
 * accounts count too, with their raw debit-positive sign — the amounts are
 * already in base currency. Settlements, discounts and account settlements
 * recorded as journals rather than cash documents therefore land in the
 * balance. Journals already linked to an invoice, cash document or return
 * are excluded so nothing counts twice.
 *
 * The sign convention mirrors the party statement (PartiesPage): debit is
 * positive, credit is negative. Customers therefore show a positive
 * receivable balance and suppliers a negative (payable) balance before
 * display flipping by party nature (see partyDisplayBalance in money.ts).
 */
export type PartyBalanceScope = { organizationId: string; branchId: string; userId?: string };

/** +1 = debit movement, -1 = credit movement, 0 = not a balance movement. */
export function partyMovementSign(documentType: string, _partyKind?: string | null): number {
  // _partyKind kept for API compatibility; no sign depends on it any more.
  switch (documentType) {
    case "sales_invoice":
    case "sales":
      return 1;
    case "purchase_invoice":
    case "purchase":
      return -1;
    case "sales_return":
      // A sales return always credits the customer control account (1200),
      // whatever the party kind: it reduces what the customer owes us.
      return -1;
    case "purchase_return":
      return 1;
    case "payment":
    case "customer_refund":
      return 1;
    case "receipt":
    case "supplier_refund":
      return -1;
    default:
      return 0;
  }
}

export function partyBalanceLabel(balance: number | undefined, currency: string, arabic = false, partyKind?: string | null): string {
  return formatPartyBalance(balance, currency, arabic, partyKind);
}

/** Drop every cached party-balance map so the next read reloads fresh. */
export function invalidatePartyBalances(): void {
  invalidateQueryCache("party-balances:");
}

/** Loads the shared party-balance map for the current ERP scope (cached). */
export function usePartyBalances(isActive = true): Map<string, number> {
  const [balances, setBalances] = useState<Map<string, number>>(new Map());
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const scope = await getErpScope();
        const map = await fetchPartyBalancesMap({ organizationId: scope.organizationId, branchId: scope.branchId, userId: scope.userId });
        if (active) setBalances(map);
      } catch { /* balance badges are decorative; the selector still works without them */ }
    })();
    return () => { active = false; };
  }, [version]);
  // Balances change whenever a document, voucher or return is posted —
  // including from other pages — so reload on the same realtime feed the
  // other modules use instead of serving a stale cached map.
  useErpRealtimeRefresh(() => {
    invalidatePartyBalances();
    setVersion((v) => v + 1);
  }, ["documents", "cash_documents", "sales_returns", "purchase_returns", "journals", "journal_lines"], isActive);
  return balances;
}

function rateOf(value: unknown): number {
  const rate = Number(value ?? 1);
  return Number.isFinite(rate) && rate > 0 ? rate : 1;
}

export async function fetchPartyBalancesMap(
  scope: PartyBalanceScope,
  force = false,
  client: ReturnType<typeof createClient<Database>> = supabase as ReturnType<typeof createClient<Database>>,
  asOf?: string,
): Promise<Map<string, number>> {
  const key = `party-balances:${scope.userId || "scope"}:${scope.organizationId}:${scope.branchId}:${asOf || "all"}`;
  return getOrLoadCached<Map<string, number>>(key, async () => {
    // Preferred path: the party_balances RPC aggregates the same ledger
    // semantics in PostgreSQL. Fall back to the client aggregation below only
    // when the migration has not been applied yet (missing function), so a
    // preview deployed before QA stays functional instead of blank.
    const rpcResult = await (client as any).rpc("party_balances", {
      p_organization_id: scope.organizationId,
      p_as_of_date: asOf || null,
    });
    if (!rpcResult.error) {
      return new Map<string, number>((rpcResult.data || []).map((row: any) => [row.party_id, Number(row.balance || 0)]));
    }
    const rpcError = rpcResult.error;
    const missingFunction = rpcError.code === "42883" || rpcError.code === "PGRST202" || /party_balances|Could not find the function/i.test(rpcError.message || "");
    if (!missingFunction) throw rpcError;

    const balances = new Map<string, number>();
    const add = (partyId: string | null | undefined, signedBaseAmount: number) => {
      if (!partyId || !Number.isFinite(signedBaseAmount)) return;
      balances.set(partyId, (balances.get(partyId) || 0) + signedBaseAmount);
    };

    // Optional as-of cutoff (inclusive) keeps historical snapshots honest:
    // a balance "through" a date sums only movements dated on/before it.
    const docQuery = (client as any).from("documents")
      .select("id,party_id,document_type,exchange_rate,header_discount_amount,tax_amount")
      .eq("organization_id", scope.organizationId)
      .eq("status", "posted")
      .not("party_id", "is", null);
    const cashQuery = (client as any).from("cash_documents")
      .select("party_id,document_type,amount,exchange_rate")
      .eq("organization_id", scope.organizationId)
      .eq("status", "posted")
      .not("party_id", "is", null);
    const salesReturnQuery = (client as any).from("sales_returns")
      .select("party_id,total_amount,exchange_rate")
      .eq("organization_id", scope.organizationId)
      .eq("status", "posted")
      .not("party_id", "is", null);
    const purchaseReturnQuery = (client as any).from("purchase_returns")
      .select("party_id,total_amount,exchange_rate")
      .eq("organization_id", scope.organizationId)
      .eq("status", "posted")
      .not("party_id", "is", null);
    const [partyResult, docResult, cashResult, salesReturnResult, purchaseReturnResult] = await Promise.all([
      fetchAllRows<{ id: string; party_kind: string }>(
        (client as any).from("parties").select("id,party_kind").eq("organization_id", scope.organizationId),
      ),
      fetchAllRows<{ id: string; party_id: string | null; document_type: string; exchange_rate: number | null; header_discount_amount: number | null; tax_amount: number | null }>(
        asOf ? docQuery.lte("document_date", asOf) : docQuery,
      ),
      fetchAllRows<{ party_id: string | null; document_type: string; amount: number; exchange_rate: number | null }>(
        asOf ? cashQuery.lte("document_date", asOf) : cashQuery,
      ),
      fetchAllRows<{ party_id: string | null; total_amount: number; exchange_rate: number | null }>(
        asOf ? salesReturnQuery.lte("return_date", asOf) : salesReturnQuery,
      ),
      fetchAllRows<{ party_id: string | null; total_amount: number; exchange_rate: number | null }>(
        asOf ? purchaseReturnQuery.lte("return_date", asOf) : purchaseReturnQuery,
      ),
    ]);
    if (partyResult.error) throw partyResult.error;
    if (docResult.error) throw docResult.error;
    if (cashResult.error) throw cashResult.error;
    if (salesReturnResult.error) throw salesReturnResult.error;
    if (purchaseReturnResult.error) throw purchaseReturnResult.error;

    const kindByParty = new Map((partyResult.data || []).map((p) => [p.id, p.party_kind]));
    const documents = docResult.data || [];

    if (documents.length) {
      const ids = documents.map((d) => d.id);
      const lineResult = await fetchRowsInChunks<{ document_id: string; line_total: number }>((chunk) => (client as any).from("document_lines").select("document_id,line_total").in("document_id", chunk), ids);
      if (lineResult.error) throw lineResult.error;
      const totals = new Map<string, number>();
      for (const line of lineResult.data || []) totals.set(line.document_id, (totals.get(line.document_id) || 0) + Number(line.line_total || 0));
      // Manager-imported invoices carry the amount only in their journal, so an
      // invoice without lines falls back to its 1200/2100 control amount.
      const docJournal = new Map<string, string>();
      for (const table of ["sales_invoices", "purchase_invoices"]) {
        const rows = await fetchRowsInChunks<{ document_id: string; journal_id: string | null }>((chunk) => (client as any).from(table).select("document_id,journal_id").in("document_id", chunk).not("journal_id", "is", null), ids);
        if (rows.error) throw rows.error;
        for (const row of rows.data || []) if (row.journal_id) docJournal.set(row.document_id, row.journal_id);
      }
      const journalControl = new Map<string, number>();
      const journalIds = [...new Set(docJournal.values())];
      if (journalIds.length) {
        const rows = await fetchRowsInChunks<{ journal_id: string; debit: number; credit: number }>((chunk) => (client as any).from("journal_lines").select("journal_id,debit,credit").in("journal_id", chunk).in("account_code", ["1200", "2100"]), journalIds);
        if (rows.error) throw rows.error;
        for (const line of rows.data || []) journalControl.set(line.journal_id, (journalControl.get(line.journal_id) || 0) + Number(line.debit || 0) - Number(line.credit || 0));
      }
      for (const doc of documents) {
        const sign = partyMovementSign(doc.document_type, kindByParty.get(doc.party_id || ""));
        if (!sign) continue;
        const lineTotal = totals.get(doc.id);
        const gross = lineTotal === undefined
          ? Math.abs(journalControl.get(docJournal.get(doc.id) || "") || 0)
          : Math.max(0, lineTotal - Number(doc.header_discount_amount || 0) + Number(doc.tax_amount || 0));
        add(doc.party_id, sign * gross * rateOf(doc.exchange_rate));
      }
    }

    for (const cash of cashResult.data || []) {
      const sign = partyMovementSign(cash.document_type, kindByParty.get(cash.party_id || ""));
      if (!sign) continue;
      add(cash.party_id, sign * Number(cash.amount || 0) * rateOf(cash.exchange_rate));
    }

    // Posted returns live in their own tables (sales_returns/purchase_returns)
    // and post to the same control accounts (1200/2100), so they must count
    // in the balance with the same sign rules as the statement.
    for (const ret of salesReturnResult.data || []) {
      const sign = partyMovementSign("sales_return", kindByParty.get(ret.party_id || ""));
      if (!sign) continue;
      add(ret.party_id, sign * Number(ret.total_amount || 0) * rateOf(ret.exchange_rate));
    }
    for (const ret of purchaseReturnResult.data || []) {
      const sign = partyMovementSign("purchase_return", kindByParty.get(ret.party_id || ""));
      if (!sign) continue;
      add(ret.party_id, sign * Number(ret.total_amount || 0) * rateOf(ret.exchange_rate));
    }

    // Manual journals attributed per line (journal_lines.party_id) on the
    // 1200/2100 control accounts: settlements, discounts and account
    // settlements recorded as journals belong in the party balance with
    // their raw debit-positive sign (already base currency). Journals
    // linked to a source document are already represented by that document,
    // so they are excluded to avoid double counting.
    const journalQuery = (client as any).from("journals")
      .select("id,journal_date")
      .eq("organization_id", scope.organizationId)
      .eq("status", "posted");
    const [journalResult, attributedResult, linkedSalesInvoices, linkedPurchaseInvoices, linkedCashDocuments, linkedSalesReturns, linkedPurchaseReturns] = await Promise.all([
      fetchAllRows<{ id: string; journal_date: string }>(asOf ? journalQuery.lte("journal_date", asOf) : journalQuery),
      fetchAllRows<{ journal_id: string; party_id: string | null; debit: number; credit: number }>(
        (client as any).from("journal_lines").select("journal_id,party_id,debit,credit").in("account_code", ["1200", "2100"]).not("party_id", "is", null),
      ),
      fetchAllRows<{ journal_id: string | null }>((client as any).from("sales_invoices").select("journal_id").not("journal_id", "is", null)),
      fetchAllRows<{ journal_id: string | null }>((client as any).from("purchase_invoices").select("journal_id").not("journal_id", "is", null)),
      fetchAllRows<{ journal_id: string | null }>((client as any).from("cash_documents").select("journal_id").eq("organization_id", scope.organizationId).not("journal_id", "is", null)),
      fetchAllRows<{ journal_id: string | null }>((client as any).from("sales_returns").select("journal_id").eq("organization_id", scope.organizationId).not("journal_id", "is", null)),
      fetchAllRows<{ journal_id: string | null }>((client as any).from("purchase_returns").select("journal_id").eq("organization_id", scope.organizationId).not("journal_id", "is", null)),
    ]);
    if (journalResult.error) throw journalResult.error;
    if (attributedResult.error) throw attributedResult.error;
    const postedJournals = new Set((journalResult.data || []).map((j) => j.id));
    const linkedJournals = new Set<string>();
    for (const linked of [linkedSalesInvoices, linkedPurchaseInvoices, linkedCashDocuments, linkedSalesReturns, linkedPurchaseReturns]) {
      if (linked.error) throw linked.error;
      for (const row of linked.data || []) if (row.journal_id) linkedJournals.add(row.journal_id);
    }
    for (const line of attributedResult.data || []) {
      if (!postedJournals.has(line.journal_id) || linkedJournals.has(line.journal_id)) continue;
      add(line.party_id, Number(line.debit || 0) - Number(line.credit || 0));
    }

    return balances;
  // Short TTL and no stale serving: balances must reflect postings made
  // from any page as soon as they happen (see usePartyBalances realtime).
  }, { force, ttlMs: 60_000, staleMs: 0 });
}
