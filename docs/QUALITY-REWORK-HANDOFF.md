# محضر تسليم حزمة الجودة وإعادة التشغيل إلى المُدمِج

الفرع: `feat/quality-rework-materials-costs` (من `development-next` عند `dc4ec5f`).
الغرض: نقل حزمة فحص الجودة والعيوب وإعادة التشغيل وتكاليف الخامات دون تعديل الملفات المشتركة أثناء العمل المتوازي.

## الملفات المنفذة في هذا الفرع
- `supabase/migrations/20261208030000_*.sql` حتى `20261208033100_*.sql` (32 ملفاً): جداول الجودة، بوابة الاستلام، حجز الكميات، دليل العيوب، دورات الإصلاح المتعددة، خامات وتكاليف الإصلاح، مراكز التكلفة، الأدوار والصلاحيات المستقلة، وأمن دوال RPC. نُقل ملف منح التنفيذ بعد الاستلام الجزئي برقم `20261208032001` بدلاً من `20261208032000` لأن الرقم الأخير مستخدم أصلاً بترحيل `prepare_manager_purchase_invoice_batch` في `development-next`؛ الاسم المنطقي للترحيل لم يتغير.
- `supabase/tests/quality_*.sql` (5 ملفات): اختبارات تكامل/صلاحيات داخل `ROLLBACK`.
- `src/modules/production/QualityPage.tsx`: واجهة عربية/إنجليزية للفحص والعيوب والقرارات والإصلاح والخامات والتكاليف.
- `src/modules/production/ProductionPage.tsx`: تمرير `kind="quality"` إلى الواجهة الجديدة.
- `src/lib/realtime.ts`: تحديث لحظي لجداول الجودة وتكاليف الإصلاح.
- `src/modules/users/UsersPage.tsx` و`supabase/functions/admin-create-user/index.ts`: إضافة وحدة `quality` إلى مصفوفة الصلاحيات.
- `scripts/check-quality-workflow.mjs`: فحص عقدي مستقل (يُشغَّل بـ `node scripts/check-quality-workflow.mjs`).

## تغييرات مؤجلة للدمج فقط (ملفات مشتركة محظورة أثناء التوازي)

### 1. `src/App.tsx`
أضف `quality` إلى نوع التبويب، إلى فلتر الوحدات المسموحة، إلى اختيار الصفحة الافتراضية، إلى حساب صلاحية الوحدة، وإلى أزرار شريط التصنيع، ثم مرّر `kind="quality"` عند العرض. الفروق المطلوبة مطابقة للفرع المرجعي `origin/feat/port-pr7-quality-rework` وتلخيصها:

```tsx
const [productionTab, setProductionTab] = useState<"inHouse"|"subcontracting"|"externalStages"|"quality">("inHouse");

// في فلتر التنقل:
key === "manufacturing" ? ["production","subcontracting","quality"].some(x=>allowedModules.includes(x))

// في اختيار الصفحة الافتراضية وحالة التبديل:
["production","subcontracting","quality"].some(code=>moduleCodes.includes(code))
if (moduleCodes.includes("quality") && !moduleCodes.includes("production") && !moduleCodes.includes("subcontracting")) setProductionTab("quality");

// في حساب صلاحية الوحدة النشطة:
active==="manufacturing" ? (productionTab==="subcontracting"?"subcontracting":productionTab==="quality"&&moduleAccessLevels.quality?"quality":productionTab==="quality"?(moduleAccessLevels.production==="write"||!allowedModules.includes("subcontracting")?"production":"subcontracting"):"production") : active;

// في أزرار التصنيع:
{allowedModules.includes("quality")&&<button className={productionTab==="quality"?"selected":""} onClick={()=>setProductionTab("quality")}>{isArabic?"الجودة وإعادة التشغيل":"Quality & Rework"}</button>}

// في العرض:
{productionTab==="quality"?<ProductionPage language={language} kind="quality"/>:productionTab==="externalStages"?...}
```
تنبيه: في الفرع المرجعي كان العرض يستدعي `<ProductionPage kind={productionTab}/>` مباشرة؛ عند الدمج يُفضَّل إبقاء فرع `externalStages` كما هو في `development-next` وإضافة شرط `quality` فقط حتى لا يُعاد توجيه صفحة المراحل الخارجية.

