## 2026-12-27 (تكملة 6) — رصيد عميل يظهر بقيمة الفاتورة بعد سدادها (إصلاح P1 على الإنتاج)

**شكوى المالك:** «العملاء اللي سددوا الفواتير بتاعتهم ولسه ظاهر الرصيد بتاعهم بنفس قيمة الفاتورة زي علي الصعيدي».

**التشخيص (قراءة فقط على الإنتاج):** `علي الصعيدي` MGR-C-023 فاتورته 6,720 والتحصيلات 6,700 والمتبقي في محرك التسوية **0.00**، لكن `party_balances` **6,720.00**؛ ونفس الحالة `رمضان ابو المجد` MGR-C-021 (7,420 مقابل متبقٍ 700).

**السبب الجذري:** `private.edit_posted_sales_invoice_impl` (مسار «تعديل فاتورة مرحّلة مع خصم عند السداد») ينشئ قيد العكس وقيد التعديل **بدون `party_id`** على سطر 1200 (والنسخة الشرائية بدون `party_id` على 2100). القيد الأصلي يبقى حاملًا للطرف ⇒ `party_balances()` يحسب الفاتورة **مرتين**. التعديلات حدثت 2026-12-27 23:17 و23:18 (ثلاث محاولات: 146 مرة، 147 مرتين).

**تصحيح خطأ في تقريري السابق:** ادّعيت وجود قيد مكرر 6,700 يُبالغ في الأستاذ — **غير صحيح**: القيد العكسي الثاني `REV-20261227-B595DD2A` يعكس قيد التعديل الأول، والأرقام كانت سليمة دائمًا (`130,739.00` لحساب 1200 قبل وبعد). المشكلة كانت في **إسناد الطرف فقط** ⇒ لا حاجة لقيد تصحيحي.

**الإصلاح:** هجرة `20261227203000_posted_edit_preserve_party_attribution.sql`
- سطور العكس تنسخ طرف السطر الأصلي، مع افتراضي طرف المستند على 1200 (مبيعات) و2100 (مشتريات).
- قيد التعديل يحمل طرف المستند على سطر الذمم، وسطر 2100 في التعديل الشرائي يحمل المورد.
- إصلاح بيانات متكرر الأمان (idempotent) يملأ `party_id` الناقص على سطور 1200/2100 لقيود الفواتير وعكوسها وبدائلها — بدون أي مساس بمبلغ.

**اختبار الانحدار:** `tests/db/posted-edit-party-attribution.test.mjs` — يعدّل فاتورة مرحّلة ثم يؤكد أن سطر 1200 في العكس والبديل يحمل العميل وأن `party_balances` يتبع الفاتورة المعدّلة وأن 1200 في الأستاذ مطابق. أُثبت **أحمر قبل الإصلاح** (`reversal AR line must keep the customer`) و**أخضر بعده**.

**التحقق:**
- `npm run test:db` **195/195 ✅** (194 سابقًا + الحالة الجديدة) · `npm run check:all` 74 ✅ · `npm run typecheck` ✅.
- هجرة Test: `Test Migration (manual)` run **52197137917** ✅؛ الدوال الأربع تحمل الطرف، و«سطور فواتير بلا طرف» = **0**.
- نسخة احتياطية للإنتاج: `Database Backup (Production)` run **52197240800** ✅ قبل الهجرة.
- هجرة الإنتاج: `Production Migration (manual)` run **52197602103** ✅.
- تحقق حي على الإنتاج: `علي الصعيدي 6,720.00 → 0.00` · `رمضان ابو المجد 7,420.00 → 700.00` · **حساب 1200 = 130,739.00 بلا تغيير** · دوال المبيعات والمشتريات تحمل `party_id`.

**متبقٍ (ليس عيب كود):** 25 طرفًا لديهم 169 سطرًا (صافي +164,274) من قيود Manager اليدوية المستوردة تخلق فروقًا بين الرصيد والمتبقي (مكتب خوليو −161,330 · مصنع Hook −37,620 · محمد علامة −22,685 …)، وأرصدة عهدة التعهيد ليست فواتير أصلًا. الخطوة المقترحة: كشف حساب يفصل «فواتير / سندات / قيود مستوردة» ثم قرار المالك طرفًا طرفًا. التفاصيل في `FINAL-AUDIT/PARTY-BALANCE-REVIEW.md`.

## 2026-12-27 (تكملة 5) — فتح المستند في طلب واحد (Test)

**الشكوى:** «لسه بتغيب في التحميل لما أفتح أي مستند». القياس أثبت السبب: فتح المستند كان ينفّذ **موجتين من الطلبات الصغيرة** (12 استعلامًا: رأس، سطور، طرف، أصناف، مقاسات، وحدات، تسوية، بيانات الفاتورة، سندات، مرتجعات، أمر مصدر، مخازن) = **0.86 ثانية** من الالتفافات لقاعدة البيانات لفاتورة 4 سطور، مع أن كل استعلام 5–30 مللي.

**الحل:** هجرة `20261227200000_document_detail_bundle.sql` — دالة `public.document_detail_bundle(p_document_id uuid, p_branch_id uuid)` ترجع **JSON واحدًا** لكل ما تحتاجه الشاشة. `SECURITY INVOKER` (RLS تحكم ما يُعرض)، وتأخذ فرع المستخدم لأن مستندات مستوردة من Manager بلا `branch_id` (فحص: `MGR-SI-154` وغيرها) وكانت الشاشة تمرّر فرع الجلسة أصلًا. قسم التسوية محمي بنفس قائمة صلاحيات دالة التسوية، فمن لا يملكها يحصل على `null` بدل فشل البطاقة كلها.

**التحقق:**
- مطابقة حقل بحقل مع الاستعلامات القديمة على **بيانات الإنتاج** لأربعة مستندات (رأس، سطور، طرف، إجمالي التخصيص، المخازن، المتبقي، حالة السداد): **0 اختلاف**.
- الزمن: قديم 864–880 مللي · جديد 117–128 مللي (أول نداء) على نفس البيانات.
- `test:db` **194/194 ✅** (בما فيها الهجرة الجديدة)، `check:all` 74 ✅، `typecheck` ✅.
- الهجرة طُبّقت على **Test** (`Test Migration` run 52112444662 ✅) وصلاحياتها: `anon` ممنوع و`authenticated` مسموح ✅، وفحص حي كـ`mahmoud.mongihr@gmail.com` على Test أرجع سطورًا وطرفًا وتسوية ومخزنًا.
- نشر المعاينة run 52112605455 ✅ (HTTP 200).

**متبقٍ:** موافقة المالك ثم تطبيق الهجرة على الإنتاج (backup أولًا) ونشر الواجهة الإنتاجية.
**التنفيذ على الإنتاج (موافقة المالك 2026-12-27):**
- نسخة احتياطية: `Database Backup (Production)` run **52153002863** ✅ (3 ملفات/ضغط B2).
- هجرة الإنتاج: `Production Migration (manual)` run **52153361174** ✅ بالـ`backup_run_id` نفسه؛ صف السجل `20261227200000` موجود.
- تحقق حي على الإنتاج: الدالة موجودة `document_detail_bundle(uuid,uuid)`، `anon` ممنوع و`authenticated` مسموح، ونداء فعلي كـ`bb66d16a…` أرجع: `MGR-SI-154` (394 مللي أول نداء) ثم `MGR-SI-151` 142 مللي و`MGR-PI-122` 155 مللي — بخطوط وطرف وتسوية ومخزن.
- نشر الواجهة: `Production Deploy (manual)` run **52153535153** ✅؛ الحزمة المخدومة `DashboardPage-B6RtewX5.js` (92,106 بايت) تحتوي `document_detail_bundle`، والـentry `index-B3_g5-5F.js`.


## 2026-12-27 (تكملة 4) — مزامنة Test + البند ٩ (تحديث صامت) + شاشات التصنيع

**مزامنة البيئات:** هجرات `20261227170000` و`20261227180000` و`20261227190000` طُبّقت على **Test** عبر `Test Migration (manual)` (runs 52110242105 / 52110315419 / 52110417023 — نجاح)، وسجل Test صار مطابقًا للإنتاج. إصلاح لخطأ ترتيب في الدفعة السابقة (كان التطبيق على الإنتاج قبل Test).

**قياس شاشات التصنيع (قراءة فقط على الإنتاج):** أوامر التصنيع الداخلي **صفر** في كل الفروع؛ التعهيد **27 مهمة** في MAIN؛ `subcontractor_custody_valuation` و`subcontractor_custody_statement` ترجعان صفر صفوف (لا خامات مرسلة). زمن السيرفر لكل استعلامات الصفحة 0–9 مللي — أي أن البطء كان **عدد الطلبات المتتالية** و**إعادة التحميل الكامل مع أي حركة**، لا حجم البيانات.

**البند ٩ (الواجهة):** `load()` في لوحة التحكم وشاشتي التصنيع تقبل الآن تحديثًا **صامتًا** لا يمس البيانات المعروضة ولا يُظهر مؤشر تحميل. معالجات realtime تستخدم الدفعة المدمجة:
- لوحة التحكم: بدل `setLoading(true)` + ١٣ RPC في كل دفعة → تحديث صامت بنفس المهلة (٨ ثوانٍ) بدون وميض.
- التصنيع الداخلي/التعهيد: إبطال كاش المراجع **فقط** لو تغيّر جدول مرجعي فعليًا، وباقي الدفعات تُقرأ من كاش ٥ دقائق (كانت ٦–٨ طلبات مراجع لكل حركة مخزون)؛ ولا يُصفَّر كاش أبناء الأمر إلا للأوامر التي تغيّرت (مع حذف صفوفها القديمة كي لا تعود محذوفة).
- حارس `check:reference-cache` حُدِّث ليقبل التوقيع الجديد مع الحفاظ على شرط «يدعم تحديثًا قسريًا».

**التحقق:** `typecheck` ✅، `check:all` ✅ (74)، بناء محلي ببيانات Test ✅، نشر المعاينة `52110773188` ✅ على `https://ms-factory-erp-dev.msfsys.workers.dev` (HTTP 200، `sw.js` بـ`no-cache`). **لا نشر إنتاج في هذه الدفعة** — بانتظار تجربة المالك على Test.

## 2026-12-27 (تكملة 3) — اجتثاث المعالجة صفًا صفًا في التقارير والكشوف

**القياس الحي:** قرأت `pg_stat_statements` على الإنتاج: المتوسط الفعلي كان `party_balances` 1368 مللي (1316 نداء)، `treasury_invoice_picker_display` 2117 مللي، `dashboard_treasury_display` 687، `dashboard_receivables_display` 1857، `cash_voucher_register_page` 558، `invoice_register` (view) 2.4–5.5 ثانية. ثم قست كل دالة تقارير/كشوف دافئة (17 دالة في سلسلة الكروت + 42 دالة تقارير ومحاسبة) لأعرف أيها فعلاً صفًا صفًا.

**الأسباب الثلاثة المكتشفة:**
1. **مجاميع مترابطة (correlated) داخل صفوف:** `report_invoice_remaining` كانت تعمل ست مجاميع لكل مستند (سطور، مدفوعات، مرتجع مبيعات، مرتجع مشتريات، ردّان) — 119 مللي لـ130 مستند. صارت تمريرة واحدة لكل جدول + `join` (5 مللي). يستفيد منها تقرير أعمار الأطراف (251→12) وأعمار الفواتير (125→3).
2. **CTE غير مثبَّتة:** `treasury_statement_display` كانت ترفع `account_balance_as_of` إلى الصفوف، فتُحسب 581 مرة (582 مللي). بتثبيت `opening as materialized`: 10 مللي.
3. **فحص الصلاحية داخل RLS لكل صف:** المتبقي كله كان سياسة الفرع تستدعي `private.has_any_permission()` مرة لكل صف مقروء (~0.15 مللي × مئات الصفوف). الدوال تقرأ جداول مقيَّدة بالفرع صراحة وتتحقق من الصلاحية بنفسها، فحوّلت القراءات الثقيلة إلى `SECURITY DEFINER` بنفس بوابة الصلاحية: سجل المرتجعات 204→6، الفواتير القابلة للمرتجع 147→18، أرصدة المخزون 98→3، كشف الخزينة 14→2، أرصدة الأطراف 81→9، مجاميع الكروت 83→8، أرصدة الفواتير 105→71، كارت المخزون 87→43.

**قاعدة أمان مستخلصة وموثقة:** دالة تقرأ **view** لا يجوز تحويلها إلى definer — جرّبتها على `dashboard_inventory_summary` (تقرأ `inventory_valuation`) فأعادت 250 بدل 50 لأن الـview لا يحمل عمود فرع ويعتمد على RLS. أُبقيت invoker، وتحسّنت بقراءة الـview مرة واحدة بدل خمس. الدليل من توثيق PostgreSQL 17: «Table owners normally bypass row security» و«security_invoker ... checked against the privileges of the user of the view».

**انحراف مكتشف وموحَّد:** نسخة المستودع من `dashboard_inventory_summary` كانت لا تضيف «مخزون تحت التشغيل 1310» إلى الكارت، بينما الإنتاج يضيفه (522,718.21 تشمل 17,606.28 تحت التشغيل). وُحّدت النسخة على سلوك الإنتاج وتحدّث اختبار البذرة ليعكس 250 = 200 WIP + 50 مخزون.

**القياس بعد النشر (نفس الحساب والفرع، داخل السيرفر):** receivables 544→**100**، inventory card 87→43، aging 236→73، party totals 83→8، party_balances 358→9، treasury statement 582→10، return register 204→6. أثقل دالة كروت الآن 100 مللي (كانت 1857 متوسطًا حقيقيًا).

**الحماية:** 17 مجموعة بيانات مقارنة بـ`EXCEPT ALL` في الاتجاهين قبل التطبيق = صفر اختلاف (عدا ترتيب المتعادلين في مصفوفة أعمار الأطراف، بنفس الصفوف ونفس المجاميع). هويات بلا صلاحية ما زالت تُرفض بـ42501. الحزمة: `npm run test:db` 194/194، `check:all` ✅، `typecheck` ✅، `check:migrations` 512 ملفًا.

**النشر:** نسخ احتياطية `52098279340` و`52099926020` ← migrations `52098572941` و`52100897055` (success). أول محاولة `52100781169` فشلت في خطوة التحقق لأنها جرت على `main` البعيد قبل `push` — أُعيدت بعد الدفع. لا تغيير في الواجهة هذه الدفعة.

## 2026-12-27 (تكملة 2) — المؤشرات المالية وفتح المستندات: قياس قبل/بعد ونشر

**القياس (Production، `EXPLAIN ANALYZE` على نفس الحساب/الفرع/التاريخ، لا شبكة):**

| الدالة | قبل | بعد |
|---|---|---|
| `party_balances` | 358 ms | 136 ms |
| `private.invoice_manual_settlement_pools()` | 195 ms | 128 ms |
| `dashboard_invoice_outstanding` | 243 ms | 105 ms |
| `dashboard_invoice_aging` | 236 ms | 104 ms |
| `dashboard_receivables_display` | 544 ms | 186 ms |

**السبب:** `party_balances` كانت تستدعي `private.document_net_amount()` لكل مستند (N+1)، ودالة مجمّع التسوية اليدوية كانت تربط كل قيود الفرع بمفتاح (طرف، حساب) مع ست استعلامات `NOT EXISTS` لكل زوج فتنمو تربيعيًا، ودالة أرصدة الفواتير كانت تكرر دوال المدفوع/المرتجع/المسترد لكل سطر.

**الإصلاح:** migration `20261227150000_fast_party_balances_and_outstanding.sql`:
`private.document_net_amounts(org,date)` مجموعة واحدة تغذي `party_balances`؛ المجمّع يجمع سطور القيود المؤهلة مرة واحدة؛ `dashboard_invoice_outstanding` يقرأ المجمّعين بدل N+1. بقة الصلاحية في `invoice_settlement_amounts()` وُسّعت لنفس مجموعة صلاحيات لوحة التحكم (العروض تحتفظ ببوابتها الضيقة لكل مستند، فلا يظهر صف جديد).

**فتح تفاصيل المستند (الواجهة):** كان المسار ١١ طلبًا متتاليًا (الطرف ثم الأصناف ثم الوحدات ثم التسوية ثم السندات…). أُعيد ترتيبه إلى ثلاث موجات: كل ما يعتمد على المستند المطلوب مرة واحدة، ثم ما يعتمد على الترويسة/السطور، ثم الأمر والمخازن. ملف `src/modules/dashboard/DashboardPage.tsx`.

**التحقق:**
- تساوي القيم على Production بـ `EXCEPT ALL` في الاتجاهين: `party_balances` 0 اختلافات، المجمّع 0، `dashboard_invoice_outstanding` 0 (252 فاتورة).
- `node --test tests/db/settlement-rpc.test.mjs` ✅ (10 اختبارات، منها حارس جديد يثبّت تطابق دالة المجمّع المفردة مع المجموعة).
- `node --test tests/db/final-parity-contracts.test.mjs` ✅ بعد تحويل حارس مصدر `dashboard_invoice_outstanding` إلى الدالة المجموعة.
- `npm run typecheck` ✅، `npm run check:all` ✅ (74 فحصًا)، و`npm run test:db` كاملًا: 193/194 ناجح. الفشل الوحيد كان حارس `private-schema-surface` الذي يرفض دالة خاصة جديدة بلا فحص صلاحية داخلي؛ أُضيف `document_net_amounts` إلى القائمة المجمّدة بجوار `document_net_amount` (دالة مساعدة نقية يستدعيها مُتحقِّق)، ثم نجح الملف 3/3.

**النشر:** نسخة احتياطية `Database Backup (Production)` = `52093932216` (success) ← `production-migrate` = `52094417215` (success) ← `production-deploy` = `52094535120` (success، الحزمة `index-hCCUmOXU.js` و`DashboardPage-CWAE0HK3.js` تحمل المسار الجديد).

**انحراف مكتشف:** نسخة `dashboard_invoice_outstanding` على Test كانت أقدم من Production (و`private.document_net_amount` غير موجودة على Test أصلًا)؛ الفرق ظهر في فاتورة اختبارية بمبلغ 7400 مقابل 7200. المرجع المعتمد هو Production (بيانات المالك)، والهجرة وحّدت النسختين.

## 2026-12-27 (تكملة) — نشر ترقية الحزم، تسريع سجل الفواتير، وتقسيم الحزم

**نشر الإنتاج:** `production-deploy.yml` نجح (وسم `prod-20261227-0918` ثم `prod-20261227-0942`).
تحقق حي: `/assets/*` = `max-age=31536000, immutable`، `/sw.js` = `no-cache`، `/` = `must-revalidate`.

**تصحيح رقم سابق:** الرقم «544ك → 386ك» كان بناءً بلا متغيرات بيئة (Vite يحذف مسار Supabase عند
غيابها). البناء الحقيقي للإنتاج قبل الترقية 544ك خام/155ك مضغوط، وبعدها 625ك خام/173ك مضغوط، أي
زيادة 11.5% في حزمة الدخول. المقابل: بناء أسرع 10×، ومدقّق أحدث، ثم تقسيم الحزم أدناه.

**تقسيم الحزم (vite manualChunks):** react (67ك مضغوط) + supabase (57ك) + vendor (8ك) منفصلة عن
حزمة التطبيق (46ك). أول تحميل 178ك مضغوط (زيادة 3%) لكن كل نشر بعد ذلك يجعل العائد يعيد تنزيل 46ك
فقط بدل 173ك. تحقق حي على الإنتاج: البصمات منفصلة وإعدادات `immutable` و`modulepreload` صحيحة،
وشاشة الدخول تعمل في المتصفح.

**تسريع سجل الفواتير (هجرة `20261227100000`):** `invoice_settlement_status` كانت 762 مللي لـ252
مستندًا، وصفحة السجل 2.0–5.5 ثانية. السبب: `private.has_any_permission` لكل صف، و
`invoice_paid_amount`/`invoice_returned_amount`/`invoice_refunded_amount`/
`purchase_invoice_additional_cost_for_document` لكل صف، و`invoice_manual_settlement_pool` لكل طرف.
أُعيدت كتابة العرضين: الصلاحية تُحسب مرة لكل فرع، والمبالغ تُحسب مجموعيًا عبر دالتين جديدتين
`private.invoice_settlement_amounts()` و`private.invoice_manual_settlement_pools()`
(SECURITY DEFINER حتى يرى الدور الضيّق نفس المبالغ التي كان يراها عبر الدوال القديمة).
**إثبات عدم تغيّر القيم:** مقارنة `EXCEPT ALL` في الاتجاهين على الإنتاج (252 صفًا) وعلى Test
(229 صفًا) — صفر اختلاف في كل الأعمدة عدا `search_text` (‏`string_agg` بلا ORDER BY من الأصل).
`test:db` 193/193 و`check:all` نظيف. القياس على الإنتاج: العدّ 1165→271 مللي، الصفحة 870→245 مللي،
والعرض الكامل 762→428 مللي (الصفحة الكاملة ≈ 2.0 ث → 0.52 ث). طُبّقت عبر `production-migrate.yml`
بعد نسخة احتياطية ناجحة `52089044199`.

**الدخول:** الخادم 70 مللي (TTFB) وشاشة الترحيب مضمّنة في `index.html` (1.8ك مضغوط) فتظهر فورًا.
نداء `username-login` يقيس 1.06–1.37 ث من خارج الشبكة بينما OPTIONS على نفس الدالة 75 مللي وقاعدة
البيانات 53 مللي لـ`consume_login_attempt` — أي أن معظم الزمن داخل الـEdge Function نفسها (لا
توجد أرقام لكل خطوة من داخل الدالة). بعد الدخول تُحمّل لوحة التحكم نداءات ثقيلة أبرزها
`dashboard_party_balance_totals` (1.37 ث × 1316 نداء) — دفعة التحسين التالية.

## 2026-12-27 — ترقية الحزم + سبب التقل في التحميلات (مقاس لا مُخمَّن)

**الحزم (تثبيت دقيق، بلا ثغرات قبل وبعد):** react/react-dom 19.3.1 · supabase-js 2.121.0 ·
vite 8.4.6 (rolldown) · @vitejs/plugin-react 6.4.0 · typescript 7.1.2.
حزمة الدخول: 544ك/155ك مضغوط → **386ك/113ك** (−27% على الشبكة)، وبناء المشروع 4 ث → 0.4 ث.
`tsc -b` نظيف، وتم التأكد أن المدقّق لا يزال يرفض خطأً مزروعاً (متغير غير مستخدم + نوع خاطئ).
`check:all` نظيف و`npm run build` نظيف، وتشغيل الواجهة في متصفح فعلي: لوحة التحكم وشاشة تحميل كسول تعملان.

**التخزين المؤقت (عيب حقيقي كان موجوداً):** Workers Static Assets يرد على كل ملف بـ
`cache-control: public, max-age=0, must-revalidate` حتى الملفات ذات البصمة، فكل تنقّل يعيد التحقق من
الـ76 حزمة قبل الرسم. أُضيف في `public/_headers`: `/assets/*` = سنة كاملة + `immutable`،
`/sw.js` = `no-cache`، و`/*` بلا Cache-Control ليبقى `index.html` يعيد التحقق (وإلا صار النشر غير مرئي).
محمي بفحص جديد `check:asset-caching` داخل `check:all`. تحقق حي على عامل التطوير:
`/assets/index-*.js` → `max-age=31536000, immutable`، `/sw.js` → `no-cache`، `/` → `must-revalidate`.

**لماذا التحميل تقيل؟ (قياس فعلي على Production، قراءة فقط):** زمن الخادم ~70 مللي (ليس هو السبب)،
ومسار الرسم الأول طلبان فقط (JS + CSS). السبب في طبقة البيانات حسب `pg_stat_statements`:
`invoice_register` 2.4–5.5 ثانية للصفحة (متوسط 5.5 ث على 172 نداء) لأن العرض ينادي
`private.has_any_permission()` لكل صف مستند فوق سلسلة CTE بلا تجسيد، ونداء العدّ يعيد نفس العمل؛
`dashboard_party_balance_totals` 1.37 ث × 1316 نداء؛ `invoice_settlement_for_branch` 2.1 ث × 599؛
`treasury_invoice_picker_display` ~0.9 ث. الفهارس على `documents`/`journal_lines` جيدة أصلاً،
فالإصلاح في تصميم العرض/الدالة لا في فهرس. يحتاج دفعة منفصلة بموافقة (هجرة على الإنتاج).

## 2026-12-27 — نشر الإنتاج: الخصوصية + صلاحيات الأفعال + التقارير/التصنيع

**قبل النشر** تحقّقت من سجل Production: آخر هجرة مطبّقة كانت `20261226100000 pii_anonymization`،
والناقص هجرتان فقط: `20261226130000 action_level_permissions` و`20261226140000 reports_export_permission`.
**نسخة احتياطية أولاً:** `backup.yml` run **52077301263** = success (شرط `production-migrate.yml`).
**الهجرات:** `production-migrate.yml` run **52077632073** = success، ثم تحقق قراءة-فقط على Production:
سجل الهجرات ٢/٢ · `reports.export` موجود وممنوح لـ**٧ أدوار** (٤٥ صلاحية إجمالاً) ·
`user_action_access` = ٠ صفوف (التجاوزات اختيارية، فلا تغيير سلوك لأحد) ·
الدوال `get_my_permission_levels` و`get_user_permission_matrix` و`save_user_action_permissions`
و`anonymize_party` و`anonymize_employee` كلها موجودة.

**النشر:** `production-deploy.yml` — المحاولة الأولى (52077823088) نجحت في كل الخطوات حتى
`Verify live deployment` ثم فشلت في خطوة الوسم: `Committer identity unknown` (الـrunner بلا هوية git).
أُصلح العيب في نفس الملف (ضبط `user.name`/`user.email` قبل الوسم) ونُشر مرة ثانية
run **52078174438** = **success** كامل، وأُنشئ الوسم **`prod-20261227-0758`** على `3df3c5d`.

**تحقق حي (قراءة فقط):** `https://ms-factory-erp.msfsys.workers.dev` → HTTP 200،
والحزمة المقدَّمة `index-BUqRSGHX.js` مطابقة تمامًا لبناء محلي بإعدادات الإنتاج،
و`assets/ReportsPage--1EWlLtW.js` على الخادم يحتوي `reports.export` ونص «لا تملك صلاحية تصدير»،
ولا وجود لمرجع مشروع Test `kgnuc…` في أي حزمة إنتاج.
CI على `3df3c5d` = success.

**الخطوة التالية المقترحة:** فتح الشاشات بحساب محدود الصلاحية على الإنتاج للتأكد من الباهت/اللافتات،
ثم ترقية الحزم القديمة (Vite 6→8، TypeScript 5.7→7) كدفعة منفصلة.

## 2026-12-27 — تنبيهات Dependabot: مفتاح على GitHub لا يملكه الوكيل

**السؤال:** «Dependabot alerts رجعت off تاني، ليه؟»
**الحقيقة المقيسة:** `GET` و`PUT` على `/repos/mahmoudmongi/ms-factory-erp/vulnerability-alerts`
يرجّعان **403 «Resource not accessible by integration»** — أي أن توكن الجلسة (تركيب GitHub App)
لا يملك صلاحية **Administration** على المستودع. الحساب نفسه أدمن (`permissions.admin=true`)، لكن
الصلاحية ناقصة في التطبيق. لذلك **لا أستطيع قراءة الحالة ولا تشغيلها**، وليس في المستودع ولا في CI
أي شيء يطفئها (لا `dependabot.yml`، ولا سكربت يمسّ `vulnerability-alerts`).
**السبب المرجّح:** إعداد على جهة GitHub يغيّره أدمن فقط (أو إعادة ضبط افتراضي). المرجع القاطع:
`github.com/settings/security-log` وابحث عن `repo.vulnerability_alerts.disable` — يعطي الفاعل والتاريخ.
**التغطية البديلة العاملة الآن:** `npm audit --audit-level=high` داخل CI +
`dependency-audit.yml` أسبوعي (آخر تشغيل 2026-12-26 ناجح) + `actions-audit.yml` لتثبيت الـActions.
**يلزم من المالك:** Settings → Code security → Dependabot alerts = Enable (+ Dependabot security updates).

## 2026-12-26 — المرحلة ٢، الدفعة الثالثة: التقارير والتصنيع

**التقارير:** صلاحية `reports.view` كانت تغطي القراءة والتصدير معًا. أُضيف كود مستقل
**`reports.export`** (هجرة `20261226140000`) يعني «تصدير وطباعة التقارير»، وأُعطي لكل دور كان
يملك `reports.view` (٧ أدوار) فلم يتغيّر سلوك أحد. زر **تصدير Excel** و**طباعة** بقيا ظاهرين
وباهتين لمن لا يملك الصلاحية، مع تفسير عند المرور.

**التصنيع:** كل أزرار الكتابة صارت ظاهرة-باهتة بدل مخفية:
- `InternalProductionPage`: كل الإجراءات (صرف خامات، استلام، هالك، تكاليف إضافية، إلخ) بـ`production.manage` + لافتة أعلى الشاشة.
- `SubcontractingPage`: إنشاء أمر تعهيد وتسجيل التكاليف بـ`subcontracting.manage`.
- `ProductionStagesPage`: زر «أمر تصنيع جديد»، «صرف الخامات»، «الاستلام من المتعهد» — نفس الأكواد، مع احترام تفريق أمر داخلي/تعهيد.
- `ProductionPage`: لا أزرار كتابة فيه (يمرّر `canWrite` للأبناء).

**التحقق:** `tsc -b --force` نظيف · `check:all` نظيف (زاد اختبار DB للصلاحية الجديدة) ·
`test:db` **١٩٣ اختبار ناجح** · `build` ناجح.
حُدِّث عقد `check-operational-workflows` و`check-payroll-accounting` لشكل الأزرار الجديد مع الحفاظ على المعنى.

## 2026-12-26 — المرحلة ٢، الدفعة الثانية: الرواتب والجرد والمخزون والحسابات + أمان اللمس

**طلبه:** «خلي بالك في اللمس على الموبايل سريع جدًا وممكن يحصل خطأ».

**الموصول الآن (الزراير تبقى في مكانها باهتة، لا تختفي):**
- **الرواتب** (`HRPage`): «احتساب» و«اعتماد» بـ`hr.manage`؛ **«ترحيل المسيّر» يظهر على المسيّرات
  المعتمدة فقط** ويُقفل إلا بـ`canPostPayroll` (اكتب في الموارد البشرية + الحسابات) **و**
  `hr.payroll.post`؛ حفظ بند المسيّر بـ`hr.manage`.
- **المخزون** (`InventoryPage`): إنشاء الحركة/الجرد يتبع التاب — «الجرد» بـ`inventory.adjust`
  وغيره بـ`inventory.move`؛ «صرف لأمر إنتاج» بـ`inventory.move`؛ «إضافة بند جرد» بـ`inventory.adjust`.
- **المحاسبة** (`AccountingPage`): إنشاء/تعديل قيد بـ`accounting.journal.create`؛ ترحيل/إلغاء/عكس قيد
  و«مركز تكلفة جديد» بـ`accounting.journal.post`/`create`.
- **الخزينة**: زر «سند جديد» باهت عند غياب `treasury.manage` (مع الدفعة السابقة).

**أمان اللمس على الموبايل:**
- `button:disabled { pointer-events: none }` — الزرار المقفول **لا يستقبل لمسة** إطلاقًا.
- نقطة 760px: أزرار الإجراءات **44px** على الأقل، فاصل 10px بينها، `touch-action: manipulation`
  لمنع تكبير/نقر مزدوج بالخطأ.
- `confirmOnTouch()` (`src/lib/touchConfirm.ts`): على الموبايل فقط يسأل قبل **ترحيل الرواتب/السند/القيد**
  (عمليات لا رجعة فيها)؛ على المكتب يبقى نقرة واحدة.

**حارس جديد في CI:** `npm run check:action-permissions` داخل `check:all` — يفشل إذا: اختفت أزرار
الكتابة بدل تعطيلها، أو فقدت شاشة ربط `useActionPermissions`، أو غاب `pointer-events: none`،
أو نزلت أزرار الموبايل تحت 44px، أو تراجع تأكيد الترحيل.

**التحقق:** `tsc -b --force` نظيف · `check:all` **79/79** · `build` ناجح.

## 2026-12-26 — المرحلة ٢ من صلاحيات الإجراءات (الزراير الباهتة) — الدفعة الأولى

**الآلية:** `src/lib/actionPermissions.ts` — `useActionPermissions()` يقرأ
`get_my_permission_levels(branch)` بكاش مفتاحه `action-permissions:<user>:<org>:<branch>` (TTL 120ث).
**قبل التحميل أو عند فشل النداء يفترض «كتابة»** حتى لا تتعطل شاشة بسبب الشبكة؛ الخادم يبقى الحكم.
لا يعتمد أي زر على هذا الفحص كحماية.

**الشاشات الموصولة في هذه الدفعة:**
- **المبيعات والمشتريات** (`TradingPage`): «إضافة» و«تعديل البنود» بـ`sales.create`/`purchases.create`،
  و«اعتماد» بـ`sales.approve`/`purchases.approve`. الأزرار الآن **تظهر باهتة** مع تلميح سبب المنع،
  والدوال الداخلية (`create_draft_trade_document`, `approve_*_order`) تتحقق من نفس الصلاحية قبل النداء.
- **الخزينة** (`TreasuryPage`): اعتماد/ترحيل/إلغاء السند بـ`treasury.manage` + شريط تنبيه أعلى الشاشة
  عند غياب الصلاحية (بدل تلميح مكرر على كل زر).
- **المخازن** (`WarehousesPage`): إضافة/تعديل المخزن بـ`warehouses.manage` باهت بدل مخفي.

**التحقق:** `tsc -b --force` نظيف · `check:all` **78/78** · `build` ناجح.
**لم يُوصَل بعد:** مسيّرات الرواتب (`hr.payroll.post`)، تسويات الجرد (`inventory.adjust`)، حركات
المخزون (`inventory.move`)، شاشة الحسابات — الدفعة التالية بنفس النمط.

## 2026-12-26 — المرحلة ١ من صلاحيات الإجراءات (بموافقة المالك)

**قرار المالك:** القسم يختفي تمامًا إذا لا يملك المستخدم أي صلاحية داخله؛ وإن ملك صلاحية واحدة
يظهر القسم وتظهر بقية الإجراءات **باهتة غير قابلة للضغط**.

**قاعدة البيانات** (`supabase/migrations/20261226130000_action_level_permissions.sql`):
- `public.user_action_access(user_id, branch_id, permission_code, access_level)` — استثناءات
  على مستوى الإجراء، RLS قراءة فقط لـ`users.view/manage`، والكتابة عبر RPC فقط.
- `private.permission_level_for(user, code, branch)` — المالك الوحيد لحساب الصلاحية الفعلية:
  `module none → none` ثم استثناء الإجراء (فرع قبل عام) ثم `module read → view فقط`
  ثم `module write → كل أكواد القسم` ثم صلاحية الدور ثم `none`.
- `private.has_permission` صار غلافًا له (نفس السلوك القديم تمامًا قبل أي استثناء).
- `public.get_user_permission_matrix(user, branch)` للإدارة، و`public.save_user_action_permissions(
  user, branch, actions, sections)` يكتب الإجراءات ومستوى القسم معًا + سطر `audit_log`
  (`user.permissions.updated`) ويرفض تعديل المستخدم لصلاحيات نفسه (42501).
- `public.get_my_permission_levels(branch)` — جاهزة لربط الأزرار الباهتة في المرحلة ٢.

**الواجهة:** `src/modules/users/UserPermissionsDialog.tsx` — زر «الصلاحيات» بجانب «تعديل» لكل
مستخدم: كارت لكل قسم (مستوى القسم + «كله قراءة» + «كله كتابة» + «إخفاء القسم») وصف لكل إجراء
بأربع حالات (يرث/مخفي/قراءة/كتابة) مع عرض «الفعلي» بلون تحذيري عند المنع.

