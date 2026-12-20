# النسخ الاحتياطي الآلي لقاعدة البيانات — دليل الإعداد والتشغيل والاستعادة

النطاق الحالي: النسخ الاحتياطي لقاعدة **Production — MS-Factory-ERP** (`kgnucuzqiauufyiageez`) فقط. قاعدة **Test — ms-factory-erp-Test** (`zscquwqjcjdzswbwzvsc`) منفصلة ولا تُستخدم كهدف لهذا الـworkflow.

الآلية: `scripts/backup-db.mjs` يأخذ نسخة منطقية (`pg_dump` بصيغة custom) من Postgres، ويكتب بجانبها manifest فيه SHA-256 والحجم وGit SHA وعدد عناصر TOC، ثم يرفع الاثنين إلى باكت **Backblaze B2** خاص عبر S3-compatible API، ويحذف من الباكت ما تجاوز عمره `RETAIN_DAYS` (افتراضي 30 يوماً). التشغيل الآلي عبر `.github/workflows/backup.yml` (يومياً 02:17 UTC + تشغيل يدوي).

> **ملاحظة GitHub**: الجدولة (`schedule`) والتشغيل اليدوي (`workflow_dispatch`) يعملان فقط من ملف الـworkflow الموجود على **الفرع الافتراضي** للمستودع. حالياً الافتراضي هو `main`، لذا يبدأ النسخ الآلي فعلياً بعد استبدال `main` بهذا الفرع كما هو مخطط. وحتى ذلك، التشغيل المحلي (`npm run backup:db`) يعمل فور توفر الأسرار وأدوات `pg_dump`.

## الإعداد مرة واحدة فقط

الـworkflow يفرض أيضاً `EXPECTED_SUPABASE_PROJECT_REF=kgnucuzqiauufyiageez`، ويرفض أي connection string لا تشير إلى مشروع Production المحدد.

### 1) سر اتصال قاعدة Production — `PRODUCTION_DATABASE_URL`
1. افتح Supabase Dashboard لمشروع Production.
2. من **Project Settings → Database → Connection string** اختر **URI** للاتصال المباشر (Direct connection، منفذ 5432) وانسخ السلسلة (فيها كلمة مرور قاعدة البيانات).
3. في GitHub: **Settings → Secrets and variables → Actions → New repository secret** باسم `PRODUCTION_DATABASE_URL` والصقها.

لا تضع هذه السلسلة في الكود أو `.env` مرفوع للمستودع أبداً — المستودع عام.

### 2) Backblaze B2 — `B2_BUCKET` / `B2_KEY_ID` / `B2_APP_KEY` / `B2_REGION`
1. أنشئ Bucket **خاص (Private)** — الاسم المقترح: `ms-factory-erp-backups` — ودوّن منطقته (مثلاً `us-west-001`).
2. من **App Keys → Add a New Application Key**: القدرات `listFiles` و`writeFiles` و`deleteFiles`، ومحددة بهذا الباكت فقط (ليست Master Key).
3. احفظ الأسرار في GitHub بنفس أسماء الخطوة السابقة: `B2_BUCKET`، `B2_KEY_ID`، `B2_APP_KEY`، و`B2_REGION` (سر أو Variable).

## التشغيل
- **Cloud only — GitHub Actions**: شغّل workflow **Database Backup (Production)** من تبويب Actions بعد التأكد أن الملف موجود على الفرع الافتراضي وأن أسرار GitHub المطلوبة موجودة. لا تشغّل النسخ من جهاز المطور، ولا تستخدم `npm run backup:db` محلياً لهذا المشروع.
- لا تشغّل workflow قبل التحقق من metadata لأسماء الأسرار الخمسة المطلوبة؛ لا يمكن استنتاج وجودها من وجود ملف workflow. لا تُظهر قيم الأسرار في logs أو التقارير.
- حالياً الفرع الافتراضي هو `main`، والنسخة الموجودة عليه هي workflow خاص بـQA؛ أما workflow Production موجود على `development-next`. لذلك لا تعتبر النسخ الاحتياطي Production مفعلاً حتى تتم مراجعة ونقل workflow الإنتاج إلى الفرع الافتراضي دون استبدال أو تعطيل نسخة QA.
- بعد تفعيل workflow على الفرع الافتراضي، يكون التشغيل من GitHub Actions فقط، مع `retain_days` الافتراضي 30 يوماً أو قيمة يحددها مسؤول النظام.

