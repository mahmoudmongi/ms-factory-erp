# 13 — DEPENDENCY MAP · MS Factory ERP

خريطة «من يعتمد على من» — تُستخدم قبل أي تعديل لحساب أثر التغيير (Blast Radius).

## 1) الاعتماد الأعلى: `private.post_journal_impl`
```
كل ترحيل مالي
   ├── post_sales_invoice_impl
   ├── post_purchase_invoice_impl
   ├── post_sales_return_impl
   ├── post_purchase_return_impl
   ├── post_cash_document_impl / post_cash_transfer_impl / post_treasury_opening_balance_impl
   ├── post_stock_count_impl
   ├── post_production_cost_journal / post_subcontract_cost_journal
   ├── post_fixed_asset_depreciation_impl
   ├── hr_post_payroll_impl / hr_post_payroll_disbursement_impl
   ├── period closing (close_financial_period_with_closing_impl)
   └── edit_posted_*_impl (قيد عكسي + بديل)
              ▼
     private.post_journal_impl  (التوازن + الفترة + الحساب + مركز التكلفة + الطبيعة)
              ▼
        journals.status='posted'  →  كل التقارير المالية + party_balances + invoice_settlement_status
```
**أي تغيير في `post_journal_impl` يمسّ: ميزان المراجعة، الدخل، الميزانية، المركز المالي، التدفقات، أرصدة الأطراف، أعمار الديون، تسوية الفواتير.** لا يُعدّل بلا تشغيل `test:db` + كل `check:` المحاسبية + مراجعة أثر على كل تقرير.

## 2) الاعتماد الأعلى: `stock_movements`
```
post_*_impl  →  stock_movements  →  inventory_valuation / product_register
                                 →  stock_cost_layers (FIFO) → fifo_unit_cost → COGS في الفواتير
                                 →  تلاشي/إعادة تشغيل الجودة → تكلفة الأمر
                                 →  تقارير المخزون/الحركات/الأعمار + لوحة التحكم
                                 →  قيمة المخزون في الميزانية (1300/1310/1320/1330)
```
أي تغيير في معنى عمود (`quantity_in/out`, `unit_cost`, `movement_type`) يمسّ التقييم وCOGS والميزانية.

## 3) مصفوفة: جدول ← من يكتبه ← من يقرأه
| الجدول | الكاتب الوحيد | القارئون |
|---|---|---|
| `documents` / `document_lines` | RPCs الإنشاء/التعديل + `post_*` (تحديث الحالة) | كل شاشات التريد + التقارير + `invoice_register` + `party_balances` |
| `sales_invoices` / `purchase_invoices` | `post_*_impl`, `edit_posted_*` | تسوية الفواتير، سجلات الفواتير، التقارير |
| `stock_movements` | حصرًا RPCs الترحيل (لا كتابة عميل) | `inventory_valuation`, `product_register`, FIFO, كل تقارير المخزون |
| `stock_cost_layers` | `fifo_unit_cost` (استهلاك) + الترحيل (إضافة) + rebuild | التقييم، COGS |
| `journals` / `journal_lines` | `post_journal_impl` وما فوقه | كل القوائم المالية، أرصدة الأطراف، التسويات، كشوف الحسابات |
| `cash_documents` / `cash_transfers` | `create_*_draft` / `approve_*` / `post_*` / `edit_posted_*` | الخزينة، التسوية، أرصدة الأطراف، التدفقات |
| `financial_periods` | `create/close/reopen/renew/merge` | `post_journal_impl` (حارس)، التقارير |
| `chart_of_accounts` | الإعدادات (إعداد فقط) | كل الترحيل + كل التقارير |
| `parties` | `PartiesPage` RPCs + `generate_party_code` | الفواتير، السندات، الأرصدة، أعمار الديون |
| `products` / `product_variants` / `product_units` | الأصناف + استيراد Excel | كل مستند/حركة + التقييم |
| `production_*` | `create/issue/receive/add_cost` | التقارير، تكلفة الأمر، المخزون |
| `subcontract_*` + دفتر العهدة | `dispatch/receive/complete/add_cost` | كشوف العهدة، التكاليف، المخزون |
| `quality_*` | `create_quality_inspection/finalize/record_rework/complete_rework` | إعادة التشغيل، التكاليف، التقارير |
| `hr_*` | `hr_*` RPCs | الرواتب، القيود، التقارير |
| `audit_log` | كل `*_impl` | تدقيق يدوي فقط (لا شاشة تدقيق) |
| `notifications` | `notify_users`/`notify_*` + `notifications_send` | `NotificationBell` |