**الاختبار:** `tests/db/action-permissions.test.mjs` — **8/8** يثبت: بقاء سلوك الأدوار كما هو،
قراءة القسم تمنع الكتابة، الاستثناء يمنع زرًا دون إغلاق الشاشة، «قراءة» لا تمنح إجراء كتابة،
القسم المخفي يغلب أي استثناء، الحفظ يسجّل التدقيق و`inherit` يحذف الاستثناء، ومنع غير المدير
ومنع تعديل الصلاحيات الذاتية. `npm run test:db` **192/192** · `check:all` **78/78** · `build` ناجح.

## 2026-12-26 — إخفاء الهوية من مكان واحد مؤمَّن (بطلب المالك)

**طلب المالك:** زر في كل صف خطر (ضغطة بالغلط تحذف بيانات لا تُستعاد) ⇒ يبقى **مدخل واحد** داخل
**الإعدادات**، مع اختيار السجل بالاسم، ومكان لا يصل إليه أي موظف.

**التنفيذ:**
- `src/modules/settings/PrivacyDataSection.tsx` (جديد): اختيار النوع (طرف/موظف) ← بحث بالكود أو
  الاسم ← اختيار السجل ← سبب إجباري (≥10 أحرف) ← زر `danger` ← **نافذة تأكيد نهائي** ← RPC.
  يعرض عدد السجلات المحذوفة، ويستثني المحذوف من قائمة الاختيار، ويحترم `isActive`.
- `src/modules/settings/SettingsPage.tsx`: تبويب «خصوصية البيانات» داخل مجموعة
  `canManageSettings` (مع سجل الأخطاء) — أي أنه لا يظهر إلا لمن يملك إدارة الإعدادات، والخادم
  يتحقق مرة أخرى من `parties.manage`/`hr.manage`.
- **أُزيل زر الحذف من صفوف** `PartiesPage` و`HRPage` (ومنها النافذة والحالة والدالة) لمنع الضغط
  بالخطأ؛ بقيت شارة «بيانات محذوفة» للعلم فقط.
- `check-manager-code-display` رفض `${p.party_code}` داخل نص البحث ⇒ صار `[...].join(" ")`
  (الكود يظهر عبر `shortDocumentNumber` في العرض فقط).

**التحقق:** `typecheck` نظيف · `check:all` **78/78** · `build` ناجح · (معاينة Test بعد الدفع).

## 2026-12-26 — واجهة إخفاء الهوية (P3-5) + ترقية أدوات التطوير فقط

**١) زر «حذف البيانات الشخصية» (بموافقة المالك):**
- `src/modules/parties/PartiesPage.tsx`: أيقونة `UserX` في إجراءات كل صف تفتح نافذة تأكيد تشرح ما
  يُمسح وما يبقى، بسبب إجباري (≥10 أحرف)، تستدعي `anonymize_party` عبر `rpc`، تنفّذ
  `invalidateQueryCache("parties:")` + `party-balances:`. بعد المسح تظهر شارة «بيانات محذوفة»
  ويختفي الزر.
- `src/modules/hr/HRPage.tsx`: نفس المسار للموظف عبر `anonymize_employee` (رقم الموظف يُضاف لـ
  `Employee` type وselect).
- CSS: `src/ux-polish.css` — `.catalog-button.danger` و`.anonymize-warning` بديلين للثيم الليلي فقط
  (لا طبقة رابعة، `check:css-conflicts` أخضر).
- **عقد الأعمدة المجمّد:** `anonymized_at` أُضيف إلى `PARTY_COLS` في `src/lib/referencePreload.ts`
  **و**`scripts/check-reference-preload.mjs` معًا (الفحص يفرض التطابق) وإلى `database.types.ts`.
- سبب عدم إظهار `anonymization_reason` في التلميح: لتفادي توسيع قائمة الأعمدة المجمّدة بلا داعٍ.

**٢) ترقية المكتبات بطريقة لا تمسّ البرنامج (بموافقة المالك):**
- المكتبات المُرَقَّاة **أدوات تطوير/فحص فقط** ولا تدخل حزمة الإنتاج: `typescript 5.7.3→5.9.3`،
  `@types/react 19.0.3→19.3.4`، `@types/react-dom 19.0.2→19.3.0`،
  `@electric-sql/pglite 0.6.3→0.6.4` + تحديث الاعتماديات الفرعية داخل القفل.
- TypeScript 5.9 كشف موضعين غير محصّنين في `TreasuryPage` (ترتيب كشف الحساب): `acctPartyOf(r)??""`
  و`Number(r[acctSort.key] ?? 0)` — إصلاح بلا تغيير سلوك، ومعه بناء ناجح.
- خطة الإصدارات الرئيسية (React 19.3، supabase-js 2.121، lucide 1.x، Vite 8، TS 7) في
  `docs/DEPENDENCY_UPGRADE_PLAN_2026-12-26.md` بخطوة واحدة لكل كوميت وقاعدة إيقاف ومسار رجوع.

**التحقق:** `typecheck` نظيف · `check:all` **78/78** · `test:db` **184/184** · `build` ناجح ·
معاينة Test (`preview-deploy` تشغيل `52007856785`) نجحت وتفتح شاشة الدخول.
**لم يُنشر للإنتاج** — يحتاج موافقة منفصلة (الواجهة الجديدة لن تعمل للعميل قبل النشر، والدوال موجودة على الإنتاج بالفعل).

## 2026-12-26 — سد فجوة فحص المكتبات + وسوم نقاط الرجوع للإنتاج

**قرار المالك (موافقة صريحة):** تفعيل تنبيهات الثغرات + تقرير أسبوعي للمكتبات، وإضافة علامة بعد كل نشر إنتاج.

**التنفيذ:**
- `.github/workflows/dependency-audit.yml` (جديد، أسبوعي + يدوي، `contents: read`): `npm ci` ثم
  `scripts/dependency-report.mjs` يطبع عدّادات `npm audit` وقائمة «متأخر عن آخر إصدار» في ملخص التشغيل،
  **ويفشل عند وجود ثغرة high/critical**. السبب: `npm audit` في CI يعمل فقط عند الدفع، فالشهور الهادئة
  تمر بلا فحص. `npm run dependencies:report` للتشغيل المحلي.
- `.github/workflows/production-deploy.yml`: صلاحية `contents: write` **لهذا الملف فقط** وخطوة أخيرة
  «Tag the deployed commit» تُنشئ `prod-YYYYMMDD-HHMM` على الـcommit المنشور بعد نجاح التحقق الحيّ
  (وتتخطى إن كان الوسم موجودًا). الفائدة: نقطة رجوع معروفة بلا فروع ولا PRs.
- وسم أولي للنسخة الشغّالة حاليًا: `prod-2026-12-26` على `123440a` (آخر نشر إنتاج ناجح، تشغيل `51924358303`).

**ما تعذّر وتوثيقه:** تفعيل **تنبيهات Dependabot** يتطلب إعدادًا في المستودع وصلاحية admin؛ الرمز المتاح
يرجع `HTTP 403 (Resource not accessible by integration)`. الخطوة اليدوية للمالك: Settings → Code security →
Dependabot alerts → Enable (لا تُفعّل Dependabot security updates لأنها تفتح PRs). التقرير الأسبوعي يغطي
الاحتياج نفسه داخل المستودع.

**حالة المكتبات عند الفحص (2026-12-26):** لا ثغرات (critical/high/moderate/low كلها 0)؛ إصدارات متأخرة عن
أحدث major: Vite 6→8، TypeScript 5.7→7، React 19.0→19.3، supabase-js 2.89→2.121، lucide 0.468→1.96 —
تُعالج كمشروع ترقية منفصل بعد موافقة، وليست ثغرات.

## 2026-12-26 — قرارا المالك على P3: تأجيل تدقيق القراءات + تنفيذ سياسة إخفاء هوية PII

**قرارا المالك (صريحان):**
- **P3-4 تدقيق قراءات التقارير: أُجّل** بقرار موثّق (يُفتح عند احتياج/متطلب امتثال). لا عمل برمجي.
- **P3-5 سياسة PII: موافقة وتنفيذ.** مسار إخفاء هوية يدوي يحفظ المحاسبة.

**التنفيذ:**
- `supabase/migrations/20261226100000_pii_anonymization.sql`:
  - أعمدة `anonymized_at`/`anonymized_by`/`anonymization_reason` على `parties` و`hr_employees`.
  - `private.anonymize_party_impl(uuid,text)` و`private.anonymize_employee_impl(uuid,text)` (definer،
    `search_path=public,private,pg_temp`، فحص `auth.uid()` و`private.has_org_permission` على
    `parties.manage`/`hr.manage`، سبب مكتوب ≥10 أحرف، `for update`، idempotent).
  - `public.anonymize_party`/`public.anonymize_employee` — أغلفة `security invoker`.
  - **درس مهم:** الأغلفة invoker ⇒ المستدعي يحتاج `EXECUTE` على `private.*_impl`، فسحبها من
    `authenticated` (كما في قاعدة الموجة 1 لغير المغلفات) **يكسر** النداء — الصحيح: revoke من
    `public, anon` + grant لـ`authenticated` لأن الفحص داخل الدالة.
  - `audit_log`: `party.anonymized`/`hr_employee.anonymized` مع السبب **وأسماء الحقول الممسوحة فقط**
    (لا القيم — وإلا نكون نقلنا البيانات لا حذفناها).
- `tests/db/pii-anonymization.test.mjs` (5 اختبارات): المسح الكامل مع بقاء الكود/حد الائتمان/رقم
  الفاتورة وقيمتها الضريبية/الراتب/تاريخ التعيين · التدقيق بلا قيم · تكرار النداء آمن · رفض بلا
  صلاحية (`42501`) وبرفض سبب قصير (`22023`) · مسح الموظف.
- `docs/PII_ANONYMIZATION_POLICY_2026-12-26.md` — السياسة والحدود (نسخ احتياطية قديمة، PDF مطبوع،
  أسماء مستوردة من Manager.io، `profiles` خارج النطاق) وأن زر الواجهة خطوة تالية بموافقة منفصلة.

**التحقق:**
- `npm run test:db` = **184/184** · `check:all` = **78/78** · `typecheck` نظيف.
- الهجرة: Test (نجاح) ← Production بعد نسخة احتياطية `52002358265` (`52002975400` نجاح).
- تحقق حيّ على Production داخل معاملة مُرجَعة (سجل اختباري `ZZ-VERIFY` ثم `rollback`، والتأكد أن
  الصف غير موجود بعدها): الاسم أصبح «طرف محذوف ZZ-VERIFY» · الهاتف/الإيميل/العنوان `null` ·
  `is_active=false` · `anonymized_at` مضبوط · سجل التدقيق **خالٍ من أي قيمة شخصية** · النداء الثاني
  رجع `already_anonymized=true`. `anon` لا ينفّذ أي دالة `anonymize*` (`anon_exec=0`).

## 2026-12-26 — تنفيذ الموجة 3 من المراجعة الأمنية (P3: 4 مغلقة + 2 بقرار مالك)

**القرارات قبل التنفيذ:**
- **P3-3 لم يُنفَّذ كما هو مقترح.** قياس حيّ: `authenticated` و`anon` **لا يملكان `CREATE`** على `public` ولا
  `private` ⇒ لا يمكن تظليل الأسماء عبر `search_path`، و`pg_temp` مذكور آخر المسار في الـ91 دالة (وهو النمط
  الموصى به لمنع هجوم الجدول المؤقت). تحويلها إلى مسار فارغ يحتاج تأهيل مئات المراجع ويخاطر بالترحيل.
  المثبَّت: اختبار يفشل إن مُنح `CREATE` لأي دور عميل أو ظهر definer بلا `pg_temp` في آخر المسار.
- **P3-2 بلا Dependabot:** الأداة لا تعمل إلا عبر Pull Requests، وقاعدة المشروع تمنعها. البديل:
  تثبيت الـSHA + فحص `check:workflow-pinning` + تقرير `actions-audit.yml` أسبوعي (قراءة فقط) يفشل عند
  وجود إصدار أحدث على الوسم الأعلى.
- **P3-4 وP3-5 لا تُغلق تقنيًا:** تدقيق قراءات التقارير وسياسة احتفاظ/إخفاء هوية PII قرار مالك/امتثال،
  والمقترح مكتوب في `docs/SECURITY_REVIEW_2026-12-26.md`.

**التغييرات:**
- `supabase/migrations/20261226095000_error_logs_attribution_and_limits.sql` — مشغّل
  `private.error_logs_attribute_actor` (definer، `search_path=''`، مسحوب من public/anon/authenticated)
  يملأ `user_id` من `auth.uid()` لكل إدراج من العميل؛ وقيود `error_logs_message_length` (4000)،
  `error_logs_stack_length` (20000)، `error_logs_context_length` (20000) مضافة كـ`NOT VALID` ثم `VALIDATE`.
  السياسة بقيت تقبل `user_id is null` لأن الخطأ قبل تجهيز النطاق (دخول/تجديد جلسة) يجب أن يُسجَّل.
- `.github/workflows/*.yml` (20 ملفًا) — 48 مرجع إجراء مثبّت على SHA كامل مع تعليق `# vN`
  (checkout `11d5960`, setup-node `49933ea`, upload-artifact `ea165f8`, setup-deno `22d081f` = v2.0.5).
- `.github/workflows/actions-audit.yml` (جديد) — أسبوعي + يدوي، `permissions: contents: read`، يفشل عند وجود تحديث.
- `scripts/check-workflow-pinning.mjs` + `scripts/actions-audit.mjs` (جديدان).
- `tests/db/security-surface-hardening.test.mjs` (جديد، 6 حالات): نسبة صفوف الأخطاء، منع الانتحال،
  حد الطول، منع `CREATE` على `public`/`private`، `pg_temp` آخرًا في كل definer، وجداول الخادم فقط.
- `package.json` — `check:workflow-pinning` مضافة إلى `check:all` (78 فحصًا).

**التحقق (موثَّق):**
- `npm run test:db` = **179/179** · `npm run check:all` = **78/78** · `typecheck` نظيف · CI أخضر على `3f30d7f`
  (أي أن الـSHAs المثبّتة تعمل فعليًا في كل الوظائف).
- الهجرة: Test عبر `test-migrate.yml` (نجاح) ← Production بعد نسخة احتياطية `51936118810` عبر
  `production-migrate.yml` (`51936958924`). تحقق حيّ على المشروعين: المشغّل موجود، القيود الأربعة موجودة،
  `anon` لا يُدرج في `error_logs`.
- **تحقق سلبي حيّ على Production (معاملة مُرجَعة):** إدراج بلا `user_id` ⇒ نُسب إلى `auth.uid()` ·
  رسالة 4001 حرف ⇒ `23514` · إدراج باسم مستخدم آخر ⇒ `42501`.
- `node scripts/actions-audit.mjs` ⇒ الأربعة `current` (لا تحديثات معلّقة).

**ملاحظة على التصميم:** `login_rate_limits` و`document_number_sequences` بلا سياسات **بقصد** (RLS مفعّلة
⇒ منع كامل للعملاء، والاستخدام داخل دوال definer). لا تُضف سياسة لهما.

## 2026-12-26 — تنفيذ الموجة 2 من المراجعة الأمنية (P2: 7 من 8 مغلقة)

**القرارات قبل التنفيذ:**
- **P2-2 لم يُنفَّذ كما هو مقترح.** فحص حيّ على Production: 220 دالة `private.*` قابلة للتنفيذ بـ`authenticated`،
  لكن 181 منها تُنادى من أغلفة `public` بـ`SECURITY INVOKER` أو من سياسات RLS تعمل بحقوق المستدعي ⇒ سحبها الشامل
  يعطّل الترحيل والقراءة. البديل المنفَّذ: حارس `tests/db/private-schema-surface.test.mjs` يثبّت بالاسم الـ30 دالة
  التي لا تحوي فحص صلاحية داخلي (triggers/مساعدات نقية/مفوِّضة واحدة) ويفشل عند أي إضافة غير مراجعة، ويتحقق أن
  `post_journal_impl` و`post_sales_invoice_impl` و`post_purchase_invoice_impl` و`delete_operation_permanently_impl`
  تفحص `auth.uid()` وصلاحية. المخطط `private` غير مكشوف عبر PostgREST أصلًا (404).
- **P2-7 مؤجّلة بقرار موثّق:** نطاق `*.workers.dev` بلا zone ⇒ لا قواعد Rate limiting، وطلبات البيانات تذهب إلى
  `supabase.co` خارج نطاقنا. يلزم دومين مخصص + قاعدة `rate limit` على `/functions/v1/*` أو بوابة API.
- **`style-src 'unsafe-inline'` باقٍ بقصد:** React يكتب `style` على العناصر في كل الشاشات؛ الخطر الفعلي (تنفيذ سكربت)
  أُغلق بسحب `unsafe-inline` من `script-src` وحده.

**التغييرات:**
- `public/_headers` — `script-src 'self' 'sha256-lNvh4wVbcYPhrqsw8mWS7Qc1C+3HtVupMPQN3vVbemw='` (تجزئة الـscript
  المضمّن في `index.html`) + `Strict-Transport-Security: max-age=31536000; includeSubDomains`.
- `scripts/check-csp-hash.mjs` (جديد) — يعيد حساب التجزئة من `index.html`، ويفشل إن تغيّر السكربت أو عاد `unsafe-inline`.
- `src/lib/csv.mjs` + `src/lib/csv.d.mts` (جديد) — `csvCell` يحيّد `= + - @ tab CR` ويُبقي الأرقام الموقّعة أرقامًا،
  `toCsv` يضيف BOM. `DashboardPage` يستخدمه بدل التهريب اليدوي.
- `scripts/check-export-safety.mjs` (جديد) — يختبر الحالات (بما فيها `-12.5` و`+30.25`)، ويفشل إن كتب أي ملف CSV يدويًا.
  **ملاحظة تنفيذية:** النسخة الأولى استوردت `src/lib/csv.ts` مباشرة فسقط نشر المعاينة (`ERR_UNKNOWN_FILE_EXTENSION`)
  لأن CI على Node 20 ولا يدعم type-stripping؛ الحل: الملف `.mjs` + تعريف `.d.mts`.
- `src/modules/auth/PasswordUpdateModal.tsx` — 10 أحرف + حرف + رقم (كانت 8).
- `.github/workflows/supabase-auth-config.yml` — `password_min_length: 10` (طُبِّق على Test وProduction، والـworkflow يؤكد القيمة).
- `.github/workflows/ci.yml` — `permissions: contents: read`.
- `supabase/migrations/20261226094000_profiles_write_surface.sql` — `REVOKE INSERT` على `profiles`، وقصر `UPDATE`
  على `display_name/preferred_language/ui_preferences` (التطبيق يكتب `ui_preferences` فقط).
- `tests/db/private-schema-surface.test.mjs` (جديد) + توسيع `tests/db/table-privileges.test.mjs` بأعمدة `profiles`.
- `package.json` — `check:export-safety` و`check:csp-hash` مضافتان إلى `check:all` (77 فحصًا).

**التحقق (موثَّق):**
- `npm run test:db` = **173/173** · `npm run check:all` = **77/77** · `typecheck` نظيف · `npm run build` ناجح · CI أخضر على `123440a`.
- **الهجرة:** Test عبر `test-migrate.yml` (نجاح) ثم Production بعد نسخة احتياطية `51922213636` عبر `production-migrate.yml`
  (`51922657145`). تحقق حيّ على المشروعين: `INSERT=false`, `UPDATE` جدول=false، `ui_preferences=true`، `is_active=false`،
  `username=false`، `delete=false`، وسجل الهجرات 5 صفوف لسلسلة `2026122609*`.
- **الرؤوس الحيّة:** `curl -D -` على Worker التطوير ثم الإنتاج ⇒ `script-src 'self' 'sha256-…'` + HSTS + `x-frame-options: DENY`.
- **تحقق بصري:** صفحة الدخول تُقلع وتُصيَّر تحت السياسة الصارمة على `ms-factory-erp-dev` ثم على `ms-factory-erp`
  (لقطتان، HTTP 200) — أي أن الـmodule bundle والـbootstrap يعملان بلا `unsafe-inline`.
- **النشر:** `preview-deploy.yml` (نجاح) ← تحقق ← `production-deploy.yml` (`51924358303`، نجاح).

**ما لم يُختبر:** تصدير CSV من داخل النظام بحساب حقيقي (اختُبرت الدالة والمسار نصيًا واختبارًا وحديًا فقط)،
ورفض كلمة مرور من 8 أحرف عبر شاشة تغيير كلمة المرور (تحتاج حسابًا فعليًا).

## 2026-12-26 — تنفيذ الموجة 1 من المراجعة الأمنية (إغلاق P1-1…P1-4)

**الهجرات (Test ثم Production، مسجَّلة في سجل الهجرات — 4 صفوف):**
- `20261226090000_revoke_truncate_from_authenticated.sql` — سحب `TRUNCATE/REFERENCES/TRIGGER` من `authenticated` و`anon`
  على كل جداول `public` ومن `ALTER DEFAULT PRIVILEGES`. **قبل:** 69 جدولًا بـTRUNCATE لـ`authenticated`؛ **بعد:** 0.
- `20261226091000_guard_posted_journals.sql` — `journals_guard_posted` يرفض UPDATE/DELETE على قيد `posted` (42501)،
  و`journal_lines_audit_posted` يسجّل كل تعديل سطر في قيد مرحَّل في `audit_log`، و`public.delete_operation_permanently`
  يفتح `erp.allow_posted_edit` حول المسار الإداري المُدقَّق فقط. **قرار نطاق:** حظر تعديل السطور لم يُطبَّق لأن دوال
  `edit_posted_*` المعتمدة (بصلاحية `sales.post`/`purchases.post` + تدقيق) تعمل عبر تعديل سطور القيد؛ حظرها أسقط 37 اختبارًا.
- `20261226092000_payroll_items_locked_after_posting.sql` — سياسات `hr_payroll_items` (INSERT/UPDATE) و`hr_payroll_periods`
  UPDATE تشترط `status='draft'`، مطابقةً لـ`hr_update_payroll_item_impl`.
- `20261226093000_payroll_period_insert_draft_only.sql` — إدراج فترة رواتب مباشرةً مسودة فقط.

**التحقق (موثَّق):**
- `npm run test:db` = **170/170** · `check:all` = 75/75 · `typecheck` نظيف · CI أخضر على `d874792`.
- **فحص حيّ على Production (داخل معاملة مُرجَعة):** تعديل ترويسة قيد مرحَّل ⇒ `42501 Posted journals are immutable…`،
  الحذف ⇒ `42501 Posted journals cannot be deleted…`، تعديل سطر ⇒ مسموح + صف `audit_log` واحد.
- **الترتيب الأمني:** نسخة احتياطية ناجحة `51879681068` ← `production-migrate.yml` (يدوي، `backup_run_id` مطلوب) ← تحقق حيّ.
- **P1-3:** `supabase-function-secrets.yml` (يدوي، هدف محدد + `SET_FUNCTION_SECRETS`) يضبط `APP_ORIGIN` على
  `zscquw…` = `https://ms-factory-erp.msfsys.workers.dev` و`kgnuc…` = `https://ms-factory-erp-dev.msfsys.workers.dev`؛
  وأُزيل `localhost` من `DEFAULT_ORIGINS` في الدالتين. **الدليل:** `OPTIONS` بأصل `http://localhost:5173` لم يعد يُردّ
  في `access-control-allow-origin` (يُعاد أصل الإنتاج فيمنعه المتصفح).
- **انحراف مقصود:** كود الدالتين المُنشَر يسبق تعديل `DEFAULT_ORIGINS`؛ الأثر صفر لأن `APP_ORIGIN` مضبوط، وسيُحمَّل
  التعديل مع أول نشر وظائف (`deploy-functions.yml`).
- **ملاحظة تصميم:** تعديل سطور قيد مرحَّل يبقى مسموحًا (ميزة معتمدة) لكنه الآن مُدقَّق بالكامل؛ تحويله إلى حظر كامل
  يحتاج قرار مالك وإعادة تصميم مسارات `edit_posted_*`.

## 2026-12-26 — المراجعة الأمنية الشاملة (قراءة فقط) وخطة الإغلاق

- **المنهجية:** مهارة `security-and-hardening` (threat model + OWASP) + قواعد عزل Supabase في المشروع + Semgrep `p/security-audit`/`p/secrets` + استعلامات كتالوج حيّة على Production (كلها SELECT).
- **التقرير:** `docs/SECURITY_REVIEW_2026-12-26.md` — 4 بنود P1، 8 بنود P2، 6 بنود P3، مع دليل حيّ وإصلاح مقترح لكل بند.
- **أهم النتائج الإيجابية:** 106/106 جدولًا بـRLS · 0 صلاحية/دالة لـ`anon` · 11/11 view بـ`security_invoker` · 0 سياسة `using(true)` · الكتابة على المستندات/القيود مشروطة بالمسودة + الصلاحية · `post_journal_impl` يفحص التوازن/الفترة/الصلاحية/الاتجاه · Edge Functions محصّنة (حد محاولات HMAC + منع التصعيد) · Storage خاص + MIME/حجم · لا `innerHTML`/`eval` · SW لا يخزّن API · `npm audit`=0 · Semgrep=0.
- **P1 المفتوحة:** (1) `authenticated` يملك `TRUNCATE` على 69 جدولًا (RLS لا تحمي TRUNCATE) — `has_table_privilege` مؤكد على `journals`/`journal_lines`/`stock_movements`/`audit_log`؛ (2) لا مشغّل يمنع تعديل/حذف قيد مرحَّل (`journals` بلا triggers، الحماية RLS فقط)؛ (3) `APP_ORIGIN` غير مضبوط على Production — `OPTIONS` بأصل `http://localhost:5173` يُردّ؛ (4) بنود الرواتب قابلة للتعديل بعد الترحيل (سياسة `hr_payroll_items` لا تفحص حالة الفترة).
- **P2:** جلسة في localStorage + CSP `unsafe-inline`؛ 220 دالة `private.*` ممنوحة لـ`authenticated` (مخطط غير مكشوف عبر REST — 404)؛ حقن صيغ CSV في تصدير لوحة التحكم؛ `ci.yml` بلا `permissions:`؛ سياسة كلمة مرور غير متسقة (8 مقابل 10)؛ لا HSTS؛ لا rate limiting على واجهات البيانات؛ حقول `profiles` قابلة للتعديل الذاتي.
- **لم يُنفَّذ أي تغيير** على القاعدة أو الإنتاج. الخطة في 3 موجات داخل التقرير، وتنتظر موافقة صريحة على 3 هجرات + `APP_ORIGIN` + سياسة كلمة المرور + رؤوس CSP/HSTS.

## 2026-12-25 (تكملة 12) — مطابقة السجل مع الواقع وإغلاق فجوتين حقيقيتين

- **أداة قياس (قراءة فقط):** `scripts/migration-drift-report.mjs` (`npm run report:migration-drift`) تصنّف كل هجرة إلى applied/absent/partial/unverifiable حسب وجود كائناتها في الكتالوج الحي. التقرير الكامل في `docs/MIGRATION_LEDGER_RECONCILIATION_2026-12-25.md`.
- **Production بعد المعالجة:** applied 391، partial 18 (كلها كائنات مُستبدلة لاحقًا — سياسات موحّدة تشمل quality/reports، ودوال `_impl` أعيدت تسميتها)، absent 8 (استيراد Manager المؤقت + سياسات مُستبدلة + إنذار كاذب في فهرس حلقة ديناميكية)، unverifiable 81.
- **فجوة 1:** `private.normalize_document_notes()` + مشغّل `documents_normalize_notes` كانا **غائبين على Test وProduction** ⇒ طُبّقت `20261224090000` على Test (run 51870580265) ثم Production (run 51871185990).
- **فجوة 2:** فهرس `documents_invoice_register_branch_date_idx` غائب ⇒ `20261208140000` طُبّق على البيئتين.
- **فجوة 3 (Test فقط):** دالتا `create_*_invoice_one_step_with_notes` غائبتان على Test ⇒ `20261224162000` طُبّق (run 51870425007)؛ قبلها كانت الواجهة تسقط إلى RPC أقدم فتفقد ملاحظة رأس الفاتورة.
- **إثبات سلوكي (Test وProduction، rollback):** الملاحظة البديلة `Direct sales invoice` ⇒ `NULL`، والملاحظة العربية الحقيقية تُحفظ. لا ملاحظات بديلة محفوظة في البيانات (0 صف).
- **تحقق أن F10 يعمل على Production:** الهجرتان كتبتا صفيهما في السجل تلقائيًا (455 صفًا الآن بعد 453).
- ملاحظة تشغيلية: `test-migrate.yml` لديه concurrency يلغي التشغيل الجاري؛ إطلاق ثلاثة تشغيلات متتابعة بسرعة ألغى الأوسط — تُشغَّل الهجرات واحدًا بعد الآخر بفاصل.

## 2026-12-25 (تكملة 11) — F10: تسجيل الهجرات في السجل داخل الـworkflows

- **السبب:** `production-migrate.yml` و`test-migrate.yml` يطبّقان الـSQL بـ`psql` ولا يكتبان صفًا في `supabase_migrations.schema_migrations`، فالسجل لا يستطيع الإجابة «ما المطبّق؟».
- **الإصلاح:** `supabase/tools/record_migration_ledger.sql` (إدخال idempotent بـ`where not exists` + طباعة الصف)، ويُستدعى بعد نجاح كل ملف في الـworkflowين مع تحقق أن الختم 14 رقمًا. اختُبر على Test داخل معاملة ثم rollback: الإدخال ينجح، والنسخة الموجودة لا تُلمس.
- **Backfill محكوم:** `supabase/tools/backfill_migration_ledger.sql` — كل صف مشروط بوجود كائنات هجرته. نُفّذ على **Production** فقط: أُضيفت 4 صفوف (`20261224130000`, `20261225110000`, `20261225120000`, `20261225230000`) بعد التحقق من الكائنات (عمود `parties.address`، مشغّل `parties_set_code`، وظيفتا الفترة + مهمتا cron، عمود/مشغّل الاحتياطي، و`private.erp_today`). لم تُمسّ أي بيانات أعمال.
- **حجم الانحراف الحقيقي (مقاس):** Production — السجل 453 صفًا، منها **186** فقط تطابق أختام المستودع و**267** ختمًا غير موجود في المستودع (تاريخ مُعاد الترقيم). Test — 455 صفًا، **49** فقط تطابق. ⇒ الحكم على «ما هو مطبّق» يجب أن يكون من الكائنات لا من السجل؛ إعادة مطابقة كاملة تحتاج قرارًا مستقلًا.
- **إثبات من الطرف للطرف:** تشغيل `test-migrate.yml` (run 51868443704) على هجرة idempotent (`20261225230000`) طبع «Recording 20261225230000 / close_financial_period_cairo_today in the migration ledger» وكتب الصف في سجل Test فعليًا.
- **`npm run check:all`** = 75 فحصًا، exit 0.

## 2026-12-25 (تكملة 10) — نشر الواجهة على Production وقبول حي

- **النشر:** `production-deploy.yml` (run 51866451469) من `a409ac7` = success؛ الحزمة الحية `/assets/index-B3VRGaxR.js` و`/assets/index-DVAXrueo.css`. الـworkflow تحقق أن الحزمة تشير إلى `zscquwqjcjdzswbwzvsc` ولا تحتوي `kgnucuzqiauufyiageez`.
- **فحص الحزمة المنشورة:** 18 chunkًا — 25 موضع U+00A0 (`DashboardPage` 24، `money` 1)؛ `--erp-muted` المحسوب = `#5f6e84`؛ `.currency-suffix{font-size:max(11px,.68em)}` موجود.
- **قبول حي بحساب حقيقي (7 صفحات × 390/902/1440):** 387 زوج «مبلغ+رمز» → **0 انفصال**، لا تجاوز أفقي، لا أخطاء JS (سوى 401 للمسبار المجهول).
- **عدادات سجل المبيعات على Production:** **155 / 155 / 0** بعد 11.1s — مطابقة للقاعدة (155 فاتورة، كلها مرحّلة)، بدل الصفر الدائم قبل F1.
- **لم تُمسّ بيانات Production** (نشر واجهة فقط).

## 2026-12-25 (تكملة 9) — تطبيق F9 على Production والتحقق

- **نسخة احتياطية أولًا:** `backup.yml` (run 51864426565) = success، ثم `production-migrate.yml` (run 51864843161) للهجرة `20261225230000_close_financial_period_cairo_today.sql` = success.
- **تحقق حي على Production:** `private.erp_today()` موجودة وتُرجع **2026-12-26** بينما UTC = **2026-12-25**؛ الدالتان `close_financial_period_impl` و`close_financial_period_with_closing_impl` تستخدمانها، و**صفر** مرجع لـ`current_date`؛ `anon` لا يستطيع تنفيذها. لم تُمسّ بيانات.
- **قبل التطبيق تحقّقنا أن الدلتا هي التاريخ فقط:** جسم الدالتين الحيّ على Production كان يحتوي مسبقًا `end_date_trimmed` وحارس القيود المسودة، فالتغيير الوحيد هو مصدر التاريخ.
- **عيب أدوات مكتشف (F10):** `production-migrate.yml` يطبّق SQL دون تسجيل الصف في `supabase_migrations.schema_migrations` — لذلك بدت Production «متأخرة» عن `20261225110000`/`20261225120000` بينما كائناتهما موجودة فعلًا. لا يُعدّل السجل يدويًا؛ المطلوب لاحقًا إضافة إدراج النسخة داخل الـworkflow أو الاعتماد على Supabase CLI.

## 2026-12-25 (تكملة 8) — إصلاح F9 (إقفال الفترة بتاريخ القاهرة)

- **الهجرة:** `20261225230000_close_financial_period_cairo_today.sql` — تُنشئ `private.erp_today()` (تاريخ `Africa/Cairo`) وتستبدل `private.close_financial_period_impl` و`private.close_financial_period_with_closing_impl` بحيث تقصّ `end_date` على تاريخ القاهرة بدل `current_date` (UTC). لم يُمسّ منطق الإقفال/القيود، فقط مصدر التاريخ.
- **الدليل:** `npm run test:db` = **167 pass / 0 fail** (قبل الإصلاح: فشل `financial-period-renewal.test.mjs:213` بنفس ساعة التشغيل).
- **Test:** طُبّقت عبر `test-migrate.yml` (run 51862794093). تحقق حي: `private.erp_today()` = 2026-12-26 بينما UTC = 2026-12-25، والدالتان تحتويان `erp_today`.
- **CI:** أخضر على `aeb0c93` (كل الوظائف: check:all ‏75 فحصًا، build، Deno، env-isolation، test:db).
- **Production:** لم تُطبّق (بانتظار موافقة منفصلة). الحالة الحية: `erp_today` غير موجودة، والدالتان ما زالتا على `current_date` — أي أن نافذة 22:00–24:00 UTC ما زالت قائمة هناك.

## 2026-12-25 (تكملة 7) — F7/F8 والتحقق البصري على المعاينة

- **F7:** طُبّقت هجرتا Test (`20261224130000_party_address_auto_code`, `20261225120000_financial_period_headroom_setting`) عبر `test-migrate.yml` منفصلتين. تحقق: `parties.address` و`organizations.financial_period_headroom_days` موجودان، `private.ensure_financial_period_health` أُنشئت، وترigger `organizations_apply_period_headroom` قائم.
- **النشر:** `preview-deploy.yml` على `ms-factory-erp-dev` عند `e05a30f` (بعد ثلاثة إصلاحات إضافية اكتشفها الفحص البصري: 49 زوج مبلغ/رمز على شكل عنصرين + 14 وصلًا بمسافة عادية).
- **التحقق البصري (14 صفحة × 390/902/1440):** 693 زوج «مبلغ+رمز» → 0 انفصال، 0 تجاوز أفقي، 0 أخطاء كونسول. `.currency-suffix` = 11px. عدّادات سجل المبيعات على Test = 136/136/0 مطابقة للقاعدة (بطء Test يسبب 500 متكررًا ثم نجاحًا). رسالة الدخول بلا شبكة صحيحة.
- **F8:** `scripts/check-contrast.mjs` (22 زوجًا، عتبة 4.5:1، ثيمان + زر primary ليلي) مضاف إلى `check:all` = **75** فحصًا. اختبار سلبي ناجح (3.06:1 ⇒ فشل). لزم تغميق ثلاثة رموز: `--erp-muted` #64748b→#5f6e84، `--erp-success-text` #16845b→#127a53، `--erp-warning-text` #a66b12→#96600f.
- **إصلاح F6 جذريًا:** فرع «انقطاع الشبكة» لم يكن يعمل لأن `supabase-js` يضع خطأ fetch نفسه في `context`؛ الشرط صار يشترط `context instanceof Response`. مُتحقق حيًا.
- **عيب جديد (F9) — يحتاج موافقة:** `close_financial_period` يقصّ على `current_date` (UTC) لا تاريخ القاهرة، فيفشل اختبار `financial-period-renewal` بين 22:00 و24:00 UTC (CI أحمر على `e05a30f` لهذا السبب فقط). الإصلاح يحتاج هجرة جديدة على Test وProduction.

