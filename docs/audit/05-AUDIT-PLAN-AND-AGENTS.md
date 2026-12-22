# خطة التدقيق التفصيلية وخطة عمل الوكلاء — Production Readiness Audit

> **لقطة تاريخية — لا تصف الحالة الحالية.** هذا الملف محفوظ كسجل تدقيق قديم فقط. الحالة الحالية في `docs/FINAL_DELIVERY_REVIEW_2026-12-21.md` و`docs/UAT_2026-12-21.md` و`PROJECT_LOG.md` و`README.md` و`docs/ARCHITECTURE.md`.


> الفرع المعتمد: `development-next` · خط الأساس: `cdb7447` · المرحلة: فحص وتوثيق فقط (لا كود، لا Production، لا دمج، لا GitHub Actions). انظر قواعد النطاق في `00-BASELINE-REPORT.md` §1.

## 1) نموذج العمل ووكلاء التدقيق

| الوكيل | الدور | النطاق | المخرج |
|---|---|---|---|
| المدير (هذا الدور) | خط الأساس، توزيع المهام، التحقق المتقاطع، تجميع المصفوفة والسجل والمخاطر | Git/الفرع/البيئة + كل التقارير الواردة | `00` + `03` + `04` + هذه الخطة |
| A — تقني/تكاملات | البناء والتشغيل والتكاملات الخارجية والأسرار والنسخ الاحتياطي والتقارير الشبكية | `package.json`، `vite.config.ts`، `tsconfig*.json`، `src/main.tsx`، `public/`، `wrangler*.jsonc`، `.env.example`، `.github/workflows/*`، `supabase/functions/*`، `scripts/backup-db.mjs`، `src/lib/{supabase,errorLog,whatsapp,pdf,invoiceDocument,export}.ts(x)` | قسما التقنية/التكاملات في `01` + عيوب تقنية |
| B — قاعدة بيانات/محاسبة خلفية | المخطط والعلاقات وRLS والسياسات والدوال والتريجرز وRPCs الترحيل والثوابت | `supabase/migrations/*`، `supabase/seed.sql`، `supabase/functions/deno.json`، `tests/db/{harness.mjs,shims.sql,shims-post.sql,*.test.mjs}`، `src/lib/database.types.ts` | `02` كاملًا + عيوب قاعدة البيانات |
| C — وظيفي/سير عمل | الوحدات والشاشات والتقارير ودورات العمل والفجوات الوظيفية | `src/App.tsx`، `src/i18n.ts`، `src/modules/**/*Page.tsx`، `src/components/*`، `src/lib/{erp,queryCache,realtime,money,labels,partyBalances,createIntent,documentIntent}.ts` | خريطة الوحدات/دورات العمل في `01` + عيوب وظيفية |
| D — اختبارات/توثيق | تغطية الاختبارات الثابتة واختبارات قاعدة البيانات، وتناقضات/قدم التوثيق وخطة التسليم | `package.json` (قسم scripts)، `scripts/check-*.mjs`، `tests/db/*`، `.github/workflows/ci.yml`، `README.md`، `PROJECT_RULES.md`، `PROJECT_LOG.md`، `docs/DELIVERY_ROADMAP.md`، `docs/ARCHITECTURE.md`، `docs/DESIGN_FOUNDATION.md`، بقية `docs/*.md` | جداول التغطية في `03` + عيوب التوثيق/التغطية |

قاعدة التنسيق: كل وكيل يسجّل عيوبه في نموذج §3 أدناه مع دليل `ملف:سطر` أو اسم migration، والمدير يدمجها في `04` دون تغيير درجة الخطورة إلا بمبرر موثق. لا يعدّل أي وكيل أي ملف في هذه المرحلة.

## 2) خطة العمل على مراحل

| المرحلة | العمل | المخرج | بوابة الانتقال |
|---|---|---|---|
| 0 — خط الأساس | تثبيت الفرع/الـ commit، فحص التعارضات، توثيق الشجرة غير النظيفة | `00` (قائم) | لا حكم نهائي قبل شجرة نظيفة مطابقة للـ commit |
| 1 — فحص متوازٍ | الوكلاء A–D كلٌّ في نطاقه أعلاه (قراءة فقط؛ PGlite `test:db` و`typecheck`/`check:*` محليان فقط إن نُفِّذا صراحة) | مسودات `01`/`02` + قوائم عيوب أولية | اكتمال الأدلة (ملف:سطر) لكل ادعاء |
| 2 — تجميع المدير | دمج التقارير، بناء مصفوفة التغطية `03`، توحيد سجل المخاطر/العيوب `04`، التحقق المتقاطع من التناقضات بين الوكلاء | `01`–`05` مكتملة | إسناد كل عيب لـ ID وخطورة واختبار إعادة مطلوب |
| 3 — مراجعة بشرية للخطة | عرض المخرجات على المستخدم؛ لا إصلاح ولا ترحيل في هذه المرحلة | قرار اعتماد خطة الإصلاح لاحقًا | موافقة صريحة قبل أي تعديل كود/بيانات |
| 4 — إعادة تحقق لاحقة (خارج هذه المرحلة) | بعد الإصلاحات: إعادة تشغيل الاختبارات المطلوبة لكل عيب على شجرة نظيفة + فحص حي QA دون مستندات حقيقية | تحديث `04` (حالة كل عيب) | لا إعلان جاهزية إلا بعد إغلاق Critical/High المثبتة |

