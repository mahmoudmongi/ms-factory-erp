# خريطة الوحدات وسير العمل والتكاملات — MS Factory ERP

> **لقطة تاريخية — لا تصف الحالة الحالية.** هذا الملف محفوظ كسجل تدقيق قديم فقط. الحالة الحالية في `docs/FINAL_DELIVERY_REVIEW_2026-12-21.md` و`docs/UAT_2026-12-21.md` و`PROJECT_LOG.md` و`README.md` و`docs/ARCHITECTURE.md`.


> المصدر: تقريرا الوكيلين A (تقني/تكاملات) وC (وظيفي/سير عمل)، على خط الأساس `cdb7447` مع إعادة فحص صريحة للملفات المتغيرة في `881e668`. كل حكم وظيفي من الكود الثابت — وجود الشاشة لا يعني اكتمال الوظيفة. العيوب برقم موحد في `04-RISK-AND-DEFECT-REGISTER.md`.

## 1) الأساس التقني (الوكيل A)

| البند | القيمة | الدليل |
|---|---|---|
| الحزمة | `ms-factory-erp` ‏0.1.0، خاصة (private)، ESM | `package.json:2-5` |
| مكتبات التشغيل | React‏ 19.0.0، ‏`@supabase/supabase-js`‏ 2.89.0، ‏`lucide-react`‏ 0.468.0 | `package.json:73-78` |
| تطوير/اختبار | Vite‏ 6.4.6، TypeScript‏ 5.7.3، ‏`@electric-sql/pglite`‏ ^0.6.3 | `package.json:79-86` |
| سكربتات | `dev`/`build`/`typecheck`/`preview` + ‏`prebuild` = ‏`check:all` قبل كل بناء؛ لا سكربت نشر ولا اعتماد `wrangler` في الحزمة | `package.json:6-11` |
| صرامة TS | ‏`strict` + ‏`noUnusedLocals/Parameters` (تطبيق وبنية)، مع ‏`skipLibCheck: true` | `tsconfig.app.json:4-18` |
| الدخول | ترتيب CSS ثابت، تثبيت locale التاريخ، تسجيل أخطاء عام، StrictMode | `src/main.tsx:4-8,21-27` |
| PWA | Service Worker في Production فقط، لا يخزّن أي رد cross-origin/Supabase، كاش shell + ‏`/assets/` باسم يدوي `ms-factory-shell-v2` | `src/main.tsx:12-18`؛ `public/sw.js:1-2,41-55` |
| نقاط إيجابية | مرفقات على bucket خاص بروابط موقّعة قصيرة العمر وحجز RPC قبل الرفع ‏(`src/lib/attachments.ts:11,98-155`)؛ أسرار النسخ من env فقط مع تنقية الرابط في السجلات ‏(`scripts/backup-db.mjs:49-51,59,124`)؛ رسائل فشل دخول موحّدة ضد enumeration ‏(`username-login/index.ts:12,15,21`) |  |

## 2) التكاملات الخارجية (الوكيل A)

