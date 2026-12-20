import type { Database } from "./database.types";
import { supabase } from "./supabase";

type Functions = Database["public"]["Functions"];
type Result<T> = { data: T | null; error: unknown | null };
type Query<T> = PromiseLike<Result<T>> & { range: (from: number, to: number) => Query<T> };
type Period = { p_branch_id: string; p_from: string | null; p_to: string | null };
type StatementPeriod = { p_branch_id: string; p_start_date: string; p_end_date: string };
type Rows = Record<string, unknown>[];

function readRpc<T = Rows>(name: string, args: object): Query<T> {
  if (!supabase) throw new Error("Supabase is not configured.");
  const client = supabase as unknown as { rpc: (name: string, args: object) => Query<T> };
  return client.rpc(name, args);
}

/**
 * Read-only reporting queries. Callers retain control of pagination and caching.
 * A new query is created for each call, including each page of a report.
 */
export const financialReports = {
  reportTableDisplay: (args: { p_branch_id: string; p_kind: string; p_from: string | null; p_to: string | null; p_as_of: string;
    p_from_ts: string | null; p_to_ts: string | null; p_as_of_ts: string; p_currency: string; p_ids?: string[] | null; p_totals_only?: boolean }) =>
    readRpc("report_table_display", args),
  accountLedgerDisplay: (args: { p_branch_id: string; p_account_ref: string; p_from: string | null; p_to: string | null }) =>
    readRpc("report_account_ledger_display", args),
  workflowDisplay: (args: { p_branch_id: string; p_kind: string; p_from: string | null; p_to: string | null; p_as_of: string; p_currency: string }) =>
    readRpc("report_workflow_display", args),
  cashSettlementDisplay: (args: { p_branch_id: string; p_kind: string; p_from: string | null; p_to: string | null }) =>
    readRpc("report_cash_settlement_display", args),
  operationalDisplay: (args: { p_branch_id: string; p_kind: string; p_from: string | null; p_to: string | null }) =>
    readRpc("report_operational_finance_display", args),
  partyAging: (args: { p_branch_id: string; p_as_of: string }) => readRpc("report_party_aging_display", args),
  documentTotals: (args: Period & { p_document_type: string }) => readRpc("report_document_totals", args),
  returns: (args: Period) => readRpc("report_returns_rows", args),
  treasuryRows: (args: Period) => readRpc("report_treasury_rows", args),
  topParties: (args: Period & { p_document_type: string }) => readRpc("report_top_parties", args),
  topProducts: (args: Period) => readRpc("report_top_products", args),
  invoiceRemaining: (args: { p_branch_id: string; p_document_type: string; p_as_of: string }) =>
    readRpc("report_invoice_remaining", args),
  dailyCashFlow: (args: Period) => readRpc("report_daily_cash_flow", args),
  cashAccountFlow: (args: StatementPeriod) => readRpc("accounting_cash_account_flow", args),
  treasuryPickerDisplay: (args: { p_branch_id: string; p_invoice_ids?: string[]; p_open_only?: boolean; p_limit?: number; p_offset?: number }) =>
    readRpc("treasury_invoice_picker_display", args),
  treasuryDisplay: (branchId: string) => readRpc("dashboard_treasury_display", { p_branch_id: branchId }),
  treasuryStatementDisplay: (args: { p_branch_id: string; p_account_id: string; p_from: string | null; p_to: string | null }) =>
    readRpc("treasury_statement_display", args),
  accountingCashDisplay: (args: StatementPeriod) => readRpc("accounting_cash_flow_display", args),
  journalDisplay: (branchId: string, ids: string[]) => readRpc("accounting_journal_display", { p_branch_id: branchId, p_journal_ids: ids }),
  workspaceDisplay: (args: StatementPeriod & { p_statement_type: string }) => readRpc("accounting_workspace_display", args),
  costCenterDisplay: (args: StatementPeriod) => readRpc("accounting_cost_center_display", args),
  budgetDisplay: (budgetId: string) => readRpc("financial_budget_display", { p_budget_id: budgetId }),
  cashFlowDisplay: (args: StatementPeriod) => readRpc("report_cash_flow_display", args),
  invoiceAgingDisplay: (args: { p_branch_id: string; p_document_type: string; p_as_of: string }) =>
    readRpc("report_invoice_aging_display", args),
  statementDisplay: (args: { p_branch_id: string; p_start_date: string; p_end_date: string; p_statement_type: string }) =>
    readRpc("accounting_statement_display", args),
  financialStatement: (args: Functions["accounting_financial_statement"]["Args"]) =>
    readRpc<Functions["accounting_financial_statement"]["Returns"]>("accounting_financial_statement", args),
  cashFlowStatement: (args: Functions["accounting_cash_flow_statement"]["Args"]) =>
    readRpc<Functions["accounting_cash_flow_statement"]["Returns"]>("accounting_cash_flow_statement", args),
  costCenterStatement: (args: Functions["accounting_cost_center_statement"]["Args"]) =>
    readRpc<Functions["accounting_cost_center_statement"]["Returns"]>("accounting_cost_center_statement", args),
  journalTotals: (args: { p_branch_id: string; p_from_date: string | null; p_to_date: string | null }) =>
    readRpc("accounting_journal_totals", args),
  accountLedger: <T = Rows>(args: StatementPeriod & { p_account_id: string }) =>
    readRpc<T>("accounting_account_ledger", args),
  budgetActuals: <T = Rows>(budgetId: string) => readRpc<T>("financial_budget_vs_actual", { p_budget_id: budgetId }),
  treasuryBalances: (branchId: string) =>
    readRpc<Functions["get_treasury_balances"]["Returns"]>("get_treasury_balances", { p_branch_id: branchId }),
  treasuryStatement: (args: Period & { p_account_id: string }) =>
    readRpc("treasury_account_statement", args),
  accountBalanceBefore: (args: { p_branch_id: string; p_account_id: string; p_before_date: string }) =>
    readRpc<number>("account_balance_as_of", args),
  invoiceSettlements: (args: { p_branch_id: string; p_party_id?: string | null; p_invoice_ids?: string[] | null; p_open_only?: boolean; p_limit?: number | null; p_offset?: number }) =>
    readRpc("invoice_settlement_for_branch", args),
};
