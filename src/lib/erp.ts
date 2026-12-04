import { supabase } from "./supabase";

export type ErpScope = { organizationId: string; branchId: string };

/**
 * Resolve the operational scope from the authenticated user's branch grants.
 * Never assume that the organization or the MAIN branch is the user's scope.
 * Respect the UI's persisted branch selection only after validating it against
 * the authenticated user's grants; otherwise fall back to the first grant.
 */
export async function getErpScope(): Promise<ErpScope> {
  if (!supabase) throw new Error("Supabase is not configured.");

  const { data: userResult, error: userError } = await supabase.auth.getUser();
  if (userError) throw userError;
  const userId = userResult.user?.id;
  if (!userId) throw new Error("An authenticated user is required.");

  const { data: grants, error: grantsError } = await supabase
    .from("user_branch_access")
    .select("branch_id")
    .eq("user_id", userId)
    .order("branch_id");
  if (grantsError) throw grantsError;
  const preferredBranchId = localStorage.getItem("ms-factory-active-branch");
  const branchId = grants?.some(grant => grant.branch_id === preferredBranchId)
    ? preferredBranchId : grants?.[0]?.branch_id;
  if (!branchId) throw new Error("No branch is assigned to this account.");

  const { data: branch, error: branchError } = await supabase
    .from("branches")
    .select("id,organization_id,is_active")
    .eq("id", branchId)
    .maybeSingle();
  if (branchError) throw branchError;
  if (!branch?.is_active) throw new Error("The assigned branch is unavailable or inactive.");

  return { organizationId: branch.organization_id, branchId: branch.id };
}

export function getDatabaseError(error: unknown, language: "ar" | "en"): string {
  const message = error instanceof Error ? error.message : "";
  if (/duplicate key|unique constraint/i.test(message)) {
    return language === "ar" ? "الكود مستخدم بالفعل. اختر كوداً آخر." : "This code is already in use. Choose another one.";
  }
  if (/row-level security|permission denied|not allowed/i.test(message)) {
    return language === "ar" ? "ليس لديك صلاحية لتنفيذ هذه العملية." : "You do not have permission to perform this action.";
  }
  return message || (language === "ar" ? "حدث خطأ غير متوقع. حاول مرة أخرى." : "An unexpected error occurred. Please try again.");
}

/** Format a date in the user's local timezone for date-only ERP documents. */
export function localDateString(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/** Convert a local calendar date to an ISO timestamp at the start/end of that local day. */
export function localDateBoundaryIso(dateText: string, endOfDay = false): string {
  const [year, month, day] = dateText.split("-").map(Number);
  const date = new Date(year, month - 1, day, endOfDay ? 23 : 0, endOfDay ? 59 : 0, endOfDay ? 59 : 0, endOfDay ? 999 : 0);
  return date.toISOString();
}