| النظام | الغرض | يُكوَّن في | إدارة الأسرار | المخاطرة المرتبطة |
|---|---|---|---|---|
| Supabase Auth عبر Edge | دخول باسم مستخدم: جلب البريد داخليًا ثم password grant وإعادة tokens | `supabase/functions/username-login/index.ts:11-22`؛ `src/modules/auth/AuthPage.tsx:89-102` | `SUPABASE_URL`/`SERVICE_ROLE_KEY`/`ANON_KEY` خادميًا | ‏`AUD-TECH-H01` (CORS/rate-limit) |
| جلسة المتصفح | Persist/auto-refresh، تخزين حسب «تذكّرني» | `src/lib/supabase.ts:8-35` | Publishable key في المتصفح فقط ‏(`:4-5`) | ‏`AUD-TECH-H03` (Web Storage) |
| PostgREST | كل البيانات التشغيلية بـ `.from()` ونوع `Database`؛ عميل `null` عند غياب env | `src/lib/supabase.ts:25-36` | ‏`VITE_SUPABASE_URL`/`PUBLISHABLE_KEY` | ‏`AUD-TECH-C01` (حقن وقت البناء) |
| RPC (Postgres) | ترحيل/حجز ذرّي (مثال: مرفقات حجز ← رفع ← finalize) | `src/lib/attachments.ts:98-129` | صلاحيات Postgres/RLS | سليم تصميميًا؛ التحقق الحي خارج النطاق |
| Realtime | ‏`postgres_changes` مفلترة بـ `branch_id` | `src/lib/realtime.ts:10-46,53-75` | جلسة المستخدم | ثقة بفرع العميل النشط ‏(`:60,114`) |
| Storage — مرفقات | Bucket خاص، signed URLs ساعة، حد 20MB وأنواع محددة | `src/lib/attachments.ts:11-24,148-155` | RLS تخزين (غير مُتحقق حيًا) | تصميم جيد رهين بسياسات الخادم |
| Storage — شعار الشركة | قراءة/رفع عام عبر `getPublicUrl` | `src/modules/settings/SettingsPage.tsx:60,71-84` | لا سر | ‏`AUD-TECH-M05` |
| Edge ‏`admin-create-user` | إنشاء/تحديث مستخدمين بأدوار وفروع بصلاحية `users.manage` | `supabase/functions/admin-create-user/index.ts:9-111` | Service-role خادميًا فقط ‏(`:9-12`) | ‏`AUD-TECH-H02` |
| كاميرا باركود | ‏`getUserMedia` + ‏`BarcodeDetector` أصلي، بلا مكتبة فك | `src/components/BarcodeCameraScanner.tsx:18-32` | لا سر؛ يحتاج HTTPS | ‏`AUD-TECH-M04` |
| WhatsApp | رابط `wa.me` فقط، بلا API رسمية | `src/lib/whatsapp.ts:6-11` | لا سر | ‏`AUD-TECH-L03` |
| PDF/طباعة | PDF شبكي يدوي + مسار طباعة A4 نصي | `src/lib/pdf.ts:54-261` | لا سر | ‏`AUD-TECH-M03` (راستر غير قابل لاختيار النص) |
| Excel/CSV | ‏XLSX يدوي (OOXML) بلا مكتبة؛ Dashboard يصدّر CSV | `src/lib/export.ts:34-126`؛ `DashboardPage.tsx:324` | لا سر | ‏`AUD-TECH-M03` |
| Backblaze B2 | ‏`pg_dump -Fc` + manifest بـ SHA-256 عبر AWS CLI/S3، احتفاظ 30 يومًا | `scripts/backup-db.mjs:4-160` | `DATABASE_URL` و`B2_*` من env/GitHub Secrets فقط | ‏`AUD-TECH-C02` + ‏`AUD-TECH-M02` |
| Cloudflare Workers | Static Assets من `dist/` + SPA fallback، ملفا إعداد بالاسم فقط | `wrangler.jsonc:3-9`؛ `wrangler.dev.jsonc:3-9` | لا `vars` بيئة في أيٍّ منهما | ‏`AUD-TECH-C01` |
| GitHub Actions | CI (‏`ci.yml:10-67`) + Backup وKeepalive (الجدولة من الفرع الافتراضي فقط) | `.github/workflows/*.yml` | GitHub Secrets | ‏`AUD-TECH-C02/H04` |
| تسجيل الأخطاء | جدول `error_logs` + طابور `localStorage` | `src/lib/errorLog.ts:27-196` | جلسة المستخدم | ‏`AUD-TECH-M01` |
| استيراد Manager.io | ملفات CSV يدوية، بلا أي API | `src/modules/settings/ManagerCsvIntake.tsx:19,129-148` | لا سر | رهين بصيغة تصدير خارجية ثابتة (‏`AUD-DB-M01`) |

## 3) البيئات

| البيئة | الواجهة/Worker | Supabase | ملاحظات |
|---|---|---|---|
| محلية | ‏`npm run dev` على ‏`0.0.0.0:5173` ‏(`vite.config.ts:6`) | QA‏ `kgnucuzqiauufyiageez` (‏`.env.example:2,6`) | ‏`.env.local` غير متتبع؛ لم تُقرأ قيمه في التدقيق |
| QA Dev Worker | ‏`ms-factory-erp-dev` ‏(`wrangler.dev.jsonc:3`) | QA | نفس آلية البناء؛ الـ Worker بلا vars — انظر ‏`AUD-TECH-C01` |
| Prod Worker | ‏`ms-factory-erp` ‏(`wrangler.jsonc:3`) | Production‏ `zscquwqjcjdzswbwzvsc` | لم يُتحقق حيًا؛ لا فصل تقني بين البناءين |
| Supabase (مشروعان) | — | QA أعلاه + Production (معرّف معلن في `scripts/check-env-isolation.mjs:7`) | لا يوجد `supabase/config.toml` في المستودع (‏`AUD-TECH-M06`)؛ لم يُتصل بأيٍّ منهما |