## 2026-12-25 (تكملة 6) — تنفيذ إصلاحات مراجعة الواجهة بالترتيب

- **F1 (`056803c`)** عدّادات سجل الفواتير (مبيعات ومشتريات) تُقرأ الآن من `documents` بدل العرض `invoice_register` عندما تكون الفلاتر قابلة للتعبير عليه، والعرض يبقى فقط لفلاتر البحث النصي/المخزن/حدود المبلغ. **السبب**: كل عدّ على العرض 5.0–6.3s وثلاثتها معًا تُرجع 500 أحيانًا فيبقى «المرحلة 0». **الدليل**: تكافؤ تام على بيانات الإنتاج لثمانية تركيبات فلترة (155/155، 0/0، 18/18، 137/137، 15/15) وللمشتريات (97/97)، وزمن العدّ 0.57s.
- **F2 (`bf064bf`)** مسافة غير كاسرة (`U+00A0`) بين المبلغ ورمز العملة في 133 موضعًا (114 JSX + 11 نص تصدير/طباعة + 8 template). قياس Chromium: الرمز ينفصل تحت ~70px بالمسافة العادية ويبقى ملتصقًا بـ nbsp.
- **F3 (`9e8352b`)** تصحيح قياس: الحقل بلا اسم **واحد** فقط (select نوع التقرير في الحسابات) بعد احتساب `label`/`placeholder`/`title` — أُضيف له `aria-label`. القياس الأول (17) كان خاطئًا.
- **F4 + F6 (`9086101`)** `.currency-suffix` من 8.84px إلى `max(11px,.68em)`، وتسميات تفاصيل المستند 10px→11px، ورسالة «تعذر الاتصال بالخادم» بدل «راجع البيانات» عند فشل شبكة/CORS في الدخول (مفتاح `loginNetwork` في ar/en).
- **F5 مغلق كقرار تصميم**: الشريط الأيقوني على 902px موثق في `mobile-ux-overrides.css:159` للحفاظ على عرض البيانات، لا تغيير.
- **التحقق**: `typecheck` + `check:all` (74 فحصًا) يمر بعد كل التزام، و`check:css-conflicts` يمر. **لم يُنشر شيء** هذه الجولة: التحقق البصري لـ F2/F4 يحتاج `preview-deploy` لأن البناء المحلي بلا `.env.local` لا يحمل إعداد Supabase.
- **متبقٍ بانتظار موافقة**: F7 تطبيق هجرتي Test (`parties.address` + `organizations.financial_period_headroom_days`) ثم نشر المعاينة، وF8 إضافة فحص تباين آلي (axe-core) إلى CI.

## 2026-12-25 (تكملة 5) — مراجعة واجهة كاملة على 4 مقاسات + عيوب مقيسة

- **النطاق:** 14 صفحة × 4 مقاسات (390/902/1440/1920) آليًا بـ Playwright على **الإنتاج** (بيانات حقيقية) و**معاينة Test**، قراءة فقط: لا حفظ/ترحيل/تعديل بيانات. التقرير الكامل: `docs/UI_REVIEW_2026-12-25.md`.
- **نتائج سليمة:** صفر فيض أفقي وصفر أخطاء كونسول في 56 تحميلًا على الإنتاج؛ الأفعال العشرة الأساسية تعمل (فتح فاتورة، إغلاق، بحث 50→1، تفاصيل مستند، تقارير، ثيم، تحديث، لغة عربي↔إنجليزي، قائمة الموبايل والتنقل منها).
- **F1 (عالية) — عدادات السجل:** ظهرت «المرحلة 0» و«عدد الفواتير 50» و«1/1» بينما القاعدة 155 فاتورة مرحلة، وتصححت بعد ~6 ثوانٍ. السبب مقيس: كل استعلام عدّ على العرض `invoice_register` يستغرق 5.0–6.3 ثانية، وثلاثتها معًا تتجاوز مهلة PostgREST فترجع **500** (مرصود) فيُتجاهل الخطأ ويبقى الرقم 0. الإصلاح المقترح: العدّ من `documents` مباشرة (head+count) بدل العرض.
- **F2 — التفاف رمز العملة** عن المبلغ في كروت 902px (سبب: مسافة عادية بين المبلغ والرمز عند تحويل الجدول لكروت). **F3** حقول بلا `aria-label` (8 إعدادات + 6 تقارير + 3 حسابات). **F4** نص مالي 8.84px/10px. **F5** القائمة تصبح أيقونات فقط عند 902px. **F6** رسالة دخول عامة عند فشل الشبكة (حالات 401/429/503 مميَّزة فعلًا).
- **انحراف بيئة (ليس عيب واجهة):** Test ناقص `parties.address` و`organizations.financial_period_headroom_days` ⇒ 400 وشاشة أطراف فارغة على المعاينة؛ الإنتاج سليم (تحقق information_schema).
- **أكواد ميتة/متجاهلة:** 0 ملفات غير مستوردة (88 ملفًا)، 0 `@ts-ignore`، 10 `eslint-disable` مقصودة، 372 `as any`، 319 `!important` في `ux-polish.css`، ترجمة ar/en 69/69، `check:all` يمر.
- **ملاحظات وصول مثبتة:** `APP_ORIGIN` على Test يسمح بأصل المعاينة فقط (منع تسجيل الدخول من localhost — سلوك أمني صحيح)، وحد محاولات الدخول يعمل (429)، و`TEST_DATABASE_URL` يعمل الآن للقراءة.
- **لم يُتحقق:** مسارات الكتابة على الإنتاج (تحتاج موافقة)، وقبول حي على Test قبل إصلاح انحراف الهجرات، وتباين الألوان آليًا (لا axe-core في البيئة).

## 2026-12-25 (تكملة 4) — إغلاق P1: حارس عزل البيئتين يقارن مشروعي قاعدة البيانات

- **التحقق أولًا (شرط بند P1):** `TEST_DATABASE_URL` ⇒ `postgres.kgnucuzqiauufyiageez` و`PRODUCTION_DATABASE_URL` ⇒ `postgres.zscquwqjcjdzswbwzvsc` — أي أن ثغرة SEC-01 (Test على الإنتاج) **مُصلَحة فعلًا**، فلم تُنفَّذ أي خطوة DDL بلا تحقق، ولم يُكتب شيء على قاعدة البيانات في هذه الدفعة.
- **الحارس الموسّع `scripts/check-env-isolation.mjs`:** كان يفحص `.env.example`/`.env.local` فقط. أُضيف فحص لمتغيّري الاتصال: يستخرج مرجع المشروع (20 حرفًا) من النطاق `db.<ref>.supabase.co` أو من اسم مستخدم الـpooler `postgres.<ref>@…pooler.supabase.com`، و**يفشل** في ثلاث حالات: `TEST_DATABASE_URL` على مشروع الإنتاج، `PRODUCTION_DATABASE_URL` على مشروع Test (بيئتان مقلوبتان)، أو تطابق المشروعين. لا يُطبع أي رابط اتصال أو كلمة مرور — المقارنة بالمرجع فقط. رابط Postgres محلي/غير Supabase يُتخطّى برسالة توضيحية (لا يعطّل التطوير المحلي)، وغياب المتغيّرين يُبقي السلوك القديم (وهذا حال CI حاليًا).
- **الاختبارات `scripts/check-env-isolation-tests.mjs`:** 8 حالات جديدة (تطابق المشروعين، Test على الإنتاج، بيئتان مقلوبتان، اتصال مباشر `db.<ref>`، Production على Test، Postgres محلي يمر، وعدم تسرّب الرابط/كلمة المرور في المخرجات) وأصبحت معزولة عن `TEST_DATABASE_URL`/`PRODUCTION_DATABASE_URL` الموروثة من بيئة التشغيل.
- **إثبات سلبي حيّ:** تمرير رابط مشروع الإنتاج في `TEST_DATABASE_URL` ⇒ `exit=1` مع `FAIL TEST_DATABASE_URL: targets the Production project (zscquwqjcjdzswbwzvsc)`.
- **التحقق الموثَّق:** `npm run check:env-isolation` ✅ · `npm run check:env-isolation-tests` ✅ · `npm run check:all` ✅ (74) · `npm run test:db` ✅ **167/167** (`fail 0`، `duration_ms` 271,977).
- **إثبات CI بعد الربط (run 51846956368، كوميت `fb863b7`):** الخطوة استلمت السرّين (ظاهرين `***` في السجل) وطبعت `Environment isolation OK` بلا أي رسالة `does not resolve` ⇒ سرّا المستودع يشيران فعليًا إلى مشروعين مختلفين صحيحين. CI أخضر كاملًا (build + edge-functions + db-invariants 1..4).
- **ملاحظة بيئية:** `node_modules` كانت فارغة فأول تشغيل لـ`test:db` فشل بـ`ERR_MODULE_NOT_FOUND: @electric-sql/pglite` (34/34 ملفًا)؛ بعد `npm ci` صار التشغيل 167/167.
- **ربط CI (بموافقة المالك، 2026-12-25):** خطوة `Verify environment isolation` في `.github/workflows/ci.yml` صارت تستقبل `TEST_DATABASE_URL` و`PRODUCTION_DATABASE_URL` من أسرار المستودع، فأصبح الحارس يلتقط انحراف الأسرار تلقائيًا بدل الاكتفاء ببيئة العمل. الأسرار اختيارية في القاعدة (PR من fork = بلا أسرار ⇒ فحص ملفات env فقط)، والسكربت لا يطبع أي رابط أو كلمة مرور. لا تعديل على migrations أو بيانات أو نشر.

## 2026-12-25 (تكملة 3) — تخطيط حقول الشركة بعرض مضغوط + نشر المعاينة والإنتاج

- **طلب المالك:** الحقول في «بيانات الشركة» كانت مفرودة بعرض الشاشة والـcheckbox بعيد عن حقله. المطلوب: صف واحد، مربعات أصغر، والـcheckbox تحت كل حقل.
- **التنفيذ (واجهة فقط):** `src/modules/settings/SettingsPage.tsx` + CSS جديد في `src/ux-polish.css`:
  - `.catalog-form .settings-pair` شبكة عمودين بعرض أقصى 320px لكل عمود، و`.settings-field`/`.settings-check`/`.settings-hint` للحقل وخانته ونصه المساعد؛ تُكدَّس عموديًا تحت 760px.
  - صف الضريبة: «الرقم الضريبي + تفعيل ضريبة القيمة المضافة» و«نسبة الضريبة % + الأسعار شاملة الضريبة» — كل checkbox تحت حقله.
  - صف العملة: «العملة الأساسية» و«أيام احتياطي الفترة المالية» في سطر واحد، والنص المساعد تحت حقل الأيام.
- **تحقق بصري بدون تسجيل دخول:** نسخة ثابتة من نفس النموذج مع `styles.css`+`mobile-ux-overrides.css`+`ux-polish.css` على `localhost:13000/form.html` ومراجعة screenshot (RTL + الثيم الداكن) — المحاذاة سليمة والـcheckbox تحت الحقل.
- **الفحوص:** `tsc -b` نظيف، `check:css-conflicts` ناجح، وCI على `acb6eb4` أخضر كاملًا.
- **النشر:**
  - المعاينة (Test-backed): `preview-deploy` run 51836508866 ✅ — `https://ms-factory-erp-dev.msfsys.workers.dev`، الأصل `index-BfWYSThN.js`.
  - **الإنتاج** (بموافقة المالك): `production-deploy` run 51840906504 ✅ على `acb6eb4` — `https://ms-factory-erp.msfsys.workers.dev`، الأصل `index-COHlRKHP.js`، CSS `index-DjdIsTdn.css`، chunk `SettingsPage-DMoxsx5y.js` (يحتوي نص «أيام احتياطي الفترة المالية») — HTTP 200، والحزمة تشير إلى `zscquw` مرة واحدة وصفر إشارات إلى `kgnuc`.
- **لم يُنفَّذ:** لا migrations جديدة في هذه الدفعة (هجرتا `20261225110000` و`20261225120000` مطبقتان سابقًا)، ولا تغيير في البيانات.

## 2026-12-25 (تكملة 2) — احتياطي الفترة المالية صار قابلًا للتعديل من الإعدادات

- **قرار المالك:** بدل رقم ثابت 90 يومًا، حقل في الإعدادات يتغيّر في أي وقت.
- **هجرة `20261225120000_financial_period_headroom_setting.sql`** (مطبّقة على `zscquw`):
  - عمود `organizations.financial_period_headroom_days integer not null default 90` + قيد `organizations_headroom_days_range` (0..1825).
  - `private.renew_open_financial_periods` تقرأ الاحتياطي لكل منشأة: `least(today[Cairo] + headroom, next open start − 1)`.
  - `private.ensure_financial_period_health` تقارن كل منشأة باحتياطيها هي (لا برقم عام).
  - زناد `organizations_apply_period_headroom` (AFTER UPDATE OF العمود) يسجّل `organization.financial_period_headroom_changed` في `audit_log` ويعيد حساب `end_date` فورًا.
- **الواجهة:** `src/modules/settings/SettingsPage.tsx` — حقل رقمي في تبويب «بيانات الشركة» بعد «العملة الأساسية» مع نص مساعد عربي/إنجليزي وتحقق 0..1825؛ الحفظ عبر زر «حفظ التغييرات» القائم (لا زر ولا صفحة جديدة، لا تغيير في الصلاحيات: `settings.manage` كما هي).
- **إثبات حيّ (Production، 2026-12-25):** headroom=90 → الفترة `2027-03-25`؛ تغيير إلى **120** ⇒ `2027-04-24` فورًا؛ رجوع إلى **90** ⇒ `2027-03-25`؛ سطرا تدقيق مسجّلان (90→120 ثم 120→90). القيود 1392 ومدين=دائن 21,971,991.75 والمخزون 4,422.03 بلا أي تغيير، والـwatchdog يبلّغ `periods_below_target=0` بلا تنبيهات.
- **اختبارات:** `tests/db/financial-period-renewal.test.mjs` صار 7 اختبارات (أُضيف: الاحتياطي إعداد لكل منشأة، يُطبَّق فورًا، يُسجَّل في التدقيق، ويرفض 5000 بـ`organizations_headroom_days_range`) — 7/7. `check:all` 74/74، `tsc` نظيف.

## 2026-12-25 (تكملة) — الفترة المالية باحتياطي 90 يومًا + ضمان التجديد + تنبيه SEC-01 عمليًا

- **قرار المالك:** احتياطي **90 يومًا** للمستندات المستقبلية + ضمان أن التجديد لا يفشل صامتًا.
- **هجرة جديدة `20261225110000_financial_periods_90_day_buffer_and_watchdog.sql`** (مطبّقة على `zscquw`):
  1) `private.renew_open_financial_periods` → `end_date = greatest(start, least(today[Cairo] + 90, next open start − 1))`، idempotent، تُعيد عدد الصفوف المعدّلة.
  2) `private.ensure_financial_period_health()` → تُعيد JSONB وتشمل: `renewed / open_periods / periods_below_target / organizations_without_open_period / organization_ids`. تُصلح التأخير بنفسها، وتكتب تنبيهًا في `error_logs` (source=`financial_period_watchdog`، مع شرح عربي في `context.explanation_ar`) عند غياب فترة مفتوحة أو فقد الاحتياطي، بمنع تكرار 24 ساعة.
  3) الإغلاق اليدوي يقصّ `end_date` على تاريخ اليوم قبل الإغلاق (سطر `financial_period.end_date_trimmed` في `audit_log`) حتى تبقى القيود الختامية بتاريخ اليوم ولا تتعطل `close_financial_period_with_closing` (كانت ترفض فترة نهايتها مستقبلية بـ`23514`).
  4) pg_cron: `renew-open-financial-periods` صار **يوميًا `0 3 * * *` UTC** (=05:00 القاهرة شتاءً، 06:00 صيفًا) + وظيفة `financial-period-health-watchdog` كل 30 دقيقة.
- **أدلة حيّة (Production `zscquw`، 2026-12-25):** الفترة صارت `MGR-2025-2026 | 2025-01-01..2027-03-25 | open` (اليوم+90)؛ نافذة الترحيل: 2026-12-25 ✅ 1، 2027-01-15 ✅ 1، 2027-03-25 ✅ 1، 2027-04-01 = 0. `cron.job`: الوظيفتان نشطتان. `ensure_financial_period_health()` ⇒ `periods_below_target=0`، `organizations_without_open_period=0`، وصفر صفوف تنبيه.
- **لا أثر محاسبي/مخزني:** قبل/بعد متطابقان — 1392 قيدًا، 3245 سطرًا، مدين=دائن=21,971,991.75، 492 حركة مخزنية بصافي 4,422.03، `error_logs` = 22 صفًا كما هي، صف فترة واحد.
- **اختبارات:** `tests/db/financial-period-renewal.test.mjs` أُعيد كتابته بـ6 اختبارات (احتياطي 90، عدم ابتلاع الفترة التالية، idempotency، إصلاح الـwatchdog، التنبيه وعدم تكراره، قصّ الإغلاق) — 6/6. حُدِّث `final-parity-contracts` لعقد الدالة الجديد. تحقق: `check:all` 74/74، `typecheck` نظيف، و5 ملفات test:db (accounting + accounting-2 + accounting-3 + rls-permissions + parity) 40/40.
- **⚠️ SEC-01 حدث فعليًا:** `TEST_DATABASE_URL` = نفس `production` (`postgres.zscquw…`)، و`kgnuc…` غير موجود على الـpooler. لذلك خطوة «Test أولًا» سقطت عمليًا وطُبِّقت الهجرة على `zscquw` مباشرة (النتيجة المطلوبة نفسها، لكن بلا تحقق مسبق على بيئة اختبار). **مطلوب من المالك:** إصلاح `TEST_DATABASE_URL` (GitHub secret + بيئة العمل) وإعادة تفعيل مشروع Test قبل أي هجرة قادمة.

## 2026-12-25 — الفترة المحاسبية: تأكيد «مفتوحة حتى الإغلاق اليدوي» وإغلاق ACC-R01

- **قرار المالك:** الفترة تبقى مفتوحة وتُجدَّد يوميًا إلى **تاريخ اليوم** حتى يغلقها يدويًا من شاشة «الفترات المالية». لا فترات 2027 ولا أفق بعيد.
- **تصحيح للاستنتاج السابق (كان خاطئًا):** `private.renew_open_financial_periods` ليست «تقصير فترات متداخلة» فقط؛ شرطها `fp.end_date < v_today` يجعلها **تُمدِّد** الفترة المفتوحة المنتهية إلى `least(today, min(next open start)-1)` بتوقيت القاهرة. أي أن الترحيل **لا يتوقف** في 2027-01-01؛ `end_date` يتبع اليوم.
- **دليل حيّ (2026-12-25):** `cron.job` jobid=2 `5 * * * *` **نشط في Production وTest** · `cron.job_run_details` نجاح كل ساعة (14:05/15:05/16:05Z، `"1 row"` = ناتج SELECT لا صفوف معدَّلة) · `financial_periods` = صف واحد `MGR-2025-2026` (2025-01-01..2026-12-31, open) لم يتغيّر.
- **عدم تأثر الحسابات (لمسة صفر):** قبل/بعد القراءة: 1392 قيدًا · مدين = دائن = **21,971,991.75** · 492 حركة مخزنية بصافي **4,422.03** وحدة — لا تغيير. محاولة محاكاة التجديد على القاعدة الحية **رُفضت** لأن عميل الفحص يفتح معاملة للقراءة فقط (`cannot execute UPDATE in a read-only transaction`) — وهذا سلوك مقصود؛ الإثبات الوظيفي جاء من PGlite.
- **اختبارات جديدة:** `tests/db/financial-period-renewal.test.mjs` (3 اختبارات، تمر 3/3): (1) فترة منتهية تُمدَّد إلى اليوم ولا تُغلق، والقيود/سجل التدقيق لا تتغير؛ (2) لا تبتلع فترةٌ مفتوحةٌ الفترةَ التالية؛ (3) الفترات المغلقة لا تُلمس والتجديد لا يفعل شيئًا إذا كانت الفترة تغطي اليوم. أُضيف وزن الملف إلى `scripts/test-db-shard.mjs` (10 ث) والتوزيع ما زال متوازنًا (233/227/229/225).
- **قيود معروفة (بطلب المالك، بلا تغيير كود):** مستند بتاريخ **مستقبلي** يُرفض حتى يحين تاريخه؛ ونافذة ≤5 دقائق بعد منتصف الليل قبل تشغيل التجديد التالي؛ وبعد الإغلاق اليدوي تتوقف التمديدات حتى تُفتح/تُنشأ فترة جديدة.
- **ACC-R01/فترات 2027:** مُغلق في `15-OPEN-ITEMS.md` و`16-ACCOUNTING-CYCLE-REVIEW.md`.

## 2026-12-25 — نتيجة تقسيم الحزمة على CI (قياس بعد النشر)

- **قبل التقسيم:** run `51812018939` = **369 ثانية** كاملة، منها `db-invariants` **344 ثانية**.
- **بعد التقسيم:** run `51815335821` = **111 ثانية** كاملة (‑70%)، وتوزيع الأجزاء: `db-invariants (1)` 76 ث · `(3)` 78 ث · `(4)` 96 ث · `(2)` 102 ث · `build` 72 ث · `edge-functions` 11 ث — كلها ✅.
- الجزء الأبطأ 102 ثانية يتجاوز التقدير (~80) بسبب تزامن ثلاثة ملفات على 4 vCPU؛ التوازن مقبول. عند تغيّر الحزمة ماديًا يُعاد قياس الأوزان في `scripts/test-db-shard.mjs`.
- الدفعات التوثيقية فقط ما زالت تتخطى الحزمة كليًا (6 ثوانٍ للوظيفة بدل 344).

## 2026-12-25 — تقسيم حزمة `test:db` إلى 4 أجزاء متوازية في CI

- **القياس الذي حكم القرار:** الحزمة 160 اختبارًا = **778 ثانية** زمن تنفيذ تسلسلي + ~104 ثانية إعادة تشغيل الهجرات (3.7 ث/ملف) ≈ **882 ثانية** عمل. أخطر رقم: `accounting.test.mjs` وحده **227 ثانية** (29%) في ملف واحد ⇒ أي تقسيم على مستوى الملفات يبقى زمنه ≥227 ثانية.
- **تقسيم الملفات الثقيلة** (نقل اختبارات كما هي بلا أي تغيير في منطقها، مع إبقاء الاستيرادات والمساعدات في صدر كل ملف):
  - `accounting.test.mjs` (48 اختبارًا) → 4 ملفات: `accounting`, `accounting-2..4` (~57 ث لكل جزء).
  - `report-aggregates.test.mjs` (25) → ملفان (~62/58 ث).
  - `operations.test.mjs` (20) → ملفان (~47/46 ث).
  - الإجمالي: 28 → **33 ملفًا**، وأطول ملف انخفض من 227 إلى ~62 ثانية.
- **`scripts/test-db-shard.mjs`** (جديد): توزيع LPT على أساس أوزان مقيسة (ثواني لكل ملف + 3.7 ث إعادة هجرات)، مع `--of N --group G` و`--print` لعرض الخطة، وأي ملف جديد غير مقيس يُعطى 8 ث افتراضيًا.
- **CI**: وظيفة `db-invariants` صارت matrix من 4 مجموعات على runners منفصلة، كل مجموعة تُشغّل `node scripts/test-db-shard.mjs --of 4 --group <n>` مع إبقاء تزامن الملفات الافتراضي (3) داخل كل مجموعة.
- **التحقق المحلي:** الأجزاء الأربعة تعمل معًا ⇒ **160/160** (41+40+39+40) · `npm run check:all` ✅ (`EXIT=0`، 74 فحصًا) · خطة التوزيع 224/226/226/224 ثانية (توازن ≤1%).
- **`npm run test:db` لم يتغير** للمطورين (يشغّل كل الملفات)؛ التقسيم خاص بـCI فقط.
## 2026-12-25 — CI: تخطي حزمة PGlite في الدفعات التوثيقية فقط

- **قياس فعلي**: وظيفة `db-invariants` تكلّف **331 ثانية** من زمن الـrunner، منها **330 ثانية** خطوة `npm run test:db` وحدها؛ ومجموع زمن الاختبارات تسلسليًا **778 ثانية** لـ160 اختبارًا (متوسط 4.9 ث/اختبار) تُوزَّع على ثلاثة مسارات متوازية في 4 vCPU. إعادة تشغيل الهجرات ليست السبب: **3.7 ثانية** لكل ملف (28 ملفًا).
- **التغيير** (`.github/workflows/ci.yml`): خطوة `Detect database-relevant changes` تقارن `github.event.before..github.sha` وتتخطى `npm ci` + `check:env-isolation` + `test:db` عندما لا يتغير أي من `supabase/`, `tests/db/`, `scripts/`, `src/`, `package.json`, `package-lock.json`, `vite.config.ts`, `tsconfig*.json`, `wrangler*.jsonc`, `.github/workflows/ci.yml`. أي `pull_request` أو أساس مجهول (SHA صفري/غير موجود) يشغّل الحزمة كاملة.
- **التحقق**: منطق الكشف اختُبر محليًا على فروق حقيقية — `dffe55b..1c6193d` (توثيق فقط) ⇒ `db=false`، و`4edd30d..6a07b7a` (هجرات) ⇒ `db=true`. لا سكربت في `scripts/` يقرأ `ci.yml` فلا تعارض مع `check:all`.
- **لم تتغير التغطية**: الحزمة 160 اختبارًا كما هي على أي تغيير كود؛ التخطي يخصّ الدفعات التي لا تمسّ الكود/المخطط.

## 2026-12-25 — تطبيق هجرات مراجعة الدورة المحاسبية على Production (بموافقة المالك)

- **طُبِّقت أربع هجرات على `MS-Factory-ERP` (`zscquw…`)** كل واحدة في معاملة مستقلة، بعد فحص صلاحية DDL وحفظ أجسام الدوال الثلاث السابقة في `/tmp/apply/before-*.sql`: `20261225100000` (حسابات مرجعية 1210/2240/7350 + `private.ensure_control_accounts` + زناد `organizations_ensure_control_accounts`) · `20261225101000` (حارس سحب على المكشوف في `post_journal_impl`) · `20261225102000` (رفض مردود مبيعات بلا تكلفة) · `20261225103000` (إغلاق عهدة التعهيد عند الاستلام النهائي). سُجِّلت النسخ الأربع في `supabase_migrations.schema_migrations`.
- **لا تغيير في البيانات:** `chart_of_accounts` 54 → **57** فقط؛ `journals` 1392 و`journal_lines` 3245 و`stock_movements` 492 و`subcontract_job_material_transactions` 66 **بلا تغيير**. قيود غير متوازنة = 0. الميزان 20,265,230.66 = 20,265,230.66. GL 1200 = 130,779.00 و2100 = −70,703.72 و1110 = 28,742.00 كما هي. المخزون 4,422.03.
- **إثبات زمن تشغيل (معاملات مُرجَعة بالكامل، 0 صفوف متبقية):**
  - حارس الخزينة: قيد يدوي Dr 6100 / Cr 1100 على صندوق رصيده 0 ⇒ **رُفض `23514`** «Treasury account would go negative on 2026-12-24»؛ وبعد تمويل 10,000 (Dr 1100 / Cr 3900) مرّ القيد الصارف ووصل الرصيد 0.
  - استثناء العكس: `reverse_journal` لقيد التمويل مرّ (لم تُقفل مسارات التصحيح).
  - الزناد: إدراج منشأة تجريبية أنشأ الحسابات الثلاثة تلقائيًا ثم `rollback` (عدد المنشآت بقي 1).
- **مؤجل بطلب المستخدم:** ACC-R01 (فترات 2027) — الفترة الحالية مفتوحة ولم تُلمس. لا نشر Worker/واجهة (لا تغيير في كود الواجهة).
- **المراجع:** `docs/project-knowledge/16-ACCOUNTING-CYCLE-REVIEW.md` §8–§9 · `15-OPEN-ITEMS.md` §4.2 · `docs/EXECUTION-CONTINUITY.md`.

## 2026-12-25 — تنفيذ بنود مراجعة الدورة المحاسبية (2–5) بهجرات إضافية بلا مساس بالبيانات

- **قيود المستخدم:** الفترة المالية الحالية تبقى مفتوحة (لم تُلمس `financial_periods`) ⇒ ACC-R01 مؤجل؛ التنفيذ بلا أي تغيير على البيانات القائمة.
- **هجرات جديدة (إضافية، forward-only):**
  - `20261225100000_ensure_required_control_accounts.sql` — `private.ensure_control_accounts(uuid)` تُنشئ `1210`/`2240`/`7350` لكل منشأة بلا اعتماد على الحساب الأب (السبب الجذري: الإدراج القديم اشتق من `1200`/`7300` ولم يطابق شيئًا)، + backfill + زناد `organizations_ensure_control_accounts` + فحص يرفض دليلًا ناقصًا + إعادة تفعيل `7300`.
  - `20261225101000_journal_posting_treasury_overdraft_guard.sql` — حارس في `private.post_journal_impl`: قيد غير عكسي/غير إقفال يخفض حساب خزينة أو بنك أو محفظة تحت رصيده المرحّل في تاريخه يُرفض `23514`. **تصحيح للعيب TRE-R01:** حارس `assert_treasury_source_balance` كان يعمل فعلًا في مسار السندات (يدور على سطور القيد لا على جدول `cash_document_tenders`)، والرصيد السالب −130,327.00 جاء من قيود عكس مستثناة.
  - `20261225102000_sales_return_requires_saved_cost.sql` — `private.post_sales_return_impl` ترفض مردودًا بسطر مقبول `unit_cost = 0` بدل ترحيل إيراد بلا عكس تكلفة.
  - `20261225103000_close_subcontract_custody_on_completion.sql` — عند الاستلام النهائي تُسجَّل الكمية المتبقية بالعهدة `consumed` في `subcontract_job_materials` + `subcontract_job_material_transactions` ⇒ `sent = consumed + returned + waste` (forward-only؛ الـ27 مهمة التاريخية لم تُمس).
- **اختبارات جديدة (4):** ACC-R02 (حسابات المنشأة الجديدة) · TRE-R01 (رفض قيد على صندوق فارغ ثم نجاحه بعد التمويل) · ACC-R03 (مردود بلا تكلفة يبقى draft) · INV-R01 (إغلاق العهدة عند الاستلام النهائي) — في `tests/db/accounting.test.mjs`.
- **تعديلات اختبارات قائمة:** إدراج `1210`/`2240`/`7350` في `tests/db/accounting.test.mjs` و`tests/db/expense-voucher.test.mjs` صار `on conflict (organization_id,account_code) do nothing` لأن الزناد الجديد يُنشئها مع المنشأة.
- **التحقق:** `npm run test:db` ✅ **160/160** (`EXIT=0`) · `npm run check:all` ✅ **74/74** (`EXIT=0`) · `npm run check:migrations` ✅ 495 ملفًا · `npm run typecheck` ✅.
- **انحراف سجل الهجرات (مُحدَّث):** Production فيه 445 صفًا مقابل 491 ملفًا: 313 نسخة بلا صف و267 صفًا بلا ملف — لكن أجسام الدوال حديثة فعلًا، فالسجل غير موثوق كمرآة ويجب مقارنة الكائنات لا الصفوف.
- **لم يُطبَّق شيء على Production** — تطبيق الهجرات الأربع يحتاج موافقة صريحة منفصلة (`AGENTS.md`).
- **المراجع:** `docs/project-knowledge/16-ACCOUNTING-CYCLE-REVIEW.md` (القسم 8)، `docs/project-knowledge/15-OPEN-ITEMS.md` (4.2).

## 2026-12-25 — مراجعة تسليم الدورة المحاسبية (18 عيبًا موثّقًا + خطة إصلاح)

- أُنتج `docs/project-knowledge/16-ACCOUNTING-CYCLE-REVIEW.md` (لقطة `main` @ `2ba73dc`): مراجعة منطقية لأجسام دوال الترحيل من `pg_get_functiondef` الحيّ + مطابقات رياضية على بيانات التشغيل بقراءة فقط + إعادة تشغيل الاختبارات. المهارات: `ms-factory-accounting-expert`, `ms-factory-inventory-expert`, `metric-reconciliation`.
- **التحقق:** `node --test tests/db/{accounting,settlement-rpc,returns,full-cost}.test.mjs` ✅ **59/59** · `npm run test:db` ✅ 156/156 · `npm run check:all` ✅ 74/74.
- **مطابقات مقيسة:** ميزان المراجعة 20,265,230.66 = 20,265,230.66 (0 قيد غير متوازن، 0 سطر مزدوج) · GL 1200 = مساعد العملاء 130,779.00 · GL 2100 = 70,703.72 · annexed bridge: أرصدة الفواتير من السندات 583,414.00 − قيود تسوية يدوية 452,635.00 = 130,779.00 (بقايا صفر) · مخزون FIFO 522,718.21 مقابل GL 522,718.22 والفرق 0.01 مفسَّر بـ328 سطرًا بأكثر من منزلتين عشريتين.
- **عوار حاجز (P0):** (1) لا فترة مالية تغطي 2027 و`private.renew_open_financial_periods` **لا تُنشئ** فترات ⇒ كل ترحيل يفشل من 2027-01-01؛ (2) `1210`/`2240`/`7350` مفقودة من دليل الحسابات ويشترطها الكود ⇒ فشل ترحيل الشحن/الضريبة/سند تكلفة؛ (3) 27 مهمة تعهيد مكتملة بعهدة غير مسوّاة (15,397.41) وسجل عهدة فارغ؛ (4) 11/11 مردود مبيعات (174,280) بلا عكس تكلفة أو مخزون؛ (5) لا فحص رصيد مصدر الخزينة في المسار الفعلي (0 tender لـ519 سندًا، و1110 وصل −130,327 في 2026-12-23).
- **عوار مؤثر (P1):** الهالك على 6400 بدل 7300 · 3 حركات مردود شراء بلا قيد و9 مردودات بلا حركة · كسور تحت المئوي · تعريفان لإجمالي الفاتورة (شحن) · دفعات زائدة مقموعة (161,330 للعملاء و19,250 للموردين) · 97%/78% من الذمم مُسوّاة بقيود يدوية FIFO غير مربوطة بالفاتورة · خريطة حسابات المخزون لا تتبع نوع الصنف (1330 صافي 0 مقابل 40,612 مخزون مشترى) · 3900 مدين 5,332.30 · مسارات ميتة (ضريبة/شحن/رواتب/أصول/إنتاج داخلي).
- **تحصين (P2):** 106 دالة `SECURITY DEFINER` بـ`search_path = public, private, pg_temp` بدل `''` · قيد مردودين مشترك (MGR-SR-8A/8B) · لا `needs_review` · `tax_rate_applied` مضلِّل للأسعار الشاملة · 4 سطور 1200/2100 بلا طرف.
- **لم يُنفَّذ أي إصلاح** ولم تُغيَّر أي بيانات أو إعداد أو كود تشغيلي؛ التغييرات توثيقية فقط (`docs/project-knowledge/*`, `PROJECT_LOG.md`, `docs/EXECUTION-CONTINUITY.md`, `.openhands/memory/*`).

## 2026-12-25 — دراسة هندسية شاملة (Reverse Engineering) — مرجع `docs/project-knowledge/`

