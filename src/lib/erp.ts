import { supabase } from "./supabase";

export type ErpScope = { organizationId: string; branchId: string; userId: string };

/**
 * Resolve the operational scope from the authenticated user's branch grants.
 * Never assume that the organization or the MAIN branch is the user's scope.
 * Respect the UI's persisted branch selection only after validating it against
 * the authenticated user's grants; otherwise fall back to the first grant.
 *
 * The user id comes from the LOCAL session (supabase.auth.getSession) — never
 * the server-validated user lookup, which is a network round-trip on every
 * call — and the resolved scope is cached in memory per user + preferred
 * branch. Every module load used to repeat that lookup + the grants query
 * (3 sequential requests, dozens of times per login). RLS still enforces
 * access server-side on every request; this cache only avoids re-deriving
 * which branch the signed-in user already operates on. It is cleared on
 * sign-in/sign-out (see App.tsx) and re-derives instantly when the persisted
 * branch selection changes.
 */
let scopeCache: { key: string; promise: Promise<ErpScope> } | null = null;

export function clearErpScopeCache(): void {
  scopeCache = null;
}

/**
 * Seed the cache with a scope the caller already validated (App.tsx fetches
 * the user's active branches while checking module access). Without this,
 * the first workspace load repeats grants + branch lookups that the login
 * flow just performed — two sequential round-trips (~1s) before any screen
 * data starts loading.
 */
export function primeErpScopeCache(scope: ErpScope): void {
  const preferredBranchId = localStorage.getItem("ms-factory-active-branch");
  scopeCache = { key: `${scope.userId}:${preferredBranchId || ""}`, promise: Promise.resolve(scope) };
}

async function resolveErpScope(userId: string, preferredBranchId: string | null): Promise<ErpScope> {
  if (!supabase) throw new Error("Supabase is not configured.");

  const { data: grants, error: grantsError } = await supabase
    .from("user_branch_access")
    .select("branch_id")
    .eq("user_id", userId)
    .order("branch_id");
  if (grantsError) throw grantsError;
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

  return { organizationId: branch.organization_id, branchId: branch.id, userId };
}

