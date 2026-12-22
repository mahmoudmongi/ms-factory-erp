# استكمال التدقيق — 2026-12-19 (جلسة 18:17)

> **سجل تاريخي — لا يمثل الحالة الحالية.** الحالة الحالية في `docs/FINAL_DELIVERY_REVIEW_2026-12-21.md` و`docs/UAT_2026-12-21.md` و`PROJECT_LOG.md` و`README.md`.


## نطاق التنفيذ والحماية
- العمل على فرع `development-next` فقط.
- HEAD قبل هذا التوثيق: `b5febb9c58791e88bb1b267350a742f9fb6c4564`.
- قاعدة Test المعتمدة: `ms-factory-erp-Test / zscquwqjcjdzswbwzvsc` — الحالة `ACTIVE_HEALTHY`، PostgreSQL 17.12.
- الإنتاج `MS-Factory-ERP / kgnucuzqiauufyiageez` — الحالة `ACTIVE_HEALTHY` وتم التحقق قراءةً فقط.
- لم تُنفذ أي كتابة على Production، ولم يحدث merge إلى Main أو نشر أو reset أو migration repair.

## أدلة CI الأحدث
- Workflow run `50505599942`، رقم التشغيل `2576`، على HEAD نفسه `b5febb9c58791e88bb1b267350a742f9fb6c4564` — النتيجة Success.
- الوظائف الثلاث نجحت: `build` و`edge-functions` و`db-invariants`.
- سجل db-invariants يثبت `105/105` اختبار ناجح، صفر فشل، بما فيها:
  - اختبارات تسوية الفواتير حسب الفرع والصلاحيات.
  - منع تنفيذ RPC التسوية عبر anon أو فرع آخر.
  - اختبار جميع SECURITY DEFINER functions لتثبيت search_path.
- هذا نجاح CI على HEAD الحالي، وليس اعتماداً للإنتاج أو إثباتاً لاكتمال UAT.

## تحقق مباشر إضافي من Test
- سجل migrations: **349**، وآخر version هو `20261219152748`.
- لم يتغير خط أساس الانحراف المسجل في القائمة الرئيسية: 138 تطابقاً حرفياً، 193 اختلاف version بالاسم، 5 اختلافات اسم مع تطابق version، 13 سجل Test بلا مصدر مطابق في الشجرة، و49 ملفاً محلياً بلا سجل Test بالاسم نفسه. يلزم إعادة المقارنة الشاملة بعد استرداد المصادر؛ لا يجوز اعتبار الأرقام معالجة.
- الدالة `public.invoice_settlement_for_branch` حالياً SECURITY INVOKER (`prosecdef=false`) وتتحقق من auth.uid والصلاحيات على الفرع، وتقيد المستندات بالفرع، وتفصل صلاحيات المبيعات والمشتريات. اختبارات CI رقم 99–102 ناجحة.
- الغلاف `public.create_expense_voucher_draft` SECURITY INVOKER ويستدعي helper داخل private؛ helper يتحقق من الهوية وصلاحية الخزينة/الفرع والمنظمة والحسابات وأوامر الإنتاج/التعهيد.
- غلافا `public.create_journal_draft` و`public.update_journal_draft` SECURITY INVOKER. لا يوجد حالياً أي SECURITY DEFINER function داخل schema public وفق الاستعلام المباشر.
- خمس جداول Manager Import داخل schema private عليها RLS دون policies، لكن لا يملك anon أو authenticated أو service_role أي صلاحية SELECT/INSERT/UPDATE/DELETE عليها وفق `has_table_privilege`. لذلك تحذير RLS-without-policy هنا معلوماتي ولا يبرر إضافة policies أو grants عشوائية.
- تحذير الأمان الوحيد بدرجة warning ما زال Leaked Password Protection Disabled. لم يتم تفعيله لتجنب تغيير سلوك تسجيل الدخول دون تقييم أثر وسياسة كلمات المرور.
- إعدادات PostgREST exposed schemas لم تُحسم؛ استعلام `pg_settings` لم يُظهر قيماً لـ `pgrst.db_schemas` أو `pgrst.db_extra_search_path`. لا نستنتج الإعداد من ذلك.

