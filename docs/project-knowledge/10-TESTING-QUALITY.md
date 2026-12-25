# 10 — TESTING & QUALITY · MS Factory ERP

## 1) ما تم تشغيله فعليًا في هذه الدراسة (2026-12-25)
| الأمر | النتيجة | الملاحظة |
|---|---|---|
| `npm ci` | ✅ | تثبيت نظيف من `package-lock.json` |
| `npm run typecheck` (`tsc -b --pretty`) | ✅ بلا أخطاء | strict + noUnusedLocals/Parameters |
| `npm run test:db` | ✅ **156/156** في 261.5 ثانية | إعادة تشغيل 491 هجرة على PGlite ثم كل الاختبارات |
| `npm run check:all` | ✅ **74/74** (`EXIT=0`) | آخر سطر: فحوص أمان النسخ الاحتياطي |
| `npm run build` | ✅ | `built in 3.90s`؛ **تحذير**: `index-*.js` = 554.76 kB (gzip 155.62 kB) > 500 kB |
| CI على HEAD (GitHub) | ✅ نجاح | `26782c8` — الوظائف الثلاث |
| `deno check` للـEdge | ❌ **لم يُشغَّل** | Deno غير مثبّت في هذه البيئة؛ CI يشغّله على ملفين فقط |

## 2) طبقات التحقق الأربع
| الطبقة | الأداة | ما تثبته | ما لا تثبته |
|---|---|---|---|
| الأنواع | `tsc -b` | صحة الأنواع وعدم استخدام متغيرات/معاملات ميتة | أي سلوك تشغيلي |
| عقود الكود | 74 سكربت `check-*.mjs` | وجود أنماط/بنى محددة في الملفات (تحليل نصي/بنية) | أن الميزة تعمل وقت التشغيل |
| قاعدة البيانات | PGlite + 156 اختبارًا | قابلية إعادة كل الهجرات، RLS، رفض الترحيل، حسابات القيود | أداء حقيقي، سلوك PostgREST، Realtime، Edge Functions |
| حيّ (يدوي) | تشغيل workflows + فحص قراءة فقط | حالة البيئة الفعلية | لا يوجد اختبار واجهة آلي |

## 3) تغطية اختبارات قاعدة البيانات (28 ملفًا / 156 اختبارًا)
| الملف | يغطي |
|---|---|
| `accounting.test.mjs` | توازن القيود، الفترة المفتوحة، منع الترحيل المزدوج، عكس القيود المملوكة للمستندات (ACC-H05)، تعديل فاتورة بيع مرحّلة بخصم رأس (ACC-H01) |
| `settlement-rpc.test.mjs` | `invoice_settlement_for_branch`، حدود التخصيص، نطاق الفرع |
| `returns.test.mjs`, `sales-return-delivery-units.test.mjs` | المرتجعات: `accepted+rejected=returned`، وحدات التسليم، التسوية |
| `fifo-aging.test.mjs` | أعمار الطبقات وتقييم FIFO |
| `full-cost.test.mjs`, `manufacturing-unit-cost.test.mjs` | تكلفة الأمر الكاملة، تكلفة الوحدة المصنّعة |
| `hr_payroll.test.mjs` | ترحيل الرواتب، السلف، الاستقطاعات، الصرف وعكسه |
| `wallets.test.mjs`, `wallet-journal-reclass.test.mjs` | المحافظ، إعادة تصنيف سطور المحافظ |
| `rls-permissions.test.mjs` | عزل فرع المحاسب، منع الوصول غير المصرّح |
| `table-privileges.test.mjs` | منع `anon`، `security_invoker` لكل view، منع دوال بلا `search_path` |
| `frontend-schema-contract.test.mjs` | تطابق ما تتوقعه الواجهة من المخطط |
| `server-aggregation-c3`, `report-aggregates` | تطابق تجميعات التقارير من الخادم مع المرجع |
| `product-*`, `quotations`, `notifications`, `login-rate-limit`, `draft-*`, `expense-voucher`, `external-production-stage-guards`, `final-parity-contracts`, `production-notes`, `draft-edit-reason`, `draft-mutation-invoker-security` | سلوك وحدات محددة وحراس أمن |

