import { type ErpScope } from "./erp";
import { getOrLoadCached } from "./queryCache";
import { supabase } from "./supabase";

type IndicatorRow = Record<string, unknown>;
type IndicatorResult = { data: IndicatorRow[] | null; error: unknown | null };
type RpcClient = {
  rpc: (name: string, args: Record<string, unknown>) => PromiseLike<IndicatorResult>;
};
type DateRange = { from: string; to: string };

/** Read-only dashboard services. Cache keys include the full operating scope. */
export function createFinancialIndicators(scope: ErpScope, force = false) {
  const prefix = `erp-dashboard:${scope.userId}:${scope.organizationId}:${scope.branchId}:`;
  const branch = { p_branch_id: scope.branchId };
  const dates = (range: DateRange) => ({
    ...branch, p_from_date: range.from || null, p_to_date: range.to || null,
  });
  function load(name: string, args: Record<string, unknown>, key: string) {
    return getOrLoadCached<IndicatorResult>(prefix + key, async () => {
      if (!supabase) throw new Error("Supabase is not configured.");
      const result = await (supabase as unknown as RpcClient).rpc(name, args);
      if (result.error) throw result.error;
      return result;
    }, { force, ttlMs: 120_000 });
  }
  return {
    coreDisplay: () => load("dashboard_core_display", branch, "core-display"),
    operationalDisplay: (range: DateRange, key: string) => load("dashboard_operational_display", dates(range), "operational-display:" + key),
    documentActivity: (range: DateRange, key: string) => load("dashboard_document_activity", dates(range), "document-activity:" + key),
    financeDisplay: (range: DateRange, key: string, rankings: boolean) => load("dashboard_finance_display", { ...dates(range), p_include_rankings: rankings }, "finance-display:" + key + ":" + rankings),
    receivablesDisplay: (asOf: string) => load("dashboard_receivables_display", { ...branch, p_as_of_date: asOf }, "receivables-display:" + asOf),
    treasuryDisplay: () => load("dashboard_treasury_display", branch, "treasury-display"),
    cashHistory: (to: string) => load("dashboard_cash_history", { ...branch, p_to_date: to }, "cash-history:" + to),
    recentDisplay: (ids: string[]) => load("dashboard_recent_document_display", { ...branch, p_document_ids: ids }, "recent-display:" + JSON.stringify(ids)),
    financeSummary: (range: DateRange, key: string) =>
      load("dashboard_finance_summary", dates(range), "finance-summary:" + key),
    productionSummary: (range: DateRange, key: string) =>
      load("dashboard_production_summary", dates(range), "production-summary:" + key),
    invoiceOutstanding: (asOf: string) =>
      load("dashboard_invoice_outstanding", { ...branch, p_as_of_date: asOf }, "invoice-outstanding:" + asOf),
    journalTotals: (range: DateRange, key: string) =>
      load("dashboard_journal_account_totals", dates(range), "journal-account-totals:" + key),
    treasuryBalances: () => load("get_treasury_balances", branch, "treasury-balances"),
    inventorySummary: () => load("dashboard_inventory_summary", branch, "inventory-summary"),
    stockMovements: (range: DateRange, key: string) =>
      load("dashboard_stock_movement_summary", dates(range), "stock-movement-summary:" + key),
    cashMonthly: (to: string, cash: string[], bank: string[]) => {
      const cashIds = [...cash].sort(), bankIds = [...bank].sort();
      return load("dashboard_cash_monthly", {
        ...branch, p_to_date: to, p_cash_account_ids: cashIds, p_bank_account_ids: bankIds,
      }, "cash-monthly:" + JSON.stringify([to, cashIds, bankIds]));
    },
    invoiceSettlements: (ids: string[]) => {
      const invoiceIds = [...new Set(ids)].sort();
      return load("invoice_settlement_for_branch", {
        ...branch, p_invoice_ids: invoiceIds,
      }, "settlements:" + JSON.stringify(invoiceIds));
    },
  };
}