### 2. `package.json`
أضف `"check:quality-workflow": "node scripts/check-quality-workflow.mjs"` إلى `scripts`، وأضف `npm run check:quality-workflow` إلى سلسلة `check:all` بعد `check:migrations`.

### 3. `docs/DELIVERY_ROADMAP.md`
عند الدمج فقط: حدّث بند الجودة/إعادة التشغيل في ترتيب 2026-12-07 بنتيجة هذا الفرع، وأضف إشارة إلى `docs/QUALITY-REWORK-WORKFLOW.md` و`docs/QUALITY-REWORK-HANDOFF.md`.

### 4. قاعدة Supabase QA (`kgnucuzqiauufyiageez`)
سجل الترحيلات الحي يحتوي بالفعل على حزمة الجودة بأرقامها الأصلية بحسب سجل المشروع؛ **لا تُعاد هذه الترحيلات على QA** قبل التحقق من التطابق بالاسم/الإصدار وتنسيق ذلك مع Agent الآخر العامل على `tests/db-accounting-rls`. لا تُطبَّق أي ترحيلات على Production.

## التحقق الذي نُفذ فعلياً في هذا الفرع
- `node scripts/check-quality-workflow.mjs`: نجح (RLS، تسوية القرارات، دورات الإصلاح المتعددة، خامات وتكاليف الإصلاح، القيود، بوابة الاستلام، والواجهة ثنائية اللغة).
- `npm run check:migrations`: نجح — 242 ملف ترحيل بأرقام وأسماء فريدة، بعد إعادة ترقيم ملف منح تنفيذ الاستلام الجزئي إلى `20261208032001`.
- `npm run check:all`: نجح بالكامل، بما فيه فحص مزامنة Realtime بعد تحديثه ليقرأ كل ترحيلات النشر.
- `npm run build`: نجح (`tsc -b` ثم Vite، 1663 وحدة، دون أخطاء TypeScript).
- قراءة فقط على QA `kgnucuzqiauufyiageez`: الجداول السبعة ودوال الجودة الست المطلوبة موجودة فعلياً؛ لم تُنفَّذ أي كتابة أو ترحيل أو حذف بيانات.
- لم يُلمس Worker الإنتاج أو قاعدة Production، ولم يُدفع أي commit إلى `development-next`.

## بوابة الدمج
- `npm run check:migrations`، `node scripts/check-quality-workflow.mjs`، `npm run check:all`، `npm run build`، وفحص Edge Function يجب أن تنجح قبل عرض المعاينة.
- اختبارات SQL داخل `BEGIN/ROLLBACK` على QA موثقة في `docs/QUALITY-REWORK-WORKFLOW.md` من عمل سابق؛ لم تُعَد في هذه الدفعة، ولا تُعتبر نتيجة فحص مصري بديلاً عنها.
- يُعرض للمستخدم ملخص واضح قبل أي دمج أو نشر.

## حالة الدمج — 2026-12-09
- الالتزام `d75829b` على `feat/quality-rework-materials-costs` مدفوع إلى `origin`، والمعاينة عُرضت للمستخدم ووافق على الدمج.
- الدمج **مؤجل** بقرار المستخدم لأن مساحة العمل الرئيسية على `development-next` كانت مشغولة في ذلك الوقت بأعمال غير محفوظة لـ Agent آخر (تعديلات على `src/ux-polish.css` وصفحات متعددة). لا يجوز العمل أو الدمج في نفس المجلد بالتوازي.
- عند توفر المجلد: يطبّق المُدمِج التغييرات الواردة أعلاه في `src/App.tsx` و`package.json`، ثم يدمج الفرع في `development-next`، ويشغّل `npm run check:all` و`npm run build` ويفحص النتيجة قبل أي دمج تالٍ. لا نشر إلى Production بدون موافقة منفصلة.
