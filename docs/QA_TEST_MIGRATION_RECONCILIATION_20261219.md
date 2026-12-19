# تقرير مطابقة ترحيلات QA/Test وتسجيل التنفيذ المضبوط — 2026-12-19

> **تنبيه بيئي:** QA وTest هما المشروع نفسه. فوّض المستخدم صراحةً في 2026-12-19 استخدامه لتطبيق migrations مختارة واختبارات كتابة مضبوطة. لا reset/truncate/reseed ولا تعديل بيانات الأعمال القائمة؛ كل fixtures الاختبارية حتى الآن داخل transactions مع ROLLBACK. Production منفصلة ولم تُكتب.

## النتيجة

**الحالة: BLOCKED — ممنوع تطبيق أي Migration على Test القديمة؛ لا توجد قاعدة تطوير مستقلة معتمدة حالياً.**

تم فحص مشروع Supabase:
- الاسم: `ms-factory-erp-Test` (وهو نفسه QA).
- Project Ref: `zscquwqjcjdzswbwzvsc`.
- الحالة: `ACTIVE_HEALTHY`.
- PostgreSQL: 17.12.
- سجل Supabase عند خط الأساس: 292 migration؛ السجل الحالي بعد 17 تطبيقاً مضبوطاً: 309 migrations.
- فرع المستودع الذي تمت مراجعته: `delivery-audit-fixes-20261219`.
- ملفات `supabase/migrations` في الفرع: 379 ملفاً، لكل منها بادئة إصدار فريدة من 14 رقماً.

## المطابقة بحسب اسم الترحيل

بعد إزالة بادئة الإصدار من اسم الملف، وإزالة لاحقة `_legacy_duplicate` عند المقارنة:
- 289 من أسماء الترحيلات المسجلة في QA/Test لها ملف باسم مطابق في المستودع.
- 3 أسماء مسجلة في QA/Test لم يُعثر على ملف مطابق لها.
- 90 ملفاً في المستودع لا يوجد اسم مطابق لها في سجل QA/Test.
- يوجد اختلاف في رقم الإصدار بين سجل قاعدة البيانات واسم الملف لعدد 154 إصداراً مسجلاً؛ كما ظهرت 5 حالات تشابه رقم الإصدار مع اختلاف الاسم.

هذه مقارنة أسماء وليست إثباتاً لتطابق محتوى SQL. لا يجوز اعتبار الملفات الـ90 ترحيلات آمنة للتطبيق تلقائياً، ولا اعتبار الترحيلات الثلاثة المفقودة غير مهمة. يلزم مقارنة محتوى كل ملف، وأثره، والاعتماديات، وحالة الـschema الفعلية.

## أسماء مسجلة في QA/Test دون ملف مطابق

1. `invoice_header_discounts_prod_sync`
2. `product_register_balance_and_service_exclusion_prod_sync`
3. `link_subcontract_sheet_invoices`

قد تكون هذه الأسماء بقايا مزامنة/إصدارات سابقة؛ يلزم استرجاع مصدر SQL أو إثبات أن أثرها ممثل في ترحيل آخر قبل إغلاقها.

## ملفات في المستودع غير موجودة بالاسم في سجل QA/Test عند خط الأساس (292 migration)

### بيانات Manager والاستيراد والتسويات التاريخية
- `20261207163000_preserve_legacy_manager_order_status.sql`
- `20261207180000_stage_manager_inventory_snapshot.sql`
- `20261207183000_apply_manager_inventory_warehouse_mapping_and_open_jobs.sql`
- `20261207191000_hold_negative_zipper_opening_balance.sql`
- `20261207220000_convert_legacy_manager_orders_to_subcontract_jobs.sql`
- `20261207230000_restore_completed_legacy_subcontract_acceptance.sql`
- `20261207235000_seed_manager_inventory_snapshot_staging.sql`
- `20261213150000_attribute_p79_p81_companions_to_hook.sql`
- `20261215200000_reopen_m_po_26_27_28.sql`
- `20261215240000_import_logs.sql`
- `20261215250000_classification_and_import_hardening.sql`
- `20261215260000_import_logs_entity_permissions.sql`
- `20261215270000_delete_wallet_legacy_bank.sql`
- `20261215280000_delete_orphan_mgr_accounts.sql`
- `20261215290000_delete_duplicate_party_accounts.sql`
- `20261215300000_restore_party_control_accounts.sql`
- `20261215310000_coa_structure_and_cashflow.sql`
- `20261215320000_delete_wallet_legacy_gl.sql`
- `20261215330000_manager_reconciliation_adjustments.sql`

