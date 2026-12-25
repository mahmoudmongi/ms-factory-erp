# 03 — DATABASE REFERENCE · MS Factory ERP

**مصدر هذه القائمة:** الكتالوج الحيّ (`information_schema` / `pg_catalog`) في 2026-12-25 — أي أنها تعكس **ما هو مطبَّق فعلًا**، وليست قراءة من ملفات الهجرات. الأسماء المذكورة بين قوسين = الأعمدة الرئيسية الأولى فقط؛ العدد بين قوسين بعد اسم الجدول = عدد الأعمدة.

| المؤشر | القيمة |
|---|---|
| جداول `public` | 106 (كلها `relrowsecurity = true`) |
| Views | 11 (كلها `security_invoker`) |
| دوال `public` / `private` | 256 / 265 |
| سياسات RLS | 191 (SELECT 104 · INSERT 42 · UPDATE 41 · DELETE 4) |
| فهارس | 641 |
| Foreign keys | 464 عبر 100 جدول |
| أنواع ENUM | **لا يوجد** (كل التعدادات نصوص مع قيود CHECK أو منطق دالة) |
| أعمدة `float`/`real` | **0** |
| منح `anon` (جداول/دوال) | **0** |
| مخططات | `public, private, auth, storage, realtime, cron, vault, extensions, graphql, graphql_public, maintenance_archive, supabase_migrations` |
| امتدادات | `plpgsql, pg_stat_statements, uuid-ossp, pgcrypto, supabase_vault, pg_cron` |
| pg_cron | `renew-open-financial-periods` يوميًا `0 3 * * *` UTC (05:00 القاهرة شتاءً) + `financial-period-health-watchdog` كل 30 دقيقة |

> ⚠️ `maintenance_archive.test_reset_snapshot` موجود على المشروع المتاح: أثر تشغيل `test-reset-defaults` (المخصص لـTest) على مشروع أصبح اسمه Production بعد تبديل البيئتين. لا يُحذف بلا موافقة، لكن يجب معرفة أصله.

---

## 1) النواة التنظيمية والهوية
| الجدول | الغرض | الأعمدة المفتاحية |
|---|---|---|
| `organizations` (12) | المنشأة: عملة أساسية، إعدادات ضريبية، شعار | `base_currency`, `tax_enabled`, `tax_prices_inclusive`, `default_tax_rate` |
| `branches` (7) | الفروع داخل المنشأة | `organization_id`, `code`, `is_active` |
| `profiles` (9) | ملف المستخدم (مرآة `auth.users`) | `id (=auth.uid)`, `is_active`, `username`, `ui_preferences` |
| `roles` (4) / `permissions` (4) / `role_permissions` (2) / `user_roles` (2) | RBAC | `roles.code`, `permissions.code` |
| `user_branch_access` (2) | منح الفروع للمستخدم | `user_id`, `branch_id` |
| `user_module_access` (7) | مستوى الوصول لكل وحدة وفرع | `module_code`, `access_level` (`none/read/write`) |
| `currencies` (5) / `exchange_rates` (5) / `units_of_measure` (5) | مراجع مالية/كمية | `decimal_places`, `rate_to_base` |
| `cost_centers` (11) | مراكز تكلفة هرمية | `parent_id`, `branch_id` |
| `audit_log` (10) | تدقيق كل ترحيل (قبل/بعد JSONB) | `action`, `entity_type`, `entity_id`, `before_data`, `after_data` |
| `approval_requests` (10) | طلبات اعتماد عامة (غير مستخدمة حاليًا: 0 صف) | `entity_type`, `entity_id`, `status` |
| `notifications` (17) | مركز إشعارات لكل مستخدم | `kind`, `severity`, `title_ar/body_ar`, `read_at` |
| `error_logs` (14) | سجلات أخطاء الواجهة والخدمة | `level`, `source`, `page_key`, `user_id` |
| `import_logs` (12) | سجل استيراد مانجر/Excel | `entity_type`, `total_rows`, `inserted_rows`, `failed_rows` |
| `custom_field_definitions` (15) / `custom_field_values` (11) | حقول مخصّصة | `entity_type`, `field_key`, `field_type` |
| `login_rate_limits` (5) | حد محاولات الدخول | `key_hash`, `attempts`, `blocked_until` |