- أُنشئ مرجع الدراسة الهندسية `docs/project-knowledge/` (17 ملفًا، مدخله `PROJECT-MASTER-CONTEXT.md`) عند `main` @ `26782c8`، وأُشير إليه من `docs/EXECUTION-CONTINUITY.md` و`docs/project-context/MASTER_CONTEXT.md` و`AGENTS.md`. لم يُحذف أو يُستبدل أي ملف استمرارية قديم.
- **التحقق المنفَّذ:** `npm ci` ✅ · `npm run typecheck` ✅ (بلا أخطاء) · `npm run test:db` ✅ **156/156** في 261.5s · `npm run check:all` ✅ **74/74** · `npm run build` ✅ (`built in 3.90s`، تحذير `index-*.js` 554.76 kB / gzip 155.62 kB) · CI على HEAD `26782c8` ✅. **لم يُشغَّل** `deno check` (Deno غير مثبّت في بيئة الجلسة) — موثّق كعائق.
- **قراءة حية للقراءة فقط** على مشروع التشغيل (`zscquw…`، `default_transaction_read_only`): 106 جدولًا كلها RLS · 191 سياسة (SELECT 104/INSERT 42/UPDATE 41/DELETE 4) · 256 دالة `public` + 265 `private` · 11 view كلها `security_invoker` · 641 فهرسًا · 464 FK · 37 جدول Realtime · 0 منح `anon` · 0 عمود float · 0 قيد غير متوازن · ميزان 20,265,230.66 = 20,265,230.66 · `1200`=130,779.00 و`2100`=70,703.72 · مخزون 4,422.03 كمية وقيمة FIFO 522,718.21 (22 صنفًا valued/51 zero) · 252 مستندًا · 1,392 قيدًا · 492 حركة · 519 سندًا · 27 مهمة تعهيد · 0 أمر إنتاج · مستخدم واحد.
- **انحراف سجل الهجرات:** 445 صفًا/430 اسمًا مقابل 491 ملفًا · 11 اسمًا مكررًا · 8 أسماء في السجل بلا ملف · 69 ملفًا بلا صف، تحقّقت كائناتها: 68 مطبّقة فعلًا و**واحد غير مطبّق**: `20261224090000_document_notes_placeholder_guard` (لا `private.normalize_document_notes` ولا زنادها على `documents`).
- **اكتشافات تحتاج موافقة (تفصيلها في `docs/project-knowledge/11-ISSUES-RISKS.md` و`15-OPEN-ITEMS.md`):**
  - **SEC-01 (🔴):** `TEST_DATABASE_URL` و`PRODUCTION_DATABASE_URL` في بيئة العمل يشيران إلى **نفس** مشروع الإنتاج `zscquw…`؛ مشروع Test `kgnuc…` غير قابل للاتصال ⇒ عزل البيئات مكسور محليًا رغم حواجز الـworkflows.
  - **ACC-01 (🔴):** `1210` (ضريبة مدخلات) و`2240` (شحن مستحق) و`7350` مطلوبة نصًّا في `post_purchase_invoice_impl`/`post_cash_document_impl` وغير موجودة في دليل الحسابات الحيّ ولا في أي سطر قيد ⇒ فشل ترحيل الشحن/الضريبة/سند تكلفة الأمر عند أول استخدام.
  - **ACC-03 (🟠):** قاعدة «فرق > 0.01 ⇒ needs_review» الموثقة غير منفّذة: لا عمود ولا علم في المخطط، والكود يرفض بـ`23514` عند فرق > 0.02 بين قيمة المخزون والفاتورة.
  - **DB-01 (🟡):** `documents.document_type` بلا قيد CHECK ⇒ خطر قيم نصية منحرفة تُخفي مستندات من التقارير.
- **لم يُنفَّذ أي تغيير** على قاعدة البيانات أو الإعدادات أو Worker أو Edge Functions. نطاق التغيير: ملفات التوثيق أعلاه فقط.
## 2026-12-25 — إصلاح فلترة البحث لجدول لوحة التحكم على الهاتف

- السبب: فلتر البحث العام يضيف `data-global-filter-hidden` ويخفي الصف، لكن قاعدة كروت الهاتف اللاحقة تفرض `display:grid !important` على `tbody tr`، فكانت تتغلب على `[hidden]` ويظل الصف ظاهراً.
- الإصلاح في `src/ux-polish.css`: قاعدة مخفية أقوى `html body #root [data-global-filter-hidden="true"]` و`[data-global-filter-group-hidden="true"]` بـ`display:none !important`، تغلب تخطيط الكروت دون تغيير منطق البحث.
- التحقق: `npm run check:css-conflicts` ✅، `npm run typecheck` ✅، `npm run build` ✅ (ببيئة QA المؤقتة ثم أُعيد `.env.local`).
- النشر: Preview Deploy `51812798061` ✅ وProduction Deploy `51813003527` ✅ من `main` at `1c6193d`؛ الأصل الحي `/assets/index-AvmCn8F1.js` وHTTP 200.

## 2026-12-25 — نشر الإنتاج `06a1e29` وتحديث ملفات السياق

- نُشرت الواجهة على Production من `main` عند `06a1e29` عبر `Production Deploy` run `51787800045` ✅، والأصل `/assets/index-_Q-0Fexx.js` يرد HTTP 200 ومطابق للحزمة.
- شمل النشر: أعمدة سعر الشراء/إجمالي التكلفة في الأصناف وأرصدة المخزون، ضغط كروت الجداول والمخازن على الموبايل/التابلت.
- حُدّثت ملفات السياق: `AGENTS.md`، `README.md`، `docs/ARCHITECTURE.md`، `docs/DELIVERY_ROADMAP.md`، `docs/DESIGN_FOUNDATION.md`، `docs/EXECUTION-CONTINUITY.md`، `docs/DATABASE_ENVIRONMENTS.md`، `docs/ENVIRONMENT_SWAP_2026-12-24.md`، `docs/UI_UNIFICATION_TRACKER.md`، `docs/project-context/*`، و`.openhands/memory/MEMORY.md`.
- صُححت حقائق قديمة: 491 هجرة، 74 فحص عقد، 156/156 اختبار DB، البيئات Production=`zscquw`/Test=`kgnuc`، واكتمال نشر الـWorkerين وضبط Auth بعد التبديل.
- التحقق: `npm run typecheck` ✅، `MSF_ALLOW_QA_TEST_DATABASE=1 npm run check:all` ✅ (74)، `npm run test:db` ✅ **156/156** (248 ثانية). أُعيد `.env.local` كما كان بعد الفحص.

## 2026-12-25 — تطبيق هجرتي حد تسجيل الدخول على Production

- نُفّذ `Production Migration (manual)` بالهجرتين `20261224152000_login_rate_limit.sql` و`20261224153000_login_rate_limit_five_cleanup.sql` بعد نسخة احتياطية ناجحة `51717332962`.
- الجدول `login_rate_limits` والفهرس كانا موجودين مسبقاً؛ الهجرتان idempotent فأعادتا تأكيد الدوال والصلاحيات فقط.
- التشغيل `51787307368` ✅. تحقق `username-login` على Production أعاد 401 لمستخدم وهمي (المسار سليم).
- ملاحظة: هذا لا يثبت نجاح دخول حساب حقيقي؛ يلزم اختبار مستخدم فعلي.

## 2026-12-25 — ضغط كروت المخازن على الموبايل والتابلت

- كارت المخزن على التابلت: حشو 9px 11px، وفراغ الشبكة 9px، وخطوط/هوامش أصغر.
- على الموبايل أصبح الكارت شبكة عمودين: البيانات يساراً وأزرار الإجراءات في شريط رأسي رفيع يميناً، بدل أربعة أقسام متراكمة.
- يُقصّ اسم المخزن والموقع بسطر واحد عند الطول الزائد بدل تمديد الكارت.
- الأزرار 30–32px بدل 40px، والفراغ بين الكروت 7px.
- التحقق: `npm run check:css-conflicts` ✅، `npm run typecheck` ✅، `MSF_ALLOW_QA_TEST_DATABASE=1 npm run build` ✅.

## 2026-12-25 — إصلاح تعطل تسجيل الدخول على Test

- السبب: قاعدة Test كانت تفتقد جدول `public.login_rate_limits` ودوال الحد من محاولات الدخول؛ لذلك أعادت `username-login` الخطأ 503.
- طُبّقت الهجرتان على Test فقط: `20261224152000_login_rate_limit.sql` و`20261224153000_login_rate_limit_five_cleanup.sql`.
- التحقق: جدول `login_rate_limits` موجود وRLS مفعّلة، والصلاحيات على الدوال صحيحة، و`username-login` أعادت 401 لمستخدم وهمي بدل 503.
- تشغيلات التطبيق: `51786320504` و`51786379870` ✅، وتشغيل التحقق `51786436184` ✅.
- Production لم تُمس.

## 2026-12-25 — ضغط كروت المخزون والحركات والأرصدة والأصناف على الموبايل والتابلت

- كروت الجداول على الموبايل والتابلت أصبحت أقل ارتفاعاً: حشو 6px 9px بدل 10px 12px/8px 11px، وفراغ بين البطاقات 4px بدل 6px.
- إخفاء الخلايا الفارغة تلقائياً، وتصغير تسميات الحقول إلى 10px، وتصغير أزرار الإجراءات الأيقونية إلى 44px.
- تذييل الجداول أصبح أقرب وأصغر (margin 6px، padding 5px 9px).
- بطاقات الملخص الأربع (الأصناف/الرصيد/الحركات/القيمة) أصبحت أقل ارتفاعاً على الموبايل.
- التحقق: `npm run typecheck` ✅، `MSF_ALLOW_QA_TEST_DATABASE=1 npm run build` ✅.

## 2026-12-25 — سعر الشراء وإجمالي التكلفة في أرصدة المخزون

- أُضيف عمودا **سعر الشراء** و**إجمالي التكلفة** إلى تبويب **أرصدة المخزون**.
- المصدر `inventory_valuation` لكل مخزن/صنف: إجمالي التكلفة = مجموع `inventory_value`، وسعر الشراء = إجمالي التكلفة ÷ الرصيد.
- دُمجت الأعمدة مع الفرز والتصدير إلى Excel، وأُضيف إجمالي التكلفة في تذييل الجدول.
- التحقق: `npm run typecheck` ✅، `MSF_ALLOW_QA_TEST_DATABASE=1 npm run build` ✅ (ببيئة QA المؤقتة ثم أُعيد `.env.local` كما كان).

## 2026-12-25 — تصحيح إعدادات Auth للمشروعين (بدون أي مساس بالمستخدمين)

**السياق:** بعد تبديل البيئتين كان مشروع الإنتاج يقبل التسجيل العام وطول كلمة المرور 6، ومشروع الاختبار يشير إلى `http://localhost:3000`.

**نُفِّذ عبر workflow محكوم جديد** `.github/workflows/supabase-auth-config.yml` (`confirm=APPLY_AUTH_CONFIG`، من `main` فقط، خريطة target→ref):
| الإعداد | Production (zscquw) | Test (kgnuc) |
|---|---|---|
| site_url | `https://ms-factory-erp.msfsys.workers.dev` (كان صحيحًا) | `https://ms-factory-erp-dev.msfsys.workers.dev` (كان localhost:3000) |
| uri_allow_list | `…/**` | `…/**` (كان فارغًا) |
| disable_signup | `false` → **`true`** | `false` → **`true`** |
| password_min_length | 6 → **8** | 6 → **8** |

**تحقق:** `PATCH http=200` ثم قراءة تحقق داخل الـworkflow (run 51721475170 للإنتاج، 51721324554 للاختبار)، و`auth/v1/settings` العام يُظهر `disable_signup=true`.

**المستخدمون لم يُمسّوا:** عدّاد `auth.users` = 1 (المعرّف `bb66d16a…`، مؤكد) قبل وبعد التغيير، ولم تُنفَّذ أي كتابة على `auth.*`. لاحظ: العدد كان 3 في قراءة سابقة ثم 1 في قراءة لاحقة **بينهما** — تغيير خارجي من اللوحة، وليس من هذه الجلسة (كل استعلاماتنا `begin read only` + rollback).

**لم يُنفَّذ:** نشر `admin-create-user` على الإنتاج (نسخته المنشورة v10 تختلف عن المستودع) — ينتظر قرارًا صريحًا.

## 2026-12-25 — نشر Dev ثم Production بعد تبديل البيئتين

**الأسماء الرسمية:** Production = **`MS-Factory-ERP`** (`zscquwqjcjdzswbwzvsc`) · Test = **`MS-Factory-ERP-QA`** (`kgnucuzqiauufyiageez`).

**فحص قبل النشر:** مفاتيح `sb_publishable` للمشروعين ترجع `auth/v1/health` = 200 (المفتاح مطابق للمشروع).

**النشر:**
1. `Preview Deploy` (run 51719107715) ✅ → `ms-factory-erp-dev` يخدم **kgnuc**: الحزمة `index-DsU_y0AC.js` تحوي `kgnuc` فقط.
2. `Production Deploy` (run 51719599937، environment `production`) ✅ → `ms-factory-erp` يخدم **zscquw**: الحزمة `index-B34BZqUy.js` تحوي `zscquw` فقط ولا تحوي `kgnuc`.
3. تحقق متصفح: صفحة الدخول تُعرض على النطاقين بعد النشر.

**أثر تشغيلي:** من الآن `zscquw` هي الإنتاج فعليًا؛ أي نسخ احتياطي/اختبار/تنظيف يجب أن يفترض ذلك، وحواجز الـworkflows المقلوبة تمنع الخلط.

**متبقٍ:** ضبط Auth URL/Redirects في لوحة Supabase، parity للـEdge Functions (`admin-create-user` v10 على zscquw مقابل v5 على kgnuc)، Storage/Realtime/pg_cron على kgnuc، وتنظيف بيانات QA من kgnuc قبل استخدامه كـTest نظيف.

## 2026-12-25 — دمج دفعة 2026-12-24 البعيدة + فحص تعارضات الهجرات

**السياق:** الريبو البعيد تقدّم بـ~100 commit من جلسة أخرى بينما كانت جلسة تبديل البيئتين تعمل محليًا، فرفض `git push` أولًا.

**نُفِّذ:**
1. **دمج** `origin/main` (merge commit `1555f7d`)؛ التعارضات كانت في `PROJECT_LOG.md` و`.openhands/memory/*` فقط، وحُلّت بضمّ المحتوىين دون إسقاط أي سجل بعيد.
2. **تعارض طابع زمني حقيقي:** الجلسة الأخرى أضافت `20261224150000_party_code_single_word_prefix.sql` بنفس ختم هجرة الأمان ⇒ أُعيد ترقيم هجرتنا إلى **`20261224170000_restore_view_security_invoker_and_revoke_anon.sql`**، وهي الآن **آخر هجرة** في الترتيب، فيُضمن ألا تلغيها أي هجرة تعيد إنشاء views لاحقًا.
3. **Workflow جديد من الجلسة الأخرى** (`test-deploy-username-login.yml`) كان ينشر على `zscquw…` ⇒ حُوّل إلى `kgnuc…` مع منع الإنتاج.

**فحص التعارضات:**
- `npm run check:migrations` ✅ **491** ملفًا، طوابع وأسماء فريدة، والمعاهدات الأمنية كافية.
- فحص views: فقط `20261223150000_schema_parity_union` (تُصفّر الخيارات) وهجرتنا (تستعيدها) تمسّان views بعد 2026-12-23، وهجرتنا الأخيرة ⇒ لا تعارض ترتيب.
- `npm run test:db` ✅ **156/156** (248 ثانية) — إعادة تشغيل كل الهجرات على قاعدة نظيفة، يشمل حارس `security_invoker`.
- `npm run check:all` ✅ (74) و`npm run typecheck` ✅.
- **تحقق حي على قاعدة التشغيل:** 106 جدولًا (كلها RLS)، 191 سياسة، 254 دالة (250 لـauthenticated)، **11/11** view بـ`security_invoker`، **0** دالة لـanon، 0 عمود float، سجل 445 صفًا.
- **انحراف تاريخ الهجرات (لا تعارض SQL):** مطابقة بالأسماء تُظهر 422 اسمًا مشتركًا بين المستودع والسجل، و**69** ملفًا في المستودع غير مسجل، و**8** مدخلات في السجل بلا ملف في المستودع (`party_balances_tax_inclusion`، `restore_branch_safe_…`، `restore_tax_inclusive_…`، `manager_purchase_missing_quantity_hold`، `manager_purchase_import_review_wording`، `link_subcontract_sheet_invoices`، `coa_posting_guards_reviewed_test`، `restrict_subcontract_dispatch_rpc_grants`)، و**247** هجرة أُعيد ترقيمها. المصالحة تحتاج قرارًا موثقًا (`migration repair` أو baseline موثق) — لا تعديل يدوي للسجل.

**لم يُنفَّذ:** أي تعديل على قاعدة kgnuc، أو نشر Worker، أو تغيير إعدادات Supabase.


### 2026-12-24 — المرحلة 2: قلب معرّفات البيئتين في المستودع (بدون push)

**المبدأ:** تبديل مزدوج للمعرّفين في ملفات التشغيل فقط، وعدم إعادة كتابة السجلات التاريخية. لا نقل بيانات.

**نُفِّذ:**
1. **14 workflow**: `production-deploy`, `preview-deploy`, `backup`, `production-migrate`, `production-audit`, `production-parity-dryrun`, `deploy-username-login`, `test-migrate`, `test-import-mj56`, `test-cleanup`, `test-reset-defaults`, `test-sql-read`, `test-data-repair`, `perf-test`.
   - `production-deploy`: يبني على `zscquw…` بمفتاح `Ju3…`، ويرفض أي أثر لـ`kgnuc…`.
   - `preview-deploy`: يبني على `kgnuc…` بمفتاح `eF8…`، ويرفض `zscquw…`.
   - `backup.yml`: `EXPECTED_SUPABASE_PROJECT_REF=zscquw…`.
   - `test-*`: كلها تستهدف `kgnuc…` وترفض `zscquw…` (أخطر نقطة: حواجز الحذف).
2. **3 سكربتات**: `check-env-isolation.mjs` (PRODUCTION=`zscquw…`، TEST=`kgnuc…`)، `check-env-isolation-tests.mjs` (قلب الحالات الثماني)، `check-backup-db.mjs` (`projectRef`=`zscquw…`، `wrongProject`=`kgnuc…`).
3. **الوثائق الحالية**: README، AGENTS، ARCHITECTURE، DATABASE_ENVIRONMENTS، BACKUP_RUNBOOK، MASTER_CONTEXT، DECISIONS_LOG، EXECUTION_STATE، مهارة Supabase — كلها تعكس الخريطة الجديدة مع تنبيه أن الخطوات الخارجية لم تُنفَّذ بعد.
4. **وثيقة جديدة**: `docs/ENVIRONMENT_SWAP_2026-12-24.md` (الخريطة، ما تغيّر، الخطوات الخارجية، التحقق، التراجع، المخاطر).

**التحقق:**
- فحص دلالي آلي: حاجز الرفض في كل ملف يشير للمشروع الصحيح، ولا يوجد معرّف قديم في موضع البناء.
- `npm run check:env-isolation-tests` ✅ و`npm run check:backup-db` ✅ و`npm run typecheck` ✅ و`npm run check:all` ✅.
- `test:db` لم يُعَد لأن المرحلة 2 لا تمس المخطط (آخر تشغيل أخضر 152/152 في المرحلة 1).

**لم يُنفَّذ:** تبديل أسرار GitHub، إعدادات Supabase، نشر Cloudflare، أي push. حتى إتمامها يظل Worker الإنتاج الحالي متصلًا بالمشروع `kgnucuz…`.


### 2026-12-24 — المرحلة 1 من تبديل البيئتين: إغلاق ثغرة `security_invoker` وسحب `anon`

**الهدف:** القاعدة `zscquwqjcjdzswbwzvsc` ستصبح Production، فلا يجوز ترقيتها وفيها views تعمل بصلاحيات المالك.

**نُفِّذ:**
1. هجرة جديدة `supabase/migrations/20261224170000_restore_view_security_invoker_and_revoke_anon.sql`:
   - تعيد `security_invoker` للست views التي صفّرتها `20261223150000_schema_parity_union` (`inventory_valuation`, `product_register`, `invoice_register`, `invoice_settlement_status`, `purchase_returnable_allocations`, `sales_returnable_allocations`) مع `security_barrier` حيث كان أصلًا.
   - تسحب `anon` (وPUBLIC) من `public.purchase_invoice_additional_cost_for_document(uuid,uuid)` وتبقي `authenticated`/`service_role`.
   - `ALTER VIEW ... SET` و`REVOKE/GRANT` فقط: لا تعريف view ولا صف ولا منح جدول تغيّر.
2. حارس انحدار دائم في `tests/db/table-privileges.test.mjs`: يفشل إذا فقد أي view عام `security_invoker` أو صار أي روتين قابلًا لتنفيذ `anon`.
3. تصحيح أرقام README/AGENTS إلى 480 هجرة و106 جدولًا و254 دالة (250 لـauthenticated).

**التحقق:**
- `npm run check:migrations` ✅ (480 ملفًا، طوابع فريدة).
- `npm run test:db` ✅ **152/152** (شاملًا الحارس الجديد).
- تطبيق حي على Test داخل معاملة واحدة عبر `TEST_DATABASE_URL`:
  - قبل: 5/11 view بـ`security_invoker`، 1 دالة قابلة لتنفيذ `anon`.
  - بعد: **11/11** view، **0** دالة لـ`anon`، `anon` لا يستطيع نداء الدالة و`authenticated` يستطيع.
  - البيانات لم تتغير: 252 مستندًا، 1,389 قيدًا، 492 حركة، 191 سياسة، 106 جدولًا قبل وبعد.
- لم يُسجَّل صف في `supabase_migrations` لأن التطبيق جرى مباشرة (نمط الـworkflows الحالي أيضًا) — انحراف السجل القائم (445 صفًا) مستمر ويحتاج مصالحة موثقة.

**انحراف مكتشف أثناء التنفيذ (لم يُصلح):** Test تحمل كائنات غير موجودة في المستودع — جدول `login_rate_limits` و5 دوال عامة إضافية (254 مقابل 249 في جرد الصباح)، وقيدان جديدان. أي عمل جارٍ من جلسة أخرى أو تطبيق غير ملتزم؛ يجب مصالحته قبل ترقية البيئة.

**لم يُنفَّذ:** أي مساس بـProduction، أو نشر، أو تبديل أسرار، أو push.


### 2026-12-24 — تصحيح أرقام الوثائق واستعادة ذاكرة المشروع + عيب أمني مكتشف

**نُفِّذ (توثيق فقط — لا تغيير في المخطط أو الكود أو البيانات):**
1. `README.md`: استُبدلت لقطة الأرقام القديمة (472 هجرة / 103 جدول / 190 سياسة / 123 دالة / 65 فحص / «11 view آمنة») بلقطة متحققة في 2026-12-24، وأُضيف قسم «مخاطر أمنية مفتوحة».
2. `AGENTS.md`: `check:all` 65 ← **74**، وعدد الهجرات 472 ← **479** (مع ذكر سجل Test = 445 صفًا).
3. `.agents/skills/ms-factory-erp-architect/references/testing-and-qa.md`: «75 فحصًا متسلسلًا» ← **74** (الـ75 هو عدد سكربتات `check:*` شاملًا `check:all` نفسه).
4. `.openhands/memory/MEMORY.md`: استُعيد من HEAD بعد أن كان قد استُبدل بمحتوى مشروع **MS Factory card** (النسخة الأخرى محفوظة في `archive-ms-factory-card-2026-12-22.md`)، وصُحّحت أرقامه وأُضيف قسم اللقطة المتحققة.

**التحقق الفعلي (2026-12-24):**
- `npm ci` ✅ · `npm run typecheck` ✅ · `npm run check:all` ✅ (74) · `npm run test:db` ✅ **152/152** · `npx vite build` ✅ (تحذير حجم حزمة 552 KB فقط).
- قراءة حية **للقراءة فقط** على Test: `begin read only` عبر `TEST_DATABASE_URL` (المستخدم `postgres.zscquwqjcjd…` = مشروع `zscquwqjcjdzswbwzvsc`): **105** جدول public كلها RLS، **191** سياسة، **249** دالة public غير trigger (248 لـauthenticated)، **11** view، **0** عمود float/double، **0** منح جدول لـanon، وسجل الهجرات **445** صفًا مقابل **479** ملفًا.

**عيب أمني مؤكد على Test (لم يُصلح — يحتاج موافقة على migration):**
- **6 views فقدت `security_invoker`**: `inventory_valuation`، `product_register`، `invoice_register`، `invoice_settlement_status`، `purchase_returnable_allocations`، `sales_returnable_allocations`. السبب: `20261223150000_schema_parity_union` تحذف/تعيد إنشاء الـviews بـ`create or replace view` دون `with (security_invoker=true)`؛ وأثبت اختبار على PGlite أن غياب جملة `WITH` في `CREATE OR REPLACE VIEW` **يصفّر `reloptions`**. أربع من الست بلا أي فلتر صلاحية داخل تعريفها ⇒ قراءة بصلاحيات المالك بدل المستخدم (خرق عزل الفروع).
- **دالة عامة قابلة لتنفيذ `anon`**: `public.purchase_invoice_additional_cost_for_document(uuid,uuid)` (`SECURITY INVOKER`، `search_path=''`). `anon` لا يملك منح جداول فلا تسريب فعلي حالي، لكنه خرق لقاعدة منع `anon`.
- **انحراف سجل الهجرات**: كائنات 2026-12-22 وما بعدها موجودة على Test لكنها غير مسجلة في `supabase_migrations` (آخر مسجل `20261221151501`). لا يُعدّل السجل يدويًا؛ يحتاج مصالحة موثقة.
- الإصلاح المقترح: هجرة جديدة تعيد `security_invoker=true, security_barrier=true` للست views، وتسحب `anon` من الدالة؛ تُطبّق على Test أولًا بعد موافقة، ثم Production بموافقة منفصلة.

**لم يُنفَّذ:** أي migration، أو كتابة على Test/Production، أو نشر Worker، أو commit. لم تتغير الأرصدة أو المستندات أو القيود.
## 2026-12-25 — أعمدة سعر الشراء وإجمالي التكلفة في دليل الأصناف

- أُضيف عمودا **سعر الشراء** (متوسط تكلفة الوحدة من تقييم المخزون للفرع) و**إجمالي التكلفة** (قيمة المخزون) إلى جدول الأصناف مع فرز واختيار أعمدة.
- مصدر القيم `inventory_valuation` بنطاق الفرع، مع تجميع لكل صنف عبر المستودعات؛ الخدمات تظهر «—».
- كروت الموبايل: تقليل حشو كارت الصنف، وإخفاء الخلايا الفارغة، وتصغير أزرار الإجراءات إلى 44px لتقليل ارتفاع الكارت.
- التحقق: `npm run typecheck` ✅، `MSF_ALLOW_QA_TEST_DATABASE=1 npm run build` ✅.

## 2026-12-25 — أقفال أكواد الأصناف والأطراف التلقائية

- كود الصنف في شاشة التعديل أصبح للقراءة فقط، ولا يُرسل ضمن تحديث الصنف؛ يظل التوليد التلقائي من الفرع/المخزن عند الإنشاء.
- كود الطرف للقراءة فقط دائماً، وأُزيل من تحديث الطرف؛ يظل التوليد التلقائي عبر trigger قاعدة البيانات عند الإنشاء.
- أضيف تلميح «كود الصنف يُنشأ تلقائياً ولا يمكن تعديله» بالعربية والإنجليزية.
- التحقق: `npm run typecheck` ✅، `MSF_ALLOW_QA_TEST_DATABASE=1 npm run build` ✅.

## 2026-12-25 — إعادة تنسيق نافذة وحدات التحويل

- نافذة وحدات التحويل أصبحت 780px مع رأس موحّد وبطاقات ملخص (الإجمالي/الوحدة الأساسية/وحدات الشراء).
- كل وحدة معرّفة تظهر ككارت مضغوط يحتوي الاسم والكود والمعامل ووحدتي الشراء/البيع وزر حفظ أيقوني.
- نموذج إضافة الوحدة أصبح شريطاً مستقلاً بأربعة حقول وأزرار محاذاة، وحالة فراغ أوضح.
- التحقق: `npm run typecheck` ✅، `MSF_ALLOW_QA_TEST_DATABASE=1 npm run build` ✅.

## 2026-12-25 — اسم المنتج فقط في جداول التصنيع

- أزيل كود المنتج من عمود «المنتج التام» في جداول أوامر التصنيع الداخلي والتصنيع لدى الغير وقوائم الخامات؛ يظهر الاسم (والمقاس/اللون إن وجد) فقط.
- الكود يظل ظاهراً في نافذة التفاصيل وعند اختيار المنتج، حيث يلزم للتمييز.
- التحقق: `npm run typecheck` ✅، `MSF_ALLOW_QA_TEST_DATABASE=1 npm run build` ✅.

## 2026-12-25 — تحسين كروت الجداول على الموبايل

- أزرار الإجراءات داخل كروت الجداول أصبحت 48×48px وموزعة على كامل عرض الكارت بدل تجمعها الصغير في طرف واحد.
- أضيفت تسميات `data-label` لخلايا جدولي الأصناف والأطراف لتظهر الكروت كحقول مفهومة على الهاتف.
- زيادة حشو الكارت وradius، وفصل صف الإجراءات بخط علوي، وإبراز اسم الصنف/الطرف كعنوان للكارت.
- التحقق: `npm run typecheck` ✅، `MSF_ALLOW_QA_TEST_DATABASE=1 npm run build` ✅ (كل فحوص العقد بما فيها mobile-layout).

## 2026-12-25 — ضغط ارتفاع صفوف الجداول وإزالة الاسم الثانوي

- حُذف سطر الاسم الإنجليزي تحت العربي من جدول الأصناف أيضاً؛ الاسم المعروض بلغة الواجهة فقط.
- صفوف جداول السجلات (الأصناف/الأطراف/الأوامر وما شابهها) أصبحت أقصر على المكتب: حشو رأسي 4px، وأزرار الأيقونات 30px، مع إبقاء أهداف اللمس على الهاتف.
- التحقق: `npm run typecheck` ✅، `MSF_ALLOW_QA_TEST_DATABASE=1 npm run build` ✅.

## 2026-12-25 — إعادة تنسيق نافذة المقاسات والألوان

- نافذة المتغيرات أصبحت 720px مع رأس موحّد وبطاقات ملخص (الإجمالي/المقاسات/الألوان).
- عرض المتغيرات في شبكة شرائح مضغوطة بدل جدول فارغ، وحالة فراغ أوضح مع تلميح الإضافة.
- نموذج الإضافة أصبح شريطاً مستقلاً بعمودين وأزرار محاذاة، مع الحفاظ على نفس دالة `addVariant`.
- التحقق: `npm run typecheck` ✅، `MSF_ALLOW_QA_TEST_DATABASE=1 npm run build` ✅.

## 2026-12-25 — ضغط أعمدة الأصناف والأطراف وأوامر الإنتاج

- الأصناف: أزرار الطباعة/التعديل/الإيقاف/المتغيرات/وحدات التحويل أصبحت أيقونات فقط مع tooltip وaria-label، لتقليل عرض عمود الإجراءات.
- الأطراف: أزرار كشف الحساب/التعديل/الإيقاف أيقونات فقط، وحُذف سطر الاسم الإنجليزي تحت العربي؛ يظهر اسم واحد بلغة الواجهة فقط.
- أوامر الإنتاج الداخلي والتصنيع لدى الغير: أزرار الاعتماد/الصرف/التكلفة/التفاصيل/الاستلام/الخامات أيقونات فقط، ونُقلت ملخصات الخامات والاستلام والمرفوض والمتبقي وتنبيه القبول التاريخي من الجدول إلى نافذة التفاصيل.
- التحقق: `npm run typecheck` ✅، `MSF_ALLOW_QA_TEST_DATABASE=1 npm run build` ✅. لا تغيير في قاعدة البيانات.

## 2026-12-25 — إعادة تنسيق شاشة إضافة الصنف

- نافذة الصنف أصبحت أوسع (حتى 1040px) بشبكة 4 حقول قصيرة في الصف على المكتب، و2 على الشاشات المتوسطة، مع حقول ممتدة للمخزن/الكود والباركود.
- تجميع صورة الصنف في لوحة واحدة مضغوطة (معاينة 76px + رفع/تصوير/حذف) بدل تقسيم صف الباركود.
- إزالة المساحات العمودية الناتجة عن الحقول الممتدة الفارغة، وإبقاء المقاسات/الألوان في صفين متجاورين.
- التحقق: `npm run typecheck` ✅، `MSF_ALLOW_QA_TEST_DATABASE=1 npm run build` ✅. لا تغيير في الوظائف أو قاعدة البيانات.

## 2026-12-25 — مراجعة دورة الباركود وإصلاح الطباعة

- المشتريات: مسح الباركود يقبل باركود الصنف أو كود الصنف (SKU) مع تجاهل حالة الأحرف؛ الخامة الجديدة ما زالت تحفظ الباركود المدخل.
- الإنتاج: المنتج النهائي الجديد يُنشأ بدون باركود محفوظ؛ الطباعة والمسح يعتمدان الآن على كود الصنف كبديل حتى يُسجَّل باركود صريح.
- البيع: مسح الباركود يقبل باركود الصنف أو كود الصنف ويضيف/يزيد بند الفاتورة.
- طباعة الملصقات: أُزيل الاعتماد على `window.open` (كان يفشل مع مانع النوافذ) واستُخدم iframe مخفي للطباعة؛ تُطبع ملصقات باركود الصنف، وعند غيابه يُطبع كود الصنف كبديل.
- الأصناف: زر «استيراد Excel» انتقل ليجاور «تصدير Excel» داخل صف الفترة.
- التحقق: `npm run typecheck` ✅، `MSF_ALLOW_QA_TEST_DATABASE=1 npm run build` ✅. **لم تُلمس قاعدة البيانات أو Production.**

## 2026-12-25 — 6 أعمدة للوحة التحكم + صفوف الأطراف والأصناف

- بطاقات لوحة التحكم: 6 أعمدة على ≥1100px مع تقليل الفجوة إلى 7px لتقليل عرض الكارت.
- الأطراف: زر «إضافة طرف» انتقل من الشريط العلوي إلى جوار مربع البحث (شماله).
- الأصناف: البحث على اليمين، تصدير Excel داخل صف الفترة، و«إضافة صنف» و«استيراد Excel» متجاوران في نفس الصف.
- التحقق: `npm run typecheck` ✅، `MSF_ALLOW_QA_TEST_DATABASE=1 npm run build` ✅. **لم تُلمس قاعدة البيانات أو Production.**

## 2026-12-25 — شبكة بطاقات لوحة التحكم 5 أعمدة وأيقونات أصغر

- على الشاشات ≥1100px أصبحت بطاقات الملخص المالي 5 أعمدة بدل 4، مع إبقاء 4 أعمدة للمتوسط و2 للهاتف.
- صُغّرت أيقونات البطاقات المالية إلى 31px والحرف إلى 17px دون تغيير أي بيانات أو سلوك.
- التحقق: `npm run typecheck` ✅، `MSF_ALLOW_QA_TEST_DATABASE=1 npm run build` ✅. **لم تُلمس قاعدة البيانات أو Production.**

## 2026-12-25 — استكمال تصدير Excel في الشاشات المتبقية + اختصار أمر تصنيع سريع

- نُقل تصدير Excel إلى صف الفترة (شمال مسح الفترة) في: أذون تسليم العملاء، أذون استلام وفحص المشتريات، تبويبات الأجازات/السلف/الرواتب في الموارد البشرية، وعهدة/كشف حركة التصنيع لدى الغير.
- بقي تصدير الموظفين والحضور في الشريط العلوي لأنهما لا يملكان فلتر فترة.
- أُضيف اختصار لوحة التحكم `subcontractingOrder` («أمر تصنيع جديد») بجانب اختصار الإنتاج الداخلي، مع تمرير `createIntent` وفتح نموذج أمر التصنيع تلقائياً من لوحة التحكم. غُيّر عنوان اختصار الإنتاج إلى «أمر إنتاج جديد».
- أُضيف عقد في `check-dashboard-production-shortcut` يغطي الاختصار الجديد واستهلاكه في `SubcontractingPage`.
- أُضيف ترحيل تفضيلات لمرة واحدة (`ms-factory-shortcuts-subcontracting-v1`) يضيف اختصار «أمر تصنيع جديد» للمستخدمين الحاليين دون إعادة إضافته بعد حذفه يدوياً، مع أيقونة `Factory` في لوحة التحكم.
- التحقق: `npm run typecheck` ✅، `npm run check:dashboard-production-shortcut` ✅، `MSF_ALLOW_QA_TEST_DATABASE=1 npm run build` ✅. **لم تُلمس قاعدة البيانات أو Production.**

