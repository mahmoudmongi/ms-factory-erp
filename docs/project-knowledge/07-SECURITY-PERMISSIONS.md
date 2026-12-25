# 07 — SECURITY & PERMISSIONS · MS Factory ERP

## 1) الأدوار (11) — حيّة من `roles`
`super_admin` · `admin` · `accountant` · `sales` · `storekeeper` · `production` · `subcontract_manager` · `hr_manager` · `quality_inspector` · `quality_supervisor` · `quality_manager`

## 2) الصلاحيات (42) — حيّة من `permissions`
| المجموعة | الأكواد |
|---|---|
| لوحة | `dashboard.view` |
| مبيعات | `sales.view`, `sales.create`, `sales.approve`, `sales.post` |
| مشتريات | `purchases.view`, `purchases.create`, `purchases.approve`, `purchases.receive`, `purchases.post` |
| أطراف/أصناف/مخازن | `parties.view/manage`, `products.view/manage`, `warehouses.view/manage` |
| مخزون | `inventory.view`, `inventory.move`, `inventory.adjust` |
| تصنيع/تعهيد | `production.view/manage`, `subcontracting.view/manage` |
| جودة | `quality.view`, `quality.inspect`, `quality.approve`, `quality.rework.manage`, `quality.catalog.manage` |
| محاسبة | `accounting.view`, `accounting.journal.create`, `accounting.journal.post`, `accounting.budget.manage/approve/close` |
| خزينة | `treasury.view`, `treasury.manage` |
| HR | `hr.view`, `hr.manage`, `hr.payroll.post` |
| إعدادات/مستخدمون/تقارير | `settings.view/manage`, `users.view/manage`, `reports.view` |

**طبقتان للصلاحية:** دور (RBAC) + وصول لكل وحدة/فرع (`user_module_access.access_level ∈ none|read|write`). الواجهة تقرأ الوحدات من `get_my_module_access(p_branch_id)`، والخادم يفرض `private.has_permission(code, branch)`.

## 3) توزيع فعلي على البيانات الحيّة
- مستخدم واحد (`profiles.is_active = true`) وله `super_admin` (`user_roles` = 1 صف) وكل الوحدات `write` (15 صفًا في `user_module_access`).
- **لذلك كل اختبارات الرفض (صلاحية ناقصة) غير قابلة للتنفيذ على هذه البيانات**؛ تُغطى فقط في `tests/db/rls-permissions.test.mjs` على PGlite.

## 4) RLS — الأرقام والنمط
| المؤشر | القيمة |
|---|---|
| جداول عليها RLS | 106 / 106 |
| سياسات | 191 (SELECT 104 · INSERT 42 · UPDATE 41 · DELETE 4) |
| مبنية على `has_permission` / `has_any_permission` / `has_org_permission` | 62 / 61 / 22 |
| مبنية على العضوية/الملكية | 46 |
| `anon` على جداول | **0** |
| `anon` على دوال | **0** |
| `authenticated` يكتب على `stock_movements`/`journals`/`journal_lines` | **لا** (مسحوبة) |

النمط: `(select auth.uid())` لتحسين الخطة + `(select private.has_permission('x.view', branch_id))` بدل المناداة لكل صف، وبعض السياسات أُعيدت كتابتها كـsemi-join (`20261215180000_rls_permission_semi_join`).

## 5) الدوال: `SECURITY DEFINER` و`search_path`
- 265 دالة في `private` — الغالبية `SECURITY DEFINER` مع `search_path = ''` (أو `public, private, pg_temp` في دوال قديمة قليلة مثل `post_journal_impl`).
- كلها مسحوبة من `public` و`anon` (`harden_private_function_execute`, `revoke_public_execute_from_private_trigger_functions`, `revoke_public_execute_from_draft_mutation_impls`).
- الأغلفة العامة `SECURITY INVOKER` لا تفعل شيئًا غير تمرير المعاملات بعد التحقق من الهوية.
- Views: 11/11 `security_invoker` (+`security_barrier` في 5 منها). **درس مهم:** `CREATE OR REPLACE VIEW` بدون `WITH (security_invoker=…)` **يُفقد** الخيار؛ حدث فعلًا في `20261223150000_schema_parity_union` وأُصلح في `20261224170000`. الحارس الدائم: `tests/db/table-privileges.test.mjs` يفشل عند أي view بدون `security_invoker` أو أي دالة قابلة للتنفيذ من `anon`.

