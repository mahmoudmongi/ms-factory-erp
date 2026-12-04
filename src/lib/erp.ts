import { supabase } from "./supabase";

export type ErpScope = { organizationId: string; branchId: string };

export async function getErpScope(): Promise<ErpScope> {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { data: organization, error: organizationError } = await supabase
    .from("organizations").select("id").limit(1).maybeSingle();
  if (organizationError) throw organizationError;
  if (!organization) throw new Error("No organization is available for this account.");

  const { data: branch, error: branchError } = await supabase
    .from("branches").select("id").eq("organization_id", organization.id)
    .eq("code", "MAIN").limit(1).maybeSingle();
  if (branchError) throw branchError;
  if (!branch) throw new Error("The main branch is not available to this account.");
  return { organizationId: organization.id, branchId: branch.id };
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