## 4) اعتماد الواجهة على قاعدة البيانات
| وحدة الواجهة | تعتمد على (RPC/View) |
|---|---|
| `DashboardPage` | `dashboard_*_display`, `dashboard_invoice_outstanding`, `party_balances`, `inventory_valuation`, `erp_light_bootstrap` |
| `TradingPage` + شاشاته | `create/post/cancel/edit` للمستندات، `invoice_register_page`, `trade_order_register_page`, `return_register_page`, `invoice_settlement_for_branch`, `returnable_invoices` |
| `InventoryPage` | `stock_movements`, `inventory_valuation`, `product_register`, `post_stock_transfer`, `post_stock_count`, `inventory_fifo_aging` |
| `ProductionPage` / `SubcontractingPage` / `ProductionStagesPage` / `QualityPage` | `production_*`, `subcontract_*`, `quality_*`, كشوف العهدة |
| `TreasuryPage` | `cash_voucher_register`, `cash_transfer_register`, `cash_*` RPCs، `treasury_opening_balances`, `get_treasury_balances` |
| `AccountingPage`/`BudgetsPage`/`FixedAssetsPage` | `journals`, `journal_lines`, `chart_of_accounts`, `financial_periods`, `report_*`, `budget_*`, `fixed_asset_*` |
| `ReportsPage` | `report_*_display`, `report_operational_aggregates`, `report_movement_ledger`, `report_cash_settlement_display`, `account_balance_as_of` |
| `HRPage` | `hr_*` RPCs |
| `UsersPage` | `admin-create-user` (Edge) + `profiles`,`user_roles`,`user_module_access`,`user_branch_access`,`roles`,`permissions` |
| `SettingsPage` | مراجع (عملات/وحدات/أنواع/حسابات) + `error_logs` + `stage_manager_csv_rows` |

## 5) اعتماد التقارير على الحقول الحرجة
| الحقل | التقارير المتأثرة |
|---|---|
| `journal_lines.debit/credit/account_code` | ميزان المراجعة، قائمة الدخل، الميزانية، المركز المالي، التدفقات، كشوف الحسابات |
| `journal_lines.party_id` | أرصدة الأطراف، أعمار الديون، بركة التسوية اليدوية |
| `stock_movements.quantity_*` | كل تقارير المخزون + التقييم + تكلفة المبيعات |
| `stock_movements.unit_cost` | COGS عند البيع المباشر، تكلفة التعهيد/التصنيع (وليس تقييم المخزون) |
| `stock_cost_layers.*` | تقييم المخزون، COGS عبر `fifo_unit_cost` |
| `documents.status` | كل تقرير (لا شيء غير مرحّل يظهر) |
| `documents.exchange_rate` | تحويل كل المبالغ للعملة الأساسية |
| `invoices`.`journal_id` | تمييز قيود النظام عن اليدوية في التسوية |
| `products.product_kind` | اختيار حساب المخزون (1300/1320/1330) |
| `chart_of_accounts.account_type/normal_balance/cash_flow_category` | القوائم المالية والتدفقات |

## 6) اعتماد الترحيل على الإعدادات (أسباب فشل شائعة)
| الإعداد المطلوب | يُطلب في | إن غاب |
|---|---|---|
| `1200` نشط وقابل للترحيل | فاتورة بيع/سند/تسوية | رفض 23514 |
| `4100`, `5100` | فاتورة بيع | رفض |
| `1300/1320/1330` | بيع/شراء/مرتجع/جرد/إنتاج | رفض |
| `2100` | فاتورة شراء/مرتجع شراء/سند صرف | رفض |
| `2200` | بيع بضريبة | رفض |
| `1210` | شراء بضريبة | **رفض — الحساب غير موجود حاليًا** |
| `2240` | شراء بشحن مرسمل | **رفض — غير موجود** |
| `7350` | سند تكلفة أمر | **رفض — غير موجود** |
| `2210` | استلام إنتاج/تعهيد | رفض |
| `6110`,`2220`,`2230`,`1250` | رواتب | رفض |
| فترة مفتوحة واحدة | كل ترحيل | رفض |
| `products.taxable`/`tax_rate_override` + `organizations.tax_enabled` | الضريبة | صفر ضريبة |
| مركز تكلفة صالح/نشط | أي سطر به `cost_center_id` | رفض (ACC-H11) |

## 7) الاعتماد على الأدوات والإعدادات
| العنصر | يعتمد على |
|---|---|
| `prebuild`/`build` | `check:all` (74) — أي فحص أحمر = لا بناء |
| `test:db` | `tests/db/shims.sql` + `shims-post.sql` + تخطّي 4 هجرات بيانات |
| نشر الإنتاج | وجود Worker + مطابقة الحزمة لمشروع الإنتاج |
| `username-login` | جدول `login_rate_limits` + سرّ pepper + RPC `consume_login_attempt` |
| `admin-create-user` | `profiles`, `user_roles`, `user_module_access`, `roles` + service role |
| Realtime | نشر الجدول في `supabase_realtime` + سياسة RLS تسمح |
| التقييم | طبقات FIFO سليمة (وإلا انحرف عن الحركات) |
