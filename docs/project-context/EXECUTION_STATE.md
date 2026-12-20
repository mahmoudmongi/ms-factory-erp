# MS Factory ERP — Execution State

آخر تحديث: 2026-12-20

## لقطة GitHub
- المستودع: `mahmoudmongi/ms-factory-erp`.
- الفرع الافتراضي: `main`.
- آخر commit تحققنا منه أثناء إعداد هذا الملف:
  - SHA: `383188d64d5cff102e302a3a4ec1e832ff5e0416`
  - الرسالة: `docs: record production authorization hardening`
  - التاريخ: 2026-12-20T19:08:49Z
- بحث الفروع أظهر `main` ونسخة احتياطية باسم `backup-main-20261219-104201`. قاعدة المشروع تمنع استخدام أي فرع غير main؛ لا تحذف النسخة الاحتياطية دون طلب منفصل.
- آخر CI موثق مكتمل بنجاح هو run `50661683783` على commit `eda45bb180673249f6cb5b28f76bfe5f37ccd423`؛ jobs: build وedge-functions وdb-invariants. لم نتحقق هنا من CI على HEAD الأحدث `383188d...`.

## Production
- Supabase Production ref: `kgnucuzqiauufyiageez`.
- تم تطبيق migration `20261220154857_lock_down_user_access_table_writes) بموافقة صريحة، وسجل Supabase النسخة `20261220190828 / lock_down_user_access_table_writes`.
- التحقق بعد التطبيق: الجداول الستة `roles`, `permissions`, `role_permissions`, `user_roles`, `user_branch_access`, `user_module_access` تحت RLS؛ authenticated لديه SELECT فقط، وservice_role يحتفظ بقدرات الكتابة اللازمة للخدمات الخلفية؛ أزيلت سياسات INSERT القديمة المحددة.
- لم تتغير صفوف البيانات في هذه الهجرة.
- Edge Function `admin-create-user` على Production موثقة كنسخة 4 ولا تدعم `inherit`، بينما كود main/Test يدعمه.
- Worker الإنتاج `ms-factory-erp` موثق على version 346 بنسبة 100% بعد rollback. يمنع إعادة نشر الواجهة الحديثة إلى Production قبل حل توافق Edge Function.
- فحص RLS سابق أكد 103/103 جدول public عليه RLS في Production وTest.
- إعداد PostgREST exposed schemas لم يُحسم؛ قراءة SQL السابقة أعادت NULL. يلزم فحص إعداد Data API من لوحة Supabase.

## Test
- Supabase Test ref: `zscquwqjcjdzswbwzvsc`.
- آخر حالة موثقة: ACTIVE_HEALTHY.
- migration ledger: 440 صفاً، 426 اسماً مميزاً، آخر سجل وقت المراجعة `20261220154857 / lock_down_user_access_table_writes`.
- Edge Function `admin-create-user` على Test كانت version 10 و`verify_jwt=true)، ومصدرها مطابق حرفياً لمصدر main عند آخر مقارنة موثقة.
- ملاحظة Auth سابقة: Leaked Password Protection معطّل؛ لم يتم تغييره.

## ما لم يثبت بعد
- لا يوجد في هذه اللقطة تحقق حي جديد من حالة Worker أو Edge Function أو CI بعد أحدث commit؛ الأرقام أعلاه آخر حالة موثقة وليست ادعاءً بأنها ما زالت الحالة الحالية.
- لم يكتمل اختبار وظيفي لإدارة المستخدمين والصلاحيات باستخدام هوية اختبار مخصصة بعد تشديد grants.
- لم يكتمل smoke test تفاعلي للواجهة بعد rollback.
- لم تكتمل مصالحة migrations بين ملفات main وسجلات Test/Production.
