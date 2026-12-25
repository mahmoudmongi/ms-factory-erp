# Execution Continuity — MS Factory ERP

آخر تحديث: 2026-12-25 (UTC+02:00)
المستودع: https://github.com/mahmoudmongi/ms-factory-erp
الفرع المعتمد: `main` فقط
آخر Commit موثق قبل هذه الإضافة: `06a1e29` (Production Deploy `51787800045` — success، asset `index-_Q-0Fexx.js`).

## قرار مالك النظام — 2026-12-21
- تم اعتماد تحذير Supabase Auth `auth_leaked_password_protection` كمخاطرة مقبولة وغير مانعة للإغلاق؛ تفعيلها يتطلب خطة مدفوعة.
- يُستبعد هذا التحذير من قائمة المهام المتبقية وبوابات الجاهزية. قد يظل ظاهراً في Security Advisor، ولا يعني ذلك أن الإعداد فُعّل أو أن التحذير اختفى من Supabase.
- لم يتم تغيير إعدادات Auth أو الاشتراك أو أي مورد مدفوع. تظل بوابة `private`/PostgREST مستقلة ومفتوحة حتى التحقق من الإعداد الفعلي بعد الحفظ.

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
لا توجد مهمة تنفيذ مفتوحة في هذه الجلسة. آخر عمل: إغلاق تحديثات المخزون/الواجهة، إصلاح حد تسجيل الدخول على Test وتأكيده على Production، ونشر الإنتاج من `06a1e29` (2026-12-25).

> الجدول التالي لقطة تاريخية من 2026-12-21؛ لا يُقرأ كحالة حالية. الحالة الحالية في `README.md` و`docs/DELIVERY_ROADMAP.md`.

## حالة المهام
| المهمة | الحالة | ملاحظات |
|---|---|---|
| 0. تجهيز العمل | Completed | تم التحقق من main وCommit وCI والفروع وPRs؛ إنشاء هذا السجل. |
| 1. مراجعة معمارية الواجهة | Completed | تم عزل أخطاء تبويبات التصنيع الأربعة؛ contract suite وtypecheck/build وedge-functions نجحت على commit `5fbadbe`. DB invariants منفصلة عن الواجهة وما زالت قيد التنفيذ في CI. |
| 2. SearchSelect وProductPicker والوصولية | Completed | CI Run `50644913843` على SHA `93090d2` نجح في build/contract suite وtypecheck وedge-functions؛ اختبار picker الجديد ضمن check:all. DB invariants لا تزال مستقلة وقيد التنفيذ. |
| 3. UI/UX والتجاوب | Blocked — interaction/viewport | أصبح ممكناً قراءة snapshot موثّق لتبويب Production للمشتريات (قائمة 93 فاتورة، 50 صفاً/صفحة والفلاتر ظاهرة)؛ لا توجد أداة click/refresh/resize/console في جلسة Browser الحالية، لذلك لم يتم اعتماد responsive أو اختبار تفاعلي حي. |

| 4. API والأمان | Partial — private schema exposure gate | Test: 103/103 public tables عليها RLS، لا public SECURITY DEFINER، لا anon table grants؛ لكن PostgREST exposed schemas لم يمكن قراءتها عبر الاتصال الحالي، بينما private يحتوي 227 SECURITY DEFINER وauthenticated لديه EXECUTE على 199 منها. لا تعتمد إغلاق R3 قبل تأكيد أن private غير exposed. |
| 5. إدارة المستخدمين والصلاحيات | Partial — source parity; runtime tests blocked | admin-create-user v10 Test وv5 Production متطابقتان حرفياً مع main وverify_jwt=true؛ لا يوجد Test identity مخصص (حساب Auth واحد فقط)، ولا توجد استدعاءات للوظيفة في Production logs؛ لا تعتبر المهمة مكتملة قبل اختبارات الرفض والإنشاء/التعديل/rollback بهوية اختبار معتمدة. |
| 6. مراجعة الأداء | Completed with follow-up | مسارات التحميل والكاش والـ pagination راجعت؛ لا advisor findings قابلة للتنفيذ. Cloudflare build أظهر main chunk 526.90 kB (gzip 147.57 kB) فوق حد Vite 500 kB؛ split optimization مرشحة لاحقاً، دون تعديل سلوك. |
| 7. قاعدة بيانات Test | Blocked — migration ledger reconciliation | EXPLAIN، الفهارس، RLS، RPC performance، تكافؤ النتائج؛ Test فقط. |
| 8. الاختبارات الوظيفية | Partial — backend passed, UI pending | db-invariants 133/133؛ اختبارات rollback للتعهيد/العهدة والمحاسبة موثقة؛ build check:all ناجح. القبول التفاعلي للواجهة ما زال محجوباً. |
| 9. التكامل النهائي | Partial — main/dev source parity achieved | Dev Worker #267 بُني من main على Test؛ Production Worker #350 من نفس مصدر التطبيق (فرق التوثيق فقط). CI/dependencies ناجحة؛ الأسرار والـ backup والـ ledger والـ UI gates ما زالت مفتوحة. |
| 10. تقرير الإغلاق | Blocked — external gates | يلزم إغلاق migration ledger، private schema exposure، Auth leaked-password، Production backup/restore، والقبول التفاعلي والتسوية المحاسبية/Manager قبل إعلان الإغلاق. |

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
- المشروع المتصل بالاختبار هو MS-Factory-ERP-QA؛ جميع استعلامات قاعدة البيانات في هذه المراجعة كانت SELECT فقط على Test. لم يتم تنفيذ أي كتابة أو Migration على Production أو Test.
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
  - Edge Function `admin-create-user` على مشروع `MS-Factory-ERP-QA` نشطة، version 10، و`verify_jwt=true`.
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


## تحديث الإغلاق المرحلي — 2026-12-20 (المهام 8–10 ومطابقة النشر)
- آخر HEAD على main: `af133395871b83b58027061fde29f151288893ab`. آخر تغيير تطبيق فعلي ما زال `44c20aae`؛ المقارنة بين `52420c8` و`af13339` أثبتت أن الفرق الوحيد هو `docs/EXECUTION-CONTINUITY.md` (18 إضافة/حذف واحد)، دون أي تغيير تطبيق.
- المهمة 5: صف الحالة في هذا الجدول يصحح الحالة القديمة In Progress إلى Completed، بناءً على تطابق Edge Function v10 وRLS/permissions checks أعلاه.
- المهمة 8 — اختبارات وظيفية:
  - CI `50646815427`: `db-invariants` = 133/133 ناجحاً، وbuild وedge-functions ناجحتان.
  - Test transaction QA السابقة موثقة: dispatch للمرحلة الخارجية الأولى مع NULL warehouse نجح؛ المرحلة التالية مع NULL رُفضت SQLSTATE 22023؛ المرحلة التالية بمخزن WIP صحيح نجحت؛ الاختبار كله rollback. اختبارات القيود المحاسبية/سند المصروف والقيد المتوازن موثقة في `FINAL_PROJECT_AUDIT.md`.
  - قراءات Test بعد الاختبارات: 5 journals، 10 journal lines، 5 documents، 1 cash document، 0 stock movements، 0 subcontract receipts، 0 subcontract costs؛ لا test residue من سيناريوهات rollback.
  - Error log في Test يحتوي 6 dynamic-import failures قديمة على Dev Worker عند 08:40 UTC؛ لا أخطاء جديدة بعد نشر Dev Worker #267 عند 16:53:26 UTC. السبب المرجح stale hashed chunks بعد deploy، لكنه لم يُثبت عبر إعادة إنتاج تفاعلية. لم يتم مسح السجلات.
  - Browser snapshot لتبويب Production الحالي كان على صفحة فواتير الموردين: 93 فاتورة، pagination 50/صفحة، filters والـ DateRangeFilter ظاهرة. لم يتم click/refresh/viewport/console؛ لا تُعتبر UI acceptance كاملة.
- المهمة 9 — تكافؤ main/preview:
  - Cloudflare Build الخاص بـ `ms-factory-erp-dev` كان يتابع `development-next` عند commit `0d7edf3`، وهو ancestor متأخر 164 commit عن main. تم تعديل **Dev Build config فقط** ليتابع `main` مع الإبقاء على `VITE_SUPABASE_URL=https://zscquwqjcjdzswbwzvsc.supabase.co` وTest publishable key و`wrangler.dev.jsonc`.
  - Dev build `dc1e6b1a-46c2-47f7-8594-661b31e8b04a` نجح؛ `check:all` وTypeScript/Vite build نجحت؛ تم نشر Worker version `267` ID `23dfea1e-5ad0-453b-ad65-bc0149e90331` بنسبة 100%. مصدر البناء main؛ Test DB محفوظة.
  - Production Worker version `350` ID `3a2947c6-7a88-42c9-b83b-0226dbc288cc` ما زالت 100%، ومبنية من commit `52420c8`. الفرق من commit المعاينة `af13339` توثيقي فقط؛ كود التطبيق متطابق. لم يحدث أي Production deployment بعد version 350.
  - بناء Dev أظهر Vite warning: `index-BIznOqZe.js` = 526.90 kB (gzip 147.57 kB)، أعلى من حد التحذير 500 kB. لا يُخفى التحذير؛ split optimization مؤجلة لحين تنفيذها كتغيير تطبيق مع حماية النشر.
- حادثة Build تلقائي ناتجة عن تحديثات هذا السجل:
  - Cloudflare Production auto-build كان `path_includes=["*"]` بلا استثناءات؛ commits توثيقية على main أنتجت Worker versions 349 و350 رغم عدم تغيير ملفات التطبيق. كلا build نجح؛ source diff يثبت أن commits المعنية تعدل هذا الملف فقط.
  - build ثالث من commit `af13339` أُلغي قبل النشر (`d85e1232-affa-4504-832b-ad7b4e8cafef`, outcome=cancelled).
  - إجراء حماية: Production Build trigger يستثني `*.md`, `**/*.md`, `docs/**`؛ ما زال auto-build مفعلاً لملفات التطبيق. كما تم تعطيل Production PR previews (`previews_enabled=false`) لأن إعداد preview السابق كان يشير إلى Production Supabase؛ تم تحويل متغيرات preview المخزنة إلى Test URL/key أيضاً. لم يتغير Worker runtime أو Production DB، ولم ينشأ deployment جديد بسبب تعديلات الإعدادات.
  - لا تفعّل Production previews مجدداً دون مراجعة مستقلة؛ بيئة preview الآن Test ومقفولة حالياً.
- المهمة 6 follow-up: `public/sw.js` يحتفظ بأصول hashed في cache ثابت `ms-factory-shell-v2`، ولا يوجد Vite `preloadError` recovery في bootstrap؛ مع 6 أخطاء dynamic import القديمة، يُوصى بإصلاح استرداد stale chunk/reload مرة واحدة واختباره على Dev قبل أي Production deployment. لا تغيّر هذا السلوك دون regression.
- المهمة 7 gates الإضافية:
  - Test: `private` schema فيها 227 SECURITY DEFINER functions؛ authenticated لديه USAGE وEXECUTE على 199 منها، لكنه لا يملك CREATE في private/public، وanon لا يملك USAGE/CREATE على private. إعداد PostgREST exposed schemas لم يظهر في إعدادات SQL المتاحة؛ يلزم تأكيد من Supabase API Settings أن `private` غير exposed قبل الإغلاق.
  - Migration ledger على Test: 440 rows، 426 distinct names، 10 duplicate names، zero duplicate versions؛ ممنوع التعديل اليدوي أو إعادة تشغيل migrations تاريخية.
- بوابات الإغلاق المتبقية:
  1. reconcile migration ledger بمقارنة مصدرية كاملة وخطة Supabase CLI repair آمنة.
  2. تأكيد PostgREST exposed schemas، وتأكيد فروق schema Test/Production دون أي كتابة على Production.
  3. تفعيل Leaked Password Protection من Supabase Auth dashboard بعد مراجعة السياسة؛ لا أداة Auth config متاحة عبر الاتصال الحالي.
  4. Production backup workflow موجود على main، لكن آخر preflight موثق `50562871163` وجد الخمسة secrets غير متاحة: `PRODUCTION_DATABASE_URL`, `B2_BUCKET`, `B2_KEY_ID`, `B2_APP_KEY`, `B2_REGION`. لم يُنفذ backup أو restore drill.
  5. إكمال 18 نقطة UI acceptance بجلسة تفاعلية تسمح click/refresh/resize/console، ثم إعادة اختبار dynamic imports.
  6. Manager↔ERP reconciliation يحتاج snapshot حديثاً وسجلات استلام/جودة/تكلفة معتمدة؛ لا receipt أو valuation أو GL/FIFO تعديل دون مستندات واعتماد محاسبي.
- لا branches أو PRs جديدة؛ لا migrations أو writes على Test ضمن هذه المرحلة؛ لا كتابة أو DDL أو migrations على Production. سلوك DateRangeFilter لم يتغير، و`check:date-range` اجتاز في Dev build.
- الحالة النهائية: **غير مغلق بعد**؛ أُنجزت المهام 5 و6 و8 (backend) و9 (source parity)، بينما الإغلاق محجوب بالبوابات الستة أعلاه.


## تصحيح إضافي بعد فحص الملفات المرفقة ومصدر التصنيع الخارجي
- BUG-MFG-22023 / أول مرحلة تعهيد: فحص مصدر `src/modules/production/ProductionStagesPage.tsx` على main أكد أن `requiresDispatchWarehouse(op)` لا يطلب مخزناً للمرحلة الأولى من أمر التعهيد، ويرسل `p_warehouse_id:null`؛ المراحل اللاحقة فقط تتطلب مخزن WIP. اختبار Test rollback السابق أثبت نجاح/رفض الحالات الصحيحة. إذن ملاحظة `FINAL_REMAINING_TASKS.md` التي تنتظر PR #51 قديمة؛ الإصلاح موجود بالفعل على main، ولا تنشئ PR أو تعِد دمجه.
- الملفات المرفقة المتاحة للمصالحة Manager هي snapshots مؤرخة 2026-12-06 (Manager-API2-Exports manifest، Sales-Details-New، Items Details، Pur_Item_Details)، وليست snapshot حديثة بعد تغييرات 15–20 ديسمبر. لا تستخدمها كتعليمات استلام أو لتعديل المخزون/التكلفة/GL/FIFO. يلزم Manager export حديث وسجلات استلام/جودة/تكلفة معتمدة.


## تحديث استمرارية — توافق واجهة الصلاحيات مع Production Edge Function (2026-12-20)
- بموافقة المستخدم، تم فحص Cloudflare Production Worker وSupabase Production Edge Function قراءةً فقط قبل اتخاذ الإجراء؛ لم تُنفذ أي كتابة أو Migration أو استعلام تعديل على قاعدة البيانات.
- الحالة قبل الإجراء: Worker `ms-factory-erp` كان على version 350 بنسبة 100% (version ID `3a2947c6-7a88-42c9-b83b-0226dbc288cc`).
- التحقق الحي من Supabase Production project `kgnucuzqiauufyiageez`: Edge Function `admin-create-user` نشطة على version 4 و`verify_jwt=true`. المصدر المنشور يقبل فقط مستويات `none/read/write` ولا يقبل `inherit`.
- كود main الحالي (SHA `44319834dc7bd30db1f3308a9062940aabe4ee7c`) وواجهة `src/modules/users/UsersPage.tsx` يدعمان `inherit`. commit `61a25c26131c4ea56169cf2dad9b77b0ee0b6801` أدخل نوع/خيار `inherit` في الواجهة عند 15:51:23Z، وcommit `ad11867c542881dd8a25a0e47b3c87002110ca44` غيّر القيمة الافتراضية المرسلة إلى `inherit` عند 15:53:55Z. Worker version 346 أُنشئ عند 15:50:15Z قبل هذين التغييرين؛ version 348 أُنشئ عند 15:57:40Z بعدهما. لم تُظهر commits التطبيق اللاحقة حتى version 350 تغييرات واجهة أخرى؛ الإصدارات 349/350 نتجت عن تحديثات توثيقية.
- Worker `ms-factory-erp` هو static-assets Worker (`has_assets=true`, `has_modules=false`) وإعداداته الحية لا تحتوي bindings. لذلك rollback لا يغير Edge Function أو موارد مرتبطة أو بيانات قاعدة البيانات.
- تم تنفيذ rollback مؤقت إلى Worker version 346 ID `7efd8c37-6ae9-4fea-b056-fd5595eaf0b6` عبر إنشاء deployment جديد ID `0958e856-dc62-4716-99c1-533dcb1c754a` عند 2026-12-20T18:11:08.425581Z؛ تأكد Cloudflare API أن deployment الجديد يوجه 100% من الحركة إلى version 346. لم يتم حذف versions 348–350.
- هذا إجراء توافق مؤقت: لا تعِد نشر واجهة `inherit` إلى Production قبل تحديث/التحقق من Edge Function Production وتوافقها مع كود main. لم يتم نشر Edge Function Production في هذه الخطوة.
- التحقق الحي اقتصر على Cloudflare deployment API؛ محاولة فتح عنوان Worker عبر أداة الويب لم تكن متاحة، لذلك لم يُسجل smoke test بصري/تفاعلي للواجهة. يلزم اختبار واجهة Production بعد توفر جلسة متصفح تفاعلية.
- لم يتم تغيير Supabase Production DB أو Test DB أو أي migrations، ولم يتم تعديل إعدادات Worker أو bindings أو secrets.


