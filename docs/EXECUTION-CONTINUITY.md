# Execution Continuity — MS Factory ERP

آخر تحديث: 2026-12-20 (UTC+02:00)
المستودع: https://github.com/mahmoudmongi/ms-factory-erp
الفرع المعتمد: `main` فقط
آخر Commit عمل: `7aede9cb5a385d9b5542aeb4393602d8854a4745` (CI queued).

## قواعد التشغيل الثابتة
- جميع التعديلات مباشرة على `main` فقط؛ ممنوع إنشاء فروع أو PRs أو worktrees.
- لا تعديل أو نشر على Production Worker ولا تغيير إعداداته دون موافقة مستقلة وصريحة.
- لا كتابة أو Migration أو تعديل بيانات على Production Database.
- اختبارات الكتابة على Supabase Test فقط.
- لا حذف مشاريع Supabase أو موارد Cloudflare.
- لا Service Role في الواجهة الأمامية، ولا أسرار في المخرجات والسجلات.
- لا تغيير لمنطق الحسابات أو المخزون أو FIFO أو التسويات أو الأرصدة دون إثبات تكافؤ واختبارات.
- لا تغيير لسلوك DateRangeFilter؛ الضغط مرة ثانية على الفترة النشطة يعيد الفترة السابقة، ويجب تثبيت ذلك باختبار Regression.
- لا تعتبر نجاح البناء وحده دليلاً على السلامة الوظيفية.

## المهمة الحالية
المهمة 5 — إدارة المستخدمين والصلاحيات (In Progress).

## حالة المهام
| المهمة | الحالة | ملاحظات |
|---|---|---|
| 0. تجهيز العمل | Completed | تم التحقق من main وCommit وCI والفروع وPRs؛ إنشاء هذا السجل. |
| 1. مراجعة معمارية الواجهة | Completed | تم عزل أخطاء تبويبات التصنيع الأربعة؛ contract suite وtypecheck/build وedge-functions نجحت على commit `5fbadbe`. DB invariants منفصلة عن الواجهة وما زالت قيد التنفيذ في CI. |
| 2. SearchSelect وProductPicker والوصولية | Completed | CI Run `50644913843` على SHA `93090d2` نجح في build/contract suite وtypecheck وedge-functions؛ اختبار picker الجديد ضمن check:all. DB invariants لا تزال مستقلة وقيد التنفيذ. |
| 3. UI/UX والتجاوب | Blocked | المراجعة العقدية للمقاسات/الاتجاه/الثيم/حالات الواجهة وDateRangeFilter نجحت؛ اختبار العرض الحي عند 390/768/1024/1440 غير ممكن حالياً لأن Browser connector أعاد أن جلسة المتصفح الأصلية غير متاحة. لا ادعاء باختبار بصري. |

| 4. API والأمان | Completed | مراجعة Test: 103/103 public tables عليها RLS، لا public SECURITY DEFINER، لا anon table grants/policies، 33 public invoker display RPCs فقط متاحة anon؛ source parity للـ Edge Functions مطابق. اكتُشفت 3 سياسات users.manage غير مقيدة بالنطاق؛ تم تحويلها للمهمة 5. |
| 5. إدارة المستخدمين والصلاحيات | In Progress | تم حظر direct browser writes على جداول الأدوار/الصلاحيات في Test؛ إضافة hierarchy checks وSuper Admin/branch protection وrollback checks؛ أضيف خيار Inherit لمنع module overrides من توسيع صلاحيات الدور الجزئية؛ CI النهائي قيد التنفيذ، ثم إعادة نشر Test والتحقق. |
| 6. مراجعة الأداء | Completed | Dashboard وSales/Purchase/Invoices/Settlements/Treasury/Inventory/Production/Subcontracting/Reports. |
| 7. قاعدة بيانات Test | Blocked — migration ledger reconciliation | EXPLAIN، الفهارس، RLS، RPC performance، تكافؤ النتائج؛ Test فقط. |
| 8. الاختبارات الوظيفية | Pending | workflows الأساسية على Test ببيانات اختبار معزولة وتنظيف آمن. |
| 9. التكامل النهائي | Pending | diff، الاختبارات الشاملة، CI، الأسرار، dependencies، main/preview parity دون افتراض. |
| 10. تقرير الإغلاق | Pending | تقرير موثق بالنتائج والقيود والموافقات المطلوبة. |