## المخرجات والاحتفاظ
- في الباكت تحت `backups/`: `ms-factory-erp-production-<التاريخ-الوقت>.dump` وملف `.manifest.json` مرافق (SHA-256، الحجم، git_sha، عدد عناصر TOC، تاريخ الإنشاء).
- عند كل نسخة ناجحة تُحذف تلقائياً نسخ B2 الأقدم من `RETAIN_DAYS` (افتراضي 30 يوماً). يمكن أيضاً إضافة Lifecycle Rule في B2 كطبقة ثانية.

## اختبار استعادة (إلزامي قبل اعتبار النسخ عاملاً وبعده دورياً)
1. نزّل أحدث `.dump` و`.manifest.json` من الباكت.
2. طابق SHA-256: `Get-FileHash <file> -Algorithm SHA256` وقارنه بقيمة manifest.
3. سلامة البنية: `pg_restore --list <file>` يجب أن يعرض عناصر دون خطأ.
4. الاستعادة على **Postgres فارغ مؤقت** (محلي أو حاوية أو قاعدة Supabase Branch جديدة) — **لا تستعد فوق Test الحية** إلا بقرار صريح بعد أخذ نسخة أحدث، ولا فوق Production دون موافقة منفصلة:
   ```bash
   pg_restore --dbname='<temp connection string>' --no-owner --clean --if-exists ms-factory-erp-production-<...>.dump
   ```
5. عدّ جداول وسجلات محورية (مثلاً `organizations` و`journals` و`journal_lines`) وقارن الأعداد والمجاميع المتوقعة.
   ملاحظة: النسخة المنطقية لا تشمل الأدوار المُدارة من Supabase (`auth`/`storage`)؛ الاستعادة التشغيلية الكاملة تتم على مشروع Supabase جديد بعد تهيئته، والاختبار أعلاه يثبت سلامة الملف ومحتواه.

## الأمان
- الأسرار في GitHub Secrets فقط؛ الباكت **Private** دائماً.
- دوّر مفتاح B2 دورياً وفور أي اشتباه، وألغِ أي مفتاح مكشوف فوراً.
- مجلد `backups-local/` المحلي مُضاف إلى `.gitignore` — لا ترفع أي نسخة للمستودع.

## عند الفشل
رسالة الـWorkflow ستسرد المتغيرات الناقصة صراحة. تحقق من: وجود الأسرار الخمسة، صحة منطقة الباكت و`B2_REGION`، وأن مفتاح التطبيق له صلاحيات الباكت الثلاث.


## Production backup preflight — 2026-12-20

<badge>BLOCKED — required secrets unavailable</badge>

A one-time read-only GitHub Actions preflight (run `50562871163`, commit `53aa7ca1be3251933eb46e52e633db1e9f15a74e`) checked secret presence without printing values. All five variables were empty/unavailable in that workflow context:

- `PRODUCTION_DATABASE_URL`
- `B2_BUCKET`
- `B2_KEY_ID`
- `B2_APP_KEY`
- `B2_REGION`

The job exited before attempting a Production database connection or any B2 operation. No backup was created, no bucket object was read/written/deleted, and no restore was attempted. The temporary preflight workflow was removed after the result was recorded.

If these values are stored as GitHub Environment secrets rather than repository/organization secrets, the production backup workflow must declare the exact Environment name; otherwise add them to the repository/organization Actions secret scope used by the workflow. Never commit or paste secret values into source, logs, or chat.

### Required sequence to resume

1. Make all five secrets available to the production backup workflow and rerun a presence-only preflight.
2. Confirm the database URL resolves to Production project `kgnucuzqiauufyiageez` without printing the URL.
3. Verify B2 endpoint/bucket access using the configured region and scoped application key.
4. Only after both checks pass, run the guarded Production backup and verify remote object size, SHA-256 manifest and `pg_restore --list` TOC.
5. Run the restore drill in a disposable PostgreSQL service/container inside GitHub Actions (cloud runner), never over Production or the live QA database. Validate critical table counts and accounting/inventory invariants, then discard the disposable target.
6. Record the backup object key, timestamp, checksum, retention and restore-drill result in this runbook.

The production backup workflow currently lives on `development-next`; the default `main` branch's QA backup workflow remains unchanged. Do not replace it, and do not claim backup/restore readiness until a real backup and isolated restore drill pass.