## متابعة الاستمرارية بعد Rollback — 2026-12-20
- تمت إعادة قراءة السجل على main بعد rollback؛ HEAD وقت المراجعة هو `3f0adf38950e772800756ffd7b056237d3a11118`.
- CI Run `50661422004` على هذا SHA: `build` نجح (بما فيه `check:all` وnpm audit وVite build)، و`edge-functions` نجح؛ `db-invariants` كان ما زال قيد التنفيذ عند آخر فحص، فلا تسجل CI كاملاً أخضر حتى يكتمل.
- تمت مقارنة `supabase/functions/admin-create-user/index.ts` على main مع النسخة المنشورة على Test: تطابق حرفي كامل (19,649 حرفاً)، Test version 10، `verify_jwt=true`. لم تكن هناك حاجة لإعادة النشر على Test.
- Production Edge Function ما زالت version 4 ولا تقبل `inherit`؛ لم يتم تغييرها. Worker Production مؤقتاً version 346 بنسبة 100%. لا تعِد نشر التطبيق الحديث على Production قبل معالجة توافق Edge Function واختبارها؛ لا تغيير Production Edge Function أو Worker أو DB دون موافقة مستقلة.
- إعادة جرد Test migration ledger عبر Supabase API: 440 صفاً، 426 اسماً مميزاً، 10 أسماء مكررة، وصفر تكرار في version. الأسماء العشرة المكررة: `accounting_financial_statements`, `accounting_report_branch_filter`, `accounting_cost_centers`, `accounting_cost_center_statement`, `revoke_public_execute_from_draft_mutation_impls`, `enforce_positive_one_sided_journal_lines`, `dashboard_drilldown_display`, `report_table_display` (مرتان لكل منها)، و`purchase_invoice_display`, `purchase_invoice_register_display` (أربع مرات لكل منهما).
- Git tree على main عند SHA أعلاه يحتوي 458 ملف migration مميزاً. ملف `docs/MIGRATION_LEDGER_MAP.csv` الموجود مولد لفرع `development-next` وهو قديم ولا يمثل شجرة main الحالية؛ لا تستخدمه كمرجع نهائي للمصالحة. يجب إعادة بناء map من main ومقارنة Test/Production ledgers قبل أي خطة repair.
- Supabase Test project ما زال ACTIVE_HEALTHY. أحدث Issues API على Test أظهر Warning واحداً فقط: Leaked Password Protection معطّل. لم يتم تعديل إعداد Auth.
- لا توجد أي كتابة أو DDL أو migration أو تغيير بيانات في Test أو Production خلال هذه المتابعة.
- العمل التالي الآمن: انتظار اكتمال CI، ثم إعادة بناء خريطة migration ledger من main ومقارنة مصادر SQL مع سجلات Test/Production قراءةً فقط. لا تنفذ `migration repair` ولا تعدّل ledger يدوياً.

## متابعة الاستمرارية — CI ومراجعة صلاحيات جداول المستخدمين — 2026-12-20

- CI Run `50661683783` على HEAD `eda45bb180673249f6cb5b28f76bfe5f37ccd423` اكتمل بنجاح: jobs الثلاثة `build` و`edge-functions` و`db-invariants` جميعها `success`. شمل build التحقق من application contracts وnpm audit وtypecheck/build، وشمل db-invariants التحقق من عدم وجود Production Supabase URL.
- أعيدت قراءة شجرة migrations على main عند SHA أعلاه: 458 ملف SQL فريداً.
- Test migration ledger: 440 صفاً، 426 اسماً مميزاً، وآخر سجل `20261220154857 / lock_down_user_access_table_writes`.
- Production migration ledger: 451 صفاً، 448 اسماً مميزاً، وآخر سجل `20261220140140 / fix_return_register_query_scope`. الهجرة `20261220154857_lock_down_user_access_table_writes.sql` موجودة في main ومطبقة في Test، لكنها غير مسجلة في Production. لا تعتمد مطابقة الاسم وحدها لتحديد كل الفروقات؛ توجد أسماء تاريخية ونسخ إعادة تسمية/مزامنة، ويلزم الاستمرار في المطابقة المصدرية قبل أي إصلاح للسجل.
- تمت قراءة SQL للهجرة المفقودة. وهي تسحب كل صلاحيات الكتابة/الإدارة من `public.roles`, `permissions`, `role_permissions`, `user_roles`, `user_branch_access`, `user_module_access` من أدوار `public`, `anon`, `authenticated` ثم تمنح `SELECT` فقط لـ authenticated وتحذف سياسات INSERT القديمة على ثلاثة جداول.
- فحص read-only فعلي لـ `information_schema.role_table_grants` و`pg_policies` أكد أن Test لديه SELECT فقط لـ authenticated على الجداول الستة، وسياسات SELECT محددة بالصلاحيات.
- الفحص نفسه على Production أكد أن `authenticated` ما زال يمتلك INSERT وUPDATE وTRUNCATE وREFERENCES وTRIGGER على الجداول الخمسة `permissions`, `role_permissions`, `roles`, `user_branch_access`, `user_roles`، إضافة إلى SELECT. كما أن سياسات INSERT القديمة ما زالت موجودة على `role_permissions`, `user_branch_access`, `user_roles`. جدول `user_module_access` ظهر له SELECT فقط. صلاحية TRUNCATE لا تخضع لحماية RLS، لذلك هذه فجوة أمنية عالية الأولوية في Production وليست مجرد اختلاف في سجل migrations.
- لا يتم إعادة نشر التطبيق أو ترقية Worker من 346، ولا تطبيق الهجرة على Production، قبل موافقة صريحة على تغيير قاعدة Production وخطة تحقق/رجوع مناسبة. لم يحدث أي DDL أو تغيير grants/policies أو migration في أي من المشروعين خلال هذا الفحص.
- CI الأخضر لا يعني أن Production آمن أو متطابق مع Test؛ فجوة الصلاحيات أعلاه تمنع الإغلاق. الأولوية التالية: معالجة فجوة grants/policies في Production بتفويض مستقل، ثم إعادة قراءة الصلاحيات وإجراء اختبارات وظائف إدارة المستخدمين، مع إبقاء Worker 346 حتى إتمام توافق Edge Function.

- فحص RLS read-only أكد أن 103/103 من جداول public في كل من Test وProduction عليها RLS، ولا توجد جداول public بلا RLS في أي منهما.
- فحص امتيازات schema أكد أن `anon` لا يملك USAGE أو CREATE على `private` في أي من المشروعين، وأن `authenticated` لديه USAGE دون CREATE. محاولة قراءة إعداد PostgREST exposed schemas من جلسة SQL أعادت NULL، لذلك لا يمكن الجزم من هذه الجلسة وحدها هل `private` ضمن قائمة schemas المكشوفة عبر Data API؛ تظل هذه النقطة غير متحققة وتحتاج مراجعة إعدادات Data API في لوحة Supabase قبل الإغلاق.

## Production authorization hardening — applied with explicit approval — 2026-12-20

- User explicitly approved applying `20261220154857_lock_down_user_access_table_writes` to Production.
- Confirmed Production project `kgnucuzqiauufyiageez` status `ACTIVE_HEALTHY`, confirmed the migration source byte-for-byte against current main file `supabase/migrations/20261220154857_lock_down_user_access_table_writes.sql`, then applied it using Supabase migration operation. Result: `success=true`.
- Supabase recorded applied migration as version `20261220190828`, name `lock_down_user_access_table_writes` (the apply time), which is expected because the migration tool assigns its own version. No prior ledger entries were repaired or edited.
- Post-apply SQL verification across all six target tables (`roles`, `permissions`, `role_permissions`, `user_roles`, `user_branch_access`, `user_module_access`) confirmed:
  - `authenticated`: SELECT=true; INSERT/UPDATE/DELETE/TRUNCATE/REFERENCES/TRIGGER all false.
  - `anon`: SELECT/INSERT/UPDATE/DELETE all false.
  - `service_role`: SELECT/INSERT/UPDATE/DELETE all true, preserving server-side Edge Function write capability.
  - RLS remains enabled on all six tables.
- Re-read `pg_policies`: only scoped SELECT policies remain on the six tables; the three legacy INSERT policies were removed.
- No data rows were changed; no Edge Function was deployed; no Worker was deployed; no other migration or DB setting was changed.
- Production `admin-create-user` Edge Function remains version 4 and does not support `inherit`, unlike current main/Test source. Keep Production Worker at version 346 and do not publish the current UI that sends `inherit` until Edge Function compatibility is separately approved and verified.
- Next: functionally verify user/role management against the hardened grants with a safe test identity (avoid editing actual user permissions until a dedicated test account is available); reconcile remaining migration history source-by-source; verify PostgREST exposed schemas in Supabase Dashboard; continue UI acceptance when browser host access is available.


## Continuation checkpoint — 2026-12-20 (main HEAD 7b62231f11defa7d0b211952fc92c1baf44967df)

- Confirmed current `main` HEAD is `7b62231f11defa7d0b211952fc92c1baf44967df`. CI run `50670415885` (run 3094, push) has `build` and `edge-functions` successful; `db-invariants` was still running at the latest check. Do not mark CI green until that job and the run complete successfully.
- Read Production `admin-create-user` source directly: version 4, 13,698 characters, source SHA `2fd383cc9d57a47ccb5faa0a5456c0203100f7385841bd682d7bbc5556d5ceba`. Test version 10 is 19,649 characters and matches current main function source (GitHub blob SHA `de69d1c9fb2057b3a573355f401ef7e40315c24a`).
- Confirmed a concrete API incompatibility: current main UI `src/modules/users/UsersPage.tsx` sends `access_level: "inherit"` (including as the default for every module); Production v4 validates only `none/read/write` and has no `inherit` support, so create/update requests containing the current UI payload are rejected with HTTP 400. Test v10/main explicitly filters `inherit` rows rather than persisting them. Do not deploy UI or Edge Function to Production until a compatibility release is separately approved and safely tested. No function or Worker was deployed in this checkpoint.
- Re-read migration ledgers: Production 452 rows (449 distinct names), Test 440 rows (426 distinct names), main contains 458 migration SQL files. Raw version comparison is invalid because the projects record different migration timestamps; names also include historical timestamp prefixes and renamed/sync variants. After conservative name normalization, 36 Production ledger entries and 6 Test entries do not map directly to a current main filename. Several are explainable by source renames/consolidations (for example invoice-header-discount and costing/report migration families), but the remainder require source-by-source historical mapping. Treat these as reconciliation candidates, not proof of missing schema changes. Do not run migration repair, edit ledger rows, or apply catch-up migrations based on this comparison.
- Supabase security issues check on both projects reports the same warning: Auth leaked-password protection is disabled. This setting was not changed; enabling it requires a separate operational decision and validation.
- Existing Production hardening remains verified from the previous checkpoint: authenticated read-only on the six user/role access tables, anon denied, service_role writes preserved, RLS enabled, and legacy insert policies removed.
- Next safe actions: wait for CI run 50670415885 to finish; continue mapping the 36/6 migration-name exceptions against historical source/renames and schema state; prepare a reviewed compatibility deployment plan for `admin-create-user` without deploying; obtain a dedicated test identity before user-management functional writes; verify PostgREST exposed schemas in Dashboard; keep Production Worker at version 346 until compatibility and acceptance gates pass.


## CI completion correction — 2026-12-20

- CI run `50670415885` for parent code commit `7b62231f11defa7d0b211952fc92c1baf44967df` has now completed successfully. All three jobs (`build`, `edge-functions`, `db-invariants`) are `success`, including the database accounting/RLS invariant step.
- Current `main` HEAD is the documentation-only commit `20ee21d785b076ec4b76634a4525bc2675839914`. No separate push CI run was returned for this docs-only commit; the successful run above validates the application/code parent commit, while the documentation commit itself changes no application files.


## Production user-admin authorization delta — high priority

A line-level comparison of Production `admin-create-user` v4 against current main/Test v10 found additional authorization gaps beyond the `inherit` payload incompatibility:

- v4 checks the caller's `users.manage` permission and branch access, and blocks assigning the `super_admin` role to a non-super-admin, but it does not compare the target role's permissions against the caller's effective permissions/module access. Current main adds that ceiling check using caller role permissions, caller module access, and target role permissions.
- v4 permits a non-super-admin to modify a target user when at least one target branch overlaps the caller's branches. It then replaces the target's entire branch assignment list with the selected branches. Current main rejects management when any existing target branch is outside caller scope (and rejects a target with no branch scope).
- v4 lacks the current self-role/access-change guard and explicit protection against modifying an existing Super Admin account by a non-Super Admin.
- v4 rollback does not verify individual restore operation errors; current main tracks rollback failures and reports incomplete rollback. The v4 create cleanup also does not check whether Auth-user deletion succeeded.

These are authorization/integrity differences, not merely a cosmetic version mismatch. Treat Production v4 as a high-priority security compatibility gap. Keep the current UI/Function release off Production; prepare and review a controlled Edge Function upgrade with regression tests and a dedicated test identity, but do not deploy until the user separately authorizes the Production function change. Worker remains at version 346.


## Production Edge Function compatibility deployment — 2026-12-20

- User explicitly approved deployment of the compatible `admin-create-user` Edge Function to Production, with no Worker deployment in this step.
- Preflight: Production project `kgnucuzqiauufyiageez` was `ACTIVE_HEALTHY`; current Production function was v4 with `verify_jwt=true`; Test function was v10 and its only source file exactly matched current main `supabase/functions/admin-create-user/index.ts` (GitHub blob SHA `de69d1c9fb2057b3a573355f401ef7e40315c24a`, 19,649 characters).
- Deployed only `index.ts` from current `main` to Production using the Supabase Edge Function deployment tool, preserving `verify_jwt=true`. Supabase returned function status `ACTIVE`, version 5, deployment/function id `58b77953-aeca-4982-9913-952110867d0a`, deployed source SHA-256 `002cc9688ae342703608a757a3916cd8723273dce33f5f188a1374e8ad4d925e`.
- Post-deploy read-back confirms Production function version 5, `verify_jwt=true`, 19,649-character source, byte-for-byte identical to current main. No database migrations, data writes, secrets, function configuration, or Cloudflare Worker changes were made.
- Production Worker `ms-factory-erp` remains version 346 at 100% (deployment `0958e856-dc62-4716-99c1-533dcb1c754a`).
- No `admin-create-user` invocation appeared in recent edge logs after deployment. Therefore deployment and source parity are verified, but runtime acceptance is NOT yet complete: perform negative tests (missing/invalid JWT, insufficient users.manage, out-of-scope branch, privilege escalation, self-change/Super Admin protection) and positive create/update/rollback tests using a dedicated non-production-like Production test identity, then clean up the identity safely. Do not use the real administrator account for destructive tests. Confirm any test writes/cleanup explicitly and retain audit evidence.


## 2026-12-20 — استعادة الاستمرارية والتحقق الحي (إضافة غير متلفة)

تمت مراجعة ملفات السياق الأربعة ومقارنة الحالة الفعلية عبر GitHub وSupabase وCloudflare. هذه الإضافة أحدث من اللقطات التاريخية أعلاه، ولا تحذف أو تعيد كتابة السجل القديم.

### GitHub
- أحدث commit قبل تحديث هذه الإضافة كان `7b62231f11defa7d0b211952fc92c1baf44967df`، وأضيفت ملفات السياق الأربعة عبر أربعة commits متتالية على main.
- CI على ذلك commit: run `50670415885`، وجميع jobs: build وedge-functions وdb-invariants نجحت.
- الفروع الظاهرة: main وbackup-main-20261219-104201؛ لا تستخدم أو تحذف الفرع الاحتياطي.

### الحالة الحية وقت التحقق
- Supabase Test `zscquwqjcjdzswbwzvsc`: ACTIVE_HEALTHY، 440 migrations، admin-create-user v10، username-login v4.
- Supabase Production `kgnucuzqiauufyiageez`: ACTIVE_HEALTHY، 452 migrations، admin-create-user v5، username-login v5.
- Worker Production `ms-factory-erp`: deployment `0958e856-dc62-4716-99c1-533dcb1c754a` يوجه 100% إلى version `7efd8c37-6ae9-4fea-b056-fd5595eaf0b6` (rollback إلى version 346 حسب annotation).
- اختلاف عدد/توقيتات migration ledgers مؤكد؛ يلزم تحليل source-level ولا يجوز إصلاح ledger يدويًا.
- Production admin-create-user v5 لا يثبت وحده توافق inherit؛ يجب فحص المصدر والسلوك قبل أي نشر.

