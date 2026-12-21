## 2026-12-21 — UAT حي على الإنتاج: دخول ناجح وجولة قراءة فقط

- الحساب المقدم `mongy.02.2026@gmail.com` موجود في **Test فقط** (id `80a96fad-fdf3-4a3f-9b91-c4a1939f72e2`، أُنشئ 2026-12-20، مؤكد ونشط) لكن `profiles.username = NULL`، لذلك `username-login` يرفضه: الشرط `^[a-z0-9][a-z0-9._-]{2,31}$` لا يقبل `@`، ولا يوجد username أصلاً.
- حساب الإنتاج الوحيد: `mahmoud.mongy` (Super Admin، `mahmoud.mongihr@gmail.com`، الفرع الرئيسي) ودخل بنجاح على `https://ms-factory-erp.msfsys.workers.dev`. الجولة قراءة فقط؛ لا كتابة على الإنتاج.
- لوحة التحكم: مبيعات مرحّلة 2,600,542.7، مشتريات 2,321,046.2، مخزون 428,719.7 (21 صنفاً)، بنوك 12,226.5، محافظ 207,608، مستحق عملاء 48,285، مستحق موردين 154,510.1، صافي الربح 425,674.2، صافي الأرصدة -106,225.1.
- المبيعات: 136 فاتورة كلها مرحّلة (0 مسودة)؛ الفلاتر والبحث وتصدير Excel ظاهرة وتعمل.
- ميزان المراجعة: بلا تواريخ يعرض أصفاراً؛ بعد `01/01/2026–31/12/2026` ظهر 55 حساباً ومدين = دائن = 3,126,771.47 والفرق 0.00 (متوازن). **ملاحظة UX:** تعبئة الفترة الافتراضية بالفترة المفتوحة بدل الفراغ.
- مراكز التكلفة: تُحمّل بلا خطأ صلاحيات لكن لا توجد مراكز (0) — فجوة بيانات.
- التقارير: تقرير المبيعات 136 سجلاً، 2,761,866.7، 20 طرفاً، ترقيم 100/136.
- المستخدمون: مستخدم واحد و12 دوراً. الإعدادات: بيانات الشركة/الشعار، الضريبة مطفأة، العملة EGP.
- توصية: إنشاء اسم مستخدم للحساب المطلوب أو إنشاء حساب إنتاج من شاشة المستخدمين؛ وإصلاح الفترة الافتراضية لميزان المراجعة.

## 2026-12-21 — جولة التسليم النهائي: تأكيدات موحّدة، إتاحة لوحة المفاتيح، وحارس عقد الواجهة/المخطط

