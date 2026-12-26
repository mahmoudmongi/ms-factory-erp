# المراجعة الأمنية الشاملة — تسليم نهائي

> **تحديث 2026-12-26 (الموجة 1 مُنفَّذة):** البنود P1-1…P1-4 **مغلقة** على Test وProduction بهجرات
> `20261226090000` … `20261226093000` (سجل الهجرات 4 صفوف، نسخة احتياطية `51879681068` قبل التطبيق)،
> و`APP_ORIGIN` مضبوط على المشروعين. التحقق الحيّ: تعديل/حذف قيد مرحَّل ⇒ `42501`، تعديل سطر في قيد مرحَّل
> يُسجَّل في `audit_log`، `TRUNCATE/TRIGGER/REFERENCES` لـ`authenticated` = 0 جدولًا، وأصل `localhost` لم يعد
> يُردّ في CORS. التفاصيل في `PROJECT_LOG.md` (بند 2026-12-26 — تنفيذ الموجة 1).

> **التاريخ:** 2026-12-26 (القاهرة) · **النطاق:** الإنتاج `zscquw…` قراءةً حيّة + الكود المصدر + الـworkflows + التبعيات
> **المنهجية:** `security-and-hardening` (Threat model + OWASP) · قواعد `ms-factory-supabase-expert` (RLS/definer/anon) · فحص ثابت Semgrep

## 0) الحكم النهائي

| البند | التقييم |
|---|---|
| **جاهزية أمنية للتشغيل** | **نعم** بعد إغلاق الموجة 1 — لم تبقَ سوى تحسينات P2/P3 |
| **بنية العزل (RLS/الأدوار)** | ممتازة — 106/106 جدولًا بـRLS، صفر صلاحيات `anon`، صفر سياسة `using(true)` |
| **الأسرار والتبعيات** | نظيفة — لا سرّ في Git، `npm audit` = 0، Semgrep = 0 (ERROR/WARNING) |
| **الخطر الأكبر (مغلق)** | `TRUNCATE` على 69 جدولًا لـ`authenticated` (RLS لا تحمي TRUNCATE) ⇒ 0 الآن |
| **الخطر المحاسبي (مغلق)** | لا حارس على القيود المرحَّلة ⇒ حارس + تدقيق على السطور |

## 1) ما شُغّل فعلًا (أدلة قابلة للتكرار)

| الفحص | الأداة | النتيجة |
|---|---|---|
| كتالوج الصلاحيات الحيّ | استعلامات `pg_catalog` على Production | 106 جدولًا (كلها RLS) · 191 سياسة · 0 صلاحية `anon` · 0 دالة تنفَّذ بـ`anon` · 11 view بـ`security_invoker` |
| دوال `SECURITY DEFINER` | `prosecdef` + `proconfig` | 270 دالة، **0** بلا `search_path` صريح؛ 91 بـ`public, private, pg_temp` و15 بـ`public, pg_temp` |
| وظائف «غير محمية» | تحليل نص الدالة | 6 دوال عامة بلا فحص صلاحية داخلي: 3 منها `service_role` فقط، و3 تُفوّض إلى دالة محمية ✅ |
| عزل الفروع/المنظمات | مسح كل سياسات SELECT على جداول فيها `branch_id` | سياسة واحدة بلا فلتر فرع (`notifications_select_own`) وهي **أضيق** (`user_id = auth.uid()`) ✅ |
| دوال تأخذ `p_branch_id` بلا فحص | مسح 3 نتائج | الثلاث تُفوّض لدوال محمية ✅ (لا IDOR) |
| CORS حيّ | `OPTIONS` على `username-login` بأصل دخيل | الأصل الدخيل **لا يُردّ** ✅ — و`localhost` كان يُردّ ❌ (أُغلق) |
| `anon` على RPC حسّاس | `POST /rest/v1/rpc/post_journal` بمفتاح anon | **401** ✅ |
| وصول مخطط `private` عبر REST | `POST /rest/v1/rpc/post_journal_impl` | **404** ✅ (غير مكشوف) |
| إعدادات Auth الحيّة | `GET /auth/v1/settings` بمفتاح publishable | `disable_signup=true` · `mailer_autoconfirm=false` · مزوّد واحد (email) ✅ |
| فحص ثابت | Semgrep `p/security-audit` + `p/secrets` | **0** ملاحظة ERROR/WARNING على `src/`, `supabase/functions/`, `scripts/` |
| التبعيات | `npm audit` | **0** ثغرات |
| الـworkflows | قراءة 22 ملفًا | لا `pull_request_target`، لا طبع أسرار؛ `ci.yml` وحده بلا `permissions:` ❌ |
| أسرار في Git | `git ls-files` + مسح أنماط | الملف المتتبَّع الوحيد `.env.example` بقيم وهمية ✅ |

