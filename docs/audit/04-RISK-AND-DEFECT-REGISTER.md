# سجل المخاطر والعيوب الموحد — Production Readiness Audit

> **لقطة تاريخية — لا تصف الحالة الحالية.** هذا الملف محفوظ كسجل تدقيق قديم فقط. الحالة الحالية في `docs/FINAL_DELIVERY_REVIEW_2026-12-21.md` و`docs/UAT_2026-12-21.md` و`PROJECT_LOG.md` و`README.md` و`docs/ARCHITECTURE.md`.


> النموذج الموحد لكل عيب (خطوات إعادة، متوقع/فعلي، دليل، حل، اختبار إعادة) معرّف في `05-AUDIT-PLAN-AND-AGENTS.md` §3 — الجداول أدناه تطبّقه مكثّفًا. الحالة الافتراضية لكل عيب: **مفتوح**، ولا يُغلق إلا باختبار فعلي موثّق (قاعدة `PROJECT_RULES.md` رقم 7). أرقام الوكلاء الأصليين محفوظة بين قوسين للمرجعية. **هذا السجل لا يعلن جاهزية المشروع.**

## الحصيلة

| الخطورة | العدد | المعرفات |
|---|---|---|
| ‏Critical | 4 | ‏AUD-TECH-C01، AUD-TECH-C02، AUD-DB-C01، AUD-FUNC-C01 |
| ‏High | 11 | ‏AUD-BASE-001، AUD-TECH-H01..H04، AUD-DB-H01، AUD-TEST-H01..H02، AUD-FUNC-H01..H03 |
| ‏Medium | 21 | ‏AUD-TECH-M01..M06، AUD-DB-M01..M04، AUD-TEST-M01..M04، AUD-FUNC-M01..M07 |
| ‏Low | 9 | ‏AUD-TECH-L01..L04، AUD-DB-L01، AUD-TEST-L01..L02، AUD-FUNC-L01..L02 |
| **المجموع** | **45** | |

تنبيهات دمج: اختلافات تصنيف بين الوكلاء حُسمت لصالح الأعلى عند التعارض المانع للإصدار مع التوثيق — ‏`AUD-DB-C01` (B: High / D-1: Critical ← اعتُمد Critical لأن وظيفة CI كاملة تسقط)؛ ‏`AUD-TEST-H02` (B: Medium / D-3: High ← اعتُمد High)؛ ‏`AUD-DB-M04` (B: Low / D-5: Medium ← اعتُمد Medium).

## العيوب الحرجة Critical

### AUD-TECH-C01 — فصل البيئات على مستوى البناء غير موجود، وحارس العزل تحذير فقط
- الوحدة: إعدادات Vite env + ‏Cloudflare + ‏`scripts/check-env-isolation.mjs` · الدليل: `.env.example:6`؛ `wrangler.jsonc:3` مقابل `wrangler.dev.jsonc:3` (اختلاف الاسم فقط، بلا `vars` في `:5-9`)؛ الحقن وقت البناء `src/lib/supabase.ts:4-5`؛ الحارس `check-env-isolation.mjs:9-19` (يفحص ملفين، و`WARN` فقط للمرجع غير المعروف `:18-19`) — وهو نمط حادثة موثقة في تعليقه `:1-3`.
- خطوات إعادة المشكلة: ① ابنِ بإعداد `.env.example` الحالي (QA). ② انشر الناتج نفسه عبر `wrangler.jsonc`. ③ افتح البUNDLE وابحث عن مرجع QA — سيظهر في «إنتاج». ④ بدّل `VITE_SUPABASE_URL` إلى مرجع غير معروف وشغّل الحارس — ينجح مع `WARN`.
- المتوقع: استحالة تقنية أن يشير Worker إنتاج إلى QA أو العكس، وفشل صريح لأي مرجع غير معروف. الفعلي: النشر الخاطئ ممكن بخطوة يدوية واحدة، والحارس لا يفشل إلا لوجود مرجع Production الحرفي داخل ملفي `.env` فقط.
- الحل المقترح: ‏`.env.qa`/`.env.production` + سكربتا نشر يتحققان قبل النشر من تطابق مرجع المشروع داخل البUNDLE مع اسم الـ Worker، وتحويل «مشروع غير معروف» إلى `FAIL`.
- الاختبار المطلوب: بناءان، فحص المرجع في كل بUNDLE، تشغيل الحارس بمرجع وهمي (يجب فشله)، ومحاولة نشر متقاطعة متعمدة (يجب رفضها).

### AUD-TECH-C02 — لا نسخ احتياطي للإنتاج، والجدولة الآلية لا تعمل حاليًا من `development-next`
- الوحدة: ‏`.github/workflows/backup.yml` + ‏`scripts/backup-db.mjs` + ‏`docs/BACKUP_RUNBOOK.md` · الدليل: نطاق الوحيد QA ‏(`backup.yml:1`) وجدولته `cron: '17 2 * * *'` ‏(`backup.yml:11`) والتعليق الصريح عن الفرع الافتراضي ‏(`backup.yml:6-8`)؛ السكربت افتراضيًا `label=qa` ‏(`scripts/backup-db.mjs:35-36`)؛ والدليل يقر النطاق والشرط ‏(`BACKUP_RUNBOOK.md:3,7`) وخطة استعادة إلزامية غير منفذة ‏(`:39-48`).
- خطوات إعادة المشكلة: ① اقرأ ترويسة ‏`backup.yml`. ② تحقق من الفرع الافتراضي (`main` عند الفحص). ③ ابحث عن workflow نسخ بأسرار إنتاج — لن يوجد. ④ قارن مع الدليل الذي يعلّق البدء على استبدال `main`.
- المتوقع: نسخ آلي مفعّل ومُختبر الاستعادة لـ QA وProduction (أسرار وباكت منفصلان للإنتاج) قبل أي بيانات إنتاج. الفعلي: لا نسخ إنتاج أصلًا، وجدولة QA خاملة ما دام `development-next` ليس الافتراضي.
- الحل المقترح: workflow إنتاجي مستقل بأسرار وباكت B2 منفصلين تمامًا كما يشترط الدليل نفسه، وتفعيل جدولة QA، واختبار استعادة دوري موثّق.
- الاختبار المطلوب: تشغيل فعلي من الفرع الافتراضي ثم اختبار الاستعادة الكامل في `BACKUP_RUNBOOK.md:43-48` (تنزيل dump+manifest، مطابقة SHA-256، ‏`pg_restore --list`، استعادة على Postgres فارغ، عدّ جداول ومجاميع محورية) دون مساس بـ QA الحية أو Production.

