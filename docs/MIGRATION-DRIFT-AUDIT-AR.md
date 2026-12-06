# تدقيق اختلاف سجل Migrations — 2026-12-06

## النتيجة

تمت مقارنة قائمة الملفات الفعلية في `supabase/migrations` مع سجل `supabase_migrations.schema_migrations` في قاعدة المشروع `zscquwqjcjdzswbwzvsc` قراءة فقط.

- عدد ملفات SQL المحلية: **151**
- عدد الإصدارات المسجلة في قاعدة البيانات: **151**
- الاختلافات ليست مجرد أسماء؛ توجد إصدارات محلية غير مسجلة، وإصدارات مسجلة لا تطابق أسماء/أرقام الملفات المحلية.
- لم يتم تشغيل أي migration أو تعديل أي بيانات.

## الملفات المحلية غير المطابقة للسجل

هذه الأسماء موجودة في المستودع، لكن لا يوجد إصدار مطابق لها في سجل قاعدة البيانات:

```
20261205151828_accounting_financial_statements_legacy_duplicate
20261205151853_accounting_report_branch_filter_legacy_duplicate
20261205152325_accounting_cost_centers_legacy_duplicate
20261205152834_accounting_cost_center_statement_legacy_duplicate
20261206093746_profile_ui_preferences
20261206120000_direct_purchase_invoice_unit_conversion
20261206140000_document_line_unit_fields
20261206160000_direct_sales_invoice_unit_conversion
20261206180000_sales_return_unit_conversion
20261206190000_linked_purchase_invoice_units
20261206210000_manufacturing_unit_conversion
20261206220000_product_units_manufacturing_read_scope
20261206230000_manufacturing_execution_unit_conversion
20261207080000_invoice_settlement_status_view
20261207090000_invoice_settlement_view_permissions
20261207100000_enforce_customer_credit_limits
20261207110000_invoice_settlement_invoker_security
20261207120000_party_credit_limit_nonnegative
```

## الإصدارات المسجلة في قاعدة البيانات التي لا تطابق أسماء الملفات

```
20261205151828_accounting_financial_statements
20261205151853_accounting_report_branch_filter
20261205152325_accounting_cost_centers
20261205152834_accounting_cost_center_statement
20261206072817_direct_purchase_invoice_unit_conversion
20261206073045_document_line_unit_fields
20261206073445_direct_sales_invoice_unit_conversion
20261206074024_sales_return_unit_conversion
20261206074743_linked_purchase_invoice_units
20261206075805_manufacturing_unit_conversion
20261206080437_product_units_manufacturing_read_scope
20261206080834_manufacturing_execution_unit_conversion
20261206081439_invoice_settlement_status_view
20261206081804_invoice_settlement_view_permissions
20261206082830_enforce_customer_credit_limits
20261206083228_invoice_settlement_invoker_security
20261206083418_party_credit_limit_nonnegative
20261206093746_20261205232500_profile_ui_preferences
```

## قرار السلامة

**ممنوع تشغيل `supabase db push` أو `apply_migration` أو إعادة ضبط قاعدة البيانات حاليًا.**

قبل أي DDL يجب:
1. استخراج محتوى كل migration من المجموعتين ومقارنته بما نفذ فعليًا في قاعدة البيانات.
2. تمييز migrations المنفذة بأسماء تاريخية مختلفة عن migrations غير المنفذة فعلًا.
3. مراجعة الـschema objects الناتجة ومقارنة تعريفاتها، وليس الاعتماد على جدول التاريخ وحده.
4. وضع خطة تسوية لا تعيد تنفيذ DDL أو seed أو grants على كائنات موجودة.
5. اختبار التسوية وكل migration الجديدة على قاعدة QA مستقلة مع rollback مثبت.

وجود 151 إصدارًا في كل جانب لا يعني أن السجل متطابق؛ الفروقات المحددة أعلاه تمنع اعتبار سجل migrations سليمًا.

## دورة الجودة — اعتماديات مؤكدة

تم استخراج تعريفات الدوال الفعلية من قاعدة البيانات:
- `private.receive_production_output_impl`
- `private.receive_subcontract_output_impl`
- `public.receive_production_output`
- `public.receive_subcontract_output`
- `private.post_manufacturing_stock_movement`

والتبعيات:
- Trigger `post_manufacturing_stock_movement` على `stock_movements` ينشئ قيد دفتر الأستاذ آليًا عند إدخال حركات التصنيع.
- RPC الاستلام الداخلي الحالي ينشئ سجل الاستلام، وحركة المخزون المقبول، وقيد الهالك للمرفوض في نفس الإجراء.
- RPC استلام التعهيد الحالي يفعل الشيء نفسه مع سجل التعهيد وحركة المخزون وقيد الهالك.
- جداول الاستلام محمية بالقراءة عبر علاقات أوامر الإنتاج/التعهيد، بينما الكتابة تتم من خلال RPCs ذات صلاحيات محددة.
- دوال المزامنة تتحقق من تطابق المتغير (المقاس/اللون) بين أمر الإنتاج/التعهيد وسجل الاستلام وحركة المخزون.

لذلك، لا يصح إضافة سجل فحص بعد الاستلام الحالي؛ لأن المخزون والقيد يكونان قد ترحلا بالفعل. يجب أن تكون بوابة الجودة قبل ترحيل حركة المخزون، وأن تتم معالجة القبول والهالك وإعادة التشغيل ذريًا مع منع تكرار القيود والحركات.

## CI

تشغيل CI على commit `57640d9b28faefb59441499d84b921ac089da8fe` انتهى بالفشل قبل بدء أي خطوة:
- وظيفتا `build` و`edge-functions` لهما `runner_id=0` و`steps=[]`.
- هذا دليل تعطل/عدم تخصيص runner، وليس دليلًا على فشل build أو على نجاحه.
- يلزم إعادة تشغيل CI بعد توفر runner، ثم تشغيل الفحوص محليًا أو في بيئة تنفيذ فعلية.

## الحالة

- قاعدة البيانات لم تتغير.
- بيانات التشغيل لم تتغير.
- لم يتم تطبيق ميزة الجودة بعد.
- الخطوة التالية الآمنة: تسوية migration drift والتحقق من وجود بيئة QA منفصلة، بالتوازي مع تصميم مسار جودة ذري لا يكرر أثر المحاسبة والمخزون.

## بيئة الاختبار والحالة الصحية

- مشروع Supabase الأساسي حالته `ACTIVE_HEALTHY`، لكنه قاعدة المشروع الوحيدة التي ظهرت في قائمة فروع التطوير.
- لا توجد حاليًا أي Supabase development branches؛ لذلك لا توجد قاعدة QA معزولة متاحة للاختبار.
- إنشاء فرع قاعدة بيانات قد يضيف تكلفة تشغيل؛ لن يتم إنشاؤه قبل إظهار التكلفة والحصول على الموافقة المطلوبة.
- فحص Supabase أعاد تحذيرًا أمنيًا واحدًا: **Leaked Password Protection Disabled**. هذا إعداد Auth مستقل عن دورة الجودة، لكنه يجب أن يدخل ضمن قائمة تقوية الأمان قبل التسليم.