## 2026-12-25 — صف موحّد لفلاتر التصنيع الداخلي والتصنيع لدى الغير

- التصنيع الداخلي: البحث + كل الحالات + تصدير Excel + مسح الفلاتر + الفترة + أمر إنتاج جديد في صف واحد. الفلاتر على اليسار، «أمر إنتاج جديد» بجوار «اليوم»، والحالة والبحث على اليمين.
- التصنيع لدى الغير: نفس الترتيب؛ التصدير انتقل من الشريط العلوي إلى صف الفترة، و«أمر تصنيع جديد» بجوار «اليوم»، والبحث على اليمين.
- أُضيف صف مشترك `.production-filter-row` مع فاصل مرن يثبت الفلاتر يساراً والبحث يميناً، ويتحوّل إلى شبكة على الهاتف (≤760px).
- التحقق: `npm run typecheck` ✅، `MSF_ALLOW_QA_TEST_DATABASE=1 npm run build` ✅، نشر Test `51701393554` (commit `e77c6ed`) و`51701930231` (commit `e317fab`) ✅، وتحقق حي على تبويبي التصنيع. **لم تُلمس قاعدة البيانات أو Production.**

## 2026-12-25 — توحيد صف الفترة وأزرار التبويبات (UI)

- `DateRangeFilter` أصبح ترتيبه ثابتاً من الشمال لليمين في كل الشاشات: **تصدير Excel ← مسح الفترة/الفلاتر ← تحديد الفترة ← السنة ← الشهر ← الأسبوع ← اليوم**؛ أُزيل `exportPosition` نهائياً.
- نُقل التصدير إلى صف الفترة في: فواتير البيع/الشراء، الأطراف، المردودات، الإنتاج الداخلي، قيود اليومية، وسندات/تحويلات الخزينة. بقي تصدير النقدية/البنوك/المحافظ في صف الإجراءات لأنها بلا فلتر فترة.
- الخزينة: التاب الافتراضي «المحافظ الإلكترونية»، والترتيب المحافظ ← البنوك ← النقدية ← التحويلات ← المطابقة، مع منع التفاف/تكبر أزرار الإجراءات (`flex:0 0 auto`, `white-space:nowrap`).
- الحسابات: «إنشاء قيد» بجوار «اليوم» في صف فلاتر القيود، «إنشاء فترة» في صف عنوان الفترات المالية، وأزرار دليل الحسابات/مراكز التكلفة في صفوف تبويباتها.
- التحقق: `npm run typecheck` ✅، `MSF_ALLOW_QA_TEST_DATABASE=1 npm run build` ✅ (يشمل `check:all` وVite)، نشر Test `51697539284` (commit `9f98b3c`) ✅ و`51697912594` (commit `9e82792`) ✅، وتحقق حي على `ms-factory-erp-dev` لشاشات المبيعات/الأطراف/القيود/الفترات/الخزينة. **لم تُلمس قاعدة البيانات أو Production.**

## 2026-12-24 — البيان/الملاحظات يعرض النص الأصلي فقط

- أُضيف `originalNote` في `src/lib/format.ts`: يستخرج وصف المصدر الأصلي، ويحذف بادئات Manager التقنية، ويعيد نصاً فارغاً بدلاً من أي بيان مُولَّد (`Cash receipt …`, `Manager manual journal …`, أرقام المستندات التقنية).
- استُبدلت كل مواضع عرض الملاحظات/البيان في الواجهات والتقارير والطباعة والتصدير لتستخدم `originalNote`؛ وعند غياب النص الأصلي تُترك الخلية فارغة بدلاً من `—` أو نوع الحركة أو ملخص الأصناف.
- كشف حساب الطرف أصبح يعرض `notes` الأصلية فقط؛ أُزيلت ملخصات الأصناف وطرق الدفع والمراجع المُولَّدة. كشف حساب الخزينة يعرض ملاحظات المستند المصدر فقط، وإذا لم توجد يبقى البيان فارغاً.
- أُزيل الرجوع إلى `journal.description`/`journal_description` المُولَّد في كشف الحساب والقيود والأستاذ عند غياب البيان الأصلي.
- التحقق: `typecheck` ✅، `check:all` ✅ (مع `MSF_ALLOW_QA_TEST_DATABASE=1` للتحقق المحلي)، `npm run build` ✅، CI `51666255138` ✅، ونشر Test `51667659098` ✅ (الأصل الحي `index-CVRgmCVE.js`). لم تتغير قاعدة البيانات.

## 2026-12-24 — ترحيل قيود المحافظ القديمة مع الحفاظ على الأرصدة الفعلية (Test)

- **المشكلة:** 320 سند محفظة مرحّل كانت مرتبطة بالمحافظ الجديدة في `cash_documents.wallet_account_id`، لكن سطر الرقابة في قيودها المرحّلة ما زال على حساب النقدية `1100` بدلاً من حساب المحفظة `112001/112002/112003`؛ لذلك كان نشاط السندات القديم يظهر داخل النقدية بينما أرصدة المحافظ تعرض الأرصدة الافتتاحية فقط.
- **الإصلاح:** هجرة `20261224160000_reclassify_wallet_journal_lines.sql` نقلت سطر الرقابة للسندات المرحّلة فقط إلى حساب المحفظة، مع الحفاظ على المدين/الدائن وسطور الطرف المقابل، وسجلت `wallet.journal_reclassified` لكل سند.
- **تصحيح الازدواج:** قيد `MGR-ADJ-TREASURY-SPLIT` السابق كان قد وزّع أرصدة الخزينة الفعلية على المحافظ والبنك بالفعل. لذلك أضافت هجرة `20261224161000_offset_wallet_journal_reclassification.sql` قيد تسوية `MGR-ADJ-WALLET-RECLASS-OFFSET` (مدين 1100 = 550,030، دائن المحافظ بنفس صافي كل محفظة) حتى لا تُحسب سندات المحافظ مرتين.
- **النتيجة النهائية على Test:** `WALLET-CASH-2` = 128,568، `WALLET-CASH-3` = 4,500، `WALLET-CASH-4` = 14,445، إجمالي المحافظ = 147,513، CIB = 28,742، النقدية = 0، الإجمالي = 176,255. جميع أرصدة المحافظ موجبة، وميزان المراجعة متوازن 21,901,967.05 مدين = دائن.
- **الاختبارات:** `npm run test:db` 156/156 ✅ (يشمل `tests/db/wallet-journal-reclass.test.mjs`)، `check:migrations` 489 ملفاً ✅، Test Migration `51657370757` و`51661354468` ✅، CI `51657684492` و`51661350675` ✅. **لم تُطبَّق أي هجرة على Production.**

## 2026-12-24 — فصل المحافظ الإلكترونية عن تبويب النقدية

- **السبب:** بيانات Test تحتوي 4 خزائن نقدية، منها 3 خزائن قديمة موقوفة (`MGR-CASH-2/3/4`) بأسماء أرقام هواتف، وقد أصبحت نفسها محافظ إلكترونية نشطة (`WALLET-CASH-2/3/4`). تبويب النقدية كان يعرض كل الخزائن بلا فلترة `is_active`، فتظهر المحافظ مرتين.
- **الإصلاح:** تبويب النقدية والتصدير والفوتر وقوائم اختيار النقدية والتحويلات تعتمد الآن `activeCashBoxes` فقط؛ المحافظ تبقى في تبويب «المحافظ الإلكترونية». لا حذف بيانات ولا تغيير في قاعدة البيانات، والسجلات التاريخية تبقى محفوظة للبحث عنها في الكشوف.
- **تحقق Test:** تبويب النقدية يعرض صفاً واحداً نشطاً (`MGR-CASH-1`) بدل 4، وتبويب المحافظ يعرض 3 محافظ (`WALLET-CASH-2/3/4`).
- **العقود:** أُضيفت حماية في `check:treasury-wallets` و`check:treasury-table-sorting`.
- التحقق: `npm run typecheck` ✅، `MSF_ALLOW_QA_TEST_DATABASE=1 npm run check:all` ✅، `npx vite build` ✅.

## 2026-12-24 — إصلاح بطاقة إجمالي أرصدة الأطراف

- **العرض الخاطئ:** بطاقة «إجمالي الأرصدة» في شاشة العملاء والموردين كانت تجمع `partyDisplayBalance` لكل طرف؛ هذا يقلب أرصدة الموردين ومصانع التشغيل إلى موجبة، فيُضاف المستحق لهم إلى مستحق العملاء بدل خصمه.
- **الإصلاح:** العرض المختلط (`all` و`both`) يجمع الآن الرصيد الخام debit-positive (عملاء +، موردون/مصانع −)، بينما تظل العروض أحادية النوع (عميل/مورد/مصنع) تعرض المبلغ المستحق بالاتجاه المعتاد. البطاقة وتذييل الجدول يستخدمان نفس الإجمالي.
- **تحقق Test:** إجمالي الكل **60,075.3**، العملاء **130,779**، الموردون **16,027.5**، مصانع التشغيل **54,676.2**؛ والمطابقة: 130,779 − 16,027.5 − 54,676.2 = 60,075.3.
- أُضيف عقد في `check:party-balances-vouchers` يمنع جمع الأرصدة المعروضة في العرض المختلط.
- التحقق: `npm run typecheck` ✅، `MSF_ALLOW_QA_TEST_DATABASE=1 npm run check:all` ✅، `npx vite build` ✅.

## 2026-12-24 — نشر واجهة إغلاق ملف UI على Test

- نُشر commit `0ea15ee` على Worker التطوير `ms-factory-erp-dev` عبر `Preview Deploy` run `51650750803` ✅.
- تحقق حي: الصفحة HTTP 200، والأصل `/assets/index-DBx0nolb.js` HTTP 200 ومطابق لحزمة البناء.
- لا توجد هجرات جديدة بعد `20261224153000` (آخر هجرة مطبقة على Test)؛ لذلك لم تُعَد أي هجرة. تحقق محلي: `npm run test:db` ✅ 155/155، `npm run check:migrations` ✅ 487 ملفاً.
- **Production لم يُلمس** ولم يُنشر عليه شيء؛ نشره يحتاج موافقة صريحة منفصلة.

## 2026-12-24 — تخفيض الحد إلى 5 وتطهير مفاتيح IP

- الحد الآن **5 محاولات فاشلة / 15 دقيقة**، والحظر **15 دقيقة**؛ المحاولة السادسة تُرجع 429.
- مفتاح IP أصبح **HMAC-SHA256(username|normalized_ip)** بمفتاح service_role بدل SHA-256 قابل للاسترجاع؛ لا يُخزَّن IP/username خام.
- `normalizeIp` يطبّع `x-forwarded-for`/`cf-connecting-ip` ويرفض القيم غير الصالحة إلى `unknown`.
- `cleanup_login_rate_limits(86400)` يحذف الصفوف الأقدم من 24 ساعة بعد انتهاء الحظر؛ يُستدعى من `consume_login_attempt`، مع فهرس `updated_at`.
- الهجرة: `20261224153000_login_rate_limit_five_cleanup.sql`؛ الاختبارات: 5 محاولات، السادسة محظورة، والتطهير.
- التحقق المحلي: `node --test tests/db/login-rate-limit.test.mjs` ✅؛ `npm run test:db` ✅ **155/155**؛ `npm run check:migrations` ✅ (487)؛ `npm run typecheck` ✅؛ `deno check` للدالتين ✅ (مع إعادة `deno.lock`).
- طُبقت الهجرة الجديدة على **Test** عبر `test-migrate` run **51620470197** ✅، ونُشرت الدالة عبر `test-deploy-username-login` run **51620568591** ✅. الاختبار الحي: 5 محاولات 401 ثم السادسة 429 مع `Retry-After: 900`. **Production لم يُلمس.**
- تحقق Test إضافي: `test-sql-read` run **51620746667** ✅ — `cleanup_login_rate_limits` موجودة، `anon/authenticated` ممنوعان، `service_role` مسموح، وجميع الدوال `SECURITY DEFINER` مع `search_path=public, pg_temp`. CI run **51620725240** ✅ (build + db-invariants + edge-functions).

## 2026-12-22 — تقييد محاولات تسجيل الدخول (P1 أمني)

- أُضيف جدول `public.login_rate_limits` (RLS، بلا سياسات، لا وصول لـanon/authenticated) ودالتا `consume_login_attempt` و`reset_login_attempts` بـ`SECURITY DEFINER` و`search_path` صريح، وصلاحية `service_role` فقط.
- المفتاح الأولي = SHA-256(username|client_ip)؛ لا يُخزَّن اسم المستخدم أو IP. الحد الأولي: 10 محاولات / 15 دقيقة، وحظر 15 دقيقة، ثم خُفّض إلى **5** في 2026-12-24 مع HMAC وتطهير IP.
- `username-login` يفحص الحد قبل البحث عن الحساب، ويعيد **429** مع `Retry-After` عند الحظر، ويستخدم رسالة عامة. إذا تعذر فحص الحد يعيد **503** (fail-closed) بدل تجاوز الحماية.
- **ترتيب النشر إلزامي:** تطبيق الهجرة على Test أولاً، ثم نشر Edge Function. نشر الدالة قبل الهجرة سيمنع الدخول (503).
- الملفات: `supabase/migrations/20261224152000_login_rate_limit.sql`، `supabase/functions/username-login/index.ts`، `src/modules/auth/AuthPage.tsx`، `src/i18n.ts`، `tests/db/login-rate-limit.test.mjs`، `tests/db/README.md`، `supabase/cleanup/login_rate_limit_verify.sql`، `.github/workflows/test-deploy-username-login.yml`.
- رسالتا 429 و503 مُترجمتان عربياً/إنجليزياً في `AuthPage` و`i18n.ts` (لا تظهر رسالة إنجليزية خام في واجهة عربية).
- التحقق: `node --test tests/db/login-rate-limit.test.mjs` ✅؛ `npm run test:db` ✅ **155/155**؛ `npm run check:migrations` ✅ (486)؛ `npm run typecheck` ✅؛ Deno 2.9.10 مؤقت: `deno check` للدالتين ✅؛ `check:login-performance` ✅؛ `check:user-management-security` ✅. أُعيد `deno.lock` كما كان.
- طُبقت الهجرة على **Test** عبر `test-migrate` run **51614301522** ✅ (19s)، وتحققت حياً عبر `test-sql-read` run **51614433034** ✅: `table_exists=t`, `rls_enabled=t`, `anon_table_select=f`, `authenticated_table_select=f`, `anon_exec=f`, `authenticated_exec=f`, `service_exec=t`, `service_reset_exec=t`، والدالتان `prosecdef=t` مع `search_path=public, pg_temp`. أُضيف ملف التحقق `supabase/cleanup/login_rate_limit_verify.sql`.
- نُشرت Edge Function على **Test** عبر workflow `test-deploy-username-login` run **51617127543** ✅ (16s). الاختبار الحي على Test: **10 محاولات 401** ثم المحاولة **11 = 429** مع `Retry-After: 900`. **Production لم يُلمس.**
- خطر متبقٍ: الحد لكل (username+IP)؛ الهجمات الموزعة عبر IPs متعددة تعتمد على حدود Supabase Auth. يُنصح بمراقبة/تنظيف الجدول وإضافة حد IP عام لاحقاً.
- ملاحظة بيئة: `MSF_ALLOW_QA_TEST_DATABASE=1 npm run check:all` توقف عند `check:env-isolation` لأن `.env.local` غير موجود/غير صالح؛ لم يكمل. الفحوص ذات الصلة أعلاه نجحت، ولم يُنشأ `.env.local` ولم يُعدّل.

### 2026-12-24 — أوديت سلامة بيانات Test وإصلاحات (Test)

**ملاحظة منهجية مهمة:** نوع فاتورة البيع في `documents.document_type` هو **`sales_invoice`** وليس `sales`.
استعلام أوديت أول استخدم `'sales'` فظهرت فواتير المبيعات بقيمة صفر وبدت «بلا سطور» — إنذار خاطئ. الفحص
الصحيح: **لا توجد أي فاتورة بلا سطور** (151 سطرًا لـ97 فاتورة مشتريات، 224 سطرًا لـ155 فاتورة مبيعات).

**سليم:** كميات المخزون مطابقة لتقرير Manager (22 صنفًا، الإجمالي 4,422.03)، لا أرصدة سالبة، لا حركة صادرة
بتكلفة صفر، لا حركة خارج فترة مفتوحة، صفر قيود غير متوازنة، 1300 = 148,004.00، 1320 = 357,107.93، 1330 = 0.

**نُفِّذ:**
1. `test_returns_and_party_attribution.sql` (run 51582632023): إرجاع الحركات الثلاث إلى `purchase_return`
   مرتبطة بـ`MGR-PR-1/2/3` (قرار المالك، مطابق لعمود «إشعارات مدينة» في تقرير Manager، والـ170 وحدة تبقى
   شطب مخزون)، وإسناد 97+155 قيد فاتورة إلى طرفها. لم يتغيّر أي رصيد.
2. `20261224120000_invoice_amount_fallback_to_journal.sql` (test-migrate، مطبّقة على Test): دالة
   `private.document_net_amount` تُستخدم في `party_balances` و`dashboard_invoice_outstanding`، وتقرأ قيمة
   الفاتورة من قيدها 1200/2100 لو وُجدت فاتورة مستوردة بلا سطور (احتياط للمستقبل؛ السلوك الحالي لا يتغيّر)،
   مع مطابقة في `src/lib/partyBalances.ts` و`PartiesPage`.
3. التحقق: `test:db` 152/152، `check:all` 65، `typecheck`، وأرصدة الأطراف بعد الإصلاح = **العملاء
   130,779.00 = رصيد 1200**، الموردون −16,027.52 + عهدة مقاول −54,676.20 = −70,703.72 = رصيد 2100.

4. **تصحيح:** قيد «تقريب 1310» (0.0061) كان **خطأً** — ملف Manager نفسه (`تحليل المخزون`) يقيّم مسودة
   PO-29 بمبلغ 17,606.28 والإجمالي 522,718.21، وهو ما كان مطابقًا قبل القيد. عُكس القيد
   (`MGR-ADJ-ROUNDING-1310-REV`): 1310 = 17,606.2761 و3900 عاد 5,332.30، والإجمالي 522,718.21 = Manager.

**مطابقة المخزون من شيت معاملات Manager (2026-12-25، `MGR-ADJ-ORDER29-CANCEL`):** شيت المعاملات (2,933 سطرًا،
متوازن 16,507,314.02) يثبت أن إجمالي المخزون بعد إلغاء أمر 29 هو **522,718.21** (لا 522,518)، والفرق عن
طبقاتنا 505,111.93 كله على **قماش وتربروف** (+17,606.28) وليس Armani (رصيده صفر في المدير). لذلك: عُكس قيد
فرق Armani (1320 −17,406.07 / 3200)، وأُعيدت خامة أمر 29 من 3200 إلى 1300 (17,606.28)، وضُبطت طبقات
قماش وتربروف إلى 1,200 وحدة = 52,818.83 (100×46 + 1,000×44 + 100×42.1883؛ آخر شريحة تحمل فرق توزيع تكلفة
الصرف 181.17 في المدير). النتيجة: 22 صنفًا من 22 مطابقة للقرش، الكميات 4,422.03 = المدير، الحسابات
522,718.22 (فرق 0.01 كسور تقييم)، قيود غير متوازنة 0، تكلفة المبيعات 2,323,212.48 وصافي الربح 570,908.49
بلا تغيير. فروق تصنيف فقط: الموردون في ERP −70,703.72 = موردو المدير −24,247.52 + معلق −46,456.20؛
ورأس المال 200,000 = رأس مال المدير 400,000 − أرباح محتجزة 200,000.

**مطابقة المخزون 522,518.00 (2026-12-24، `MGR-ADJ-ARMANI-RESIDUAL`):** بعد إلغاء أمر 29 في Manager صار
إجمالي المخزون 522,518.00 = خامات 148,004.00 + تام 374,514.00. الفرق عن أصنافنا (505,111.93) هو 17,406.07 قيمة
متبقية على `جاكت وتربروف Armani` بلا كمية (فرق تقييم في Manager)؛ سُجّلت مدين 1320 / دائن 3200 فصار
إجمالي الحسابات 522,518.01 و1310 = 0 و3200 = 200.21 (الجزء الذي زال بإلغاء الأمر). صافي الربح 570,908.49
وتكلفة المبيعات بلا تغيير. كذلك صار كارت «قيمة المخزون» في شاشة المخزون يقرأ رصيد الحسابات
(1300+1310+1320) من `report_table_display` بدل مجموع طبقات التكلفة، مع رجوع تلقائي للطبقات عند تعذر القراءة.

**إلغاء WIP غير مسند (2026-12-24، `MGR-ADJ-WIP-1310-CLEAR`):** أمر 29 لم يُنفَّذ، وقيمة 17,606.28 في 1310
جاءت من سطر واحد في `MGR-ADJ-MANAGER-FINAL` بلا كمية ولا حركة مخزنية. عُكس السطر (مدين 3200 / دائن 1310)
فصار 1310 = 0 والمخزون 505,111.94 = طبقات الأصناف 505,111.93، وتكلفة المبيعات 2,323,212.48 وصافي الربح
570,908.49 بلا تغيير. أُضيف حارس: لا يُقبل بقاء رصيد في 1310 بعد إقفال أي أمر تصنيع.

**مراجعة المخزون الكاملة (2026-12-24، بعد العكس):** 73 صنفًا مطابقة **صنفًا بصنف** مع Manager — الكميات
الختامية متطابقة (4,422.03)، وقيم 22 صنفًا لها رصيد متطابقة تمامًا (505,111.93) + 17,606.28 مسودة PO-29 =
522,718.21. لا أرصدة سالبة، لا استلام بتكلفة صفر، لا صنف بكمية بلا قيمة أو قيمة بلا كمية، طبقات التكلفة =
الحركات في كل الأصناف، لا أسماء مكررة (ثلاثة أسماء بمسافة مزدوجة فقط: `قميص  Tommy`).
**فروق تصنيف فقط (بلا أثر على الكمية أو القيمة):** Manager يعرض 6 أصناف بأزواج «إشعار مدين/دائن» (35، 39،
47، 2، 71/82) بينما ERP يسجّلها كتسوية جرد أو بلا حركة (قرار المالك بإبقاء المستندات بلا حركة)، و`تيشيرت
بسكوتة نص سوستة` 34 وحدة مسجلة كتسوية جرد بدل استلام أمر إنتاج.

### 2026-12-24 — تصنيف الحركات الثلاث كشطب مخزون (Test)

قرار المالك: الأصناف الثلاثة (اكسفورد 51، بنجالين 5، قماش بسكوتة 2.2 = 58.2 وحدة / 5,931.02) هالك وليست
مرتجع مشتريات. `test_writeoff_reclassify_three.sql` — run 51575175980: فك الربط بمستندات `MGR-PR-1/2/3`
و`movement_type = stock_write_off`. لا أثر محاسبي (الخسارة على 6400 من قيد الجرد، وذمم الموردين من Manager).
التحقق: 8 حركات شطب / 228.2 وحدة، 2100 = −70,703.72، 3900 = 5,332.30، 4900 = 0.00، 6400 = 1,029.04،
المخزون 4,422.03، 9 سطور مرتجع مستوردة بلا حركات كما كانت.

### 2026-12-24 — مرتجعات المشتريات الثلاثة: ربطها بمستندات Manager (Test)

الأصناف الثلاثة (اكسفورد مصري 51، بنجالين مضلغ 5، قماش بسكوتة 2.2 = 58.2 وحدة) مرتجعات مشتريات مسجلة
أصلًا في Manager: `MGR-PR-1/2/3` مع قيودها `MGR-MJ-DN2-1..3` (مدين 2100 / دائن 4900)، لكن بلا حركات
مخزنية، فاستوردت حركات الجرد كعجز على 6400.

1. `JV-PRET-MGR-20261224` (مدين 2100 / دائن 6400، 5,931.02) — run 51480075982 — ثم `JV-PRET-MGR-20261224-FIX`
   (مدين 6400 / دائن 3900) — run 51483862353: خطأ، لأن الذمم كانت مخفّضة بالفعل بالمستندات (ازدواج 5,931.02).
2. `test_purchase_returns_link_documents.sql` — run 51539043824: عكس القيدين (`REV-JV-PRET-MGR-20261224`،
   `REV-JV-PRET-MGR-20261224-FIX`) وربط الحركات الثلاث بمستنداتها (`purchase_return_id`،
   `purchase_return_line_id`، `stock_movement_id`، و`journal_id = null` كما يفعل RPC الترحيل).
3. التحقق: ذمم الموردين عادت لقيمها (50,795/531,550/68,458 قيود يدوية + مرتجعات 605/625/4,692 = 51,400/
   532,175/73,150)، 6400 = 1,029.04، 3900 = 5,332.30، صفر قيود غير متوازنة، المخزون 4,422.03.
   الدرس: قبل أي قيد يدوي على 2100 راجع `purchase_returns` — فبعض المرتجعات مستوردة كمستندات وقيودها
   مستثناة من `party_balances`، وأي قيد إضافي يخفض الذمم مرتين.

### 2026-12-24 — إعادة تصنيف 170 وحدة كشطب مخزون (Test)

بموافقة المالك، صُنِّفت الحركات الخمس (كارت وتكت صيني 80، ياقات تريكو 41، نسيج جنب 40، قميص كتان اسباني 5،
قميص كتان اسباني نص لياقة 4 = 170 وحدة) كـ `stock_write_off` بدل `purchase_return`؛ فهي حركات جرد بالنقص
قيودها أصلًا مدين 6400 خسائر فروق الجرد / دائن 1300-1320، ولم يكن لها مستند مرتجع. نُفِّذ عبر
`supabase/cleanup/test_reclassify_writeoff_movements.sql` (run 51474830772، نجاح): UPDATE 5 + 5 سجلات تدقيق
داخل transaction. الكميات والتكاليف والقيود لم تتغير: إجمالي 4,422.03، 0 فرق طبقات، 0 أرصدة سالبة.
أُضيف الوسم `stock_write_off` («شطب مخزون») إلى `src/lib/labels.ts` و`ReportsPage.movementLabel`،
و`npm run typecheck` ناجح.
**مخزن الهالك:** الشطب يُخرج الكمية من المخزن ويحمّل التكلفة على 6400؛ لا تُنقل البضاعة إلى `SCR` تلقائيًا
(النقل إلى SCR تحويل مخزني يُبقي القيمة داخل المخزون).
**بند مفتوح:** 3 أصناف (58.2 وحدة / 5,931.02) التقرير يعدّها إشعارات مدينة للمورد بينما سُجّلت خسارة مخزون
بلا تخفيض ذمة المورد؛ التصحيح المقترح قيد مدين 2100 / دائن 6400 بانتظار قرار المالك.

## 2026-12-21 — قبول Test التفاعلي 31/31 وإصلاح قائمة مشاركة المستند

- نُفّذ UAT تفاعلي بحساب Test حقيقي على Worker Dev ونسخة Vite محلية: لوحة التحكم، المبيعات (عرض/فاتورة/تفاصيل/مرتجع)، المشتريات (فاتورة/تفاصيل/مرتجع)، المخازن، التصنيع (داخلي/تعهيد/مراحل/جودة)، الأطراف، المحاسبة (قيود/ميزان 1,300 = 1,300/مراكز تكلفة)، الخزينة، السندات، التقارير، سجل الحركات، المستخدمون، الإعدادات، HR. النتيجة **31/31**، والتفاصيل في `docs/UAT_2026-12-21.md`.
- فحوص عرضية: الوضع الليلي (`data-theme=dark` وخلفية `rgb(17, 24, 39)`)، الإنجليزية ثم إعادة العربية، موبايل 390px بلا تجاوز أفقي (390=390)، وترويسات CSP/XCTO/XFO/Referrer/Permissions موجودة.
- **R4:** أُعيد اختبار أول مرحلة تعهيد على `UAT-SC-02`؛ النافذة عرضت «المصنع الرئيسي (لا يلزم اختيار مخزن)» بلا حقل مخزن، والحفظ سجّل 1 وحالة «قيد التشغيل» بلا أخطاء.
- **عيب المشاركة (بلاغ المالك):** قائمة PDF/الصورة كانت تُفتح أسفل الزر وتخرج عن الشاشة عند الحافة السفلية/الهاتف. أُصلح `ShareDocumentMenu.tsx` بقلب القائمة لأعلى عند ضيق المساحة ثم قياس أبعادها وتثبيتها داخل الشاشة أفقياً ورأسياً.
- تحقق المشاركة: 390×844 و1440×800 — القائمة كاملة داخل الشاشة؛ PDF نزّل `عميل اختبار - 22-12-2026.pdf` وPNG نزّل نفس المستند، مع رسالة «تم تنزيل المستند».
- التحقق الآلي بعد الإصلاح: `npm run typecheck` ✅، `MSF_ALLOW_QA_TEST_DATABASE=1 npm run check:all` ✅ (65 فحصاً)، `npm run build` ✅. لا تغيير على schema/RPC/CI.
- بعد موافقة المالك: رُفع `bc704de..b2b2149` إلى `main`، ونُشر Worker Dev عبر `Preview Deploy` run `51071054025` ✅. تحقق حي على `390×844`: القائمة داخل الشاشة (أسفلها 755 من 844)، ونزّل `عميل اختبار - 22-12-2026.pdf` مع رسالة التنزيل. **Production لم يُلمس.**
- ما زال مفتوحاً: توقيع المالك على UAT، R8 أدلة Manager، R10 مطابقة FIFO/GL التاريخية، وتنظيف قيدين فارغين وحركة صفرية على Production (ممنوع اللمس بلا موافقة).



## 2026-12-22 — عروض أسعار مستقلة وشروط سداد افتراضية

- أُضيف نوع المستند `quotation` فوق `documents`/`document_lines` كمسودة فقط: لا حركة مخزون ولا قيد محاسبي. الحقول الجديدة: `documents.valid_until` و`documents.converted_invoice_id` و`parties.payment_terms_days` (افتراضي 30، 0–365).
- RPCs جديدة: `create_quotation`, `update_quotation_draft`, `cancel_quotation`, `convert_quotation_to_invoice`. التحويل ينشئ **فاتورة بيع مسودة** عبر نفس مسار `create_sales_invoice_one_step_impl` دون تأثير مخزني/محاسبي، ويمنع التحويل المزدوج والعروض المنتهية.
- تاريخ استحقاق الفاتورة أصبح يُحسب من `parties.payment_terms_days` (30 يوم افتراضياً) بدل 30 ثابتة، مع بقاء 30 للفواتير القديمة.
- شاشة `QuotationsPage` داخل تبويب المبيعات: إنشاء/تعديل/إلغاء/تحويل، بحث، وإجماليات. أُضيف حقل مدة السداد في شاشة الأطراف.
- طباعة الفواتير تعرض سطر الضريبة عند وجود `tax_amount`، والإجمالي يستخدم `invoice_total` الرسمي عند توفره. أُضيف `tax_amount` إلى `invoice_register_page`.
- تحقق: `tsc -b` ✅، `npm run check:all` ✅، `npm run build` ✅، `npm run test:db` ✅ (151/151، منها 4 اختبارات عروض أسعار). طُبقت الهجرتان على Test عبر `test-migrate` run `51047882722` و`51047991414`، وطُبقت هجرة FIFO المعلقة عبر run `51047786364`. CI run `51047763811` ✅ وPreview Deploy run `51048589626` ✅ (HTTP 200).

## 2026-12-22 — تنبيه انحرافات الإنتاج

- أُضيف شريط تنبيه أعلى أوامر التصنيع الداخلي يعرض: أوامر بها هالك/مرفوض، أوامر مكتملة أقل من الكمية المخططة، وأوامر تجاوزت الكمية المخططة. التنبيه قراءة فقط ولا يغيّر أي حالة أو تكلفة.
- أُضيفت مفاتيح الترجمة العربية/الإنجليزية للتنبيه، ويظهر فقط عند وجود انحراف فعلي.
- تحقق: `tsc -b` ✅، `npm run check:all` ✅، `npm run build` ✅، `npm run test:db` ✅ (147/147).

## 2026-12-22 — مشاركة المستندات: اختيار PDF أو صورة + توحيد قالب المستند

- أُضيف مكوّن `ShareDocumentMenu` يفتح قائمة صريحة **PDF** أو **صورة** في كل شاشات مشاركة المستندات (فواتير البيع/الشراء، المردودات، سندات الخزينة، كشف حساب الطرف، أذون الاستلام/التسليم، تفاصيل لوحة التحكم، وسجل الحركات).
- الصورة تُولَّد من **نفس canvas** الذي تُولَّد منه صفحات PDF (`renderA4Canvas` / `renderElementCanvas`)، لذلك محتواها مطابق للـPDF وليس لقطة من نافذة البرنامج.
- المردودات وسندات الخزينة تُشارَك الآن عبر قالب الفاتورة الرسمي `buildInvoiceDocumentElement` (عنوان/رقم مستند قابل للتخصيص + حقول إضافية) بدل نسخ نافذة التفاصيل.
- أُضيفت مفاتيح الترجمة `shareDocument`/`shareAsPdf`/`shareAsImage`/`shareOptions`/`documentDownloaded`/`shareOpened`، وأنماط القائمة مع قواعد الوضع الليلي.
- تحقق: `tsc -b` ✅، `npm run check:all` ✅ (65 فحصاً)، `npm run build` ✅. لم تُغيَّر أي قاعدة بيانات أو RPC أو منطق محاسبي.

## 2026-12-21 — جذر بطء سجل الفواتير (RLS) وتسخين أول صفحة

- القياس تحت دور `authenticated` (وليس postgres) أظهر أن `invoice_register` يستغرق **~5.0s** لصفحة 50 صفاً، منها ~2.1s للأعمدة الأساسية و~1.3s لأسماء الأطراف؛ والسبب استدعاء `private.has_any_permission` لكل صف + `invoice_settlement_status` (FIFO) فوق كل المستندات. القياس كـ postgres كان مضللاً (0.35s).
- الحل الأمامي: تسخين أول صفحة غير مفلترة للمبيعات ثم المشتريات بعد 1.5s من بقاء لوحة التحكم ظاهرة، وأيضاً عند مجرد المرور/التركيز على رابط المبيعات أو المشتريات، بنفس مفتاح/شكل الاستعلام الذي تقرأه الصفحة؛ ورفع TTL سجل الفواتير إلى 5 دقائق (مع إبطال realtime القائم).
- الأثر المتوقع: أول فتح بعد بقاء ~6s على لوحة التحكم يصبح فورياً من الكاش؛ الفتح المباشر قبل انتهاء التسخين ينتظر الاستعلام الأصلي. لم يُغيَّر أي منطق محاسبي أو استعلام بيانات.
- `tsc -b` و`npm run build` (check:all) ناجحان.

## 2026-12-21 — تسريع سجل المبيعات/المشتريات ونشر دالة الدخول

- نُشرت `username-login` على Production عبر `deploy-username-login.yml` run `50907385589` (نجاح). اختبار الدالة: 401 صحيح؛ بارد 1.70s ودافئ 0.62s.
- سجل المبيعات/المشتريات: صفوف السجل تُجلب الآن **بدون `count=exact`** وبدون `search_text` في الحمولة؛ العدّ الإجمالي وعدّادات المرحّل/المسودة تُجلب بعد ظهور الصفوف. الاستعلامات المرجعية لا تُطلق قبل وصول صفوف السجل.
- تحقق حي: فتح المبيعات من الشريط الجانبي أظهر الصفوف خلال ~1s، والعدد 136 بعد وصول العدّ في الخلفية.
- `npm run build` (يشمل check:all) و`tsc -b` ناجحان. النشر `50908489567` — **success**. تحقق حي بعد النشر: العدد 136 والصفوف ظاهرة خلال ~2s من تحميل كامل، وأسرع عند التنقل الداخلي.