### AUD-DB-C01 — اختبار قاعدة البيانات أحمر على خط الأساس الحالي (B-1 / D-1)
- الوحدة: قاعدة بيانات/عمليات خارجية · الدليل: آخر ترحيل `20261212191000:138-140,215-217` يشترط حساب COA ‏2100 نشطًا؛ ‏fixture يزرع 1310/2210 فقط ‏(`tests/db/operations.test.mjs:51-53`)؛ الفشل عند `:76` برسالة ‏`Supplier payable account 2100 is not configured`.
- خطوات إعادة المشكلة: ‏`npm run test:db` (PGlite محلي، لا يتصل بـ Supabase) — نُفِّذ مرتين مستقلتين في هذا التدقيق: **21/22، exit 1**.
- المتوقع: إعادة بناء نظيفة خضراء (الخارطة تدّعي 22/22 في `DELIVERY_ROADMAP.md:1005`). الفعلي: وظيفة CI ‏`db-invariants` ‏(`ci.yml:50,67`) تسقط كاملة.
- الحل المقترح: زرع حساب 2100 (`allow_posting=true`) وإعداد المقابلات في fixture العملية الخارجية، ومراجعة توقعات التكلفة على دلالات AP الجديدة.
- الاختبار المطلوب: ‏`npm run test:db` حتى 22/22، على شجرة نظيفة مطابقة لـ `881e668`.

### AUD-FUNC-C01 — ازدواج المخزون بين مسار الفاتورة المباشرة ومسار إذن التسليم/الاستلام (C-D1)
- الوحدة: Trading · الدليل: الفاتورة المباشرة تُنشأ وتُرحَّل «دون أمر بيع أو إذن تسليم» ‏(`SalesInvoicePage.tsx:43`، والشراء `PurchaseInvoicePage.tsx:46`) بينما إذن التسليم/الاستلام يرحّل المخزون مستقلًا ‏(`SalesDeliveryPage.tsx:99`، `PurchaseReceivingPage.tsx:151`)، وغياب أي حارس ربط في مسار one-step ‏(`SalesInvoicePage.tsx:314`).
- خطوات إعادة المشكلة (سيناريو QA): سلّم بضاعة بإذن مرحّل ثم أنشئ/رحّل فاتورة مباشرة لنفس الكمية.
- المتوقع: ربط الفاتورة بالإذن المرحّل أو منع الجمع صراحة. الفعلي: خصم/إدخال مزدوج محتمل بلا رابط تخصيص.
- الحل المقترح: تخصيص الفاتورة ضد إذن مرحّل، أو منع صريح للمسارين معًا لذات الكمية بمستوى قاعدة البيانات.
- الاختبار المطلوب: السيناريو أعلاه على QA وفحص `stock_movements` وذمم الطرف.

## العيوب العالية High

