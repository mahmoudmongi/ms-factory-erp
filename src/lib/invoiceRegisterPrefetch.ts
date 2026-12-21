import type { ErpScope } from "./erp";
import { getOrLoadCached } from "./queryCache";
import { supabase } from "./supabase";

// Keep identical to the register select in SalesInvoicePage/PurchaseInvoicePage.
const REGISTER_FIELDS="document_id,document_number,document_date,status,party_id,party_code,party_name_ar,party_name_en,currency_code,due_date,notes,warehouse_id,warehouse_name_ar,warehouse_name_en,journal_id,header_discount_amount,invoice_total,paid_amount,returned_amount,outstanding_amount,payment_status";
export const INVOICE_REGISTER_CACHE_TTL_MS=5*60*1000;

function connectionAllowsPreload(): boolean {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return false;
  const conn = (navigator as { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  if (!conn) return true;
  if (conn.saveData) return false;
  return !conn.effectiveType || !["slow-2g", "2g", "3g"].includes(conn.effectiveType);
}

/**
 * Warm the first unfiltered register page with the exact key/shape the page
 * reads, so the five-second RLS view is paid before the user opens the screen.
 */
export function prefetchInvoiceRegister(scope: ErpScope, documentType: "sales_invoice" | "purchase_invoice"): Promise<void> {
  if (!supabase || !connectionAllowsPreload()) return Promise.resolve();
  const prefix = documentType === "sales_invoice" ? "erp-sales-operational" : "erp-purchase-operational";
  const language = localStorage.getItem("ms-factory-language") || "ar";
  const filterKey = JSON.stringify({page:0,search:"",status:"all",party:"",currency:"",warehouse:"",min:"",max:"",from:"",to:"",sort:"date",direction:"desc",language});
  const key = `${prefix}:${scope.userId}:${scope.organizationId}:${scope.branchId}:register:${filterKey}`;
  return getOrLoadCached(key, async () => {
    const rpc = await (supabase as any).rpc("invoice_register_page", {
      p_branch_id: scope.branchId,
      p_document_type: documentType,
      p_limit: 50,
      p_offset: 0,
    });
    if (!rpc.error) return rpc;
    const result = await (supabase as any)
      .from("invoice_register")
      .select(REGISTER_FIELDS)
      .eq("branch_id", scope.branchId)
      .eq("document_type", documentType)
      .order("document_date", { ascending: false, nullsFirst: false })
      .order("document_id", { ascending: true })
      .range(0, 49);
    if (result.error) throw result.error;
    return result;
  }, { ttlMs: INVOICE_REGISTER_CACHE_TTL_MS }).then(() => undefined).catch(() => undefined);
}
