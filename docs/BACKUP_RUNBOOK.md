# النسخ الاحتياطي الآلي لقاعدة البيانات — دليل الإعداد والتشغيل والاستعادة

النطاق الحالي: النسخ الاحتياطي لقاعدة **Production — MS-Factory-ERP** (`zscquwqjcjdzswbwzvsc`) فقط. قاعدة **Test — ms-factory-erp-Test** (`kgnucuzqiauufyiageez`) منفصلة ولا تُستخدم كهدف لهذا الـworkflow.

> بعد تبديل البيئتين في 2026-12-24 صار هدف النسخ هو المشروع `zscquwqjcjdzswbwzvsc` (حامل بيانات التشغيل). يجب تحديث السرّ `PRODUCTION_DATABASE_URL` ليشير إليه قبل الاعتماد على الـworkflow.

الآلية: `scripts/backup-db.mjs` يأخذ نسخة منطقية (`pg_dump` بصيغة custom) من Postgres، ويكتب بجانبها manifest فيه SHA-256 والحجم وGit SHA وعدد عناصر TOC، ثم يرفع الاثنين إلى باكت **Backblaze B2** خاص عبر S3-compatible API، ويحذف من الباكت ما تجاوز عمره `RETAIN_DAYS` (افتراضي 30 يوماً). التشغيل الآلي عبر `.github/workflows/backup.yml` (يومياً 02:17 UTC + تشغيل يدوي + عند تعديل ملف الـworkflow على `main`).

> **ملاحظة GitHub**: الجدولة (`schedule`) والتشغيل اليدوي (`workflow_dispatch`) يعملان من ملف الـworkflow الموجود على الفرع الافتراضي `main`.

## الإعداد مرة واحدة فقط

الـworkflow يفرض أيضاً `EXPECTED_SUPABASE_PROJECT_REF=zscquwqjcjdzswbwzvsc`، ويرفض أي connection string لا تشير إلى مشروع Production المحدد.

### 1) سر اتصال قاعدة Production — `PRODUCTION_DATABASE_URL`
1. افتح Supabase Dashboard لمشروع Production.
2. من **Project Settings → Database → Connection string** اختر **URI** للاتصال المباشر (Direct connection، منفذ 5432) وانسخ السلسلة (فيها كلمة مرور قاعدة البيانات).
3. في GitHub: **Settings → Secrets and variables → Actions → New repository secret** باسم `PRODUCTION_DATABASE_URL` والصقها.

لا تضع هذه السلسلة في الكود أو `.env` مرفوع للمستودع أبداً — المستودع عام.

### 2) Backblaze B2 — `B2_BUCKET` / `B2_KEY_ID` / `B2_APP_KEY` / `B2_REGION`
1. أنشئ Bucket **خاص (Private)** — الاسم المقترح: `ms-factory-erp-backups` — ودوّن منطقته (مثلاً `us-west-001`).
2. من **App Keys → Add a New Application Key**: القدرات `listFiles` و`readFiles` و`writeFiles` و`deleteFiles`، ومحددة بهذا الباكت فقط (ليست Master Key). يحتاج `readFiles` إلى فحص `head-object` لأحجام الملفات بعد الرفع.
3. احفظ الأسرار في GitHub بنفس أسماء الخطوة السابقة: `B2_BUCKET`، `B2_KEY_ID`، `B2_APP_KEY`، و`B2_REGION` (سر أو Variable).

## التشغيل
- **Cloud only — GitHub Actions**: شغّل workflow **Database Backup (Production)** من تبويب Actions بعد التأكد أن الملف موجود على الفرع الافتراضي وأن أسرار GitHub المطلوبة موجودة. لا تشغّل النسخ من جهاز المطور، ولا تستخدم `npm run backup:db` محلياً لهذا المشروع.
- لا تشغّل workflow قبل التحقق من metadata لأسماء الأسرار الخمسة المطلوبة؛ لا يمكن استنتاج وجودها من وجود ملف workflow. لا تُظهر قيم الأسرار في logs أو التقارير.
- workflow النسخ الاحتياطي Production موجود على `main`. لا تعتبر النسخ الاحتياطي مفعلاً عملياً قبل التحقق من إعداد الأسرار الخمسة ونجاح تشغيل فعلي مراقَب، ثم إجراء اختبار استعادة معزول.
- بعد تفعيل workflow على الفرع الافتراضي، يكون التشغيل من GitHub Actions فقط، مع `retain_days` الافتراضي 30 يوماً أو قيمة يحددها مسؤول النظام.

## المخرجات والاحتفاظ
- في الباكت تحت `backups/`: `ms-factory-erp-production-<التاريخ-الوقت>.dump` وملف `.manifest.json` مرافق (SHA-256، الحجم، git_sha، عدد عناصر TOC، تاريخ الإنشاء).
- عند كل نسخة ناجحة تُحذف تلقائياً نسخ B2 الأقدم من `RETAIN_DAYS` (افتراضي 30 يوماً). يمكن أيضاً إضافة Lifecycle Rule في B2 كطبقة ثانية.