| المعرف | الوحدة | الوصف وخطوات إعادة المشكلة | متوقع ÷ فعلي | الدليل | الحل المقترح | اختبار إعادة مطلوب |
|---|---|---|---|---|---|---|
| AUD-BASE-001 | عملية التدقيق نفسها | خط الأساس غير مستقر: بدأ على `cdb7447` مع شجرة متسخة، ثم تقدّم HEAD إلى `881e668` أثناء الفحص، وما زال `AGENTS.md` و`check-account-housing.mjs` معدّلَين محليًا | متوقع: commit واحد نظيف قابل للنسبة ÷ فعلي: نتائج `check:all` تخص الشجرة لا HEAD وحده | `00` §2-3؛ ‏`git status` | قبل الحكم النهائي: شجرة نظيفة مطابقة لـ `881e668` (بموافقة على أي worktree/فرع) وإعادة تشغيل البوابات | ‏`check:all` + ‏`test:db` + ‏`typecheck` على شجرة نظيفة موثّقة |
| AUD-TECH-H01 | Edge Functions/الدخول | ‏CORS يرجع `"*"` عند غياب `APP_ORIGIN` في الدالتين، ودخول بلا حد محاولات داخل الكود | متوقع: قائمة أصول (نطاقا Worker) وحدّ صريح ÷ فعلي: ‏`APP_ORIGIN` غير موثّق بالمستودع وغيابه يفتح CORS للجميع؛ الحماية متروكة لإعدادات Supabase الخارجية | `username-login/index.ts:3,11-22`؛ `admin-create-user/index.ts:3` | تعيين `APP_ORIGIN` صراحة + rate limiting أو توثيق الاعتماد الفعلي على حماية Supabase Auth | Preflight من أصل ممنوع (يُرفض) + محاولات دخول متكررة |
| AUD-TECH-H02 | إدارة المستخدمين | تحديث مستخدم في `admin-create-user` تسلسل غير ذرّي (Auth ← profile ← أدوار ← فروع ← صلاحيات ← ربط موظف) بلا rollback، وردّ رسالة الاستثناء الخام | متوقع: RPC واحد ذرّي ورسائل عامة ÷ فعلي: فشل منتصف التسلسل يترك حالة مبتورة | `admin-create-user/index.ts:86-97,112` (الإنشاء وحده له تعويض `:110`) | نقل المسارين لدالة Postgres ذرية + أخطاء عامة للمتصل وتسجيل خادمي | حقن فشل متعمد منتصف التحديث والتحقق من بقاء الحالة الأصلية |
| AUD-TECH-H03 | أمن الواجهة/الجلسة | لا Security Headers في إعدادَي Cloudflare ولا ‏`_headers`/‏CSP، والجلسة في Web Storage | متوقع: ‏CSP و‏`X-Frame-Options`/`Referrer-Policy` ÷ فعلي: أي XSS مستقبلي يصل فورًا لتوكنات الجلسة (تقييم سطح هجوم لا ثغرة مثبتة) | `wrangler.jsonc:6-9`؛ `index.html:3-15`؛ `src/lib/supabase.ts:13,16-17,29-34` | ملف ‏`_headers` بـ CSP صارمة (‏Supabase و`wa.me` فقط ثم تقييد تدريجي) | فحص رؤوس النطاقين + عدم كسر الطباعة/PDF ‏(`pdf.ts:73-76`) |
| AUD-TECH-H04 | صيانة مجدولة/محاسبة | ‏Keepalive لا ينبض فقط: ينفّذ ‏`private.renew_open_financial_periods()` كل 3 أيام عند وجود السر، بلا حارس مرجع مشروع | متوقع: نبضة قراءة فقط ÷ فعلي: كتابة محاسبية مجدولة صامتة داخل مهمة صيانة | `keepalive.yml:13,37-46`؛ حارس العزل يفحص `VITE_SUPABASE_URL` فقط ‏(`check-env-isolation.mjs:9-19`) | فصل النبضة عن تجديد الفترة في workflow مسمًّى + ‏assert مرجع QA قبل أي كتابة | تشغيل يدوي على QA: النبضة وحدها لا تكتب، وتجديد الفترة مقصود وموثّق |
| AUD-DB-H01 | أنواع قاعدة البيانات | ‏`database.types.ts` فيه 67 جدولًا/87 دالة مقابل ~100 جدول و≈151 دالة public؛ غائب 33 جدولًا و64 دالة (‏hr_post_payroll، ‏edit_posted_*…) ولا سكربت توليد | متوقع: أنواع مولّدة تحاكي المخطط ÷ فعلي: الترقيع اليدوي موثّق والباقي ‏`any`/cast | `src/lib/database.types.ts`؛ `package.json:6-71` (لا ‏`gen types`)؛ `PROJECT_LOG.md:1332` | إضافة ‏`gen:types` + إعادة توليد من QA + فحص انحراف في CI | توليد مقارن بالأعداد + ‏`typecheck` + ‏`check:all` |
| AUD-TEST-H01 | Frontend ككل (D-2) | لا E2E ولا اختبارات سلوك واجهة؛ 57 عقدًا نصيًا تمرّر كودًا معطّلًا | متوقع (تعريف «مكتمل» في الخارطة `:150-157`): end-to-end ÷ فعلي: لا أداة؛ نافذتا أوامر Trading لم تُفتحا حيًا باعتراف الـ commit | `package.json:6-71`؛ `DELIVERY_ROADMAP.md:926,949,958,999` | Playwright لقصص حاسمة (دخول، فاتورة one-step، ترحيل جودة) بالمقاسات الموثقة في CI | ‏E2E أخضر في CI على المقاسات الثلاثة |
| AUD-TEST-H02 | جودة/أصول/استيراد (D-3، B-7) | بوابات ‏`supabase/tests/*.sql` السبع لا تُنفَّذ آليًا وإحداها يتيمة (‏fixed-asset gate صفر مراجع) | متوقع: regression منفّذ ÷ فعلي: تُقرأ نصيًا في فحصين أو لا تُقرأ، وتتطلب QA حيًا فلا تعمل في CI | `supabase/tests/*`؛ لا مطابقة في ‏`package.json`/`ci.yml` | نقلها/fixtures مكافئة داخل PGlite أو Postgres مؤقت في CI | البوابات السبع خضراء في CI |
| AUD-FUNC-H01 | App/قراءة-فقط (C-D2) | خمس شاشات تُركَّب بلا ‏`canWrite` والاعتماد على إخفاء CSS ‏(`styles.css:369-374`) و`data-write-action` مرة واحدة ‏(`InventoryPage.tsx:218`) | متوقع: تعطيل كل إجراء كتابة ÷ فعلي: أزرار بلا ‏`primary/danger` قد تبقى قابلة للنقر ولا يمنعها إلا رفض الخادم | `App.tsx:585` وما بعدها؛ توقيعات الصفحات الخمس | تمرير ‏`canWrite` وتعطيل ‏handlers؛ CSS طبقة ثانية فقط | مستخدم read-only يحاول الحفظ/التفعيل/الترحيل في الشاشات الخمس |
| AUD-FUNC-H02 | Reports/Timeline (C-D3) | زر حذف دائم ‏`delete_operation_permanently` «مع كل آثارها المحاسبية والمخزنية والنقدية» ببوابة صلاحية كتابة نوع المستند | متوقع: إلغاء/عكس متتبَّع ÷ فعلي: حذف لا رجعة منه من شاشة عرض عامة | `MovementTimelinePage.tsx:42,59,127` | حصر بدور أعلى + سبب وتدقيق، أو إزالة الحذف وإبقاء الإلغاء/العكس | محاولة حذف مرحَّل بمستخدم كتابة عادية (يجب المنع والتسجيل) |
| AUD-FUNC-H03 | Settings/Trading (C-D4) | ‏`workflowVisibleKeys` يبدأ `[]` فتختفي الأوامر/الأذون افتراضيًا، ومفتاحا المردودات بلا أثر رغم وجودهما في المنتقي | متوقع: المنتقي يصف الظهور الفعلي ÷ فعلي: الافتراضي مسار مباشر فقط (يغذّي ‏`AUD-FUNC-C01`) | `App.tsx:198`؛ `SettingsPage.tsx:136`؛ `TradingPage.tsx:172-173,178` | ربط المردودات بالمفاتيح أو حذفهما + توثيق افتراضي الأذون | حساب جديد يبدّل كل مفتاح ويطابق ظهور التبويبات الستة |