## المهمة 0 — ما تم التحقق منه
- المستودع: `mahmoudmongi/ms-factory-erp`، والفرع الافتراضي هو `main`.
- `main` عند SHA: `ee8eecf1b939f847e7a087caf8e4c6a02669ccf4`.
- آخر رسالة Commit: `fix: close voucher tab loader before transfer loader`.
- آخر CI للـ SHA أعلاه: Run `50638169627`، الحالة النهائية `success`.
- وظائف CI الثلاث نجحت:
  - `build`: contract suite، dependency security audit، typecheck/build، ورفع build artifact.
  - `db-invariants`: تحقق عزل بيئة Production ثم database accounting + RLS invariants.
  - `edge-functions`: فحص أنواع Supabase Edge Functions.
- أحدث حالات CI السابقة على commits أقدم تضمنت إخفاقات، لكن أحدث SHA على main له CI أخضر بالكامل؛ لا تُعد الإخفاقات القديمة فشلاً للحالة الحالية.
- لا توجد PRs مفتوحة.
- الفروع المرئية: `main` و`backup-main-20261219-104201`. الفرع الاحتياطي لم يُحذف؛ لا تحذفه آلياً.
- لم يتم إجراء أي تعديل على Production أو بيانات مالية في مهمة التجهيز.
- فحص GitHub عبر API يثبت رأس main ومحتوى المستودع البعيد، لكنه لا يوفر `git status` لبيئة محلية؛ لا تُعامل البيئة المحلية كهدف عمل.

## سجل المراحل السابقة ذات الصلة
- تحسين سجل التداول باستخدام RPC وترقيم صفحات من الخادم، مع تحقق Test/Production موثق في سياق التنفيذ السابق. لا تُجرى إعادة تحقق أو تغيير على Production ضمن هذه المهمة.
- تحسين تحميل مطابقة البنوك في `TreasuryPage.tsx` ليقتصر على التسوية المختارة، مع حماية الاستجابات القديمة وتصفية الفرع؛ آخر commit أعلاه يتضمن إصلاح إغلاق loader، واختبارات CI الحالية ناجحة.
- لا توجد Migration مطلوبة لمراجعة معمارية الواجهة ما لم يظهر سبب موثق؛ أي تغيير قاعدة بيانات يبقى خارج النطاق الحالي.

## الملفات التي تم تعديلها
- المهمة 0: `docs/EXECUTION-CONTINUITY.md`.
- المهمة 1: `src/App.tsx` — إضافة ErrorBoundary مستقل للتصنيع الداخلي والتشغيل لدى الغير ومراحل التشغيل الخارجية والجودة وإعادة التشغيل.
- المهمة 1: `scripts/check-workspace-keepalive.mjs` — Regression assertions لضمان وجود حدود أخطاء مستقلة لكل تبويب تصنيع.

## المهمة 5 — إدارة المستخدمين والصلاحيات (قيد التنفيذ)
- ثبت من استدعاءات الواجهة أن UsersPage يقرأ roles/permissions/user_roles/user_branch_access/role_permissions/user_module_access فقط، ويجري عمليات create/update عبر Edge Function admin-create-user؛ لذلك لا حاجة إلى direct browser writes.
- أضيفت migration في GitHub: supabase/migrations/20261220153000_lock_down_user_access_table_writes.sql.
- طُبقت migration على Supabase Test فقط باسم lock_down_user_access_table_writes؛ لم يتم لمس Production.
- تحقق Test بعد migration:
  - authenticated يحتفظ بـ SELECT على roles/permissions/role_permissions/user_roles/user_branch_access/user_module_access.
  - authenticated فقد INSERT/UPDATE/DELETE على هذه الجداول الستة.
  - service_role احتفظ بـ INSERT.
  - سياسات INSERT الثلاث role_permissions_insert/user_roles_insert/user_branch_access_insert أزيلت.
