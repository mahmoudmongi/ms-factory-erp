# 01 — SYSTEM ARCHITECTURE · MS Factory ERP

**المرجع الزمني:** `main` @ `26782c8` (2026-12-25). كل مسار أدناه مقروء من المصدر أو من تعريف الدالة الحيّة.

## 1) الصورة العامة

```
Browser (SPA)
  index.html → src/main.tsx → src/App.tsx
      ├─ AuthPage (مباشر، قبل الدخول) / PasswordUpdateModal
      ├─ workspaceTabs (صفحات lazy مثبّتة، واحدة ظاهرة والباقي hidden)
      └─ src/lib/*  (scope, cache, realtime, money, pdf, export …)
              │  supabase-js 2.89.0
              ▼
Supabase  ─┬─ PostgREST (SELECT على الجداول/الـviews + RPC)  → RLS
           ├─ RPC عام (SECURITY INVOKER) → private impl (SECURITY DEFINER) → journal + stock + audit
           ├─ Edge Functions (Deno): username-login, admin-create-user
           ├─ Realtime (postgres_changes, branch-scoped, 37 جدولًا)
           └─ Storage (ms-factory-branding عام، ms-factory-attachments خاص)
              ▼
Cloudflare Worker (assets + SPA fallback) — الإنتاج `ms-factory-erp`، التطوير `ms-factory-erp-dev`
```

**لا يوجد Backend خاص بالمشروع** (لا Node/Express ولا Serverless API مخصص). كل منطق الأعمال في PL/pgSQL داخل Supabase، والواجهة تتعامل مع RPCs فقط للكتابة.

## 2) طبقة الدخول والتشغيل (`src/main.tsx`)
| الخطوة | الدليل | ملاحظة معمارية |
|---|---|---|
| تحميل 3 ملفات CSS بالترتيب | `main.tsx` | `styles.css` ← `mobile-ux-overrides.css` ← `ux-polish.css` (ترتيب إلزامي) |
| استعادة الحزمة عند تغيّر الـchunks بعد نشر | `vite:preloadError` + `CHUNK_RELOAD_KEY` | إعادة تحميل واحدة كل 20 ثانية كحد أقصى |
| تسجيل Service Worker | `import.meta.env.PROD` فقط | `public/sw.js` لا يخزّن Supabase/Auth/RPC |
| تركيب خطافات عامة | `installDateInputLocale`, `installGlobalErrorLogging`, `installSearchableSelects` | تعديل سلوك DOM عالميًا (تاريخ، سجلات أخطاء، قوائم قابلة للبحث) |
| Render | `React.StrictMode` | — |

## 3) التوجيه (Routing) — يدوي بالكامل
- الصفحة النشطة تُقرأ من `?page=<key>` عبر `new URLSearchParams(window.location.search)`. المفاتيح المسموحة = `navigation` في `src/App.tsx`: `dashboard, sales, purchases, warehouses, manufacturing, parties, accounting, treasury, vouchers, reports, timeline, hr, users, settings`.
- الانتقال: `history.pushState({erpPage:key},"",`?page=…`)` + `setActive`.
- السابق/اللاحق: مستمع `popstate` واحد يعالج ثلاث حالات: (1) نافذة/Modal مفتوحة ⇒ إغلاقها فقط، (2) `erpSeed` (الصفحة الافتراضية) ⇒ تأكيد الخروج إن كان المستخدم في لوحة التحكم، (3) خلاف ذلك ⇒ الانتقال للصفحة من الحالة.
- **تبويبات مساحة العمل** (`workspaceTabs`/`activeTabId`): النقر العادي يعيد تسمية التبويب النشط، النقر الأوسط أو الضغط المطوّل (550ms) يفتح تبويبًا جديدًا، و`closeWorkspaceTab` يمنع إغلاق آخر تبويب.
- **القيود المعمارية المترتبة:**
  - كل الصفحات تُركّب مرة واحدة عند أول زيارة (`VisitedPanel`) وتبقى في DOM مخفية بـ`hidden`.
  - أي `useEffect`/مؤقّت/اشتراك Realtime يجب أن يتحقق من `isActive`، وإلا استمر في العمل في صفحة مخفية (تسريب طلبات). هذا موثق في `AGENTS.md` ويظهر فعليًا في تمرير `isActive` لكل صفحة.
  - `main` يحمل `key={activeBranchId+":"+workspaceRefreshNonce}` ⇒ تغيير الفرع يعيد تركيب الشجرة بالكامل (تصفير كل الحالة العرضية).

