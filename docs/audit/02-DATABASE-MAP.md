# خريطة قاعدة البيانات — MS Factory ERP

> **لقطة تاريخية — لا تصف الحالة الحالية.** هذا الملف محفوظ كسجل تدقيق قديم فقط. الحالة الحالية في `docs/FINAL_DELIVERY_REVIEW_2026-12-21.md` و`docs/UAT_2026-12-21.md` و`PROJECT_LOG.md` و`README.md` و`docs/ARCHITECTURE.md`.


> المصدر: الوكيل B (قراءة ثابتة لـ 301 migration + تشغيل فعلي لـ `npm run test:db` على PGlite). لم يُتصل بـ QA أو Production في أي وقت. الأعداد أدناه تقديرات ثابتة (عدّ regex على ملفات الـ migrations) لأن الترحيلات اللاحقة تعيد تعريف دوال/سياسات وتحذف جداول — لكنها كافية لإظهار الحجم والتناقض مع أعداد الوثائق. العيوب برقم موحد في `04`.

## 1) أعداد المخطط (تقدير ثابت من نص الـ migrations)

| البند | العدد | ملاحظة |
|---|---|---|
| ملفات الـ migrations | **301** | كلها `\d{14}_name` فريدة البادئة والاسم (`scripts/check-migrations.mjs:12,18-21`)، من `20261204085942_initial_schema.sql` إلى `20261212191000_external_operation_cost_to_contractor_ap.sql` (2026-12-04 ← 2026-12-12) |
| ‏`CREATE TABLE` | 112 في 42 ملفًا | مميّز: ≈100 جدول public صافي (أحدها `jp_party_stage` محذوف فعليًا في `20261212171000:128`) + 9 private ناقص 3 محذوفة (`20261211140000_drop_obsolete_manager_tables.sql:10-12`) = **6 private** |
| ‏`CREATE VIEW` | 24 في 16 ملفًا | **13 view** مميّزًا |
| ‏`CREATE FUNCTION` | 579 في 205 ملفات | **352** اسمًا مميّزًا مؤهلًا بالمخطط (public ≈151 + الباقي private) |
| ‏`CREATE TRIGGER` | 59 في 25 ملفًا | أسماء مميّزة أقل لإعادة الإنشاء المتكررة |
| ‏`CREATE POLICY` / ‏`DROP POLICY` | 337 / 204 | churn توحيد سياسات ضخم عبر التاريخ |
| ‏`ENABLE ROW LEVEL SECURITY` | 109 في 41 ملفًا، ‏`DISABLE` = 0 | |
| ‏`SECURITY DEFINER` / تثبيت ‏`search_path` | 397 في 190 ملفًا / 587 في 206 ملفات | التشغيل الفعلي أكّد تثبيت كل دوال DEFINER في قاعدة الاختبار |
| ‏`GRANT` / ‏`REVOKE` | 405 في 133 / 461 في 160 ملفًا | |
| ‏`ALTER TABLE` / ‏`CREATE INDEX` | 266 في 88 / 202 في 75 ملفًا | |

Views الـ 13: ‏`invoice_register`، ‏`invoice_settlement_status`، ‏`product_register`، ‏`inventory_valuation`، ‏`cash_voucher_register`، ‏`cash_transfer_register`، ‏`cash_invoice_allocation_reservations`، ‏`purchase/sales_invoice_source_reservations`، ‏`purchase/sales_returnable_allocations`، ‏`subcontractor_custody_statement/valuation`.

## 2) مجموعات الجداول