## 4) الوحدات والشاشات والأثر الخلفي الحقيقي (الوكيل C)

| الوحدة | الشاشات/سير العمل الرئيسي | الأثر الخلفي الفعلي (RPC/جدول) | صلاحيات وإخراج |
|---|---|---|---|
| Dashboard | مؤشرات قابلة للنقر وتفصيل، تبويبا لوحة/تحليلات | قراءة aggregates و`get_treasury_balances` ‏(`DashboardPage.tsx:120`) | بلا كتابة |
| Auth | دخول باسم مستخدم + استعادة كلمة مرور | Edge ‏`username-login` ‏(`AuthPage.tsx:89`)؛ ‏`resetPasswordForEmail` ‏(`:104`) | لا تسجيل ذاتي |
| Users | مستخدمون/أدوار/صلاحيات وحدات وفروع | إنشاء عبر `admin-create-user` ‏(`UsersPage.tsx:98`)؛ قراءة ‏`profiles/roles/permissions/user_module_access` ‏(`:50-57`) | إدارة مركزية |
| Sales orders | أمر بيع Draft ← اعتماد | ‏`create_draft_trade_document` ‏(`TradingPage.tsx:157`)، ‏`approve_sales_order` ‏(`:140`) | ‏`canWrite` من App؛ الاعتماد بلا أثر مخزني |
| Sales invoice | فاتورة one-step أو Draft ← Post، تعديل مرحّلة | ‏`create_sales_invoice_one_step :314`، ‏`post_sales_invoice :348`، ‏`cancel :353`، ‏`edit_posted :378` ‏(`SalesInvoicePage.tsx`) | طباعة/مشاركة PDF ‏(`:415-423`) وExcel ‏(`:431`)؛ انظر ‏`AUD-FUNC-C01` |
| Sales delivery | إذن تسليم Draft ← Post | ‏`create_sales_delivery_draft :87`، ‏`post_sales_delivery :99` ‏(`SalesDeliveryPage.tsx`) | خصم مخزون عند الترحيل فقط |
| Purchase invoice / Receiving | فاتورة مورد one-step؛ إذن استلام Draft ← Post | ‏`create_purchase_invoice_one_step :443`، ‏`post_purchase_invoice :500`؛ ‏`create_purchase_receipt_draft/post_purchase_receipt :138,151` | المقبول فقط يدخل المخزون |
| Returns | مرتجعا بيع/شراء + سند نقدي للتسوية | ‏`create_*_return_draft :240`، اعتماد/ترحيل/إلغاء ‏`:253,300`، سند نقدي ‏`:281` ‏(`ReturnsPage.tsx`) | ‏`canTreasuryView/canSettle :90` |
| Products | أصناف/Variants/صور/باركود | كتابة مباشرة ‏`products :302,352` و`product_variants :359` + ‏`create_product_for_warehouse :310` ‏(`ProductsPage.tsx`) | ‏`canWrite` موجود؛ طباعة باركود ‏`:397`؛ انظر ‏`AUD-FUNC-L01` |
| Warehouses | مخازن | ‏`insert/update warehouses :55,61` ‏(`WarehousesPage.tsx`) | بلا `canWrite` prop — ‏`AUD-FUNC-H01` |
| Inventory | أرصدة/حركات/تحويلات/جرد/FIFO | تحويل Draft ‏`insert :200-201` ← ‏`post_stock_transfer :189`؛ جرد ‏`post_stock_count :181`؛ ‏`inventory_fifo_aging :85` | بلا `canWrite` prop؛ Excel ‏`:206`؛ علم ترحيل متناقض ‏`AUD-FUNC-M01` |
| Units | وحدات قياس | ‏`update units_of_measure :38` ‏(`UnitsPage.tsx`) | ‏`canWrite=false` افتراضي ‏(`:14`)؛ تركيب الشاشة غير مؤكد ثابتًا |
| Parties | أطراف وكشف حساب | أرصدة مشتقة لا يدوية ‏(`PartiesPage.tsx:22`)؛ كشف ‏`:66-67` | طباعة/مشاركة ‏(`:9`) وExcel |
| Internal production | BOM/أمر/صرف/استهلاك/تكلفة/استلام | ‏`create_bom_with_variant :143`، ‏`release :171`، ‏`issue :182`، ‏`usage :193`، ‏`receive_output :203` ‏(`InternalProductionPage.tsx`) | بلا `canWrite` prop؛ لا إلغاء مسودة ‏`AUD-FUNC-M04` |
| Subcontracting | عمل تعهيد وعهدة خامات | ‏`create_subcontract_job :148`، ‏`dispatch_materials :162`، ‏`receive_output :192` ‏(`SubcontractingPage.tsx`) | بلا `canWrite` prop؛ legacy ‏`AUD-FUNC-M03` |
| External stages | عمليات خارجية (تطريز/طباعة) | ‏`create_external_*_operation :98` وdispatch/receive ‏`:100-102` ‏(`ProductionStagesPage.tsx`) | props كتابة ‏(`:26`)؛ دفتر عهدة غير متاح ‏`AUD-FUNC-M02` |
| Quality | فحص/عيوب/تصنيف/Rework | ‏`create/finalize/cancel_quality_inspection :123,132,137`؛ Rework مواد/تكلفة/إكمال ‏`:164-197` ‏(`QualityPage.tsx`) | صلاحيات داخلية `canInspect/canApprove/canRework` |
| Accounting | قيود يومية/فترات/تقارير/مراكز تكلفة | قيود Draft/Post/Reverse/Cancel ‏(`AccountingPage.tsx:305-346`)؛ تقارير ‏`:167-178` | تبويب الحسابات مخفي ‏`hideAccounts` ‏(`App.tsx:594`) — ‏`AUD-FUNC-M07` |
| Budgets / Fixed assets | موازنة مالية؛ أصول ثابتة وإهلاك واستبعاد | ‏`create_financial_budget :79` وحفظ/اعتماد/إغلاق ‏`:92-125`؛ ‏`create_fixed_asset :57`، إهلاك دفعي ‏`:67`، استبعاد ‏`:80` | تسجيل الأصل لا يرحّل شراءه ‏(`:17-18`) |
| Treasury | سندات/تحويلات/بنوك/محافظ/مطابقة بنكية | Draft/Approve/Post/Cancel وتحويلات ومطابقة ‏(`TreasuryPage.tsx:363-515`) | طباعة/مشاركة ‏(`:508-515`)؛ محفظة تتحول إلى ‏`legacy_bank_account_id :471` |
| HR | موظفون/حضور/إجازات/سلف/رواتب | ‏`calculate/approve/post payroll :150`؛ صرف منفصل ‏`:151-152`؛ إجازة ‏`:149` وسلف ‏`:134` ‏(`HRPage.tsx`) | Props دقيقة ‏(`:35`) |
| Reports / Timeline | 23 تقريرًا + خط زمني للحركات | تقارير من جداول/RPCs مع Excel ‏(`ReportsPage.tsx:13,53`)؛ Timeline ‏`MovementTimelinePage.tsx:113-141` | حذف نهائي ‏(`:127`) — ‏`AUD-FUNC-H02` |
| Settings | شركة/فروع/ظهور مسارات العمل/ترقيم/استيراد | إضافة فرع ‏(`SettingsPage.tsx:97`)؛ منتقي ظهور ‏`:136` | ترقيم مستندات معطّل ‏(`:21`) — ‏`AUD-FUNC-M06` |