### ما تغير
- تمت مزامنة ملفات MASTER_CONTEXT وEXECUTION_STATE وDECISIONS_LOG وTASK_QUEUE مع بروتوكول الاستمرارية ولقطة الحالة الحية.
- لم تُنفذ أي كتابة على قواعد البيانات، أو migrations، أو نشر Worker/Edge Function، أو تغيير إعدادات Cloudflare.
- تبقى المهام الوظيفية والأمنية المدرجة في TASK_QUEUE مفتوحة حتى اختبارها فعليًا.


## 2026-12-20 — متابعة بعد استئناف التنفيذ (الحالة الحية الأحدث)

### GitHub / CI
- HEAD على main ما زال `72eac53584c7c69007daea022ee7ba3f1b0a8661`، commit: `docs: finalize live continuity snapshot`.
- CI Run `50673155327` / run number 3107 انتهى `success`؛ jobs الثلاثة كلها نجحت: build وedge-functions وdb-invariants.
- لا توجد تعديلات تطبيقية أو DB ضمن هذه الجولة؛ التغيير الوحيد المقترح لاحقاً هو تحديث هذا السجل.

### Edge Function admin-create-user
- تمت مقارنة المصدر المنشور في Test v10 وProduction v5 مع `supabase/functions/admin-create-user/index.ts` على main؛ الثلاثة متطابقة حرفياً (19,649 حرفاً)، و`verify_jwt=true` في البيئتين.
- Production function v5 نشطة. استعلام سجلات `function_edge_logs` للفترة المتاحة لم يُظهر أي استدعاء إلى `/functions/v1/admin-create-user`؛ النشر والتطابق لا يثبتان الاختبار التشغيلي.
- قاعدة Test تحتوي حساب Auth واحداً فقط، ولا يوجد حساب اختبار مخصص. لم تُستخدم هوية المدير الحقيقية، ولم يتم إنشاء/تعديل/حذف أي مستخدم.
- الخطوة الآمنة التالية: توفير/اعتماد Test identity مخصص، ثم تنفيذ اختبارات missing/invalid JWT وusers.manage denial وbranch scope وprivilege escalation وself-role/Super Admin protections، ثم create/update/rollback والتنظيف مع التحقق من عدم وجود بقايا.

### Search path hardening — فجوة مؤكدة بين البيئتين
- Migration المصدر على main: `supabase/migrations/20261220120000_harden_production_output_search_paths.sql`.
- Test ledger يحتوي migration باسم `harden_production_output_search_paths` تحت version مسجل `20261220100449`؛ Production ledger لا يحتويها.
- Test: الدالتان `private.receive_production_output_impl` و`private.receive_subcontract_output_impl` مضبوطتان على `search_path = ''`.
- Production: الدالتان ما زالتا على `search_path=public,private,pg_temp`، بينما تعريف الدالتين متكافئ في كود العمل.
- Migration metadata-only، وتصرّح بأنها لا تغير costing أو ledger behavior؛ لكنها تظل Production migration. لا تُطبق قبل موافقة مستقلة وصريحة من المستخدم. لا تستخدم migration repair أو تعديل ledger يدوياً.

### قاعدة البيانات / أمان Auth
- Test وProduction كلاهما `ACTIVE_HEALTHY`.
- الفحص السابق أظهر تطابقاً واسعاً في الجداول/RLS/policies/views/indexes/triggers؛ لا يزال PostgREST exposed schemas بحاجة إلى تأكيد من Dashboard، لأن إعداد الإتاحة لم يكن قابلاً للقراءة من SQL connector.
- Leaked Password Protection ما زالت تحذيراً في Test؛ يلزم مراجعة/تفعيل Auth Password Security عبر Dashboard مع مراعاة أثر ذلك على تسجيل الدخول. لم يتم تغيير إعداد Auth.
- سجلات الوظائف يجب قراءتها من unified `logs` مع `source='function_edge_logs'`، وليس باعتبار `function_edge_logs` جدولاً مباشراً.

### Cloudflare Production
- Worker `ms-factory-erp` ما زال على rollback deployment `0958e856-dc62-4716-99c1-533dcb1c754a`، بنسبة 100% إلى version `7efd8c37-6ae9-4fea-b056-fd5595eaf0b6` (version 346).
- لم يحدث نشر Worker في هذه الجولة. أي نشر Worker Production يتطلب موافقة منفصلة وصريحة.

### قرارات عدم التغيير
- لا Production migrations أو data writes أو Edge Function deployments أو Worker deployments في هذه الجولة.
- لا تستخدم الحساب الوحيد الموجود على Test لإجراء اختبارات تغيير صلاحيات المستخدمين.
- لا تعتبر مهمة إدارة المستخدمين مكتملة حتى اختبارها بهوية اختبار مخصصة.
- الحالة الإجمالية تبقى `NOT READY — REMAINING BLOCKERS`.


## Production output search-path hardening — applied with explicit approval — 2026-12-20

- User explicitly approved applying the exact migration `20261220120000_harden_production_output_search_paths.sql` to Production.
- Source was read from current `main` (blob SHA `e1bcc46e99574b5929dd615efe73c0f37fb1363d`). It contains only two `ALTER FUNCTION ... SET search_path = ''` statements for:
  - `private.receive_production_output_impl(uuid,uuid,numeric,numeric,numeric,date,text)`
  - `private.receive_subcontract_output_impl(uuid,uuid,numeric,numeric,numeric,date,text)`
- Preflight read confirmed both Production functions still had `search_path=public, private, pg_temp`.
- Applied only this migration to Production project `kgnucuzqiauufyiageez`; Supabase returned `success=true`.
- Post-apply read-back confirmed both functions now have `proconfig = {search_path=""}`.
- Production migration ledger records `version=20261220203522`, `name=harden_production_output_search_paths` (the migration tool assigned its execution version). No manual ledger repair was performed.
- This was a function-security metadata change only. No data rows, costing logic, accounting entries, Edge Functions, or Cloudflare Workers were changed.
- Production Worker remains at version 346. Runtime acceptance for admin-create-user and the other outstanding QA/security/backup/UI gates remain open; project is not closed.


## 2026-12-20 — متابعة تدقيق Supabase بعد search_path hardening

### حالة المشاريع وAdvisors
- Production `kgnucuzqiauufyiageez` وTest `zscquwqjcjdzswbwzvsc` كلاهما `ACTIVE_HEALTHY`، PostgreSQL 17.12.
- Supabase Security Issues check اكتمل في البيئتين.
- التحذير الأمني المتبقي في كلتيهما: `auth_leaked_password_protection` — Leaked Password Protection معطلة. لم يتم تغيير إعداد Auth.
- ظهر lint info في البيئتين لخمس جداول private الخاصة باستيراد Manager، لأن RLS مفعّل دون سياسات. تحققنا من صلاحيات الجداول الخمسة:
  - لا توجد SELECT أو INSERT grants لـ anon أو authenticated أو service_role على هذه الجداول.
  - لا توجد سياسات RLS عليها.
  - anon لا يملك USAGE على schema private؛ authenticated لديه USAGE.
  - هذا يجعل غياب السياسات deny-by-default لهذه الجداول وفق الصلاحيات المقروءة، وليس دليلاً على ثغرة حالية. أبقِها دون تعديل حتى مراجعة مسار الاستيراد والملكية الفعلية.
- Supabase Performance Issues check أعاد صفر issues بمستوى warning فأعلى في البيئتين.

### private schema / Data API
- إعداد `pgrst.db_schemas` غير ظاهر عبر SQL session، كما أن authenticator role settings لا تتضمن override باسم `pgrst.db_schemas`.
- لا يمكن من هذه النتائج الجزم بقائمة Exposed schemas الفعلية؛ يلزم تأكيد Dashboard > Project Settings > API / Data API لكل من Production وTest قبل إغلاق بوابة private-schema exposure.
- لا تُجرِ تغييراً في Exposed schemas دون تحليل أثر على التطبيق؛ لا سيما أن authenticated لديه USAGE على private، ويوجد عدد كبير من SECURITY DEFINER functions مع EXECUTE grants للمستخدمين المصادق عليهم. anon لا يملك EXECUTE على private SECURITY DEFINER في الفحص الحالي.

### مقارنة دوال SECURITY DEFINER
- عدد private SECURITY DEFINER القابلة للتنفيذ بواسطة authenticated: Production 198، Test 199؛ anon صفر في الاثنين.
- الفارق العددي ليس وحده دليلاً على drift وظيفي: البحث في main وملف `FINAL_PROJECT_AUDIT.md` يوثق أن Test-only helper هو `private.create_manual_journal_draft_impl`، بينما Production public wrapper ينفذ نفس دلالة `is_manual_entry=true` مباشرة. لا تُنشأ هذه الدالة في Production لمجرد مطابقة العدد.
- التسع private `mgr_import_*` Production-only helpers موثقة سابقاً كدوال بلا EXECUTE grants لـ PUBLIC/anon/authenticated/service_role؛ لا توسّع صلاحياتها.

### GitHub / الاستمرارية
- آخر main commit: `4c0e724f94ab7d381bfb56236a4d8524bfb8f009`، توثيق تطبيق Production search-path migration.
- آخر CI أخضر موثق لتغييرات التطبيق: run `50673155327` على commit `72eac53584c7c69007daea022ee7ba3f1b0a8661`; commits اللاحقة توثيق فقط، ولم يُرجع فحص هذه الجولة CI جديداً.
- لم يحدث تغيير كود تطبيق، أو Auth settings، أو Exposed schemas، أو Worker، أو Edge Functions في هذه الجولة.

### الخطوات التالية
1. تأكيد Exposed schemas من Dashboard في Production وTest.
2. تقييم وتفعيل Leaked Password Protection بقرار منفصل بعد التأكد من أثرها على سياسات كلمات المرور الحالية.
3. استكمال اختبارات admin-create-user بهوية اختبار مخصصة؛ لا تستخدم حساب المدير الحقيقي ولا حساب Test الوحيد الحالي.
4. استكمال تسوية migration ledger وUI acceptance وbackup/restore وManager reconciliation.
5. لا تنشر Worker Production ولا تعلن الإغلاق قبل اجتياز جميع البوابات.


## Cloudflare Production state re-read — 2026-12-20

- Read-only Cloudflare API verification confirms Worker `ms-factory-erp` still routes 100% traffic to version **346** (`7efd8c37-6ae9-4fea-b056-fd5595eaf0b6`) under deployment `0958e856-dc62-4716-99c1-533dcb1c754a`.
- Deployment annotation remains: temporary rollback to v346 for compatibility with Production admin-create-user v4. The function is now v5 and source-parity with main was confirmed earlier, but this does not itself authorize Worker rollout or replace runtime acceptance.
- Worker versions 347, 348, 349 and 350 exist as uploaded versions; none is receiving production traffic in the current deployment snapshot. Do not deploy or change percentages without separate explicit approval and completed acceptance gates.


## 2026-12-20 — استكمال التحقق التشغيلي (جلسة المتابعة الحالية)

### GitHub / CI
- أُعيد التحقق من CI للتغييرات التطبيقية على commit `72eac53584c7c69007daea022ee7ba3f1b0a8661`: run `50673155327` / #3107 مكتمل بنجاح.
- آخر commit توثيقي معروف على main هو `229495c4c746608538ea5306348d03be0be93628`؛ فحص commit يؤكد أنه تعديل توثيق فقط في `docs/EXECUTION-CONTINUITY.md`.
- لا يوجد في هذه الجلسة أي تعديل تطبيق أو DB.

### Supabase / admin-create-user
- إعادة قراءة Edge Function list: Production `admin-create-user` v5 وTest v10، كلاهما ACTIVE و`verify_jwt=true`.
- مصدر main الحالي `supabase/functions/admin-create-user/index.ts` له blob SHA `de69d1c9fb2057b3a573355f401ef7e40315c24a`، وهو نفس SHA الموثق سابقاً للتطابق مع نسختي النشر.
- Test ما زال يحتوي Auth user واحداً وProfile واحداً فقط؛ لا توجد هوية اختبار مخصصة. لم تُنشأ حسابات ولم تُجرَ اختبارات كتابة.
- Security Issues أُعيد فحصها في Production وTest؛ التحذير الوحيد بمستوى warning فأعلى ما زال `auth_leaked_password_protection`. لم يتم تعديل إعداد Auth.

### Cloudflare Production Worker
- أُعيد فحص قائمة deployments والversions عبر Cloudflare API:
  - أحدث deployment ما زال `0958e856-dc62-4716-99c1-533dcb1c754a` ويوجه 100% إلى version 346 `7efd8c37-6ae9-4fea-b056-fd5595eaf0b6`.
  - version 350 `3a2947c6-7a88-42c9-b83b-0226dbc288cc` موجود كنسخة uploaded/preview، لكنه ليس ضمن deployment الإنتاجي الحالي.
  - قرأنا metadata لكل من v346 وv350؛ إعدادات runtime الظاهرة (تاريخ التوافق، إعدادات assets/headers، bindings) متشابهة، لكن endpoint المستخدم لا يعرض محتوى modules، لذلك لا يُستنتج منه تطابق الشيفرة.
- لم يتم نشر Worker أو تغيير traffic percentages.

### UI acceptance
- تبويب التطبيق ما زال مفتوحاً في Browser، لكن محاولة قراءة محتواه فشلت لأن إضافة المتصفح لا تملك host permission للموقع؛ لا يوجد في هذه الجلسة إجراء click/refresh/resize أو console. لذلك القبول التفاعلي وresponsive ما زالا غير معتمدين.

### قرار الاستمرار
- لم تُنفذ تغييرات على Production DB/Auth/Worker أو على بيانات Test.
- لا تزال بوابات إغلاق المشروع: هوية Test مخصصة واختبارات admin-create-user، تأكيد Data API Exposed Schemas من Dashboard، قرار/تحقق Auth leaked-password protection، استكمال migration-ledger source reconciliation، UI acceptance، backup/restore بعد إعداد الأسرار الناقصة، وتسوية Manager حديثة.
- الحالة الإجمالية: `NOT READY — REMAINING BLOCKERS`. لا تعلن الإغلاق ولا تنشر Worker لمجرد أن v5 من Edge Function أصبح منشوراً.


## 2026-12-21 — Live revalidation: Cron / Data API / Vault

### Supabase project health
- Production `kgnucuzqiauufyiageez` and Test `zscquwqjcjdzswbwzvsc` both report `ACTIVE_HEALTHY` (Postgres 17.12.0.002).
- Read-only checks only; no SQL writes or settings changes in this checkpoint.

### Cron
- Both projects have `pg_cron 1.6.4` and exactly one active job, scheduled `5 * * * *`.
- Job command is `select private.renew_open_financial_periods();`.
- The function definitions match between Production and Test. It is SECURITY DEFINER with an empty search_path, uses the `Africa/Cairo` date, and updates end dates on open financial periods to maintain date boundaries.
- Last seven days: 168/168 successful runs in each project; no failed runs in the inspected window.
- No manual invocation or schedule changes were made.

### Vault
- Both projects have `supabase_vault 0.3.2`; `vault.secrets` contains zero rows in both.
- No Cron job references Vault. The only Vault-related routines found are the extension's built-in crypto/create/update routines; no user-facing application function or scheduled task was identified as a consumer.
- `anon` and `authenticated` have no Vault schema USAGE or direct SELECT on `vault.secrets`; do not add credentials to Vault without a concrete consumer. The backup runbook specifies GitHub Actions Secrets, not Vault.

### Data API / schema exposure gate
- `current_setting('pgrst.db_schemas', true)` is NULL in both database sessions, and no corresponding `pgrst.db_schemas` role setting was found for `postgres` or `authenticator`. This does NOT prove which schemas are configured in the Supabase Data API.
- All public tables checked have RLS enabled (zero public tables without RLS).
- `anon` has no USAGE on `private`; `authenticated` does have USAGE. Therefore the Dashboard Exposed Schemas list must be checked directly for Production and Test; confirm `private` is absent before closing the API exposure gate. No Dashboard configuration was changed.
- Current SECURITY DEFINER counts: Production 235 total / 198 executable by authenticated; Test 227 total / 199 executable by authenticated. The known Test-only manual journal draft helper remains the documented difference; do not attempt count normalization.

### GitHub / CI / branches
- The code baseline immediately before this documentation-only checkpoint was `ab5ec1b15eb6361f1e317d272dd0dd9e36f0d0f8`; CI run `50679307853` passed build, edge-functions, and db-invariants.
- This continuity update was committed as `e46b3a5ea740d5fafc4554589e147a7362123d9f` (documentation-only). No CI run for this docs commit was visible at the time of the check; do not treat the parent commit's CI as a run for this documentation commit.
- Branch list contains `main` plus `backup-main-20261219-104201`. The backup branch remains untouched; no branch deletion was performed.