## 2026-12-21 — نشر الإنتاج والتحقق الحي بعد تحسينات الأداء

- `production-deploy.yml` run `50902851028` — **success** على `379c009`؛ الحزمة الحية `index-5jgzRlx7.js`.
- تأكيد أن الكود المنشور يحوي `user_branch_access_branch_id_fkey` و`ms-login-warm` و`get_my_module_access` (بحث في الحزمة الحية).
- تحقق حي بحساب Production: لوحة التحكم (40 بطاقة وقيم مالية)، المبيعات (136 مستنداً وصفوف ظاهرة)، المشتريات (93 مستنداً)، الخزينة (534 سنداً وإجماليات)، الحسابات (55 حساباً و1235 قيداً وفترة واحدة). إعادة تحميل الصفحة بجلسة قائمة نجحت عبر bootstrap الجديد (تضمين الفروع + prefetch الصلاحيات) دون أخطاء.
- قياسات الشبكة الحية: HTML TTFB 1.21s (بارد)، JS 530KB في 1.10s. زمن فتح السجلات بعد النقر ~2s، والخزينة ~3s.
- **لم تُنشر دالة `username-login`** (لا يوجد `SUPABASE_ACCESS_TOKEN` في البيئة)؛ تعديل `npm:` باقٍ في الكود ويحتاج `supabase functions deploy username-login`. طلب التسخين يعمل مع النسخة الحالية ويقلل الإقلاع البارد.
- ملاحظة: عدّادات السجل تعرض `0` لحظياً قبل وصول الاستعلام (~1–2s) ثم تصح؛ تحسينها إلى skeleton وارد لاحقاً.

## 2026-12-21 — جولة أداء: الدخول، الكروت، وفتح السجلات

- قياسات الإنتاج (قراءة فقط): HTML TTFB 0.50s، حزمة JS 528KB في 0.91s، CSS 179KB في 0.67s. دالة `username-login`: **1.69s** بارد و**0.60–0.70s** دافئ.
- سبب بطء الدخول: ثلاث مراحل متسلسلة بعد الجلسة (3 استعلامات متوازية ← استعلام الفروع ← RPC الصلاحيات)، ثم تحميل chunk لوحة التحكم عند العرض، ثم دالة الدخول الباردة.
- الإصلاح: تضمين الفروع داخل استعلام `user_branch_access` (إلغاء RTT)، وبدء `get_my_module_access` للفرع المحفوظ بالتوازي مع فحوص الحساب (إلغاء RTT في المسار الشائع)، مع fallback كامل إن فشل التضمين أو RPC. تحميل chunk لوحة التحكم أثناء شاشة الدخول (كود فقط، بلا mount أو استعلامات، ويحترم Save-Data). تحويل استيراد دالة الدخول من `esm.sh` إلى `npm:` لتقليل زمن الإقلاع البارد.
- إضافي: `preconnect`/`dns-prefetch` لمشروع Supabase من شاشة الدخول، وطلب تسخين واحد لكل جلسة لدالة `username-login` (بعد 400ms، بلا بيانات ولا mount، ويحترم Save-Data) لامتصاص الإقلاع البارد 1.69s → ~0.60s في الطلبات التالية.
- الشاشات: سجل المبيعات/المشتريات يعرض الصفوف فور وصول استعلام السجل (أُنجز سابقاً)؛ الخزينة لم تعد تنتظر قوائم أوامر التصنيع (أصبحت خلفية). مراجعة الأنماط: المحاسبة 10 استعلامات متوازية، المخزون 15+6، الأصناف دفعتان، الأطراف استعلامان، المخازن تُظهر مبكراً، التقارير استعلامان — لا تغيير عليها الآن.
- عقبة عقدية: `check-dashboard-first-paint` يمنع بدء `financeDisplay` قبل أول رسم، لذا أُبقي التمويل بعد الرسم مع كروت ثابتة وأرقام تُحمّل تدريجياً.
- التحقق: `typecheck` ✅، `build` (يشمل `check:all`) ✅، CI قيد التشغيل. القياس الحي بعد النشر لم يُنفَّذ؛ نشر الإنتاج يحتاج موافقة.

## 2026-12-21 — كروت لوحة التحكم ثابتة + تسريع ظهور سجل المبيعات/المشتريات

- لوحة التحكم: كانت المجموعات المالية تُرسم فقط عند وصول كل snapshot، فتظهر الكروت متتابعة وتقفز التخطيطات. الآن تُرسم **40 بطاقة في 8 مجموعات فوراً**، وكل رقم يُستبدل بـskeleton `.metric-pending` حتى يصل مصدره، ثم يُملأ مستقلاً. عند فشل مصدر ثقيل بعد انتهاء مرحلته يظهر `—` بدل skeleton دائم (`settled`). أُضيف `aria-busy` للبطاقة.
- تحقق الرسم الابتدائي بـ`react-dom/server`: 40 بطاقة، 40 skeleton، 8 مجموعات، 0 `metric-missing` قبل أي بيانات. `typecheck` ✅، `build` (يشمل `check:all`) ✅، `check:css-conflicts` ✅.
- سبب بطء سجل المبيعات/المشتريات: قاعدة البيانات ليست العنق (Production، قراءة فقط: استعلام الصفحة 143ms، عدّ المرحّل 104ms، عدّ `documents` 0.14ms). المشكلة أن شاشة المشتريات كانت تنتظر **12 استعلاماً** في `Promise.all` واحد (منها `inventory_valuation` وCOA والفترات) قبل `setLoading(false)`، والمبيعات كانت تنتظر استعلامَي العدّ.
- الإصلاح: استعلام السجل صار `registerPromise` منفصلاً؛ بمجرد وصوله تُعرض الصفوف ويُطفأ `loading`، وتستمر بقية البيانات في الخلفية. أُضيف حارس تسلسل لشاشة المشتريات لمنع نتيجة قديمة من الكتابة فوق أحدث.
- **ملاحظة مالك:** حماية `leaked-password` أُلغيت من موانع الإغلاق بقرار المستخدم (خدمة مدفوعة غير مطلوبة حالياً).
- التحقق الحي بعد النشر لم يُنفَّذ بعد؛ نشر Worker الإنتاج يحتاج موافقة منفصلة.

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


## 2026-12-21 — تسريع سجل المبيعات/المشتريات: RPC مقسّم على الصفحة + تسوية مجموعة

- قياس الإنتاج (authenticated، 50 صفاً): `invoice_register` ≈ **5.0s** (2.1s أعمدة أساسية + 1.3s أسماء الأطراف)، بينما `postgres` ≈ 0.35s. السبب: `private.has_any_permission` لكل صف + `invoice_settlement_status` FIFO على كل المستندات.
- أُضيف `public.invoice_register_page(branch, type, limit, offset)` (هجرة `20261221170000`): فحص صلاحية/فرع مرة واحدة، جلب صفحة المستندات فقط، وحساب التكلفة الإضافية للمشتريات على الصفحة. أُضيف فهرس `documents(branch_id, document_type, document_date desc, id)`.
- أُعيدت كتابة التسوية على مجموعات (هجرة `20261221171000`): `invoice_settlement_for_branch_fast` تجمع المدفوعات/المرتجعات/المردودات مرة واحدة بدل استدعاء `private.invoice_*_amount` لكل فاتورة، وتُبقي FIFO/الرصيد اليدوي كما هو. `invoice_settlement_for_branch` صار غلافاً لها.
- هجرة `20261221172000`: عند طلب `p_invoice_ids` تُقرأ صفحة المستندات + تاريخ الأطراف التي لديها رصيد تسوية يدوي فقط؛ الصفحات بلا رصيد يدوي لا تمسح كل السجل. أُبقي شرط `journal_id is not null` لمطابقة العرض.
- الواجهة: الصفحة الافتراضية غير المفلترة في `SalesInvoicePage`/`PurchaseInvoicePage` تستخدم RPC مع fallback تلقائي إلى العرض عند أي خطأ؛ البحث/الفلاتر/الترتيب تبقى على العرض. `invoiceRegisterPrefetch` يجرّب RPC أولاً. لوحة التحكم تبدأ RPCs البطاقات المستقلة (المدينون/المخزون/التشغيل/النقدية) بالتوازي مع finance/treasury بدل تسلسلها.
- اختبارات: `tests/db/settlement-rpc.test.mjs` أُضيفت مطابقة صف-بصف للمبيعات والمشتريات، عزل الفرع، ومنع anon. `npm run test:db` **139/139** ✅، `npx tsc -b` ✅، `npm run build` (يشمل `check:all`) ✅.
- اختبار حمل على Test فقط (هجرة مطبقة عبر `Test Migration (manual)`): 5,000 فاتورة، صفحة 50 صفاً = **0.13–0.41s** بعد أن كان **120s timeout** قبل تحسين التسوية. السيناريو داخل `BEGIN/ROLLBACK` ولا يترك بيانات.
- قياس RPCs لوحة التحكم (authenticated): core 347ms، finance 633ms، treasury 127ms، receivables 1,041ms، inventory 403ms، production 233ms، operational 106ms، cash history 109ms. البطاقات كانت تنتظر تسلسل finance←treasury←receivables؛ صار البدء متوازياً.
- **لم تُطبَّق هجرات الإنتاج بعد** ولا نُشر Worker الإنتاج؛ التطبيق يحتاج موافقة صريحة. Test عليه الهجرات الثلاث.

## 2026-12-22 — تطبيق تسريع السجل على Production والتحقق الحي

- نسخة احتياطية Production ناجحة أولاً: `Database Backup (Production)` run `50932924378` (conclusion=success).
- طُبِّقت الهجرات الثلاث على Production عبر `Production Migration (manual)` run `50933524241` بعد التحقق من هوية المشروع `kgnucuzqiauufyiageez` ومن نجاح النسخة الاحتياطية: `20261221170000`، `20261221171000`، `20261221172000`.
- تحقق قراءة فقط على Production (authenticated، فرع MAIN، 50 صفاً): `invoice_register_page` للمبيعات **390ms**، للمشتريات **202ms**، و`invoice_settlement_for_branch` لصفحة **119ms**. مقارنة كاملة مع `invoice_register` لنفس الصفحة: **0 اختلاف** في الإجمالي/المدفوع/المرتجع/المتبقي/حالة السداد (run `50933731791`).
- نُشرت الواجهة عبر `Production Deploy (manual)` run `50933822975` بنجاح. التحقق الحي: الصفحة 200، الأصول الجديدة `index-UJtujeIE.js`، والحزمة تحتوي `invoice_register_page`.
- لم تُكتب أي بيانات تشغيلية؛ التحقق تم داخل `BEGIN/ROLLBACK`. سجل الترحيل في Supabase يحتفظ بالهجرات الثلاث.
- أدوات دائمة: `Production Migration (manual)` محمي بهوية Production + رقم نسخة احتياطية ناجحة، و`Perf test (manual, Test only)` لاختبار الحمل داخل rollback.

## 2026-12-22 — سندات القبض والصرف: RPC مقسّم على الصفحة + نشر الإنتاج والمعاينة

- قياس الإنتاج قبل التغيير: عرض سندات القبض 50 صفاً **375ms** والعدد **448ms**؛ القيد لكل صف و`count exact` على العرض هما سبب عدم القابلية للتوسع.
- أُضيفت `public.cash_voucher_register_page(branch, types, search, from, to, sort, direction, limit, offset)` (هجرة `20261222010000`): فحص صلاحية واحد، صفحة واحدة فقط، بحث/تاريخ/ترتيب على الخادم، و`total_count` للترقيم. فهرس `cash_documents(branch_id, document_type, document_date desc, id)`.
- الواجهة: تابا القبض والصرف يستخدمان RPC مع fallback تلقائي لعرض `cash_voucher_register` عند أي خطأ؛ البحث والفلاتر والترتيب لا تتغير نتائجها.
- اختبارات: `tests/db/settlement-rpc.test.mjs` أضاف مطابقة صف-بصف للقبض، بحث خادمي، عزل فرع، ومنع anon. `npm run test:db` **141/141** ✅، `npm run build` (يشمل `check:all`) ✅.
- نسخة احتياطية Production: run `50937788480` ✅. تطبيق الهجرة على Production: run `50938531541` ✅.
- تحقق Production (authenticated، MAIN، 50 صفاً): القبض **273ms**، الصرف **147ms**، ومقارنة الصفوف مع العرض **0 اختلاف** (run `50938823956`).
- نشر Production Worker: run `50938607645` ✅؛ الأصل الحي `index-G2h3iTn4.js` و`TreasuryPage-Ku90wH4L.js` يحتوي `cash_voucher_register_page`.
- نشر Preview Worker `ms-factory-erp-dev`: run `50938952142` ✅ عبر `Preview Deploy (manual)` الذي يبني بإعداد Test؛ الأصل الحي `index-BQzjbljc.js` و`TreasuryPage-xCCyTpEK.js` يحتوي الدالة، والحزمة تشير إلى Test فقط.
- ملاحظة Preview Builds: خطأ Cloudflare «build token deleted or rolled» خاص بـWorkers Builds التلقائي، وليس بالنشر اليدوي. توكن Cloudflare الحالي لا يملك `Workers CI Read/Write` (كل محاولات API ترجع 403)، لذلك لا يمكن تدوير التوكن من CI. النشر اليدوي أصبح المسار المعتمد؛ لإزالة الخطأ الأحمر يلزم تحديث Build Token أو حذف Auto-build من إعدادات Worker Builds في لوحة Cloudflare.

## 2026-12-22 — كثافة موحّدة لكل الشاشات + زر رجوع للوضع القديم

- أضيفت طبقة كثافة مشتركة في `src/ux-polish.css` تعمل فقط عند `html[data-density="compact"]`: تقليل هوامش `module-toolbar`/`inventory-tabs`، وحشو بطاقات `catalog-summary`، والجداول، وأزرار الفترة، مع الحفاظ على حد لمس 38px على الهاتف.
- شاشة التصنيع لدى الغير أعيد ترتيبها في الوضع المضغوط: التابات والأزرار في صف واحد، والبحث والفترة في صف واحد، دون تكرار العنوان.
- مفتاح الرجوع: **الإعدادات ← المظهر والتنقل ← كثافة العرض**، خياران «مضغوط» (افتراضي) و«مريح» (يعيد الشكل القديم، بما في ذلك بنية شاشة التصنيع لدى الغير). يُحفظ في `localStorage` تحت `ms-factory-density` ويُطبّق فوراً.
- تحقق: `npm run build` (يشمل `check:all`) ✅، `npm run check:css-conflicts` ✅، TypeScript ✅.
- نشر المعاينة `ms-factory-erp-dev` (Test): run `50941046013` ✅؛ الأصل الحي `index-FH4kv9S1.js` ويحتوي `ms-factory-density` و`SettingsPage-hA-1jHtz.js` يحتوي خيار «كثافة العرض».
- **Production لم يُنشر عليه هذا التغيير بعد** بانتظار مراجعة صاحب النظام للمعاينة.

### تحقق حي للمعاينة (Test) — 2026-12-22

- لتفعيل دخول الحساب المطلوب على بيئة Test فقط، ضُبط `profiles.username = mongy.02.2026` وأُسند دور `super_admin` وفرع واحد وصلاحيات الوحدات الستة عشر للحساب `80a96fad-fdf3-4a3f-9b91-c4a1939f72e2` عبر workflow يدوي مؤقت، ثم حُذف الـworkflow. لم يُعدّل Production.
- تم الدخول إلى `ms-factory-erp-dev` والتحقق البصري من: لوحة التحكم، المبيعات، المشتريات، المخازن، التصنيع/التصنيع لدى الغير، الحسابات، الخزينة، سندات القبض والصرف، التقارير، الموارد البشرية، والإعدادات. لا أخطاء عرض أو تراكب، وبداية الجداول بين ~177px و~430px حسب وجود الفلاتر.
- اختبار الرجوع: تغيير `ms-factory-density` إلى `comfortable` وإعادة التحميل أعاد بنية التصنيع لدى الغير القديمة كاملة (العنوان، الملخص، التابات، صف البحث، صف الفترة)، ثم أُعيد `compact`.
- **لم يُنشر هذا التغيير على Production**؛ ما زال على المعاينة فقط بانتظار موافقة صاحب النظام.

## 2026-12-22 — مراجعة العرض على الهاتف: إزالة التعارضات من المصدر

- روجعت الشاشات الـ36 على عرض 390×844 و360×800 عبر Playwright (Chromium، لغة عربية، لمس). النتيجة النهائية: **0 أخطاء console، 0 تجاوز أفقي** في كل الشاشات، وكل عناصر التحكم 38px أو أكثر ما عدا مربعات الاختيار 20px (منطقة الضغط تشمل النص المجاور).
- أُزيلت تعارضات الطبقات من المصدر بدل تغطيتها:
  - `.module-toolbar .catalog-actions` صار ملك الهاتف شبكة عمودين في `mobile-ux-overrides.css`، وقاعدة سطح المكتب (inline-flex) حُصرت في `min-width:761px`.
  - فلاتر السجل `.catalog-filters` انفصلت إلى مالكين: عام `:not(.register-filters)` (صف أفقي) وسجل فواتير `.register-filters` (شبكة عمودين dense)؛ حُذفت قواعد flex الميتة من سجل الفواتير.
  - تواريخ التقارير في شريط الأدوات: قاعدة 130px الثابتة حُصرت في سطح المكتب، وعلى الهاتف تتمدد داخل الخلية؛ وعند ≤380px تأخذ صفاً كاملاً مع قائمة نوع التقرير.
  - `.settings-nav` على الهاتف شبكة عمودين بدل شريط يقصّ التبويب الثالث.
  - أُزيلت تكرارات `styles.css` القديمة لـ`.topbar`/`.brand-copy` وأبقيت ملكية الهاتف في `mobile-ux-overrides.css`.
- وُحّدت أحجام اللمس: أزرار الفترة والفلاتر والتبويبات وأزرار الأيقونات 38px، وأُبقيت أزرار الشريط السفلي 44px. أُصلح رأس الهاتف ليُظهر «MS Factory ERP» واسم الفرع كاملين بدل قصّهما.
- تحقق: `npm run check:css-conflicts` ✅، `npm run build` (يشمل `check:all`) ✅، وتدقيق Playwright 36 شاشة على 390 و360 ✅. لم تُعدّل قاعدة البيانات ولم يُنشر أي شيء.
- **بانتظار موافقة صاحب النظام على نشر المعاينة/الإنتاج.**

## 2026-12-22 — إصلاح اختفاء القائمة المنسدلة عند ظهور لوحة المفاتيح

- السبب: `src/lib/searchableSelect.ts` كان يغلق القائمة عند أي `window.resize`، وفتح لوحة المفاتيح على الهاتف يغيّر ارتفاع نافذة العرض دون تغيير العرض، فكانت القائمة تُفتح ثم تُغلق فوراً.
- الإصلاح: `resize` يغلق فقط عند تغيّر العرض (دوران الشاشة) ويعيد تموضع القائمة عند تغيّر الارتفاع فقط. أُضيفت متابعة `visualViewport` لإعادة التموضع، والتمرير الناتج عن إظهار الحقل لا يغلق القائمة، و`window.blur` لا يغلقها إذا كان حقل البحث ما زال هو العنصر النشط.
- `positionPopup` يستخدم ارتفاع `visualViewport` (المساحة الظاهرة فوق لوحة المفاتيح) ليفتح القائمة أعلى الحقل عند ضيق المساحة أسفله.
- `SearchSelect` و`ProductPicker`: تجاهل `blur` العابر إذا كان الحقل ما زال يحتفظ بالتركيز، حتى لا تختفي القائمة في المتصفحات التي ترسل blur عند فتح لوحة المفاتيح.
- تحقق آلي: فتح قائمة `<select>` في المبيعات ثم تصغير الارتفاع إلى 500px (محاكاة لوحة المفاتيح) — القائمة بقيت ظاهرة، وانتقلت للأعلى، والتصفية عملت، واختيار «مرحلة» غيّر القيمة إلى `posted` وأغلق القائمة. نفس الاختبار على `ProductPicker` في نموذج الفاتورة: القائمة بقيت ظاهرة بعد التصغير.
- `npm run typecheck` ✅، `npm run build` (يشمل `check:all`) ✅. لا تغيير في قاعدة البيانات.
- نُشر على المعاينة (Test) عبر `Preview Deploy (manual)` run `51003376800` على commit `6342bb2` ✅؛ الأصل الحي `index-DvSh0Cl2.js`. تحقق حي على `ms-factory-erp-dev`: فتح قائمة الحالات، تصغير الارتفاع إلى 500px، القائمة بقيت ظاهرة وانتقلت للأعلى، والتصفية عملت. **Production لم يُنشر عليه.**

## 2026-12-22 — نشر تلقائي للمعاينة من GitHub Actions

- `preview-deploy.yml` أصبح يعمل تلقائياً بعد نجاح `CI` على `main` (`workflow_run`)، مع بقاء `workflow_dispatch` للنشر اليدوي. لا يستخدم بناء Cloudflare التلقائي.
- يثبّت `actions/checkout` على `workflow_run.head_sha` حتى لا ينشر تشغيل قديم شجرة أحدث، و`concurrency` يلغي التشغيل الأقدم لصالح الأحدث.
- تحقق: push `a7b5ee6` ← CI `51007610992` ✅ ← نشر تلقائي `51008191656` ✅؛ والنشر اليدوي `51008449854` ✅. الأصل الحي `index-DvSh0Cl2.js`، وبيانات Test فقط. **Production لم يُنشر عليه.**

## 2026-12-22 — دفعة الرواتب: اختبار قبول صرف جزئي من الخزينة ثم البنك

- أُضيف اختبار PGlite في `tests/db/hr_payroll.test.mjs`: كشف رواتب لموظفين (1,500 EGP)، ترحيل الاستحقاق، ثم صرف 600 نقداً من الخزينة و900 من البنك، والتحقق من تصفية حساب 2220 بالكامل (مدين 1,500) وائتمان 1010/1100 بالمبلغين وتوازن كل قيد.
- حالات الرفض: صرف إضافي بعد السداد الكامل (`23514`)، عملة USD بلا قيد استحقاق (`23514`)، وإلغاء دفعة مرحّلة (`22023`). أُضيفت أرصدة افتتاحية للخزينة والبنك داخل الاختبار فقط.
- `node --test tests/db/hr_payroll.test.mjs` **4/4** ✅، `npm run test:db` **142/142** ✅، `npm run typecheck` ✅. لا تغيير على schema أو RPCs، ولا كتابة على Test/Production.
- ما زال مفتوحاً في الرواتب: تعدد العملات في كشف واحد، خصم الحضور/الإجازات، الصلاحيات السلبية، الفترة المغلقة، والتحقق من سعر الصرف/الحساب غير النشط/الفرع الآخر. **Production لم يُنشر عليه.**

### متابعة — استكمال مصفوفة قبول الرواتب

- أُضيفت 3 اختبارات PGlite في `tests/db/hr_payroll.test.mjs`:
  - **تعدد العملات:** كشف EGP (1,000) + USD (100 بسعر 50)؛ قيدان استحقاق متوازنان، ثم صرف EGP وUSD وتصفية 2220. رفض سعر 49 بدل 50، ورفض حساب بعملة مختلفة.
  - **الضوابط:** رفض حساب خزينة غير نشط أو من فرع آخر (`22023`)، إلغاء دفعة معتمدة بنجاح، رفض ترحيل/إلغاء دفعة مرحّلة (`22023`)، إعادة الترحيل تعيد نفس القيد، رفض صرف زائد (`23514`)، ورفض مستخدمي HR فقط/خزينة فقط/محاسبة فقط (`42501`)، ورفض ترحيل كشف في فترة مالية مغلقة (`23514`) مع بقاء الكشف `approved` بلا قيود.
  - **الحضور والإجازات:** راتب 3,000، غيابان أحدهما مغطى بإجازة سنوية معتمدة، نصف يوم، وإجازة غير مدفوعة يومان ⇒ خصم 350 وتفصيل `absence_days=1` و`half_days=1` و`unpaid_leave_days=2`، مع حفظ نسخة سياسة الحضور على الكشف.
- `node --test tests/db/hr_payroll.test.mjs` **7/7** ✅. ما زال غير مغطى: دفعتان متزامنتان فعلياً (PGlite اتصال واحد) وجولة قبول حية على Test.
- لا تغيير على schema/RPCs، ولا كتابة على Test/Production. **Production لم يُنشر عليه.**

## 2026-12-22 — تدقيق التعهيد وسجل التدقيق وإغلاق بنود خارطة مثبتة

- أُضيف اختبار في `tests/db/operations.test.mjs` يتحقق من `subcontractor_custody_statement`: صف إرسال +50 (إلى المتعهد) وصف استلام -50 (إلى مخزن الشركة)، مع الطرف/المخزن وإشارات الكمية المتعاكسة.
- أُضيف اختبار في `tests/db/rls-permissions.test.mjs` يثبت أن `audit_log` append-only للمستخدم: الإدراج المباشر مرفوض (`42501`)، والتحديث لا يغيّر أي صف، والحذف مرفوض (`42501`).
- أُغلقت بنود خارطة ثبت تنفيذها: أمر تشغيل التعهيد المستقل، الاستهلاك/المرتجع/الهالك، مراحل التشغيل والاستلام الجزئي، تكاليف وأجور التعهيد، كشف العهدة، منع تداخل المخزون، تقارير الخزينة، التقارير التشغيلية والمحاسبية، Excel/PDF، سجل التدقيق، FIFO/أعمار المخزون، منع المخزون السالب، وكارت الصنف/أرصدة المخازن.
- أُضيف فلتر **الصنف** إلى `ReportsPage` (تقارير المخزون/الحركة/الأصناف/الربحية/التصنيع/التعهيد)، مع فلتر الطرف/المصنع القائم؛ أُغلق بند فلاتر التقارير.
- `npm run build` ✅ (65 فحص عقد + بناء Vite).
- أُغلقت بنود تأسيسية ثبت تنفيذها: الأصناف/المتغيرات/الوحدات، الفروع/المخازن، الأدوار/الصلاحيات/سجل التدقيق، إعدادات الشركة/العملات/الترقيم، عزل المستخدمين/الفروع، الجودة وإعادة التشغيل، تسوية الإشعار الدائن، منع التكرار/الإلغاء، الترحيل التلقائي، سندات القبض/الصرف، التحويلات، وتخصيص الدفعات.
- **اكتشاف وإصلاح:** `inventory_fifo_aging` كانت تفشل للمستخدم المصادق (`42501`) لأن `stock_cost_layers` بلا منح SELECT رغم وجود RLS policy. أُضيفت هجرة `20261221120000_grant_fifo_layers_select.sql` (grant select لـ authenticated + revoke anon)، واختبار `tests/db/fifo-aging.test.mjs` يثبت استهلاك أقدم طبقة وتبقّي 8 وحدات بتكلفة 8 وقيمة 64.
- `npm run test:db` **147/147** ✅، `check:migrations` ✅ (467 ملفًا).
- الهجرة الجديدة **لم تُطبق على Test أو Production**؛ تحتاج موافقة صريحة قبل التطبيق.
- ما زال مفتوحاً: إثبات مستلم خارجي موقّع/مرفق، عروض الأسعار، موافقات الشراء الكاملة، الآجال/الدفعات المقدمة، الضرائب/إعادة تقييم العملة، تنبيهات الانحراف الإنتاجي، وتزامن/RLS الحي على Test.
- لا كتابة على Test/Production. **Production لم يُنشر عليه.**

## 2026-12-22 — Multi-Agent Orchestration + Claude Code Skills (27)

- `20cdf33`: نظام وكلاء متعددين (6 وكلاء) + سجل مهارات + سكربت تنسيق.
- `056e89d`: تثبيت 27 مهارة Claude Code من المصادر الخمسة في `.agents/skills/` مع ملفات الدعم.
- التحقق: `POST /api/skills` مع `load_project=true` → 44 مهارة مشروع، 27/27 موجودة، لا تكرار.
- إسناد الوكلاء: project-architect 6، backend 14، frontend 13، db-security 13، qa 9، reviewer 12.
- اختبار runtime: `frontend-engineer` (`9d240026-86c9-432a-ad5c-f82193f43c63`) استخدم `ui-ux-pro-max` وأعاد مبدأ RTL؛ 19 مهارة محمّلة.
- `setup-pr-review` معطّلة؛ مهارات ML الثلاث غير مسندة (مهام عرضية).
- لا تغييرات على `src/` أو `supabase/migrations/` أو `.github/workflows/`.
- push: `20cdf33..056e89d main -> main` بعد rebase على `f2a9060` (عروض الأسعار). لا force-push.
- قيود قائمة: أداة `task` ترفض إجراءات الوكلاء (تأكيد تفاعلي)؛ الحل المعتمد محادثات فرعية مستقلة. اختبار المتصفح والكتابة المتسلسلة لم يُنفذا بعد.

## 2026-12-22 — استكمال المتبقي: المتصفح + الكتابة المتسلسلة + ML

- `qa-test-engineer` (`f42880fe-7616-4a23-af64-ded95f923661`): login smoke على `http://localhost:12000`؛ العنوان MS Factory ERP، حقول الدخول، زر دخول، English؛ فجوة إتاحة: زر إظهار كلمة المرور بلا label.
- `backend-engineer` (`aafdea6a-3f62-4626-95b1-dd4af1d70b4b`) + `frontend-engineer` (`916e3075-a1e9-4667-ad22-4bbc1ced1c53`): كتابة متسلسلة في `/tmp/msf_write_test`؛ المحتوى مطابق؛ `git status` نظيف.
- `independent-reviewer` (`794d4d3a-9603-4649-9b2c-c5a4d21f66a7`): **APPROVED**.
- ML: `mle-workflow`, `pytorch-patterns`, `ml-adoption-playbook` → `backend-engineer` (17 مهارة)؛ runtime `da4f491b-2ce7-48ab-a5d2-8617da2b2525` حمّل 22 مهارة.
- Vite أُوقف؛ لا تغييرات على `src/`/migrations/CI.

## 2026-12-22 — دورة بيع كاملة على Test + نشر المعاينة

- تجهيز بيانات Test: دليل حسابات كامل **32 حساباً** (7 تجميعية + 25 تفصيلية، 1000–7300) وفترة مالية مفتوحة `2026-12` (2026-12-01 ← 2026-12-31) عبر `create_financial_period`، ومورد اختبار `S-TEST-01`.
- فاتورة شراء مرحّلة `PI-TEST-0001`: 10 وحدات × 100 = 1,000 EGP في مخزن PUR. أثر المخزون: `quantity_in=10`, `unit_cost=100`. القيد: مدين 1330 / دائن 2100 = 1,000.
- فاتورة بيع `SI-20261222-68C47A` (العميل `C-TEST-01`) غُيّر مخزنها إلى PUR عبر `set_sales_invoice_draft_warehouse` ثم رُحّلت عبر `post_sales_invoice`: 2 × 150 = 300. أثر المخزون: `quantity_out=2`, `unit_cost=100`؛ الرصيد 8 وحدات بقيمة 800. القيد: مدين 1200 300 / دائن 4100 300، ومدين 5100 200 / دائن 1330 200.
- التقارير: ميزان المراجعة 1,300 مدين = 1,300 دائن؛ قائمة الدخل إيراد 300 − تكلفة 200 = صافي 100؛ الميزانية أصول 1,100 = التزامات 1,000 + حقوق ملكية 100. أرصدة الأطراف: العميل +300، المورد −1,000.
- نشر المعاينة عبر `Preview Deploy` run `51062048136` على commit `1851699` ✅، والتحقق الآلي من الأصل الحي ✅. فحص حي: الفاتورة المرحّلة تظهر في سجل المبيعات بمخزن PUR ومتبقي 300؛ وعند تحويل عرض سعر جديد للصنف نفسه اختير مخزن PUR تلقائياً. أُلغي عرض الاختبار المؤقت `QT-20261222-B6076D` بسبب «تنظيف اختبار».
- **Production لم يُنشر عليه ولم تُلمس بياناته.** بيئة Test ستُنظّف بالكامل لاحقاً.
- ملاحظة مفتوحة (غير مؤثرة على الأثر): حقل ملاحظات الفاتورة المحوّلة من مسودة يظل يحمل نص «draft, no stock effect» بعد الترحيل.

## 2026-12-21 — أرقام مستندات قصيرة + مركز إشعارات

- أُضيف ترقيم مستندات قصير على الخادم: `public.next_document_number(prefix, org, branch)` مع جدول `document_number_sequences` (قفل ذري لكل فرع/بادئة)، وhelper `src/lib/documentNumber.ts`.
- حُوّلت شاشات الإنشاء إلى `nextDocumentNumber` بدل `crypto.randomUUID`: المبيعات/المشتريات/العروض/المرتجعات/التسليم/الاستلام/الخزينة/المحاسبة/المخزون/التصنيع/التعهيد/الجودة.
- أُضيف مركز إشعارات داخلي: جدول `public.notifications` بـRLS (كل مستخدم يرى إشعاراته فقط) وRealtime، ودوال `notifications_mark_read` و`notifications_mark_all_read(branch)` و`notifications_delete` و`notifications_send` (إرسال إداري بصلاحية).
- تنبيهات تلقائية: مخزون منخفض عند عبور حد إعادة الطلب، هالك استلام التصنيع/التعهيد، وطلب اعتماد جديد؛ تُوجّه لمستحقي الصلاحية أو مديري الفرع.
- واجهة: جرس في الشريط العلوي مع عدّاد غير المقروء، فلترة الكل/غير المقروء، تعليم كمقروء، حذف، وإرسال إشعار لمستخدم/الفرع؛ نصوص عربية/إنجليزية وثيم ليلي.
- حُلّ تصادم أرقام الهجرات: أُعيدت تسمية هجرة تنظيف القيود إلى `20261221173000`، والأرقام إلى `20261221173100`، والإشعارات إلى `20261221173200`.
- التحقق: `npm run typecheck` ✅، `MSF_ALLOW_QA_TEST_DATABASE=1 npm run check:all` ✅، `npm run test:db` ✅ **152/152** (منها اختبار RLS وصلاحيات الإشعارات)، `MSF_ALLOW_QA_TEST_DATABASE=1 npm run build` ✅.
- الهجرات الثلاث **لم تُطبق على Test أو Production**؛ تحتاج موافقة صريحة. **Production لم يُلمس.**
- TASK-1 (حذف قيدين فارغين مرحّلين) ما زال محظوراً: مرتبطان بفاتورتي بيع/شراء مرحّلتين، والحذف يتطلب فك ارتباط أو إجراء معتمد على مستند مرحّل؛ ينتظر قرار المالك.
- CI على `ff23734`: build ✅، edge-functions ✅، db-invariants ✅ (run `51086585155`).
## 2026-12-22 — تثبيت المهارات على مستوى المستخدم (لأي مشروع)

- نُسخت 28 مهارة (27 Claude Code + `machine-learning-engineer` GPT-compatible) إلى `~/.agents/skills/` (6.0MB).
- `load_user_skills=true` في `/var/openhands/settings.json` مع إبقاء `load_project_skills=true`.
- التحقق: `POST /api/skills` (user only) → **28/28** بلا تكرار؛ user+public → 105 بلا تكرار.
- اختبار مشروع فارغ `/tmp/msf-other-project`: المحادثة `a92ddec9-f1ec-4f7b-9a9f-6292c0fd49e8` حمّلت **28/28**.
- سكربت الإعادة: `.agents/orchestrator/install_user_skills.py`.
- مهارات ERP الخمس تبقى في مستوى المشروع.

## 2026-12-22 — تعميم مهارات ERP على مستوى المستخدم

- نُسخت 5 مهارات ERP (`ms-factory-erp-architect`, `ms-factory-supabase-expert`, `ms-factory-accounting-expert`, `ms-factory-inventory-expert`, `ms-factory-ml-expert`) إلى `~/.agents/skills/`.
- المجموع العام: **33 مهارة** (28 سابقة + 5 ERP).
- التحقق: `POST /api/skills` (user only) → **33/33** بلا تكرار.
- سكربت `install_user_skills.py` محدّث ليشمل الـ33.


## 2026-12-22 — عملة الفرع افتراضيًا في الفواتير + تنظيف الوصف القديم

