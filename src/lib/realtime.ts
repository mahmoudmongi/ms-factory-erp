import { useEffect, useRef } from "react";

export type ErpRealtimeChange = {
  branchId: string;
  table: string;
  eventType: string;
  receivedAt: string;
  /** All tables touched by the coalesced realtime batch (table is the first one). */
  tables?: string[];
  /** Row identifiers per table from the realtime payload, when the server sent them. */
  recordIds?: Record<string, string[]>;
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

// Burst control: one server-side transaction touching N tables produces N
// realtime payloads. Buffer them for a short window and publish a single
// coalesced event carrying every touched table and changed row id so each
// mounted module refreshes once per burst instead of once per table.
const REALTIME_BATCH_WINDOW_MS = 80;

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
  let pendingTables: string[] = [];
  let pendingRecordIds: Record<string, string[]> = {};
  let pendingEventType = "CHANGE";
  let batchTimer: ReturnType<typeof setTimeout> | undefined;
  const flushBatch = () => {
    batchTimer = undefined;
    if (!pendingTables.length) return;
    const tables = pendingTables;
    const recordIds = pendingRecordIds;
    const eventType = pendingEventType;
    pendingTables = [];
    pendingRecordIds = {};
    pendingEventType = "CHANGE";
    publishErpRealtimeChange({
      branchId,
      table: tables.length === 1 ? tables[0] : "*",
      tables,
      recordIds,
      eventType,
      receivedAt: new Date().toISOString(),
    });
  };
  const queueChange = (table: string, eventType: string, id?: string) => {
    if (!pendingTables.includes(table)) pendingTables.push(table);
    if (id) {
      const ids = pendingRecordIds[table] || (pendingRecordIds[table] = []);
      if (!ids.includes(id) && ids.length < 100) ids.push(id);
    }
    if (eventType !== "CHANGE") pendingEventType = eventType;
    if (batchTimer) clearTimeout(batchTimer);
    batchTimer = setTimeout(flushBatch, REALTIME_BATCH_WINDOW_MS);
  };
  for (const table of branchScopedTables) {
    channel.on(
      "postgres_changes",
      { event: "*", schema: "public", table, filter: `branch_id=eq.${branchId}` },
      (payload: { eventType?: string; new?: { id?: string }; old?: { id?: string } }) => {
        queueChange(table, payload.eventType || "CHANGE", payload.new?.id || payload.old?.id);
      },
    );
  }

  channel.subscribe((status: string, error?: unknown) => {
    onStatus?.(status, error);
    if (status === "SUBSCRIBED") {
      if (hasConnected) {
        if (batchTimer) { clearTimeout(batchTimer); batchTimer = undefined; }
        pendingTables = [];
        pendingRecordIds = {};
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
    if (batchTimer) clearTimeout(batchTimer);
    batchTimer = undefined;
    void client.removeChannel(channel);
  };
}

/**
 * Refresh only the data owned by the mounted module; never reload the browser or app shell.
 * When the owning workspace is hidden (inactive tab) or the browser tab is hidden, the
 * refresh is deferred: workspaces stay mounted (keep-alive), so reloading every hidden
 * workspace on each colleague's posting wasted network/CPU in the background. A single
 * coalesced refresh runs as soon as the workspace (or browser tab) becomes visible again.
 *
 * Storm control: bursts are debounced (180ms), bounded by a max wait (700ms) so a
 * continuous stream cannot starve the refresh, and spaced by a minimum interval
 * (500ms) so overlapping bursts from one posting coalesce into one module reload.
 * The refresh callback receives the coalesced change batch (tables + record ids).
 */
export function useErpRealtimeRefresh(
  refresh: (changes?: ErpRealtimeChange[]) => void | Promise<void>,
  relevantTables?: readonly string[],
  isActive = true,
) {
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  const activeRef = useRef(isActive);
  activeRef.current = isActive;
  const pendingRef = useRef(false);
  const changesRef = useRef<ErpRealtimeChange[]>([]);

  const relevantKey = relevantTables?.join("|") ?? "*";

  const runRefresh = () => {
    const changes = changesRef.current;
    changesRef.current = [];
    void refreshRef.current(changes);
  };

  // Becoming visible again flushes exactly one coalesced refresh for changes
  // that arrived while this workspace was hidden.
  useEffect(() => {
    if (!isActive || document.hidden || !pendingRef.current) return;
    pendingRef.current = false;
    runRefresh();
  }, [isActive]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let burstStartedAt = 0;
    let lastRunAt = 0;
    const allowed = relevantKey === "*" ? null : new Set(relevantKey.split("|"));
    const flushPending = () => {
      if (!pendingRef.current || !activeRef.current || document.hidden) return;
      pendingRef.current = false;
      runRefresh();
    };
    const matchesRelevant = (detail: ErpRealtimeChange) => {
      if (!allowed) return true;
      if (detail.table === "*" || detail.eventType === "SYNC") return true;
      const tables = detail.tables?.length ? detail.tables : [detail.table];
      return tables.some((table) => allowed.has(table));
    };
    const scheduleRefresh = () => {
      const now = Date.now();
      if (!burstStartedAt) burstStartedAt = now;
      const maxWaitLeft = Math.max(0, 700 - (now - burstStartedAt));
      const baseDelay = Math.min(180, maxWaitLeft);
      const sinceLastRun = now - lastRunAt;
      const minIntervalLeft = Math.max(0, 500 - sinceLastRun);
      const delay = Math.max(baseDelay, minIntervalLeft);
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = undefined;
        burstStartedAt = 0;
        // The workspace may have been hidden during the debounce window.
        if (!activeRef.current || document.hidden) {
          pendingRef.current = true;
          return;
        }
        lastRunAt = Date.now();
        runRefresh();
      }, delay);
    };
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<ErpRealtimeChange>).detail;
      if (!detail || detail.branchId !== localStorage.getItem("ms-factory-active-branch")) return;
      if (!matchesRelevant(detail)) return;
      if (changesRef.current.length < 100) changesRef.current.push(detail);
      if (!activeRef.current || document.hidden) {
        pendingRef.current = true;
        return;
      }
      scheduleRefresh();
    };
    const onVisibilityChange = () => {
      if (!document.hidden) flushPending();
    };

    window.addEventListener("ms-erp-data-changed", handler);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("ms-erp-data-changed", handler);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      if (timer) clearTimeout(timer);
    };
  }, [relevantKey]);
}
