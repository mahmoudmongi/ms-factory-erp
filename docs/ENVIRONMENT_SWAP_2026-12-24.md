# تبديل البيئتين Test ⇄ Production — خطة التنفيذ والتحقق

**التاريخ:** 2026-12-24 (تحديث 2026-12-25) · **الحالة:** منفَّذ للمسار الحرج — المستودع مدفوع، أسرار GitHub مُبدّلة، إعدادات Auth مضبوطة للمشروعين، والـWorkerان منشوران (Production على `zscquw`، التطوير على `kgnuc`). **المتبقي:** Storage/Realtime/pg_cron على Test وتنظيف بيانات QA؛ راجع `docs/SUPABASE_CUTOVER_CHECKLIST_2026-12-25.md`.
**السبب:** بيانات التشغيل الصحيحة موجودة على المشروع `zscquwqjcjdzswbwzvsc` (كان اسمه Test)، والمشروع `kgnucuzqiauufyiageez` (كان Production) يحمل بيانات QA قديمة. المطلوب قلب الدورين دون نقل بيانات.

> هذا التبديل **لا ينقل صفًا واحدًا**. الذي يتغيّر: أي مشروع يسمّى Production، وأي مفتاح/سرّ/Worker يشير إليه.

## 1) الخريطة النهائية

| العنصر | Production | Test |
|---|---|---|
| Supabase project ref | `zscquwqjcjdzswbwzvsc` | `kgnucuzqiauufyiageez` |
| API URL | `https://zscquwqjcjdzswbwzvsc.supabase.co` | `https://kgnucuzqiauufyiageez.supabase.co` |
| Publishable key | `sb_publishable_Ju3OXU8yxb1r7n5BRbft9Q_MvN-pVC1` | `sb_publishable_eF8ZQkbFkVgLkSqgfcvRPA_KOgbt-m_` |
| Cloudflare Worker | `ms-factory-erp` | `ms-factory-erp-dev` |
| GitHub secret `PRODUCTION_DATABASE_URL` | رابط zscquw (direct أو pooler) | — |
| GitHub secret `TEST_DATABASE_URL` | — | رابط kgnuc |
| B2 backup target | zscquw | لا يُنسخ آليًا |

## 2) ما تغيّر في المستودع (منفَّذ)

- **14 workflow**: `production-deploy`, `preview-deploy`, `backup`, `production-migrate`, `production-audit`, `production-parity-dryrun`, `deploy-username-login`, `test-migrate`, `test-import-mj56`, `test-cleanup`, `test-reset-defaults`, `test-sql-read`, `test-data-repair`, `perf-test`.
  - حاجز الرفض في كل ملف انقلب: `production-deploy` يرفض الآن `kgnucuz…`، و`test-*` ترفض الآن `zscquw…`، و`preview-deploy` يرفض `zscquw…`.
  - مفتاحا publishable تبدّلا بين ملفَي النشر.
  - `schema-compare.yml` و`schema-parity-dump.yml` لم يتغيرا لأنهما يقرآن الأسرار فقط.
- **3 سكربتات**: `check-env-isolation.mjs` (PRODUCTION=zscquw، TEST=kgnuc)، `check-env-isolation-tests.mjs` (الحالات الثماني)، `check-backup-db.mjs` (projectRef=zscquw، wrongProject=kgnuc).
- **15 workflow** بعد ضم دفعة 2026-12-24 البعيدة: أُضيف `test-deploy-username-login.yml` (كان ينشر على zscquw) وحُوّل إلى kgnuc.
- **دمج بعيد:** دُمجت ~100 commit من جلسة أخرى (دورة المحاسبة، تحديد معدل الدخول، 11 هجرة، واجهة)؛ هجرة الأمان أُعيد ترقيمها إلى `20261224170000` لتصادم الختم مع `20261224150000_party_code_single_word_prefix.sql`، ولتبقى الأخيرة في الترتيب بعد كل ما قد يعيد إنشاء views.
- **الوثائق الحالية**: README، AGENTS، ARCHITECTURE، DATABASE_ENVIRONMENTS، BACKUP_RUNBOOK، MASTER_CONTEXT، DECISIONS_LOG، EXECUTION_STATE، مهارة Supabase.
- **لم تُمس** السجلات التاريخية (`PROJECT_LOG` القديم، `docs/audit/*`، `FINAL_*`، بنود DELIVERY_ROADMAP المؤرخة، UAT).

## 3) الخطوات الخارجية المتبقية (بالترتيب)

### أ) GitHub — الأسرار
1. Settings → Secrets and variables → Actions.
2. انسخ قيمة `PRODUCTION_DATABASE_URL` الحالية جانبًا (ستصبح قيمة Test).
3. `PRODUCTION_DATABASE_URL` ← رابط **zscquw** (direct `db.zscquw….supabase.co` أو pooler `postgres.zscquw…`).
4. `TEST_DATABASE_URL` ← رابط **kgnuc**.
5. لا تغيّر `CLOUDFLARE_*` أو `B2_*` أو `SUPABASE_ACCESS_TOKEN`.
6. تحقق: شغّل `production-audit` (يجب أن يقرأ zscquw) و`test-sql-read` (يجب أن يقرأ kgnuc).
7. تحقق من الحواجز: `test-reset-defaults` و`test-cleanup` يجب أن **يرفضا** أي رابط zscquw.