export async function getErpScope(): Promise<ErpScope> {
  if (!supabase) throw new Error("Supabase is not configured.");

  const { data: sessionData } = await supabase.auth.getSession();
  const userId = sessionData.session?.user?.id;
  if (!userId) throw new Error("An authenticated user is required.");

  const preferredBranchId = localStorage.getItem("ms-factory-active-branch");
  const key = `${userId}:${preferredBranchId || ""}`;
  if (scopeCache?.key === key) return scopeCache.promise;

  const promise = resolveErpScope(userId, preferredBranchId);
  scopeCache = { key, promise };
  // A failed resolution must never be served from cache.
  promise.catch(() => { if (scopeCache?.promise === promise) scopeCache = null; });
  return promise;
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
  if (/credit limit exceeded/i.test(diagnostic)) {
    return language === "ar"
      ? "تم إيقاف ترحيل الفاتورة لأن إجمالي مديونية العميل بعد إضافة الفاتورة سيتجاوز حد الائتمان المحدد بعملة المنشأة الأساسية. راجع حد الائتمان أو التحصيلات المرحلة قبل إعادة المحاولة."
      : "Invoice posting was blocked because the customer's outstanding exposure would exceed the credit limit in the organization's base currency. Review the limit or posted collections.";
  }
  if (/invoice journals cannot use generic journal reversal/i.test(diagnostic)) {
    return language === "ar"
      ? "لا يمكن عكس قيد فاتورة البيع أو الشراء من شاشة القيود العامة؛ لأن ذلك لن يعكس حركات المخزون والتحصيلات/السداد. استخدم مسار المرتجع أو الإشعار الدائن/المدين المعتمد."
      : "Sales and purchase invoice journals cannot be reversed from the general journal screen because that would leave stock and settlement effects unchanged. Use the approved return or credit/debit note workflow.";
  }
  if (/insufficient stock for product|insufficient.*stock|invoiced quantity exceeds|insufficient source balance/i.test(diagnostic)) {
    return language === "ar"
      ? "الرصيد المتاح غير كافٍ لإتمام الحركة. راجع الصنف والمقاس/اللون والمخزن والكمية المطلوبة، وافتح كارت حركة الصنف للتأكد من الرصيد قبل إعادة المحاولة. " + (code ? "كود الخطأ: " + code : "")
      : "Available stock or treasury balance is insufficient. Review the selected item/account, warehouse and requested quantity.";
  }
  if (/supplier invoice value differs from accepted inventory cost|price variance/i.test(diagnostic)) {
    return language === "ar"
      ? "إجمالي فاتورة المورد لا يطابق تكلفة الكمية المقبولة التي ستدخل المخزون. راجع سعر الوحدة والخصم والكمية المقبولة والمرفوضة والعملة. لا تُرحّل الفاتورة قبل تسوية فرق السعر."
      : "Supplier invoice total differs from accepted inventory cost. Review unit price, discount, accepted/rejected quantities and currency before posting.";
  }
  if (/account currency must match voucher currency|currency does not match|tender currency/i.test(diagnostic)) {
    return language === "ar"
      ? "عملة الحساب النقدي أو البنكي لا تطابق عملة المستند. اختر حساباً بنفس العملة أو صحح إعداد عملة الحساب من شاشة الحسابات النقدية والبنوك."
      : "The selected treasury account currency does not match the document currency. Select an account in the same currency or correct its setup.";
  }
  if (/cash\/bank gl account is not configured|tender source has no active gl account|control account .*not configured|accounts receivable account .*not configured|accounts payable account .*not configured|inventory account .*not configured|sales revenue account .*not configured|cost of sales account .*not configured/i.test(diagnostic)) {
    return language === "ar"
      ? "تعذر إنشاء القيد بسبب حساب محاسبي غير مربوط أو غير مهيأ. افتح الحسابات العامة ← دليل الحسابات، وتأكد من وجود الحساب المطلوب وتفعيله والسماح بالترحيل، ثم راجع ربط حساب الخزينة أو البنك."
      : "Posting failed because a required control, inventory, revenue, receivable, payable or treasury GL account is missing or not postable. Review the chart of accounts and treasury mapping.";
  }
  if (/only approved cash vouchers can be posted|only draft .*can be posted|document is not in a postable status/i.test(diagnostic)) {
    return language === "ar"
      ? "حالة المستند لا تسمح بترحيله حالياً. راجع حالة المسودة واعتمادها، ثم نفّذ خطوة الترحيل بالترتيب الصحيح."
      : "The document is not in a status that can be posted. Review its approval state and complete the workflow in order.";
  }
  if (/invoice is not posted|does not belong to this party|uses another currency|allocation exceeds the outstanding|voucher amount must equal total invoice allocations|allocate the voucher/i.test(diagnostic)) {
    return language === "ar"
      ? "توزيع السند على الفاتورة غير صحيح. تأكد أن الفاتورة مرحلة وتتبع نفس العميل أو المورد وبنفس العملة، وأن المبلغ لا يتجاوز المتبقي وأن إجمالي التوزيعات يساوي مبلغ السند."
      : "Voucher allocation is invalid. Verify invoice status, party, currency, outstanding balance and allocation total.";
  }
  if (/source and destination must use different gl accounts|source or destination account is no longer valid/i.test(diagnostic)) {
    return language === "ar"
      ? "حساب التحويل غير صالح: يجب اختيار حسابين مختلفين ونشطين وبنفس العملة، مع التأكد من ربط كل حساب بدليل الحسابات."
      : "The transfer requires two different active accounts in the same currency, each linked to a valid GL account.";
  }
  if (/party is not valid for this voucher type|select an active customer|select an active supplier/i.test(diagnostic)) {
    return language === "ar"
      ? "الطرف المحدد غير مناسب لنوع المستند أو غير نشط. راجع بطاقة العميل أو المورد ونوع التعامل المسموح به."
      : "The selected party is inactive or is not valid for this document type. Review the customer/supplier record.";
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
  if (/direct purchase invoice has no accepted inventory lines|direct purchase invoice allocation is incomplete|accepted purchase quantity is not fully allocated to inventory/i.test(diagnostic)) {
    return language === "ar"
      ? "لا يمكن ترحيل فاتورة الشراء لأن الكمية المقبولة لم تُحدد أو لم تُوزع بالكامل على بنود المخزون. راجع الكمية المستلمة والمقبولة وتوزيعها على البنود؛ هذا ليس دليلاً على وجود عجز في رصيد المخزون."
      : "The purchase invoice cannot be posted because accepted quantities are missing or not fully allocated to inventory lines. Review received/accepted quantities and their allocations; this does not indicate an existing stock shortage.";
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

/** Read every row from a Supabase query in bounded pages; never silently truncate a register at the API row cap. */
export async function fetchAllRows<T = any>(query: any, pageSize = 1000): Promise<{ data: T[] | null; error: any | null }> {
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 1000) throw new Error("Page size must be between 1 and 1000.");
  const rows: T[] = [];
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await query.range(offset, offset + pageSize - 1);
    if (error) return { data: null, error };
    const page = (data || []) as T[];
    rows.push(...page);
    if (page.length < pageSize) break;
  }
  return { data: rows, error: null };
}