## العيوب المتوسطة Medium

| المعرف | الوحدة | الوصف (وعنصر إعادة المشكلة) | متوقع ÷ فعلي | الدليل | الحل المقترح | اختبار إعادة مطلوب |
|---|---|---|---|---|---|---|
| AUD-TECH-M01 | تسجيل الأخطاء | ‏`errorLog` بطابور ‏`localStorage` (حد 20) يحمل رابطًا كاملًا و‏stack وسياقًا حرًا بلا allowlist، وباستثناء ‏`(supabase as any)` | متوقع: تنقية (إسقاط query) وحقول مقيدة ÷ فعلي: أي سياق مستقبلي قد يصل للجدول وطابور المتصفح | `errorLog.ts:41,62-64,79,130,158-167` | تنقية الرابط وallowlist للسياق + أنواع ‏`error_logs` | خطأ بسياق تجريبي حساس وهمي لا يظهر في الجدول ولا الطابور |
| AUD-TECH-M02 | نسخ احتياطي | ‏Workflow يثبّت ‏`postgresql-client` فقط بينما السكربت يخرج بخطأ بلا AWS CLI ويرفع عبره؛ توافق إصدار ‏`pg_dump` غير مُتحقق | متوقع: تثبيت صريح وتحقق إصدار ÷ فعلي: نجاح مرتبط بصورة الـ runner | `backup.yml:37-38`؛ `backup-db.mjs:72-74,129,138-142,152,159-160` | تثبيت AWS CLI أو بديل B2 native + تسجيل إصدارَي العميل والخادم في الـmanifest | تشغيل الـ workflow كما هو في بيئة نظيفة + اختبار الاستعادة ‏(`AUD-TECH-C02`) |
| AUD-TECH-M03 | PDF/Excel | PDF وXLSX يدويان في المتصفح بلا ضغط وبحمل كامل في الذاكرة؛ PDF المشارَك صورة راستر | متوقع: ضغط/تدفق وحد حجم ÷ فعلي: تضخم حجم وذاكرة خطي مع الصفوف | `pdf.ts:90-142,181-216`؛ `export.ts:38-56,78,112-125` | DEFLATE على الأقل أو مكتبة مجرّبة + حد تصدير معلن | تصدير أكبر سجل من QA وقياس زمن/ذاكرة/حجم |
| AUD-TECH-M04 | باركود | المسح يعتمد ‏`BarcodeDetector` الأصلي فقط، بلا بديل | متوقع: مسار يعمل على Safari/iOS ÷ فعلي: إدخال يدوي/قارئ خارجي عند غياب الـ API | `BarcodeCameraScanner.tsx:23-25`؛ `package.json:73-78` | مكتبة فك ترميز خفيفة كبديل عند الغياب | مسح فعلي على Safari iOS وChrome Android بباركود حقيقي |
| AUD-TECH-M05 | شعار الشركة | الشعار في bucket عام بمسار متوقع ‏orgId+timestamp | متوقع: كتابة مقصورة على ‏`settings.manage` موثقة ÷ فعلي: عمومية القراءة مقصودة لكن سياسات الكتابة غير متحقق منها هنا | `SettingsPage.tsx:60,71-84,77` | تأكيد حي لسياسات الكتابة/الحذف أو bucket خاص بروابط موقعة | رفع/حذف شعار بمستخدم بلا صلاحية إعدادات على QA (يجب الرفض) |
| AUD-TECH-M06 | قابلية إعادة إنتاج | لا ‏`supabase/config.toml`، اعتماد Edge ‏`@supabase/supabase-js@2` عائم، ‏Wrangler غائب من الحزمة، لا ‏`engines`/‏`.nvmrc` (CI على Node 20 والمحلي 26)، وبوابة Deno مثبّتة الأسماء يدويًا | متوقع: تهيئة وإصدارات مُكوَّدة ÷ فعلي: بنية مستقبلية قد تلتقط إصدارات مختلفة صامتًا | تحقق فقدان `config.toml`؛ `username-login/index.ts:2`؛ `deno.json:1-3`؛ `package.json:79-86`؛ `ci.yml:48` | ‏ config مُصدَّر + تثبيت إصدارات + ‏Wrangler ‏devDependency + ‏`engines` ‏Node 20 + اشتقاق قائمة Edge آليًا | بناء/نشر من clone نظيف بلا أدوات عامة وتطابق الإصدارات |
| AUD-DB-M01 | إعادة بناء/ترحيلات (B-4، D-6) | ‏4 ترحيلات معتمدة على بيانات Manager الحية تُتخطى، وshims تعيد إنشاء جداول/أعمدة حية-فقط | متوقع: ‏replay نظيف = حي ÷ فعلي: مسار متخطّى + shims يدوية موثقة كفجوة | `harness.mjs:12-17,19,29-31`؛ `shims.sql:51-81`؛ `shims-post.sql:18-24`؛ `tests/db/README.md:48-50` | تحويل كائنات الـ shims إلى migrations حقيقية وعزل الأربعة خطوات بيانات ‏fixtures | ‏`test:db` نظيف بلا shims للجداول |
| AUD-DB-M02 | ‏`seed.sql` | قديم: تعليقه «بعد migrations 0001-0004» مع 301 ترحيلًا، و24 صلاحية فقط، والـharness لا يطبّقه أصلًا | متوقع: bootstrap كامل الصلاحيات ÷ فعلي: صلاحيات حية تأتي من shim فترفضها RPCs | `seed.sql:1,44-69`؛ `shims-post.sql:6`؛ `harness.mjs:40-47` | تحديث/توليد seed من المخطط أو إعلانه قديمًا بوضوح | تطبيق seed+ترحيلات على DB نظيف + دورة ترحيل كاملة |
| AUD-DB-M03 | امتيازات anon | سحب anon يلغي افتراضيات ‏`postgres` فقط ويستثني ‏`supabase_admin` باعتراف التعليق | متوقع: لا anon مستقبلًا لأي دور إنشاء ÷ فعلي: فجوة موثقة | `20261208133934:6-7,12-13` | ‏`ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin` بصلاحية مالك المشروع + فحص دوري | تقرير Supabase advisor / عدّ ‏grants |
| AUD-DB-M04 | اختبار RLS (B-8، D-5) | إعفاء متقادم في اختبار RLS يعفي جداول حقيقية الآن ‏(wallet/custom/fixed) ووثيقة تصفها شيمات | متوقع: فحص كل جدول حقيقي ÷ فعلي: غياب RLS عنها قد يُخفى | `accounting.test.mjs:70`؛ `tests/db/README.md:38-43`؛ `shims.sql:82-86` | إزالة الإعفاءات بعد تأكد RLS من migrations + تحديث الوثيقة | ‏`npm run test:db` |
| AUD-TEST-M01 | اختبار المحافظ (D-4) | فحص ‏`search_path` أجوف: يستبعد ‏`proconfig IS NULL` قبل البحث عن الغياب | متوقع: كشف أي DEFINER بلا بحث ÷ فعلي: أسوأ حالة (بلا ‏proconfig) تمرّ | `wallets.test.mjs:58-62` | عدّ NULL فشلًا وإسقاط الاستثناء | ‏`test:db` + حالة بلا ‏proconfig يجب فشلها |
| AUD-TEST-M02 | خارطة التسليم (D-9) | بنود ‏`[x]` منجزة تعتمد اختبارات rollback حية غير محفوظة كآثار قابلة لإعادة التشغيل | متوقع: أثر اختبار قابل للتحقق في repo ÷ فعلي: سرد نصي في السجل/الخارطة | `DELIVERY_ROADMAP.md:46-102`؛ مقابل روح `PROJECT_RULES.md:11` | تحويل الحاسمة لاختبارات PGlite محفوظة أو خفض الحالة إلى «تحقق حي غير مكرر» | إعادة تشغيل الاختبارات المحفوظة في CI |
| AUD-TEST-M03 | توثيق (D-7، B-3) | تناقضات أعداد وحالات: migrations بخمس قيم (77/114/132/268/301)، جداول بأربع (48/61/83/100)، حالتا Workers Builds متضادتان، وخارطة لم تُحدّث منذ 2026-12-09 | متوقع: مصدر حقيقة واحد مؤرخ ÷ فعلي: أرقام متضاربة داخل الوثائق وداخل الملف الواحد | `README.md:36-37,:60`؛ `ARCHITECTURE.md:61,:71,:129,:154`؛ `DELIVERY_ROADMAP.md:17,19,957,1005`؛ ن-1..ن-6 في تقرير D | فقرة أعداد واحدة مؤرخة من عدّ آلي + تأريخ المقاطع التاريخية | مراجعة وثائق + ‏`check:migrations` |
| AUD-TEST-M04 | حدود Production (D-8) | مدخل سجل يوثّق تطبيقًا على Production عبر MCP بلا ذكر موافقة صريحة، خلاف الحدود المعلنة | متوقع: كل لمسة Production بموافقة منفصلة موثّقة ÷ فعلي: لا إشارة لموافقة في المدخل | `PROJECT_LOG.md:1372` مقابل `PROJECT_RULES.md:9` و`README.md:31` | توثيق الموافقة/النطاق بأثر رجعي أو تصحيح المدخل + بوابة CI تمنع أي مسار Production افتراضيًا | مراجعة سجل + تأكيد غياب مسارات نشر Production في CI |
| AUD-FUNC-M01 | مخزون (C-D5) | علم ‏`stockTransferPostingEnabled=true` مصلّب بينما نص الانتظار وحارس الواجهة يوحيان بتعطيل معلّق | متوقع: علم واحد مطابق لقدرة RPC مثبتة ÷ فعلي: كود ونص متضادان ووجود ‏`post_stock_transfer` حيًا غير مثبت ثابتًا | `InventoryPage.tsx:20,31-32,185` | بعد تأكيد الـ RPC: حذف العلم والنص معًا | تحويل مخزني على QA وترحيله ومطابقة حركتي المصدر/الوجهة |
| AUD-FUNC-M02 | مراحل خارجية (C-D6) | ‏`custodyUnavailable` في الواجهة رغم وجود إنشاء/إرسال/استلام عمليات خارجية، وجدول عهدة موجود بالمخطط | متوقع: تتبّع خامات لدى الغير حتى الاستلام ÷ فعلي: العهدة بلا دفتر متاح للمستخدم | `ProductionStagesPage.tsx:23-24,98-102,107`؛ جدول ‏`subcontract_operation_custody_transactions` في `02` | تنفيذ/إتاحة واجهة العهدة أو إخفاء الشاشة بتوضيح مؤقت | عملية خارجية إرسال/استلام ومطابقة عهدة الغير مع المخزون والقيد |
| AUD-FUNC-M03 | تعهيد legacy (C-D7) | كميات تعهيد legacy مقبولة لكن غير مُرحَّلة مخزنيًا | متوقع: المقبول يدخل المخزون ÷ فعلي: أرصدة وتقارير إنتاج قد تختلف عن مخزون الأعمال القديمة | `SubcontractingPage.tsx:42,120,202` | ترحيل/backfill موثّق للـ legacy أو استثناؤها صراحة من تقارير المخزون | مطابقة رصيد صنف تعهيدي مع مجموع ‏`stock_movements` |
| AUD-FUNC-M04 | إنتاج/تعهيد (C-D8) | لا إلغاء في الواجهة لمسودة أمر إنتاج/عمل تعهيد خاطئ؛ ‏RPCs المتاحة إنشاء/اعتماد/صرف/استهلاك/تكلفة/استلام فقط | متوقع: ‏`cancel draft` بلا أثر مخزني ÷ فعلي: المسودة الخاطئة تبقى عالقة | `InternalProductionPage.tsx:143-203`؛ `SubcontractingPage.tsx:148-192` | إضافة ‏`cancel_*_draft` ‏RPCs وزر لحالة draft مع منع الإلغاء بعد الصرف | إنشاء أمر خاطئ وإلغاؤه: لا حركات ولا قيود |
| AUD-FUNC-M05 | مشتريات (C-D9) | فروقات سعر الشراء تتطلب «approval workflow» حسب نصوص الفاتورة دون مسار اعتماد ظاهر للفرق | متوقع: اعتماد موثّق قبل ترحيل الفرق ÷ فعلي: لا خطوة مخصصة والسعر يُدخل مباشرة | `PurchaseInvoicePage.tsx:46-47` | بناء خطوة اعتماد فوق عتبة أو توثيق صريح لموضع الاعتماد الحالي | فاتورة بسعر أعلى من أمر الشراء: حجب/اعتماد الفرق قبل ‏`post_purchase_invoice` |
| AUD-FUNC-M06 | ترقيم (C-D10) | ترقيم المستندات غير مفعّل في الإعدادات، وأرقام أوامر التجارة تُولَّد في المتصفح ‏`prefix-date-crypto.randomUUID().slice(0,6)` | متوقع: ترقيم خادمي متسلسل لكل فرع/نوع ÷ فعلي: توليد عميل قصير عشوائي قابل للتصادم النظري | `SettingsPage.tsx:21`؛ `TradingPage.tsx:156` | ‏RPC خادمي لتخصيص الرقم داخل معاملة إنشاء المستند | إنشاء متزامن من جهازين على QA وفحص عدم التصادم والتسلسل |
| AUD-FUNC-M07 | محاسبة (C-D11) | تبويب الحسابات مخفي رغم وجود شاشته كوديًا والافتراضي قيود يومية — ‏Low–Medium عند الوكيل C | متوقع: صيانة شجرة الحسابات بصلاحية محاسب أو بديل موثّق ÷ فعلي: الشاشة غير متاحة للمستخدم | `App.tsx:594` ‏(`hideAccounts`)؛ `AccountingPage.tsx:357,362` | إتاحة التبويب بصلاحية منفصلة أو توثيق البديل رسميًا | مستخدم محاسب يحاول فتح الحسابات وإضافة حساب |

