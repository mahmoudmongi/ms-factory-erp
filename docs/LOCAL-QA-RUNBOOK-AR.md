# تشغيل اختبارات MS Factory ERP محلياً دون GitHub Actions

## لماذا هذه الطريقة؟
لا تعتمد هذه الطريقة على GitHub Actions أو رصيد دقائق GitHub. يتم تشغيل نفس أوامر التحقق من جهاز Windows الذي عليه نسخة المشروع، باستخدام Node.js وnpm وDeno. تنزيل الحزم يتم من سجلاتها الأصلية، وليس من GitHub Actions.

## المتطلبات
- Windows PowerShell 5.1 أو PowerShell 7.
- Node.js 20 أو أحدث مع npm.
- Deno 2 أو أحدث لاختبارات Supabase Edge Functions.
- اتصال إنترنت لتنزيل الحزم أول مرة.

## التشغيل
افتح PowerShell داخل مجلد المشروع، ثم نفّذ:

```powershell
Set-ExecutionPolicy -Scope Process Bypass
.\tools\qa\Run-Local-Checks.ps1
```

السكربت ينفذ بالترتيب:
1. `npm ci` لتثبيت مطابق لملف `package-lock.json`.
2. `npm run check:all` لكل اختبارات التعاقد والواجهات وسير العمل.
3. `npm audit --audit-level=high` لفحص الثغرات عالية الخطورة.
4. `npm run build` ويشمل TypeScript ثم Vite production build.
5. `deno install` و`deno check` لدوال Supabase Edge Functions.

أي خطوة تفشل توقف التشغيل فوراً وتعرض اسم الخطوة ورمز الخروج.

## خيارات عند الحاجة
- إذا كانت الحزم مثبتة بالفعل: `-SkipInstall`.
- إذا تعذر الوصول إلى سجل npm أثناء فحص الثغرات: `-SkipAudit` (لا تعتبر نتيجة الأمان ناجحة؛ أعدها عند توفر الاتصال).
- إذا لم يتغير كود Edge Functions أو Deno غير مثبت: `-SkipEdgeFunctions` (لا تعتبر فحوص Edge Functions ناجحة).

مثال:
```powershell
.\tools\qa\Run-Local-Checks.ps1 -SkipInstall
```

## التحقق من قاعدة البيانات
اختبارات SQL التكاملية المنفذة على QA تُشغّل منفصلة عبر Supabase SQL Editor أو MCP، ويجب أن تكون داخل معاملة تنتهي بـ`ROLLBACK`. لا تشغّل أي ملف اختبار على مشروع الإنتاج. لا تستخدم `COMMIT` في اختبارات القبول.

## تقرير النتائج
احتفظ بنص PowerShell من بداية التشغيل إلى نهايته، مع رقم commit الذي تم اختباره:
```powershell
git rev-parse HEAD
.\tools\qa\Run-Local-Checks.ps1
```
إذا فشل أي فحص، أرسل نص الخطأ كاملاً دون إرسال مفاتيح أو أسرار البيئة.

**تنبيه:** هذا المسار بديل مجاني عن GitHub Actions، لكنه يحتاج تشغيل السكربت من جهاز لديه نسخة المشروع. لا يدّعي نجاح البناء أو الاختبارات قبل ظهور `ALL REQUESTED LOCAL CHECKS PASSED`.