- تعديلات Edge Function admin-create-user على main:
  - حماية تعديل حساب Super Admin القائم من غير Super Admin.
  - منع non-super admin من تعديل حسابه وصلاحياته الذاتية.
  - التأكد أن كل فروع target user تقع ضمن فروع المنفذ، وليس مجرد وجود تقاطع واحد.
  - التحقق من أن صلاحيات الدور وmodule_access المطلوب لا تتجاوز الوصول الفعال للمنفذ لكل فرع.
  - تصحيح دلالة module access: غياب override يعني inherit لصلاحيات الدور الدقيقة؛ override write لا يُسمح به إلا إذا امتلك المنفذ كل صلاحيات الوحدة (أو لديه override write صريح).
  - رفض module_access غير الصحيح/المكرر، والتحقق من body.
  - التحقق من أخطاء كل snapshot read قبل الكتابة.
  - rollback يفحص أخطاء كل عملية ولا يخفي rollback failure.
  - حذف Auth user عند فشل الإنشاء مع التحقق من نتيجة التنظيف، ورسائل الخطأ الخارجية عامة.
- واجهة UsersPage أضافت خيار inherit/حسب صلاحيات الدور كاختيار افتراضي؛ لم تعد تحوّل وجود permission كتابة واحد إلى override write شامل. كما أزيلت استعلامات permissions/role_permissions غير اللازمة من الواجهة.
- إنشاء المستخدم وتحديثه لا يكتبان user_module_access row للوحدات التي وضعها المستخدم على inherit؛ يتم حفظ overrides الصريحة فقط، مع تجاوز insert الفارغ.
- Regression script جديد scripts/check-user-management-security.mjs ومضاف إلى check:all، ويغطي inherit semantics وrole permission ceilings.
- نشر Edge Function admin-create-user على Test فقط كإصدار 9 مع verify_jwt=true؛ source parity كان مطابقاً وقت النشر. اكتشف CI ثلاثة أخطاء TypeScript في branch ID inference؛ أصلحت explicit string typing في commit f7b9a2d. بعد ذلك أضيفت تغييرات inherit semantics على main؛ الإصدار 9 على Test أصبح قديماً ويجب إعادة نشر آخر مصدر بعد نجاح CI.
- CI Run 50646126044 على commit bea7501 فشل في edge-functions بسبب ثلاثة TS2345 حول branchIds/Set<unknown>. تم إصلاحها في f7b9a2d، وRun 50646207878 نجح في build/edge-functions (DB invariants كانت قيد التنفيذ).
- تم تصحيح اسم migration في GitHub ليطابق version الذي سجله Test: `20261220154857_lock_down_user_access_table_writes.sql`، وتحديث test script إلى الاسم الصحيح.
- بعد inherit semantics، آخر SHA `7aede9c` وCI Run `50646690385` queued؛ لا تُعتمد المهمة قبل اكتمال CI وإعادة نشر Test.
- لم يتم تنفيذ أي كتابة بيانات على Test أو Production؛ migration تغيّر privileges/policies فقط. لم يتم تغيير بيانات المستخدمين أو الحسابات المالية.

