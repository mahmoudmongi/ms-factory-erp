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
  // Supabase/PostgREST errors are plain objects in many cases, not Error instances.
  // Read message/details/hint/code so the UI never hides the actual database failure.
  const value = error && typeof error === "object" ? error as Record<string, unknown> : {};
  const message = String(value.message ?? (error instanceof Error ? error.message : "") ?? "").trim();
  const details = String(value.details ?? "").trim();
  const hint = String(value.hint ?? "").trim();
  const code = String(value.code ?? "").trim();
  const diagnostic = [message, details, hint].filter(Boolean).join(" · ");
  if (/journal date must belong to exactly one open financial period|exactly one open financial period/i.test(diagnostic)) {
    return language === "ar"
      ? "تعذر ترحيل القيد لأن تاريخ القيد لا يقع داخل فترة مالية مفتوحة واحدة فقط. افتح شاشة الحسابات العامة ← الفترات المالية، وتأكد من وجود فترة مفتوحة تشمل تاريخ العملية بالكامل، ومن عدم وجود فترة مفتوحة أخرى متداخلة. تاريخ القيد: راجع التاريخ المحدد في المستند. لم يتم ترحيل العملية."
      : "The journal date is not covered by exactly one open financial period. Open General Ledger → Financial Periods and ensure exactly one open period covers the transaction date. The transaction was not posted.";
  }
  if (code === "23514" && /journal is not balanced|debit.*credit|balanced/i.test(diagnostic)) {
    return language === "ar"
      ? "القيد غير متوازن: إجمالي المدين لا يساوي إجمالي الدائن. راجع سطور القيد والمبالغ والحسابات قبل الترحيل."
      : "The journal is not balanced. Review debit and credit lines before posting.";
  }
  if (code === "23514" && /account.*invalid|non-posting account/i.test(diagnostic)) {
    return language === "ar"
      ? "أحد الحسابات المستخدمة غير نشط أو لا يقبل الترحيل. افتح دليل الحسابات، وراجع الحساب المحدد وتأكد من تفعيله والسماح بالترحيل."
      : "A journal account is inactive or does not allow posting. Review the selected account in the chart of accounts.";
  }
  if (/duplicate key|unique constraint|already exists/i.test(diagnostic)) {
    return language === "ar" ? "هذه البيانات مسجلة بالفعل. راجع الكود أو رقم المستند وحاول مرة أخرى." : "This record already exists. Check the code or document number and try again.";
  }
  if (/row-level security|permission denied|not allowed|insufficient privilege/i.test(diagnostic) || code === "42501") {
    return language === "ar" ? "ليس لديك صلاحية لتنفيذ هذه العملية. راجع صلاحيات المستخدم والفرع." : "You do not have permission to perform this action. Check the user's role and branch access.";
  }
  if (/financial period.*(closed|open)|no open financial period|period is not open/i.test(diagnostic)) {
    return language === "ar" ? "لا توجد فترة مالية مفتوحة تغطي تاريخ الفاتورة. افتح فترة التشغيل الصحيحة من شاشة الفترات المالية أولاً." : "No open financial period covers the invoice date. Open the correct operating period first.";
  }
  if (/account.*(inactive|not found|does not allow posting)|chart of accounts/i.test(diagnostic)) {
    return language === "ar" ? "تعذر الترحيل بسبب إعدادات دليل الحسابات. راجع ربط حسابات المخزون والموردين والمصروفات." : "Posting failed because of chart-of-accounts configuration. Review inventory, supplier and expense account mappings.";
  }
  if (/stock|inventory|quantity.*(available|insufficient)|negative/i.test(diagnostic)) {
    return language === "ar" ? "تعذر إتمام العملية بسبب رصيد المخزون أو كمية الصنف. راجع المخزن والكمية المتاحة." : "The operation failed because of stock availability or item quantity. Check the selected warehouse and available quantity.";
  }
  if (language === "ar") {
    if (message) return "تعذر تنفيذ العملية: " + message + (details && details !== message ? " — " + details : "") + (code ? " (كود: " + code + ")" : "");
    return "حدث خطأ غير محدد من قاعدة البيانات. أعد المحاولة، وإذا تكرر أرسل تفاصيل الخطأ إلى الدعم.";
  }
  return diagnostic || (code ? "Database error (" + code + ")." : "An unexpected database error occurred. Please try again.");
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
