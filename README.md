# MS Factory ERP

نظام ERP متكامل لإدارة تجارة وتصنيع الملابس الجاهزة، بما يشمل التصنيع الداخلي والتصنيع لدى الغير كدورة تشغيل مستقلة.

## التقنية والتشغيل
- React 19 + TypeScript + Vite.
- Supabase للمصادقة وقاعدة البيانات وواجهات RPC.
- Cloudflare Workers للنشر.
- العربية افتراضياً والإنجليزية، مع RTL/LTR.
- الخط الأساسي Times New Roman مع بدائل عربية مناسبة.
- Node.js 20+ وnpm.

```bash
npm ci
npm run dev
npm run typecheck
npm run build
```

## إعداد البيئة
انسخ `.env.example` إلى `.env.local` واضبط:
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_PUBLISHABLE_KEY`

لا تضع أبداً service_role أو أي مفتاح سري في متغير يبدأ بـ `VITE_`.

## بيئة MS Factory
- Supabase: `https://zscquwqjcjdzswbwzvsc.supabase.co` — المشروع المخصص لـ MS Factory ERP فقط.
- Cloudflare Worker: `ms-factory-erp`.
- التطبيق: https://ms-factory-erp.msfsys.workers.dev
- مستودع المصدر: https://github.com/mahmoudmongi/ms-factory-erp — الفرع `main`.

مشروع HR القديم خارج النطاق تماماً ولا يجوز استخدامه أو تعديله.

## قاعدة البيانات
- توجد 74 migration مطبقة حتى 2026-12-04، مع 61 جدولاً عاماً و120 سياسة RLS و58 دالة عامة. تمت استعادة ملفات الترحيل الـ74 من سجل Supabase الحي ومطابقة أسماء النسخ معه؛ وتوجد 3 ترحيلات إضافية مُعدة في المستودع ولم تُطبق على الإنتاج بعد: تنظيف فهرس وسياسة RLS، دعم وحدات الشراء البديلة، وإصلاح ترحيل المخزون الذي كان يحدث عموداً محسوباً.
- توجد 61 public tables وجميعها عليها RLS، مع 120 سياسة وصول وقت آخر تدقيق (2026-12-04).
- أرصدة المخزون يجب أن تُشتق من `stock_movements`؛ يمنع تعديل الأرصدة مباشرة.
- لا يُسمح بترحيل مستند تشغيلي إلا عبر إجراء ذري يتحقق من الصلاحيات والكميات والفترة المحاسبية ويكتب كل الآثار المرتبطة في معاملة واحدة.

## الوحدات المستهدفة
لوحة التحكم، المبيعات، المشتريات والاستلام، الأصناف والمتغيرات، المخازن والمخزون، التصنيع الداخلي، التصنيع لدى الغير، الحسابات العامة، الخزينة والبنوك، الأطراف، المستخدمون والصلاحيات، الموافقات، التقارير، العملات وسعر الصرف، التدقيق والنسخ الاحتياطي.

## حالة الجاهزية
**المشروع غير جاهز للإنتاج حالياً.** الشاشات الأساسية متصلة بقاعدة البيانات، لكن لا تزال هناك فجوات في اكتمال دورات التشغيل والمرتجعات والتصنيع الجزئي والمحاسبة الآلية واختبارات العزل والتكامل الشامل. لا يُعد نجاح بناء الواجهة أو وجود الجداول والدوال دليلاً على اكتمال قواعد العمل، كما أن نشر النسخة الحية لم يُؤكد بعد.

تُدار مراحل الاستكمال والاختبارات ومعايير القبول في [خارطة التسليم](./docs/DELIVERY_ROADMAP.md)، وتُوثق القرارات في [قواعد المشروع](./PROJECT_RULES.md) و[سجل التنفيذ](./PROJECT_LOG.md) و[المعمارية](./docs/ARCHITECTURE.md).

## النشر
Cloudflare Workers Builds مرتبط بمستودع GitHub والفرع `main`، ويستخدم `npm run build` ثم `npx wrangler deploy`. متغيرات البناء الأمامية المسموح بها فقط هي رابط Supabase والمفتاح publishable.


## PWA والتثبيت
- التطبيق يوفّر Web App Manifest وأيقونة MS Factory ووضع تشغيل مستقل (standalone).
- Service Worker يخزّن قشرة التطبيق والملفات الثابتة ذات الإصدارات فقط لتوفير فتح أساسي عند انقطاع الشبكة بعد أول زيارة ناجحة.
- لا يتم تخزين استجابات Supabase أو بيانات العملاء والمخزون والحسابات في Cache API، ولا تُنفذ عمليات ترحيل دون اتصال.
- التثبيت متاح من المتصفح المتوافق: Install App على Android/سطح المكتب، أو Add to Home Screen من Safari على iPhone.
- الواجهة تتضمن قواعد responsive للموبايل والتابلت وسطح المكتب مع دعم safe areas واللمس.


**PWA deployment:** The installable PWA shell is deployed at https://ms-factory-erp.msfsys.workers.dev. Additional ERP workflows remain in the main branch and are intentionally held from production until the final consolidated release.