| المجموعة | الجداول الأساسية |
|---|---|
| هوية ونطاق | ‏`organizations`، ‏`branches`، ‏`profiles`، ‏`roles`، ‏`permissions`، ‏`role_permissions`، ‏`user_roles`، ‏`user_branch_access`، ‏`user_module_access`، ‏`approval_requests` |
| فهرس أصناف | ‏`currencies`، ‏`units_of_measure`، ‏`products`، ‏`product_variants`، ‏`product_units`، ‏`boms`/`bom_lines`، ‏`warehouses`، ‏`exchange_rates`، ‏`cost_centers`، ‏`custom_field_definitions/values` (*غير موجودة في `database.types.ts`) |
| مخزون | ‏`stock_movements`، ‏`stock_counts/lines`، ‏`stock_transfers/lines` |
| مستندات تجارية | ‏`documents`/`document_lines`، ‏`sales_invoices` + تخصيصاتها، ‏`sales_deliveries/lines/costs`، ‏`purchase_invoices` + تخصيصاتها، ‏`purchase_receipts/lines`، ‏`sales_returns/lines`، ‏`purchase_returns/lines` |
| إنتاج/تعهيد/جودة | ‏`production_orders/materials`، ‏`production_receipts`، ‏`production_operations`، ‏`production_operation/material_transactions`، ‏`production_cost_entries`، ‏`subcontract_jobs/materials/material_transactions/receipts/costs`، ‏`subcontract_operation_custody_transactions`، ‏`quality_inspections/defects/dispositions/receipt_links/defect_codes`، ‏`production_rework_orders`، ‏`quality_rework_material_transactions` |
| محاسبة | ‏`chart_of_accounts`، ‏`journals`/`journal_lines`، ‏`financial_periods`، ‏`financial_budgets/lines` |
| خزينة/محافظ | ‏`cash_boxes`، ‏`bank_accounts`، ‏`cash_documents` + تخصيصاتها/مناقصاتها، ‏`cash_document_return_allocations`، ‏`cash_transfers`، ‏`bank_reconciliations/lines`، ‏`treasury_opening_balances`، ‏`wallet_accounts` |
| أطراف | ‏`parties` |
| موارد بشرية/رواتب | ‏`hr_departments/positions/shifts/employees/attendance/penalty_policies/leave_requests/advances/advance_repayments/payroll_periods/items/journals/disbursements` |
| أصول ثابتة | ‏`fixed_assets`، ‏`fixed_asset_depreciations` |
| استيراد Manager (private، 6 متبقية) | ‏`manager_import_batches/control_totals/source_rows/entity_map/exceptions/manufacturing_costs` |
| تدقيق وسجلات | ‏`audit_log`، ‏`error_logs`، ‏`document_attachments` |

## 3) نمط الدوال والترحيل الذرّي والحرّاس

النمط السائد: ‏`private.*_impl` ‏(SECURITY DEFINER) تتحقق داخليًا، وواجهات ‏`public.*` أغلفة فوقها (تاريخيًا بعضها SECURITY INVOKER، مثال `20261204111356_private_purchase_receiving_rpcs.sql:1,18-23,87-92`). ملاحظة أمان: الـ impls نفسها ممنوحة EXECUTE لـ ‏`authenticated` مباشرة في مواضع (`:94-97`) — الدفاع يعتمد على فحوص داخل كل دالة (‏`AUD-DB-L01`).

| منطقة الترحيل | الحرّاس المثبتون في الكود |
|---|---|
| ترحيل فاتورة بيع (الأحدث `20261212150000_invoice_header_discounts.sql:464-699`) | ‏`auth.uid()` ‏(`:499`) ← قفل `FOR UPDATE` ‏(`:501`) ← حالة draft فقط ‏(`:503`) ← صلاحيتا ‏`sales.post` + ‏`accounting.journal.post` ‏(`:504-507`) ← advisory lock وتوفر مخزون مشتق `sum(quantity_in-out)` من `stock_movements` ‏(`:549-557`) ← حد ائتمان ‏(`:625-630`) ← **فترة مفتوحة واحدة بالضبط** ‏(`:632-638`) ← `post_journal_impl` ‏(`:689`) ← حالة posted + سطر ‏`audit_log` ‏(`:692-697`). منع الترحيل المزدوج حقيقي فعليًا (draft-only + قفل) |
| قيد يومية (`20261204115450_atomic_journal_posting.sql:11-42`، أعيد تعريفه في `20261208032900`) | صلاحية + draft + سطران ≥ ومتوازن ‏(`:14-23`) + حسابات قابلة للترحيل + فترة مفتوحة واحدة ‏(`:33-40`) |
| شراء/استلام | ‏`post_purchase_invoice(_impl)` ‏(`20261204120607:108,175` ← محدّث في `20261212150000:711`)؛ استلام بقفل draft وصلاحيتي ‏`purchases.receive` + ‏`inventory.move` ‏(`20261204111356:73-84`) |
| خزينة | ‏`post_cash_document` ‏(`20261204141148:158`)، ‏`post_cash_transfer` ‏(`20261204142312:106`)، حارس رصيد مصدر ‏`private.assert_treasury_source_balance` ‏(`20261205170908:2,50-51`) |
| مرتجعات | ‏`post_sales_return/post_purchase_return` ‏(`20261204210440:562,573`)؛ قاعدة ‏`accepted+rejected=returned` مفروضة ومختبرة |
| تحويل مخزني | ‏`post_stock_transfer` ‏(`20261204092803:4`) مع trigger تطبيق ‏(`:172`) |
| رواتب | ‏`hr_post_payroll` ‏(`20261205145149:284`) بثلاث صلاحيات ‏(`:68-71`) ورفض الترحيل بلا روابط قيد ‏(`:79`) و«معتمد فقط» ‏(`:84`) وحسابا 6110/2220 نشطين ‏(`:113`) |
| أخرى | أغلفة إهلاك أصول SECURITY INVOKER مفروضة عقديًا (‏`scripts/check-migrations.mjs:29-41`)؛ إعادة تشغيل جودة؛ استلامات/تكاليف تصنيع وتعهيد؛ RPCs مرحلة استيراد Manager |