### المبيعات والمشتريات والمحاسبة والتكلفة
- `20261212150000_invoice_header_discounts.sql`
- `20261212160000_product_register_balance_and_service_exclusion.sql`
- `20261212170000_journal_line_party_attribution.sql`
- `20261212171000_journal_line_party_from_manager_export.sql`
- `20261212190000_subcontractor_party_kind_only.sql`
- `20261213120000_fix_posted_sales_edit_header_discount.sql`
- `20261213121000_block_generic_reversal_of_system_journals.sql`
- `20261213123000_fix_cash_allocation_validator_header_discount.sql`
- `20261213124000_fix_return_valuations_header_discount.sql`
- `20261213125000_fix_posted_purchase_edit_header_discount.sql`
- `20261213130000_revalidate_cost_centers_at_posting.sql`
- `20261213131000_renew_periods_no_overlap.sql`
- `20261213132000_discharge_rework_materials.sql`
- `20261213140000_tax_dormant_configuration.sql`
- `20261213141000_manual_journal_direction.sql`
- `20261213142000_period_closing_entries.sql`
- `20261213143000_late_production_cost_variance.sql`
- `20261213144000_party_settlement_cash_vouchers.sql`
- `20261213145000_fifo_inventory_costing.sql`
- `20261213146000_payroll_cost_center_allocation.sql`
- `20261213147000_fifo_layer_rebuild_and_valuation.sql`
- `20261213151000_report_server_aggregates.sql`
- `20261213152000_guard_purchase_edit_fifo_rebuild.sql`
- `20261213153000_erp_light_bootstrap.sql`
- `20261213154000_dashboard_server_aggregates.sql`
- `20261213160000_full_posted_purchase_invoice_edit.sql`
- `20261213161000_full_posted_sales_invoice_edit.sql`
- `20261213162000_production_plan_receipt_edit.sql`
- `20261213163000_posted_invoice_party_warehouse_edit.sql`
- `20261213164000_posted_cash_document_transfer_edit.sql`
- `20261214120000_unify_invoice_outstanding_refund_direction.sql`
- `20261214131000_manual_journal_fifo_invoice_settlement.sql`
- `20261214132000_cash_allocation_manual_fifo_guard.sql`
- `20261214140000_issue_production_materials_selected.sql`
- `20261214141000_production_partial_issue_completion.sql`
- `20261214142000_purchase_invoice_freight_capitalization.sql`
- `20261214143000_edit_production_order_materials.sql`
- `20261214144000_purchase_freight_lines.sql`
- `20261214145000_edit_subcontract_job_materials.sql`
- `20261215120000_covering_indexes_perf.sql`
- `20261215130000_invoice_settlement_branch_rpc.sql`
- `20261215140000_product_branch_balances_rpc.sql`
- `20261215150000_settlement_rpc_security_definer.sql`
- `20261215160000_report_operational_aggregates.sql`
- `20261215170000_report_movement_ledger_rpc.sql`
- `20261215180000_rls_permission_semi_join.sql`
- `20261215190000_returnable_invoices_rpc.sql`
- `20261215210000_wallet_code_retire.sql`
- `20261215220000_coa_posting_guards.sql`
- `20261215230000_product_classification.sql`
- `20261215230100_product_register_classification.sql`

