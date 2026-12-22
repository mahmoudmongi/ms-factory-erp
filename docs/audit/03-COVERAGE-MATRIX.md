# مصفوفة التغطية الوظيفية — MS Factory ERP

> **لقطة تاريخية — لا تصف الحالة الحالية.** هذا الملف محفوظ كسجل تدقيق قديم فقط. الحالة الحالية في `docs/FINAL_DELIVERY_REVIEW_2026-12-21.md` و`docs/UAT_2026-12-21.md` و`PROJECT_LOG.md` و`README.md` و`docs/ARCHITECTURE.md`.


> التجميع: تقريرا الوكيلين C (وظيفي) وD (اختبارات/توثيق)، معطياتهما عند `881e668`. «فحص ثابت» = عقد نصي على المصدر (`scripts/check-*.mjs`) ينجح بوجود النص حتى لو تعطّل السلوك؛ «سلوكي» = اختبار يُنفّذ فعليًا على PGlite. **لا يوجد أي اختبار E2E أو سلوك واجهة في المستودع** (‏`AUD-TEST-H01`).

## 1) جرد أصول التحقق (الوكيل D)

| الأصل | العدد/النوع | يغطي | القيد |
|---|---|---|---|
| ‏`scripts/check-*.mjs` | 57 فحصًا + مجمّع `check:all` (لا يتامى/مفقودات، تحقق آلي) | عقود مصدر لكل الوحدات تقريبًا: واجهة/UX ‏14، فرز/ترقيم/استعلام خادمي ‏11، تجارة وفواتير ‏12، كاش/Realtime ‏4، إنتاج وجودة ‏4، استيراد Manager ‏3، خزينة ‏2، محاسبة/أصول ‏2، مخزون ‏1، رواتب ‏1، بنية/سلامة ‏3 | ليست E2E: ‏`readFileSync` + مطابقة نصوص؛ استثناءان جزئيان: `css-conflicts` (محلل CSS) و`env-isolation` (يقرأ ملفات env) |
| ‏`tests/db/*.test.mjs` | 5 ملفات، 22 اختبارًا، PGlite يعيد تشغيل 301 migration | ‏accounting ‏8 (RLS، منع إدخال مباشر، قيد متوازن/مرفوض/مكرر/خارج فترة، عزل فرع)؛ operations ‏5 (عملية خارجية + حراس)؛ returns ‏4 (RLS/امتيازات/قاعدة مقبول+مرفوض)؛ wallets ‏3؛ hr_payroll ‏2 (امتيازات/RLS فقط) | **النتيجة الحالية: 21/22 — فاشل واحد** (‏`AUD-DB-C01`)؛ كل اختبار يعيد replay كاملًا (~2 دقيقة للمجموعة)؛ لا سلوك لترحيل فواتير/خزينة/مخزون/إنتاج داخلي/تقارير |
| ‏`supabase/tests/*.sql` | 7 بوابات (جودة 5، استيراد 1، أصول 1) | بوابات QA يدوية «تتراجع بنفسها» | **لا تُنفَّذ في CI ولا `test:db`**؛ 6 تُقرأ نصيًا في فحصين وواحدة يتيمة بصفر مراجع (‏`AUD-TEST-H02`) |
| CI ‏(`.github/workflows/ci.yml:10-67`) | 3 وظائف: بناء (‏`check:all` + ‏`npm audit --audit-level=high` + ‏`build` + artifact)؛ Edge (‏`deno check` لملفين مثبّتين بالاسم)؛ ثوابت DB ‏(`check:env-isolation` + ‏`test:db`) | — | لا E2E، لا coverage، لا lint، لا وحدة واجهة؛ ‏`prebuild` يعيد `check:all` |

نتائج التنفيذ الفعلية في هذا التدقيق موثّقة في `00-BASELINE-REPORT.md` §5: ‏`typecheck` PASS، ‏`check:all` PASS (على `881e668` + طبقة شجرة)، ‏`check:css-conflicts` PASS، ‏`test:db` **FAIL ‏21/22**، و`build`/`deno check`/فحص متصفح **لم تُنفَّذ**.

## 2) المصفوفة: وحدة × شاشات × جداول × وظائف × تقارير × اختبارات

