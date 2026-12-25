# 09 — UI/UX REFERENCE · MS Factory ERP

## 1) القشرة العامة
- **RTL افتراضي** (`dir` يُضبط حسب اللغة)، عربي افتراضي وإنجليزي كامل؛ `TranslationKey = keyof typeof translations.ar` ⇒ أي مفتاح جديد يجب أن يُضاف للغتين في `src/i18n.ts` وإلا فشل `tsc`.
- **الشريط الجانبي** (`nav`): 14 عنصرًا مرتّبًا حسب `navigation` في `App.tsx` — `dashboard, sales, purchases, warehouses, manufacturing, parties, accounting, treasury, vouchers, reports, timeline, hr, users, settings` — قابل لإعادة الترتيب/الإخفاء من الإعدادات (`ms-factory-navigation-order`, `ms-factory-navigation-visible`).
- **شريط علوي:** اسم المنشأة/الشعار (`branding`), جرس الإشعارات (`NotificationBell` — realtime + `notifications_*` RPCs), مبدّل اللغة، مبدّل الثيم، الفرع النشط، قائمة الخروج (`.signout-button`).
- **تبويبات مساحة العمل:** تظهر عندما >1 تبويب؛ النقر الأوسط/الضغط المطوّل يفتح تبويبًا مستقلًا؛ زر إغلاق لكل تبويب.
- **شارة «قراءة فقط»:** تظهر عند `data-readonly="true"` على `<main>` وتُشتق من `moduleAccessLevels[activeModule]==="read"`.
- **سطح مكتب/جوال:** الجداول تتحول إلى كروت عند ≤760px.

## 2) خريطة الشاشات
| الصفحة (`?page=`) | الملف | المحتوى الرئيسي |
|---|---|---|
| `dashboard` | `modules/dashboard/DashboardPage.tsx` | كروت قابلة للترتيب/الإخفاء (قائمة موحّدة في `App.tsx`)، رسوم، اختصارات إنشاء سريعة، تنقيب (`dashboardDrilldown`) |
| `sales` | `modules/trading/TradingPage.tsx` (kind=sales) | تسلسل: عروض أسعار ← أوامر بيع ← تسليمات ← فواتير ← مرتجعات + سجل موحّد |
| `purchases` | نفس الحاوية (kind=purchases) | أوامر شراء ← استلامات ← فواتير ← مرتجعات |
| `warehouses` (3 تبويبات) | `WarehousesPage` / `ProductsPage` / `InventoryPage` | المخازن · الأصناف · حركات وأرصدة المخزون |
| `manufacturing` (4 تبويبات) | `ProductionPage` (inHouse/subcontracting/quality) + `ProductionStagesPage` | داخلي · لدى الغير · مراحل التشغيل الخارجية · الجودة |
| `parties` | `PartiesPage` | عملاء/موردون/متعهدون + أرصدة + كشوف |
| `accounting` | `AccountingPage` + `BudgetsPage` + `FixedAssetsPage` | القيود (يدوية/آلية)، دليل الحسابات، الفترات، مراكز التكلفة، القوائم، الموازنات، الأصول |
| `treasury` | `TreasuryPage` (تبويبات) | السندات · التحويلات · الخزائن/البنوك/المحافظ · كشف الحساب |
| `vouchers` | `TreasuryPage vouchersOnly` | سندات القبض/الصرف فقط |
| `reports` | `ReportsPage` + `ReportSourceDetail` | 24 تقريرًا + فتح المستند المصدر من أي صف |
| `timeline` | `MovementTimelinePage` | سجل حركات موحّد مع استعادة/حذف نهائي محكوم |
| `hr` | `HRPage` | موظفون/حضور/إجازات/سلف/رواتب/صرف |
| `users` | `UsersPage` | إنشاء/تعديل مستخدمين، أدوار، وصول وحدات وفروع |
| `settings` (9 تبويبات) | `SettingsPage` | بيانات المنشأة · الفروع · العملات · المظهر · وحدات القياس · أنواع الأصناف · دليل الحسابات · الأمان · أدوات الاستيراد (+ سجل الأخطاء) |

