import { localDateString, type ErpScope } from "./erp";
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

/** Derive dashboard performance from the same posted journal totals used by accounting. */
export function summarizeJournalIndicators(
  rows: Array<Record<string, unknown>>, cashAccounts: Set<string>, language: "ar" | "en",
) {
  let revenue = 0, costs = 0, expenses = 0, cashIn = 0, cashOut = 0;
  const expenseTotals = new Map<string, { label: string; value: number }>();
  for (const row of rows) {
    const debit = Number(row.period_debit || 0), credit = Number(row.period_credit || 0);
    if (row.account_type === "revenue") revenue += credit - debit;
    else if (row.account_type === "cost_of_sales") costs += debit - credit;
    else if (row.account_type === "expense") {
      const value = debit - credit;
      expenses += value;
      const id = String(row.account_id);
      const current = expenseTotals.get(id) || {
        label: String((language === "ar" ? row.account_name_ar || row.account_name_en : row.account_name_en || row.account_name_ar) || "—"),
        value: 0,
      };
      current.value += value;
      expenseTotals.set(id, current);
    }
    if (cashAccounts.has(String(row.account_id))) { cashIn += debit; cashOut += credit; }
  }
  const ranked = [...expenseTotals.values()].filter(row => row.value !== 0).sort((a, b) => b.value - a.value);
  const expenseRows = [
    ...ranked.slice(0, 5),
    ...(ranked.length > 5 ? [{ label: language === "ar" ? "أخرى" : "Other", value: ranked.slice(5).reduce((sum, row) => sum + row.value, 0) }] : []),
  ];
  return { revenue, costs, expenses, net: revenue - costs - expenses, cashIn, cashOut, expenseRows };
}

/** Calculate due amounts and aging from the server's outstanding invoice rows. */
export function summarizeInvoiceAging(invoiceRows: Array<Record<string, unknown>>, asOf: string) {
  let receivables=0,payables=0,overdue=0,dueSoon=0,overdueCount=0,dueSoonCount=0,overdueSales=0,overdueSalesCount=0,overduePurchases=0,overduePurchasesCount=0;const agingTotals=[0,0,0,0,0];
  const dueSoonDate=(()=>{const d=new Date(asOf+"T00:00:00");d.setDate(d.getDate()+7);return localDateString(d);})();
  for(const doc of invoiceRows){
   const remaining=Number(doc.remaining||0),outstanding=remaining*Number(doc.exchange_rate||1);
   if(doc.document_type==="sales_invoice"){receivables+=outstanding;if(remaining>0.005&&doc.due_date){const agingDue=String(doc.due_date);const agingDays=Math.floor((new Date(asOf+"T12:00:00").getTime()-new Date(agingDue+"T12:00:00").getTime())/86400000);const agingBand=agingDays<=0?0:agingDays<=30?1:agingDays<=60?2:agingDays<=90?3:4;agingTotals[agingBand]+=outstanding;}}
   else payables+=outstanding;
   if(remaining>0.005&&doc.due_date){const dueDate=String(doc.due_date);if(dueDate<asOf){overdue+=outstanding;overdueCount++;if(doc.document_type==="sales_invoice"){overdueSales+=outstanding;overdueSalesCount++;}else{overduePurchases+=outstanding;overduePurchasesCount++;}}else if(dueDate<=dueSoonDate){dueSoon+=outstanding;dueSoonCount++;}}
  }

  return { receivables, payables, overdue, dueSoon, overdueCount, dueSoonCount, overdueSales, overdueSalesCount, overduePurchases, overduePurchasesCount, agingTotals };
}

export function financialPercentage(amount: number, total: number): number {
  return total ? (amount / total) * 100 : 0;
}