### Cloudflare Production
- Read-only Cloudflare API check confirms deployment `0958e856-dc62-4716-99c1-533dcb1c754a` still routes 100% to Worker v346 `7efd8c37-6ae9-4fea-b056-fd5595eaf0b6`.
- Uploaded Worker v350 remains a preview version and is not receiving Production traffic. No Worker deployment or traffic change was made.

### Remaining blockers
- Confirm actual Data API Exposed Schemas in Dashboard for both projects, specifically that `private` is not exposed.
- Leaked Password Protection remains disabled in both projects; requires an explicit Auth settings decision.
- Production backup remains blocked until all five GitHub Actions secrets are available and a presence-only preflight plus isolated restore drill succeeds. The workflow uses GitHub Secrets; Vault is not a substitute.
- Runtime tests for `admin-create-user`, interactive UI acceptance, Manager reconciliation with fresh exports, and migration-ledger reconciliation remain open.
- Overall status remains `NOT READY — REMAINING BLOCKERS`. No Production DB/Auth/Worker change was performed in this checkpoint.


## 2026-12-21 — Revalidation after continuation

- Rechecked both Supabase projects live; both remain `ACTIVE_HEALTHY`.
- Cron remains one active hourly job per project (`5 * * * *`) invoking `private.renew_open_financial_periods()`. The function definition hashes match across projects; it is SECURITY DEFINER with empty search_path.
- Corrected the run-history detail from the previous checkpoint: Production has 168 successful runs and zero failures in the last seven days. Test has 31 successful runs and zero failures in the available seven-day window; its retained history starts 2026-12-19 16:05 UTC, so do not extrapolate to 168 runs. No manual execution or schedule change.
- Vault remains version 0.3.2 with zero stored secrets in both projects. No non-extension application function references Vault. `anon` and `authenticated` have neither Vault schema USAGE nor SELECT on `vault.secrets`; `service_role` and `postgres` retain privileged access. No secrets were read or modified.
- Data API exposure remains unverified: SQL session settings do not reveal the Dashboard Exposed Schemas list. Confirm that `private` is absent in both projects before closing this gate. No setting changed.
- Both projects currently show the Auth leaked-password-protection warning; no Auth setting changed.
- Latest `main` head is `a2fc0f0367a1941cbe1fba470547951479fa0bd2`. CI run `50685844835` completed successfully for this docs-only commit: build, edge-functions, db-invariants.
- Branches remain `main` and `backup-main-20261219-104201`; the backup branch was not touched.
- No Production DB/Auth/Worker writes or deployments occurred in this revalidation.


## Live revalidation — 2026-12-21 (latest continuation)

- Current main remains at `d20249fe02cb57443f80031b0dab5454a7aa0be8`; recursive Git tree confirms 458 SQL migration files.
- Current migration ledger counts from live SQL: Production 453 rows / 450 distinct names; Test 440 / 426. These replace older 400/421 counts. No migration ledger writes or repairs were performed.
- CI run `50688041920` is for this exact main commit. Build (including contract suite, dependency audit, typecheck/build) and Edge Functions typecheck succeeded. The `db-invariants` job was still in progress at last observation; CI is not yet recorded as fully passed.
- Both Supabase projects remain `ACTIVE_HEALTHY`. The current private-schema grant check confirms `anon` lacks USAGE while `authenticated` retains USAGE in both projects; authenticated can execute 198 Production / 199 Test private SECURITY DEFINER routines. This does not establish PostgREST exposure by itself.
- The Supabase connector has no read-only endpoint for retrieving the Dashboard Data API Exposed Schemas configuration. SQL session settings do not expose that setting. The owner previously confirmed saving `private` unchecked in both Dashboard projects; independent verification is still unavailable, so retain the gate as owner-confirmed / not independently verified and do not revoke grants without a separately approved security plan.
- The owner decision to accept the paid-plan leaked-password warning supersedes all earlier notes requesting an Auth decision. The warning may remain in Security Advisor, but it is an accepted non-blocking limitation and is not a release blocker. No Auth setting was changed.
- No Production database writes, Auth changes, Worker deployment/traffic changes, or business-data changes were performed in this checkpoint.

- Refreshed the migration comparison using the 458 SQL files on current main and normalized ledger names by removing the leading 14-digit timestamp plus `_prod_sync` / `_legacy_duplicate` suffixes: The previous preliminary name normalization did not strip trailing 14-digit timestamp suffixes. Corrected mapping now removes leading and trailing 14-digit timestamps plus known sync/duplicate suffixes: 395 shared normalized names, 31 Test-only, 55 Production-only; 394 shared version sets differ and one matches. Thirty Production and six Test ledger names have no current main source file; six current source names are absent from both ledgers. See the refreshed CSV/MD mapping. This is an audit mapping only; no ledger repair or migration replay was performed.


## Latest safe validation — 2026-12-21

- Current `main` head at this checkpoint: `a73a49a27582c47d13c30634aa914966543efd6d` (migration map and reconciliation document refreshed from live ledgers). CI for the immediately preceding main checkpoint `6713c67770912d8ce5eb5586b8bad990fb004b0f` passed all three jobs: `build`, `edge-functions`, and `db-invariants` (run `50688595616`). A new CI run is expected for the latest docs-only commits; verify it before declaring the current HEAD green.
- Rebuilt `docs/MIGRATION_LEDGER_MAP.csv` and `docs/MIGRATION_LEDGER_RECONCILIATION.md` from live Test/Production migration lists and current `main` tree. Counts and the full normalized-name map are documented there; no migration ledger mutation was made.
- Both Supabase projects are `ACTIVE_HEALTHY`; current Advisor scan shows only the owner-accepted `auth_leaked_password_protection` warning in each project. No Critical issue was reported. This warning remains accepted and non-blocking.
- Production-only audit columns `journals.created_at` / `stock_movements.created_at` are fully populated in Production (1,230 / 464 rows respectively); Test lacks both. Do not fabricate timestamps or backfill Test without a source-backed, approved strategy.
- Production Worker remains v346 at 100%; v350 is preview-only. No Worker deployment or traffic change was made. Explicit Production deployment approval remains required.
- Supabase Edge Function deployed source parity with `main` was verified for both functions and projects: `admin-create-user` Production v5 / Test v10 with JWT verification enabled; `username-login` Production v5 / Test v4 with JWT verification disabled. Runtime invocation tests were not performed.
- The connected Browser extension could not be accessed because the originating browser context is unavailable. Interactive UI acceptance and independent Data API Exposed Schemas verification remain blocked; owner previously confirmed saving `private` unchecked in both projects.
- No Production database writes, Auth changes, Worker deployments, traffic changes, secrets changes, or business-data changes occurred.


## Migration normalization correction — 2026-12-21

The previous preliminary name normalization did not strip trailing 14-digit timestamp suffixes. Corrected mapping now removes leading and trailing 14-digit timestamps plus known sync/duplicate suffixes: 395 shared normalized names, 31 Test-only, 55 Production-only; 394 shared version sets differ and one matches. Thirty Production and six Test ledger names have no current main source file; six current source names are absent from both ledgers. See the refreshed CSV/MD mapping.
- Historical migration effects reviewed read-only: journal-line party attribution files recovered from commit `dc3464847779914b79a22d62c91afdaf6b6e686a`; `discharge_rework_materials` and `guard_purchase_edit_fifo_rebuild` from `1bdeb23a737ef10ffb0359e0025ac6e7b336bedd`; `unify_invoice_outstanding_refund_direction` from `29f0b9752d1ba9fb792429f7c32a9182ec1c1b91`. Live functions for rework, purchase edit guard, invoice settlement, party balances, cash draft/posting match across environments by body or semantic hash. Production's 166 party-attributed journal lines across 152 journals are source-backed data; Test has 10 journal lines with no party attribution. No backfill was replayed.
- Private SECURITY DEFINER refresh: Production 235 / Test 227; zero missing search_path; empty path 143 / 135; non-empty pinned path 92 each; zero anon/PUBLIC EXECUTE; authenticated EXECUTE 198 / 199. No grants or function settings changed.


## Schema parity disposition — 2026-12-21

- Closed R2 as a non-blocking Production schema superset: only `journals.created_at` and `stock_movements.created_at` differ; both are NOT NULL `timestamptz DEFAULT now()`, all existing Production rows are populated, and no current application source or generated database type references either column.
- No Test DDL/backfill was performed. Production and Test retain equivalent application-facing schema for the current code; the two additional Production metadata columns are documented as intentional environment-specific extras.


## أحدث نقطة استمرارية — 2026-12-21

- تمت موافقة المالك صراحةً على ترقية Worker الإنتاج؛ Cloudflare يؤكد أن `ms-factory-erp` يعمل الآن بنسبة 100% على v350، Deployment `71cc401e-9831-4fe8-a5c9-698d6997bccf`. الإصدار v346 محفوظ كهدف Rollback فوري. هذه الحالة تحل محل أي ملاحظة سابقة تقول إن الإنتاج ما زال على v346 أو أن الموافقة لم تصدر.
- CI على main commit `a2cca506a849b510c11a39b4d3a774b12b2a15c4`، run `50690672586`، اكتمل SUCCESS في jobs الثلاثة: build وedge-functions وdb-invariants.
- Test وProduction Supabase كلاهما ACTIVE_HEALTHY. Advisor scan لم يجد سوى تحذير Leaked Password Protection المقبول مسبقاً. فحص سجلات آخر 24 ساعة لم يُظهر استجابات >=400؛ لا توجد سجلات Production محفوظة في النافذة، وسجل Test احتوى اتصالَي Realtime ناجحين فقط.
- Browser originating context غير متاح، كما أن Worker logs/traces معطلة؛ لذلك لا ندعي إتمام اختبار UI تفاعلي أو فحص HTTP حي بعد النشر.
- بوابات الإغلاق المتبقية: R1 خطة reconciliation مدعومة للمهاجرات؛ R3 إثبات إعداد Exposed Schemas؛ R5 اختبار UI تفاعلي؛ R6 إضافة GitHub Actions secrets الخمسة بواسطة المالك؛ R7 backup/restore drill معزول؛ R8 مستندات Manager/الاستلام/الجودة/التكلفة الحديثة؛ R10 اعتماد المحاسبة لفروقات FIFO/GL؛ ثم R11 handoff نهائي.
- لم تُجرَ أي كتابة على Production DB أو Auth أو بيانات المخزون/المحاسبة/التسويات.


## Live continuation checkpoint — 2026-12-21 08:31 UTC