## المهمة 4 — مراجعة API والأمان (Completed — نتائج على Test فقط)
- المشروع المتصل بالاختبار هو ms-factory-erp-Test؛ جميع استعلامات قاعدة البيانات في هذه المراجعة كانت SELECT فقط على Test. لم يتم تنفيذ أي كتابة أو Migration على Production أو Test.
- Edge Functions الموجودة على Test: admin-create-user (verify_jwt=true, version 8) وusername-login (verify_jwt=false, version 4). تمت مقارنة محتوى index.ts المنشور على Test مع ملفات main؛ تطابق المصدر في الاثنين.
- admin-create-user: يتحقق من JWT عبر auth.getUser, active profile, users.manage، نطاق الفرع/المنشأة، شكل username/password، ولا يقبل تعيين super_admin لغير Super Admin. لكنه لا يمنع المدير العادي من تعديل حساب Super Admin القائم، ولا يفرض أن الصلاحيات الممنوحة لا تتجاوز صلاحيات المنفذ؛ تُعالج في المهمة 5.
- username-login: تعطيل verify_jwt صحيح لأنه مسار ما قبل المصادقة؛ يتحقق من username/password ويعيد رسالة فشل موحدة، ثم يطلب password grant بمفتاح anon. لا يوجد في handler rate limit تطبيقي خاص بعنوان IP/اسم المستخدم؛ يلزم تقييم ذلك كخطر إساءة استخدام، وأي إعداد Cloudflare/Production محظور دون موافقة.
- قاعدة Test: جميع جداول public وعددها 103 عليها RLS؛ لا جدول public بدون RLS. لا توجد public SECURITY DEFINER functions. يوجد 227 SECURITY DEFINER في private: 135 بـ search_path فارغ، و91 بـ public, private, pg_temp، وواحدة بـ public, pg_temp. لا يملك anon USAGE على private ولا يملك authenticated/anon CREATE على public/private؛ هذا يقلل خطر search_path injection.
- 33 public RPCs قابلة للتنفيذ من anon كلها SECURITY INVOKER، ولا توجد anon table grants أو anon RLS policies في public؛ بالتالي لا يظهر مسار وصول مباشر للبيانات عبرها دون صلاحيات الجداول.
- اكتُشفت ثلاث سياسات RLS خطرة على Test:
  1. user_roles_insert تسمح لأي authenticated يملك users.manage بإضافة أي role لأي user دون قيد branch/role hierarchy.
  2. role_permissions_insert تسمح له بإضافة أي permission لأي role، ما قد يرفع صلاحيات الدور.
  3. user_branch_access_insert تسمح له بربط أي user بأي branch دون تحقق من صلاحية الفرع المحدد.
- السبب: private.has_permission('users.manage') مستخدمة بلا p_branch_id ولا قيود target-role/permission. هذه السياسات تتجاوز تحقق Edge Function، ويجب إغلاقها في المهمة 5.
- البحث في المستودع لم يعثر على SUPABASE_SERVICE_ROLE_KEY داخل الواجهة؛ استخدامه محصور بملفي Edge Function.
- CI على SHA 941ba43 (Run 50645262723): build/contract suite/typecheck/Vite build وedge-functions وdb-invariants كلها نجحت.
- لم تتغير أي قاعدة بيانات أو Edge Function أو Production resource. لا توجد أسرار في السجل.
## المهمة 3 — UI/UX والتجاوب (قيد التحقق)
- تمت مراجعة قواعد responsive في `styles.css`, `mobile-ux-overrides.css`, `ux-polish.css`، واختبار الواجهة الحالي `check-mobile-layout.mjs`.
- تغطية نقاط القياس عقدياً: 390px عبر mobile max-width 760px؛ 768px و1024px عبر tablet 761–1024px؛ 1440px عبر desktop min-width 761px.
- تحقق اتجاه اللغة: App يضبط document direction إلى RTL للعربية وLTR للإنجليزية؛ قواعد الاتجاه موجودة في CSS.
- تحقق الثيم: App يضبط light/dark، وقواعد dark theme موجودة؛ light هو النمط الأساسي.
- تحقق حالات Loading/Empty/Error/Success من CSS classes الحالية.
- لم تُنفذ جلسة متصفح حية لتغيير viewport أو التقاط screenshots؛ محاولة قراءة الجلسات أعادت خطأ أن Browser access يتطلب originating browser context. تم تصنيف التحقق البصري الحي Blocked، مع استمرار الفحوصات العقدية.
- لم يتم تعديل CSS أو سلوك DateRangeFilter. تمت إضافة Regression assertions في `check-date-range-sync.mjs` لتثبيت:
  - الضغط على اليوم النشط يرجع يوماً.
  - الأسبوع يرجع 7 أيام.
  - الشهر والسنة يستخدمان stepping السابق الآمن لنهاية الشهر.
  - تحديث from/to وإرسال القيم للأب.
