# تشغيل اختبارات MS Factory ERP محلياً دون GitHub Actions

## لماذا هذه الطريقة؟
لا تعتمد هذه الطريقة على GitHub Actions أو رصيد دقائق GitHub. يتم تشغيل أوامر الفحص والبناء من جهاز المطور على Windows أو macOS أو Linux، باستخدام Node.js وnpm وDeno. تنزيل الحزم يتم من سجلاتها الأصلية، وليس من GitHub Actions.

## المتطلبات
- Node.js 20 أو أحدث مع npm.
- Deno 2 أو أحدث لاختبارات Supabase Edge Functions.
- اتصال إنترنت لتنزيل الحزم أول مرة.

## التشغيل
من مجلد المشروع:

```bash
node tools/qa/run-local-checks.mjs
```

وعلى Windows يمكن استخدام غلاف PowerShell:

```powershell
Set-ExecutionPolicy -Scope Process Bypass
.\tools\qa\Run-Local-Checks.ps1
```

ينفذ المشغّل بالترتيب:
1. `npm ci` لتثبيت مطابق لملف `package-lock.json`.
2. `npm run check:all` لكل اختبارات التعاقد والواجهات وسير العمل.
3. `npm audit --audit-level=high` لفحص الثغرات عالية الخطورة.
4. `npm run build` ويشمل TypeScript ثم Vite production build.
5. `deno install` و`deno check` لدوال Supabase Edge Functions.

أي خطوة تفشل توقف التشغيل فوراً وتعرض اسم الخطوة ورمز الخروج.

## خيارات عند الحاجة
- إذا كانت الحزم مثبتة بالفعل: `--skip-install`.
- إذا تعذر الوصول إلى سجل npm أثناء فحص الثغرات: `--skip-audit` (لا تعتبر نتيجة الأمان ناجحة؛ أعدها عند توفر الاتصال).
- إذا لم يتغير كود Edge Functions أو Deno غير مثبت: `--skip-edge-functions` (لا تعتبر فحوص Edge Functions ناجحة).

مثال:
```bash
node tools/qa/run-local-checks.mjs --skip-install
```

## التحقق من قاعدة البيانات
يوجد اختبار تكاملي قابل لإعادة التشغيل في `supabase/tests/quality_rework_gate.sql`. شغّله من SQL Editor على مشروع QA فقط. الاختبار ينفذ دورة فحص ← إعادة تشغيل ← إعادة فحص ← استلام مخزني، ويتحقق من منع الفحص والاستلام المكررين، ثم ينهي المعاملة بـ`ROLLBACK`. لا تشغّل الملف على مشروع الإنتاج ولا تحوّل `ROLLBACK` إلى `COMMIT`.

## إيقاف استهلاك دقائق GitHub مؤقتاً
تم تحويل `.github/workflows/ci.yml` إلى التشغيل اليدوي فقط (`workflow_dispatch`) حتى لا تتكرر محاولات Actions تلقائياً عند كل تحديث. يظل ملف CI محفوظاً بنفس خطواته ويمكن إعادة تشغيله يدوياً عند توفر الدقائق. البديل الأساسي أثناء ذلك هو المشغّل المحلي أعلاه.

## تقرير النتائج
احتفظ بنص الطرفية من بداية التشغيل إلى نهايته، مع رقم commit الذي تم اختباره:

```bash
git rev-parse HEAD
node tools/qa/run-local-checks.mjs
```

إذا فشل أي فحص، أرسل نص الخطأ كاملاً دون إرسال مفاتيح أو أسرار البيئة.

**تنبيه:** هذا المسار لا يحتاج رصيد GitHub Actions، لكنه يحتاج تشغيل السكربت من جهاز لديه نسخة المشروع. لا يدّعي نجاح البناء أو الاختبارات قبل ظهور `ALL REQUESTED LOCAL CHECKS PASSED`.