### الأداء والخزينة والتصنيع والتشغيل
- `20261216090000_perf_indexes_batch_a.sql`
- `20261216120000_fk_leading_indexes.sql`
- `20261216140000_account_balance_as_of.sql`
- `20261216220000_treasury_expense_account_vouchers.sql`
- `20261216230000_dashboard_inventory_party_summary.sql`
- `20261217090000_external_operation_stage_cost.sql`
- `20261217100000_full_consumption_issue_costing.sql`
- `20261217110000_drop_legacy_material_usage_rpcs.sql`
- `20261217120000_cash_voucher_cost_order_capitalization.sql`
- `20261218090000_server_aggregation_c3.sql`
- `20261218100000_production_order_notes.sql`
- `20261218130000_merge_open_financial_periods.sql`
- `20261218140000_revoke_anon_cancel_journal_draft.sql`
- `20261218150000_manufacturing_unit_cost.sql`
- `20261218170000_draft_edit_reason_and_returns.sql`
- `20261219120000_fix_sales_return_draft_delivery_units.sql`
- `20261219130000_branch_safe_invoice_settlement_security.sql`
- `20261219154000_invoker_wrappers_for_draft_mutations.sql`
- `20261219154100_harden_private_mutation_search_paths_and_fk_indexes.sql`
- `20261219154200_invoker_expense_voucher_wrapper.sql`

## Delta بعد التفويض — 10 migrations مطبقة على QA/Test

| اسم الهجرة المسجل في Supabase | ملف المصدر في الفرع | الإصدار المسجل في Supabase |
|---|---|---|
| `draft_edit_reason_and_returns` | `20261218170000_draft_edit_reason_and_returns.sql` | `20261219141452` |
| `invoker_wrappers_for_draft_mutations` | `20261219154000_invoker_wrappers_for_draft_mutations.sql` | `20261219141500` |
| `harden_private_mutation_search_paths_and_fk_indexes` | `20261219154100_harden_private_mutation_search_paths_and_fk_indexes.sql` | `20261219141502` |
| `cash_voucher_cost_order_capitalization` | `20261217120000_cash_voucher_cost_order_capitalization.sql` | `20261219141548` |
| `invoker_expense_voucher_wrapper` | `20261219154200_invoker_expense_voucher_wrapper.sql` | `20261219141604` |
| `branch_safe_invoice_settlement_security` | `20261219130000_branch_safe_invoice_settlement_security.sql` | `20261219141606` |
| `external_operation_stage_cost` | `20261217090000_external_operation_stage_cost.sql` | `20261219141743` |
| `revoke_service_role_settlement_access` | `20261219170000_revoke_service_role_settlement_access.sql` | `20261219142045` |
| `manual_journal_direction` | `20261213141000_manual_journal_direction.sql` | `20261219142215` |
| `restore_invoker_manual_journal_wrapper` | `20261219171000_restore_invoker_manual_journal_wrapper.sql` | `20261219142431` |
| `issue_production_materials_selected` | `20261214140000_issue_production_materials_selected.sql` | `20261219142830` |
| `production_partial_issue_completion` | `20261214141000_production_partial_issue_completion.sql` | `20261219142831` |
| `fifo_inventory_costing` | `20261213145000_fifo_inventory_costing.sql` | `20261219142943` |
| `full_consumption_issue_costing` | `20261217100000_full_consumption_issue_costing.sql` | `20261219143005` |
| `exclude_waste_from_production_output_cost` | `20261219172000_exclude_waste_from_production_output_cost.sql` | `20261219143153` |
| `drop_legacy_material_usage_rpcs` | `20261217110000_drop_legacy_material_usage_rpcs.sql` | `20261219143252` |
| `restore_full_issue_production_costing` | `20261219173000_restore_full_issue_production_costing.sql` | `20261219143331` |

> أداة التطبيق سجّلت أرقاماً مولدة وقت التنفيذ، لذلك لا تطابق بادئات الملفات ذات 14 رقماً. قارن `name` ومحتوى SQL، ولا تعتبر اختلاف version وحده دليلاً على ترحيل مختلف.

