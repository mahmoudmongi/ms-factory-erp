# استكمال التدقيق — 2026-12-19 (جلسة 18:17)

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