## 3) المكوّنات المشتركة وسلوكها
| المكوّن | الوظيفة |
|---|---|
| `SearchSelect` / `searchableSelect.ts` | تحويل كل `<select>` إلى قائمة قابلة للبحث (تركيب عالمي) |
| `ProductPicker` | اختيار صنف مع متغيّر/وحدة ومخزون |
| `DateInput` / `dateInputLocale` | تقويم موحّد (أرقام غربية) |
| `DateRangeFilter` | اليوم/الأسبوع/الشهر/السنة/مخصص — **الضغط الثاني على الفترة النشطة يعيد الفترة السابقة** (سلوك محمي بقاعدة واختبار) |
| `MoneyInput` | إدخال مبالغ بمنزلتين، `tabular-nums` |
| `TableColumnPicker` | إظهار/إخفاء أعمدة كل جدول وحفظه محليًا |
| `SortDirectionButton` | ترتيب تصاعدي/تنازلي موحّد |
| `GlobalContainsFilter` | بحث نصي عام على مستوى الصفحة |
| `ExcelImportButton` + `xlsxImport.ts` | استيراد Excel (بدون مكتبة) |
| `WorkspaceErrorBoundary` | عزل خطأ تبويب عن الشجرة كلها |
| `ConfirmDialog` + `confirmDialog.tsx` | تأكيد موحّد (بديل `confirm`) |
| `ShareDocumentMenu` + `pdf.ts` | طباعة A4 / مشاركة PDF / واتساب |
| `attachments.tsx` | معرض مرفقات وصور |
| `BarcodeCameraScanner` | مسح باركود بالكاميرا |
| `NotificationBell` | إشعارات حيّة |
| `ReportSourceDetail` | فتح المستند/القيد المصدر من تقرير |

## 4) نظام التصميم المُلزِم (من `PROJECT_RULES.md` + `docs/DESIGN_FOUNDATION.md`)
| الزر/العنصر | الصنف | اللون |
|---|---|---|
| تصدير Excel | `.export-excel-button` | أخضر فاتح (كل الشاشات) |
| مسح الفلاتر | `.clear-filters-button` | وردي |
| الخروج | `.signout-button` | وردي نهارًا / أحمر ليلًا |
| المحدد النشط | `.selected` | أزرق صلب بنص أبيض |
| حفظ/إضافة/ترحيل | `.primary` | لون أساسي |
| المستندات | طباعة ← مشاركة PDF ← إغلاق | نصوص صريحة لا أيقونة فقط |
| أكواد Manager | `.shortDocumentNumber` | عرض مختصر دون مساس بالقيمة المخزّنة |

- **الخط:** `"Times New Roman", "Noto Naskh Arabic", "Traditional Arabic", serif` — تغييره يحتاج موافقة صريحة.
- **طبقات CSS ثلاث فقط** بالترتيب: `styles.css` ← `mobile-ux-overrides.css` ← `ux-polish.css`؛ مالك واحد لكل (`@media`+selector+property)؛ `check:css-conflicts` حارس.
- **الثيم:** `html[data-theme="dark"]` — 274 قاعدة عبر الطبقات الثلاث؛ الحالة في `localStorage["ms-factory-theme"]`.
- **نقاط التوقف الفعلية (عدّ الإعلانات):** 760px (55 إعلانًا — النقطة الأساسية)، 650px (10)، 900px، 700px، 560px، 480px، 380px (4)، 761–1100px (3)، `print` (4)، `prefers-reduced-motion`.
- **أرقام مالية:** `tabular-nums` بعشريات ثابتة؛ المبالغ تُعرض عبر `money.ts` (إشارات الأطراف تُقلب تلقائيًا).
- **كثافة:** الجدول يبدأ ~280–380px على المكتب، الحقول 2–4 أعمدة، كروت/إجماليات مثبتة على الهاتف + `safe-area`.

## 5) أنماط الحالة (Loading / Empty / Error)
| الحالة | الشكل |
|---|---|
| تحميل صفحة | `.page-loading` بشعار المنشأة + شريط تقدم |
| تحميل قائمة | `.empty-state` «جارٍ التحميل…» |
| فراغ | `.empty-state` برسالة سياقية |
| خطأ | `div.auth-message.error role="alert"` + `WorkspaceErrorBoundary` للانهيار |
| نجاح | `div.auth-message.success role="status"` |
| قراءة فقط | بانر أعلى المحتوى + تعطيل أزرار الكتابة |