### اختبارات كتابة rollback المنفذة
- `22023` للتعهيد: first-stage dispatch بلا warehouse، منع warehouse للمرحلة الأولى، منع المرحلة التالية قبل الاستلام، استلام إلى مخزن ثم dispatch للمرحلة التالية. نجحت اختبارات custody/operation transactions؛ كل البيانات تراجعت.
- التسويات: فواتير بيع وشراء اصطناعية مع journal يدوي 30؛ FIFO خصص 30 للأقدم فقط (المتبقي 70) وصفر للثانية (المتبقي 100). كما رُفض الفرع غير المصرح به بـ`42501` ولم يعرض الـinvoker view مستند الفرع الآخر.
- سند مصروف: إنشاء draft بقيمة 100 وتخصيص واحد؛ رفض تخصيص 99 مقابل سند 100 بـ`23514`.
- القيود اليدوية: رفض اتجاه غير صحيح بـ`23514` وقبول قيد مصروف/خزينة صحيح بعد فتح فترة اختبار اصطناعية؛ كل ذلك rollback.
- wrappers تعديل الفواتير والمرتجعات: اختبارات not-found متوقعة (`P0002`) بدون أثر دائم.
- تم التحقق من أن RPC wrappers العامة SECURITY INVOKER، والـprivate helpers SECURITY DEFINER مع `search_path=''`، ولا يوجد EXECUTE لـanon أو service_role على الدوال المعنية؛ authenticated فقط.
- لا توجد بيانات اختبار متبقية: documents=5، journals=5، journal_lines=10، cash_documents=1، production_operations=0، operation transactions=0، custody transactions=0، subcontract_jobs=1، production_orders=0.
- لم يحدث أي تعديل أو migration أو اختبار كتابة على Production.

## خطوات الإغلاق المطلوبة

1. تثبيت نسخة QA/Test الاحتياطية وإثبات إمكانية استعادتها إلى بيئة معزولة.
2. استخراج سجل `supabase_migrations.schema_migrations` كاملاً، مع مقارنة أسماء الإصدارات وأرقامها.
3. مقارنة محتوى SQL لكل اسم متطابق بين المستودع والقاعدة، وليس الاسم فقط.
4. تحديد الملفات التي تمثل إعادة تسمية أو legacy duplicate، وتوثيق الربط بين الإصدار القديم والجديد.
5. مراجعة كل ملف غير مسجل وتصنيفه: schema-only، security، index/performance، data migration، أو destructive/data cleanup.
6. لا تُشغّل data migrations الخاصة بـManager أو أوامر DELETE/UPDATE على QA/Test قبل فحص أثرها على البيانات الموجودة وموافقة منفصلة.
7. بعد اكتمال المطابقة، تجهيز خطة تطبيق مرتبة مع preconditions وpostconditions وrollback/restore لكل دفعة.
8. **لا تطبق migrations بشكل جماعي على QA/Test.** استمر فقط بالملفات التي تمت مراجعتها فردياً مع preconditions/postconditions. لا تنفذ data migrations أو destructive cleanup الخاصة بـManager قبل مراجعة البيانات وموافقة منفصلة.
9. عدم لمس Production أو نشر Worker الإنتاج ضمن هذه الخطوات.

## قيود السلامة

- تم تنفيذ 17 migrations مختارة واختبارات كتابة مضبوطة على QA/Test بعد تفويض المستخدم؛ كل بيانات fixtures الاختبارية تراجعت بـROLLBACK.
- لم يتم تنفيذ أي SQL أو تغيير على Production.
- يمنع reset أو truncate أو reseed أو حذف أو استبدال بيانات QA/Test. الاستخدام محصور في migrations المختارة والاختبارات الاصطناعية المضبوطة.
- نجاح CI على PGlite لا يثبت أن Test لديها نفس schema أو migration history، ولا يمنح موافقة لاستخدامها.


## فحص عينات البيانات في QA/Test

استعلامات القراءة فقط على QA/Test أظهرت:
- `public.production_orders`: صفر صفوف.
- `public.subcontract_jobs`: أمر واحد فقط هو `SC-2026-0001` بحالة `draft`، planned=360 وreceived=0.
- لا توجد أوامر `MGR-PO-26/27/28` في قاعدة QA/Test.