## 5) خرائط دورات العمل (حدود Draft/Post)

- **مبيعات:** ‏`sales_order (draft) → approve_sales_order [بلا مخزون] → sales_delivery (draft) → post_sales_delivery [خصم مخزون]`؛ ومسار مستقل: ‏`sales_invoice (draft/one-step) → post_sales_invoice [مخزون + قيد + ذمة]` — الجمع بين المسارين بلا ربط = ‏`AUD-FUNC-C01`.
- **شراء/استلام:** ‏`purchase_order (draft) → approve [بلا مخزون] → purchase_receipt (draft) → post [إدخال المقبول فقط]`؛ أو ‏`purchase_invoice (one-step) → post [مخزون + قيد + ذمة مورد]`.
- **مخزون:** ‏`stock_transfer (draft) → post_stock_transfer [حركة مصدر/وجهة]`؛ جرد: ‏`counting → lines → post_stock_count [تسوية]`. الأرصدة مشتقة من `stock_movements` دائمًا (انظر `02`).
- **تصنيع داخلي:** ‏`BOM → production_order → release → issue [صرف خامات] → usage [مستهلك/مرتجع/هالك] → costs → receive_output [مقبول للمخزون، مرفوض هالك]`.
- **تعهيد وعمليات خارجية:** ‏`job → dispatch_materials [عهدة الغير] → usage → costs → receive`؛ بديل بلا خامات ‏`complete_without_materials`؛ المراحل الخارجية create/dispatch/receive دون دفتر عهدة متاح في الواجهة ‏(`AUD-FUNC-M02`) رغم وجود جدول عهدة في المخطط (انظر `02`).
- **جودة/Rework:** ‏`inspection (draft) → defect lines → finalize [مقبول/إصلاح/هالك] → rework materials/costs → complete → إعادة فحص`؛ كمية الإصلاح خارج المخزون حتى إعادة الفحص.
- **محاسبة:** ‏`journal (draft) → post → reverse/cancel`؛ موازنة ‏`create → lines → approve → vs_actual`؛ أصل ثابت ‏`register → depreciation batch → dispose`.
- **خزينة/محافظ:** ‏`voucher (draft) → approve → post [صندوق/بنك/محفظة إلكترونية]`؛ ‏`transfer (draft) → post`؛ مطابقة بنكية عبر RPC منفصلة.
- **موارد بشرية/رواتب:** ‏`attendance/leave review → payroll calculate → approve → post [قيد] → disbursement create/approve/post [أثر نقدي لاحق]` — فصل المرحلتين من نقاط القوة.
- **أطراف/تسوية:** رصيد الطرف مشتق من مستندات وقيود مرحَّلة؛ التسوية بسند خزينة أو سند نقدي مرتجع، لا تعديل يدوي للرصيد.