## 6) الوصولية (a11y) المرصودة
- `aria-label`/`aria-current` على عناصر التنقل، `role="tablist"`/`role="tab"` مع `aria-selected`، `role="dialog"`+`aria-modal="true"` للنوافذ.
- إدارة تركيز للنوافذ: التقاط تركيز، `Escape` يغلق، و`popstate` يغلق النافذة العلوية فقط (`modalFocusStackRef`).
- `check:picker-accessibility` يفشل عند فقد وصف قابل للوصول في القوائم.
- `prefers-reduced-motion` مدعوم في طبقة الأنماط.
- **فجوة:** لا يوجد فحص contrast آلي، ولا `aria-describedby` موحّد لأخطاء الحقول.

## 7) تفضيلات المستخدم المحفوظة (`localStorage`)
`ms-factory-theme`, `ms-factory-active-branch`, `ms-factory-remember-me`, `ms-factory-navigation-order`, `ms-factory-navigation-visible`, `ms-factory-bottom-keys`, `ms-factory-bottom-count`, `ms-factory-dashboard-cards`, `ms-factory-dashboard-charts`, `ms-factory-dashboard-shortcuts`, `ms-factory-workflows-visible`, `ms-factory-chunk-reload-at` (جلسة)، إضافة إلى أعمدة الجداول لكل شاشة. الخادم يحفظ `profiles.ui_preferences`.

## 8) ملاحظات UX مكتشفة (لا تُصلح هنا)
1. الصفحات تبقى مركّبة مخفية ⇒ ذاكرة متصفح تنمو مع عدد التبويبات المفتوحة؛ أي شاشة تُطلق مؤقّتًا يجب أن تحترم `isActive`.
2. `TradingPage` تحوي 6 شاشات فرعية في ملف واحد (~279 سطرًا) مع شاشات منفصلة للفواتير — مصادر الحقيقة للتسلسل متعددة، ما يجعل التغيير المتقاطع حساسًا.
3. `ux-polish.css` (3,613 سطرًا) أكبر من الطبقة الأساسية — مؤشر دين تقني تراكمي في الأنماط.
4. تعتمد بعض الحسابات على الواجهة (`financialReports.ts`, `partyBalances.ts`) وأخرى على RPC — ازدواج منطق محتمل يحتاج مواءمة قبل أي تغيير مالي.
5. لا يوجد سجل تنقل داخل التطبيق (breadcrumbs) في التقارير المتداخلة؛ يعتمد على «فتح المستند المصدر».

## إضافة 2026-12-25 — حقل «أيام احتياطي الفترة المالية»
- المكان: **الإعدادات ← بيانات الشركة**، بعد «العملة الأساسية» وقبل «العنوان».
- النوع: `input type="number" min=0 max=1825 step=1`، بجانبه نص مساعد (`headroomHelp`) في `words.ar`/`words.en` داخل `src/modules/settings/SettingsPage.tsx`.
- الحفظ: نفس زر «حفظ التغييرات» في نموذج الشركة (`saveCompany`) — يتحقق من 0..1825 ثم يحدّث `organizations.financial_period_headroom_days`، والزناد يطبّق التغيير فورًا على الفترة المفتوحة.
- لا يظهر أي عنصر جديد خارج التبويب؛ لا تغيير في التنقل أو الصلاحيات (الحفظ يتطلب `settings.manage` كبقية حقول الشركة).
- **التخطيط (2026-12-25):** أزواج مضغوطة في صف واحد بعرض أقصى 320px للعمود عبر `.catalog-form .settings-pair`/`.settings-field`/`.settings-check`/`.settings-hint` في `src/ux-polish.css`؛ تحت كل حقل خانته: «الرقم الضريبي + تفعيل الضريبة» و«نسبة الضريبة + الأسعار شاملة الضريبة» في صف، و«العملة الأساسية + أيام الاحتياطي» في صف، وتُكدَّس عموديًا تحت 760px.