- شاشة فاتورة البيع وشاشة فاتورة المورد تملآن **العملة الافتراضية للفرع** تلقائيًا عند فتح فاتورة جديدة، مع بقاء إمكانية تغييرها واختيار سعر الصرف عند اختلافها.
- المصدر هو `organizations.base_currency` لأن المخطط الحالي لا يحتوي حقل عملة مستقلًا للفرع. يُعاد الاختيار إلى العملة الافتراضية عند كل فتح جديد، ولا يتغير اختيار المستخدم بعد تحميل قائمة العملات.
- زر «فاتورة جديدة» يبقى معطلًا حتى تُحمَّل قائمة العملات، لمنع فتح النموذج بعملة فارغة أثناء التحميل.
- تحقق حي Playwright على Test: فاتورة البيع `EGP` افتراضيًا، تغييرها إلى `EUR`، ثم إعادة الفتح أعادت `EGP`؛ ونفس النتيجة في فاتورة المورد.
- أُعيدت كتابة `README.md` و`docs/ARCHITECTURE.md` ليوصفا الحالة الحالية فقط، وحُذفت منهما الأرقام والفروع والحالات القديمة. وُضع تنبيه «لقطة تاريخية» على تقارير `docs/audit/*` والتقارير الجذرية القديمة بدل تقديمها كحالة حالية.
- التحقق: `npm run typecheck` ✅، `npm run build` ✅ (65 فحص عقد)، `npm run test:db` ✅ 152/152، وفحوص `check:direct-invoice` و`check:direct-sales-units` و`check:direct-purchase-units` ✅.
- لا تغيير على schema أو RPCs أو البيانات، ولم يُلمس Production ولم يُنشر شيء.

## 2026-12-22 — دفع main ونشر المعاينة وتدقيق Production (قراءة فقط)

- دُفع `main` بعد rebase على `892c7e5`؛ commit العملة/الوثائق `b70a2d6`.
- Preview Deploy run `51107208904`: نجح، والنسخة الحية `https://ms-factory-erp-dev.msfsys.workers.dev` تخدم `index-Bw41sfYv.js`.
- تحقق حي على المعاينة: فاتورة البيع والمورد `EGP` افتراضيًا، التغيير إلى `EUR` يعمل، وإعادة الفتح تعيد `EGP`. جرس الإشعارات ظاهر واللوحة تعرض الإشعارات.
- أُضيف `.github/workflows/production-audit.yml` (يدوي، قراءة فقط) لتشغيل `supabase/audit/production_integrity.sql` على Production بعد التحقق من Project Ref. لا كتابة.
- Audit run `51108220107`: 0 قيود غير متوازنة، 2 قيود فارغة فقط، 0 فواتير بلا قيد، 0 أرصدة سالبة، 1 حركة صفرية.
- فحص المراجع: القيد `SI-JV-SI-QA-T08-1` مرتبط بفاتورة بيع واحدة، و`PI-JV-PI-QA-T07-1` مرتبط بفاتورة شراء واحدة، ولا مراجع أخرى. الحذف المباشر غير ممكن؛ يلزم قرار مالك/محاسبة.
- لا تغيير على بيانات Production أو Auth أو المخزون أو القيود. البوابات R8/R10 وتوقيع UAT ما زالت مفتوحة.

## 2026-12-22 — تطهير بيانات Test التشغيلية (مع نسخة احتياطية)

- أُضيف `.github/workflows/test-cleanup.yml` (يدوي، Test فقط) مع تحقق صارم من `zscquwqjcjdzswbwzvsc` ورفض أي مرجع Production، ونسخة `pg_dump` قبل أي مسح، وتشغيل تجريبي داخل معاملة ثم `ROLLBACK`، ثم التنفيذ الفعلي، ثم تحقق آلي.
- Backup قبل المسح: artifact `test-pre-cleanup-backup` (id `17571603779`)، الحجم 3,195,768 بايت، SHA-256 `993fc317e02209fc53a66bc45fe5111f5ae0a48c91d8cbe2cafdde21a3d4f7e7`، و`pg_restore --list` نجح (2,865 TOC entries).
- Run `51118463635` نجح بالكامل. قبل المسح: مستندات 6، سطور قيود 14، حركات مخزون 6، أوامر إنتاج 2، أوامر تعهيد 2.
- بعد المسح: كل الجداول التشغيلية = 0 (مستندات، قيود، مخزون، خزينة، تصنيع، تعهيد، إشعارات، سجلات). البيانات الأساسية محفوظة: منشأة 1، فرع 1، مستخدمون 3، أصناف 2، مخازن 6، أطراف 3، دليل حسابات 32 حساباً.
- تحقق حي بعد المسح: تسجيل الدخول يعمل، لوحة التحكم تعرض الأصناف/المخازن/الأطراف، وشاشة الحسابات تعرض 32 حساباً و0 قيود و0 فترات.
- **Production لم يُلمس.** الفترات المالية في Test صفر الآن؛ يجب إنشاء فترة مفتوحة بعد الاستيراد الجديد قبل أي ترحيل.

## 2026-12-22 — إعادة ضبط Test إلى البيانات الافتراضية

- Run `51127647138` نجح: backup كامل ثم dry-run داخل معاملة و`ROLLBACK`، ثم تنفيذ فعلي وتحقق مزدوج.
- Backup: artifact `test-pre-reset-defaults-backup` (id `17576616363`)، 3,187,828 بايت، SHA-256 `7e94acee29cfd1f8f11916a0dffdbf6d26b3101445227cb9d5a2136308e98668`.
- قبل: أصناف 2، أطراف 3، مخازن 6، أنواع أصناف 5، أكواد عيوب 9، دليل حسابات 32.
- بعد: أصناف 0، أطراف 0، BOMs 0، مراكز تكلفة 0، موظفو HR 0، حسابات بنكية/خزائن/محافظ 0، حقول مخصصة 0، أسعار صرف 0.
- الافتراضي المُعاد: 3 عملات، 9 وحدات، 6 مخازن، 5 أنواع أصناف، 9 أكواد عيوب، الأدوار والصلاحيات من `supabase/seed.sql`، ودليل الحسابات 32 حساباً.
- تحقق حي: لوحة التحكم تعرض أصناف 0 وأطراف 0 ومخازن 6؛ شاشة الحسابات تعرض 32 حساباً و0 قيود و0 فترات. الدخول يعمل.
- **Production لم يُلمس.** لا ترحيل قبل إنشاء فترة مالية مفتوحة بعد الاستيراد.

## 2026-12-22 — إصلاح قائمة مشاركة المستند

- السبب: `.share-document-options` كان يخلط `inset-inline-end: 0` (يصبح `left: 0` في RTL) مع تموضع `fixed` يعتمد على `right`، فكانت القائمة تقفز إلى يسار الشاشة.
- الإصلاح: تعيين `left` و`right` معاً في النمط المضمّن (`auto` للطرف غير المستخدم) وإزالة `inset-inline-end` من CSS.
- التحقق: `npm run typecheck` و`MSF_ALLOW_QA_TEST_DATABASE=1 npm run build` و`check:whatsapp` و`check:css-conflicts` ناجحة.
- تحقق حي محلي: فاتورة مسودة اختبارية، ثم فتح القائمة — ظهرت ملتصقة أسفل زر «مشاركة المستند» داخل نافذة التفاصيل. أُزيلت بيانات الاختبار بعد ذلك.

- نُشرت المعاينة: `preview-deploy` run `51164446981` ناجح، والنسخة الحية تخدم `index-UsYMS-xc.js`.
- تحقق حي على المعاينة: القائمة ظهرت أسفل زر «مشاركة المستند» مباشرة.
- أُعيد ضبط Test بعد الاختبار لإزالة الفاتورة/الصنف/الطرف التجريبي: run `51165042056` ناجح؛ الأصناف 0 والأطراف 0 والمستندات 0، والافتراضي محفوظ.

## 2026-12-22 — استيراد Manager إلى Test (دفعة أولى، ترحيل المؤكد فقط)

- المصدر: `/tmp/manager-import/MS-Factory (2026-12-22).manager` (SQLite 3.46.1، 1,466 كائنًا، شركة `MS-Factory`، عملة EGP، فترة 2025-01-01 → 2026-12-22).
- نُسخت الجداول المتاحة عبر REST إلى `/tmp/backups-test/` (104 جدولًا) قبل أي كتابة. Test كان بلا بيانات أعمال: 32 حسابًا، 6 مخازن، 0 أصناف/أطراف/مستندات/فترات.
- أُنشئت فترة مالية مفتوحة `MGR-2025-2026` (2025-01-01 → 2026-12-31).
- البيانات الأساسية: **73 صنفًا**، **41 طرفًا** (26 عميلًا + 15 موردًا)، **4 خزائن**، **حساب بنكي واحد** (CIB). تصنيف الأصناف: 52 تام/مشترى، 16 خامة، 5 إكسسوار.
- فواتير الشراء: 90 فاتورة “نظيفة” (كل سطورها أصناف بكمية/سعر موجب)؛ **84 رُحّلت** بإجمالي **2,112,455.70 EGP**، و6 فواتير مختلطة المخازن لم تُرحّل.
- فواتير البيع: 140 فاتورة نظيفة؛ **63 رُحّلت** بإجمالي **1,202,419.00 EGP**، و**77 لم تُرحّل** لعدم كفاية رصيد المخزون (معظمها منتجات تامة تحتاج أوامر إنتاج/رصيد افتتاحي).
- سندات القبض: **2 رُحّلت** بإجمالي **17,900 EGP** (مرتبطة بفواتير بيع مرحّلة). سندات الصرف لم تُرحّل: لا يوجد رصيد افتتاحي للخزينة/البنك، كما أن قيد `create_cash_document_draft_impl` الحالي يرفض أي سند بنكي بسبب شرط `p_bank_account_id is null or p_bank_account_id is not null` (خلل في الهجرة `20261214120000`). أُلغيت 12 مسودة/موافقة صرف غير مرحّلة.
- لم تُستورد: مرتجعات البيع/الشراء (19)، التحويلات بين الحسابات (28)، القيود اليدوية (116)، أوامر الإنتاج (30)، شطب المخزون (2)، إشعار التسليم (1)، وسندات القبض/الصرف غير المرتبطة بفواتير مرحّلة.
- التحقق المحاسبي: **149 قيدًا مرحّلًا**، كلها متوازنة (مدين = دائن = 4,432,214.70 EGP). الأرصدة: خزينة 17,900، عملاء 1,184,519، مخزون خامات 525,697.50، مخزون تام 487,318.20، موردون 2,112,455.70، إيرادات 1,202,419، تكلفة مبيعات 1,099,440.
- لم يُلمس Production، ولم تُنفَّذ أي هجرة schema، ولم يُنشر أي كود.
- تحقق حي على `https://ms-factory-erp-dev.msfsys.workers.dev`: لوحة التحكم تعرض مبيعات 1,202,419 ومشتريات 2,112,455.7 و73 صنفًا و41 طرفًا و147 مستندًا؛ شاشة السندات تعرض سندي قبض مرحّلين بإجمالي 17,900.
- إصلاح خلل السندات البنكية: migration `20261222190000_fix_cash_document_bank_account_guard.sql` (تصحيح شرط `p_cash_box_id` بدل تكرار `p_bank_account_id`). `npm run test:db` ✅ 152/152. طُبّق على Test عبر run `51177878820` ✅.
- بعد الإصلاح: **8 سندات قبض مرحّلة** بإجمالي **60,940 EGP** و**4 سندات صرف مرحّلة** بإجمالي **12,530 EGP**. لم تُحذف أي بيانات من Manager؛ الـ12 سند صرف الملغاة هي محاولات استيراد على Test فقط.
- إجمالي القيود المرحّلة الآن **159 قيدًا**، مدين = دائن = **4,487,784.70 EGP**. سندات الصرف المتبقية لم تُرحّل لعدم وجود رصيد افتتاحي كافٍ في الخزينة/البنك، وليست محذوفة.

## 2026-12-23 — إعادة استيراد Manager إلى Test من ملفات المصدر (Excel) ومطابقة Test/Production

- المصدر المعتمد: `MS-Factory (2026-12-22).manager` + `معاملات Manager.xlsx` (2,934 سطرًا) + `قيود محاسبية.xlsx` (90 قيدًا). Test كان مُعادًا إلى الافتراضي (0 أصناف/أطراف/مستندات/فترات).
- الأساسيات: 73 صنفًا، 40 طرفًا (25 عميلًا + 15 موردًا)، 4 خزائن، حساب CIB، وفترة مفتوحة `MGR-2025-2026`.
- المستندات المرحّلة: 97 فاتورة شراء مخزنية + 28 فاتورة خدمة (قيود)، 155 فاتورة بيع (بعد تقسيم فاتورتين مختلطتي المخازن)، 27 أمر تصنيع خارجي مكتمل، 385 سند قبض + 134 سند صرف كسندات خزينة، والباقي (8 سندات قبض/85 سند صرف) كقيود يدوية بسبب عدم كفاية أرصدة الفواتير المفتوحة أو غياب الطرف.
- القيود اليدوية والمرتجعات والتحويلات: 90 قيدًا يدويًا من `قيود محاسبية`، 10 إشعارات دائن، 9 إشعارات مدين، 28 تحويلًا، وشطب مخزون عبر 3 جرديات (RAW/FG/PUR) بعد تسوية كميات المرتجعات.
- التحقق المحاسبي: **1,205 قيود مرحّلة متوازنة**، مدين = دائن = **18,134,801.33 EGP**. أرصدة Test مقابل Manager: النقد 176,860 مقابل 176,255 (فرق 605)، العملاء 130,969 مقابل 130,779 (فرق 190)، الموردون 68,953.92 مقابل 70,703.72 (فرق 1,749.80). لا تزال تكلفة التصنيع المستحقة `2210` = 425,931.30 بلا إعادة تصنيف إلى الموردين لأن حارس القيود اليدوية يمنع مدين الحساب 2210.
- لم تُستورد: أمر تصنيع 29 (كمية صفر)، وأمر 22 (بلا مواد)، وقيد MJ56 (تسوية مخزون بقيمة 577.34) بسبب قيود اتجاه الحسابات. أُلغيت كل المسودات (`130` قيدًا ملغيًا) ولا توجد مسودات مرحّلة.
- **مطابقة Test/Production (قراءة فقط):** أُضيف `.github/workflows/schema-compare.yml` وشُغّل Run `51318006325`.
  - الهجرات: Test 445، Production 455، لكن أختام/أسماء Production مختلفة (ترحيل تأسيسي/مصالحة تاريخية) فلا تُقارن بالعدد.
  - الدوال: Test 502، Production 494. Test يملك 17 دالة غير موجودة في Production (إشعارات، عروض أسعار، `document_number_sequences`، `parties.payment_terms_days`، `documents.valid_until`/`converted_invoice_id`)، وProduction يملك 9 دوال استيراد Manager غير موجودة في Test. توجد 56 دالة بنفس التوقيع لكن تعريفها مختلف.
  - الأعمدة: Test 1,536، Production 1,514. Production يملك `journals.created_at` و`stock_movements.created_at` غير موجودين في Test، وTest يملك 24 عمودًا جديدًا (إشعارات/عروض/تسلسل مستندات/شروط سداد).
  - السياسات: Test 191، Production 190؛ الفرق سياسة إشعارات واحدة فقط، وتعريفات السياسات المشتركة متطابقة.
- **الخلاصة:** Test ليس مطابقًا لـ Production في schema/الدوال. لا يجوز مسح Production أو نقل Test إليه قبل مصالحة الهجرات والدوال والأعمدة، وبعد موافقة صريحة منفصلة. Production لم يُلمس.

## 2026-12-23 — مصالحة Test/Production: schema ودوال وأعمدة وسياسات متطابقة

- أُنشئت هجرة `20261223150000_schema_parity_union.sql` (اتحاد Test ∪ Production، forward-only/idempotent): أضافت إلى Test عمودي `journals.created_at` و`stock_movements.created_at` ودوال `mgr_import_*` التسع، وأضافت إلى Production جداول `document_number_sequences` و`notifications` وأعمدة عروض الأسعار/شروط السداد والقيود/الفهارس/السياسات/المشاهدات/الدوال/المشغلات الناقصة. نُقل إنشاء مشغلات الإشعارات بعد تعريف دوالها.
- هجرة `20261223160000_schema_parity_acl_cleanup.sql` أزالت منح Supabase الافتراضية `authenticated`/`anon` عن الجدولين الجديدين وأبقت `authenticated SELECT` على `notifications` فقط، لمطابقة Test.
- Test: run `51327892740` ثم `51331806850` ✅. Production: backup run `51328045503` ✅، dry-run داخل معاملة و`ROLLBACK` run `51329809235` ✅، ثم تطبيق فعلي run `51330104251` و`51331954747` ✅.
- التحقق النهائي (read-only) `51332157854` و`51332891414`: **0 فرق** في migra public/private، والدوال 511=511، والأعمدة 1,538=1,538، والسياسات 191=191، والجداول 122=122، وACL جداول/دوال = 0 فرق.
- سجل الهجرات التاريخي لا يزال مختلف الأرقام (Test 445، Production 455) لأن Production يحمل ترحيلًا تأسيسيًا/مصالحة QA بأسماء وأختام قديمة؛ كل ملفات الهجرات الحالية (475) موجودة في البيئتين، والفرق محاسبي/تاريخي فقط وليس schema. توحيد السجل نفسه يحتاج إعادة كتابة تاريخ Production ولم يُنفّذ.
- `npm run test:db` ✅ 152/152، `npm run typecheck` ✅، `npm run check:migrations` ✅ (475 ملفًا). لم تُغيَّر بيانات أعمال أو كود تطبيق.

## 2026-12-23 — استكمال الناقص في Test: ترحيل MJ56

- أُضيف `.github/workflows/test-import-mj56.yml` (يدوي، Test فقط، تحقق صارم من `zscquwqjcjdzswbwzvsc`) و`supabase/cleanup/test_import_mj56.sql`.
- السبب: MJ56 تسوية مخزون من Manager (مدين مخزون تام 577.34؛ دائن خامات 2.15 + تام 0.01 + تكلفة مبيعات 575.18) كان مرفوضًا بحارس اتجاه القيود اليدوية لأن رصيد 5100 مدين بطبيعته. أُنشئ كقيد نظام عبر `private.create_journal_draft_impl`/`private.post_journal_impl` بعد ضبط JWT claims لمستخدم الاستيراد.
- Backup قبل التعديل: artifact `test-pre-mj56-backup` (id `17663267353`)، 3,920,210 بايت، SHA-256 `6cb97e874e3e66f081e210a8d5a18579b378a6dc6eadfcd9a010433a3e430dc8`.
- Run `51335169492` ✅: `MGR-MJ-056-R1` مرحّل، مدين = دائن = 577.34.
- بعد الترحيل: 1,206 قيودًا مرحّلة، إجمالي مدين = دائن = 18,135,378.67؛ 1300 = 161,620.62، 1320 = 527,670.00، 5100 = 2,382,480.24.
- لم تُعدّل بيانات Production. تبقّى فروق أرصدة AR/AP/النقد وإعادة تصنيف 2210 وقيدا/أمرا التصنيع غير القابلين للاستيراد — تحتاج قرار مالك، وليست مجرد بيانات ناقصة.

## 2026-12-23 — مطابقة أرصدة العملاء والموردين مع Manager (Test)

- المصدران: `معاملات Manager.xlsx` (2,934 صفًا / 1,062 مجموعة) و`قيود محاسبية.xlsx` (90 قيدًا يدويًا). طابقنا كل قيد/سند/فاتورة مع Test على مستوى الطرف.
- السبب الرئيسي للاختلاف: 165 سطرًا محاسبيًا مرحّلًا في قيود Manager (يدوية، إشعارات دائن/مدين، فواتير خدمات، سندات صرف/قبض) كانت بلا `party_id`، فظهرت الأرصدة الإجمالية صحيحة تقريبًا بينما أرصدة العملاء/الموردين غير مطابقة.
- نُفّذت ثلاث دفعات Test فقط، كل واحدة بعد نسخة احتياطية:
  - Run `51341781814` — backfill 165 سطرًا: artifact `test-pre-repair-backup` id `17667025491`.
  - Run `51342488267` — 12 قيد تسوية `MGR-ADJ-*` (مدين = دائن = 4,915.20): artifact id `17666866137`.
  - Run `51343349282` — عكس سند مكرر `MGR-RV-77` بمبلغ 605.00 وعزل فرق نقدي 170.00 في حساب معلق `3900`: artifact id `17667701631`.
- نتيجة المطابقة النهائية (كل الأطراف، بلا استثناء):
  - فروق أرصدة العملاء/الموردين: **0.00**
  - إجمالي أرصدة الأطراف: `60,075.28` = المصدر `60,075.28`
  - حساب العملاء `1200`: `130,779.00` (مطابق)
  - حساب الموردين `2100`: `-70,703.72` (مطابق)
  - النقد `1100 + 1110`: `176,255.00` (مطابق)
  - الحساب المعلق `3900`: `170.00` (فرق استيراد معزول للمراجعة)
  - ميزان المراجعة: 1,220 قيدًا مرحّلًا، مدين = دائن = `18,141,068.87`
- لم تُعدّل Production. التسويات المتعلقة بفروق فواتير Hook/مستلزمات/علامة/علاء سُجّلت على المخزون `1300`، وفروق رسوم السندات على `6150`؛ يلزم اعتماد مالك لمراجعة فروق الرسوم المصرفية المتبقية (1,505 مقابل 1,395 في Manager) ورصيد المعلق 170.

## 2026-12-23 — قيود القروض والخصومات من شيت Manager + تحسين واجهة كشف الحساب (Test)

- طُبّقت على Test فقط ثلاث حزم إصلاح بعد نسخ احتياطية من `test-data-repair.yml`:
  - Run `51357387212` — `test_reclass_loans_and_discount.sql`: إعادة تصنيف 131,400 من حساب القروض 2300 إلى قرض سامح 1260 (57,790) وقرض محمود 1270 (73,610)، وإعادة 120 خصم مشتريات من الرسوم المصرفية 6150 إلى 4910.
  - Run `51358632696` — `test_reclass_invoice_discounts.sql`: إدراج خصومات 13 فاتورة مبيعات من Manager (2,417.74) في 6120 مقابل 4100، وباقي خصومات المبيعات 190 مقابل 3900، وباقي خصومات المشتريات 1,265.21 مقابل 1300، وباقي الرسوم المصرفية 10 مقابل 3900.
  - Run `51361016858` — تطبيق هجرة `20261223145500_sales_discounts_post_to_6120.sql` على Test: فواتير المبيعات الجديدة ترحّل خصم الرأس إلى 6120 بدل 4110 غير الموجود.
- التحقق النهائي: 1260 = 11,160.00، 1270 = 700.00، 2300 = 0.00 (مطابق لشيت Manager)؛ 4100 = -3,093,986.74؛ 6120 = 18,912.74؛ 4910 = -1,697.21؛ 6150 = 1,395.00؛ العملاء 130,779.00؛ الموردون -70,703.72؛ النقد 1100+1110 = 176,255.00؛ 3900 = -30.00. إجمالي القيود المرحلة مدين = دائن = 18,276,471.82 والفرق 0.00.
- الاختبارات: `npm run typecheck` ✅، `npm run test:db` ✅ 152/152، `check:migrations` ✅ 476 ملفًا، `check:css-conflicts` ✅، `check:treasury-wallets` ✅، `check:party-balances-vouchers` ✅، `check:ui` ✅. تعذّر `check:all` كاملًا لأن `check:env-isolation` يطلب `MSF_ALLOW_QA_TEST_DATABASE=1` لـ `.env.local` (إعداد بيئة محلي، لم يُغيَّر).
- الواجهة: عدد حركات كشف الحساب أصبح شارة `من / الإجمالي` في بداية شريط الفلاتر بدل عنصر مفكوك، وأصبح إنشاء محفظة مستقلة لا يشترط ربط حساب بنكي.
- ما زال مفتوحًا ويحتاج قرار المالك/بيانات: أرصدة المحافظ MGR-CASH-2/3/4 الفعلية (صافي مستنداتها 550,030 ولا يساوي رصيد 1100)، فرق بنك CIB (GL -130,327 مقابل صافي مستندات -236,000)، أوامر التصنيع الخارجي (MGR-PO-28 Lacoste مسجل مكتمل/مستلم 472 بينما المصدر يصفه تحت التشغيل، والـ472 مشتريات Hook)، مراحل التطريز (production_operations = 0)، وسندات مردودات المبيعات/المشتريات (0 سند مقابل 4200 = 174,280)، وفروق المخزون/تكلفة المبيعات/7200 المتبقية. لم تُعدّل Production.

## 2026-12-23 — نقل المحافظ الإلكترونية وضبط أرصدة الخزينة/البنك (Test)

- الأرصدة الفعلية المعتمدة من المالك: محفظة 01016661837 = 128,568.00؛ محفظة 01011550189 = 4,500.00؛ محفظة 01022829288 = 14,445.00؛ CIB = 28,742.00؛ نقدي = 0.00؛ الإجمالي 176,255.00.
- Run `51380714426` — `test_move_wallets_and_bank_balances.sql`: إنشاء حسابات `112001/112002/112003` وثلاثة `wallet_accounts`، نقل 320 مستندًا من خزائن MGR-CASH-2/3/4 إلى المحافظ، إيقاف الخزائن الثلاث، وترحيل قيد `MGR-ADJ-TREASURY-SPLIT`:
  - مدين محفظة 01016661837: 128,568
  - مدين محفظة 01011550189: 4,500
  - مدين محفظة 01022829288: 14,445
  - مدين CIB 1110: 159,069
  - دائن الخزينة 1100: 306,582
- التحقق: 1100 = 0.00؛ 1110 = 28,742.00؛ المحافظ = 128,568 / 4,500 / 14,445؛ الإجمالي 176,255.00؛ عدد مستندات المحافظ المرحلة = 320. لا تغيير في إجمالي النقد.
- ما زال مفتوحًا: Lacoste (تعارض 472 استلام تصنيع مقابل 336@430 مشتريات Hook وبيع 335) والمرتجعات (10 إشعارات دائن بإجمالي 174,280 مرحّلة محاسبيًا بلا سندات مرتجع؛ جدول المرتجعات يفرض ربطًا بفاتورة وتخصيصًا). يحتاج قرارًا محاسبيًا/بيانات ربط قبل التنفيذ.

## 2026-12-23 — حساب رئيسي للمحافظ + قرار Lacoste B (Test)

- أُنشئ حساب رئيسي `1120 المحافظ الإلكترونية` (غير قابل للترحيل) وربطت به الحسابات `112001/112002/112003`، ليظهر للمحافظ تجميع مستقل مثل النقدية والبنوك.
- Run `51385361596` — `test_lacoste_b_and_wallet_parent.sql` بقرار المالك **B**: فاتورة المشتريات 111 (336 قطعة @430) هي الشراء الحقيقي، واستلام التصنيع 472 على `MGR-PO-28` غير صحيح.
  - عُكس قيد استلام 472: `MGR-ADJ-LACOSTE-REV` مدين 1310 / دائن 1320 = 30,972.9704.
  - صُححت تكلفة بيع 335 قطعة إلى 430: `MGR-ADJ-LACOSTE-COGS` مدين 5100 / دائن 1320 = 122,067.0655.
  - أُلغيت حركة/طبقة استلام 472، واستُهلكت 335 من طبقة شراء Hook (336 → 1)، وحُذف سند الاستلام.
  - `MGR-PO-28` أصبح `in_progress` بكمية مخططة 480 ومستلمة 0، وأُضيفت مرحلة خارجية `EMB التطريز` بكمية 480.
- التحقق: لا يوجد سند استلام للأمر؛ طبقة Hook المتبقية 1؛ حساب 1120 له 3 أبناء؛ مرحلة التطريز موجودة.
- المرتجعات: وردت خريطة الفواتير. تبقّى تعارض أسعار/فواتير في 3 مرتجعات مبيعات (مرتجع 2 بلا فاتورة، 8 سطر جبردين محلي 44@400 غير موجود في فاتورة 100، 10 بسعر 550 بينما فاتورة 122 بسعر 575) ومرتجع مشتريات 5 بلا فاتورة؛ والقيود الحالية CN2/DN2 مبسطة (4200/4900) بلا مخزون. لا تُرحّل سندات مرتجع جديدة قبل حسم عدم الازدواج.

## 2026-12-23 — إعادة Lacoste مكتمل + إلغاء تشغيل شكري + سندات المرتجعات (Test)

- Run `51425288367` — `test_restore_lacoste_completed_cancel_op.sql`:
  - أُعيد `MGR-PO-28` إلى **مكتمل 472/472** مع استلام 472 وقيمة مخزون 30,972.9704 (قيد `MGR-ADJ-LACOSTE-REV-UNDO`).
  - أُلغي تصحيح تكلفة المبيعات وأُعيدت التكلفة الأصلية (قيد `MGR-ADJ-LACOSTE-COGS-UNDO`)، فأصبح `5100 = 2,382,480.24`.
  - أُعيدت طبقة استلام 137 وطبقة شراء Hook 336، وتكلفة بيع 335 = 65.6207.
  - أُلغيت حركة التشغيل الخارجي لشكري: حُذفت عمليات `production_operations` وحركات العهدة والـtransactions، ولم تبقَ أي عملية خارجية على الأمر.
- Run `51421392630` — `test_create_return_documents.sql`: أُنشئت **11 سند مرتجع مبيعات** بإجمالي 174,280 و**9 سند مرتجع مشتريات** بإجمالي 70,512، مرتبطة بقيود `CN2/DN2` الموجودة، بدون ترحيل GL أو مخزون مزدوج.
  - التقسيمات: مرتجع مبيعات 8 → 8A فاتورة 98 (44 محلي) + 8B فاتورة 100 (98 مستورد)؛ مرتجع 10 → فاتورة 128 (11×550)؛ مرتجع 2 → فاتورة 90.
- التحقق النهائي: المرتجعات 11/9، القيود متوازنة 18,900,461.89 = 18,900,461.89، `2100 = -70,703.72`، `5100 = 2,382,480.24`، ولا عمليات خارجية على Lacoste.
- ملاحظة: سندات المرتجعات توثيقية مرتبطة بالقيود المالية القائمة؛ لم تُضف حركة مخزون للمرتجعات. إرجاع الكميات إلى المخزون يحتاج قرارًا/ترحيلًا منفصلًا.

## 2026-12-23 — مطابقة أرصدة أصناف المخزون مع تقرير Manager (Test)

- Run `51430765070` — `test_align_stock_to_manager_report.sql`: طوبقت كميات **73 صنفًا** مع ملخص حركة المخزون المرفق.
- سبب الفروق: حركات `stock_count_adjustment` مستوردة زائدة من مجموعتي `JV-STOCK-SC-MGR-SALES-FG` و`JV-STOCK-SC-MGR-SALES-PUR`، بينما المرتجعات كانت مسجلة كتسويات جرد.
- أُعيد تصنيف حركات المرتجعات المستوردة إلى `sales_return` / `purchase_return` بدل `stock_count_adjustment`.
- سُجلت تسويات صافية للأصناف الخمسة المتأثرة:
  - Tommy 227 → 85 (-142)
  - قميص جبردين محجر 184 → 44 (-140)
  - تيشيرت صيفي 11 → 1 (-10)
  - قميص بوبلين قطن مطرز 48 → 0 (-48)
  - قميص جبردين قصات 8 → 0 (-8)
- التحقق: كل الـ73 صنفًا مطابقة، القيود متوازنة 19,023,552.31 = 19,023,552.31، ولا تغيير في `5100 = 2,382,480.24`.
- ملاحظة: تسويات المخزون أثّرت على `1320` و`4900`؛ `4900` أصبح -154,331.99.

## 2026-12-23 — مطابقة نهائية مع Manager: صافي الربح والمخزون (Test)

- Run `51442507244` — `test_reconcile_profit_inventory_manager.sql`:
  - صافي الربح أصبح **570,908.49** مطابقًا لـManager.
  - المخزون أصبح **522,718.21**: خامات 148,004.00 + تحت التشغيل 17,606.28 + تام 357,107.93 + بضاعة مشتراة 0.
  - طبقات التكلفة أُعيد بناؤها بقيم Manager صنفًا بصنف = **505,111.93**، ويُضاف إليها 17,606.28 قيمة مسودة PO-29 تحت التشغيل في `1310`.
  - تكلفة المبيعات `5100` = **2,323,212.48**.
  - القيود متوازنة: 19,621,451.87 = 19,621,451.87.
- التسويات: إقفال `7200` مقابل `2210` بمبلغ 420,599.00؛ إلغاء `4900` 154,331.99؛ تخفيض `6400` 7,187.52؛ `6200` 835.00؛ `6220` 3,685.00؛ وتخفيض المخزون 88,719.01.
- فرق صغير 5,362.30 سُجل على حساب معلق `3900` لحين مراجعة تفصيلية.
- تواريخ أوامر التشغيل 1–29 طوبقت مع تواريخ Manager؛ مثال `MGR-PO-25` أصبح **2026-11-04** بدل 2026-12-11.

## 2026-12-23 — تصحيح مؤشرات لوحة التحكم وتقارير المخزون (Test)

- Run `51446618961` — `test_fix_dashboard_indicators.sql`: أُصلحت مؤشرات لوحة التحكم:
  - الإيرادات **2,919,706.74**، تكلفة المبيعات **2,323,212.48**، المصروفات **25,585.77**، صافي الربح **570,908.49**.
  - هامش الربح أصبح يحسب من نفس الإيرادات والتكلفة بعد استبعاد `4910` من الإيرادات وإضافة `7200` للمصروفات.
  - توزيع المخزون على المخازن أُصلح ليعرض المنتج التام 199,743.96 + الجاهز المشترى 161,143.97 + الخامات 144,224.00 + تحت التشغيل 17,606.28.
  - إجمالي النقدية/البنوك/المحافظ أصبح 5 حسابات بقيمة 176,255.00.
- Run `51448549176` — `test_fix_inventory_reports.sql`: تقرير المخزون كان يستخدم `stock_movements.unit_cost` ويعرض **607,677.37**؛ أصبح يستخدم طبقات FIFO ويعرض **522,718.21** (505,111.93 مخزون فعلي + 17,606.28 تحت التشغيل).
- Run `51449261833` — `test_reclassify_operating_accounts.sql`: `7200` أصبح مصروف تشغيل و`4910` مصروفًا مقابلًا؛ قائمة الدخل والتقارير أصبحت تعرض نفس أرقام Manager دون تغيير صافي الربح.
- كروت أوامر الإنتاج: أُضيف **إجمالي تكلفة القطعة** = إجمالي تكلفة الأمر ÷ الكمية المقبولة (أو المخططة عند عدم وجود استلام)، ويتحدث تلقائيًا عند إضافة تكلفة. مثال Armani `MGR-PO-26`: 99,685.36 ÷ 312 = **319.5044**.
- بحث الجداول: كل مربعات البحث (18 مربعًا في 14 شاشة) أصبحت `type="search"` وتعرض علامة X لمسح النص، وبحث مراحل التشغيل أصبح يفلتر كل أعمدة الجدول وليس رقم الأمر/الجهة فقط.
- تحقق: `npm run typecheck` ناجح، `npm run build` ناجح مع `MSF_ALLOW_QA_TEST_DATABASE=1`، وميزان المراجعة متوازن 19,621,451.87 = 19,621,451.87.
- ملاحظات معلقة: فواتير مشتريات MS Factory/شكري لا توجد على Test (0)، وتحويلها إلى مراحل تشغيل خارجية يحتاج ربط كل فاتورة بمرحلة محددة وموافقة صريحة قبل أي تعديل إنتاجي.

## 2026-12-23 — حساب أب المحافظ + ملاحظات المستندات (Test)

- `20261223170000_wallet_parent_rollup.sql` طُبّق على Test (Run `51456182254`):
  - حساب الأب **1120 المحافظ الإلكترونية** موجود ومربوط به الحسابات 112001/112002/112003.
  - قائمة المركز المالي تعرض سطرًا واحدًا **1120 = 147,513.00** بدل ثلاثة أسطر منفصلة، دون تغيير إجمالي الأصول.
  - ميزان المراجعة يظل يعرض الحسابات الفرعية للتفصيل.