## 4) المصادقة (Authentication)
| البند | التفصيل | الدليل |
|---|---|---|
| العميل | `createClient<Database>(url, publishableKey)`؛ `null` عند غياب الإعداد | `src/lib/supabase.ts` |
| التخزين | `localStorage` أو `sessionStorage` حسب تفضيل "تذكرني" (`ms-factory-remember-me`) | `authStorage` في نفس الملف |
| الجلسة | `autoRefreshToken`, `persistSession`, `detectSessionInUrl` | نفس الملف |
| شاشة الدخول | `AuthPage` مستوردة مباشرة (ليست lazy) قبل الدخول | `src/App.tsx` |
| الدخول بالاسم | Edge Function `username-login`: يحوّل الاسم→بريد ثم `signInWithPassword`، ويرجع دائمًا `Invalid username or password` | `supabase/functions/username-login/index.ts` |
| حد المحاولات | 5 محاولات / 900 ثانية، حجب 900 ثانية، مفتاح HMAC(username|IP) في `public.login_rate_limits` عبر `consume_login_attempt` | نفس الملف + هجرة `20261224152000` |
| تحديث كلمة المرور | `PasswordUpdateModal` (مستورد مباشر) | `src/modules/auth/PasswordUpdateModal.tsx` |

## 5) النطاق (Scope) — المصدر الوحيد للحقيقة
`getErpScope()` في `src/lib/erp.ts`:
1. `userId` من الجلسة المحلية (`getSession`) — لا استدعاء شبكي.
2. `branch_id` من `user_branch_access` مرتبة تصاعديًا، ويُقبل `ms-factory-active-branch` فقط إن كان ضمن المنح.
3. `organization_id` من `branches` مع `is_active`.
4. نتيجة الكاش في الذاكرة بمفتاح `<userId>:<preferredBranchId>`؛ تُمسح عند الدخول/الخروج وتُزرع مسبقًا عبر `primeErpScopeCache`.

**قاعدة إلزامية:** لا يجوز تثبيت فرع أو افتراض `MAIN`؛ الخادم يفرض النطاق مرة أخرى عبر RLS و`private.has_permission`.

## 6) طبقة البيانات في الواجهة
| الوحدة | الوظيفة | الثوابت |
|---|---|---|
| `queryCache.ts` | كاش ذاكرة SWR: TTL 5 دقائق، خدمة stale حتى 24 ساعة، تخلّص من الطلبات المكررة (`inFlight`)، سقف 300 مدخل، إبطال بإصدارات (`keyVersions`) | المفتاح **يجب** أن يحمل النطاق (`<userId>:<orgId>:<branchId>:`) |
| `erp.ts` | `fetchAllRows`, `fetchAllRpc`, `fetchRowsInChunks`, `fetchCachedRowsInChunks`, `getDatabaseError`, `localDateString` | منع `.in()` الضخم وتجاوز حد PostgREST |
| `realtime.ts` | `subscribeToBranchRealtime` + `useErpRealtimeRefresh`، تجميع 80ms لكل انفجار تغييرات، حدث `ms-erp-data-changed` | 36 جدولًا في القائمة + Realtime الحيّ 37 |
| `money.ts` | عرض المبالغ وإشارات أرصدة الأطراف وGL | لا تُعكس الإشارة يدويًا في الشاشات |
| `format.ts` / `labels.ts` | تنسيق التواريخ وتسميات الحالات/الأنواع | — |
| `pdf.ts` / `invoiceDocument.ts` / `export.ts` | طباعة A4، مشاركة PDF، تصدير Excel | أزرار موحّدة |
| `attachments.ts` (+component) | reserve → upload → finalize → signed URL | مخزن خاص، 20MB، allowlist |
| `referencePreload.ts` | تحميل مسبق لمراجع الصفحة عند hover/focus | يقلل زمن أول رسم |
| `errorLog.ts` | `installGlobalErrorLogging` + `logAppError` → `public.error_logs` | فشل التسجيل لا يكسر الشاشة |

