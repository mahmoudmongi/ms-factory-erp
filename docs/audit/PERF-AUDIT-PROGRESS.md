# PERF-AUDIT-PROGRESS — تتبع مراجعة الأداء الشاملة

> يُحدَّث بعد كل مهمة (م_done / جارٍ / التالي + الملفات + آخر قياس).
> المرحلة الأولى: إصلاحات تقرير التعارضات (C1–C7/M1–M7) بالترتيب المنطقي ثم دفع واحد.
> المرحلة الثانية: برومبت المراجعة الشاملة (مراحل 0–5) — بدون دفع، التزامات محلية فقط.

## خط الأساس (2026-12-16)
- `typecheck` ✅ · `check:all` ✅ (60 عقداً) · `test:db` 73/73 ✅ · `build` ✅
- حزمة JS: إجمالي ~1.95MB؛ `index` 487KB، Accounting 127KB، Dashboard 112KB، Treasury 111KB، PurchaseInvoice 100KB (كلها lazy حسب الشاشة عدا index).
- CSS: styles.css ~81KB + ux-polish.css ~130KB + mobile ~8KB (غير مضغوطة في المصدر).
- QA الحالي صغير: stock_movements 464، journal_lines 2,767، documents 232 — القياسات الحية عند 10×/100× في المرحلة الثانية (PGlite مُولّد).

## خريطة الملفات الكبيرة
| الملف | ملاحظة |
|---|---|
| src/App.tsx | توجيه يدوي + تبويبات + طبقة اختصارات |
| src/lib/erp.ts | fetchAllRows/fetchRowsInChunks + scope |
| src/lib/queryCache.ts | كاش مفاتيح `${user}:${org}:${branch}:…` |
| src/lib/realtime.ts | قناة واحدة 37 جدولاً + debounce 180ms |
| src/lib/referencePreload.ts | تسخين idle + bootstrap RPC |
| modules/{dashboard,trading,treasury,accounting,products,inventory,production,reports,hr} | الشاشات الكبيرة (75–130KB لكل chunk) |

## بنود تقرير التعارضات — الحالة
| البند | العنوان | الحالة |
|---|---|---|
| C2 | حد 1000 الصامت على مرجعيات أحادية (أصناف/أطراف/مستخدمون) | تم — الدفعة أ: `fetchAllRows` في Trading/ProductionStages/Inventory/Users/Settings/referencePreload |
| C1 | قصّ `.limit` صامت (أوامر 200، مراحل 300، خط زمني 500، أسعار 500) | تم — أُزيلت كل القصّات؛ الباقي مقصود ومعلن (Dashboard أحدث 8، سجل استيراد 20) |
| C5 | تعارض مفاتيح الكاش + stale herd + variants بلا ids | تم — بصمة FNV لمجموعة المعرفات داخل `fetchCachedRowsInChunks`، قفل stale واحد، توحيد أعمدة الأصناف الستة منتقيات (`can_manufacture`+`can_purchase_ready`) |
| C6/M4 | فهارس مفقودة (حركات/أوامر/وصف قيود/منتجات) + trigram مؤجل للمرحلة الثانية | تم جزئياً — migration `20261216090000` (7 فهارس) مطبقة على QA ومُتحقق من `test:db` 73/73؛ trigram بحث `invoice_register` مؤجل للمرحلة الثانية بالقياس |
| M1/M2 | find في المقارنات + loadMore offset | تم جزئياً — تجميع `linesByDocument` بـMap في TradingPage، وإلغاء تكرار `loadMoreMovements` بـSet؛ بقية المواضع في المرحلة الثانية |
| M5 | حراس isActive | جارٍ في المرحلة الثانية (فحص شامل) |
| C3 | جلب كامل للتجميع (كشف حساب، drilldown، سجل حركات) | مؤجل للمرحلة الثانية (RPC) |
| C4 | عواصف Realtime (إعادة بناء كاملة) | مؤجل للمرحلة الثانية (delta) |
| C7 | N+1 الاستيراد | مقبول حالياً (سقف 5000 صف معلن) — مراجعة لاحقة |
| M3/M6/M7 | مناظر حية + مسح DOM جذري + خيارات SearchSelect | مؤجل للمرحلة الثانية |
| — | كشف حركات الحساب من الخزنة (مهمة مستخدم #2، أُنجزت قبل المرحلة الثانية) | تم — `openAccountStatement` في TreasuryPage: GL lines مقسومة على exchange_rate ومقيدة بالفرع/posted مطابقةً لـ`get_treasury_balances`، هيدر قابل للفرز افتراضي الأحدث، نقر الحركة يوسّع قيدها؛ عقد `check:treasury-account-statement`؛ تحقق حي CIB ‏126 حركة |

## مسح التعارضات والأكواد الميتة (2026-12-16، بعد دفع تفاصيل مصادر القيود)
- ملفات يتيمة: **لا شيء** (71 ملف مصدر مفحوص؛ `vite-env.d.ts` بيئي ويبقى).
- تعريفات مكررة داخل ملف واحد: **لا شيء**.
- صادرات تبدو غير مستخدمة خارجياً (~40 اسماً: أنواع `database.types` المولّدة، و`ErpScope` كاحتجاج... ومساعدات داخلية مثل `buildXlsxBlob`/`fmtAbsMoney`/`publishErpRealtimeChange`): كلها مستخدمة **داخل ملفاتها** (تحقق بعدّاد مراجع) — إزالتها تكسر، فأُبقيت كما هي (سطح API داخلي مقصود). لا حذف.
- علامات تعارض (`<<<<<<<`): لا شيء. CSS: `check:css-conflicts` ناجح؛ قواعد دفعة الكشف (`acct-stmt-*`) كلها مستخدمة فعلياً، وقاعدة `.acct-opening-row` وحذف صف الرصيد الافتتاحي من جسم الكشف أُزيلا معاً (يبقى الرصيد في شريط الملخص).
- الخلاصة: لا تعارضات من تعديلات الكشف/الاستيراد متبقية. بنود البرومبت الأعمق (قياس PGlite، FKs، `select('*')`، تقسيم الصفحات العملاقة) تالية.

## التالي (المرحلة الثانية — برومبت المراجعة الشاملة، التزامات محلية فقط)
- قياس PGlite بأحجام 10k/100k/1M + EXPLAIN لأبطأ 20 استعلاماً، فحص FKs بلا فهرس قائد بحساب حي صحيح، سياسات RLS (193 فعلياً على QA لا 352)، SECURITY DEFINER (الكل مُثبت search_path)، تصنيف fetchAllRows (~280 استخداماً)، تعارضات CSS (35 خاصية/299 !important) بفحص مالك واحد، تقسيم الصفحات العملاقة بـlazy داخلي.
