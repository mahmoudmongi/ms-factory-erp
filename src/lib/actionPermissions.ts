import { useEffect, useState } from "react";
import { supabase } from "./supabase";
import { getErpScope } from "./erp";
import { getOrLoadCached } from "./queryCache";

export type ActionLevel = "none" | "read" | "write";
export type ActionLevels = Record<string, ActionLevel>;

const EMPTY: ActionLevels = {};

export function actionPermissionCacheKey(userId: string, organizationId: string, branchId: string) {
  return `action-permissions:${userId}:${organizationId}:${branchId}`;
}

export async function loadActionLevels(branchId: string): Promise<ActionLevels> {
  if (!supabase || !branchId) return EMPTY;
  const scope = await getErpScope();
  return getOrLoadCached(
    actionPermissionCacheKey(scope.userId, scope.organizationId, branchId),
    async () => {
      const { data, error } = await (supabase as any).rpc("get_my_permission_levels", { p_branch_id: branchId });
      if (error) throw error;
      const levels: ActionLevels = {};
      for (const row of (data ?? []) as { permission_code: string; level: ActionLevel }[]) levels[row.permission_code] = row.level;
      return levels;
    },
    { ttlMs: 120_000 }
  ).catch(() => EMPTY);
}

// A screen keeps its current behaviour while the levels are loading or if the call
// fails: the server is the real gate, this hook only greys out what it knows is denied.
export function useActionPermissions() {
  const [levels, setLevels] = useState<ActionLevels | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const scope = await getErpScope().catch(() => null);
      if (!scope || cancelled) return;
      const loaded = await loadActionLevels(scope.branchId);
      if (!cancelled) setLevels(loaded);
    })();
    return () => { cancelled = true; };
  }, []);

  const level = (code: string): ActionLevel => (levels ? levels[code] ?? "none" : "write");
  return {
    ready: levels !== null,
    level,
    can: (code: string) => level(code) === "write",
    canRead: (code: string) => level(code) !== "none"
  };
}
