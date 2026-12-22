# تقرير خط الأساس — Production Readiness Audit

> **لقطة تاريخية — لا تصف الحالة الحالية.** هذا الملف محفوظ كسجل تدقيق قديم فقط. الحالة الحالية في `docs/FINAL_DELIVERY_REVIEW_2026-12-21.md` و`docs/UAT_2026-12-21.md` و`PROJECT_LOG.md` و`README.md` و`docs/ARCHITECTURE.md`.


> حالة الوثيقة: مسودة قيد التجميع من وكلاء التدقيق الأربعة. **لا تعلن هذه الوثيقة جاهزية المشروع للإنتاج**، ولا تُعدّ نتائج أي اختبار واردة فيها ما لم تُنفَّذ فعليًا وتُذكر صراحة مع الأمر ونتيجته.

## 1) قواعد نطاق التدقيق (ملزمة لكل الوكلاء)

- ممنوع تعديل بيانات أو بنية Production، وممنوع ترحيل/حذف أي مستند حقيقي.
- QA فقط عند الحاجة، وللقراءة/اختبارات rollback حصرًا في هذه المرحلة.
- ممنوع دمج أي Pull Request، وممنوع تشغيل GitHub Actions أو إعادة تشغيلها.
- ممنوع اختراع نتائج اختبارات لم تُنفَّذ؛ وجود الشاشة ≠ اكتمال الوظيفة.
- مرحلة الفحص والتوثيق فقط — لا تعديل كود.

## 2) هوية خط الأساس (تم التحقق منها بأوامر Git مباشرة)

| البند | القيمة |
|---|---|
| المستودع | `https://github.com/mahmoudmongi/ms-factory-erp` (origin) |
| الفرع المعتمد للمراجعة | `development-next` |
| Commit الـ HEAD | `cdb7447fb31e128d07414d6051728cf92d672387` (`cdb7447`، 2026-12-12 23:50 +02:00) |
| عنوان الـ Commit | "Roll out the design foundation to every screen…" (تغييرات classes فقط حسب نص الـ commit، مع ادعاء تحقق حي موثق في `docs/DESIGN_FOUNDATION.md` §9) |
| مطابقة الفرع البعيد | `HEAD` = `origin/development-next` بعد `git fetch origin development-next` (لا ahead/behind) |
| تعارضات دمج | لا شيء: `git ls-files -u` فارغ، ولا توجد مسارات unmerged |
| عدد ملفات الـ migrations | 301 ملفًا في `supabase/migrations/` (عدّ مباشر لملفات `.sql`) |
| عدد سكربتات الفحص الثابت | 57 ملفًا `scripts/check-*.mjs`، تسلسلها في `check:all` داخل `package.json` |
| تحديث أثناء التدقيق (2026-12-13) | تقدّم `HEAD` و`origin/development-next` إلى `881e668b52008889ee5bea39210d1b0ad585729f` بدمج/تسليم خارجي أثناء فحص الوكيل A. نطاق `cdb7447..881e668`: 6 ملفات (`PROJECT_LOG.md`، `docs/DESIGN_FOUNDATION.md`، `InternalProductionPage.tsx`، `QualityPage.tsx`، `TradingPage.tsx`، `src/ux-polish.css`) — أي أن معظم طبقة الـ Overlay السابقة أصبحت مُسلَّمة. لم تتغير ملفات بنية/تقنية محل أدلة الوكيل A حسب فحص `git diff` بين الـ commitين. الشجرة ما زالت غير نظيفة: `AGENTS.md` و`scripts/check-account-housing.mjs` معدّلان، و`docs/audit/` (مخرجات هذا التدقيق) و`vat-preview.html` غير متتبعَين. **النتيجة:** يجب إعادة تثبيت خط الأساس على `881e668` قبل أي حكم نهائي، ونتائج الوكلاء B/C/D (المنطلقون على `cdb7447`) تُقرأ مع هذه الملاحظة أو تُعاد معايرتها على النطاق أعلاه. |

## 3) ⚠️ عائق خط الأساس: شجرة عمل غير نظيفة (غير مُسلَّمة)

عند بدء التدقيق وُجدت تعديلات محلية غير مُسلَّمة (Uncommitted) على نفس المجلد — بعضها تغيّر أثناء الفحص نفسه (`docs/DESIGN_FOUNDATION.md` ظهر في القائمة لاحقًا)، ما يعني وجود عمل متوازٍ/مستخدم نشط على ذات الشجرة:

- معدّلة: `AGENTS.md`، `docs/DESIGN_FOUNDATION.md`، `scripts/check-account-housing.mjs`،
  `src/modules/production/InternalProductionPage.tsx`، `src/modules/production/QualityPage.tsx`،
  `src/modules/trading/TradingPage.tsx`، `src/ux-polish.css`
- غير متتبعة: `vat-preview.html`
- إجمالي التعديلات المعدّلة عند أول فحص: 6 ملفات، +98/−61 سطرًا (Diff)، وقد ازدادت لاحقًا.

**الأثر على التدقيق:** أي نتيجة `typecheck`/`check:*`/`test:db` تُشغَّل على هذه الشجرة لا تُنسب إلى الـ commit `cdb7447` وحده. لذلك:

1. خط الأساس الرسمي المعتمد للمراجعة هو الـ commit `cdb7447` كما هو في `origin/development-next`.
2. تُسجَّل التعديلات المحلية كطبقة فوقية (Overlay) صراحة في كل تقرير وكيل عند تأثر نطاقه بها.
3. قبل أي حكم نهائي على الجاهزية يجب إعادة التحقق على شجرة نظيفة مطابقة للـ commit
   (عمل منفصل لكل Agent وفق `PROJECT_RULES.md` — ويحتاج إنشاء أي worktree/فرع موافقة صريحة مسبقة، فلم يُنفَّذ هنا).

هذه النقطة مسجّلة كعيب تمهيدي `AUD-BASE-001` (انظر `04-RISK-AND-DEFECT-REGISTER.md`).

## 4) التقنية والبيئات (مختصر — التفصيل في تقارير الوكلاء)

- الواجهة: React 19 + TypeScript (strict) + Vite 6؛ بلا router library (توجيه `?page=` يدوي)، وبلا سكربت `lint`/اختبارات وحدة للواجهة.
- الخلفية: Supabase (Postgres + Auth + PostgREST/RPC + RLS) على مشروع QA فقط لأعمال التطوير؛ وEdge Functions بلغة Deno في `supabase/functions/`.
- النشر: مجلد `dist/` المبني يُقدَّم كأصول Cloudflare Workers ثابتة؛ إعداد التطوير `wrangler.dev.jsonc` (worker: `ms-factory-erp-dev`)، وإعداد الإنتاج `wrangler.jsonc` — ممنوع استخدامه في دورة التطوير.
- المتغيرات: فقط `VITE_SUPABASE_URL` + `VITE_SUPABASE_PUBLISHABLE_KEY` في الواجهة؛ ممنوع أي `service_role`/سر في متغيرات `VITE_*`، ويحرس ذلك `npm run check:env-isolation`.

## 5) حالة تنفيذ خطوات التحقق (تُحدَّث من تقارير الوكلاء)

| الفحص | الأمر | الحالة عند بدء التدقيق |
|---|---|---|
| عزل البيئة | `npm run check:env-isolation` | **نُفِّذ** (قبل إطلاق الوكلاء): ناجح — `.env.example` و`.env.local` على مشروع QA |
| فحص الأنواع | `npm run typecheck` | **نُفِّذ — PASS (exit 0)**: على ملفات `src` الحيّة قبل تقدّم HEAD، وهي نفسها التي التُزمت لاحقًا في `881e668` (تقرير الوكيل D) |
| عقود ثابتة | `npm run check:all` | **نُفِّذ — PASS (exit 0)** على `881e668` + طبقة غير ملتزمة (أهمها النسخة المحلية من `check-account-housing.mjs`)؛ أي 56 فحصًا على محتوى HEAD + فحص واحد على نسخة الشجرة (الوكيل D) |
| حارس تعارضات CSS | `npm run check:css-conflicts` | **نُفِّذ — PASS** على `881e668` (يؤكد ادعاء رسالة الالتزام لهذا الفحص فقط) |
| ثوابت قاعدة البيانات | `npm run test:db` (PGlite، لا يتصل بـ Supabase) | **نُفِّذ مرتين مستقلتين (الوكيلان B وD) — FAIL ‏21/22 (exit 1)** في كل مرة؛ الفاشل الوحيد `operations.test.mjs:76` بخطأ حساب المورد 2100 غير المُعدّ (انظر `AUD-DB-C01` في `04`) |
| فحص Edge Functions | `deno check …` (كما في CI) | **لم يُنفَّذ** في هذا التدقيق |
| البناء الكامل | `npm run build` | **لم يُنفَّذ** في هذا التدقيق |
| فحص حي بالمتصفح | — | **لم يُنفَّذ في هذه المرحلة** (لا إنشاء/ترحيل مستندات)؛ ادعاءات «تحقق حي» في `PROJECT_LOG.md`/`DESIGN_FOUNDATION.md` مُسجّلة كادعاءات مصدر لا نتائج مستقلة |

## 6) مخرجات التدقيق

| الملف | المحتوى |
|---|---|
| `00-BASELINE-REPORT.md` | هذا التقرير: الهوية، العوائق، حالة التحقق |
| `01-MODULE-AND-WORKFLOW-MAP.md` | الوحدات والشاشات والتقارير وسير العمل (وكيلا التقني والوظيفي) |
| `02-DATABASE-MAP.md` | الجداول والعلاقات وRLS والسياسات والدوال والتريجرز (وكيل قاعدة البيانات) |
| `03-COVERAGE-MATRIX.md` | مصفوفة: وحدة × شاشات × جداول × وظائف × تقارير × اختبارات (تجميع المدير) |
| `04-RISK-AND-DEFECT-REGISTER.md` | المخاطر وسجل العيوب الموحد + نموذج التسجيل |
| `05-AUDIT-PLAN-AND-AGENTS.md` | خطة العمل التفصيلية وقائمة ملفات/وثائق كل وكيل |
| `06-REVERIFICATION-REPORT.md` | تقرير إعادة التحقق على شجرة نظيفة مطابقة للـ commit ‏`881e668` (بوابات منفّذة + إعادة فحص مستقل لعينة العيوب) |