## 3) النموذج الموحد لتسجيل العيوب والملاحظات

يُستخدم حرفيًا في `04-RISK-AND-DEFECT-REGISTER.md` وفي تقارير كل وكيل:

```markdown
### AUD-<النطاق>-<الرقم> — <عنوان قصير>
- الوحدة: <الوحدة الوظيفية/التقنية/قاعدة البيانات>
- الخطورة: Critical | High | Medium | Low
- الوصف: <ماذا يحدث، ولماذا هو عيب/خطر>
- خطوات إعادة المشكلة: 1) … 2) … (أو: فحص ثابت — المرجع)
- المتوقع: <السلوك الصحيح>
- الفعلي: <السلوك الملاحظ من الكود/الوثائق>
- الدليل: <ملف:سطر> أو <migration> أو <أمر مُنفَّذ فعليًا ونتيجته> — بدون دليل لا يُقبل العيب
- الحل المقترح: <إصلاح محدد من المصدر، لا تغطية بقاعدة لاحقة>
- الاختبار المطلوب بعد الإصلاح: <أمر/سيناريو تحقق محدد، وبيئته QA أو محلية>
- الحالة: مفتوح (لا تُغلق إلا باختبار فعلي موثق)
```

قواعد التصنيف:

| الخطورة | المعيار |
|---|---|
| Critical | خطر على بيانات Production/السرية، فقدان أو إتلاف محاسبي/مخزوني، أو بوابة تمنع أي تشغيل فعلي |
| High | وظيفة أساسية منقوصة/غير صحيحة محاسبيًا أو مخزونيًا، أو RLS/صلاحيات غير كافية، أو غياب اختبار يحمي ثوابت حرجة |
| Medium | فجوة وظيفية محدودة، تناقض توثيقي مؤثر في القرار، أو خطر تشغيلي قابل للاحتواء |
| Low | ملاحظة شكل/توثيق/اتساق لا تؤثر في صحة البيانات أو سير العمل الأساسي |

## 4) قائمة الملفات والوثائق الإلزامية المراجعة لكل وكيل

- **A (تقني):** `package.json` · `vite.config.ts` · `tsconfig.json` · `tsconfig.app.json` · `src/main.tsx` · `public/sw.js` · `public/manifest.webmanifest` · `index.html` · `wrangler.dev.jsonc` · `wrangler.jsonc` · `.env.example` · `.github/workflows/ci.yml` · `.github/workflows/backup.yml` · `.github/workflows/keepalive.yml` · `scripts/backup-db.mjs` · `docs/BACKUP_RUNBOOK.md` · `supabase/functions/admin-create-user/index.ts` · `supabase/functions/username-login/index.ts` · `supabase/functions/deno.json` · `src/lib/supabase.ts` · `src/lib/errorLog.ts`
- **B (قاعدة بيانات):** `supabase/migrations/*.sql` (301 ملفًا — عدّ وتحليل ثابت) · `supabase/seed.sql` · `tests/db/harness.mjs` · `tests/db/shims.sql` · `tests/db/shims-post.sql` · `tests/db/*.test.mjs` · `tests/db/README.md` · `src/lib/database.types.ts` · `docs/ARCHITECTURE.md` (قسم قاعدة البيانات/الثوابت)
- **C (وظيفي):** `src/App.tsx` · `src/i18n.ts` · `src/modules/dashboard/DashboardPage.tsx` · `src/modules/trading/*` · `src/modules/products/ProductsPage.tsx` · `src/modules/warehouses/WarehousesPage.tsx` · `src/modules/inventory/InventoryPage.tsx` · `src/modules/parties/PartiesPage.tsx` · `src/modules/production/*` · `src/modules/accounting/*` · `src/modules/treasury/TreasuryPage.tsx` · `src/modules/hr/HRPage.tsx` · `src/modules/users/UsersPage.tsx` · `src/modules/settings/*` · `src/modules/reports/*` · `src/modules/units/UnitsPage.tsx` · `src/modules/auth/AuthPage.tsx` · `src/components/*` · `docs/DESIGN_FOUNDATION.md` · `docs/DELIVERY_ROADMAP.md` (حالات الوحدات)
- **D (اختبارات/توثيق):** `package.json` (scripts) · `scripts/check-*.mjs` (57 ملفًا) · `tests/db/*` · `.github/workflows/ci.yml` · `README.md` · `PROJECT_RULES.md` · `PROJECT_LOG.md` (بنية/أحدث الأقسام) · `docs/DELIVERY_ROADMAP.md` · `docs/ARCHITECTURE.md` · `AGENTS.md` · كل `docs/*.md` الأخرى (فهرسة وعينات تناقض فقط)

## 5) ما لا يشمله هذا التدقيق في هذه المرحلة

فحص حي كامل بالمتصفح على QA بمستندات حقيقية، وتشغيل GitHub Actions، واختبارات حمل/أداء، ومراجعة أمنية اختراقية نشطة، وأي إصلاح كود. كلها خطوات لاحقة تحتاج اعتمادًا صريحًا وبوابات في مرحلة 4 أعلاه.