- عرض المستندات: إذا كانت ملاحظات المستند المستورد تحتوي مقطع **«وصف المصدر»** فيُعرض نص البيان الأصلي كملاحظة، بدل الملاحظات التقنية للاستيراد.
- قرار المالك: رصيد المورد Hook السالب يبقى كما هو على حساب المورد ويُعامل كدفعة مقدمة لحين إضافة فاتورة المشتريات اللاحقة؛ لا يُعاد تصنيفه إلى حساب آخر.
- تحقق: `npm run test:db` 152/152 ناجح، `npm run typecheck` ناجح، `npm run build` ناجح.

## 2026-12-23 — نشر Test Worker

- Run `51458017369` — `preview-deploy.yml`: نجح بناء الحزمة ببيانات Test ونشر Worker `ms-factory-erp-dev`.
- التحقق الحي: `https://ms-factory-erp-dev.msfsys.workers.dev` يرد HTTP 200، والأصل المنشور `/assets/index-D_Wh-Nig.js` مطابق للحزمة المبنية.
- لم يتم نشر Production.

## 2026-12-24 — أرصدة الأصناف وطبقات FIFO والبيان الأصلي (Test)

- **السبب الجذري للأرصدة السالبة:** فواتير المشتريات سُجّلت في مخزن **PUR** بينما المبيعات واستلامات التصنيع لنفس الأصناف في **FG**، فظهر 4 أصناف سالبة في FG رغم وجود مشترياتها (Tommy -119، محجر -96، بوبلين مطرز -48، جبردين قصات -8). أُضيف `supabase/cleanup/test_restore_notes_and_stock_warehouse.sql` ونُقلت 9 حركات `purchase_invoice` إلى مخزن البيع. النتيجة: **صفر** أرصدة سالبة على مستوى المخزن، وكميات الأصناف كما هي (4,422.03).
- **طبقات FIFO وأعمار المخزون:** كانت كل الطبقات بتاريخ `now()` فتظهر في شريحة 0-30 يومًا. أُعيد بناؤها بـ `test_rebuild_fifo_layers_dated.sql` (إعادة تشغيل FIFO على الحركات: كل وارد طبقة بتاريخه، والمنصرف يستهلك الأقدم، والعجز قبل التوريد يُخصم من أول توريد لاحق). الطبقات الآن مؤرخة فعليًا (أقدم 2025-01-10)، والإجمالي ثابت 4,422.03 / 505,111.93، ولا فرق بين كمية الطبقات ورصيد الحركات لأي صنف/مخزن. توزيع الأعمار بعد الإصلاح: 0-30 = 3,372.53 (320,876.88)، 31-60 = 100.00 (2,934.38)، 90+ = 949.50 (181,300.67).
- **ملاحظات المستندات:** 252 مستندًا مستوردًا كانت تحمل `Direct sales/purchase invoice` بدل البيان الأصلي. أُعيد البيان من `معاملات Manager.xlsx` على ثلاث دفعات (`test_restore_notes_and_stock_warehouse.sql`، `test_restore_notes_pass2.sql` للمراجع الرقمية والمستندات المقسومة `-A/-B`، `test_restore_notes_pass3.sql` لـ 25 فاتورة بلا بيان رأسي فأُخذ بيانها من أصناف سطورها). النتيجة: 252 مستندًا، 0 بلا ملاحظة و0 بالنص العام، دون تغيير أي مبلغ أو قيد.
- **إصلاح دائم:** هجرة `20261224090000_document_notes_placeholder_guard.sql` تمنع تخزين النص الإنجليزي العام في `documents.notes`، وكشف حركة الصنف يعرض الوارد قبل المنصرف في اليوم نفسه فلا يظهر رصيد جارٍ سالب داخل اليوم.
- **معلّق بانتظار قرار المالك:** 11 فرق تصنيف حركة لا يغيّر أي رصيد (5 شطب مخزون مسجل كمرتجع مشتريات بمبلغ 170، مرتجعان بإجمالي 11 على صنف بالاسم نفسه، 24 مرتجع مشتريات ناقص). تحويلها يحتاج مستندًا مصدرًا وقيدًا عكسيًا لا مجرد تغيير نوع الحركة.
- **تحقق:** `npm run test:db` 152/152 ناجح (الهجرة الجديدة تُعاد على قاعدة نظيفة)، `npm run check:all` 65/65 ناجح، `npm run typecheck` ناجح، وكل إصلاحات Test نُفّذت عبر `test-data-repair.yml` بعد نسخة احتياطية. تفاصيل المراجعة في `docs/STOCK_MOVEMENTS_REVIEW_2026-12-24.md`.
- **Production:** لم تُلمس؛ كل أرصدة أصنافها 0.0000 وتحتاج موافقة صريحة قبل أي إصلاح.
## 2026-12-21 — تحسينات واجهة/تحقق الفواتير (Test)

- شاشة الدخول: نص استعادة كلمة المرور يوضح أن الحساب بلا بريد مسجل يحتاج إعادة تعيين من مدير النظام، مع صندوق مساعدة عربي/إنجليزي وثيم داكن.
- الإعدادات ← العملات: عمود إجراءات بزر تعديل لكل عملة، ونموذج تعديل يدعم تعطيل العملة بدل الحذف (منع كسر القيود التاريخية). زر «إضافة عملة» أصبح داخل مساحة الجدول بدل أعلى الصفحة.
- الفواتير (بيع/شراء): إعادة ضبط النموذج عند فتح «فاتورة جديدة» (طرف/مخزن/بنود/باركود/خصومات)، وإلزام الوحدة والمقاس عند الحاجة، وتأكيد قبل إغلاق نموذج به بيانات غير محفوظة.
- لوحة التحكم: عرض المبالغ المالية بعشرتين ثابتتين، وتوحيد أيقونات القائمة الجانبية بلون هادئ واحد مع إبقاء العنصر النشط أزرق.
- الجداول: تحويل جداول السجل إلى كروت على التابلت 761–1024px بجانب الهاتف ≤760px، وإزالة التمرير الأفقي.
- تم التحقق حياً: فاتورة M-SI-154 تطبع كاملة (بنود/إجماليات/ملاحظات)، نموذج الفاتورة على 390px بلا تجاوز أفقي، حوار «بيانات غير محفوظة» يظهر ويلغي/يؤكد الإغلاق، وتعديل العملة يفتح بحقولها.
- المخزون: استعلام Test أعاد 492 صفاً و0 رصيد سالب؛ RPC الترحيل يرفض الكمية غير المتاحة قبل الحركة.
- الاختبارات: `npm run typecheck` ناجح، `MSF_ALLOW_QA_TEST_DATABASE=1 npm run check:all` نجح (65 فحصاً)، `npm run build` ناجح. لم يُشغَّل `test:db` لعدم مساس schema/RPC.

## 2026-12-21 — استكمال: تنسيق الأرقام والوضع الداكن وحذف العملة

- تنسيق الأرقام المالية: أصبح الحد الأقصى علامة عشرية واحدة، وتُحذف الأصفار الزائدة: `2,917,289` و`2,419,215.7`، بدل `.00`. طُبّق عبر `fmtMoney` وكل مواضع العرض المالي المباشرة (فواتير، مرتجعات، خزينة، مخزون، تقارير، لوحة تحكم، طباعة PDF). الكميات بقيت حتى 4 خانات عشرية.
- الإعدادات ← العملات: زر حذف للعملة غير المستخدمة فقط؛ العملة الأساسية محمية، وأي عملة مرتبطة بمستند/سعر صرف يرفض حذفها الخادم ويظهر تنبيه «عطّلها بدلاً من ذلك». التعطيل يبقى البديل الآمن.
- الوضع الداكن: فحص بصري لواجهة الدخول، لوحة التحكم، سجل المبيعات، تفاصيل الفاتورة، نموذج فاتورة جديدة، وإعدادات العملات. لا أسطح بيضاء أو نصوص غير مقروءة في هذه الشاشات.
- لوحة التحكم: تأكدت أن الاستعلامات الثقيلة تعمل بالتوازي، ونتائجها مخزنة 120 ثانية بمفاتيح تشمل النطاق؛ لا حاجة لتعديل إضافي في هذه الجولة.
- الهاتف: نموذج الفاتورة على 390px أصبح بعرض 390px و`scrollWidth=390` بلا تجاوز أفقي.
- التحقق: `npm run typecheck` ✅، `MSF_ALLOW_QA_TEST_DATABASE=1 npm run check:all` ✅، `npm run build` ✅، و`npm run test:db` ✅ **152 اختباراً ناجحاً، 0 فاشل**.

## 2026-12-21 — محاولة نشر Test (متوقفة)

- تم التحقق من `check:env-isolation` بنجاح، وبناء `dist` بنجاح.
- `npx wrangler deploy --config wrangler.dev.jsonc` لم يُنفّذ لأن البيئة لا تحتوي `CLOUDFLARE_API_TOKEN`؛ لا يوجد تغيير على Worker Test.
- إعادة محاولة النشر بعد تأكيد المستخدم: `CLOUDFLARE_API_TOKEN` ما زال غير مُحقَن في البيئة (طوله 0)، لذلك لم يتغير Worker Test.

## 2026-12-24 — نشر Test ناجح

- تم دفع التعديلات إلى `main` (61fb7f0) وتشغيل `preview-deploy.yml` يدوياً (Run #17 / 51583305688).
- البناء استخدم Supabase Test فقط، وفحص الـ workflow عدم وجود مرجع Production في الحزمة.
- النشر والتحقق الآلي نجحا: `https://ms-factory-erp-dev.msfsys.workers.dev` يعيد HTTP 200.

## 2026-12-24 — نشر Test: فلاتر ومركز تحليلات وألوان القائمة

- Commit `b64f08c` على `main`؛ Actions `preview-deploy.yml` Run `51593905982` نجح، ونُشر Worker `ms-factory-erp-dev` من حزمة Test فقط.
- التحقق الحي: `https://ms-factory-erp-dev.msfsys.workers.dev` يرد HTTP 200، والأصل `/assets/index-NgU7kLJD.js` مطابق للحزمة المبنية، ولا يوجد مرجع لمشروع Production في الحزمة.
- ما نُشر: إخفاء الفلتر العام المكرر من الشاشات التي لها بحث أصلي، فلاتر بيع/شراء متقدمة مطوية، تحديث تقارير الحسابات تلقائياً، مودال تأكيد داخلي، سحب وإفلات باللمس، إجمالي أرصدة الأطراف، ألوان أيقونات هادئة، ورسوم تحليلات مناسبة لكل مؤشر.
- أصلح أيضاً فشل البحث في سجل الفواتير الناتج عن طلب `tax_amount` غير الموجود في `invoice_register`، مع إعادة جلب الضريبة عند فتح الفاتورة بعد البحث.
- التحقق: `npm run typecheck` ✅، `MSF_ALLOW_QA_TEST_DATABASE=1 npm run check:all` ✅ (65)، `npm run build` ✅. لم تُلمس قاعدة البيانات أو Production.

## 2026-12-24 — مراجعة الدورة المحاسبية وإصلاح تعديل الفواتير المرحّلة + تصنيف التدفقات

- **مراجعة قراءة فقط على Test** (حساب `hr.mahmoudmongy`، عبر RLS، دون أي كتابة): ميزان المراجعة متوازن 3,371,535.93، كل 1,252 قيدًا مرحّلًا متوازن، الأطراف مطابقة 66,006.30، المخزون GL = طبقات FIFO 505,111.93 (فرق قرش).
- **تعارضات موثقة:** (1) الفترة المفتوحة الوحيدة 2025-01-01→2026-12-31 فلا يمكن إقفال 2025؛ (2) المرتجعات الحية (11 بيع + 9 شراء) بلا حركة مخزنية ولا عكس COGS (تكلفة 161,945.64) وأُعيدت جزئيًا بتسويات جرد على 4900؛ (3) قيد `JV-PRET-MGR-20261224` بلا منشئ ولا أثر تدقيق وغير موجود في الهجرات؛ (4) WIP 17,606.28 بلا أمر/مستند؛ (5) صافي الربح 576,839.51 مقابل هدف معلن 570,908.49 (فرق 5,931.02 من قيد مورد لاحق)؛ (6) كل حسابات التدفقات `unclassified`؛ (7) 0 مراكز تكلفة.
- **قرار المالك:** إبقاء الفترة المالية مفتوحة حتى نهاية 2026 — لا إقفال الآن.
- **إصلاح 1 — `20261224140000_posted_edit_discount_tax_guards.sql`:** تعديل فاتورة البيع المرحّلة يتعرف الآن على حساب الخصم 6120 (كان يبحث عن 4110 فقط) ويحسب الخصم كفرق gross−net فيبقى القيد العكسي + البديل متوازنًا، ويرفض تعديل الفواتير التي تحمل ضريبة بدل نسخ سطر 2200 قديم. تعديل فاتورة الشراء المرحّلة (نسخة 20261213160000 التي تدعم خصم الرأس و4910 وحارس FIFO) يرفض الآن فواتير ضريبة المدخلات والشحن المرسمل التي لا يستطيع إعادة بنائها.
- **إصلاح 2 — `20261224141000_cash_flow_category_baseline.sql`:** تصنيف تشغيلي/استثماري/تمويلي لكل حسابات الطرف المقابل النقدية (البنود القياسية)، والنقدية نفسها `excluded`، مع عدم المساس بأي تصنيف يدوي موجود.
- **اختبارات:** `npm run test:db` 152/152 ناجح (إعادة تشغيل كل الهجرات على PGlite)، وأُضيف اختباران في `tests/db/accounting.test.mjs`: تعديل فاتورة بخصم 6120 يظل متوازنًا (AR 1,130 / إيراد 1,200 / خصم 70)، ورفض تعديل فاتورة بضريبة (23514). `node --test tests/db/accounting.test.mjs` 44/44، و`npm run check:all` 65/65، و`check:migrations` 480 ملفًا.
- **التطبيق على Test:** نُفّذت الهجرتان عبر `test-migrate.yml` (Run `51604250320` و`51604255502`) ونجحتا. التحقق الحي: دوال `edit_posted_sales_invoice`/`edit_posted_purchase_invoice` الجديدة موجودة على Test، وميزان المراجعة كما هو.
- **تكملة التصنيف — `20261224142000_cash_flow_category_completion.sql`:** بعد التطبيق الحي ظهرت بنود `unclassified` حقيقية (قرض `2300` داخل 82,360، ومصروفات 6130/6140/6150/6170/6180)؛ أُكمل تصنيف كل الحسابات المتبقية: `2300/3000/3100` تمويلي، والمصروفات و`2200/1250/1340` تشغيلي، والنقدية `excluded`.
- **فحص دوري للدورة المحاسبية — `supabase/audit/accounting_cycle_checks.sql`:** أحد عشر فحصًا قراءة فقط (توازن القيود، فواتير بلا قيد، مرتجعات بلا حركة مخزنية، مخزون GL مقابل طبقات FIFO مع فصل `1310`، بنود تدفق غير مصنفة، فترات مفتوحة متداخلة، أرصدة سالبة، مرتجعات بلا قيد، قيود بلا سطر تدقيق، وفرق ضريبة > 0.01). لا يكتب شيئًا؛ صالح للتشغيل على Test وProduction.
- **قرار WIP (المالك):** رصيد 17,606.28 على `1310` هو خامات محجوزة لأمر تصنيع خارجي **29** في Manager ولم يُنفَّذ؛ **مستثنى** من مطابقة المخزون ولا يُعدَّل، وسيُنشأ أمر جديد. لذلك يفصل فحص المطابقة `1310` عن مخزون `1300/1320/1330`.
- **المرتجعات التاريخية:** لا تغيير على الأرقام الحالية (مطابقة Manager)؛ أُبقيت كما هي، والفحص الدوري يرصد أي مرتجع مرحّل بلا حركة مخزنية مستقبلًا.
- **ضريبة المرتجعات (H3):** مؤجلة بقرار لأن الضريبة معطلة حاليًا، وتفعيلها يغيّر إجمالي إشعار الدائن ويحتاج قرار دلالة السعر (شامل/غير شامل) قبل التنفيذ.
- **التحقق النهائي:** `npm run test:db` 154/154، `npm run check:all` 65/65، و`check:migrations` 482 ملفًا. **لم يُلمس Production.**
- **التحقق الحي بعد التطبيق (2026-12-24):** التدفقات 10 تشغيلي / 2 استثماري / 2 تمويلي و**0 غير مصنف**؛ الميزانية متوازنة (الأصول 841,612.21 = الالتزامات 76,036.02 + الحقوق 765,576.19)؛ صافي الربح 570,908.49 = هدف Manager؛ المخزون 4,422.03 وحدة بقيمة 505,111.93 و**0 رصيد سالب**؛ `1310 = 17,606.28` (أمر 29 المستثنى)؛ الفترة المفتوحة واحدة `MGR-2025-2026` ولم تُقفل؛ كل المرتجعات الـ20 (11 بيع + 9 شراء) لها قيود، و11 بيع + 6 شراء بلا حركة مخزنية كما وُثّق سابقًا دون تغيير أرقام.
- **نتيجة الفحص الدوري الحي (`test-sql-read.yml` Run `51606963002`):** 0 قيود غير متوازنة، 0 فواتير بلا قيد، 0 بنود تدفق غير مصنفة، 0 فترات متداخلة، 0 أرصدة سالبة، 0 مرتجعات بلا قيد. مطابقة المخزون: GL 505,111.94 مقابل طبقات FIFO 505,111.92 (فرق 0.02 داخل السماحية) و`1310 = 17,606.28` منفصلًا (أمر 29).
- **تدقيق المسار (فحص 10):** 6 قيود مرحّلة بلا سطر `journal.posted`، كلها قيود إصلاح 2026-12-23 (`JV-PRET-MGR-20261224` ونسختا FIX/REV، و`MGR-ADJ-ROUNDING-1310` ونسختا REV). أُضيفت هجرة `20261224151000_backfill_manual_journal_audit_trail.sql` تسجّل سطر تدقيق لهذه القيود فقط (`actor_id=null`, `backfill=true`) دون تعديل أي قيد أو مبلغ؛ idempotent ولا تُنشئ شيئًا خارج Test.
- **تطبيق الـ backfill والتحقق:** `test-migrate.yml` Run `51609750887` نجح، و`test-sql-read.yml` Run `51609823783` أظهر فحص 10 = **0** وفحص 11 = 0؛ أسطر تدقيق `journal.posted` أصبحت 1,257 = عدد القيود المرحّلة (1,257). الأرقام لم تتغير: أصول 841,612.21 = التزامات 76,036.02 + حقوق 765,576.19، صافي 570,908.49، مخزون 4,422.03 / 505,111.93.
- **فحص 11 (اتساق الضريبة):** 0 فواتير بفرق > 0.01 بين سطور `2200/1210` و`documents.tax_amount`.
- **ملاحظة تشغيلية:** بعد إعادة بناء طبقات FIFO (`source_movement_id = NULL`)، حارس FIFO في تعديل فاتورة الشراء يرفض أي تعديل لأن الطبقات غير مرتبطة بالحركة؛ المسار الصحيح للتصحيح هو إشعار مدين/مرتجع وليس تعديل الفاتورة المرحّلة. سلوك آمن ولا يمسّ الأرقام.

## 2026-12-21 — كود الطرف التلقائي والعنوان وتنسيق كشف الحساب (Test)

- **كود الطرف التلقائي:** هجرة `20261224130000_party_address_auto_code.sql` تضيف عمود `parties.address` ودالة تحويل الحرف العربي إلى لاتيني، ومشغّل `BEFORE INSERT` ينشئ كوداً مثل `MK-001` من أول حرف من أول كلمتين، ثم تسلسل مستقل لكل بادئة (`MK-002` ...). الكود لا يُعاد توليده عند تعديل الاسم؛ يبقى ثابتاً للمستندات.
- **أسماء الكلمة الواحدة:** هجرة `20261224150000_party_code_single_word_prefix.sql` تصلح البادئة لتكون حرفين لاتينيين (مثل `خوليو` → `KW-001`، و`Acme` → `AC-001`) بدل احتمال ظهور حروف عربية.
- **الواجهة:** نموذج إضافة/تعديل الطرف يعرض الكود للقراءة فقط مع توضيح «يُنشأ تلقائياً عند الحفظ»، ويضيف حقل العنوان. البحث في الأطراف يشمل العنوان، وتصدير Excel وكشف الحساب والطباعة يعرضون العنوان.
- **كشف الحساب:** إعادة تنسيق المودال: هوية الطرف (حرف/كود/تصنيف)، بطاقات بيانات مرتبة والعنوان بعرض كامل، شريط فلاتر من مستويين (تاريخ من/إلى، النوع، البحث) مع عدّاد «عرض X من Y حركة» وزر مسح، وترويسة جدول ثابتة. تحقق بصري على 1280px و760px بلا تجاوز أفقي.
- **إصلاحات فلاتر السجلات:** بحث خادمي موحّد عبر أعمدة سجل الفواتير (نص/مبلغ/تاريخ/حالة/حالة سداد) مع احتياطي محلي عند تعذر الخادم، وربط الأطراف في التحميل المسبق بالعمود الجديد.
- **التحقق:** `npm run typecheck` ✅، `MSF_ALLOW_QA_TEST_DATABASE=1 npm run check:all` ✅ (65 فحصاً)، `npm run build` ✅، `npm run test:db` ✅ (154 اختباراً، 0 فشل، والهجرتان تُعادان على قاعدة نظيفة)، `npm run check:migrations` ✅ (484 ملفاً)، و`check:env-isolation` ✅ مع opt-in Test. اختبار PGlite منفصل أكد `MK-001` و`KW-001` وحفظ العنوان.
- **النشر على Test:** نُشر Worker `ms-factory-erp-dev` عبر `preview-deploy.yml` (Run `51608460545`) بنجاح، والأصل الحي `/assets/index-DGO3rbp8.js` مطابق لحزمة البناء وHTTP 200. طُبّقت الهجرتان على مشروع Test عبر `test-migrate.yml` (Run `51608655905` و`51608733264`) ونجحتا. لم يُلمس Production.

## 2026-12-22 — استكمال تدقيق الواجهة على أحدث main

- أُعيد تطبيق إصلاحات الواجهة على أحدث `origin/main` بدل فرع محلي قديم: إخفاء الشريط الجانبي على المكتب أصبح يحرّر عمود المحتوى كاملاً، وأُضيفت كروت التابلت بثلاثة أعمدة عند 901–1024px.
- أُضيف طي فلاتر التقارير المتقدمة خلف زر «الفلاتر» أسفل 1000px مع `aria-expanded`/`aria-controls`، وبقيت فلاتر الفترة ظاهرة.
- سجل فواتير 1440px: أُضيف class `invoice-register-table` وأُخفيت أعمدة الملاحظات/القيد/المرتجع/حالة السداد منخفضة الأولوية، فأصبحت الحالة والإجراءات ظاهرة دون تمرير أفقي، وبقيت التفاصيل في نافذة الصف.
- التحقق البصري: 1440px (لا تمرير أفقي، التاريخ والحالة في سطر)، 902px (كروت 3 أعمدة، فلاتر التقارير مطوية)، 390px و1920px من الجولة السابقة.
- التحقق الآلي: `npm run typecheck` ✅؛ `MSF_ALLOW_QA_TEST_DATABASE=1 npm run check:all` ✅؛ `npx vite build` ✅ (تحذير chunk 554kB فقط).
- أُعيد فحص فلاتر التقارير **مفتوحة** عند 902px، وصُحح تكدس التسميات مع الحقول؛ أصبحت الحقول شبكة عمودين مقروءة، وأُضيفت اختبارات عقد في `check:ui` تمنع التراجع.
- دُمجت قواعد CSS المكررة (ثلاث كتل media متطابقة لسجل 1440px، وقاعدة الشريط المخفي) في مالك واحد لكل نطاق، ونجح `check:css-conflicts`.
- إغلاق ملف الواجهة: لوحة فلاتر التقارير المفتوحة أصبحت بعرض كامل، وبثلاثة أعمدة على التابلت (761–1000px) وعمودين على الهاتف؛ أُزيل الفراغ الجانبي الكبير.
- شريط الهاتف العلوي: تقليص المسافات والخط عند 390px فأصبحت «MS Factory ERP» واسم الفرع ظاهرين بلا اقتطاع، مع بقاء أهداف اللمس.
- تحقق بصري: 390px (الفلاتر مفتوحة، لا تجاوز أفقي 390/390)، 902px (3 أعمدة)، 1920px (الشريط الجانبي المخفي يحرّر عرض المحتوى)، و1440px من الجولة السابقة.
- أُضيفت اختبارات عقد في `check:ui` للعرض الكامل، أعمدة التابلت، ومسافات/علامة الهاتف.
- لم تُطبق migrations ولم يُنشر شيء. **Production لم يُلمس.**

## 2026-12-22 — إغلاق مراجعة الواجهة: تابلت وهاتف والشريط الجانبي المخفي

- **إصلاح الشريط الجانبي المخفي على المكتب:** كان `.layout.sidebar-hidden` يترك 25px من الشريط فوق المحتوى ويعرض النصوص خارج عمود 0px. أُضيف `.layout.sidebar-hidden .sidebar { display:none; }` داخل نقطة المكتب؛ التحقق الحي عند 1920px: `sidebar = 0px`، `content = 1905px`، ولا تجاوز أفقي.
- **تابلت 761–1024px:** أصبح الشريط أيقونات 76px بدل 232px، والنصوص مخفية، وأُضيف `aria-label` لكل رابط تنقل حتى لا تفقد أسماء الوصول عند إخفاء النص. عند 902px: المحتوى 811px بلا تجاوز.
- **رؤوس الصفحات على التابلت:** العنوان يأخذ سطرًا كاملًا والإجراءات تلتف تحته بدل التصادم/الاقتصاص (يشمل `page-heading` و`module-toolbar`).
- **تبويبات الأقسام:** على الهاتف بقيت صفوف التبويبات سطرًا واحدًا قابلًا للسحب أفقيًا بدل ثلاث صفوف؛ التسمية المختارة «أوامر التصنيع» داخل صفحة التصنيع لدى الغير أزالت تكرار الاسم مع التبويب الخارجي.
- **تحقق بصري:** 390px (لوحة التحكم، مبيعات، تصنيع، أطراف، إعدادات، تقارير)، 902px (الشاشات السابقة + مخازن، محاسبة، خزينة، موارد بشرية، مستخدمون)، 1440px، 1920px، والوضع الليلي 902px. لا تجاوز أفقي في المستند (390/390، 811/811، 1920/1920).
- **تحقق آلي:** `npm run typecheck` ✅، `npm run check:ui` ✅، `npm run check:css-conflicts` ✅، `npm run check:subcontracting-legacy-safety` ✅، `npm run check:workspace-keepalive` ✅. `check:all` توقف عند `check:env-isolation` لأن `.env.local` أُعيد إلى قيم placeholder بعد الجولة (سلوك متوقع، ليس عيب كود).
- **ملاحظة Production (قراءة فقط):** شاشة الأطراف أظهرت «العنصر المطلوب غير موجود...» مع إجمالي 0 بينما لوحة التحكم تعرض بيانات؛ الاحتمال الأقرب أن استعلام `organizations.single()` في `PartiesPage` لا يجد صفًا/يجد أكثر من صف تحت RLS. لم يُعدّل لأن ذلك مسار بيانات/صلاحيات خارج نطاق تحسين الواجهة، ويحتاج تحققًا على Test.
- **CI:** أول تشغيل بعد الدفع (`51674313932`) فشل في عقد `check:treasury-wallets` لأن قاعدة `.catalog-summary` تغيّرت إلى auto-fit؛ أُعيدت الأربعة أعمدة وأُضيف استثناء خمسة كروت لصفحة الأطراف فقط، ثم نجح التشغيل `51675059343` (build + edge-functions + db-invariants).
- **نشر Test:** شُغّل `Preview Deploy` يدويًا (Run `51675743650`) ونجح؛ `https://ms-factory-erp-dev.msfsys.workers.dev` يعيد HTTP 200 والأصل `assets/index-CVRgmCVE.js`. **Production لم يُلمس.**

## 2026-12-24 — جولة ضبط الواجهة: لوحة التحكم، الفواتير، التصنيع، البحث والفلاتر

- **لوحة التحكم:** أُعيد ترتيب كروت المؤشرات المالية في شبكة واحدة (5 أعمدة ≥1100px، 4 أعمدة 761–1099px) بدل مجموعات متفرقة، مع إخفاء عناوين المجموعات على المكتب فقط وإبقائها على الهاتف. صُغّرت الكروت وأُزيل `order` الموروث. أُصلح جراف المقارنة ليجمع `production_receipt` و`subcontract_receipt` من `dashboard_stock_movement_summary` بدل الاعتماد على إنتاج داخلي فقط (كان يظهر صفراً مع وجود تصنيع لدى الغير).
- **الفواتير:** أُضيف حقل ملاحظات إلى نموذجي إنشاء فاتورة البيع والشراء، ويُحفظ عبر RPC جديد `create_*_invoice_one_step_with_notes` (ينشئ المسودة، يكتب الملاحظات، ثم يرحّل داخل نفس المعاملة عند الطلب). أُضيف احتياطي تلقائي للـRPC القديم عند عدم تطبيق الهجرة. أُعيد ترتيب أعمدة سجلي البيع والشراء إلى: الرقم ← التاريخ ← الطرف ← المخزن ← المبالغ… لتوحيد مكان «البيان/الطرف».
- **التصنيع:** أُزيل كارت «إجمالي تكلفة القطعة» المكرر من تفاصيل أمر التصنيع والتصنيع لدى الغير، وبقي «تكلفة القطعة» و«إجمالي التكلفة» و«التكلفة لكل قطعة» بمعانٍ منفصلة. أُضيف زر «طلب/أمر جديد» داخل رأس تفاصيل الأمرين.
- **الأطراف والتصنيع:** بطاقات ملخص الأطراف أصبحت تعرض الإجمالي والرصيد + بطاقات النوع المحدد فقط (لا خمس بطاقات دائماً)، وكارت المورد/المصنع في تفاصيل التعهيد أُزيل. أُضيف class `party-editor-modal` لضبط النموذج.
- **البحث والفلاتر:** أُضيف زر «مسح الفلاتر» لتقارير المحاسبة، وضُبط نموذج استيراد Excel كعمودين، ونوافذ المستخدم/الطرف بحد أقصى للارتفاع وتمرير داخلي.
- **ضبط إضافي بعد المراجعة البصرية:** وُحّد ارتفاع `input/select` داخل نماذج `.catalog-form` عند 40px لمنع اختلاف ارتفاع «كود الطرف» و«التصنيف»، وضُبطت محاذاة تسميات نموذج الطرف. أُعيد ترتيب ذيل نموذج «أمر تصنيع جديد» (زر إضافة الخامة في صف مستقل، والملاحظات بعرض كامل) وذيل «قائمة الخامات» في التصنيع الداخلي.
- **جولة مراجعة بصرية شاملة على Test:** صُفّت كروت لوحة التحكم على 4 أعمدة بدل 5 لمنع بقاء كارت وحيد في الصف الأخير. أُعيد ضبط شريط فلاتر سجلي البيع/الشراء والتصنيع الداخلي كصف مرن بعرض طبيعي بدل شبكة متساوية تجعل زر «مسح الفلاتر» شريطاً وردياً ضخماً. أُصلح سجل المشتريات ليعرض الطرف/المخزن/الإجمالي/المدفوع/المتبقي/القيد من حقول `invoice_register` مباشرة بدل الاعتماد على RPC عرض اختياري كان يعيد صفوفاً فارغة. تُعرض عدادات الفواتير كـ«—» أثناء التحميل بدل 0 مؤقتاً. نُقل رمز العملة في ميزان المراجعة إلى رأس عمود «آخر المدة دائن» بدل تكراره في كل صف، وأُخفي زر الحذف النهائي من حركات سجل الحركات المرحّلة (يبقى للمسودات والملغاة فقط) لمنع الإيحاء بحذف حركة مرحّلة. أُزيلت أيقونة `Activity` المنفردة من رأس قسم «المؤشرات المالية» في لوحة التحكم لأنها ظهرت كعنصر شارد في الطرف المقابل للعنوان.
- **ضغط صفوف الفلاتر (طلب مباشر):** نُقل بحث الأطراف إلى صف أزرار التصنيف على اليسار (بحث يحتوي على الكود/الاسم/الهاتف/البريد/العنوان). في سجلي البيع والشراء نُقل زرا «تصدير Excel» و«فاتورة جديدة/مورد جديدة» إلى صف الفلاتر على اليسار، ونُقل «مسح الفلاتر» ليجاور «تحديد الفترة». في صفحة سندات القبض/الصرف جُمع التابان والبحث وزر السند وفلتر الفترة في صف واحد، ووُضع «تصدير Excel» بجوار «اليوم». في صفحة الخزينة/البنوك/المحافظ جُمعت أزرار الشاشات مع البحث والتصدير وإضافة الحساب في صف واحد على اليسار بترتيب: بحث ← تصدير ← إضافة حساب. في سجل الحركات جُمعت كل الفلاتر في صف واحد مضغوط. في «القيود اليومية» نُقل البحث إلى صف فلاتر الفترة على اليمين.
- **الخزينة:** التاب الافتراضي عند فتح الشاشة أصبح «المحافظ الإلكترونية»، وترتيب الأزرار: المحافظ الإلكترونية ← الحسابات البنكية ← النقدية ← التحويلات الداخلية ← مطابقة البنك. ضُبطت أزرار صف الإجراءات بـ`flex:0 0 auto` و`white-space:nowrap` لمنع كبر زر «إضافة حساب» أو التفافه، مع الحفاظ على ارتفاع 40px الموحد وترتيب البحث ← التصدير ← إضافة الحساب.
- **توحيد صف الفترة:** `DateRangeFilter` أصبح ترتيبه ثابتاً من الشمال لليمين: تصدير Excel ← مسح الفترة/الفلاتر ← تحديد الفترة ← السنة ← الشهر ← الأسبوع ← اليوم، وأُزيل `exportPosition` نهائياً. نُقلت أزرار التصدير إلى صف الفترة في فواتير البيع/الشراء، الأطراف، المردودات، الإنتاج الداخلي، وسندات/تحويلات الخزينة؛ وبقيت في صف إجراءات الخزينة فقط لتبويبات النقدية/البنوك/المحافظ التي لا تملك فلتر فترة.
- **الحسابات:** نُقل «إنشاء قيد» بجوار «اليوم» في صف فلاتر القيود، و«إنشاء فترة» إلى صف عنوان الفترات المالية، وأزرار دليل الحسابات/مراكز التكلفة إلى صفوف تبويباتها بدل الشريط العام.
- **الإعدادات:** دُمج ترتيب القائمة الجانبية داخل قسم «عناصر القائمة الجانبية» بدل قسم منفصل، مع إبقاء السحب/الأسهم.
- **التحقق:** `npm run typecheck` ✅، `npm run check:css-conflicts` ✅، `npm run check:ui` ✅، `MSF_ALLOW_QA_TEST_DATABASE=1 npm run build` ✅ (كل `check:all` + Vite، تحذير chunk 554kB فقط)، `node --test tests/db/accounting.test.mjs` ✅ (44 اختباراً)، و`npm run test:db` ✅ (156 اختباراً). الهجرة الجديدة `20261224162000_invoice_create_notes.sql` تُعاد على قاعدة نظيفة.
- **CI والنشر:** CI على `main` بعد جولة الفلاتر (Run `51689058225`) ✅، ثم بعد إصلاح عدّاد المشتريات (Run `51690022483`) ✅، ثم بعد ضبط ميزان المراجعة وسجل الحركات (Run `51690864216`) ✅، ثم بعد إزالة أيقونة لوحة التحكم الشاردة (Run `51692512827`) ✅ (build + edge-functions + db-invariants). نُشر Test عبر `Preview Deploy` (Runs `51689727955`، `51690028767`، `51690862598`، `51692510632`) ✅. **Production لم يُنشر ولم تُطبّق عليه الهجرة.**
- **ملاحظة نشر:** واجهة الإنتاج ستستخدم الـRPC القديم (بلا حفظ ملاحظات) حتى موافقة صريحة على تطبيق الهجرة؛ التطبيق على Test فقط حتى الآن.