## 2) دليل الحسابات والقيود
| الجدول | الغرض | ملاحظات |
|---|---|---|
| `chart_of_accounts` (12) | 54 حسابًا حيًّا | `account_code` (فريد منطقيًا)، `account_type`, `normal_balance`, `allow_posting`, `cash_flow_category` (`operating/investing/financing/excluded`) |
| `journals` (15) | رأس القيد | `status draft/posted`, `reversal_of`, `production_rework_order_id`, `is_manual_entry`, `is_closing_entry`, `closing_period_id` |
| `journal_lines` (11) | أسطر القيد | `account_code` **منسوخ** بجانب `account_id` (يُتحقق من تطابقهما عند الترحيل), `debit`, `credit`, `currency_code`, `exchange_rate`, `party_id`, `cost_center_id` |
| `financial_periods` (9) | الفترات المالية | `period_code`, `status open/closed`, `closing_journal_id` — حيًّا: فترة واحدة مفتوحة `MGR-2025-2026` |
| `financial_budgets` (21) / `financial_budget_lines` (10) | الموازنات مقابل الفعلي | نسخ وإصدارات (`version_no`), `status` |
| `fixed_assets` (22) / `fixed_asset_depreciations` (10) | أصول وإهلاك | `acquisition_cost`, `journal_id` لكل إهلاك |

## 3) المستندات الموحّدة (العمود الفقري للتجارة)
| الجدول | الغرض | أعمدة حاسمة |
|---|---|---|
| `documents` (23) | **رأس كل مستند تجاري** بنوع `document_type` | `document_type`, `status`, `currency_code`, `exchange_rate`, `header_discount_amount/rate`, `freight_amount`, `tax_amount`, `tax_rate_applied`, `due_date`, `notes` |
| `document_lines` (14) | أسطر المستند | `quantity`, `unit_price`, `discount_amount`, `line_total`, `received_quantity`, `accepted_quantity`, `unit_code`, `conversion_to_base`, `base_quantity` |
| `sales_invoices` (6) | بيانات إضافية لفاتورة البيع | `document_id`, `sales_order_id` (NULL ⇒ بيع مباشر), `warehouse_id`, `journal_id` |
| `purchase_invoices` (6) | بيانات إضافية لفاتورة الشراء | `document_id`, `purchase_order_id` (NULL ⇒ شراء مباشر), `warehouse_id`, `journal_id` |
| `sales_invoice_allocations` (6) | تخصيص كمية الفاتورة (تسليم أو مباشر) | `invoice_line_id`, `delivery_line_id`, `unit_cost` |
| `purchase_invoice_allocations` (8) | تخصيص كمية الشراء لسطر استلام أو مباشر | `receipt_line_id`, `unit_cost`, `conversion_to_base` |
| `purchase_invoice_freight_lines` (9) | سطور شحن مرسملة | `amount`, `exchange_rate` |
| `sales_deliveries` (12) / `sales_delivery_lines` (5) / `sales_delivery_costs` (6) | أمر بيع ← تسليم ← تكلفة FIFO | `unit_cost` لكل سطر تسليم |
| `purchase_receipts` (12) / `purchase_receipt_lines` (12) | استلام مشتريات (مقبول/مرفوض) | `accepted_quantity`, `rejected_quantity`, `unit_cost` |
| `sales_returns` (18) / `sales_return_lines` (18) | مرتجع بيع | `accepted_quantity`, `rejected_quantity`, `stock_movement_id`, `unit_cost` |
| `purchase_returns` (18) / `purchase_return_lines` (16) | مرتجع شراء | `purchase_invoice_document_id`, `stock_movement_id` |
| `document_number_sequences` (4) | عدّاد أرقام المستندات لكل (منشأة، فرع، بادئة) | `prefix`, `last_value` |
| `document_attachments` (17) | مرفقات (private bucket) | `entity_type`, `entity_id`, `storage_bucket`, `storage_path`, `mime_type`, `status` |