## العيوب المنخفضة Low

| المعرف | الوحدة | الوصف | متوقع ÷ فعلي | الدليل | الحل المقترح | اختبار إعادة مطلوب |
|---|---|---|---|---|---|---|
| AUD-TECH-L01 | بيئة/توثيق | مفتاح publishable حقيقي ملتزم في `.env.example` وKeepalive يقرؤه نصيًا منه | متوقع: placeholder ÷ فعلي: تدوير المفتاح سيكسر المثال والنبضة معًا بصمت (ضمن حدود تصميم publishable) | `.env.example:5,7`؛ `keepalive.yml:32-34` | نقل قيمة النبضة إلى GitHub Variable صريح (ليست سرًا) + placeholder بالمثال | تشغيل خطوة النبضة وحدها والتحقق من HTTP 200 |
| AUD-TECH-L02 | ‏PWA/SW | اسم كاش ‏`ms-factory-shell-v2` يدوي، بلا ربط بإصدار البناء ولا مستمع ‏`controllerchange` | متوقع: إصدار تلقائي ÷ فعلي: نسيان الرفع عند تغيير shell قديم يخدم جلسات مفتوحة (يخفّفه network-first للتنقلات) | `public/sw.js:1,6,26-38,15,42-54`؛ `src/main.tsx:12-18` | حقن الاسم من Vite أو قاعدة رفع موثقة ملاصقة | نشر shell معدّل مرتين واستلام الجلسة المفتوحة دون مسح يدوي |
| AUD-TECH-L03 | WhatsApp | تحويل الأرقام المحلية إلى بادئة ‏`20` افتراضيًا | متوقع: تطبيع صريح بالدولة ÷ فعلي: سليم للسوق المصري المعلن، قيد صامت عند أرقام دول أخرى محليًا | `src/lib/whatsapp.ts:2-11` | حقل دولة/تطبيع عند التوسّع أو تحذير طول غير متوقع | روابط ناتجة لأرقام مصرية ودولية بصيغ مختلفة |
| AUD-TECH-L04 | إعدادات صغيرة | خادم dev على ‏`0.0.0.0`؛ أيقونة PWA ‏SVG واحدة بلا PNG ‏192/512؛ عميل Supabase ‏`null` صامت عند غياب ‏env | متوقع: ‏`127.0.0.1` افتراضيًا وأيقونات قياسية وفشل إقلاع صريح ÷ فعلي: بيئة خاطئة تتصرف مضلِّلًا لا مبكرًا | `vite.config.ts:6`؛ `public/manifest.webmanifest:18-31`؛ `src/lib/supabase.ts:25-36` | ‏`127.0.0.1` + أيقونات PNG + رسالة إقلاع صريحة في بناء إنتاج بلا ‏env | تشغيل بلا `.env.local`؛ تثبيت PWA من Android/Chrome |
| AUD-DB-L01 | أمان دوال (B-9) | تنفيذ ‏`private.*_impl` مباشر من ‏`authenticated` في مواضع؛ الحماية بفحوص داخل كل دالة | متوقع: ‏wrappers ‏public فقط ÷ فعلي: سطح أوسع لكنه مفحوص داخليًا | مثال `20261204111356:94-97` | سحب EXECUTE من ‏impls تدريجيًا مع اختبارات | اختبارات RPCs القائمة + فحص سلبي للتنفيذ المباشر |
| AUD-TEST-L01 | شجرة/بوابات (D-10) | نتيجة ‏`check:all` اليوم تعتمد جزئيًا على نسخة شجرة من ‏`check-account-housing` غير الملتزمة؛ قائمة Edge في CI مثبّتة يدويًا | متوقع: ‏HEAD وحده قابل للتحقق ÷ فعلي: فحص من الشجرة ودالة مستقبلية قد تفلت | `git status`؛ `ci.yml:48` | التزام الفحص أو إرجاعه + اشتقاق قائمة Edge آليًا من المجلد | ‏`check:all` على شجرة نظيفة + ‏`deno check` |
| AUD-TEST-L02 | توثيق تصميم (D-11) | بقايا نصية متعاكسة ظاهريًا بعد تتمة 2026-12-13 في §9 من أساس التصميم | متوقع: حالة واحدة واضحة ÷ فعلي: فقرة «فجوات متبقية» فوق التتمة التي أغلقتها وصف جودة «جزئية» بعد إعادة هيكلة كاملة | `DESIGN_FOUNDATION.md:~283,293,296` | حذف الفقرة القديمة أو وسمها «أُغلقت بالتتمة» وتوحيد حالة الصف | مراجعة وثيقة |
| AUD-FUNC-L01 | بيانات رئيسية (C-D12) | كتابات مباشرة على جداول المنتجات/المخازن/الوحدات بدل RPCs، وتركيب شاشة الوحدات غير واضح ثابتًا | متوقع: نموذج RPC الموحّد (صلاحية+تدقيق+تحقق خادمي) ÷ فعلي: ‏DML مباشر يعتمد كليًا على RLS وشاشة قد تكون يتيمة | `ProductsPage.tsx:302,352,359`؛ `WarehousesPage.tsx:55,61`؛ `UnitsPage.tsx:38` | تغليف تدريجي بـ RPCs + تأكيد mount الوحدات أو حذفها | مستخدم محدود يحاول تعديل منتج/مخزن/وحدة (رفض + تدقيق) |
| AUD-FUNC-L02 | نصوص/تحويل (C ملاحظات) | نص ‏`demoNotice` قديم بلا استخدام ظاهر، وعامل تحويل افتراضي ‏`\|\|1` يمرّر وحدة بلا mapping كأساسية بصمت | متوقع: حذف النص وتحذير عند غياب التحويل ÷ فعلي: احتمال كمية بسعر/وحدة خاطئة عند غياب الـ mapping | `src/i18n.ts:80`؛ `TradingPage.tsx:132` | حذف النص أو توثيقه + تحذير واجهة عند ‏factor مفقود بديلًا عن الصمت | سطر أمر بوحدة بلا mapping: يجب التحذير لا التمرير الصامت |