- UX: أُضيف `src/components/ConfirmDialog.tsx` واستُبدل `window.confirm` في المخازن والأصول الثابتة والموازنات وإلغاء مسودة القيد، وأُضيف تأكيد إيقاف الحساب المحاسبي.
- إتاحة: في `src/App.tsx` صار Escape يغلق النافذة العليا، وTab محصوراً داخلها، والتركيز يعود للزر المفتِح عبر مكدس للنوافذ المتداخلة؛ `MoneyInput` يضبط `inputMode="decimal"`؛ `QualityPage` يستخدم `role="alert"`.
- اكتشاف: مسارات العمل (أوامر البيع/الشراء، أذون التسليم/الاستلام) كانت مخفية افتراضياً للمستخدم الجديد؛ صارت ظاهرة افتراضياً وتظل قابلة للإخفاء من الإعدادات.
- اختبار جديد `tests/db/frontend-schema-contract.test.mjs`: يستخرج من `src/**/*.tsx` كل RPC ووسائطه، والجداول والأعمدة في select/filters/writes، ويقارنها بالمخطط المعاد بناؤه في PGlite. أُثبت أنه يكتشف عيب `product_variants.organization_id` (أُعيد مؤقتاً فسقط الاختبار ثم أُزيل).
- تحقق حي عبر CDP على خادم Vite: نافذة تجريبية استقبلت التركيز، Tab دار من آخر عنصر لأوله، Escape الحقيقي أغلقها، والتركيز عاد للزر المفتِح؛ وزر الرجوع أغلقها وبقيت الصفحة `?page=dashboard`.
- نُشر الالتزام `ebd1c53` على `main` ونجح CI بالكامل (`build` و`edge-functions` و`db-invariants`). بعد تحديث السر `TEST_DATABASE_URL` نُفِّذت هجرتا `20261221162500` و`20261221162600` على Test عبر `Test Migration (manual)` ونجحتا (runs `50867585058`, `50867675434`). تحقق حي بمفتاح anon: `accounting_cash_flow_display` و`dashboard_core_display` و`accounting_statement_display` ترجع 401 `42501 permission denied`، و`cost_centers` ترجع 401 لـ anon.
- بعد نسخة احتياطية Production ناجحة (run `50878811689`) طُبِّقت الهجرتان على Production عبر workflow مؤقت محروس يرفض أي هدف غير `kgnucuzqiauufyiageez` (runs `50879364869`, `50879504185`): منح `cost_centers` كان مطبَّقاً مسبقاً وأُعيد تأكيده (authenticated: select/insert/update = t، anon = f)، و`anon_display_exec` انخفض **30 → 0**. تحقق حي على Production: `accounting_cash_flow_display` و`dashboard_core_display` ترجع 401، و`cost_centers` ترجع 401 لـ anon. حُذف الـworkflow المؤقت بعد الاستخدام.
- التحقق قبل التطبيق: `npx tsc -b` ✅، `npm run build` ✅ (يشمل `check:all`)، `npm run test:db` **136/136** ✅. لم يُنشر كود أو Worker آنذاك؛ الكتابة على Production اقتصرت على الهجرتين بعد نسخة احتياطية.
- R3 (Schemas المكشوفة): فحص Data API على Test وProduction: المكشوف `public, graphql_public` فقط؛ `auth` و`storage` ترجع 406 `PGRST106`؛ `graphql_public` بلا كائنات؛ `anon` مرفوض على `public.organizations` (401).
- تدقيق تكامل Production قراءة فقط (runs `50881204473`, `50881473690`): 0 قيود غير متوازنة، 0 فواتير مرحّلة بلا قيد أو بقيد غير مرحّل، 0 أرصدة مخزون سالبة. Findings: قيدان مرحّلان بلا سطور `SI-JV-SI-QA-T08-1` و`PI-JV-PI-QA-T07-1` (فرع QA، أثر مالي صفر)، وحركة `subcontract_receipt` بكمية صفر (2026-11-18). تحتاج قرار مالك/تنظيفاً معتمداً؛ لا حذف آلي. السكربت: `supabase/audit/production_integrity.sql`.
- المتبقي: UAT بحساب حقيقي (R5)، أدلة Manager (R8)، مطابقة FIFO/GL التاريخية (R10)، تنظيف البنود أعلاه.
- نُشر Worker الإنتاج (2026-12-21، runs `50888855843` أول نشر و`50889346288` تشغيل كامل أخضر) عبر `.github/workflows/production-deploy.yml` بعد إضافة سرّي `CLOUDFLARE_API_TOKEN` و`CLOUDFLARE_ACCOUNT_ID`: الأصول الجديدة `index-BfJ0wwN8.js` بدل `index-DuzFvVcQ.js`، والحزمة تشير إلى `kgnucuzqiauufyiageez` فقط بلا أثر لـTest. تحقق حي: الصفحة 200، `accounting_cash_flow_display` و`dashboard_core_display` و`cost_centers` ترجع 401 لـanon، و`AccountingPage`/`ConfirmDialog` chunks ترجع 200.

## 2026-12-21 — مراجعة التسليم النهائي: صلاحيات مراكز التكلفة وتحصين anon