**قيم `document_type` الحيّة:** `sales_invoice`, `purchase_invoice` فقط في البيانات (155/97). الأنواع الأخرى (sales_order, purchase_order, sales_delivery, purchase_receipt, quotation, sales_return, purchase_return, cash_document…) مدعومة منطقياً لكن لا توجد لها قيود CHECK على العمود ⇒ مساحة لانحراف القيم.

## 4) الخزينة والبنوك والمحافظ
| الجدول | الغرض |
|---|---|
| `cash_boxes` (8) / `bank_accounts` (12) / `wallet_accounts` (13) | مصادر النقد الثلاثة، كل منها مرتبط بـ`gl_account_id` |
| `cash_documents` (25) | سندات قبض/صرف/مردود عميل/مردود مورد؛ `document_type`, `payment_method (cash/bank/check/wallet/mixed)`, `status (draft/approved/posted/cancelled)`, `journal_id`, `production_order_id`, `subcontract_job_id` |
| `cash_document_tenders` (11) | الدفع متعدد المصادر (سطر لكل مصدر) |
| `cash_document_allocations` (4) | تخصيص السند لفاتورة |
| `cash_document_return_allocations` (6) | تخصيص السند لمرتجع |
| `cash_document_account_allocations` (6) | تخصيص لسند مصروف على حساب GL |
| `cash_transfers` (23) | تحويل بين خزائن/بنوك/محافظ |
| `treasury_opening_balances` (14) | أرصدة افتتاحية للخزينة (بقيد) |
| `bank_reconciliations` (13) / `bank_reconciliation_lines` (12) | مطابقة كشف البنك |

## 5) المخزون
| الجدول | الغرض | ثوابت |
|---|---|---|
| `warehouses` (8) | 6 مخازن حيّة: `RAW, WIP, FG, PUR, SCR, SUB` | `warehouse_type` يقيّد ما يُسمح به |
| `stock_movements` (35) | **المصدر الوحيد للكمية** | `movement_type`, `quantity_in/out`, `unit_cost`, `journal_id`, ومفاتيح ربط لكل مصدر (فاتورة/مرتجع/تحويل/جرد/تصنيع/تعهيد) |
| `stock_cost_layers` (11) | طبقات FIFO | `quantity_remaining`, `unit_cost`, `layer_date`, `source_movement_id` |
| `stock_transfers` (13) / `stock_transfer_lines` (9) | تحويل مخزني (حركتان + قيدان) | `base_quantity` |
| `stock_counts` (13) / `stock_count_lines` (10) | جرد | `system_quantity`, `counted_quantity`, `variance_quantity` |

**أنواع الحركات الحيّة (492 حركة):** `sales_invoice 224`, `purchase_invoice 151`, `subcontract_sent 66`, `subcontract_receipt 27`, `stock_count_adjustment 11`, `sales_return 5`, `stock_write_off 5`, `purchase_return 3`.

