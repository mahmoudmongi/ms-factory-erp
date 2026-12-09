import { useEffect, useRef } from "react";

export type ErpRealtimeChange = {
  branchId: string;
  table: string;
  eventType: string;
  receivedAt: string;
};

const branchScopedTables = [
  "documents",
  "stock_movements",
  "journals",
  "cash_documents",
  "cash_transfers",
  "sales_deliveries",
  "purchase_receipts",
  "sales_returns",
  "purchase_returns",
  "stock_counts",
  "stock_transfers",
  "production_orders",
  "subcontract_jobs",
  "quality_inspections",
  "production_rework_orders",
  "quality_rework_material_transactions",
  "production_cost_entries",
  "subcontract_job_costs",
  "cash_boxes",
  "warehouses",
  "bank_accounts",
  "treasury_opening_balances",
  "cost_centers",
  "hr_attendance",
  "hr_attendance_penalty_policies",
  "hr_departments",
  "hr_employee_advances",
  "hr_employees",
  "hr_leave_requests",
  "hr_payroll_disbursements",
  "hr_payroll_journals",
  "hr_payroll_periods",
  "hr_positions",
  "hr_shifts",
  "approval_requests",
] as const;

export function publishErpRealtimeChange(change: ErpRealtimeChange) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<ErpRealtimeChange>("ms-erp-data-changed", { detail: change }));
}

export function subscribeToBranchRealtime(
  client: any,
  branchId: string,
  onStatus?: (status: string, error?: unknown) => void,
) {
  if (!client || !branchId) return () => undefined;

  const channel = client.channel(`ms-erp-branch:${branchId}`);
  let hasConnected = false;
  for (const table of branchScopedTables) {
    channel.on(
      "postgres_changes",
      { event: "*", schema: "public", table, filter: `branch_id=eq.${branchId}` },
      (payload: { eventType?: string }) => {
        publishErpRealtimeChange({
          branchId,
          table,
          eventType: payload.eventType || "CHANGE",
          receivedAt: new Date().toISOString(),
        });
      },
    );
  }

  channel.subscribe((status: string, error?: unknown) => {
    onStatus?.(status, error);
    if (status === "SUBSCRIBED") {
      if (hasConnected) {
        publishErpRealtimeChange({
          branchId,
          table: "*",
          eventType: "SYNC",
          receivedAt: new Date().toISOString(),
        });
      }
      hasConnected = true;
    } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
      hasConnected = false;
    }
  });

  return () => {
    void client.removeChannel(channel);
  };
}

/** Refresh only the data owned by the mounted module; never reload the browser or app shell. */
export function useErpRealtimeRefresh(
  refresh: () => void | Promise<void>,
  relevantTables?: readonly string[],
) {
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;

  const relevantKey = relevantTables?.join("|") ?? "*";

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const allowed = relevantKey === "*" ? null : new Set(relevantKey.split("|"));
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<ErpRealtimeChange>).detail;
      if (!detail || detail.branchId !== localStorage.getItem("ms-factory-active-branch")) return;
      if (allowed && detail.table !== "*" && !allowed.has(detail.table)) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        void refreshRef.current();
      }, 180);
    };

    window.addEventListener("ms-erp-data-changed", handler);
    return () => {
      window.removeEventListener("ms-erp-data-changed", handler);
      if (timer) clearTimeout(timer);
    };
  }, [relevantKey]);
}