## نقاط لم تُغلق — ما زالت تمنع READY
1. استرداد ومقارنة مصادر migrations الـ13 غير المطابقة، وبالأولوية migrations الخاصة بـ settlement security وservice_role grants وinvoker wrappers وsearch_path.
2. مقارنة SQL دلالياً للـ193 migration التي لها الاسم نفسه واختلاف version، وتصنيف الـ49 ملفاً المحلي غير المسجل بالاسم.
3. حسم فرق تكلفة التصنيع التاريخي 20 مقابل 22.50 عبر أمر التصنيع الأصلي وحركاته؛ لا تعديل تخميني على المعادلة.
4. اختبار يدوي عبر جلسة مستخدم/متصفح لمسار إرسال الخامات للتصنيع والمراحل الخارجية والتحقق من خطأ SQLSTATE 22023.
5. التحقق من PostgREST exposed schemas من إعدادات المشروع الفعلية.
6. قرار مالك النظام بشأن Leaked Password Protection بعد تحليل أثره.
7. استكمال فحوص النسخ الاحتياطي والاستعادة، المطابقات المالية/المخزنية، وUAT والواجهة حسب القائمة الرئيسية.

## تعليمات الاستمرار
- لا تُشغّل migrations تاريخية مطبقة بالفعل، ولا تنشئ SQL تخمينياً من اسم migration.
- يمكن إعادة بناء مصدر مفقود فقط من تعريف حي كامل ومقارنة مستقلة واختبارات PGlite/CI، مع وسمه صراحة بأنه reconstructed.
- كل اختبارات الكتابة على Test فقط وداخل transaction تنتهي بـ ROLLBACK، مع التحقق من عدم بقاء بيانات.
- لا Production writes، لا Main merge، لا حذف لأي مشروع Supabase، ولا نشر.


## تعميق مراجعة تسويات الفواتير
- لا توجد أي مشكلة بدرجة Critical في فحص Supabase Test الحالي؛ نتيجة `get_issues(type=all,severity=critical)` فارغة.
- `public.invoice_settlement_status` View مضبوطة بخياري `security_invoker=true` و`security_barrier=true`، وتعريفها يطبق صلاحيات sales/purchases على الفرع.
- دوال الحساب الداخلية الأربع (`private.invoice_paid_amount`, `invoice_returned_amount`, `invoice_refunded_amount`, `invoice_manual_settlement_pool`) SECURITY DEFINER داخل schema private، مع search_path فارغ، وEXECUTE ممنوح لـ authenticated فقط إضافة إلى postgres؛ anon وservice_role لا يملكان EXECUTE.
- كل helper يتحقق من `auth.uid()` ثم صلاحية المستخدم على الفرع قبل حساب البيانات، ويربط الفاتورة/القيود/السندات بنفس الفرع والمنظمة. دالة manual settlement تتحقق أيضاً من نوع الطرف وحساب الرقابة.
- هذا يدعم سلامة نموذج settlement الحالي، لكنه لا يغلق مراجعة المصدر المفقود للـ migrations ولا يثبت إعداد PostgREST exposed schemas.


## متابعة تنفيذ الأولويات الحرجة والعالية — 2026-12-19 (بعد CI run 2598)

### الحالة المؤكدة
- فرع العمل: `development-next`.
- HEAD الذي اجتاز CI: `a3a224b6943ddffda1578c8224d650c2d4d642eb`.
- Test: `ms-factory-erp-Test / zscquwqjcjdzswbwzvsc` — `ACTIVE_HEALTHY`.
- عدد migrations في Test: **350**، وآخر migration: `20261219163139_fix_invoice_settlement_tax_inclusion`.
- CI run `50511700154` (2598) ناجح: `build`, `edge-functions`, `db-invariants`; **106/106** اختبار ناجح.