## 2) لوحة النتائج

| المجال | الحالة | ملاحظة |
|---|---|---|
| المصادقة (Auth) | 🟢 جيد | تسجيل مغلق، تأكيد بريد، حد محاولات 5/15د بمفتاح HMAC، أخطاء موحّدة |
| التصريح (AuthZ / RLS) | 🟢 جيد جدًا | كل جدول بـRLS، الكتابة على المسودات فقط وبصلاحية |
| صلاحيات قاعدة البيانات | 🟢 مُصلح | سُحبت `TRUNCATE/REFERENCES/TRIGGER` من `authenticated`/`anon` |
| دوال `SECURITY DEFINER` | 🟢 جيد | فحوص صلاحية/فرع/توازن/فترة داخل الترحيل |
| ثبات القيود المرحَّلة | 🟢 مُصلح | حارس على الترويسة + تدقيق كل تعديل سطر |
| Edge Functions | 🟢 مُصلح | `APP_ORIGIN` مضبوط، لا `localhost` |
| الواجهة (XSS) | 🟢 جيد | لا `innerHTML`/`dangerouslySetInnerHTML`/`eval` |
| جلسات المستخدم | 🟠 P2 | JWT في `localStorage` + CSP فيها `unsafe-inline` |
| الملفات/Storage | 🟢 جيد | حاوية خاصة + MIME مسموح + سقف 20MB + RLS |
| التصدير | 🟠 P2 | XLSX آمن؛ CSV واحد بلا تحييد صيغ |
| CI/CD | 🟠 P2 | `contents: read` في 21/22؛ الإجراءات بوسم لا SHA |
| التدقيق | 🟢 جيد | `audit_log` + مشغّلات HR/الرواتب + تدقيق سطور القيود المرحَّلة |
| الإتاحة | 🟠 P2 | لا تحديد معدل على واجهات البيانات |
| الخصوصية (PII) | 🟡 P3 | بلا سياسة احتفاظ/حذف |

## 3) الملاحظات P1 — **مغلقة**

### P1-1 · `TRUNCATE` على 69 جدولًا لـ`authenticated` — مُغلق
- **الدليل قبل:** `has_table_privilege('authenticated', …, 'TRUNCATE')` = صحيح على `journals`, `journal_lines`, `documents`, `stock_movements`, `chart_of_accounts`, `audit_log`, `parties`, `profiles`, `hr_payroll_items` … (69 جدولًا).
- **الإصلاح:** `20261226090000_revoke_truncate_from_authenticated.sql` يسحب الثلاثة من `authenticated` و`anon` ويعدّل `ALTER DEFAULT PRIVILEGES`.
- **بعد:** 0 جدولًا. **حارس:** `tests/db/table-privileges.test.mjs`.

### P1-2 · لا حارس على القيود المرحَّلة — مُغلق
- **الدليل قبل:** `journals` و`journal_lines` بلا أي مشغّل؛ الحماية سياسة RLS وحدها، و`service_role` والدوال `SECURITY DEFINER` تتجاوزها.
- **الإصلاح:** `20261226091000_guard_posted_journals.sql`:
  - `journals_guard_posted` يرفض UPDATE/DELETE على قيد `posted` (`42501`).
  - `journal_lines_audit_posted` يسجّل كل تعديل سطر في قيد مرحَّل في `audit_log`.
  - استثناء واحد صريح `erp.allow_posted_edit='on'` يستخدمه مسار الحذف الإداري المُدقَّق.