**Triggers محورية (59 عبارة إنشاء):** تطبيق ترحيل عند تغيّر الحالة (شراء `20261204111004:168`، تسليم مبيعات `20261204114804:307`، تحويل مخزون `20261204092803:172`)؛ قيود إنتاج تلقائية عند إدراج `stock_movements`/تكاليف ‏(`20261204122405_manufacturing_wip_accounting_posting.sql:83,101,119`)؛ نطاق فرع HR ×9 ‏(`20261204215938:213-221`)؛ حرّاس جودة ‏(`20261208030300:24`، `20261208031000:93`)؛ مزامنة محافظ ‏(`20261208092400:67-322`)؛ تحقق ربط GL للخزينة ‏(`20261205174615:44,51`).

**ثوابت المخزون والـ RLS مثبتة بالتشغيل:** الأرصدة مشتقة من `stock_movements` فقط، والكتابة المباشرة محظورة ‏(`REVOKE insert,update,delete … from authenticated` في `20261204122632_lock_stock_movement_writes_to_rpcs.sql:1-2`). السياسات لـ ‏`authenticated` عبر مساعدات ‏`private.has_permission/has_org_permission/has_any_permission`؛ لا يوجد أي ‏`GRANT … to anon` في الترحيلات (الوحيدة ‏`REVOKE` في `20261208133934:10-13`)؛ الـ views ‏`security_invoker=true` في العبارات الحديثة (21 عبارة).

## 4) نتيجة التشغيل الفعلي لـ `npm run test:db`

نُفِّذت **مرتين مستقلتين** (الوكيلان B وD) على PGlite محلي (لا يتصل بـ Supabase): **21 ناجح / 1 فاشل (exit 1)** في كل مرة. الناجحات تشمل: RLS على كل جداول public، منع INSERT مباشر على `stock_movements`، رفض القيد غير المتوازن (23514) والمزدوج (22023) وخارج الفترة المفتوحة، عزل فرع القيود، منع anon من RPCs الرواتب/المرتجعات، ‏`accepted+rejected=returned`، ‏views المحافظ ‏`security_invoker`، وتثبيت `search_path` لكل دوال DEFINER. الفاشل الوحيد: ‏`operations.test.mjs:76` — آخر ترحيل (`20261212191000:138-140,215-217`) يشترط حساب COA ‏2100 نشطًا لاستلام العمليات الخارجية بينما fixture الاختبار (`operations.test.mjs:51-53`) يزرع 1310/2210 فقط ← ‏`Supplier payable account 2100 is not configured`. انظر ‏`AUD-DB-C01`.

يتخطّى الـ harness ‏4 ترحيلات معتمدة على بيانات Manager الحية (`tests/db/harness.mjs:12-17`)، ويطبّق shims قبل التشغيل وشيمات لاحقة قبل `20261208041000` (`harness.mjs:19,29-31`) — انظر ‏`AUD-DB-M01`.

## 5) عيوب هذا النطاق (التفصيل في السجل الموحد `04`)

‏`AUD-DB-C01` (اختبار قاعدة البيانات أحمر) · ‏`AUD-DB-H01` (انحراف `database.types.ts`: 33 جدولًا و64 دالة غائبة، بلا مولّد) · ‏`AUD-DB-M01` (قابلية إعادة بناء ناقصة/shims) · ‏`AUD-DB-M02` ‏(`seed.sql` قديم) · ‏`AUD-DB-M03` (امتيازات افتراضية لـ ‏`supabase_admin` مستثناة من سحب anon) · ‏`AUD-DB-M04` (إعفاء اختبار RLS متقادم) · ‏`AUD-DB-L01` (تنفيذ ‏`private.*_impl` مباشر من ‏`authenticated`).