## قائمة المخاطر العليا (قراءة تنفيذية)

| الخطر | العيوب المرتبطة | الأثر إن تُرك |
|---|---|---|
| نشر/تشغيل على البيئة الخطأ | ‏AUD-TECH-C01، AUD-TEST-M04 | عمل حقيقي على قاعدة تطوير أو العكس — نمط حادثة سابقة موثقة (26 migration على Production) |
| فقدان بيانات مالية غير قابل للاسترجاع | ‏AUD-TECH-C02، AUD-TECH-M02 | لا نسخ إنتاج مفعّل ولا استعادة مختبرة |
| مخزون خاطئ بصمت | ‏AUD-FUNC-C01، AUD-FUNC-M03، AUD-FUNC-L02 | خصم/إدخال مزدوج وكميات legacy خارج المخزون وبلا تنبيه |
| حذف/تعديل بلا ضبط كافٍ | ‏AUD-FUNC-H02، AUD-FUNC-H01، AUD-TECH-H02 | حذف نهائي من شاشة عرض، أزرار قراءة-فقط فعّالة، تحديث مستخدم مبتور |
| بوابات جودة لا تحمي فعليًا | ‏AUD-DB-C01، AUD-TEST-H01، AUD-TEST-H02، AUD-TEST-M01 | CI أحمر اليوم، و57 فحصًا نصيًا قد تخفي سلوكًا معطّلًا |
| انجراف مخطط/أنواع بلا انعكاس | ‏AUD-DB-H01، AUD-DB-M01، AUD-DB-M02، AUD-TECH-M06 | ثلث سطح DB غير مُنمّط، و‏replay ≠ حي، وإعدادات خارج المستودع |
| قرارات على وثائق متناقضة | ‏AUD-TEST-M03، AUD-TEST-M02، AUD-BASE-001 | أعداد وحالات متضاربة وخط أساس متحرك يمنعان إسناد النتائج |