- **قرار نطاق:** حظر تعديل السطور **لم** يُطبَّق لأن دوال `edit_posted_*` المعتمدة (بصلاحية `sales.post`/`purchases.post` + تدقيق) تعمل عبر تعديل سطور القيد؛ حظرها كان يُسقط 37 اختبارًا ويكسر تعديل الفواتير المرحَّلة. البديل: تدقيق كامل.
- **تحقق حيّ على Production:** تعديل الترويسة ⇒ `42501 Posted journals are immutable…`، الحذف ⇒ `42501 Posted journals cannot be deleted…`، تعديل سطر ⇒ مسموح + صف تدقيق.

### P1-3 · `APP_ORIGIN` غير مضبوط — مُغلق
- **الدليل قبل:** `OPTIONS` بأصل `http://localhost:5173` يُردّ.
- **الإصلاح:** `supabase-function-secrets.yml` (يدوي، هدف محدد) يضبط `APP_ORIGIN` على المشروعين؛ وأُزيل `localhost` من `DEFAULT_ORIGINS` في الدالتين.
- **بعد:** أصل `localhost` لم يعد يُردّ (يُعاد أصل الإنتاج فيمنعه المتصفح).

### P1-4 · الرواتب قابلة للتعديل بعد الترحيل — مُغلق
- **الدليل قبل:** سياسات `hr_payroll_items` تشترط الصلاحية والفترة فقط، بلا فحص حالة؛ وسياسة الفترات تسمح بتغيير الحالة.
- **الإصلاح:** `20261226092000` + `20261226093000`: البنود والفترات قابلة للكتابة المباشرة في حالة `draft` فقط (الاعتماد والترحيل عبر RPC).
- **تحقق:** `tests/db/hr_payroll.test.mjs` 7/7 + الحزمة الكاملة 170/170.

## 4) الملاحظات P2 (مفتوحة)

| # | الملاحظة | الإصلاح |
|---|---|---|
| P2-1 | الجلسة في `localStorage` + CSP `script-src 'unsafe-inline'` | إزالة `unsafe-inline` عبر hash للـscript المضمّن؛ لاحقًا كوكي HttpOnly |
| P2-2 | 220 دالة `private.*` قابلة للتنفيذ بـ`authenticated` (المخطط غير مكشوف عبر REST — 404) | `revoke execute on all functions in schema private from authenticated, anon` |
| P2-3 | حقن صيغ في تصدير CSV للوحة التحكم | تحييد `= + - @` |
| P2-4 | `ci.yml` بلا `permissions:` | `permissions: contents: read` |
| P2-5 | سياسة كلمة المرور غير متسقة (8 مقابل 10) | توحيد على 10 + تعقيد |
| P2-6 | لا HSTS في `public/_headers` | إضافة `Strict-Transport-Security` |
| P2-7 | لا تحديد معدل على واجهات البيانات | Rate limiting على Cloudflare |
| P2-8 | حقول `profiles` قابلة للتعديل الذاتي | منح UPDATE على أعمدة محددة |

## 5) الملاحظات P3

| # | الملاحظة | الإصلاح |
|---|---|---|
| P3-1 | `error_logs` INSERT مفتوح لأي مستخدم مصادق | تقييد `user_id = auth.uid()` |
| P3-2 | الإجراءات مثبّتة بوسم (`@v4`) لا SHA | تثبيت بـSHA + Dependabot |
| P3-3 | 91 دالة definer بـ`search_path = public, private, pg_temp` | توحيد على `''` |
| P3-4 | `audit_log` لا يسجّل القراءات | تسجيل قراءات التقارير إن لزم الامتثال |
| P3-5 | لا سياسة احتفاظ/حذف PII | قرار مالك + مسار حذف |
| P3-6 | `document_number_sequences`/`login_rate_limits` بلا سياسات | مقصود وصحيح (خادم فقط) |

