import { getErpScope } from "./erp";
import { supabase } from "./supabase";

/** Returns the next short branch-scoped document number, e.g. SA-0001. */
export async function nextDocumentNumber(prefix: string): Promise<string> {
  if (!supabase) throw new Error("Database is not configured");
  const scope = await getErpScope();
  const { data, error } = await (supabase as any).rpc("next_document_number", {
    p_prefix: prefix,
    p_organization_id: scope.organizationId,
    p_branch_id: scope.branchId,
  });
  if (error) throw error;
  return String(data);
}
