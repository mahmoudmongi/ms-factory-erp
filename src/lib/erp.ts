import { supabase } from "./supabase";
import { getOrLoadCached } from "./queryCache";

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
  if (code === "23505" || /duplicate key|unique constraint|already exists/i.test(diagnostic)) {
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
  if (/requires an active receiving warehouse|requires an active warehouse|no (active )?(receiving |issue )?warehouse|warehouse is required|missing warehouse/i.test(diagnostic)) {
    return language === "ar" ? "اختر مخزن الاستلام/الصرف النشط من قائمة «المخزن» في تفاصيل الفاتورة أولاً ثم أعد محاولة الترحيل. الفاتورة بلا مخزن لا يمكن ترحيلها." : "Choose an active receiving/issue warehouse in the invoice details first, then retry posting. An invoice without a warehouse cannot be posted.";
  }
  if (/invalid login credentials|invalid email or password|invalid username or password/i.test(diagnostic)) {
    return language === "ar" ? "بيانات الدخول غير صحيحة. تأكد من البريد الإلكتروني أو اسم المستخدم وكلمة المرور ثم حاول مرة أخرى." : "The sign-in credentials are invalid. Check the email/username and password, then try again.";
  }
  if (/email not confirmed/i.test(diagnostic)) {
    return language === "ar" ? "الحساب غير مفعّل بعد. أكّد البريد الإلكتروني أولاً من رابط التفعيل ثم سجّل الدخول." : "This account is not confirmed yet. Confirm the email first, then sign in.";
  }
  if (/password should be at least|password.*too short|weak password|password.*at least \d+ characters/i.test(diagnostic)) {
    return language === "ar" ? "كلمة المرور ضعيفة أو قصيرة جدًا. اختر كلمة مرور أطول وأقوى ثم حاول مرة أخرى." : "The password is too short or too weak. Choose a longer, stronger password and try again.";
  }
  if (/session (is )?(expired|not found)|token (is )?(expired|invalid)|jwt expired|invalid jwt|expired.*otp|invalid otp|invalid verification/i.test(diagnostic)) {
    return language === "ar" ? "انتهت جلسة الدخول أو رمز التحقق غير صالح. سجّل الدخول مرة أخرى ونفّذ العملية من جديد." : "Your session or verification code has expired or is invalid. Sign in again and retry.";
  }
  if (/failed to fetch|networkerror|network request failed|load failed|fetch failed/i.test(diagnostic)) {
    return language === "ar" ? "تعذر الاتصال بالخادم. تحقق من اتصال الإنترنت ثم أعد المحاولة." : "Could not reach the server. Check your internet connection and try again.";
  }
  if (code === "429" || /too many requests|rate limit/i.test(diagnostic)) {
    return language === "ar" ? "تم إرسال طلبات كثيرة في وقت قصير. انتظر لحظات ثم حاول مرة أخرى." : "Too many requests in a short time. Wait a moment and try again.";
  }
  if (code === "23503" || /foreign key|violates foreign key/i.test(diagnostic)) {
    return language === "ar" ? "لا يمكن حفظ العملية لأن بيانات مرتبطة بها مفقودة أو محذوفة (مثل عميل أو مورد أو صنف أو مخزن غير موجود). راجع الاختيارات المرتبطة ثم حاول مرة أخرى." : "The operation references a missing or deleted record (such as a party, item or warehouse). Review the linked selections and try again.";
  }
  if (code === "23502" || /null value in column/i.test(diagnostic)) {
    return language === "ar" ? "أحد الحقول الإلزامية فارغ. راجع البيانات المدخلة واملأ الحقول المطلوبة ثم حاول مرة أخرى." : "A required field is empty. Review the entered data, fill the required fields and try again.";
  }
  if (/linked to a goods receipt or purchase order/i.test(diagnostic)) {
    return language === "ar" ? "لا يمكن تعديل بنود هذه الفاتورة هنا لأنها مرتبطة بإذن استلام أو أمر شراء. عدّل المستند المصدر (إذن الاستلام أو أمر الشراء)، أو عدّل التاريخ والملاحظات فقط من هنا." : "This invoice's lines are linked to a goods receipt or purchase order and cannot be changed here. Edit the source document, or change only the date and notes here.";
  }
  if (/has a supplier return; edit is blocked/i.test(diagnostic)) {
    return language === "ar" ? "لا يمكن تعديل هذه الفاتورة لأن عليها مرتجع مورد. ألغِ المرتجع أولاً، أو عدّل الفاتورة قبل إنشاء المرتجع." : "This invoice has a supplier return, so editing is blocked. Cancel the return first, or edit the invoice before creating the return.";
  }
  if (/payments exceed the revised invoice total|posted or reserved supplier payments/i.test(diagnostic)) {
    return language === "ar" ? "المدفوعات المرحّلة أو المحجوزة على هذه الفاتورة أكبر من الإجمالي المعدَّل. ارفع إجمالي الفاتورة أو ألغِ أحد سندات الدفع أولاً ثم أعد المحاولة." : "Posted or reserved payments on this invoice exceed the revised total. Raise the invoice total or cancel a payment voucher first, then retry.";
  }
  if (/received quantity must equal accepted plus rejected/i.test(diagnostic)) {
    return language === "ar" ? "الكمية الواردة يجب أن تساوي المقبول + المرفوض وأن تكون أكبر من صفر. راجع كميات كل بند ثم أعد المحاولة." : "Received quantity must equal accepted plus rejected and stay positive. Review every line's quantities and retry.";
  }
  if (/unit price, discount or accepted quantity is invalid|each line requires valid quantities/i.test(diagnostic)) {
    return language === "ar" ? "سعر الوحدة أو الخصم أو الكمية المقبولة غير صالح في أحد البنود. راجع الأسعار والخصومات بحيث تبقى قيمة كل بند موجبة." : "Unit price, discount or accepted quantity is invalid on a line. Review prices and discounts so every line value stays positive.";
  }
  if (/cannot be added or removed from a posted invoice/i.test(diagnostic)) {
    return language === "ar" ? "لا يمكن إضافة بنود أو حذفها من فاتورة مرحلة. عدّل الكميات والأسعار والخصومات في البنود الموجودة فقط." : "Lines cannot be added to or removed from a posted invoice. Edit quantities, prices and discounts on the existing lines only.";
  }
  if (/invoice total must remain positive/i.test(diagnostic)) {
    return language === "ar" ? "إجمالي الفاتورة المعدَّل يجب أن يبقى أكبر من صفر. راجع الكميات والأسعار والخصومات." : "The revised invoice total must stay positive. Review quantities, prices and discounts.";
  }
  if (/due date cannot be earlier than the invoice date/i.test(diagnostic)) {
    return language === "ar" ? "تاريخ الاستحقاق لا يمكن أن يسبق تاريخ الفاتورة. صحّح أحد التاريخين ثم أعد المحاولة." : "Due date cannot be earlier than the invoice date. Correct one of the dates and retry.";
  }
  if (/invoice line unit configuration is incomplete/i.test(diagnostic)) {
    return language === "ar" ? "إعداد وحدة أحد بنود الفاتورة ناقص (الوحدة أو معامل التحويل للأساسية). راجع بطاقة الصنف والوحدة المستخدمة في البند." : "A line's unit setup is incomplete (unit or conversion to base). Review the item record and the unit used on the line.";
  }
  if (/reversed journal cannot be edited|original posted journal is missing/i.test(diagnostic)) {
    return language === "ar" ? "القيد الأصلي للفاتورة مفقود أو معكوس بالفعل، فلا يمكن تعديل الفاتورة الآن. حدّث الشاشة ثم حاول مرة أخرى." : "The original posted journal is missing or already reversed, so the invoice cannot be edited now. Refresh the screen and retry.";
  }
  if (/only posted purchase invoices can be edited/i.test(diagnostic)) {
    return language === "ar" ? "يمكن تعديل الفاتورة المرحلة فقط من هذا المسار. حدّث الشاشة لرؤية حالة الفاتورة الحالية." : "Only a posted purchase invoice can be edited this way. Refresh the screen to see the invoice's current status.";
  }
  if (code === "22023") {
    const validations: Array<[RegExp, string, string]> = [
      [/production order must have all planned materials issued before external dispatch/i, "لا يمكن إرسال مرحلة التشغيل الخارجي قبل صرف جميع الخامات المخططة لأمر التصنيع. راجع كميات الصرف المتبقية وحالة الأمر.", "All planned materials must be issued before dispatching an external production stage."],
      [/external operations cannot be dispatched after final production receipt|external operation receipts are closed after final production receipt/i, "تم إغلاق مراحل التشغيل الخارجي بعد استلام الإنتاج النهائي. لا يمكن إجراء إرسال أو استلام إضافي لهذا الأمر.", "External operation dispatch and receipt are closed after final production receipt."],
      [/complete all previous production operations before dispatching this stage|the previous external operation must be completed first/i, "لا يمكن إرسال هذه المرحلة قبل إكمال جميع مراحل التشغيل السابقة واستلامها بالكامل.", "Complete all previous production operations before dispatching this stage."],
      [/production order is not ready for external operation receipt/i, "أمر التصنيع ليس في حالة تسمح باستلام المرحلة الخارجية. راجع اكتمال صرف الخامات وحالة الأمر قبل الاستلام.", "The production order is not ready to receive an external operation."],
      [/a later operation has already been dispatched; this receipt is no longer editable/i, "لا يمكن تعديل استلام هذه المرحلة بعد إرسال مرحلة لاحقة. راجع تسلسل المراحل قبل المتابعة.", "This stage receipt cannot be edited after a later operation has been dispatched."],
      [/complete all previous production operations before receiving this stage/i, "يجب إكمال استلام جميع مراحل التشغيل السابقة قبل استلام هذه المرحلة.", "Complete all previous production operations before receiving this stage."],
      [/production order is not ready for material issue/i, "أمر التصنيع ليس في حالة تسمح بصرف الخامات. يجب أن تكون حالته «تم الإصدار» أو «قيد التنفيذ»، وألا تكون كل الخامات قد صُرفت بالفعل.", "The production order is not released or in progress, or all materials have already been issued."],
      [/issue warehouse is invalid for this branch/i, "مخزن الصرف غير نشط أو لا يتبع نفس فرع أمر التصنيع. حدّد مخزناً فعالاً تابعاً للفرع نفسه.", "The issue warehouse is inactive or does not belong to the production order branch."],
      [/issue quantity must be greater than zero/i, "كمية الصرف يجب أن تكون أكبر من صفر. راجع كميات الخامات المحددة.", "Each material issue quantity must be greater than zero."],
      [/select at least one material line to issue/i, "لم يتم تحديد أي خامة بكمية صرف موجبة. أدخل كمية لخامة واحدة على الأقل.", "Select at least one material line with a positive issue quantity."],
      [/subcontract job is not open for dispatch/i, "أمر التعهيد ليس في حالة تسمح بإرسال الخامات. راجع حالة الأمر قبل الإرسال.", "The subcontract job is not in a dispatchable status."],
      [/dispatch warehouse is invalid/i, "مخزن إرسال الخامات غير نشط أو لا يتبع فرع أمر التعهيد. اختر مخزناً فعالاً من نفس الفرع.", "The dispatch warehouse is inactive or belongs to another branch."],
      [/subcontractor is invalid or inactive/i, "الطرف المحدد ليس متعهداً نشطاً داخل نفس المنشأة. راجع بطاقة الطرف وتصنيفه.", "The selected party is not an active subcontractor in this organization."],
      [/finished goods warehouse is invalid|choose a valid receiving warehouse/i, "مخزن استلام الإنتاج التام غير نشط أو لا يتبع فرع أمر التصنيع. اختر مخزناً فعالاً من نفس الفرع.", "The finished-goods receiving warehouse is inactive or belongs to another branch."],
      [/choose a valid dispatch warehouse/i, "مخزن إرسال مرحلة التشغيل غير نشط أو لا يتبع فرع أمر التصنيع. حدّد مخزناً فعالاً من نفس الفرع.", "Choose an active dispatch warehouse in the production order's branch."],
      [/first subcontract stage transfers directly from the primary subcontractor; do not select a warehouse/i, "المرحلة الخارجية الأولى تستلم الخامات مباشرة من المصنع الأساسي؛ لا تختَر مخزناً عند الإرسال.", "The first subcontract stage dispatches directly from the primary subcontractor; do not select a warehouse."],
      [/choose the warehouse holding the accepted output from the previous stage/i, "هذه ليست المرحلة الأولى. اختر المخزن الذي استقبل الكمية المقبولة من المرحلة السابقة.", "Select the warehouse that received accepted output from the preceding stage."],
      [/subcontract job is not open for external processing/i, "أمر التصنيع لدى الغير لم يصبح جاهزاً للتشغيل الخارجي. أرسل خامات الأمر أولاً وتأكد أن حالته قيد التنفيذ أو جاهز للاستلام.", "The subcontract job is not ready for external processing. Dispatch the job materials first and make sure its status is In Progress or Ready to Receive."],
      [/operation is already completed/i, "مرحلة التشغيل مكتملة بالفعل ولا تقبل إرسال كميات إضافية.", "This external operation is already completed and cannot accept more dispatches."],
      [/complete the previous external operation stage before dispatching this stage/i, "لا يمكن إرسال هذه المرحلة قبل إكمال استلام المرحلة الخارجية السابقة.", "Complete the preceding external stage before dispatching this stage."],
      [/first subcontract stage transfers directly from the primary subcontractor/i, "المرحلة الخارجية الأولى تنتقل مباشرة من المتعهد الرئيسي؛ لا تختَر مخزناً لهذه المرحلة.", "The first external stage transfers directly from the primary subcontractor; leave the warehouse unselected."],
      [/choose an active factory\/workshop/i, "الطرف المحدد ليس مصنعاً/ورشة تعهيد نشطاً داخل نفس المنشأة. راجع بطاقة الطرف وتصنيفه.", "The selected party is not an active subcontractor in this organization. Review the party record and classification."],
      [/subcontract job is not open for dispatch|all planned materials must be fully issued before output receipt|external stages cannot be added after output receipt|complete the previous external operation stage/i, "حالة أمر التصنيع أو المرحلة لا تسمح بهذه الخطوة حالياً. راجع حالة الأمر واكتمال المرحلة السابقة قبل إعادة المحاولة.", "The manufacturing order or operation stage is not in a state that permits this action. Review the order status and complete the previous stage first."],
      [/operation details or planned quantity are invalid|external operation details or quantity are invalid|stage cost details or currency are invalid|service cost or currency is invalid|subcontract job and material details are required|production order details are invalid/i, "بيانات المرحلة أو الكمية أو التكلفة أو العملة غير صحيحة. راجع الحقول المطلوبة والقيم المدخلة.", "The operation details, quantity, cost or currency are invalid. Review the required fields and entered values."]
    ];
    const matched = validations.find(([pattern]) => pattern.test(diagnostic));
    if (matched) return language === "ar" ? matched[1] : matched[2];
    return language === "ar"
      ? "رفضت قاعدة البيانات العملية لأن البيانات أو حالة المستند لا تستوفي شروط التنفيذ. راجع حالة أمر التصنيع والمخزن والكمية والطرف المرتبط، ثم أعد المحاولة. (كود الخطأ: 22023)"
      : "The database rejected the operation because its data or document state failed validation. Review the manufacturing order, warehouse, quantity and related party. (SQLSTATE 22023)";
  }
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
  if (code === "23505" || /duplicate key|unique constraint|already exists/i.test(diagnostic)) {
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
  if (/requires an active receiving warehouse|requires an active warehouse|no (active )?(receiving |issue )?warehouse|warehouse is required|missing warehouse/i.test(diagnostic)) {
    return language === "ar" ? "اختر مخزن الاستلام/الصرف النشط من قائمة «المخزن» في تفاصيل الفاتورة أولاً ثم أعد محاولة الترحيل. الفاتورة بلا مخزن لا يمكن ترحيلها." : "Choose an active receiving/issue warehouse in the invoice details first, then retry posting. An invoice without a warehouse cannot be posted.";
  }
  if (/invalid login credentials|invalid email or password|invalid username or password/i.test(diagnostic)) {
    return language === "ar" ? "بيانات الدخول غير صحيحة. تأكد من البريد الإلكتروني أو اسم المستخدم وكلمة المرور ثم حاول مرة أخرى." : "The sign-in credentials are invalid. Check the email/username and password, then try again.";
  }
  if (/email not confirmed/i.test(diagnostic)) {
    return language === "ar" ? "الحساب غير مفعّل بعد. أكّد البريد الإلكتروني أولاً من رابط التفعيل ثم سجّل الدخول." : "This account is not confirmed yet. Confirm the email first, then sign in.";
  }
  if (/password should be at least|password.*too short|weak password|password.*at least \d+ characters/i.test(diagnostic)) {
    return language === "ar" ? "كلمة المرور ضعيفة أو قصيرة جدًا. اختر كلمة مرور أطول وأقوى ثم حاول مرة أخرى." : "The password is too short or too weak. Choose a longer, stronger password and try again.";
  }
  if (/session (is )?(expired|not found)|token (is )?(expired|invalid)|jwt expired|invalid jwt|expired.*otp|invalid otp|invalid verification/i.test(diagnostic)) {
    return language === "ar" ? "انتهت جلسة الدخول أو رمز التحقق غير صالح. سجّل الدخول مرة أخرى ونفّذ العملية من جديد." : "Your session or verification code has expired or is invalid. Sign in again and retry.";
  }
  if (/failed to fetch|networkerror|network request failed|load failed|fetch failed/i.test(diagnostic)) {
    return language === "ar" ? "تعذر الاتصال بالخادم. تحقق من اتصال الإنترنت ثم أعد المحاولة." : "Could not reach the server. Check your internet connection and try again.";
  }
  if (code === "429" || /too many requests|rate limit/i.test(diagnostic)) {
    return language === "ar" ? "تم إرسال طلبات كثيرة في وقت قصير. انتظر لحظات ثم حاول مرة أخرى." : "Too many requests in a short time. Wait a moment and try again.";
  }
  if (code === "23503" || /foreign key|violates foreign key/i.test(diagnostic)) {
    return language === "ar" ? "لا يمكن حفظ العملية لأن بيانات مرتبطة بها مفقودة أو محذوفة (مثل عميل أو مورد أو صنف أو مخزن غير موجود). راجع الاختيارات المرتبطة ثم حاول مرة أخرى." : "The operation references a missing or deleted record (such as a party, item or warehouse). Review the linked selections and try again.";
  }
  if (code === "23502" || /null value in column/i.test(diagnostic)) {
    return language === "ar" ? "أحد الحقول الإلزامية فارغ. راجع البيانات المدخلة واملأ الحقول المطلوبة ثم حاول مرة أخرى." : "A required field is empty. Review the entered data, fill the required fields and try again.";
  }
  if (/linked to a goods receipt or purchase order/i.test(diagnostic)) {
    return language === "ar" ? "لا يمكن تعديل بنود هذه الفاتورة هنا لأنها مرتبطة بإذن استلام أو أمر شراء. عدّل المستند المصدر (إذن الاستلام أو أمر الشراء)، أو عدّل التاريخ والملاحظات فقط من هنا." : "This invoice's lines are linked to a goods receipt or purchase order and cannot be changed here. Edit the source document, or change only the date and notes here.";
  }
  if (/has a supplier return; edit is blocked/i.test(diagnostic)) {
    return language === "ar" ? "لا يمكن تعديل هذه الفاتورة لأن عليها مرتجع مورد. ألغِ المرتجع أولاً، أو عدّل الفاتورة قبل إنشاء المرتجع." : "This invoice has a supplier return, so editing is blocked. Cancel the return first, or edit the invoice before creating the return.";
  }
  if (/payments exceed the revised invoice total|posted or reserved supplier payments/i.test(diagnostic)) {
    return language === "ar" ? "المدفوعات المرحّلة أو المحجوزة على هذه الفاتورة أكبر من الإجمالي المعدَّل. ارفع إجمالي الفاتورة أو ألغِ أحد سندات الدفع أولاً ثم أعد المحاولة." : "Posted or reserved payments on this invoice exceed the revised total. Raise the invoice total or cancel a payment voucher first, then retry.";
  }
  if (/received quantity must equal accepted plus rejected/i.test(diagnostic)) {
    return language === "ar" ? "الكمية الواردة يجب أن تساوي المقبول + المرفوض وأن تكون أكبر من صفر. راجع كميات كل بند ثم أعد المحاولة." : "Received quantity must equal accepted plus rejected and stay positive. Review every line's quantities and retry.";
  }
  if (/unit price, discount or accepted quantity is invalid|each line requires valid quantities/i.test(diagnostic)) {
    return language === "ar" ? "سعر الوحدة أو الخصم أو الكمية المقبولة غير صالح في أحد البنود. راجع الأسعار والخصومات بحيث تبقى قيمة كل بند موجبة." : "Unit price, discount or accepted quantity is invalid on a line. Review prices and discounts so every line value stays positive.";
  }
  if (/cannot be added or removed from a posted invoice/i.test(diagnostic)) {
    return language === "ar" ? "لا يمكن إضافة بنود أو حذفها من فاتورة مرحلة. عدّل الكميات والأسعار والخصومات في البنود الموجودة فقط." : "Lines cannot be added to or removed from a posted invoice. Edit quantities, prices and discounts on the existing lines only.";
  }
  if (/invoice total must remain positive/i.test(diagnostic)) {
    return language === "ar" ? "إجمالي الفاتورة المعدَّل يجب أن يبقى أكبر من صفر. راجع الكميات والأسعار والخصومات." : "The revised invoice total must stay positive. Review quantities, prices and discounts.";
  }
  if (/due date cannot be earlier than the invoice date/i.test(diagnostic)) {
    return language === "ar" ? "تاريخ الاستحقاق لا يمكن أن يسبق تاريخ الفاتورة. صحّح أحد التاريخين ثم أعد المحاولة." : "Due date cannot be earlier than the invoice date. Correct one of the dates and retry.";
  }
  if (/invoice line unit configuration is incomplete/i.test(diagnostic)) {
    return language === "ar" ? "إعداد وحدة أحد بنود الفاتورة ناقص (الوحدة أو معامل التحويل للأساسية). راجع بطاقة الصنف والوحدة المستخدمة في البند." : "A line's unit setup is incomplete (unit or conversion to base). Review the item record and the unit used on the line.";
  }
  if (/reversed journal cannot be edited|original posted journal is missing/i.test(diagnostic)) {
    return language === "ar" ? "القيد الأصلي للفاتورة مفقود أو معكوس بالفعل، فلا يمكن تعديل الفاتورة الآن. حدّث الشاشة ثم حاول مرة أخرى." : "The original posted journal is missing or already reversed, so the invoice cannot be edited now. Refresh the screen and retry.";
  }
  if (/only posted purchase invoices can be edited/i.test(diagnostic)) {
    return language === "ar" ? "يمكن تعديل الفاتورة المرحلة فقط من هذا المسار. حدّث الشاشة لرؤية حالة الفاتورة الحالية." : "Only a posted purchase invoice can be edited this way. Refresh the screen to see the invoice's current status.";
  }
  if (/voucher amount must equal total allocations|mixed-source voucher total cannot change/i.test(diagnostic)) {
    return language === "ar" ? "مبلغ السند لا يطابق مجموع توزيعه على الفواتير أو الحسابات. أعد توزيع السند من شاشة التوزيع بحيث يساوي المبلغ، أو اترك المبلغ كما هو وعدّل الملاحظات فقط." : "The voucher amount does not match its allocation across invoices/accounts. Re-match the voucher so the totals agree, or keep the amount and edit the notes only.";
  }
  if (/voucher allocations do not equal voucher amount|voucher allocations exceed the voucher amount|voucher allocations must be positive/i.test(diagnostic)) {
    return language === "ar" ? "توزيع السند على الفواتير لا يساوي مبلغه (أو يتجاوزه). أعد مطابقة السند بحيث لا يتجاوز التوزيع المبلغ، ثم اعتمده ورحّله — المتبقي غير الموزَّع يبقى دفعة مقدمة على حساب الطرف." : "The voucher's invoice allocation does not match (or exceeds) its amount. Re-match so the allocation does not exceed the amount, then approve and post it — any unallocated remainder stays an advance on the party account.";
  }
  if (/invoice outstanding balance changed after returns or settlements/i.test(diagnostic)) {
    return language === "ar" ? "رصيد إحدى الفواتير المختارة تغيّر (مرتجع أو سداد آخر)، فلم يعد مبلغ التوزيع صالحاً. حدّث الشاشة وأعد توزيع السند من جديد." : "One of the matched invoices changed (a return or another settlement), so the allocation is no longer valid. Refresh and re-match the voucher.";
  }
  if (/tender total does not match the voucher amount|posted voucher journal link is missing/i.test(diagnostic)) {
    return language === "ar" ? "بيانات السند غير متسقة مع قيده المحاسبي: مجموع بنود الدفع لا يساوي المبلغ، أو السند مرحّل بلا قيد مرتبط (سندات مستوردة غالباً). لا يمكن تعديل المبلغ أو المصدر من هنا؛ عدّل الملاحظات أو راجع القيد أولاً." : "The voucher does not agree with its journal: tender lines do not add up to the amount, or the posted voucher has no journal link (usually imported). The amount/source cannot be changed here; edit the notes or review the journal first.";
  }
  if (code === "23514") {
    return language === "ar" ? "البيانات المدخلة لا تستوفي قواعد التحقق (مثل قيم سالبة أو كمية أو سعر غير منطقي أو حالة غير مسموحة). راجع الحقول المدخلة ثم حاول مرة أخرى." : "The entered data violates a validation rule (such as a negative value, an invalid quantity/price or a disallowed state). Review the fields and try again.";
  }
  if (code === "22P02" || /invalid input syntax/i.test(diagnostic)) {
    return language === "ar" ? "صيغة أحد الحقول غير صحيحة (رقم أو تاريخ أو معرّف). راجع القيم المدخلة ثم حاول مرة أخرى." : "A field value has an invalid format (number, date or identifier). Review the entered values and try again.";
  }
  if (code === "PGRST116" || /results contain 0 rows|no rows returned/i.test(diagnostic)) {
    return language === "ar" ? "السجل المطلوب غير موجود. أعد تحميل الشاشة وتأكد من اختيارك ثم حاول مرة أخرى." : "The requested record was not found. Reload the screen, check your selection and try again.";
  }
  if (/already (posted|approved|cancelled|canceled)|has already been (posted|cancelled|canceled)|is already (posted|cancelled|canceled)/i.test(diagnostic)) {
    return language === "ar" ? "هذه العملية مرحّلة أو معتمدة بالفعل (أو ملغاة) ولا يمكن تنفيذ هذا الإجراء عليها مرة أخرى. حدّث الشاشة لرؤية حالتها الحالية." : "This document is already posted/approved (or cancelled), so the action cannot be repeated. Refresh the screen to see its current state.";
  }
  if (/quantity must|amount must|must be (greater than|positive|non-negative|at least)|cannot exceed|exceeds the (available|outstanding|remaining|allowed)/i.test(diagnostic)) {
    return language === "ar" ? "الكمية أو المبلغ المدخل غير صالح: يجب أن يكون ضمن الحد المسموح ولا يتجاوز المتاح أو المستحق. راجع الكمية والمبلغ ثم حاول مرة أخرى." : "The entered quantity or amount is invalid: it must be within the allowed limit and not exceed what is available or outstanding. Review the quantity and amount, then try again.";
  }
  if (/object not found|bucket not found|storage (error|object)/i.test(diagnostic)) {
    return language === "ar" ? "تعذر العثور على الملف المخزّن أو حفظه. أعد المحاولة، وإذا تكرر الخطأ أعد اختيار الملف." : "The stored file could not be found or saved. Try again, or choose the file again if it persists.";
  }
  if (/not found|does not exist/i.test(diagnostic)) {
    return language === "ar" ? "العنصر المطلوب غير موجود أو تم حذفه. أعد تحميل الشاشة وتأكد من الاختيار ثم حاول مرة أخرى." : "The requested item does not exist or was deleted. Reload the screen, check the selection and try again.";
  }
  if (/stock|inventory|quantity.*(available|insufficient)|negative/i.test(diagnostic)) {
    return language === "ar" ? "تعذر إتمام العملية بسبب رصيد المخزون أو كمية الصنف. راجع المخزن والكمية المتاحة." : "The operation failed because of stock availability or item quantity. Check the selected warehouse and available quantity.";
  }
  if (language === "ar") {
    // Arabic errors already written by the app stay as-is; anything else
    // (raw Postgres/PostgREST/browser English) is shown as a clear Arabic
    // message with its error code so the user can see where it failed,
    // never as raw English text.
    if (/[\u0600-\u06FF]/.test(message)) return message + (details && details !== message && /[\u0600-\u06FF]/.test(details) ? " — " + details : "");
    return "حدث خطأ أثناء تنفيذ العملية" + (code ? " (كود الخطأ: " + code + ")" : "") + ". أعد المحاولة، وإذا تكرر الخطأ أرسل لقطة منه إلى الدعم لتحديد مكانه.";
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

/**
 * Page through a set-returning RPC result with a fresh builder per page
 * (PostgREST `.range()` on function results). The same-key guard stops a
 * server that ignores range instead of looping forever.
 */
export async function fetchAllRpc<T = any>(
  makeQuery: () => any,
  pageSize = 1000,
): Promise<{ data: T[] | null; error: any | null }> {
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 1000) throw new Error("Page size must be between 1 and 1000.");
  const rows: T[] = [];
  let firstKey = "";
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await makeQuery().range(offset, offset + pageSize - 1);
    if (error) return { data: null, error };
    const page = (data || []) as T[];
    rows.push(...page);
    if (page.length < pageSize) break;
    const key = JSON.stringify(page[0]);
    if (key && key === firstKey) return { data: null, error: new Error("RPC pagination did not advance") };
    firstKey = key;
  }
  return { data: rows, error: null };
}

/**
 * Fetch rows for an unbounded id list in 40-id chunks. PostgREST rejects
 * very long request URIs (one `.in()` over ~417 journal ids failed HTTP 500
 * on live QA), so catalog-wide product lists and journal exports must never
 * be sent as a single `.in()`. The query builder is called fresh per chunk;
 * each chunk is fully paginated by fetchAllRows.
 */
export async function fetchRowsInChunks<T = any>(
  build: (chunk: string[]) => any,
  ids: string[],
  chunkSize = 40,
): Promise<{ data: T[] | null; error: any | null }> {
  if (!Number.isInteger(chunkSize) || chunkSize < 1 || chunkSize > 100) throw new Error("Chunk size must be between 1 and 100.");
  const uniqueIds = [...new Set(ids.filter(Boolean))];
  const chunks: string[][] = [];
  for (let i = 0; i < uniqueIds.length; i += chunkSize) chunks.push(uniqueIds.slice(i, i + chunkSize));
  const rows: T[] = [];
  // Four chunk requests in flight at most: enough to avoid a long sequential
  // chain on catalog-wide lists without flooding the API.
  for (let i = 0; i < chunks.length; i += 4) {
    const results = await Promise.all(chunks.slice(i, i + 4).map((chunk) => fetchAllRows<T>(build(chunk))));
    for (const result of results) {
      if (result.error) return { data: null, error: result.error };
      rows.push(...(result.data || []));
    }
  }
  return { data: rows, error: null };
}

/** Stable fingerprint of an id set (FNV-1a 64-bit over sorted unique ids),
 *  so cached chunk keys can never serve rows fetched for a different id set
 *  (the old bare keys collided across pages with different id lists). */
function idsFingerprint(ids: string[]): string {
  const sorted = [...new Set(ids.filter(Boolean))].sort();
  let hash = 0xcbf29ce484222325n;
  for (const id of sorted) {
    for (let i = 0; i < id.length; i++) {
      hash ^= BigInt(id.charCodeAt(i));
      hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
    }
    hash ^= 0x2fn;
    hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return `${sorted.length}-${hash.toString(16)}`;
}

/** Cached variant of fetchRowsInChunks for page reference-data loaders. */
export async function fetchCachedRowsInChunks<T = any>(
  build: (chunk: string[]) => any,
  ids: string[],
  key: string,
  options: { force?: boolean; ttlMs?: number } = {},
): Promise<{ data: T[] | null; error: any | null }> {
  const data = await getOrLoadCached<T[]>(`${key}:${idsFingerprint(ids)}`, async () => {
    const result = await fetchRowsInChunks<T>(build, ids);
    if (result.error) throw result.error;
    return result.data || [];
  }, options);
  return { data, error: null };
}

/** PostgREST OR filter for invoice registers: text columns plus exact
 *  numeric/date/status matches, so the visible "contains" search box works
 *  across every column instead of invoice number and party name only. */
export function buildInvoiceRegisterSearchFilter(search: string): string {
  const raw = search.trim();
  const clean = (value: string) => value.replace(/[%_,()\\]/g, "").trim();
  const term = clean(raw);
  const conditions: string[] = [];
  const add = (condition: string) => conditions.push(condition);
  if (term) add(`search_text.ilike.%${term}%`);
  const suffix = term.split("-").pop() || term;
  if (suffix && suffix !== term) {
    add(`document_number.ilike.%${suffix}%`);
    add(`party_code.ilike.%${suffix}%`);
  }
  if (term && /[^\d\s,.\/-]/.test(term)) {
    add(`notes.ilike.%${term}%`);
    add(`warehouse_name_ar.ilike.%${term}%`);
    add(`warehouse_name_en.ilike.%${term}%`);
    add(`currency_code.ilike.%${term}%`);
  }
  const numericText = raw.replace(/[,\s]/g, "");
  if (/^\d+(\.\d+)?$/.test(numericText)) {
    const amount = Number(numericText);
    add(`invoice_total.eq.${amount}`);
    add(`paid_amount.eq.${amount}`);
    add(`returned_amount.eq.${amount}`);
    add(`outstanding_amount.eq.${amount}`);
  }
  const dateMatch = raw.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/);
  const isoDate = raw.match(/^\d{4}-\d{2}-\d{2}$/);
  if (dateMatch) add(`document_date.eq.${dateMatch[3]}-${dateMatch[2].padStart(2, "0")}-${dateMatch[1].padStart(2, "0")}`);
  else if (isoDate) add(`document_date.eq.${raw}`);
  const normalized = term.toLocaleLowerCase();
  if (["مرحلة", "مرحل", "posted"].includes(normalized)) add("status.eq.posted");
  else if (["مسودة", "draft"].includes(normalized)) add("status.eq.draft");
  else if (["ملغاة", "ملغي", "cancelled", "canceled"].includes(normalized)) add("status.eq.cancelled");
  if (["مسددة", "settled"].includes(normalized)) add("payment_status.eq.settled");
  else if (["مسددة جزئياً", "مسددة جزئيا", "partial"].includes(normalized)) add("payment_status.eq.partial");
  else if (["غير مسددة", "unpaid"].includes(normalized)) add("payment_status.eq.unpaid");
  return conditions.join(",");
}