- أضيفت assertions للمقاسات والاتجاه والثيم والحالات في `check-mobile-layout.mjs`.
- الملفات المعدلة: `scripts/check-date-range-sync.mjs`, `scripts/check-mobile-layout.mjs`.
- commits: `a9d3ec34` و`93f948e7`، ثم إصلاح اختبارات responsive في `47932c7f` و`941ba43f`.
- أول CI لاختبارات المهمة 3 (Run `50645145862`) كشف خطأ في الاختبار نفسه: استخدام متغير `polish` قبل تعريفه. تم إصلاح ترتيب/مرجع تحميل CSS في `47932c7f`، وتصحيح مرجعي state assertions إلى `uxPolish` في `941ba43f`؛ لم يكن فشلاً في التطبيق أو CSS.
- CI Run `50645262723` على SHA `941ba43`: `build` (يشمل `check:all` وtypecheck/build) نجح، و`edge-functions` نجح، و`db-invariants` ما زال قيد التنفيذ. لا تغييرات مالية أو DB أو Production.

## المهمة 1 — مراجعة معمارية الواجهة (Completed)
- تم فحص bootstrap في `src/main.tsx`، نقطة الدخول `src/App.tsx`، تحميل الوحدات lazy/Suspense، `WorkspaceErrorBoundary`، service worker، error logging، reference preload، واختبارات workspace/date range الحالية.
- الملاحظة المؤكدة: تبويبات التصنيع الأربعة كانت داخل `Suspense` دون `WorkspaceErrorBoundary` خاص بكل تبويب؛ وبذلك كان خطأ render داخل أحدها يصعد إلى حد مساحة العمل الأعلى بدلاً من عزل القسم.
- الإصلاح: وضع ErrorBoundary مستقل حول كل من inHouse وsubcontracting وexternalStages وquality مع عناوين ثنائية اللغة. لم يتغير سلوك التحميل أو الصلاحيات أو منطق الأعمال.
- أضيفت assertions في `scripts/check-workspace-keepalive.mjs` للتحقق من حدود الأخطاء الأربعة.
- commits: `ea45ef4477310923d0f2996afb40eada3f820bb2` (الكود)، `c37799fbc5f8eb96d73aa553b230e0a4d03f73eb` (اختبار Regression).
- CI على commit التوثيق الأخير `5fbadbe7`: Run `50644386085`؛ `build` اكتمل بنجاح (بما فيه complete contract suite، dependency audit، typecheck/build)، و`edge-functions` نجح. `db-invariants` ما زال قيد التنفيذ؛ هذا لا يخص واجهة المستخدم، وسيظل متابعاً ضمن تحقق التكامل النهائي.
- لم تُنفذ تغييرات على Supabase أو Cloudflare أو أي بيانات مالية.

## الأخطاء والقرارات الفنية
- ملف الاستمرارية لم يكن موجوداً في `docs/`، لذلك تم إنشاؤه.
- عدم حذف الفرع الاحتياطي قرار مقصود؛ الحذف ليس مطلوباً لإتمام المراجعة وقد يزيل مرجع استرداد.
- عدم نشر أو تعديل Cloudflare Production التزام مباشر بالقيود الحالية.
- ترتيب المهام: مراجعة معمارية الواجهة أولاً، ثم مكونات الاختيار والوصولية، ثم التجاوب، ثم API والأمان والصلاحيات، ثم الأداء وقاعدة Test والوظائف، وأخيراً التكامل والإغلاق.