## اختبار استعادة (إلزامي قبل اعتبار النسخ عاملاً وبعده دورياً)
1. نزّل أحدث `.dump` و`.manifest.json` من الباكت.
2. طابق SHA-256: `Get-FileHash <file> -Algorithm SHA256` وقارنه بقيمة manifest.
3. سلامة البنية: `pg_restore --list <file>` يجب أن يعرض عناصر دون خطأ.
4. نفّذ الاستعادة على **قاعدة مؤقتة فارغة ومعزولة**. الـworkflow المعتمد ينشئ قاعدة `restore_drill` من `template0` داخل حاوية `supabase/postgres:17.12.0.010` مؤقتة، ويضبط `cron.database_name` لهذه القاعدة قبل الاستعادة؛ هذا يمنع تعارض مخططات Supabase المُنشأة مسبقاً ويتيح استعادة `pg_cron`. لا تستخدم Production أو Test كهدف للاستعادة.
5. بعد `pg_restore --exit-on-error --no-owner --no-privileges`، تحقّق من وجود جداول `public` ومن أن `public.organizations` تحتوي سجلات. أضف لاحقاً فحوصاً مرجعية للأعداد والمجاميع المالية والمخزنية عند اعتماد قيم مرجعية موثوقة.
   ملاحظة: النسخة المنطقية لا تشمل الأدوار المُدارة من Supabase (`auth`/`storage`)؛ الاستعادة التشغيلية الكاملة تتم على مشروع Supabase جديد بعد تهيئته، والاختبار أعلاه يثبت سلامة الملف ومحتواه.

## الأمان
- الأسرار في GitHub Secrets فقط؛ الباكت **Private** دائماً.
- دوّر مفتاح B2 دورياً وفور أي اشتباه، وألغِ أي مفتاح مكشوف فوراً.
- مجلد `backups-local/` المحلي مُضاف إلى `.gitignore` — لا ترفع أي نسخة للمستودع.

## عند الفشل
رسالة الـWorkflow ستسرد المتغيرات الناقصة صراحة. تحقق من: وجود الأسرار الخمسة، صحة منطقة الباكت و`B2_REGION`، وأن مفتاح التطبيق له صلاحيات الباكت الثلاث.


## Production backup and restore verification — 2026-12-20

**VERIFIED — backup, remote integrity, and isolated restore passed**

- GitHub Actions workflow run: `50697183276` — conclusion `success`.
- Commit: `be950936172fb624d87212bbbda669a4e363d62c`.
- Backup object: `backups/ms-factory-erp-production-2026-12-20-23-53-26.dump`.
- Manifest: `backups/ms-factory-erp-production-2026-12-20-23-53-26.manifest.json`.
- Dump size: `3,755,819` bytes; remote object size independently matched.
- SHA-256: `41a32f5c63eec41a436c23cfd798c668be7b2629edaed6ae9adc5ff18687ea27`.
- The workflow downloaded the remote dump and manifest, matched the downloaded file's SHA-256 and byte size to the manifest, and passed `pg_restore --list`.
- Full `pg_restore` completed with `--exit-on-error` in a disposable Supabase PostgreSQL service. Post-restore checks passed: **103 public base tables** and **2 rows in public.organizations**.
- The isolated service was stopped and discarded after the checks. Neither Production nor Test was used as a restore target or modified by the restore drill.
- CI for the same commit: run `50697183346` — build, edge-function typecheck, and database invariants all passed.

### Important implementation detail

The disposable Supabase image pre-creates platform schemas, and `pg_cron` is restricted to the database configured in `cron.database_name`. The tested workflow therefore creates `restore_drill` from `template0`, sets `cron.database_name=restore_drill` and restarts only the disposable service before restoring. Do not simplify this to restoring over the image's pre-populated default database or to creating the extension in a differently named database without adapting the cron setting.

The earlier presence-only preflight that found missing GitHub secrets is historical and has been superseded: the five secrets were corrected by the owner, a real Production backup was uploaded, and the above remote restore drill passed. Secret values remain in GitHub Secrets only; never paste or log them.

### Ongoing operating procedure

1. Keep the five credentials in GitHub Actions Secrets only and retain the Production project-ref guard.
2. Allow the daily scheduled run to execute; inspect its success and summary.
3. Treat a backup as verified only when remote size/checksum validation and the isolated restore step both pass.
4. Preserve the B2 private-bucket policy and 30-day retention unless the owner approves a change.
5. Repeat a full isolated restore drill periodically and after material changes to the Postgres/Supabase image or backup format.
6. This logical database backup does not replace separate recovery planning for Supabase-managed platform services, authentication/storage object files, Cloudflare Worker versions, and external secrets.


## Latest verified Production backup — 2026-12-21

- GitHub Actions run: `50757583871` — completed **success** at `2026-12-21T08:16:02Z`.
- Commit used by the workflow: `d7b037259abf1c5adde5e5d615330f23a4024c81`.
- Remote dump: `backups/ms-factory-erp-production-2026-12-21-08-13-49.dump`.
- Remote manifest: `backups/ms-factory-erp-production-2026-12-21-08-13-49.manifest.json`.
- Dump size: **3,758,227 bytes**; uploaded object size and downloaded size matched.
- SHA-256: `9ca649e341110aae97aa431d3580b05d35a3b814fc39269d72f663f21c71237d`.
- The job downloaded the remote dump and manifest, independently matched SHA-256 and size, passed `pg_restore --list`, restored into the isolated Supabase PostgreSQL service, and verified **103 public base tables** and **2 organizations**.
- Every step in the `backup` job passed, including remote verification/restore and cleanup. Neither Production nor Test was used as the restore target.
- This is the latest verified Production backup/restore evidence in the current run history. Continue daily monitoring; do not infer future backup success from this run.