### ما تم إصلاحه/استعادته
1. استعادة عشرة مصادر migrations ذات الأولوية الأمنية والمالية والتصنيعية إلى `development-next`. لم تُشغّل هذه migrations التاريخية مرة أخرى على Test.
2. إعادة بناء `20261219143331_restore_full_issue_production_costing.sql` من `pg_get_functiondef` الحي في Test بعد اكتشاف أن النسخة البديلة كانت تحذف مساهمة `manufacturing_unit_cost`؛ اختبارات full-cost وmanufacturing unit cost أصبحت ناجحة.
3. استعادة مصدرين reconstructed مع توثيق provenance والتحقق من الحالة الحية:
   - `invoice_header_discounts_prod_sync`
   - `product_register_balance_and_service_exclusion_prod_sync`
4. إصلاح إجماليات الفواتير التي كانت تستبعد `documents.tax_amount`: migration `20261219163139_fix_invoice_settlement_tax_inclusion` طُبقت على Test فقط، وأصبحت دوال dashboard وRPC وview تستخدم subtotal - header discount + tax.
5. إضافة تغطية SQLSTATE 22023 لمسار صرف خامات التصنيع والمخزن من فرع آخر وأول مرحلة تعهيد. CI يثبت نجاحها ضمن 106 اختباراً.
6. توثيق التقدم والموانع في `PRODUCTION_READINESS_DELIVERY_CHECKLIST.md`.

### Migration drift بعد إعادة المقارنة
- 393 ملف migration محلي مقابل 350 سجل Test.
- 151 تطابقاً حرفياً version+name.
- 193 سجل لها الاسم نفسه مع اختلاف version.
- 5 اختلافات version مطابق وname مختلف؛ أربعة منها ملفات `legacy_duplicate` مقصودة، والخامس profile UI.
- سجل Test واحد لا يوجد له ملف مصدر مطابق بالاسم أو الإصدار: `20261212170159_link_subcontract_sheet_invoices`.
- 49 ملفاً محلياً لا يقابله سجل Test بالاسم نفسه.
- لا توجد duplicate versions في شجرة migrations الحالية.
- لا يزال ممنوعاً تنفيذ migration repair أو إعادة ترقيم جماعية أو تشغيل migrations تاريخية.

### ما لا يزال مفتوحاً
- لا يوجد مصدر موثوق متاح لـ `link_subcontract_sheet_invoices`؛ لم يُنشأ SQL تخميني.
- لا تزال المقارنة الدلالية للـ193 version mismatch والـ49 ملفاً المحلي غير المسجل مطلوبة.
- فرق تكلفة التصنيع التاريخي 20 مقابل 22.50 غير محسوم. Test خالٍ من أوامر الإنتاج وتفاصيل المواد والتكاليف وحركات المخزون؛ وتصدير Manager يحتوي 28 أمر تصنيع لكن لا يحتوي production-order-costs (totalRecords=0). اختبار full-cost المتكامل يثبت صحة المعادلة العامة، لكنه لا يعيد إنتاج الواقعة التاريخية.
- اختبار UI اليدوي لمسار الإرسال لم يُنفذ لعدم توفر جلسة متصفح موثقة/متصلة؛ اختبارات DB والشفرة الساكنة ليست بديلاً عن UAT اليدوي.
- تحذير Supabase الوحيد بدرجة warning هو Leaked Password Protection Disabled؛ يحتاج قرار مالك النظام.
- إعداد PostgREST exposed schemas، والنسخ الاحتياطي/الاستعادة، والمطابقات المالية والمخزنية وUAT ما زالت مطلوبة.

### حماية البيئات
- لم تحدث أي كتابة على Production.
- لم يحدث merge إلى Main أو deploy أو reset أو migration repair.
- لم يُحذف أي مشروع Supabase.
- جميع migrations الجديدة/اختبارات الكتابة وُجهت إلى Test فقط.

**التقييم: NOT READY** حتى إغلاق الموانع المتبقية أعلاه.
