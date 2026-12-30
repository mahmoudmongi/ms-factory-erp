import { createClient } from "@supabase/supabase-js";
import { useEffect, useState } from "react";
import type { Database } from "./database.types";
import { fetchAllRows, getErpScope } from "./erp";
import { getOrLoadCached, invalidateQueryCache } from "./queryCache";
import { useErpRealtimeRefresh } from "./realtime";
import { supabase } from "./supabase";
import { formatPartyBalance } from "./money";

/**
 * Party balances — single owner: the party settlement ledger.
 *
 * A balance is the signed sum of the posted journal lines that carry the party
 * on a settlement control account (1200 customers / 2100 suppliers), debit
 * positive. Every posting route (invoice, voucher, return, manual settlement,
 * discount) writes those lines, so the sum is exactly what the trial balance
 * shows for the party and exactly what the party statement lists row by row.
 *
 * Document headers are deliberately ignored: a receipt of 18,800 can settle
 * 28,000 through the control account (discount or split settlement) and a
 * payment of 10,100 can post 10,000 against the supplier plus 100 of bank fee.
 * Reading headers is what made the parties list disagree with the statement.
 *
 * Sign convention matches the statement: debit positive, so customers show a
 * positive receivable and suppliers a negative (payable) balance before the
 * display flip in money.ts.
 */
export type PartyBalanceScope = { organizationId: string; branchId: string; userId?: string };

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


export async function fetchPartyBalancesMap(
  scope: PartyBalanceScope,
  force = false,
  client: ReturnType<typeof createClient<Database>> = supabase as ReturnType<typeof createClient<Database>>,
  asOf?: string,
): Promise<Map<string, number>> {
  const key = `party-balances:${scope.userId || "scope"}:${scope.organizationId}:${scope.branchId}:${asOf || "all"}`;
  return getOrLoadCached<Map<string, number>>(key, async () => {
    // Preferred path: the party_balances RPC runs the same ledger sum in
    // PostgreSQL, so the parties list and the statement read one number.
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

    // Fallback for an environment where that migration has not been applied
    // yet: the identical aggregate, read straight from the ledger.
    const balances = new Map<string, number>();
    const result = await fetchAllRows<{ party_id: string; debit: number; credit: number; journal: any }>(
      (client as any).from("journal_lines")
        .select("party_id,debit,credit,journal:journals!journal_lines_journal_id_fkey(status,journal_date)")
        .in("account_code", ["1200", "2100"])
        .not("party_id", "is", null),
    );
    if (result.error) throw result.error;
    for (const line of result.data || []) {
      const journal = Array.isArray(line.journal) ? line.journal[0] : line.journal;
      if (!journal || journal.status !== "posted") continue;
      if (asOf && String(journal.journal_date || "") > asOf) continue;
      const current = balances.get(line.party_id) || 0;
      balances.set(line.party_id, current + Number(line.debit || 0) - Number(line.credit || 0));
    }
    return balances;
  // Short TTL and no stale serving: balances must reflect postings made
  // from any page as soon as they happen (see usePartyBalances realtime).
  }, { force, ttlMs: 60_000, staleMs: 0 });
}