## ما لم يُثبت في هذا التدقيق

‏`npm run build` وفحص Deno وأي فحص حي/متصفح لم تُنفَّذ (سُجّلت صراحة في `00` §5)؛ سياسات RLS الحيّة على QA/Production وصلاحيات Storage لم تُتحقق حيًا؛ ونتائج التنفيذ الوحيدة الملزمة هي: ‏`typecheck` PASS، ‏`check:all` PASS (بطبقة شجرة)، ‏`check:css-conflicts` PASS، ‏`test:db` ‏FAIL ‏21/22 — ولا يُعلن أي عيب أعلاه مغلقًا قبل اختبار إعادته الموثّق على شجرة نظيفة مطابقة للـ commit.



## Superseding live source/CI revalidation — 2026-12-21 13:35 +02

This section supersedes stale historical reproductions above where current source or live evidence has since changed. It does not waive runtime acceptance or owner approval gates.

| Historical finding | Current evidence | Current disposition |
|---|---|---|
| AUD-TECH-C01 — environment isolation | `scripts/check-env-isolation.mjs` now fails closed for Production and unknown refs and requires explicit QA opt-in; Cloudflare Preview build trigger uses the Test Supabase URL and `wrangler.dev.jsonc`; Production build trigger is disabled by an approval sentinel. CI and Preview build gates passed on `569e0401314633361e1c7538f522015a91b24f31`. | **Mitigated, not fully closed**: still retain a future artifact-level cross-environment bundle assertion and negative cross-deploy test. No Production deploy/config change performed. |
| AUD-TECH-C02 — Production backup/restore | `.github/workflows/backup.yml` is present on `main`; prior run `50697183276` uploaded Production dump, downloaded it, verified SHA-256/size and completed isolated Supabase PostgreSQL restore with 103 public tables and 2 organizations. | **Closed for the documented backup/restore proof**. Do not claim a newer scheduled backup without a fresh successful run record; keep routine monitoring. |
| AUD-DB-C01 — DB invariants 21/22 | GitHub run `50786830734` for current main completed SUCCESS; `db-invariants` job is green. | **Historical failure superseded by current green CI**. Keep the invariant suite mandatory. |
| AUD-TECH-H01 — Edge Function CORS | Current `admin-create-user` and `username-login` sources define explicit allowlists for Production, Preview and local development; deployed Test/Production source matches `main`. | **CORS wildcard finding superseded**. Brute-force/rate-limit runtime validation remains open; do not claim rate limiting is proven. |
| AUD-TECH-H02 — user update partial writes | Current `admin-create-user` snapshots profile/roles/branches/module access and restores them on mid-update failure; rollback failures are logged and surfaced. Source matches deployed Test/Production versions. | **Source-level mitigation present**. Runtime fault-injection and rollback verification with a disposable Test identity remain open. |
| AUD-TECH-H03 — security headers | `public/_headers` exists with CSP, nosniff, frame denial, referrer and permissions headers. | **Source-level mitigation present**. Verify actual response headers and PDF/print compatibility during interactive browser UAT. |
| AUD-TECH-H04 — keepalive mutates periods | Current `.github/workflows/keepalive.yml` performs only a PostgREST GET heartbeat and contains no period-renewal RPC. | **Historical mutation finding superseded**. Continue to keep this workflow read-only. |