## 6) إعادة فحص الـ commit ‏`881e668` (الوكيل C على الكود الجديد)

| المنطقة | الحكم | الدليل والمتبقّي |
|---|---|---|
| Trading: منتقي وحدة سطور الأوامر | **مغلقة كوديًا، جزئية التحقق** | ‏`TradingPage.tsx:131-132,150-151,157,53,183,186` تحويل `quantity*factor` و`price/factor` عند الإنشاء وتعديل السطر؛ لكن نص الـ commit يقرّ أن نافذة الأوامر لم تُختبر حيًا لكونها `workflow-gated`، و`:132` يعيد `1` بصمت عند غياب mapping ‏(`AUD-FUNC-L02`) |
| BOM: حذف سطر | **مغلقة** | ‏`InternalProductionPage.tsx:225` زر حذف/Remove line معطّل عند سطر واحد، على مسودة محلية قبل ‏`create_bom_with_variant :143` |
| Quality: جداول | **مغلقة عرضيًا** | ‏`QualityPage.tsx:234,238,243,266,270` كلها `catalog-table-panel > table-wrap` بلا تغيير handlers/RPCs/صلاحيات |

## 7) ملاحظات وظيفية متفرقة

- مسارات أوامر وأذون البيع/الشراء مخفية افتراضيًا (`workflowVisibleKeys` يبدأ `[]`) — ‏`AUD-FUNC-H03`.
- لا إلغاء لمسودات الإنتاج/التعهيد الخاطئة — ‏`AUD-FUNC-M04`.
- فروقات أسعار الشراء بلا مسار اعتماد ظاهر رغم نصوص الواجهة — ‏`AUD-FUNC-M05`.
- أرقام أوامر التجارة تُولَّد في المتصفح — ‏`AUD-FUNC-M06`.