| الوحدة | الشاشات | جداول/Views أساسية | وظائف/RPCs حاسمة | تقارير/إخراج | فحوص ثابتة | سلوكي DB | E2E | الحكم |
|---|---|---|---|---|---|---|---|---|
| Auth | ‏`AuthPage.tsx` | ‏`profiles`، ‏`auth.users` (خادميًا) | Edge ‏`username-login`، استعادة كلمة مرور | — | **صفر مراجع** في ‏`scripts/` | لا | لا | سلوك دخول بلا أي تغطية؛ Edge يُفحص نوعيًا فقط (‏`AUD-TECH-H01`) |
| Dashboard | ‏`DashboardPage.tsx` | ‏`documents/lines`، ‏`inventory_valuation`، ‏`get_treasury_balances` | تجميعات قرائية (كاش 120s) | CSV، بطاقات/مخططات | cache + date-range + realtime | لا | لا | صحة المجاميع وتحويل العملة غير مختبرة سلوكيًا |
| Trading (مبيعات/مشتريات/مرتجعات/تسليم/استلام) | ‏`TradingPage`، ‏`Sales/PurchaseInvoicePage`، ‏`SalesDeliveryPage`، ‏`PurchaseReceivingPage`، ‏`ReturnsPage` | ‏`documents/lines`، ‏`sales/purchase_invoices`، ‏`sales/purchase_receipts`، ‏`*_returns`، ‏`invoice_register`، ‏`invoice_settlement_status` | ‏`create/post_*_invoice`، ‏`create/post_purchase_receipt`، ‏`post_*_return`، خصم ترويسة، حد ائتمان | طباعة/PDF، Excel، سجل فواتير خادمي | **12 فحصًا** (الأثقل) | امتيازات مرتجعات فقط؛ **ترحيل فاتورة/تسليم/استلام/تسوية/خصم ترويسة: صفر سلوكي** | لا | أثقل تغطية نصية وأخطر فجوة سلوكية (`AUD-FUNC-C01`) |
| Products | ‏`ProductsPage.tsx` | ‏`products`، ‏`product_variants`، ‏`product_units`، ‏`product_register` | ‏`create_product_for_warehouse` + كتابة مباشرة | طباعة باركود | فرز/ترقيم/كنترول/بحث | لا | لا | كتابات مباشرة تعتمد RLS (‏`AUD-FUNC-L01`) |
| Warehouses / Units | ‏`WarehousesPage`، ‏`UnitsPage` | ‏`warehouses`، ‏`units_of_measure` | ‏DML مباشر | — | بحث/فرز | لا | لا | بلا ‏`canWrite` prop (‏`AUD-FUNC-H01`)؛ تركيب Units غير مؤكد |
| Inventory | ‏`InventoryPage.tsx` | ‏`stock_movements`، ‏`stock_transfers/lines`، ‏`stock_counts/lines`، ‏`inventory_valuation` | ‏`post_stock_transfer`، ‏`post_stock_count`، ‏`inventory_fifo_aging` | Excel | ‏`inventory-workflows` + منع كتابة DB | منع إدخال مباشر فقط | لا | تحويل/جرد/تقييم/FIFO/منع سالب بلا اختبار سلوكي |
| Parties | ‏`PartiesPage.tsx` | ‏`parties` | أرصدة مشتقة، كشف حساب | طباعة/مشاركة، Excel | حد ائتمان نصيًا + أرصدة/سندات | لا | لا | إنفاذ حد الائتمان عند الترحيل غير مثبت سلوكيًا للمستخدم |
| Internal production | ‏`InternalProductionPage.tsx`، ‏`ProductionPage.tsx` (kind) | ‏`boms/lines`، ‏`production_orders/materials/receipts/operations`، ‏`production_cost_entries` | ‏`create_bom_with_variant`، ‏`release/issue/usage/receive_output` | تقارير إنتاج (Reports) | ‏`manufacturing-units`، ‏`phase2-auto-stock` | عمليات خارجية فقط (operations) | لا | دورة إنتاج داخلي كاملة بلا اختبار محفوظ؛ ‏`ProductionPage` في فحص واحد |
| Subcontracting | ‏`SubcontractingPage.tsx` | ‏`subcontract_jobs/materials/material_transactions/receipts/costs` | ‏`create_subcontract_job`، ‏`dispatch_materials`، ‏`receive_output` | كشف عهدة (view) | ‏`subcontracting-legacy-safety` | لا (غير legacy) | لا | ‏`AUD-FUNC-M03/M04` |
| External stages | ‏`ProductionStagesPage.tsx` | ‏`production_operations/transactions`، ‏`subcontract_operation_custody_transactions` | ‏`create/dispatch/receive_external_*` | كشف/تقييم عهدة مقاول (views) | ضمن إنتاج | عمليات خارجية DB ‏5 (واحد أحمر) | لا | دفتر عهدة واجهة غير متاح (‏`AUD-FUNC-M02`) |
| Quality / Rework | ‏`QualityPage.tsx` | ‏`quality_inspections/defects/dispositions/...`، ‏`production_rework_orders` | ‏`create/finalize/cancel_quality_inspection`، rework مواد/تكلفة/إكمال | تقارير جودة | ‏`quality-workflow` واسع | لا — البوابات السبع لا تُنفَّذ | لا | ‏`AUD-TEST-H02` |
| Accounting | ‏`AccountingPage.tsx`، ‏`BudgetsPage.tsx`، ‏`FixedAssetsPage.tsx` | ‏`chart_of_accounts`، ‏`journals/lines`، ‏`financial_periods/budgets`، ‏`fixed_assets/depreciations` | ‏post/reverse/cancel قيد، ‏`create_financial_budget`، إهلاك/استبعاد أصل | تقارير مالية ‏(`:167-178`)، موازنة مقابل فعلي | ‏`fixed-assets`؛ ‏**`BudgetsPage`: صفر مراجع** | قيد يومية ‏8 اختبارات | لا | بلا سلوك لعكس قيد/تقارير/موازنة؛ حسابات مخفية (‏`AUD-FUNC-M07`) |
| Treasury | ‏`TreasuryPage.tsx` | ‏`cash_documents/transfers`، ‏`cash_boxes`، ‏`bank_accounts`، ‏`wallet_accounts`، ‏`bank_reconciliations` | ‏`post_cash_document/transfer`، حارس رصيد مصدر، مطابقة | طباعة/مشاركة، سجلات سندات (views) | واسع (lazy-load، wallets، فرز) | مخطط محافظ فقط | لا | سند/تحويل/تخصيص/مطابقة سلوكيًا: صفر |
| HR / Payroll | ‏`HRPage.tsx` | ‏`hr_employees/attendance/leave_requests/advances/payroll_*` | ‏`calculate/approve/post payroll`، صرف منفصل | تقارير رواتب | ‏`payroll-accounting` | امتيازات/RLS رواتب ‏2 فقط | لا | اعتماد/ترحيل/صرف بلا اختبار سلوكي محفوظ |
| Users / Settings | ‏`UsersPage.tsx`، ‏`SettingsPage.tsx` (+ ErrorLogs) | ‏`profiles/roles/permissions/user_module_access`، ‏`audit_log`، ‏`error_logs` | Edge ‏`admin-create-user` | سجل أخطاء، استيراد Manager | ‏`UsersPage` في فحص فرز واحد؛ settings ثابت واسع | لا | لا | منح أدوار/فروع سلوكيًا غير مختبر (‏`AUD-TECH-H02`) |
| Reports / Timeline | ‏`ReportsPage.tsx` (23 تقريرًا)، ‏`MovementTimelinePage.tsx` | Views المحاسبة/المخزون + جداول تشغيلية | تجميعات قرائية + ‏`delete_operation_permanently` | Excel لكل تقرير | ذكر عابر في فحوص | لا | لا | صحة أي رقم تقرير غير مثبتة (ربحية/أعمار ذمم/كارت صنف) |
| Units (وحدات كوحدة مستقلة) | ‏`UnitsPage.tsx` | ‏`units_of_measure`، ‏`product_units` | ‏DML مباشر ‏(`:38`) | — | ضمن فحوص وحدات التجارة/التصنيع | لا | لا | تركيب الشاشة غير مؤكد من الفحص الثابت |

## 3) قراءة المصفوفة

1. التغطية الثابتة واسعة (57 فحصًا) لكنها نصية بالكامل تقريبًا: تنجح بوجود النصوص حتى لو تعطّل السلوك خلفها.
2. التغطية السلوكية الحقيقية محصورة في 22 اختبار DB: ثوابت القيد وRLS ومنع الإدخال المباشر وعمليات خارجية جزئية — و**واحد منها أحمر الآن** (‏`AUD-DB-C01`).
3. صفر سلوكي في المستودع لترحيل الفواتير والتسليم والاستلام والخزينة والتحويلات والجرد ودورة الإنتاج الداخلي والرواتب والتقارير — خارطة التسليم نفسها تقرّ بذلك (E2E مفتوح، ‏`DELIVERY_ROADMAP.md:926,941,949,958,999,1009`).