هذه البيانات لا تمثل بيانات Manager التي بُنيت عليها بعض ترحيلات الاستيراد والتسوية. لذلك لا يجوز تشغيل ترحيلات Manager التاريخية على Test القديمة باعتبارها مجرد تحديث Schema، كما لا يجوز اعتبارها بيئة قبول بديلة.

## ملفات عالية الخطورة تمت مراجعتها مبدئياً

| الملف | الأثر الظاهر من SQL | القرار |
|---|---|---|
| `20261207220000_convert_legacy_manager_orders_to_subcontract_jobs.sql` | يحتوي `DELETE FROM public.production_orders` دون شرط صفوف في العبارة؛ ينشئ أوامر تعهيد من بيانات Legacy | **ممنوع التطبيق** قبل إعادة كتابة/عزل الإجراء وإثبات أثره |
| `20261215200000_reopen_m_po_26_27_28.sql` | يعكس قيد استلام MGR-PO-26، يغير stock movements وFIFO layers، ويحذف receipt بعد شروط تحقق مرتبطة ببيانات MGR | **ممنوع التطبيق** على QA الحالية؛ بيانات MGR غير موجودة |
| `20261213147000_fifo_layer_rebuild_and_valuation.sql` | يحذف طبقات FIFO غير المرتبطة بحركة ثم يعيد بناء طبقات التكلفة | يحتاج backup/restore وتجربة مقارنة قبل أي تطبيق |
| `20261215270000_delete_wallet_legacy_bank.sql` | يحذف سجلات من bank_accounts ويحدث chart_of_accounts | مراجعة الاعتماديات والبيانات قبل التطبيق |
| `20261215280000_delete_orphan_mgr_accounts.sql` | يحذف حسابات دليل تبدأ بـ MGR- | مراجعة حسابات Manager وقيودها قبل التطبيق |
| `20261215290000_delete_duplicate_party_accounts.sql` | يحذف حسابات مكررة من دليل الحسابات | يتطلب إثبات عدم وجود قيود أو روابط مرجعية |
| `20261215320000_delete_wallet_legacy_gl.sql` | يحذف حسابات دفتر أستاذ مرتبطة بمحافظ قديمة | يتطلب فحص القيود والاعتماديات |
| `20261215330000_manager_reconciliation_adjustments.sql` | ينشئ قيود يومية/سطور قيود ويعيد بناء أجزاء منها | لا يطبق قبل مراجعة محاسبية ومطابقة مستندات المصدر |
| `20261217110000_drop_legacy_material_usage_rpcs.sql` | يحذف RPCs قديمة للتصنيع والتعهيد | يلزم إثبات أن كل العملاء والواجهات انتقلت إلى البدائل |

المراجعة أعلاه أولية على مستوى محتوى SQL والأوامر الظاهرة؛ ليست موافقة لتطبيق أي ملف. يلزم مراجعة كاملة للـpreconditions والـpostconditions والاعتماديات وخطة الاستعادة لكل ترحيل.


## خط أساس Production (قراءة فقط)

تم التحقق من مشروع Production `MS-Factory-ERP` بالمرجع `kgnucuzqiauufyiageez`:
- الحالة `ACTIVE_HEALTHY`، PostgreSQL 17.12.
- سجل Production يحتوي 391 migration، وآخر إصدار مسجل `20261219120000_fix_sales_return_draft_delivery_units`.
- ترحيلات PR #26 ابتداءً من `20261219130000` غير مطبقة على Production.
- Supabase Advisors ما زالت تعرض:
  - Critical واحد: `public.invoice_settlement_status` كـ Security Definer View.
  - Warning واحد: Leaked Password Protection غير مفعلة.
  - 7 Warnings: دوال SECURITY DEFINER قابلة للاستدعاء من authenticated.