## المخاطر والقيود الحالية
- لا يُفترض توفر جلسة متصفح قابلة للتفاعل؛ لا تدّعِ اختباراً بصرياً أو تفاعلياً ما لم يتم تنفيذه فعلياً.
- لا يمكن إثبات الأداء الواقعي من مراجعة الكود وحدها؛ يلزم قياس موثق في بيئة Test/preview.
- أي تغييرات إنتاجية في Cloudflare أو Supabase محظورة دون موافقة منفصلة.
- أي اختلاف في الحسابات المالية/المخزون/FIFO/التسويات يستلزم إيقاف الإصلاح المتأثر، توثيقه، ومواصلة المهام المستقلة الآمنة.

## المهمة 2 — SearchSelect وProductPicker والوصولية (Completed)
- العيب المؤكد: SearchSelect وProductPicker كانا يعلنان `role=combobox` و`role=listbox` لكن دون ربط DOM بينهما عبر IDs/`aria-controls`، ودون `aria-activedescendant`؛ كما أن ArrowUp على قائمة مغلقة لم يفتح القائمة.
- الإصلاح: `useId()` لكل instance، listbox id، option ids، `aria-haspopup=listbox`، `aria-autocomplete=list`، `aria-controls` و`aria-activedescendant` أثناء الفتح، وفتح القائمة من ArrowUp عند آخر خيار أو ArrowDown عند أول خيار.
- لم يتغير contract البحث أو قيم onChange/onPick أو آلية التحديد بالنقر/Enter أو blur timer.
- الملفات: `src/components/SearchSelect.tsx`, `src/components/ProductPicker.tsx`, `package.json`, `scripts/check-picker-accessibility.mjs`.
- Regression checks تغطي combobox/listbox relationships، option IDs، active descendant، ArrowUp/ArrowDown، Enter/Escape، blur، ومنع فقدان التركيز عند النقر على خيار.
- commits: `2b8d19d1` (SearchSelect)، `877f0eda` (ProductPicker)، `84ee7525` (توصيل الفحص بـ check:all)، `cc376e8e` (ملف الاختبار).
- أول CI للاختبار الجديد Run `50644723247` فشل لأن `check:picker-accessibility` لم يكن معرفاً في `package.json` رغم إضافته إلى check:all؛ أضيف تعريف npm script في commit `35351b75`.
- أثناء مراجعة مصدر ProductPicker اكتُشف أن `useId` لم يكن ضمن import؛ أُضيف في commit `7fb3d638`.
- CI أولي فشل بسبب assertion regex لا يطابق template literal JSX لمعرف الخيار؛ استُبدل بـ `source.includes` مباشر في commit `93090d2b`، ثم نجحت `check:all` وTypeScript/build.
- Run `50644913843` للـ SHA `93090d2b44fe186f86a39ea0e5ff1557df88e87a`: `build` نجح بما فيه `check:all` و`check:picker-accessibility` وTypeScript/Vite build؛ `edge-functions` نجح. `db-invariants` لا تزال قيد التنفيذ، وهي فحوص قاعدة البيانات وليست شرط قبول خاصاً بمكونات الاختيار؛ ستظل ضمن التكامل النهائي.
- لا توجد تغييرات Supabase/Cloudflare أو بيانات مالية.

## سجل التنفيذ
- 2026-12-20: المهمة 0 أُنجزت؛ سجل الاستمرارية أُنشئ.
- 2026-12-20: المهمة 1 أُنجزت؛ تم عزل أخطاء تبويبات التصنيع وإضافة اختبارات regression؛ contract suite وtypecheck/build وedge-functions نجحت.
- 2026-12-20: المهمة 2 أُنجزت؛ SearchSelect/ProductPicker أضيفت لهما علاقات ARIA صحيحة ومعرفات خيارات نشطة، وتحسين فتح القائمة بالأسهم؛ check:all وtypecheck/build وedge-functions نجحت.
- 2026-12-20: المهمة 3: فحوص responsive/RTL/LTR/theme/states وDateRangeFilter regression اجتازت contract suite وbuild؛ التحقق البصري الحي Blocked بسبب عدم توفر originating browser context.
- 2026-12-20: المهمة 4 أُنجزت كمراجعة؛ رصدت تجاوزات RLS في إدارة المستخدمين، وتم ترحيل الإصلاح للمهمة 5 قبل اعتبار أمان الإدارة مقبولاً.