## 6) المصادقة والحد من المحاولات
| البند | التفصيل | الدليل |
|---|---|---|
| مزوّد الدخول | بريد + كلمة مرور فقط (`disable_signup=true`) | `SUPABASE_CUTOVER_CHECKLIST_2026-12-25.md` |
| إنشاء المستخدمين | Edge `admin-create-user` فقط (service role في الخادم) | `supabase/functions/admin-create-user/index.ts` |
| تسجيل الدخول بالاسم | Edge `username-login` يحوّل الاسم→بريد | نفس المجلد |
| حد المحاولات | 5 محاولات / 900 ثانية ثم حجب 900 ثانية؛ المفتاح HMAC(SHA-256) لـ`username|ip` بمفتاح سرّي (`p.retention_seconds` للتنظيف) | `20261224152000_login_rate_limit` + `consume_login_attempt`/`reset_login_attempts`/`cleanup_login_rate_limits` |
| تناظر رسائل الخطأ | `"Invalid username or password"` دائمًا (منع تعداد الحسابات) | `username-login/index.ts` |
| صفوف الحد الحيّة | 8 صفوف في `login_rate_limits` | استعلام حيّ |
| Leaked password protection | **غير مفعّل** (يحتاج خطة مدفوعة) — مخاطرة مقبولة بقرار مالك 2026-12-21 | `docs/EXECUTION-CONTINUITY.md` |

## 7) اعتبارات خادم Edge
- `APP_ORIGIN` يحدد allowlist CORS؛ الافتراضي يضم دومينَي الـWorkerين + localhost. **غير مضبوط ⇒ لا `*`** (سلوك آمن).
- `admin-create-user` يتحقق من: جلسة صالحة → `profiles.is_active` → وجود دور → `users.manage` → عدم منح صلاحية أعلى من المُنشئ → Super Admin فقط يمنح Super Admin → لقطة/rollback عند التحديث.
- **لا حد محاولات مدمج في `username-login` سابقًا؛ أُضيف في 2026-12-24** ويستخدم RPC خدميًا.

## 8) حماية البيانات
| البند | الحالة |
|---|---|
| مخزن المرفقات | `ms-factory-attachments` **خاص** + روابط موقّعة قصيرة + تحقق حجم/MIME + دورة reserve→upload→finalize | 
| مخزن الهوية | `ms-factory-branding` **عام** (شعار فقط) |
| أسرار في الواجهة | لا `service_role` ولا أي سر في `VITE_*`؛ حزمة الإنتاج تُفحص آليًا بأنها لا تحوي مرجع Test والعكس |
| بيانات مستخدمين في البناء | لا شيء: المفتاح publishable فقط |
| سجلات التدقيق | كل ترحيل يكتب `audit_log` مع `before/after` JSONB |
| أخطاء لا تكشف أسرارًا | `getDatabaseError` يترجم الأكواد ولا يعرض SQL/أسماء أعمدة داخلية |

## 9) ثغرات/مخاطر أمنية مكتشفة في هذه الدراسة
1. **عزل البيئات مكسور في هذه البيئة (حرج):** `TEST_DATABASE_URL` و`PRODUCTION_DATABASE_URL` يشيران إلى نفس المشروع `zscquwqjcjdzswbwzvsc`. حواجز الـworkflows تمنع الكتابة فعلًا (تتحقق من host+user بدقة) لكن أي سكربت محلي يعتمد على `TEST_DATABASE_URL` سيصيب الإنتاج. التفصيل في `11-ISSUES-RISKS.md` (SEC-01).
2. **`public` schema مكشوف عبر PostgREST:** الجداول الـ106 عليها RLS (جيد)، لكن **`private`** يحوي 265 دالة؛ الاعتماد على أن `private` غير مُدرج في exposed schemas لم يتم التحقق منه عبر API في هذه الجلسة (لا يوجد `SUPABASE_ACCESS_TOKEN`). يجب تأكيده من لوحة Supabase أو `supabase-config-report.yml` (OPEN-03).
3. **دوال `private` قابلة للتنفيذ من `authenticated`** في بعض الحالات القديمة: مسحوبة الآن لكن لا يوجد فحص آلي شامل يمنع أي منح مستقبلي (الموجود يفحص `anon` فقط).
4. **`login_rate_limits` جدول عادي في `public`** بمفتاح HMAC — لا يحتوي بيانات شخصية بصيغة مقروءة (جيد) لكنه يعتمد على سرّ pepper يُقرأ من متغيرات بيئة الدالة؛ تأكد من ضبطه في المشروعين.
5. **لا MFA** للمديرين، و**لا SMTP مخصص** ⇒ إعادة تعيين كلمة المرور تعتمد على بريد Supabase.
6. **كلمة مرور بحد أدنى 8** بدون تعقيد إجباري؛ لا سياسة انتهاء جلسة صريحة في الواجهة (JWT 3600s).

## 10) ما لا تستطيع الواجهة إخفاءه
إخفاء زر لا يُعد تصريحًا. كل عملية كتابة تمر برفض خادمي قابل للاختبار: `tests/db/rls-permissions.test.mjs` يثبت أن محاسبًا على فرعٍ لا يقرأ قيود فرع آخر.