### ب) Supabase — المشروعان
1. أعد تسمية العرض: zscquw ← `MS-Factory-ERP`، وkgnuc ← `MS-Factory-ERP-QA` (تسمية فقط).
2. Auth لكل مشروع: Site URL وRedirect URLs (الإنتاج ← `https://ms-factory-erp.msfsys.workers.dev`، التجربة ← `https://ms-factory-erp-dev.msfsys.workers.dev` + localhost)، ومدة JWT، وSMTP، وسياسة كلمات المرور المسربة.
3. Edge Functions: `admin-create-user` و`username-login` على zscquw (الموجود v10/v4) — تحقق أن المصدر مطابق للمستودع؛ وعلى kgnuc انشر النسخة الحالية من المستودع (الموجود v5/v5 أقدم). اضبط `APP_ORIGIN` لكل مشروع (الافتراضي يضم الـWorkerين، فالخطوة اختيارية لكنها أفضل).
4. Storage: تحقق من `ms-factory-branding` (عام) و`ms-factory-attachments` (خاص) على المشروعين؛ انقل الكائن الوحيد الموجود إن لزم.
5. Realtime: zscquw مفعّل على 37 جدولًا ✅؛ تحقق من kgnuc.
6. pg_cron: zscquw فيه `renew-open-financial-periods` كل ساعة ✅؛ أنشئ مثيله على kgnuc.
7. Vault/أسرار المشروع: راجعها على المشروعين (لا توجد إشارات لمعرّف المشروع داخل دوال zscquw أو cron — تم التحقق).
8. النسخ الاحتياطي داخل Supabase: راجع الجدولة لكل مشروع.

### ج) Cloudflare
1. انشر `ms-factory-erp-dev` أولًا (يبني على kgnuc) عبر `preview-deploy`.
2. ثم انشر `ms-factory-erp` (يبني على zscquw) عبر `production-deploy`.
3. تحقق أن حزمة الإنتاج تحوي zscquw فقط، وحزمة التطوير تحوي kgnuc فقط (الحاجزان يفعلان ذلك تلقائيًا).
4. راجع Workers Builds إن كان أي ربط تلقائي ما زال قائمًا؛ الدومينات/المسارات لا تتغير.

### د) القاعدة الجديدة Test (kgnuc)
قبل استخدامها للتطوير: نظّف بيانات QA أو أعد ضبطها، ثم طبّق الهجرات الناقصة، وتأكد من الفترة المالية المفتوحة وRealtime وcron. لا تستخدمها لتجارب مالية قبل ذلك.

## 4) التحقق (إلزامي قبل إعلان الاكتمال)

```bash
npm run typecheck
npm run check:all                 # يشمل check:env-isolation وcheck:env-isolation-tests وcheck:backup-db
npm run test:db                   # 156/156 على PGlite
```

- بناء الإنتاج: `grep` على `dist/assets/*.js` ⇒ يجب أن يوجد `zscquw…` ولا يوجد `kgnuc…` (والعكس للتطوير).
- حي: دخول → لوحة تحكم → فتح مستند → مسودة/ترحيل مستند اختباري ثم عكسه → طباعة/تصدير → Realtime.
- `backup.yml` (تشغيل يدوي) ينسخ من zscquw ويُظهر manifest سليمًا.
- `production-audit` و`test-sql-read` يقرآن المشروع الصحيح.
- `test-reset-defaults`/`test-cleanup` يرفضان zscquw (اختبار حاجز صريح).

## 5) التراجع

1. أعد السرّين إلى قيمهما السابقة.
2. أعد نشر نسخة Worker السابقة من Cloudflare (Versions → Rollback) أو أعد الـcommit السابق ثم انشر.
3. لا تُعِد تشغيل أي workflow تدميري أثناء التراجع.
4. القاعدتان لم تتغيرا بنيويًا في هذا التبديل (ما عدا هجرة إصلاح `security_invoker` التي طُبّقت على zscquw)، فبيانات التشغيل محفوظة في مكانها.

## 6) مخاطر معروفة

- **حواجز الحذف**: أي سهو في `test-reset-defaults`/`test-cleanup` قد يمحو الإنتاج. اختبرهما بعد تبديل الأسرار قبل أي استخدام.
- **جلسات الدخول**: تُقطع مرة واحدة؛ الحسابات موجودة على zscquw (3 ملفات، منها `mahmoud.mongy`) وعلى kgnuc حسابات QA.
- **انحراف المستودع**: zscquw تحمل جدولًا ودوالًا غير موجودة في `supabase/migrations` (`login_rate_limits` + 5 دوال) وسجل هجرات 445 مقابل 480 ملفًا — يلزم مصالحة قبل الترقية.
- **PWA**: التنقل network-first فلا يبقى تطبيق قديم عالقًا؛ ومع ذلك يُفضّل إجبار التحديث بعد النشر.
- **الخطة المجانية**: مشروعان نشطان فقط؛ لا مساحة لمشروع ثالث.

## 7) قائمة الحالة

- [x] هجرة إصلاح `security_invoker` + سحب `anon` (zscquw) وتحقّق حي.
- [x] قلب المعرّفات في المستودع + الوثائق الحالية.
- [x] دمج دفعة 2026-12-24 البعيدة وتحويل الـworkflow الجديد إلى kgnuc.
- [x] تبديل أسرار GitHub (أقرّه المالك 2026-12-25).
- [ ] التحقق من الأسرار بتشغيل قراءة فقط (`production-audit` و`test-sql-read`).
- [ ] إعدادات Supabase (تسمية/Auth/دوال/Storage/Realtime/cron).
- [ ] نشر Worker التطوير ثم الإنتاج.
- [ ] تحقق حي وقبول.
- [ ] تحديث `PROJECT_LOG` بحالة الاكتمال.

> **الأسماء بعد التبديل:** Production = `MS-Factory-ERP` (zscquw)، Test = `MS-Factory-ERP-QA` (kgnuc).