## 4) عقود الكود (74) — تصنيف وتغطية
| المجموعة | العدد التقريبي | أمثلة |
|---|---|---|
| محاسبة/ترحيل | 10 | invoice-settlement, credit-limits, posted-invoice-edit, auto-post-derived-invoices, payroll, party-balances-vouchers |
| مخزون/تصنيع | 7 | inventory-workflows, manufacturing-units, direct-purchase/sales-units, phase2-auto-stock, purchase-warehouse-routing |
| واجهة/UX/a11y | 8 | css-conflicts, mobile-layout, picker-accessibility, printable-a4, table-column-picker |
| بيانات/استيراد | 5 | manager-import, manager-csv-date, manager-import-review, manager-cost-accounting, xlsx-import |
| أداء/كاش | 6 | query-cache, reference-cache, reference-preload, perf-truncation, login-performance |
| تقارير/صفحات | 6 | export-pagination, invoice-register-server-query, return-register-server-pagination, trade-order-register |
| أمان/بيئة | 4 | env-isolation, env-isolation-tests, user-management-security, migrations |
| أخرى | 28 | treasury-*, dashboard-*, quality-workflow, error-log, whatsapp, realtime, attachments |

## 5) الفجوات المؤكدة
1. **لا اختبارات واجهة (E2E/مكوّنات)** ولا `lint` — لا يوجد `npm test` ولا `npm run lint` أصلًا، ويُمنع اختراعهما.
2. **لا اختبار على قاعدة حقيقية في CI:** كل شيء على PGlite؛ لا تغطية لـPostgREST/RLS عبر HTTP/Realtime/Edge Functions/Storage.
3. **4 هجرات لا تُعاد نهائيًا** (`DATA_DEPENDENT_MIGRATIONS`) — لا مسار يثبت إعادة إنتاجها.
4. **لا اختبار ضغط/أداء حقيقي في CI:** `perf-test.yml` و`perf-scale.mjs` يدويان.
5. **لا اختبار تعدد الفروع/المستخدمين حيًّا:** مستخدم واحد بكل الصلاحيات ⇒ كل حالات الرفض مصدرها PGlite فقط.
6. **لا فحص تعارض CSS بصري** (الفحص نصي فقط)، ولا فحص تباين ألوان.
7. **لا تحقق آلي من `private` schema exposure** (SEC-02).
8. **لا اختبار للضريبة/الشحن/الإهلاك/الموازنات على بيانات فعلية** (معطّلة أو بلا بيانات).

## 6) جودة الكود — ملاحظات مقيسة
| المؤشر | القيمة | تعليق |
|---|---|---|
| تبعيات الإنتاج | 4 | سطح هجوم صغير |
| `npm audit --audit-level=high` | يُشغَّل في CI | لا نتائج عالية مسجّلة |
| أكبر ملفات الواجهة | `database.types.ts` 6,190 · `ux-polish.css` 3,613 · `App.tsx` 1,035 | توليد آلي للأول، دين تقني للثاني والثالث |
| أكبر ملفات PL/pgSQL | `edit_posted_purchase_invoice_impl` 33KB · `edit_posted_sales_invoice_impl` 25KB · `post_purchase_invoice_impl` 18KB | تعقيد مرتفع في «تعديل المرحّل» |
| دوال متشابهة الاسم في `public` و`private` | 8 | أغلفة مقصودة (`create_branch`, `update_draft_invoice_line` …) |
| تكرار أسماء هجرات في السجل الحيّ | 11 | أثر إعادة تطبيق يدوي |

## 7) حكم الجودة
- **الطبقة المالية/المخزنية موثوقة بنيويًا:** 156 اختبارًا تشمل رفض الترحيل غير المتوازن، الفترات المغلقة، التخصيص الزائد، عزل الفروع، وتعديل المرحّل — وكلها تنجح، وسلامة البيانات الحيّة مؤكدة (0 قيود غير متوازنة، تطابق الكمية/القيمة).
- **الطبقة العرضية/التفاعلية غير محمية آليًا:** أي تغيير في الواجهة يعتمد على `typecheck` + عقود نصية + فحص يدوي.
- **لا يُعد نجاح CI دليل جاهزية تشغيلية** — وهذا متسق مع حكم بوابة الجاهزية «NOT READY» في `docs/DELIVERY_ROADMAP.md`.
