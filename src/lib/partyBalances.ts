import { createClient } from "@supabase/supabase-js";
import { useEffect, useState } from "react";
import type { Database } from "./database.types";
import { fetchAllRows, getErpScope } from "./erp";
import { getOrLoadCached } from "./queryCache";
import { supabase } from "./supabase";
import { formatPartyBalance } from "./money";

/**
 * Unified party balances in the organization base currency.
 *
 * The sign convention mirrors the party statement (PartiesPage): debit is
 * positive, credit is negative. Posted documents contribute their line
 * totals and posted cash documents contribute their amounts, each converted
 * at the document exchange rate. Customers therefore show a positive
 * receivable balance and suppliers a negative (payable) balance.
 */
export type PartyBalanceScope = { organizationId: string; branchId: string; userId?: string };

/** +1 = debit movement, -1 = credit movement, 0 = not a balance movement. */
export function partyMovementSign(documentType: string, partyKind?: string | null): number {
  switch (documentType) {
    case "sales_invoice":
    case "sales":
      return 1;
    case "purchase_invoice":
    case "purchase":
      return -1;
    case "sales_return":
      return partyKind === "customer" ? -1 : 1;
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

export function partyBalanceLabel(balance: number | undefined, currency: string, arabic = false): string {
  return formatPartyBalance(balance, currency, arabic);
}

/** Loads the shared party-balance map for the current ERP scope (cached). */
export function usePartyBalances(): Map<string, number> {
  const [balances, setBalances] = useState<Map<string, number>>(new Map());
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
  }, []);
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
): Promise<Map<string, number>> {
  const key = `party-balances:${scope.userId || "scope"}:${scope.organizationId}:${scope.branchId}`;
  return getOrLoadCached<Map<string, number>>(key, async () => {
    const balances = new Map<string, number>();
    const add = (partyId: string | null | undefined, signedBaseAmount: number) => {
      if (!partyId || !Number.isFinite(signedBaseAmount)) return;
      balances.set(partyId, (balances.get(partyId) || 0) + signedBaseAmount);
    };

    const [partyResult, docResult, cashResult, salesReturnResult, purchaseReturnResult] = await Promise.all([
      fetchAllRows<{ id: string; party_kind: string }>(
        (client as any).from("parties").select("id,party_kind").eq("organization_id", scope.organizationId),
      ),
      fetchAllRows<{ id: string; party_id: string | null; document_type: string; exchange_rate: number | null; header_discount_amount: number | null }>(
        (client as any).from("documents")
          .select("id,party_id,document_type,exchange_rate,header_discount_amount")
          .eq("branch_id", scope.branchId)
          .eq("status", "posted")
          .not("party_id", "is", null),
      ),
      fetchAllRows<{ party_id: string | null; document_type: string; amount: number; exchange_rate: number | null }>(
        (client as any).from("cash_documents")
          .select("party_id,document_type,amount,exchange_rate")
          .eq("branch_id", scope.branchId)
          .eq("status", "posted")
          .not("party_id", "is", null),
      ),
      fetchAllRows<{ party_id: string | null; total_amount: number; exchange_rate: number | null }>(
        (client as any).from("sales_returns")
          .select("party_id,total_amount,exchange_rate")
          .eq("branch_id", scope.branchId)
          .eq("status", "posted")
          .not("party_id", "is", null),
      ),
      fetchAllRows<{ party_id: string | null; total_amount: number; exchange_rate: number | null }>(
        (client as any).from("purchase_returns")
          .select("party_id,total_amount,exchange_rate")
          .eq("branch_id", scope.branchId)
          .eq("status", "posted")
          .not("party_id", "is", null),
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
      const lineResult = await fetchAllRows<{ document_id: string; line_total: number }>(
        (client as any).from("document_lines").select("document_id,line_total").in("document_id", ids),
      );
      if (lineResult.error) throw lineResult.error;
      const totals = new Map<string, number>();
      for (const line of lineResult.data || []) totals.set(line.document_id, (totals.get(line.document_id) || 0) + Number(line.line_total || 0));
      for (const doc of documents) {
        const sign = partyMovementSign(doc.document_type, kindByParty.get(doc.party_id || ""));
        if (!sign) continue;
        add(doc.party_id, sign * Math.max(0, (totals.get(doc.id) || 0) - Number(doc.header_discount_amount || 0)) * rateOf(doc.exchange_rate));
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

    return balances;
  }, { force });
}