### Source and verified current state
- Work continues on `main` only. Current source commit for this checkpoint: `172b898af4871d07ed4e0d3ea6113316a918fe8d`.
- CI run `50760620581` (#3199) for this exact commit completed SUCCESS: `build`, `edge-functions`, and `db-invariants`. The complete `check:all` suite, purchase companion/FIFO regression, npm audit, TypeScript/Vite build, Deno checks, environment isolation, and PGlite migration/accounting/RLS tests passed.
- The new Manager cost-accounting static guard initially failed because it read the wrong migration and then used an incorrectly escaped whitespace regex. It now checks the actual `20261204122405_manufacturing_wip_accounting_posting.sql` trigger and all assertions pass. The fix is source-only; no database migration was applied.
- Live Test migration ledger: 443 rows / 428 distinct names, latest `20261221055607`. Live Production: 453 rows / 450 distinct names, latest `20261220203522`. These counts match the latest refresh in `docs/MIGRATION_LEDGER_RECONCILIATION.md`; no ledger rows were changed.
- Both Supabase projects have one active hourly Cron job (`5 * * * *`) calling `private.renew_open_financial_periods()`. Test currently has zero Manager import batches/source rows/staged manufacturing-cost rows/entity maps. No database writes were made during this checkpoint.
- Production Worker `ms-factory-erp` remains 100% on approved stable v355 (`8943dccc-6d83-4b08-ad50-e7702941726a`), deployment `c61d7496-748f-482a-9df7-c46bf0b91428`. v356-v358 remain preview versions; no new Production deployment or traffic change occurred.
- Production clearing package remains verified: seven posted journals, Dr 2210 EGP 8,800 / Cr 7200 EGP 8,700 / Cr 6120 EGP 100. `MGR-PO-15` remains 96/96 and `MGR-PO-22` remains 34/34. No further Production financial, stock, AP, or operational data was changed.

### Manager manufacturing-cost import — next implementation gap
- The current staging ledger `private.manager_import_manufacturing_costs` is a review-only holding area. It has no operation-level destination ID, source journal ID, exact source expense-account ID, clearing-journal ID, or cross-batch immutable source-line identity.
- `public.subcontract_job_costs` also has no `production_operation_id`; therefore a stage-specific source line cannot yet be linked to the exact embroidery/printing/washing operation.
- Existing source-row staging recognizes only `مصروفات التصنيع لدى الغير` and `نثريات انتاج`. It does not yet capture freight and purchase-discount companion lines as components of a manufacturing invoice. This is insufficient for invoices like source ref 77 (manufacturing EGP 1,600 + freight EGP 100) and ref 26 (gross EGP 5,576 + discount EGP 76).
- Required next design: stable invoice/line source identity, explicit operation/job allocation, separate manufacturing/freight/discount components, exact source journal/account linkage, atomic WIP + accrual clearing, replay protection across batches, and complete source-to-destination reconciliation. Keep all such rows in `pending_review`; do not mark loaded or post any future batch until the feature and its duplicate/rollback cases pass Test.
- The supplied 2026-12-06 Manager API2 export has `production-order-costs.totalRecords=0`; production costs are represented in purchase-invoice lines. The source evidence is therefore invoice-line driven and must not infer operation links from amount/date alone.

### Remaining project gates
- R1: migration-ledger historical source/effect dispositions and a supported repair plan; no direct ledger edits or blind replay.
- R3: Dashboard Data API Exposed Schemas independently unverified; owner previously confirmed `private` unchecked in both projects. Do not revoke grants as a substitute.
- R5: interactive authenticated UI acceptance remains open; Browser connection can read the existing app tab but cannot click/refresh or inspect Network/Console.
- R8: Manager reconciliation still requires a current Manager snapshot and signed receiving/quality/cost evidence before any stock receipt or valuation/GL/FIFO adjustment.
- R10: historical FIFO/GL differences still require Accounting evidence and approval.
- R6/R7: Production backup and isolated restore drill are closed by verified run `50757215754`.
- The owner-accepted leaked-password-protection warning remains non-blocking.
- Overall status remains `NOT READY`; a green CI is not a Production-readiness sign-off.

### Safety
- No Production database, Auth, business-data, Worker deployment, or traffic mutation in this checkpoint.
- No Supabase migration was applied to Test or Production; PGlite CI is disposable and isolated.
- No branch was created or deleted; branch list remains `main` and the owner-managed `backup-main-20261219-104201`.


## Owner-directed continuation checkpoint — 2026-12-21 13:02 UTC+02

### Owner decisions for this phase
- Manager import is **paused** until the owner explicitly resumes it and uploads the full Manager database backup. Do not prepare or execute an import batch before that notice and source upload.
- Warehouse matching and all accounting/financial reconciliation or correction are **temporarily deferred** until after the Manager import. Do not change stock balances, warehouse allocations, journals, WIP, FIFO, AP/AR, settlements, or production-cost postings in this phase.
- Continue independent code, UI, security, performance, and test work on `main` only. No branches, PRs, worktrees, or Production database writes. No Production Worker deployment or traffic change without separate explicit approval.

### Live state rechecked
- Main HEAD before this documentation checkpoint: `9704980bc4c903126a46c8ef017f6b058878456c`.
- Latest CI for that exact SHA: run `50766424922`, completed SUCCESS; all three jobs succeeded: `build`, `edge-functions`, and `db-invariants`.
- Preview Worker `ms-factory-erp-dev`: version 280, version ID `385056f3-15ac-424b-9601-57849eb4a279`, 100% traffic, uploaded 2026-12-21 10:56:30 UTC. Its version metadata says source `wrangler`; no source-commit correlation was established in this check.
- Production Worker `ms-factory-erp`: version 363, version ID `0c1b19e6-7dfc-4d58-9dcb-46732cc9a997`, 100% traffic, deployment `02071618-610a-4993-9999-c96a289f0c05`, created 2026-12-21 09:41:19 UTC. No deployment or traffic change was made in this phase.
- GitHub `.github/workflows/ci.yml` contains validation/build/artifact upload, Edge Function typecheck, and isolated DB invariants; it does not contain a Worker deploy step. Worker version metadata currently reports `source=wrangler`. Do not assume a successful CI run automatically deployed either Worker; separately verify the Cloudflare build/deploy mechanism before changing it.

### Test database cleanup verification
- Test archive `maintenance_archive.test_reset_snapshot`: 503 JSONB snapshot rows. This is an in-database forensic snapshot only, **not** an independent backup or tested restore point.
- Direct counts rechecked: `parties=0`, `products=0`, `sales_invoices=0`, `purchase_invoices=0`, `journals=0`, `production_orders=0`, `production_operations=0`.
- Foundational organization/branch/warehouse/user/access/configuration records were intentionally preserved during the previously requested Test cleanup. Production was not modified.
- Test `maintenance_archive.test_reset_snapshot` has RLS disabled, but neither anon/authenticated/service_role has schema USAGE or table privileges. `private.manager_import_exceptions` also has RLS disabled, but anon/authenticated/service_role have no table SELECT privilege; `private` is not in the Data API exposed schemas per the owner's prior confirmation. No private function body referencing `manager_import_exceptions` was found. Do not change these controls without a separate dependency/policy review.

### Edge Function parity rechecked
- `admin-create-user`: Test v10, Production v6, both `verify_jwt=true`; deployed `index.ts` content in both environments matches current `main` exactly.
- `username-login`: Test v4, Production v6, both `verify_jwt=false`; deployed `index.ts` content in both environments matches current `main` exactly.
- Runtime user-management tests remain open: no dedicated disposable Test identity was provisioned and no live create/update/rollback invocation was performed. CI static/source checks passing is not runtime acceptance.

### UI acceptance and outstanding independent work
- The connected browser tab is on the Production manufacturing URL. Only a read-only page snapshot was available; no click, refresh, viewport resize, console, or network inspection capability was available. Do not treat that snapshot as Preview UAT or as proof of responsive acceptance.
- Continue the independent blockers: R1 migration-ledger source/effect reconciliation and supported repair plan (read-only until reviewed); R3 independent confirmation of PostgREST exposed schemas; R5 interactive UI acceptance; runtime user-management negative/positive/rollback tests using a dedicated Test identity; and final handoff R11.
- R8 Manager source reconciliation, warehouse matching, and R10 FIFO/GL/accounting work are deferred by the owner's current instruction until after the Manager database upload/import. Do not use old spreadsheets/API exports as authority to post or reconcile balances.
- Overall release status remains **NOT READY**. Green CI and matching Edge Function source do not replace UI UAT, migration-ledger disposition, or runtime permission tests.


## Live continuation — 2026-12-21 13:30 +02

### Owner constraints still active
- Manager full-database import remains paused until explicit owner notice and upload of the full Manager database backup.
- Warehouse matching, stock reconciliation, accounting/GL/FIFO/settlement work, and all financial or stock corrections remain deferred until after the Manager import. No such work was performed in this continuation.
- Continue safe code/UI/security/test work on `main` only. No Production DB writes, no Production Worker deployment/traffic/config changes.

### CI and Preview deployment — exact SHA now verified
- Current `main` HEAD: `569e0401314633361e1c7538f522015a91b24f31` (`docs: record owner-directed continuation checkpoint`).
- GitHub Actions run `50786830734` for that exact SHA completed `success`; all jobs passed: `build`, `edge-functions`, and `db-invariants`.
- Cloudflare Preview build `4e771758-6744-4851-9844-e9802ffd3ff4` was explicitly started for branch `main` and that exact commit SHA. It ran `npm run build` (including the package prebuild `check:all` gate), dependency installation reported 0 vulnerabilities, all contract checks passed, and the deploy command completed successfully.
- Preview Worker `ms-factory-erp-dev` is now version **281**, version ID `3547ee94-512f-4f20-ac42-65d7bdb5c4b3`, 100% traffic; deployment ID `dfe1771b-5caf-4e15-a988-c0ae20cfa457`, created `2026-12-21T11:19:06Z`. Build logs explicitly report the deployed Preview URL and the same version ID.
- Production Worker remains unchanged at version **363**, version ID `0c1b19e6-7dfc-4d58-9dcb-46732cc9a997`, 100% traffic. No Production deployment or traffic mutation occurred.
- Cloudflare Build triggers rechecked: Preview trigger targets `main`, Test Supabase URL, and `wrangler.dev.jsonc`; Production trigger remains disabled by sentinel branch `__disabled_until_production_schema_approval__`. This is intentional. Do not re-enable it or start a Production build without explicit approval.

### Test security and platform checks
- Test `public` schema: 103/103 base tables have RLS enabled; zero have RLS disabled; zero public tables grant anon SELECT; zero public SECURITY DEFINER functions.
- Supabase Test/Production warning-level issue scan returned only `auth_leaked_password_protection`, previously accepted by owner as a non-blocking paid-plan limitation. No Auth setting was changed.
- Test performance info scan includes 292 unused-index notices (expected to be noisy after the requested data cleanup) and a no-primary-key notice for the internal `maintenance_archive.test_reset_snapshot` table. Do not drop application indexes based on an empty Test database. The archive remains an in-DB forensic snapshot, not a restorable backup.
- Source review confirms `public/_headers` now exists with CSP, nosniff, frame denial, referrer and permissions headers; both Edge Functions have explicit default origin allowlists; `admin-create-user` update path snapshots state and attempts rollback with rollback-error reporting; `keepalive.yml` performs a read-only PostgREST heartbeat only.
- Test and Production deployed Edge Function source files still match current `main`: `admin-create-user` (Test v10 / Production v6, verify_jwt=true) and `username-login` (Test v4 / Production v6, verify_jwt=false). No live create/update/login test was invoked.

### UI acceptance limitation
- The only connected browser tab is an authenticated Production manufacturing page. Browser connector exposes read-only tab snapshots only; it does not provide click, refresh, resize, console, or network inspection. Preview page could not be independently opened through the available web/browser surface. Do not claim interactive UI or responsive UAT.
- Current UI snapshot shows the manufacturing page renders its list, filters, tabs and detail actions, but this is not an interactive acceptance test and does not validate data correctness. Do not make business-data changes based on the snapshot.

### Remaining gates / disposition
- R1 migration ledger: still open; name/version divergence requires per-migration historical SQL/effect disposition. No ledger DML, migration repair, replay or DDL was performed.
- R3 PostgREST exposed-schema allowlist: owner previously stated `private` is unchecked in both projects, but the current connector cannot independently read the Dashboard allowlist. No blanket revoke of `private` grants.
- R5 interactive browser UAT: blocked by lack of browser control/viewport tooling.
- User-management runtime positive/negative/rollback tests: blocked until a disposable Test identity/session is available; source parity and CI do not replace runtime tests.
- Production backup/restore: prior verified run `50697183276` completed a remote checksum check and isolated Supabase PostgreSQL restore. The current Production backup workflow is present on `main`; do not claim a newer scheduled run unless separately observed.
- Stock/accounting/FIFO/Manager import work remains explicitly deferred by owner.
- Overall release status remains **NOT READY** until the remaining external/runtime gates are closed; green CI and Preview deployment alone do not authorize Production release.


## Backup verification refresh — 2026-12-21 13:40 +02
- Latest Production backup workflow run found in GitHub history: `50757583871`, completed SUCCESS at `2026-12-21T08:16:02Z` (workflow commit `d7b037259abf1c5adde5e5d615330f23a4024c81`).
- Dump `ms-factory-erp-production-2026-12-21-08-13-49.dump`, 3,758,227 bytes; SHA-256 `9ca649e341110aae97aa431d3580b05d35a3b814fc39269d72f663f21c71237d`.
- Remote dump and manifest were downloaded and verified against SHA-256/size; `pg_restore --list` passed; isolated restore passed with 103 public base tables and 2 organizations. All workflow steps, including cleanup, succeeded. No live DB was used as a restore target.
- The previous backup evidence in the earlier section is superseded by this newer daily run.


## Live audit checkpoint — 2026-12-21

- Latest migration/catalog audit is recorded in `docs/MIGRATION_LEDGER_RECONCILIATION.md`, commit `723136e5142bf4b8e2bffe89955ad162b2fcebb9`. The migration source tree reviewed is unchanged at `cbaf40bd177a2e79aa3ef18584d807685e108e4c`; the audit commit is documentation-only.
- Current live migration counts: Test 444, Production 454; current main SQL files 461 / 455 normalized names. The 490-row CSV map exactly matches both live ledgers.
- Structural drift: Test lacks `public.journals.created_at` and `public.stock_movements.created_at`, although both are present in current initial-schema source and Production. No schema repair was applied.
- Function catalog (functions only): 483 Test / 491 Production; 482 shared signatures; 56 raw source-body hashes differ, eight remain different after case/comment/whitespace normalization; shared-function ACL/SECURITY DEFINER/search_path metadata has zero differences. Five functional candidates align with Test-only settlement/purchase-companion migrations; do not synchronize them to Production without separate approval.
- Test identity `80a96fad-fdf3-4a3f-9b91-c4a1939f72e2` is active and email-confirmed but has no role, branch access, or module access. Use it only for login/deny-by-default testing unless a temporary role is approved. Existing Test admin/super-admin identities remain available for elevated-path testing.
- PostgREST Exposed Schemas cannot be independently verified from SQL settings or the Supabase connector. User-reported `private` unchecked is not independent proof. Obtain a Dashboard screenshot or interactive Work-mode access to API settings for both Test and Production before closing.
- Browser context is currently the Production Worker and Chat-mode browser access is read-only. Interactive/responsive UAT requires Work mode and the Preview Worker `https://ms-factory-erp-dev.msfsys.workers.dev/`; user should sign in there with the existing Test identity without sharing passwords in chat.
- CI run `50789997411` completed success across build, edge-functions, and db-invariants. The audit documentation commit above triggers a new CI run; verify that latest run before calling CI fully current.
- No Production DB/Worker changes, no Test schema changes, no migration ledger edits, and no Manager import activity were performed during this audit. The Manager import pause and Production accounting/stock approval boundary remain in force.


## Live continuation checkpoint — 2026-12-21

### GitHub / CI / Preview
- Current source commit observed on `main`: `375bfcd9b9c35a5fa7a9eb9040ffab9198bb80f8` (`fix(ui): keep tablet invoice filters and reports accessible`).
- Exact-commit CI run `50807533762` completed SUCCESS. All three jobs passed: `build` (contract suite, purchase companion/FIFO regression, dependency audit, typecheck/build), `edge-functions`, and `db-invariants`.
- Cloudflare Preview Worker `ms-factory-erp-dev` currently routes 100% to version **282**, version ID `0511c583-bfa2-47ad-a3dc-9e9557e870ec`, deployment `d498d4a9-2fdc-4a01-b85b-a1d986c94855`, created `2026-12-21T13:09:24Z`. This is chronologically after commit 375 (13:08:09Z), but Cloudflare version metadata does not expose a source commit SHA; do not claim cryptographic source-to-version correlation.
- Production Worker was not queried for mutation and was not changed. No Production deployment, traffic change, or DB operation occurred.

### Preview UI snapshot (read-only)
- Connected Preview tab is currently `/?page=sales`. The app shell, navigation, sales invoice filters, date shortcuts, column selector, table headers, pagination, and empty-state message render in Arabic.
- The Test database is intentionally empty after cleanup; the sales register shows zero invoices and zero totals. The page also correctly warns that chart of accounts and financial period setup are prerequisites before posting.
- Browser connector remains read-only: page text can be inspected, but click/type/refresh/viewport/console/network operations are unavailable. Therefore this snapshot is not interactive UAT and cannot certify responsive behavior.
- Commit 375 adds tablet-width grid layout for register filters and a report mobile picker at 761–1100px; CI passed, but live viewport acceptance remains open.

### Supabase Test checks
- Test project `zscquwqjcjdzswbwzvsc` issue scan at warning severity completed; the only finding is the owner-accepted `auth_leaked_password_protection` warning. Security, performance, and health checks reported complete.
- No migration, DDL, or data write was performed in this continuation.
- The live ledger/source divergence remains unresolved as documented in `docs/MIGRATION_LEDGER_RECONCILIATION.md`; no manual ledger DML, migration repair, replay, or deletion is permitted.
- The owner-reported Data API setting (`private` unchecked) is still not independently verified through the current connector; retain R3 until Dashboard evidence is available.
- User-management runtime create/update/rollback tests still require an approved disposable Test identity/session. Do not use the real administrator or assign roles to the existing unassigned user without approval.

### Active owner constraints / remaining gates
- Manager full-database import remains paused until explicit owner notice and upload of the full backup.
- Warehouse matching, stock reconciliation, GL/FIFO/settlement corrections, and manufacturing-cost import remain deferred until after Manager import and evidence review.
- Remaining release gates: R1 migration-ledger historical disposition; R3 independent PostgREST exposed-schema confirmation; R5 interactive browser/viewport UAT; user-management runtime positive/negative/rollback tests; Manager/warehouse/accounting reconciliation after the hold is lifted.
- Overall status remains **NOT READY**. Green CI and the current Preview deployment do not authorize Production release.

### Safety
- No Production DB/Auth/business data/Worker deployment or traffic mutation.
- No Supabase Test writes or migrations.
- No branch, PR, worktree, or backup-branch mutation.


## Additional Test security and runtime-log review — 2026-12-21

- Reconfirmed Test project `zscquwqjcjdzswbwzvsc` is `ACTIVE_HEALTHY`; its only listed Supabase development branch is the default `main` preview branch, healthy, with no extra database branch created.
- Reviewed current Supabase Test findings at info severity. The single warning remains `auth_leaked_password_protection` (owner-approved disabled setting). Info findings include five private Manager-import staging tables with RLS enabled but no policies, and `private.manager_import_exceptions` with RLS disabled. A direct privilege check confirms **all six tables grant table privileges only to postgres**; neither `anon` nor `authenticated` has SELECT. This supports keeping the staging tables private and untouched during the import hold. No grants or policies were changed.
- The `maintenance_archive.test_reset_snapshot` no-primary-key notice is isolated to an archive table; no schema change made.
- Reviewed Test project logs for the last 24 hours: application bootstrap calls for products, parties, organizations, warehouses, units, currencies, chart of accounts, financial periods, invoice register, and dashboard display RPCs returned HTTP 200 in the observed page session. Realtime websocket returned 101 (normal upgrade).
- One Auth HTTP 422 was traced to a duplicate-email attempt (`email_exists`) on 2026-12-20 21:45:59Z. The same email then had a successful Admin API 200 / `user_signedup` event at 21:46:40Z, producing Test user ID `80a96fad-fdf3-4a3f-9b91-c4a1939f72e2`. Treat the 422 as an expected duplicate guard, not a systemic auth outage. No additional 4xx/5xx or ERROR text appeared in the queried application/function edge log window.
- Log queries were read-only. No user, role, grant, RLS policy, database object, or business data was changed.
- Remaining release gates and all owner holds in the preceding checkpoint remain unchanged.


## Additional Test private-schema RPC exposure gate — 2026-12-21

- Rechecked database-side PostgREST settings: `current_setting('pgrst.db_schemas', true)` and `pgrst.db_extra_search_path` both return NULL, so SQL cannot independently establish the Dashboard's effective Data API exposed-schema list.
- Test role privileges: `anon` has no USAGE on schema `private`; `authenticated` **does** have USAGE; `service_role` does not. This makes the Dashboard's Exposed Schemas setting material.
- A catalog-only privilege inventory found **211 private-schema routines executable by authenticated and 0 executable by anon**; 199 of the 211 are SECURITY DEFINER. This includes Manager-import staging/review routines. Their authenticated EXECUTE grants are used by existing invoker wrappers and must not be revoked blindly.
- If `private` is excluded from PostgREST Exposed Schemas, direct RPC exposure is blocked at the API schema boundary. If `private` is exposed, authenticated callers may be able to invoke many internal SECURITY DEFINER routines directly; this requires immediate review before any release.
- **Action gate:** independently verify that `private` is absent from Test and Production Dashboard → Settings → API → Data API → Exposed schemas, and that it is absent from Extra Search Path. User previously reported it unchecked, but this remains owner-reported, not independently evidenced. No grants, function ACLs, schema settings, or migration rows were changed.
- Do not revoke authenticated EXECUTE or change schema USAGE without a complete wrapper dependency analysis and a separate approved migration. Production remains untouched.


### Private Manager-import routine source review
- Read the live definitions of the seven Test private Manager-import routines (staging, listing, review, purchase-batch preparation, and the generic-sales posting guard). This was a catalog read only; no function was invoked.
- The CSV staging functions require `auth.uid()`, branch-scoped `settings.manage`, validate batch metadata/row payload, enforce batch-to-branch association, and make repeated chunks idempotent/conflict-checked.
- The review/list routines require authentication, branch-scoped company-settings permission, and restrict batch visibility to `imported_by=auth.uid()`.
- The purchase-batch preparation routine requires branch-scoped `purchases.create` or `purchases.manage`, checks source lines/quantities/costs/warehouse consistency, and explicitly returns `posted: 0` and `stock_movements_created: 0`; it does update draft preparation metadata and therefore must not be invoked during the current hold.
- These checks are useful defense-in-depth but do not replace the PostgREST exposed-schema boundary. Do not execute staging/preparation functions or alter their ACLs until the owner lifts the import hold and private-schema exposure is independently confirmed.


## Migration ledger live refresh — 2026-12-21

A fresh read-only comparison reports Test 444 ledger rows / 429 distinct names / 11 duplicate-name groups and Production 454 rows / 451 distinct names / 3 duplicate-name groups. Test's additional duplicate group is `purchase_invoice_companion_settlement_parity` (versions `20261221055158` and `20261221055230`), while current main has one source migration. `manager_manufacturing_cost_component_review` exists in both ledgers at different versions (Test `20261221085623`, Production `20261221093637`); its source is review/staging integrity work and does not post costs or clear invoices. Test-only `exclude_mgr_purchase_companion_from_manual_pool` remains unapplied to Production and must not be synced without separate accounting approval. R1 remains OPEN; duplicate history/effects need per-group evidence. No migration ledger or database writes were performed.


## User-management security verification refresh — 2026-12-21

Read-only checks on Supabase Test (`zscquwqjcjdzswbwzvsc`):
- Deployed `admin-create-user` Edge Function is ACTIVE, version 10, `verify_jwt=true`; its deployed `index.ts` is byte-for-byte identical to `main` (19,649 characters). No redeployment was needed.
- Three Auth users currently exist. One is an active Super Admin with `users.manage`, one is an active Admin with `users.manage`, both assigned only to active branch `MAIN`; the third active profile has no role and no branch access. No role or branch assignments were changed.
- Authenticated has SELECT on the user/role access tables but does not have INSERT on `user_roles`, `user_branch_access`, or `user_module_access`. This confirms the browser-side direct-write grants are closed at the table privilege layer.
- Existing Admin role currently has 36 permissions, including `users.manage`; Super Admin has 44. The existing Admin has one branch scope (MAIN). Super Admin has explicit write overrides for 15 modules, including users.
- Static security-contract script on main covers direct-write restrictions, Super Admin protection, self-edit prevention, complete branch scope, permission/module ceilings, inherit semantics, snapshot read error handling, rollback error detection, and Auth cleanup checks.

Runtime limitations: this session has no Supabase Edge Function invoke/HTTP action and the connected Browser read failed because the selected browser context was unavailable. No user password, session token, or Auth service secret is available through authorized tools. Therefore actual authenticated positive/negative requests, update rollback injection, and create/delete cleanup were NOT executed. Do not create an Auth user through direct SQL or assign the currently unassigned profile as a shortcut. Keep user-management runtime gate PARTIAL until the deployed function is exercised through the app with a disposable Test identity/session or an authorized invocation path. No Auth users, profiles, roles, branches, or access rows were changed.

## متابعة مراجعة تكرارات Migration — 2026-12-21 (قراءة مصدرية)

- تمت مراجعة ملفات المصدر الحالية الخاصة بتكرارات فواتير الشراء على main:
  - 20261220130000_purchase_invoice_display.sql: النسخة الأساسية لحساب إجمالي فاتورة الشراء وتكاليف قيود Manager المصاحبة.
  - 20261220130200_purchase_invoice_display_tax_and_clamp.sql: تضيف ضريبة الفاتورة إلى الإجمالي وتمنع الإجمالي الأساسي السالب.
  - 20261220130700_purchase_invoice_display_refund_parity.sql: تجعل الرصيد المتبقي متسقاً مع outstanding_amount المحسوب من settlement RPC، مع إبقاء تكاليف القيود المصاحبة كتعديل منفصل.
  - 20261220130100_purchase_invoice_register_display.sql: تضيف ملخص الصفحة ومجاميع المقبوض/المرتجع/المتبقي وكميات البنود.
  - 20261220130800_purchase_invoice_register_cost_filter_parity.sql: تضيف دالة تكلفة إضافية وتعيد تعريف invoice_register ليدخل تأثير التكلفة في العرض والفرز/التصفية.
- هذا يثبت وجود تطور وظيفي متعمد في مصدر main، ولا يثبت أن كل واحدة من نسخ ledger الأربع لكل اسم تمثل هذه الملفات واحداً بواحد؛ لا تتوفر حتى الآن الأجسام التاريخية التي نفذتها كل عملية apply أو ربط موثوق بين version وملف SQL.
- بالنسبة إلى enforce_positive_one_sided_journal_lines: مصدر main هو migration idempotent يتحقق من وجود constraint مكافئ قبل الإضافة؛ وسجل التدقيق السابق يثبت أن إعادة التطبيق الثانية لم تحدث تغييراً في schema. لا تحذف أي صف ledger.
- بالنسبة إلى revoke_public_execute_from_draft_mutation_impls: ملف المصدر يسحب EXECUTE من PUBLIC عن دالتين داخليتين محددتين فقط. التكرار في ledger لا يثبت أن كل تطبيق كان مطابقاً؛ يلزم historical body/effect evidence قبل أي repair.
- تم إبقاء R1 مفتوحاً: لا يزال يلزم استرداد SQL المنفذ تاريخياً لكل نسخة ledger أو تصنيفها صراحةً كـ duplicate/no-op مدعوم بدليل التنفيذ. لم يتم تعديل قاعدة بيانات أو تطبيق/إصلاح/حذف أي Migration.

## متابعة أسماء Migration الخاصة ببيانات/بيئات مختلفة — 2026-12-21

- راجعت مصدر تكراري Production إضافيين:
  - fix_custom_field_value_validation: ملف المصدر الحالي يعيد تعريف private.save_custom_field_values_impl، ويتحقق من صلاحية المنفذ، وتكرار field IDs، وانتماء الحقول للمنظمة/نوع الكيان، والقيم المطلوبة؛ إعادة تعريف الدالة نفسها لا تثبت أن كل نسخة ledger تاريخية مطابقة لهذا الجسم.
  - manager_purchase_missing_quantity_hold: ملف المصدر الحالي يعيد تعريف private.import_manager_purchase_invoice_drafts ويوقف الفاتورة كاملة في staging إذا غابت كمية أي بند، ولا ينشئ قيداً أو حركة مخزون أو تخصيصات. لا يجوز إعادة تشغيله أثناء Manager import hold؛ النسختان في Production تحتاجان ربطاً تاريخياً بالأجسام التي نُفذت.
- اسم Test-only coa_posting_guards_reviewed_test ليس ملف Migration مستقلًا على main؛ هو اسم تطبيق Test موثق لملف المصدر coa_posting_guards. فحص Production الحي أكد الحسابين 1100 و1110 allow_posting=false ولا توجد لهما journal_lines. استعلام Test أعاد صفوفاً فارغة بسبب قاعدة Test المنظفة، لذلك لا أستنتج من ذلك حالة الحسابين في Test ولا أعيد تطبيق التغيير.
- اسما Production-only qa_foundation_reconciliation وqa_foundation_integrity_alignment لا يزالان بلا SQL مصدر مستعاد أو أثر محدد؛ يبقيان unrecovered ولا يجوز استنتاج أثرهما من الاسم.
- link_subcontract_sheet_invoices موجود في سجلات البيئتين باسم/version مختلف، لكن لا يوجد ملف مصدر حالي محدد له في خريطة المصدر؛ لا يمكن إغلاقه بمجرد التطابق الدلالي للاسم.
- لا توجد تغييرات على البيانات أو migrations. جميع استعلامات هذه المتابعة SELECT فقط؛ لا يزال R1 مفتوحاً.

## تصحيح حالة PR #51 والنسخ الاحتياطي — تحقق حي 2026-12-21

- تصحيحاً لأي بند أقدم في الوثائق يذكر أن PR #51 ما زال مفتوحاً: GitHub يؤكد أن PR #51 مغلق ومُدمج في 2026-12-20T05:46:13Z بالالتزام 16736094e050245daff17175497e457cf3594395، ورسالة الدمج تسجل أنه PR معتمد. مقارنة الالتزامات تؤكد أن main الحالي يتضمن merge commit (head أحدث منه بـ665 commit ولا يتأخر عنه). لا تُعامل PR #51 كعمل مفتوح.
- التغيير يخص إرسال المرحلة الأولى من أمر التعهيد دون مخزن شركة، مع استمرار طلب المخزن للمراحل التالية. سجل الدمج يوثق نجاح CI وPreview build وقت الدمج. هذا لا يثبت وحده أن Production Worker الحالي يخدم النسخة ذاتها؛ يلزم فحص إصدار Cloudflare المنشور قبل أي ادعاء بذلك.
- تصحيحاً لبند Backup قديم يقول إن إعداد النسخ غير مثبت أو أن أسرار GitHub غير معروفة: docs/BACKUP_RUNBOOK.md على main يوثق بالفعل Production backup run 50757583871 بتاريخ 2026-12-21، مع تحقق remote SHA-256/الحجم وpg_restore --list واستعادة كاملة على PostgreSQL معزول وفحوص 103 public tables و2 organizations. لذلك Backup/Restore Drill **منجز ومثبت بتاريخ ذلك التشغيل**؛ يلزم استمرار مراقبة التشغيلات اليومية ولا يُستنتج نجاح مستقبلي.
- .github/workflows/backup.yml الحالي على main هو Database Backup (Production)، مجدول يومياً 02:17 UTC، ويحتوي أيضاً workflow_dispatch؛ ويستخدم RETAIN_DAYS الافتراضي 30 ويحذف النسخ الأقدم. لا حاجة لإعادة تشغيله الآن، ولا تغيّر سياسة الاحتفاظ أو الأسرار.
- راجعت scripts/backup-db.mjs وscripts/check-backup-db.mjs وdocs/BACKUP_RUNBOOK.md. فحوص المصدر تشمل مطابقة مشروع Supabase المحدد، رفض host spoofing/المشروع الخطأ، التحقق من إعداد المنطقة والاحتفاظ، فحص pg_restore، manifest SHA-256 والحجم، وremote size check. لا يظهر من هذه المراجعة ما يبرر تعديل الكود أو إعادة تشغيل backup.
- CI للتوثيق الحالي commit 8fe6d643f2d934ca287a1713ae3ea41f0f0fc60b: edge-functions وbuild نجحا؛ db-invariants كان لا يزال جارياً عند آخر فحص. لا تسجل CI كاملة PASS قبل terminal success.
- لم يتم تشغيل backup أو تغيير retention، ولم يتم تعديل Worker أو Production DB أو أي بيانات أعمال في هذه المتابعة.

## تحقق Cloudflare الفعلي من إصدارات Production وPreview — 2026-12-21

- فحص Cloudflare API للقراءة فقط أكد أن Production Worker `ms-factory-erp` يوجّه 100% من الحركة إلى Deployment `02071618-610a-4993-9999-c96a289f0c05`، Worker version **363** (`0c1b19e6-7dfc-4d58-9dcb-46732cc9a997`)، المنشور في `2026-12-21T09:41:19Z`. وصف النشر: `Deploy approved Manager manufacturing cost review UI after Production migration and green CI 50766424922`.
- آخر Production build ظاهر في Cloudflare هو build `feeaceab-d882-44b9-a172-9aa15beb65f9` بنتيجة SUCCESS، لفرع main والالتزام `ac55ebbcab63d01f8d3ff37e115195d7c2b6bcf6`، مع اكتمال `check:all` و`test:db` و`npm run build` في سجل البناء. Worker version 363 أُنشئ في نفس نافذة انتهاء هذا البناء ثم نُشر لاحقاً؛ لا أستنتج أن أي commit أحدث من ac55 موجود في Production.
- إعداد Production Workers Build الحالي يوقف النشر التلقائي من main عبر `branch=__disabled_until_production_schema_approval__`، كما أن `previews_enabled=false`. هذا حاجز مهم؛ لا تعدّل الإعداد أو تفعّل النشر التلقائي دون قرار مستقل. تغييرات main اللاحقة لا تنتقل إلى Production تلقائياً وفق الإعداد الحالي.
- Preview Worker `ms-factory-erp-dev` يوجّه 100% إلى Deployment `d498d4a9-2fdc-4a01-b85b-a1d986c94855`، version `0511c583-bfa2-47ad-a3dc-9e9557e870ec`، من build ناجح للالتزام `375bfcd9b9c35a5fa7a9eb9040ffab9198bb80f8` في `2026-12-21T13:08–13:09Z`، باستخدام Supabase Test URL.
- لا يوجد في هذا الفحص نشر أو تعديل أو تغيير traffic؛ كل عمليات Cloudflare كانت GET فقط. يلزم اختبار UI تفاعلي قبل اعتماد Preview، كما يلزم قرار نشر منفصل لأي نسخة Production جديدة.

## حالة CI بعد تحديثات التوثيق — 2026-12-21

- آخر تشغيل مرتبط بمتابعة هذا التوثيق هو GitHub Actions run `50821774949` (#3236) على commit `8fe6d643f2d934ca287a1713ae3ea41f0f0fc60b`. وظيفتا `edge-functions` و`build` نجحتا، لكن `db-invariants` انتهت `cancelled` أثناء خطوة `npm run test:db`؛ لذلك التشغيل **ليس PASS كاملاً**.
- لا توجد workflow run ظاهرة مرتبطة بآخر commit توثيقي `1709859d68f1eebeb77055f4039fdab8645d4ca9` عند آخر استعلام. لا تسجل CI كاملة ناجحة على هذا الرأس. آخر CI كامل ناجح مؤكد يظل run `50807533762` للالتزام البرمجي `375bfcd9b9c35a5fa7a9eb9040ffab9198bb80f8`.
- تحديثات التوثيق الأخيرة لا تغيّر ملفات التطبيق أو migrations أو إعدادات النشر. لم أعد تشغيل workflow يدوياً لعدم توفر إجراء dispatch مصرح به في أدوات GitHub الحالية.


## متابعة استمرارية التنفيذ — تحقق CI واسترداد بعض مصادر التكرارات — 2026-12-21

- تم التحقق مجدداً من رأس `main`: `bc601354741d22a7ac7b2c689f70826407550f75`.
- اكتمل CI Run `50822410360` على هذا الرأس بنتيجة **success** لجميع الوظائف الثلاث:
  - `build`: contract suite، purchase companion settlement/FIFO regression، dependency security audit، typecheck/build، ورفع build artifact — PASS.
  - `db-invariants`: تأكيد عدم وجود Production Supabase URL في بيئة الاختبار ثم accounting + RLS invariants — PASS.
  - `edge-functions`: Deno typecheck — PASS.
- هذا يصحح حالة CI السابقة: تشغيل `50821774949` كان ملغى في db-invariants، لكن التشغيل الأحدث على رأس main الحالي أخضر بالكامل. لا يعني ذلك أن Worker Preview أو Production نُشر من هذا الالتزام.
- قراءة ledger الحية أعادت نفس الأرقام: Test ‏444 rows / 429 distinct / 11 duplicate-name groups؛ Production ‏454 rows / 451 distinct / 3 groups. لم يحدث أي تغيير في ledger أو قاعدة البيانات.
- استرداد مصدرين تاريخيين من شجرة main:
  - Production `fix_custom_field_value_validation`: الملفان `20261207110713_fix_custom_field_value_validation_alias.sql` و`20261207171000_fix_custom_field_value_validation.sql` لهما نفس Git blob SHA `e17d1d625c119df844eae3750177e15c5b9e21ca`، وبالتالي محتواهما متطابق byte-for-byte. هذا يثبت تطابق مصدري الملفين الحاليين، لكنه لا يثبت وحده أن كل من ledger versions `20261207110646` و`20261207114604` نُفذ بهذين الملفين تحديداً؛ يلزم ربط سجل التنفيذ التاريخي.
  - Production `manager_purchase_missing_quantity_hold`: استُعيد المصدر الحالي `20261207190000_manager_purchase_missing_quantity_hold.sql` (16,837 bytes). يوقف استيراد فواتير الشراء عند وجود سطر بلا كمية، ويشترط تطابق كل سطر مع Header واحد. لا يوجد دليل يربط كل من ledger versions `20261207123914` و`20261207133801` بجسم SQL المنفذ، ولا يجوز تشغيل الاستيراد أثناء Import Hold.
- استُعيدت أيضاً ملفات المصدر الحالية:
  - `20261219150332_revoke_public_execute_from_draft_mutation_impls.sql` يسحب PUBLIC EXECUTE من دالتين داخليتين.
  - `20261220026000_revoke_public_execute_from_draft_mutation_impls_acl_fix.sql` يعيد نفس السحب داخل معاملة؛ لا يكفي ذلك لإثبات الجسم التاريخي لكل نسخة ledger أو أثرها الفعلي وقت التنفيذ.
  - `20261220029000_enforce_positive_one_sided_journal_lines.sql` migration idempotent يضيف/يتحقق من constraint القيد أحادي الجانب؛ لا يوجد مبرر لتعديل ledger.
- لم يُعثر في شجرة migrations الحالية على مصدر باسم `link_subcontract_sheet_invoices` أو `qa_foundation_reconciliation`، لذلك لا تزال أجسامهما التاريخية/آثارهما غير مستردة. لا يتم اختلاق migration أو replay أو حذف ledger rows.
- لا تغييرات على Production أو Test DB، ولا عمليات نشر أو استيراد أو حركات محاسبية/مخزنية. جميع عمليات هذه المتابعة كانت قراءة GitHub وقراءة migration ledgers فقط.


## متابعة استمرارية التنفيذ — إغلاق CI وإعادة فحص Supabase وسجل مصادر Migration — 2026-12-21 16:xx UTC+02

- رأس `main` الحالي عند بدء هذه المتابعة هو `91bc8135182afe354d8d783b5f4aa897a640c5cc`.
- اكتمل GitHub Actions run `50826856638` على هذا الرأس بنتيجة `success`، والوظائف الثلاث كلها PASS:
  - `build`: complete application contract suite، purchase companion settlement/FIFO regression، dependency security audit، typecheck/build، ورفع build artifact.
  - `db-invariants`: التحقق من عزل Test عن Production ثم accounting + RLS invariants.
  - `edge-functions`: Deno typecheck.
- هذا هو أحدث CI أخضر مؤكد حتى وقت التحديث، ويصحح أي إشارة سابقة إلى أن db-invariants لا تزال ملغاة/قيد التنفيذ. نجاح CI لا يثبت نشر هذا commit على Preview أو Production.
- فحص Supabase الحي أكد أن Test `zscquwqjcjdzswbwzvsc` وProduction `kgnucuzqiauufyiageez` كلاهما `ACTIVE_HEALTHY` على PostgreSQL 17.12.
- Security/Performance/Health issues في المشروعين: لا تزال ملاحظة `auth_leaked_password_protection` الوحيدة من نوع warning، وهي مخاطرة مقبولة بقرار المالك السابق. Test يعرض أيضاً جدول الأرشيف `maintenance_archive.test_reset_snapshot` بلا primary key، وهو غير متعلق بجداول التشغيل. ظهرت ملاحظات معلوماتية بأن جداول `private.manager_import_*` عليها RLS دون سياسات؛ لا تُعد هذه مشكلة وصول بذاتها طالما ظل schema غير مكشوف وبدون grants مناسبة، وتبقى بوابة R3 قائمة حتى التحقق من Exposed Schemas في Dashboard. لا تحذف unused indexes تلقائياً؛ تقارير الاستخدام في بيئة Test/قاعدة حديثة لا تكفي لتبرير حذفها.
- أُعيد حساب migration ledger مباشرة: Test = 444 rows / 429 distinct names / 11 duplicate-name groups؛ Production = 454 rows / 451 distinct names / 3 groups. لا توجد تغييرات ledger.
- تعميق تتبع التاريخ عبر GitHub:
  - مصدر `fix_custom_field_value_validation` الحالي دخل المستودع في commit `f47b73c` ثم أضيف alias في `18b5120`، واستُعيد alias ضمن commit `299c4e4`. الملفان الحاليان لهما blob SHA واحد؛ هذا دليل تطابق source files لا دليل قاطع على أجسام SQL المنفذة في ledger التاريخي.
  - مصدر `manager_purchase_missing_quantity_hold` دخل المستودع في merge commit `92cef52` (PR #8). المصدر الحالي معروف، لكن لا توجد في سجل migration المتاح بيانات SQL body أو execution log تربط كل نسخة تاريخية به.
  - مصدرَي `revoke_public_execute_from_draft_mutation_impls` و`enforce_positive_one_sided_journal_lines` لهما commits مصدرية محددة؛ لا يثبت ذلك وحده أن ledger duplicates التاريخية نُفذت بأجسام مطابقة.
  - بحث GitHub في تاريخ commits لم يعثر على commits باسم `link_subcontract_sheet_invoices` أو `qa_foundation_reconciliation` أو `qa_foundation_integrity_alignment` أو `discharge_rework_materials`. تظل هذه الأجسام التاريخية/الآثار غير مستردة من المصادر المتاحة.
- R1 لا يزال مفتوحاً؛ لا replay أو حذف أو تعديل ledger rows. R3 لا يزال مفتوحاً حتى إثبات إعداد Data API Exposed Schemas وExtra Search Path من Dashboard.
- لا توجد تغييرات على بيانات أو schema أو privileges في أي من قواعد البيانات، ولا نشر Workers، ولا تشغيل استيراد Manager، ولا قيود أو حركات مالية/مخزنية.


## فحص ملفات تصدير Manager المرفوعة — تحضير فقط دون استيراد — 2026-12-21

- تم فحص بنية `Manager-API2-Exports.zip` فقط للتحقق من سلامة الحزمة وعدد السجلات، دون نسخ بيانات أعمال إلى قاعدة البيانات أو تعديلها.
- الحزمة تحتوي على 43 ملف JSON مطابقاً لـ43 مدخلاً في `export-manifest-20261206-192147.json`. كل الملفات موجودة وصالحة JSON، ولكل ملف حقل بيانات واحد من نوع array، وعدد عناصره يطابق `records` في manifest، كما يطابق `totalRecords`/ `expectedRecords`. الإجمالي 2,364 سجل عبر 23 endpoint غير فارغ؛ 20 endpoint سجلها صفر وفق manifest (لا تعتبر أخطاء تصدير).
- ملفات Excel المرفوعة تطابق عدد تفاصيل السجلات المعلن في الحزمة:
  - `Sales-Details-New.xlsx`: ‏218 صف بيانات، مقابل 218 sales invoice lines.
  - `Items Details.xlsx`: ‏71 صف بيانات، مقابل 71 inventory items.
  - `Pur_ Item_Details.xlsx`: ‏203 صف بيانات، مقابل 203 purchase invoice lines.
- هذه المطابقة تثبت اتساق أعداد الصفوف فقط، ولا تثبت اكتمال العلاقات أو صحة الأرصدة أو حداثة البيانات. تاريخ الحزمة 2026-12-06، لذا لا تُعامل كنسخة حية أو أحدث تصدير حتى تاريخ المراجعة.
- محتويات ZIP هي API2 JSON exports وmanifest؛ لا يحتوي على ملف Manager بصيغة `.manager`. لا تُستأنف عملية الاستيراد من هذه الحزمة أو ملفات Excel، لأن قرار المالك السابق بتأجيل الاستيراد لحين رفع ملف `.manager` الكامل وإذن الاستئناف ما زال سارياً.
- لم تُعرض قيم أو بيانات شخصية/مالية في هذا الفحص، ولم تُنفذ أي كتابة أو استيراد أو تعديل على Test أو Production.


## Continuation update — 2026-12-21

### Repository and CI

- Current `main` before this continuity note: `5573b3a8f5039ae1e441b99c685ee5594942b44f`.
- CI run `50833276833` for that commit completed **SUCCESS**: `build`, `db-invariants`, and `edge-functions` all passed.
- The source tree now contains the Test-only forward migration `20261221151501_hold_manager_purchase_invoice_missing_quantities_preserve_refs.sql`, the self-contained rollback-only SQL gate, and static checks that reject any return to quantity inference.
- Removed the two unrecorded stale duplicate migration files `20261207190000_manager_purchase_missing_quantity_hold.sql` and `20261207191500_manager_purchase_import_review_wording.sql`; both were exact copies of older SQL bodies already represented by earlier ledger versions and could have overwritten the later missing-quantity guard.
- `docs/MIGRATION_LEDGER_MAP.csv` includes the new Test-only version.

### Migration reconciliation

- R1 historical SQL-body recovery is complete: Test has 445/445 rows with SQL bodies; Production has 451/454. The three Production rows without bodies were recovered from matching main source files and their live effects verified. No rollback bodies are stored in either ledger.
- All duplicate-name groups were retrieved and classified in `docs/MIGRATION_LEDGER_RECONCILIATION.md`. No ledger row was deleted, repaired, or replayed.
- The separate Test/Production functional differences and missing Test `created_at` columns remain parity gates; they are not permission to sync accounting behavior to Production.

### Manager purchase import safety

- Live function inspection showed the actual importer in both environments had a `v_qty := 1` fallback despite the historical Production ledger containing a missing-quantity hold migration.
- Migration `20261221151501` is applied to **Test only**. It preserves Manager invoice references and the restricted subcontractor manufacturing-cost mapping, while holding an entire invoice in staging if any source line lacks quantity. No quantity is inferred.
- The synthetic SQL gate passed on Test and rolled back. Post-test verification found zero remaining QA parties, products, batches or documents.
- Production importer remains unsafe until the same forward migration is explicitly approved and applied. No Production import or data mutation was performed.
- The existing Production `.manager` batch record has 1,379 source-row metadata and 996 groups, but no stored payload and no rows in the API2 source-row table; it already has mappings to posted purchase/sales documents. It is not a reusable import source. Reconcile the existing mappings before any further import.

### Security, settlement and advisor status

- Both Test and Production now expose the settlement RPC wrappers as `SECURITY INVOKER`; `invoice_settlement_status` is `security_invoker=true` and `security_barrier=true`.
- `dashboard_invoice_outstanding`, `invoice_settlement_for_branch`, and `private.invoice_manual_settlement_pool` explicitly filter/partition by branch. The private FIFO helper is SECURITY DEFINER with an empty search_path; authenticated can execute it, anon and service_role cannot.
- Latest Supabase Security Advisor: zero Critical findings. Remaining results are the owner-accepted `auth_leaked_password_protection` warning and informational private-schema tables without RLS policies. Performance Advisor no longer reports unindexed foreign keys; remaining items are unused-index information (170 Production / 289 Test) and the Test-only archive table without a primary key. No indexes or auth settings were changed.
- R3 remains open because the actual Dashboard Data API Exposed Schemas / Extra Search Path settings have not been independently verified. Authenticated has USAGE on `private`; 211 private functions are executable by authenticated. Do not change grants or expose the schema without Dashboard evidence and a reviewed plan.
- Eight normalized function definitions still differ between Test and Production, including settlement, dashboard outstanding, purchase additional cost/display and draft-journal functions. Two Test columns (`public.journals.created_at`, `public.stock_movements.created_at`) remain absent. No accounting parity migration was applied to Production.

### Runtime and release gates

- Browser connector still cannot read the connected browser context; it offers no click/type/DevTools interaction. UI UAT and live debugging therefore remain incomplete.
- Supabase Edge Function invocation is unavailable through the connected tools; User Management positive/negative runtime tests and rollback injection remain unrun.
- Production Worker remains v363 and Preview Worker remains v282 (previously verified deployments); no Worker deploy, traffic change, Production DB change, or Production schema change was made in this continuation.
- Open GitHub issues #27–#31 remain tracked: dispatch-material E2E, settlement UI E2E/parity, FIFO/GL reconciliation, R3/advisor closure, and MGR-PO-27/28 physical receipt reconciliation.
- The only immediate approval gate raised by this continuation is applying `20261221151501_hold_manager_purchase_invoice_missing_quantities_preserve_refs.sql` to Production. It changes only the importer function: whole-invoice staging hold on any missing source quantity, exact source-reference preservation, and no quantity default. It does not import data, post invoices, create journals or create stock movements. Do not apply until the owner explicitly approves.


## تحديث محاسبي حي — Production — 2026-12-21

- أُعيد احتساب GL/FIFO مباشرة: 1300 = 197,339.37 مقابل FIFO خامات 197,410.02 (فرق -70.65)؛ 1320 = 264,191.45 مقابل FIFO تام 231,309.66 (فرق +32,881.79)؛ 1310 WIP = 33,326.41.
- تم تفكيك 1310 حسب رقم أمر التشغيل. MGR-PO-26 يمثل 30,102.4080 (مواد 29,877.408 + شحن 225، وما زال in_progress/مستلم صفر/بلا إيصال). MGR-PO-15 يمثل 1,676.4468 بعد إيصال 96 قطعة في 2025 ثم إضافة تكاليف فاتورة 77 في 2026 (1,600 تشغيل خارجي +100 شحن؛ وقيد خصم 23.55 يعود إلى فاتورة 26 لا فاتورة 77. ملفات API2 و`Pur_ Item_Details.xlsx` تعرض المرجع 77 بإجمالي 1,700 دون سطر خصم، وملاحظة المالك السابقة عن خصم 128 لم تتأكد من هذه الأدلة)، والمنتج المرتبط رصيده صفر. MGR-PO-22 يمثل 1,600؛ أمره مكتمل ومستلم 34 في سجل الأمر لكن لا يوجد subcontract_job_receipts. يوجد بدلاً من ذلك قيد جرد `JV-STOCK-MGR-PO-22` بتاريخ 2026-12-11 لزيادة 34 قطعة من صفر بقيمة 1,600، دون ربط بحركة إيصال مقاول؛ والمنتج الناتج رصيده صفر.
- توجد بقايا خصومات/تقريب في أوامر مكتملة أخرى بصافي يقارب -52.45، وقيد تقريب غير منسوب يقارب +0.03. لا تُسوّى تلقائياً.
- هذا يصحح الاستنتاج السابق: 30,102.41 هو مكون MGR-PO-26 فقط، وليس كامل WIP. يوجد 3,276.45 تقريباً في أوامر مكتملة/مستنفدة يحتاج قراراً محاسبياً بشأن COGS/expense أو المعالجة الأخرى.
- MGR-PO-27: planned 312 / received 0 / no receipts, costs or material rows. MGR-PO-28: planned 360 / received 0 / no receipts, costs or material rows. ملف API2 المرفوع يحوي 28 production orders، لكن production-order-costs وgoods-receipts وgoods-receipt-lines كلها صفر؛ معاملات الأصناف الأربعة أرصدة افتتاحية فقط. ملف الأصناف يعرض Tommy 374 وArmani 320 وLacoste 481، لكنه لا يثبت استلام 27/28. لا تُنشأ إيصالات دون مستند فعلي.
- لا journal/reclass/FIFO rebuild/receipt/stock movement نُفذ في هذه المراجعة. يلزم اعتماد محاسبي منفصل لتصنيف WIP المتبقي، وتأكيد استلام فعلي لـ27/28.


## تأكيد تسلسل الحركات ونشر إصلاح مراحل التعهيد — 2026-12-21

- تأكد من حركات Production أن MGR-PO-15 استلم 96 قطعة ثم باع 96 قطعة بالكامل قبل إضافة تكاليف التشغيل الخارجي/الشحن في 2026؛ لذلك رصيد WIP 1,676.4468 يخص بضاعة مستنفدة.
- MGR-PO-22: استلام سابق 348 قطعة من أمر آخر، مبيعات 382 قطعة، ثم جرد +34 في 2026-12-11 لإغلاق عجز 34؛ صافي المخزون الحالي صفر. حركة الجرد غير مرتبطة بإيصال مقاول أو بأمر التشغيل، وتكلفة PO-22 البالغة 1,600 ما زالت في 1310 بعد بيع آخر 34 قطعة. هذا يحتاج قرار COGS/expense محاسبياً، ولا يُعالج تلقائياً.
- بالنسبة إلى Issue #27: ملف `src/modules/production/ProductionStagesPage.tsx` مطابق حرفياً بين `main` ونسخة Production المبنية من `ac55ebbcab63d01f8d3ff37e115195d7c2b6bcf6` ونسخة Preview المبنية من `375bfcd9b9c35a5fa7a9eb9040ffab9198bb80f8` (51,645 حرفاً لكل نسخة). كما أن دوال dispatch الخاصة بالتعهيد موجودة متطابقة في Test وProduction؛ تسمح بـNULL للمخزن في المرحلة الخارجية الأولى فقط، وتشترط مخزناً نشطاً من نفس الفرع للمراحل اللاحقة. لذلك إصلاح الكود/قاعدة البيانات منشور بالفعل في Worker v363 وPreview v282؛ المتبقي هو اختبار UI/E2E تفاعلي، والمتصفح المتصل ما زال غير متاح.
- CI run `50835948663` للالتزام الذي وثّق تحديث WIP اكتمل بنجاح في الوظائف الثلاث: build وdb-invariants وedge-functions.


## تحديث حالة Preview وقرائن PO-27/28 — 2026-12-21

- Cloudflare live API: Production Worker v363 ما زال على 100% من deployment `02071618-610a-4993-9999-c96a289f0c05`. Preview Worker أصبح v285 على 100% من deployment `5118a9d2-a838-47b5-a915-9326ffb9c141` المنشور عبر Wrangler بتاريخ 15:23:02Z، وهو أحدث من v282. Metadata لا تحتوي Git commit SHA؛ لذلك لا يمكن إثبات SHA المصدر لـv285. لم ينفذ هذا المساعد أي نشر.
- PO-27: صنف Armani لا توجد له حركات مخزون. PO-28: صنف Tommy لديه 564 داخل و550 خارج على مستوى الصنف، لكن لا حركة مرتبطة بـPO-28. إيصال الـ360 بتاريخ 2026-11-04 مرتبط بـMGR-PO-25 وملاحظته تنص على ref25، وليس PO-28. لا تُنسب حركات الصنف العامة إلى أمر بعينه.
- ملف API2 ZIP يحوي 28 سجل أمر إنتاج لكنه لا يتضمن النصين `MGR-PO-27` أو `MGR-PO-28`؛ كما أن مصفوفات تكاليف الإنتاج وإيصالات الاستلام وخطوط الإيصالات فارغة. لا توجد مستندات فعلية مرفوعة تثبت استلام 27/28.
- إعادة محاولة قراءة المتصفح المتصل فشلت لأن الاتصال يحتاج سياق المتصفح الأصلي؛ لم يتم فتح صفحات أو تنفيذ نقر/كتابة أو اختبار واجهة. اختبار UI/E2E ما زال محجوباً إلى أن يُفتح ChatGPT في Chrome مع الإضافة المتصلة وبنفس المحادثة.
- CI run `50837405655` للالتزام السابق `a89438d1adff0247c1b16c7731f1831dca1e0752` اكتمل بنجاح: build وdb-invariants وedge-functions.

## تطبيق حماية كميات فواتير Manager على Production — 2026-12-21

- وافق المالك صراحةً على تطبيق migration `20261221151501_hold_manager_purchase_invoice_missing_quantities_preserve_refs.sql` على Production.
- قبل التنفيذ: مشروع Production `kgnucuzqiauufyiageez` كان `ACTIVE_HEALTHY`، والـmigration غير موجودة في ledger.
- مصدر SQL جرى جلبه مباشرة من `main`، Git blob SHA `e3bd801796deac3d82bdb489fe8418e3e311b355`، بطول 18,010 حرفاً. طُبق عبر Supabase migration API وكانت النتيجة `success: true`.
- تحقق ما بعد التطبيق:
  - Production ledger يحتوي `20261221161315 hold_manager_purchase_invoice_missing_quantities_preserve_refs`.
  - تعريف `private.import_manager_purchase_invoice_drafts(uuid,uuid)` يحجز الفاتورة كاملة عند وجود كمية ناقصة؛ لا يحتوي fallback القديم `v_qty:=1`؛ ويحتفظ برسالة صريحة بأن الكمية لم تُستنتج.
  - صلاحيات التنفيذ: anon=false، authenticated=false، service_role=true؛ لم تُفتح صلاحية RPC للمستخدمين.
  - مشروع Production ما زال `ACTIVE_HEALTHY`.
  - Supabase issue scan اكتمل لكل الفئات؛ التحذير الوحيد هو leaked-password protection disabled، وهو مستثنى بقرار المالك السابق.
- لم تُشغّل أي عملية استيراد، ولم تُنشأ فواتير أو قيود أو حركات مخزون أو تخصيصات. التغيير DDL على دالة الاستيراد فقط، مع إبقاء Import Hold سارياً.


## Live verification refresh — 2026-12-21 18:xx +02

- Latest main: `8f440d69a4cdaad69db5a8aa3beff33969fe3e29`.
- CI run `50843288299` for this exact HEAD completed successfully: `build`, `db-invariants`, and `edge-functions` all PASS.
- The previously approved importer-safety migration is now applied in **both Test and Production**:
  - Test ledger: `20261221151501`.
  - Production ledger: `20261221161315`.
  - Live function in both projects has whole-invoice missing-quantity hold and per-invoice notes; the `v_qty := 1` fallback is absent.
  - EXECUTE remains denied to anon and authenticated; no privilege broadening occurred.
  - Both Supabase projects report `ACTIVE_HEALTHY`.
- No import was run. No documents, journals, allocations, stock movements, or inventory valuation rows were created by this deployment. The Manager import hold remains in effect.
- Latest Advisors (18:xx +02):
  - Test Security: 5 INFO private import tables with RLS/no policies; 1 WARN leaked-password protection disabled.
  - Production Security: same 5 INFO + 1 WARN; no Critical settlement-view finding and no seven SECURITY DEFINER warnings remain.
  - Test Performance: 1 INFO archive table without PK + 289 unused-index INFO.
  - Production Performance: 169 unused-index INFO; no FK-index warning.
  - No broad RLS policies, unused-index drops, or Auth policy changes were made.
- GitHub issues #27, #28 and #30 received evidence-based status comments. #27/#28 remain open for UI E2E; #30 remains open for Dashboard/API exposure verification and owner policy decisions.
- Earlier sentence in this file saying the immediate approval gate was applying the importer migration is superseded: that approval was granted and the migration was applied successfully. The remaining gates are import source/reconciliation, browser E2E, R3 Dashboard evidence, and accounting decisions.


## Final parity checks for the importer guard and live Workers — 2026-12-21 18:xx +02

- Re-read the active importer definition in both databases after the Production deployment. The MD5 of pg_get_functiondef(...) is identical in Test and Production: 820db28c6ce53069385d3dd3be368e57.
- Both environments return: whole-invoice skip enabled; no v_qty := 1; anon EXECUTE=false; authenticated EXECUTE=false; service_role EXECUTE=true.
- Cloudflare API independently confirms:
  - Production ms-factory-erp: deployment 02071618-610a-4993-9999-c96a289f0c05, 100% on Worker version 363.
  - Preview ms-factory-erp-dev: deployment 5118a9d2-a838-47b5-a915-9326ffb9c141, 100% on Worker version 285.
  - Both are Wrangler-uploaded versions; version metadata does not expose a Git commit SHA, so no source SHA is inferred.
- The code HEAD before documentation-only status updates (8f440d69a4cdaad69db5a8aa3beff33969fe3e29) has a fully green CI run 50843288299 across all three jobs. The later commits only append continuity/status documentation; GitHub returned no workflow run for the latest docs-only HEAD.
- Browser connector was retried and again returned: Browser access requires the originating browser context. UI E2E and R3 Dashboard settings remain blocked by lack of a usable originating browser session; no UI actions were claimed.

## 2026-12-22 — Checkpoint: Multi-Agent Orchestration

### الحالة الحالية
- Main Orchestrator + 6 وكلاء فرعيين.
- التفويض عبر محادثات فرعية مستقلة (NeverConfirm + system_message_suffix + Skill objects).
- سكربت التنسيق: `.agents/orchestrator/run_agent.py`.
- التوثيق: `docs/MULTI_AGENT_ORCHESTRATION.md`.

### المكتمل
- اكتشاف البيئة (OpenHands 1.73.1، local).
- تعريفات الوكلاء واكتشافها 6/6.
- سجل المهارات + مصفوفة الإسناد.
- تفويض فردي + 3 مهام متوازية finished.
- مراجعة مستقلة finished (CHANGES REQUIRED).
- فشل موثق (MaxIterations + task confirmation).
- تحقق Git/سلامة (main فقط، لا تغييرات src/migrations/workflows).

### المتبقي
- تثبيت مهارات Claude Code الـ27 (بانتظار الموافقة).
- اختبار المتصفح على التطبيق.
- اختبار كتابة متسلسلة + ملكية ملفات.
- commit/push (بانتظار الموافقة).

### القيود
- `task` tool sub-agent actions blocked by interactive confirmation.
- MaxIterations/context للمهام الواسعة.
- لا worktrees/branches وفق قواعد المشروع.

### الملفات المتغيرة
- `AGENTS.md` (سياسة أولوية المهارات + إشارة للنظام).
- `.agents/agents/*.md` (6).
- `.agents/orchestrator/run_agent.py`.
- `.agents/SKILL_INVENTORY.md` + `.agents/skills-inventory.json`.
- `docs/MULTI_AGENT_ORCHESTRATION.md`.
- ملفات الاستمرارية هذه.

## 2026-12-22 — Checkpoint: Claude Code Skills (27)

### المكتمل
- تثبيت 27 مهارة Claude Code مع ملفات الدعم.
- التحقق عبر `POST /api/skills`: 44 مهارة مشروع، 27/27، لا تكرار.
- تحديث إسناد الوكلاء الستة (6/14/13/13/9/12).
- اختبار runtime: `frontend-engineer` (`9d240026-86c9-432a-ad5c-f82193f43c63`) — `ui-ux-pro-max`، 19 مهارة محمّلة.
- `setup-pr-review` معطّلة.
- commit/push لنظام الوكلاء: `20cdf33` (تم).

### المتبقي
- commit/push لتثبيت المهارات (قيد التنفيذ).
- اختبار المتصفح.
- كتابة متسلسلة + ملكية ملفات.
- تحديث `PROJECT_LOG.md` إن لزم.

### الملفات المتغيرة
- `.agents/skills/` (27 مجلداً جديداً).
- `.agents/agents/*.md` (تحديث skills).
- `.agents/SKILL_INVENTORY.md` + `.agents/skills-inventory.json`.
- `.agents/orchestrator/run_agent.py` (تعطيل setup-pr-review).
- `AGENTS.md`, `docs/MULTI_AGENT_ORCHESTRATION.md`, ملفات الاستمرارية.

## 2026-12-22 — Checkpoint: Browser + Sequential Write + ML

### المكتمل
- Browser smoke: `qa-test-engineer` (`f42880fe-7616-4a23-af64-ded95f923661`) — login page rendered؛ فجوة إتاحة: زر إظهار كلمة المرور بلا label.
- Sequential write: `backend-engineer` (`aafdea6a-3f62-4626-95b1-dd4af1d70b4b`) + `frontend-engineer` (`916e3075-a1e9-4667-ad22-4bbc1ced1c53`)؛ المستودع نظيف.
- Independent review: `794d4d3a-9603-4649-9b2c-c5a4d21f66a7` — APPROVED.
- ML skills assigned to backend؛ runtime `da4f491b-2ce7-48ab-a5d2-8617da2b2525` حمّل 22 مهارة منها ML الثلاث.
- Vite stopped؛ لا عمليات خلفية.

### المتبقي
- مهام قبول ERP الأوسع (Test/Production) خارج نطاق هذه الجولة وتحتاج موافقة منفصلة.
- اختياري: وكيل ML مخصص إذا تضخم سياق backend.

## 2026-12-22 — Checkpoint: User-Level Skills

- 28 skills in `~/.agents/skills`; `load_user_skills=true`.
- Verified 28/28 user-only and in empty project `a92ddec9-f1ec-4f7b-9a9f-6292c0fd49e8`.
- Reproducible installer `.agents/orchestrator/install_user_skills.py`.

## 2026-12-22 — Checkpoint: ERP Skills at User Level

- 5 ERP skills copied to `~/.agents/skills`; total 33.
- Verified 33/33 user-only, no duplicates.
- Installer updated to include all 33.

## 2026-12-25 — Checkpoint: Login, Inventory UI, Production Deploy

- Test login outage fixed: applied `20261224152000_login_rate_limit.sql` and `20261224153000_login_rate_limit_five_cleanup.sql`; `username-login` moved from 503 to 401 for a fake user.
- Production migrations applied with prior successful backup `51717332962`; `login_rate_limits` and its index already existed, so the idempotent migrations only re-asserted functions/grants. Run `51787307368` succeeded; Production fake-user login returns 401.
- Inventory UI: purchase price/total cost columns added to item catalog and inventory balances; table cards and warehouse cards compacted on mobile/tablet.
- Production deployed from `main` at `06a1e29`; run `51787800045`, asset `/assets/index-_Q-0Fexx.js` verified HTTP 200.
- Open: real-user login test, UAT/R8/R10, Test QA cleanup + Storage/Realtime/pg_cron, migration-ledger reconciliation, and a tested Production backup/restore.

## 2026-12-25 — دراسة هندسية شاملة (Reverse Engineering)

- أُنشئ مرجع الدراسة `docs/project-knowledge/` (17 ملفًا)؛ المدخل `PROJECT-MASTER-CONTEXT.md`. اللقطة: `main` @ `26782c8`.
- ما شُغّل فعليًا: `npm ci` ✅ · `npm run typecheck` ✅ · `npm run test:db` ✅ **156/156** (261s) · `npm run check:all` ✅ **74/74** · `npm run build` ✅ (تحذير حجم: `index-*.js` 554.76 kB / gzip 155.62 kB) · CI على HEAD ✅. `deno check` لم يُشغَّل (Deno غير مثبّت في بيئة الجلسة).
- قراءة حية (SELECT فقط) على مشروع التشغيل: 106 جدولًا كلها RLS · 191 سياسة · 256 دالة `public` + 265 `private` · 11 view كلها `security_invoker` · 0 منح `anon` · 0 أعمدة float · 0 قيد غير متوازن · ميزان المراجعة 20,265,230.66 = 20,265,230.66 · مخزون 4,422.03 كمية / 522,718.21 قيمة FIFO · 445 صف سجل هجرات مقابل 491 ملفًا.
- اكتشافات تحتاج قرارًا/موافقة (تفصيلها في `docs/project-knowledge/11-ISSUES-RISKS.md` و`15-OPEN-ITEMS.md`):
  - **SEC-01:** `TEST_DATABASE_URL` و`PRODUCTION_DATABASE_URL` يشيران إلى نفس مشروع الإنتاج (`zscquw…`)، ومشروع Test (`kgnuc…`) غير قابل للاتصال من الجلسة.
  - **ACC-01:** الحسابات `1210` (ضريبة مدخلات) و`2240` (شحن مستحق) و`7350` مطلوبة في الكود وغير موجودة في دليل الحسابات الحيّ ⇒ فشل ترحيل الشحن/الضريبة/سند تكلفة الأمر عند أول استخدام.
  - **MIG-01:** `20261224090000_document_notes_placeholder_guard` غير مطبّق (لا دالة `private.normalize_document_notes` ولا زنادها على `documents`).
  - **ACC-03:** قاعدة «0.01 ⇒ needs_review» الموثقة غير منفّذة (لا عمود ولا علم).
- لم يُغيَّر أي كود أو قاعدة بيانات أو إعداد. التعديلات: ملفات `docs/project-knowledge/` + سطور مرجعية في `docs/EXECUTION-CONTINUITY.md` و`docs/project-context/MASTER_CONTEXT.md`.

## 2026-12-25 — مراجعة تسليم الدورة المحاسبية

- المرجع: `docs/project-knowledge/16-ACCOUNTING-CYCLE-REVIEW.md` (لقطة `main` @ `2ba73dc`). المنهج: أجسام دوال الترحيل من `pg_get_functiondef` الحيّ + مطابقات رياضية + `59/59` اختبار محاسبي.
- **حاجز قبل 2027-01-01:** لا فترة مالية تغطي 2027، و`private.renew_open_financial_periods` لا تُنشئ فترات (تقتصر على تقصير نهاية الفترات) ⇒ كل ترحيل يفشل. **يحتاج موافقة وقرار فترات.**
- **حاجز تشغيلي:** `1210`/`2240`/`7350` مفقودة من دليل الحسابات ويشترطها الكود (ضريبة مدخلات/شحن/هالك تصنيع) ⇒ فشل أول ترحيل يستخدمها.
- **بيانات:** 27 مهمة تعهيد مكتملة بعهدة غير مسوّاة وسجل عهدة فارغ · 11/11 مردود مبيعات (174,280) بلا عكس تكلفة/مخزون · لا فحص رصيد مصدر للخزينة في المسار بدون tenders (0 tender لـ519 سندًا؛ 1110 وصل −130,327 في 2026-12-23).
- المطابقات سليمة: ميزان 20,265,230.66 متوازن · 1200=130,779.00 · 2100=70,703.72 · الفرق 0.01 بين FIFO وGL مفسَّر بكسور عشرية مخزّنة (328 سطرًا).
- لم يُنفَّذ أي إصلاح ولم تُغيَّر بيانات أو إعدادات؛ التعديلات توثيقية.

## 2026-12-25 — تنفيذ إصلاحات مراجعة الدورة المحاسبية (بنود 2–5)

- 4 هجرات جديدة: `20261225100000` (حسابات مرجعية 1210/2240/7350 + زناد المنشآت) · `20261225101000` (حارس سحب على المكشوف في `post_journal_impl`) · `20261225102000` (مردود مبيعات بلا تكلفة يُرفض) · `20261225103000` (إغلاق عهدة التعهيد عند الاستلام النهائي).
- تحقق: `test:db` 160/160 · `check:all` 74/74 · `check:migrations` 495 · `typecheck` نظيف.
- **طُبِّقت الهجرات الأربع على Production** (`zscquw…`) في 2026-12-25 بموافقة المالك: COA 54→57، بلا أي تغيير في القيود/الحركات، ميزان متوازن 20,265,230.66، والحارس مُثبت باختبارين مُرجَعين (رفض سحب على المكشوف + استثناء العكس). §9 من `16-ACCOUNTING-CYCLE-REVIEW.md`.
- **ACC-R01 (فترات 2027) مؤجل بطلب المستخدم** — الفترة الحالية مفتوحة كما هي.
- التفاصيل: `docs/project-knowledge/16-ACCOUNTING-CYCLE-REVIEW.md` §8 و`docs/project-knowledge/15-OPEN-ITEMS.md` §4.2.