## تحديث الاستمرارية — 2026-12-20 (مطابقة لاحقة على main)
- تم تصحيح حالة السجل بعد اكتشاف commits أحدث من SHA المذكور في رأسه. آخر commit مرئي على main وقت التحقق: `44c20aaeccbea6134fe8b3f8b12f0f81c869a824` (`test: reflect reduced users permissions query footprint`).
- CI Run `50646815427` على هذا SHA مكتمل بنجاح، وجميع الوظائف الثلاث نجحت: `build` (contract suite + dependency audit + typecheck/build)، و`edge-functions`، و`db-invariants` (بما فيها environment isolation وdatabase accounting/RLS invariants).
- المهمة 5 — إدارة المستخدمين والصلاحيات: **Completed على Test**:
  - Edge Function `admin-create-user` على مشروع `ms-factory-erp-Test` نشطة، version 10، و`verify_jwt=true`.
  - تمت مقارنة المصدر المنشور كاملاً مع `supabase/functions/admin-create-user/index.ts` على main عند SHA `44c20aae`؛ تطابق بايت-مقابل-بايت (19,649 حرفاً).
  - migration `20261220154857_lock_down_user_access_table_writes` مسجلة على Test.
  - استعلامات تحقق read-only على Test أكدت أن `authenticated` يحتفظ بـ SELECT ويفتقد INSERT/UPDATE/DELETE على الجداول الستة: roles, permissions, role_permissions, user_roles, user_branch_access, user_module_access؛ و`service_role` يحتفظ بـ INSERT.
  - السياسات الحالية لهذه الجداول هي SELECT فقط؛ لم تعد سياسات INSERT الثلاث القديمة موجودة.
  - لا كتابة بيانات مستخدمين ولا تغيير بيانات مالية خلال التحقق.
- تنبيه أمني متبقٍ على Test: Supabase Auth Leaked Password Protection معطّل (Warning). يتطلب قرار/إعداد Auth مستقل؛ لم يتم تغيير إعدادات Auth.
- لم يتم الاتصال بمشروع Production `MS-Factory-ERP` لإجراء أي كتابة أو نشر أو تغيير.
- لا يزال التحقق البصري الحي للمهمة 3 محجوباً بسبب عدم توفر originating browser context؛ لا يُسجل كمكتمل بصرياً.
- المهمة التالية: 6 — مراجعة الأداء، تليها 7 قاعدة Test، 8 الاختبارات الوظيفية، 9 التكامل النهائي، 10 تقرير الإغلاق.


## المهمة 6 — مراجعة الأداء (Completed — مراجعة المصدر وبيانات Test)
- تمت مراجعة مسارات التحميل في Dashboard وTrading (Sales/Purchase Orders)، Treasury، Inventory، Subcontracting، Reports، وأدوات fetch/cache المشتركة.
- تأكد وجود تحسينات قائمة ومطبقة بالفعل: تحميل dashboard على مراحل مع توازي المؤشرات الثقيلة، cache/deduplication بحد أقصى 300 عنصر، pagination وchunking محدود بأربع طلبات متزامنة، إلغاء طلبات البحث القديمة في Trading، lazy loading عند فتح Inventory، وعدم إعادة تحميل كتالوجات Inventory عند تغيير DateRange (تُعاد حركات المخزون فقط).
- فحوص Supabase Performance على Test مكتملة ولا تعرض findings أداء قابلة للإصلاح. Advisor الوحيد هو INFO: عدد 323 unused indexes؛ لا تُحذف لأن قاعدة Test شبه خالية (أغلب جداول التشغيل بها 0–5 صفوف) ولا تمثل workload إنتاجياً، كما أن بعض الفهارس تخص مسارات تشغيل/تقارير غير مستخدمة في Test.
- pg_stat_statements خلال القياس لم يقدم عينة موثوقة لأداء استخدام ERP: أكثر الاستدعاءات زمناً مرتبطة بـ Supabase Realtime/Management API وفحوص الكتالوج، لا بطلبات واجهة ERP. إحصاءات seq_scan متأثرة بصغر حجم Test، ولا تبرر إنشاء/حذف فهارس.
- لا يوجد دليل أداء واقعي كافٍ لتغيير SQL أو الفهارس بأمان؛ لم تُجرَ أي تغييرات كود أو DB ضمن المهمة 6. يلزم قياس مستخدمين/بيانات اختبار اصطناعية واقعية معزولة لإكمال القياس الكمي.
- لا تغيير لسلوك DateRangeFilter أو أي منطق مالي/مخزون/FIFO.
- المهمة التالية: 7 — مراجعة قاعدة بيانات Test، read-only أولاً، ومقارنة migrations/schema مع main؛ لا Production.