## 6) ما تم التحقق من سلامته

1. **العزل:** 106/106 جدولًا بـRLS · 0 صلاحيات لـ`anon` · 0 دالة لـ`anon` · 11/11 view بـ`security_invoker` · 0 سياسة `using(true)` · كل سياسات SELECT على جداول فيها `branch_id` مقيّدة بالفرع/الصلاحية.
2. **الكتابة على المستندات والقيود:** مشروطة بـ`status='draft'` **و**صلاحية على الفرع.
3. **`post_journal_impl`:** مصادقة، صلاحية، مسودة، فرع، سطرين، توازن، صحة الحساب، مركز التكلفة، اتجاه المدين/الدائن، فترة مفتوحة واحدة.
4. **RBAC:** جداول الأدوار قراءة فقط ⇒ لا تصعيد عبر الجداول.
5. **`admin-create-user`:** فحص `users.manage`، نطاق الفروع، منع تعديل الذات، منع منح `super_admin` لغير السوبر، منع تجاوز صلاحيات المانح، كلمة مرور ≥10.
6. **`username-login`:** حد 5 محاولات/15د بمفتاح HMAC، أخطاء موحّدة، لا تسجيل لكلمات المرور.
7. **الملفات:** حاوية خاصة + RLS على `storage.objects` + MIME + سقف 20MB + حجز قبل الرفع.
8. **الواجهة:** لا `innerHTML`/`eval`؛ الطباعة عبر استنساخ DOM؛ XLSX يكتب `inlineStr`؛ Service Worker لا يخزّن `/rest` ولا `/auth`.
9. **الأسرار:** لا سرّ في المستودع، ولا `service_role` في `VITE_*`.
10. **التبعيات:** `npm audit` = 0 · Semgrep = 0.

## 7) خطة العمل

### الموجة 1 — P1 ✅ مُنفَّذة 2026-12-26
هجرات `20261226090000`…`20261226093000` + `APP_ORIGIN` + حراس اختبار. نسخة احتياطية `51879681068`.

### الموجة 2 — P2 (2–3 أيام)
| # | العمل | معيار القبول |
|---|---|---|
| 2.1 | سحب `EXECUTE` على `private` من `authenticated`/`anon` | 0 دالة `private.*` قابلة للتنفيذ |
| 2.2 | تحييد صيغ CSV + اختبار | اسم يبدأ بـ`=` لا يُنفَّذ في Excel |
| 2.3 | `permissions` في `ci.yml` | CI أخضر |
| 2.4 | CSP بلا `unsafe-inline` + HSTS | الصفحة تعمل بلا أخطاء CSP |
| 2.5 | سياسة كلمة مرور موحّدة (10 + تعقيد) | كلمة 8 تُرفض |
| 2.6 | تقييد أعمدة `profiles` | تعديل `username`/`is_active` ذاتيًا يُرفض |
| 2.7 | Rate limiting على Cloudflare | 429 بعد العتبة |

### الموجة 3 — P3 (أسبوع)
تثبيت الإجراءات بـSHA · توحيد `search_path` · تقييد `error_logs` · سياسة PII · فحص دوري (audit + semgrep).

## 8) بوابة «التسليم النهائي»
- [x] P1-1…P1-4 مغلقة ومُثبتة باختبار سلبي حيّ على Production.
- [x] `test:db` 170/170 · `check:all` 75/75 · CI أخضر.
- [x] اختبار حيّ: تعديل قيد مرحّل يُرفض، تعديل سطر يُدقَّق.
- [x] توثيق التشغيلات في `PROJECT_LOG.md`.
- [ ] إغلاق P2 (الموجة 2) — يحتاج موافقة.
- [ ] توقيع المالك على UAT.