هذا يؤكد أن إصلاحات PR #26 لم تصل إلى Production. لا تطبقها على Production مباشرة أو على Test القديمة. يلزم provision بيئة تطوير مستقلة ومعتمدة، ثم اختبار migrations والوظائف عليها، ومراجعة مستقلة وخطة نشر/رجوع وموافقة صريحة قبل أي تغيير Production. تقرير QA/Test الحالي يسجل خط أساس الانحرافات والـ10 migrations المطبقة والاختبارات المنفذة؛ لا يمنح إذناً لتطبيق الملفات المتبقية دون مراجعة.


### ملحق اختبارات الإنتاج والتعهيد
- `issue_production_materials_selected` و`production_partial_issue_completion` و`fifo_inventory_costing` و`full_consumption_issue_costing` و`drop_legacy_material_usage_rpcs` طُبقت على Test بعد فحصها. لا توجد أوامر إنتاج فعلية في Test، لذلك تم بناء أمر اصطناعي داخل transaction.
- دورة الإنتاج الكامل نجحت: stock count اصطناعي، FIFO issue، quality inspection، receipt، completed. في اختبار الهالك الجزئي: accepted=1/rejected=1، unit_cost=25، وقيد scrap متوازن 7300/1310 بقيمة25.
- تم اختبار dispatch خامات التعهيد على دفعتين FIFO ورفض مخزن فرع آخر/أمر مغلق. كل البيانات تراجعت بـROLLBACK.
- سجل QA/Test الآن 309 migrations؛ Production ما زالت 391 ولم تتغير.
- migration `exclude_waste_from_production_output_cost` طُبقت خلال استكشاف مسار usage legacy، ثم `restore_full_issue_production_costing` أعادت قاعدة full-issue بعد التأكد أن `drop_legacy_material_usage_rpcs` هو المسار المعتمد؛ لا تعتمد التعديل التجريبي المنسوخ كقاعدة تكلفة حالية.


## تحديث الحالة بعد تفويض استخدام QA/Test — 2026-12-19

- طُبقت 26 migration مختارة على QA/Test؛ السجل الحالي 318 (baseline 292). Production بقيت 391 ولم تتغير.
- من ملفات خط الأساس الـ90 غير المطابقة بالاسم، 21 ملفاً طُبق الآن، فيتبقى 69 اسماً يحتاج إعادة مطابقة. أضيفت أيضاً migrations follow-up جديدة: `20261219170000_revoke_service_role_settlement_access`، `20261219171000_restore_invoker_manual_journal_wrapper`، `20261219172000_exclude_waste_from_production_output_cost` (superseded)، `20261219173000_restore_full_issue_production_costing`، و`20261219174000_fix_purchase_freight_posting_journal`.
- migrations الإضافية من خط الأساس التي طُبقت: tax_dormant_configuration، production_order_notes، revoke_anon_cancel_journal_draft، manufacturing_unit_cost، fix_sales_return_draft_delivery_units، purchase_invoice_freight_capitalization، edit_production_order_materials، purchase_freight_lines.
- نجحت اختبارات التصنيع الكامل/الجزئي والهالك، dispatch خامات التعهيد، تكلفة التصنيع الإضافية، مرتجعات المبيعات بوحدة تحويل، ومشتريات الشحن. كل بيانات الاختبار داخل ROLLBACK.
- تم إصلاح تعارض ترتيب tax/freight: migration الضرائب كانت قد استبدلت دالة posting بنسخة لا تفصل freight payable؛ أضيفت `20261219174000_fix_purchase_freight_posting_journal` لفصل دائن المورد 2100 عن دائن الشحن 2240 وإبقاء تكلفة المخزون شاملة الشحن. اختبار 100 أصناف +10 freight نجح بقيد 1300 Dr110 / 2100 Cr100 / 2240 Cr10.
- أضيف تقرير Manager/ERP: `docs/MANAGER_ERP_RECONCILIATION_20261219.md`. يثبت فجوة MGR-PO-27/28 ويفسر كمية Lacoste 481 دون استلام MGR-PO-26، ويعرض تعارض قيمة Lacoste بين API وExcel.
- لا يزال CI على أحدث head وBrowser E2E وBackup/Restore وGL/FIFO reconciliation والمستندات الأصلية لتكاليف MGR غير مكتملة. لا تغيير على Production.