- مراجعة نهائية للكود والواجهة/UX والـAPI. التقرير الكامل في `docs/FINAL_DELIVERY_REVIEW_2026-12-21.md`.
- تحقق آلي: 123 RPC و145 استدعاء كلها موجودة وتطابق أسماء الوسائط؛ 415 استعلام select بسيط بلا أعمدة مفقودة؛ 858 مرجع فلترة و40 كائن كتابة بعمود واحد غير موجود أُصلح؛ 103 جدول RLS و190 سياسة و0 صلاحية anon؛ 11/11 view بـsecurity_invoker؛ 0 عمود float.
- عيب P0: `cost_centers` أُنشئ بعد المنح الجماعي فلم يحصل `authenticated` على SELECT/INSERT/UPDATE؛ شاشة المحاسبة تفشل في `Promise.all`. أُضيفت migration `20261221162500_grant_cost_centers_authenticated.sql` (لم تُطبَّق على Test/Production).
- عيب P1: فلتر `.eq("organization_id")` على `product_variants` (عمود غير موجود) كان يُفرغ قائمة المقاسات في استيراد الأصناف بصمت. أُزيل الفلتر؛ RLS تحفظ النطاق عبر المنتج الأب.
- تحصين: 31 دالة عرض/تقارير كانت قابلة للتنفيذ بواسطة anon عبر منح PUBLIC الافتراضي. أُضيفت migration `20261221162600_revoke_anon_execute_from_display_rpcs.sql` تسحب PUBLIC/anon وتعيد منح authenticated وservice_role صراحةً (لم تُطبَّق).
- أُضيف `tests/db/table-privileges.test.mjs` كحارس انحدار للصلاحيات ومنع تنفيذ anon.
- PWA: أُضيفت أيقونات PNG 192/512 و180 لـiOS وسُجلت في manifest/index.html.
- فحص بصري حي لشاشة الدخول (عربي/إنجليزي، فاتح/داكن) عبر خادم Vite محلي بإعداد Test وهمي: لا أخطاء عرض؛ أُضيف إطار خفيف لشعار الدخول في الداكن لأنه كان يذوب في الخلفية (`src/ux-polish.css`).
- التحقق: `typecheck` ✅، `check:all` ✅، `build` ✅، `test:db` 135/135 ✅، `purchase-invoice-manual-pool` ✅. لم تُجرَ أي كتابة على QA/Production ولم يُنشر شيء.
- الحالة تبقى NOT READY حتى تطبيق الهجرتين على Test ثم Production، وإغلاق R1/R3/R5/R8/R10.

## 2026-12-21 — استكمال استيراد تكاليف التصنيع والتحقق الحي

- استُكمل فحص ملفات الاستمرارية والحالة الحية قبل مواصلة التنفيذ.
- أُصلح فحص `check:manager-cost-accounting`: كان يقرأ ملف migration غير مالك لمشغّل قيد تكلفة التعهيد، ثم صُحح نمط المطابقة. أصبح الاختبار يراجع migration `20261204122405_manufacturing_wip_accounting_posting.sql` الفعلي.
- CI run `50760620581` (#3199) على commit `172b898af4871d07ed4e0d3ea6113316a918fe8d` نجح بالكامل: build، Edge Functions، وDB invariants. شمل ذلك `check:all` وnpm audit وTypeScript/Vite وDeno واختبارات PGlite.
- أعيد التحقق من Production: قيود التسوية السبعة ما زالت posted ومتوازنة بإجمالي 8,800 ج؛ أمر MGR-PO-15 = 96/96 وأمر MGR-PO-22 = 34/34. لم تُجرَ أي كتابة إضافية على Production.
- Test ledger = 443 صفاً / 428 اسماً مميزاً؛ Production = 453 / 450. لم تُعدّل سجلات migration.
- تم تحديد فجوة الاستيراد القادمة: سجل التكاليف الحالي لا يربط بسطر المصدر على مستوى كل دفعة/إعادة استيراد، ولا بمعرّف مرحلة التشغيل، أو قيد المصدر وحساب المصروف الدقيق وقيد التسوية. كما أن staging الحالي لا يلتقط أسطر الشحن والخصم المصاحبة لفاتورة التصنيع. لذلك تظل كل هذه البنود pending_review ولا يجوز تحميلها آلياً.
- Worker الإنتاج ما زال 100% على v355 المعتمد؛ لم يحدث نشر أو تغيير traffic. لم تُطبق migrations على Test أو Production.
- تظل حالة المشروع NOT READY حتى إغلاق مراجعة migration ledger، قبول UI التفاعلي، أدلة استلام Manager، ومطابقة FIFO/GL وموافقة المحاسبة.