## 7) مسار تنفيذ نموذجي (فاتورة بيع مباشرة)
```
SalesInvoicePage (form + allocations)
  → supabase.rpc("create_sales_invoice_one_step", {...})     [اختياري: مسودة ثم]
  → supabase.rpc("post_sales_invoice", {p_invoice_id})
      → public.post_sales_invoice  (SECURITY INVOKER، تفويض فقط)
          → private.post_sales_invoice_impl (SECURITY DEFINER)
              ├─ has_permission('sales.post' + 'accounting.journal.post')
              ├─ قفل الصف (FOR UPDATE) + advisory lock لكل (مخزن، صنف، متغيّر)
              ├─ فحص كمية متاحة + FIFO unit cost
              ├─ stock_movements (quantity_out) + تحديث unit_cost للتخصيص
              ├─ مجمّع القيد: 1200 / 4100 / [6120 خصم] / [2200 ضريبة] / 5100 مقابل 1300|1320|1330
              ├─ private.post_journal_impl (توازن + فترة + حساب + مركز تكلفة)
              ├─ ربط stock_movements.journal_id + documents.status='posted'
              └─ audit_log('sales_invoice.posted')
  → realtime يبثّ التغيير ⇒ useErpRealtimeRefresh يبطل الكاش المحلي
```
نفس النمط يتكرر في: المشتريات، المرتجعات، الخزينة، المخزون (تحويل/جرد)، التصنيع، التعهيد، الرواتب، القيود اليدوية.

## 8) معالجة الأخطاء
| الطبقة | الآلية |
|---|---|
| قاعدة البيانات | `raise exception … using errcode = '42501'|'22023'|'23514'|'P0002'` — كل رفض يحمل SQLSTATE صريحًا يُختبر في `tests/db` |
| الواجهة | `getDatabaseError(error, language)` يترجم أشهر الأكواد إلى عربي/إنجليزي (`src/lib/erp.ts` سطر 82+) |
| حدود الشاشة | `WorkspaceErrorBoundary` لكل تبويب (عزل خطأ تبويب عن الآخر) |
| السجلات | `error_logs` + شاشة `ErrorLogsPage` داخل الإعدادات (صلاحية `settings.manage`) |
| Bootstrap | مراحل `session → branches → modules → ready` مع سجلات `[boot]` في الكونسول لتشخيص بطء الدخول |

## 9) واجهات التعاقد (Contracts) التي تحرس المعمارية
- `npm run typecheck` = `tsc -b --pretty` بـ`strict` + `noUnusedLocals`/`noUnusedParameters`.
- `npm run check:all` = 75 فحصًا يُشغَّل قبل `build` (`prebuild`).
- `tests/db/*.test.mjs` تعيد تشغيل 498 هجرة على PGlite ثم تختبر RLS والتوازن والرفض.
- `deno check` لملفّي الحافة فقط (أي دالة جديدة لا تُفحص حتى تُضاف إلى `ci.yml`).

## 10) ما لا يوجد في المعمارية (تصريحًا)
- لا مكتبة Routing، لا Redux/Zustand/Context عام، لا i18n library (قاموس يدوي `src/i18n.ts`).
- لا اختبارات وحدة/واجهة آلية (لا Vitest/Jest/Playwright) — لا `npm test` ولا `npm run lint`.
- لا طبقة API وسيطة: الواجهة تتحدث مع PostgREST مباشرة، والصلاحية تُفرض في RLS/RPC لا في الواجهة.