### Current Preview/CI evidence
- Main HEAD at the time of verification: `569e0401314633361e1c7538f522015a91b24f31`; CI `50786830734` all three jobs successful.
- Preview build `4e771758-6744-4851-9844-e9802ffd3ff4` built that exact SHA and deployed Preview Worker v281 (ID `3547ee94-512f-4f20-ac42-65d7bdb5c4b3`) at 100% traffic. Production remains v363, unchanged.
- Test database security recheck: 103/103 public base tables have RLS; zero anon SELECT grants on public tables; zero public SECURITY DEFINER routines.
- Test performance info findings include unused indexes after the requested data cleanup and no PK on the internal archive table. Do not remove application indexes from an empty Test project; no schema change was made.

### Findings deliberately left open / deferred
- AUD-FUNC-C01 (direct invoice vs receiving/delivery double inventory path), stock/FIFO/GL reconciliation, and any warehouse matching are not changed in this phase per owner instruction; revisit only after Manager import and owner notice.
- R1 migration-ledger source/effect reconciliation remains open; no migration repair, ledger DML, replay or DDL.
- PostgREST exposed-schema allowlist needs independent confirmation; owner previously stated `private` is unchecked, but the connector cannot independently read the Dashboard allowlist. Do not mass-revoke authenticated private grants.
- Interactive UI/responsive UAT and user-management runtime fault-injection remain open due missing browser interaction and disposable Test identity.
- Leaked Password Protection warning remains owner-accepted as a paid-plan limitation and is not an outstanding remediation.
- Overall release status remains **NOT READY** until the remaining external/runtime gates are satisfied.