## المهمة 7 — قاعدة بيانات Test (مراجعة read-only مكتملة؛ إصلاح السجل محجوب)
- تم التحقق من مشروع Test فقط `zscquwqjcjdzswbwzvsc`؛ لم يتم الاتصال بقاعدة Production لإجراء أي تغيير.
- جرد الجداول: 103 public tables، جميعها RLS enabled؛ لا جدول RLS بلا سياسة؛ لا public SECURITY DEFINER؛ لا anon table grants؛ لا anon EXECUTE على دوال SECURITY DEFINER؛ 32 public functions متاحة لـ anon وكلها ليست SECURITY DEFINER؛ لا constraints غير validated ولا invalid indexes.
- CI Run `50646815427` على SHA `44c20aae`: وظيفة `db-invariants` نجحت، وسجل الاختبار يثبت `133/133` اختباراً ناجحاً، صفر فشل.
- مراجعة صلاحيات إدارة المستخدمين موثقة أعلاه؛ لا تغيير DDL جديد في هذه المرحلة.
- اختلاف مهم عن وثائق التدقيق التاريخية: قراءة ledger الحية الحالية على Test أعادت 440 rows، و426 distinct migration names، و10 أسماء مكررة، وصفر duplicate versions. هذا supersedes الأرقام التاريخية 400/394 في `FINAL_REMAINING_TASKS.md` و`docs/MIGRATION_LEDGER_RECONCILIATION.md`؛ لا تعتمد تلك الأرقام دون إعادة قياس.
- التكرارات الحالية:
  - `purchase_invoice_display`: 4 versions.
  - `purchase_invoice_register_display`: 4 versions.
  - `accounting_cost_center_statement`, `accounting_cost_centers`, `accounting_financial_statements`, `accounting_report_branch_filter`, `dashboard_drilldown_display`, `enforce_positive_one_sided_journal_lines`, `report_table_display`, `revoke_public_execute_from_draft_mutation_impls`: نسختان لكل اسم.
- لا يوجد duplicate version أو constraint/index غير صالح في Test. مع ذلك، اختلاف أسماء/إصدارات السجل يحتاج خطة إصلاح مدعومة من Supabase CLI migration repair ومقارنة مصدرية كاملة؛ لا توجد أداة إصلاح آمنة متاحة عبر الاتصال الحالي. ممنوع تعديل `supabase_migrations.schema_migrations` يدوياً أو إعادة تشغيل migrations تاريخية.
- Performance advisor لا يعرض مشاكل قابلة للتنفيذ؛ unused-index advisory معلوماتي فقط بسبب انخفاض بيانات Test.
- لا توجد كتابة أو Migration على Test في هذه المرحلة؛ ولا أي كتابة/تغيير على Production.
- المهمة 7 مغلقة كمراجعة، لكن إغلاق المشروع يظل محجوباً بسبب ledger reconciliation الآمن.
- المهمة التالية: 8 — الاختبارات الوظيفية، مع فصل اختبارات PGlite/transaction rollback عن قبول الواجهة الحي.