## 6) التصنيع والتعهيد
| الجدول | الغرض |
|---|---|
| `production_orders` (16) | أمر تصنيع داخلي (`status`: draft/released/in_progress/ready_to_receive/completed/cancelled) — **0 صف حيًّا** |
| `production_order_materials` (13) | خامات الأمر: `planned/issued/consumed/returned_quantity` |
| `production_material_transactions` (18) | حركات صرف/استهلاك/مرتجع/هالك الخامات + `stock_movement_id` |
| `production_operations` (20) / `production_operation_transactions` (14) | مراحل التشغيل الخارجية (تطريز/طباعة) وتسليمها/استلامها |
| `production_receipts` (17) | استلام دفعات الإنتاج: `received/accepted/rejected`, `unit_cost`, `scrap_journal_id`, `manufacturing_cost_journal_id` |
| `production_cost_entries` (17) | تكاليف إضافية (`cost_type`): outsourced_operation, external_operation_cost, … |
| `production_rework_orders` (20) | أوامر إعادة تشغيل مرتبطة بفحص جودة/قرار |
| `boms` (6) / `bom_lines` (8) | قوائم مواد مُصدَّرة (`version`, `is_active`) — غير مستخدمة في البيانات |
| `subcontract_jobs` (19) | 27 مهمة (كلها `completed`) + عدّادات مواد/مرتجع/هالك/مستهلك |
| `subcontract_job_materials` (13) / `subcontract_job_material_transactions` (18) | خامات التعهيد وحركاتها |
| `subcontract_job_receipts` (17) | استلام نهائي/جزئي من المتعهد |
| `subcontract_job_costs` (17) | أجور/تكاليف المتعهد |
| `subcontract_operation_custody_transactions` (22) | **دفتر عهدة منفصل عن `stock_movements`** لكل مرحلة تشغيل |
| Views: `subcontractor_custody_statement` (40), `subcontractor_custody_valuation` (29) | كشف وعهدة وتقييم |

## 7) الجودة
`quality_inspections` (17) → `quality_inspection_defects` (9) → `quality_dispositions` (7) → `production_rework_orders` → `quality_rework_material_transactions` (16)؛ و`quality_receipt_links` (8) لربط الاستلام بالفحص، و`quality_defect_codes` (9) كتالوج أكواد العيوب. حيًّا: 27 فحصًا كلها `finalized`.

## 8) الموارد البشرية
`hr_departments`, `hr_positions`, `hr_shifts`, `hr_employees`, `hr_attendance`, `hr_leaves` (`hr_leave_requests`), `hr_employee_advances`/`hr_advance_repayments`, `hr_attendance_penalty_policies` (30 عمودًا: سياسات جزاءات بإصدارات), `hr_payroll_periods`, `hr_payroll_items`, `hr_payroll_journals`, `hr_payroll_disbursements`. حيًّا: لا توجد فترات رواتب.

## 9) Views (11) — كلها `security_invoker`
| View | الدور |
|---|---|
| `inventory_valuation` (24) | كمية وقيمة لكل (مخزن، صنف، متغيّر) من الحركات مع `valuation_status valued/zero` |
| `product_register` (16) | سجل الأصناف مع الرصيد والتصنيف |
| `invoice_register` (25) | سجل الفواتير الموحّد للقراءة السريعة |
| `invoice_settlement_status` (14) | حالة تسوية كل فاتورة (مسددة/جزئية/غير مسددة) — نطاق فرع |
| `sales_returnable_allocations` (24) / `purchase_returnable_allocations` (24) | الكميات القابلة للمرتجع من كل تخصيص |
| `cash_voucher_register` (27) / `cash_transfer_register` (28) | سجلات سندات/تحويلات الخزينة |
| `cash_invoice_allocation_reservations` (3) | المبالغ المحجوزة على الفواتير من السندات |
| `subcontractor_custody_statement` (40) / `subcontractor_custody_valuation` (29) | كشف وتقييم عهدة المتعهد |

