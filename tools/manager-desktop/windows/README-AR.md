# ربط Manager Desktop على Windows — مرحلة الاستكشاف الآمن

هذه المرحلة **قراءة فقط**. لا تنشئ أو تعدل أو تحذف أي سجل في Manager، ولا ترفع بيانات إلى MS Factory ERP أو إلى أي خدمة خارجية. الغرض هو التأكد من اتصال API2 واستخراج مخطط المسارات المتاحة قبل بناء مستورد البيانات إلى QA.

## المتطلبات

- Manager Desktop مفتوح على نفس جهاز Windows.
- Python 3 متاح في `PATH`.
- Access Token من Manager: `Settings → Access Tokens → New Access Token`.
- رابط API2 كما يعرضه Manager بجوار إعدادات/معلومات API. لا تفترض رقم Port ثابتًا؛ قد يختلف بين الأجهزة والإصدارات.

مرجع Manager الرسمي: https://www.manager.io/guides/access-tokens/

## التشغيل

1. نزّل مجلد `tools/manager-desktop/windows` من فرع التطوير `feat/reference-parity-core-workflows`.
2. افتح PowerShell داخل المجلد.
3. نفّذ:

   ```powershell
   Set-ExecutionPolicy -Scope Process Bypass
   .\check-manager-api2.ps1 -Api2Url "http://127.0.0.1:PORT/api2"
   ```

   استبدل `PORT` بالمنفذ الفعلي الظاهر في Manager. إذا عرض Manager عنوانًا مختلفًا، استخدمه كما هو.

4. أدخل Access Token في مطالبة PowerShell المخفية. لا تضعه في الأمر ولا في ملف.
5. سيحفظ الفاحص مخطط API2 في مجلد `manager-api2-export` ويعرض مسارات GET المكتشفة.

## اختبار قراءة مسار محدد

بعد مراجعة المخطط فقط، يمكن قراءة مسار GET معروف دون أي كتابة:

```powershell
$secure = Read-Host "Manager Access Token" -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try {
  $env:MANAGER_API_KEY = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
  python .\manager_api2_readonly.py --base-url "http://127.0.0.1:PORT/api2" --path "/customers"
} finally {
  Remove-Item Env:MANAGER_API_KEY -ErrorAction SilentlyContinue
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
}
```

استبدل `/customers` بمسار GET الذي يظهر في مخطط نسختك. لا تستخدم مسارات POST أو PUT أو PATCH أو DELETE.

## الضوابط الأمنية

- لا ترسل Access Token في المحادثة أو GitHub أو ملفات الإعداد.
- لا تحفظ المفتاح في ملف `.env` أو سجل PowerShell.
- HTTP مسموح في الأداة فقط عندما يكون المضيف `127.0.0.1` أو `localhost` أو `::1`. أي اتصال HTTP بعيد مرفوض.
- الأداة لا تنفذ إلا GET، وتخفي قيمة المفتاح من رسائل الأخطاء.
- ملفات JSON الناتجة قد تحتوي بيانات مالية وشخصية؛ احفظها محليًا في مجلد محمي ولا ترفعها إلى GitHub.

## ما يلي هذه المرحلة

بعد نجاح اكتشاف المخطط، نحدد مسارات القراءة الفعلية وإمكانيات pagination ومعرفات السجلات في إصدار Manager لديك. ثم نبني طبقة مزامنة منفصلة إلى قاعدة QA باستخدام اعتماد مؤقت محدود، مع idempotency وبصمات المصدر وتقارير مطابقة. لن يتم ترحيل أي بيانات إلى جداول التشغيل قبل المطابقة، ولن يتم الاتصال بقاعدة الإنتاج.