## 10) نمط الدوال (Pattern)
- **256 دالة `public` + 265 في `private`.**
- النمط المعتمد: `public.<name>` بـ`SECURITY INVOKER` (تحقق هوية/تفويض فقط) → `private.<name>_impl` بـ`SECURITY DEFINER` و`search_path = ''` (أو `public, private, pg_temp` في دوال قليلة قديمة مثل `post_journal_impl`).
- كل دوال `private` مسحوبة من `public`, `anon` (`revoke`)، و`authenticated` لا يملك EXECUTE على التطبيقات الخاصة إلا بمنح صريح.
- **0 دالة قابلة للتنفيذ من `anon`.**
- دوال الإسناد/الصلاحية: `private.has_permission(code, branch)`, `private.has_any_permission(codes[], branch)`, `private.has_org_permission(codes[], org)`.
- دوال عرض/تجميع: `invoice_settlement_for_branch`, `invoice_settlement_for_branch_fast`, `product_branch_balances`, `report_movement_ledger`, `report_*_display`, `invoice_register_page`, `cash_voucher_register_page`, `return_register_page`, `trade_order_register_page`, `account_balance_as_of`, `party_balances`, `dashboard_*`, `get_my_module_access`, `get_my_quality_access`, `erp_light_bootstrap`.
- دوال ترحيل: `post_*_impl` + `private.post_journal_impl` كبوابة نهائية لكل قيد.

## 11) سياسات RLS — التصنيف
| النمط | العدد | مثال |
|---|---|---|
| صلاحية واحدة على الفرع (`has_permission`) | 62 | قراءة المستندات بـ`sales.view` |
| أي من صلاحيات (`has_any_permission`) | 61 | سجلات القراءة المشتركة |
| صلاحية على مستوى المنشأة (`has_org_permission`) | 22 | المراجع العامة/الإعدادات |
| عضوية فرع/ملكية صف (`user_branch_access`, `created_by = auth.uid`) | 46 | مسودات المستخدم، `profiles`, `notifications` |

- كل السياسات تستخدم `(select auth.uid())` (تهيئة initplan) — مُتحقَّق في أسلوب الهجرات `20261215180000_rls_permission_semi_join`.
- `DELETE` مقيّد عمدًا: 4 سياسات فقط (مسودات قابلة للحذف + سجلات أخطاء + مرفقات).
- `authenticated` لا يملك `INSERT/UPDATE/DELETE` على `stock_movements`, `journals`, `journal_lines` (مسحوبة) — الكتابة عبر RPC فقط.

## 12) سجل الهجرات الحيّ مقابل المستودع
| البند | القيمة |
|---|---|
| ملفات المستودع | 491 |
| صفوف السجل الحيّ | 445 (430 اسمًا مميزًا) |
| أسماء مكررة في السجل | 11 (`accounting_*` ×2، `purchase_invoice_display` ×4، `purchase_invoice_register_display` ×4، `enforce_positive_one_sided_journal_lines` ×2، `report_table_display` ×2، `dashboard_drilldown_display` ×2، `revoke_public_execute_from_draft_mutation_impls` ×2، `purchase_invoice_companion_settlement_parity` ×2) |
| أسماء في السجل وليست في المستودع | 8 (`coa_posting_guards_reviewed_test`, `link_subcontract_sheet_invoices`, `manager_purchase_import_review_wording`, `manager_purchase_missing_quantity_hold`, `party_balances_tax_inclusion`, `restore_branch_safe_invoice_settlement_after_dashboard_sync`, `restore_tax_inclusive_invoice_settlement_after_security_sync`, `restrict_subcontract_dispatch_rpc_grants`) |
| ملفات مستودع بلا صف سجل | 69 — تحقّقت الكائنات: **68 منها مطبّقة فعليًا** (بقايا أسماء قديمة/DML/تنظيف)، وواحد غير مطبّق: `20261224090000_document_notes_placeholder_guard` (الدالة/الزناد `private.normalize_document_notes` غير موجودة، و`documents` يحمل زنادين فقط) |

**كيف تُقارن مستقبلًا:** طابق **بالاسم** لا بالإصدار (أختام السجل الحيّة تختلف عن أسماء ملفات المستودع، مثل `20261206072817 direct_purchase_invoice_unit_conversion` مقابل `20261206120000_…`)، ثم تحقّق من وجود الكائنات لا من الصف.
