# PROJECT MASTER CONTEXT · MS Factory ERP

> **اقرأ هذا الملف أولًا.** ملخص مقيس لكل ما يحتاجه أي Agent قبل أي تعديل. باقي ملفات `docs/project-knowledge/` هي التفصيل.
> **لقطة الدراسة:** `main` @ `26782c8` — 2026-12-25 (UTC+02:00). أي شيء هنا صحيح عند هذا الـCommit فقط.

## 1) ما هو المشروع
ERP لمصنع/تاجر ملابس جاهزة (عربي RTL + إنجليزي): مبيعات، مشتريات، مرتجعات، خزينة، محاسبة، مخزون، تصنيع داخلي، تصنيع لدى الغير، جودة، HR، تقارير.
**Stack:** React 19 + TS strict + Vite 6 → Supabase (Postgres 17 + PostgREST + RPC + Realtime) → Cloudflare Worker. **لا Backend خاص، لا Router library، لا State library.**

## 2) قواعد لا تُخترق (ملخص عملي)
1. فرع `main` واحد فقط؛ لا فروع/PRs/worktrees.
2. لا شيء على Production (قاعدة/Worker/إعدادات) بلا موافقة صريحة منفصلة.
3. المسودة بلا أثر؛ الترحيل فقط يُحرّك المخزون ويسجّل القيود.
4. `stock_movements` هو المصدر الوحيد للكمية — ممنوع تحديث رصيد.
5. كل قيد يمر بـ`private.post_journal_impl` (توازن + فترة مفتوحة واحدة + حساب قابل للترحيل + مركز تكلفة).
6. المرحّل غير قابل للتعديل؛ التصحيح بعكس أو تعديل مخصص (`edit_posted_*`).
7. `NUMERIC` فقط للمال؛ لا `float`.
8. لا `service_role` ولا أسرار في `VITE_*`.
9. الواجهة تخفي، والخادم يمنع — الصلاحية تُفرض في RLS/RPC.
10. لا تكتمل مهمة بلا اختبار موثق؛ نجاح البناء ≠ جاهزية.

## 3) الأوامر الصحيحة (لا تخترع غيرها)
```bash
npm ci
npm run typecheck      # tsc -b --pretty (strict)
npm run check:all      # 75 فحص عقد  ← مطلوب قبل أي commit
npm run check:<name>   # فحص مفرد (الاسم من package.json)
npm run test:db        # 167 اختبارًا على PGlite (≈4.5 دقيقة)
npm run build          # prebuild = check:all ثم tsc + vite
npm run dev / preview
# لا يوجد: npm test / npm run lint
```
Edge: `deno install --config supabase/functions/deno.json` ثم `deno check --config supabase/functions/deno.json supabase/functions/{admin-create-user,username-login}/index.ts` (CI يفحص هذين فقط).

## 4) البيئات
| | Production | Test |
|---|---|---|
| ref | `zscquwqjcjdzswbwzvsc` | `kgnucuzqiauufyiageez` |
| Worker | `ms-factory-erp` | `ms-factory-erp-dev` |
| الحالة | بيانات تشغيل حقيقية · نسخ B2 يومي | قابل للاتصال من بيئة العمل (pooler) |
> ✅ **تحقق 2026-12-31:** `TEST_DATABASE_URL` يشير إلى `kgnucuzqiauufyiageez` و`PRODUCTION_DATABASE_URL` إلى `zscquwqjcjdzswbwzvsc` (مشروعان مختلفان، عبر pooler). يبقى `check:env-isolation` شرطًا قبل أي migration.
> **تحديث واجهة 2026-12-31:** محرر الحساب الكامل ومزامنة اسم الخزينة/البنك/المحفظة، وقفل الأنواع النظامية للأصناف، وإصلاح `focus-visible` الذي كان يوسّع حقول البحث. لا تغيير في المخطط أو الدوال في هذه الجلسة.

## 5) حالة مقيسة في 2026-12-25
| البند | القيمة |
|---|---|
| CI على HEAD | ✅ نجاح |
| آخر نشر إنتاج | من `06a1e29` (12:50Z) |
| `typecheck` / `check:all` / `build` | ✅ / ✅ 75 / ✅ (تحذير حجم 554KB) |
| `test:db` | ✅ 167/167 (~272s) |
| قيود غير متوازنة | 0 |
| ميزان المراجعة | 20,265,230.66 = 20,265,230.66 |
| العملاء/الموردون | 130,779.00 / 70,703.72 |
| المخزون | 4,422.03 كمية · 522,718.21 قيمة FIFO |
| الفترة المالية | واحدة مفتوحة `MGR-2025-2026` |
| الضريبة | معطّلة |
| المستخدمون | 1 (super_admin, كل الوحدات write) |
| الجداول/السياسات/الدوال/Views | 106 / 191 / 256+265 / 11 |
| سجل الهجرات | Production 455 / Test 456 لـ498 ملفًا — انحراف تاريخي؛ الحكم من الكائنات (`npm run report:migration-drift`) |

## 6) أكبر 5 مخاطر يجب معرفتها قبل أي عمل
1. **SEC-01** عزل البيئات مكسور (سرّان لنفس المشروع).
2. **ACC-01** حسابات `1210`/`2240`/`7350` غير موجودة ⇒ مسارات الشحن/الضريبة/سند تكلفة الأمر ستفشل.
3. **MIG-01** السجل الحيّ منحرف + هجرة حارس الملاحظات غير مطبّقة.
4. **INV-02** التصنيع الداخلي غير مُثبت (0 أوامر) — التعهيد هو المسار المُثبت.
5. **UI-01** لا اختبارات واجهة ولا lint — أي تغيير عرضي بلا شبكة أمان آلية.

## 7) كيف تعدّل بأمان (خطوات عملية)
1. اقرأ `13-DEPENDENCY-MAP.md` لتعرف أثر التغيير.
2. للـschema/RPC: هجرة **جديدة** بختم 14 رقمًا فريد + غلاف `public` INVOKER + `private` DEFINER `search_path=''` + `audit_log` + رفض صريح بـSQLSTATE + `npm run test:db`.
3. للواجهة: صفحة في `src/modules/<area>/`، مفتاح في `i18n.ts` (ar+en)، قواعد `html[data-theme="dark"]`، التزام ترتيب طبقات CSS، واحترام `isActive` في أي مؤقت/اشتراك.
4. للتقارير: لا تعتمد `sum(unit_cost)` للتقييم — استخدم `stock_cost_layers`/`inventory_valuation`.
5. قبل الـcommit: `typecheck` + `check:all` (+ `test:db` عند مساس DB) + مراجعة `git diff` + تحديث `PROJECT_LOG.md`.
6. لا تلمس `src/App.tsx`, `src/ux-polish.css`, `PROJECT_RULES.md`, `PROJECT_LOG.md`, `package*.json`, `AGENTS.md` بالتوازي مع منفذ آخر.

## 8) فهرس ملفات المعرفة
| الملف | المحتوى |
|---|---|
| [00-MASTER-OVERVIEW](00-MASTER-OVERVIEW.md) | الصورة الكاملة والأرقام المرجعية |
| [01-SYSTEM-ARCHITECTURE](01-SYSTEM-ARCHITECTURE.md) | الطبقات، التوجيه، الصلاحيات، مسار التنفيذ |
| [02-REPOSITORY-MAP](02-REPOSITORY-MAP.md) | وظيفة كل مجلد/ملف |
| [03-DATABASE-REFERENCE](03-DATABASE-REFERENCE.md) | 106 جدولًا + دوال + views + RLS + السجل |
| [04-BUSINESS-PROCESSES](04-BUSINESS-PROCESSES.md) | 15 دورة عمل كاملة |
| [05-ACCOUNTING-ENGINE](05-ACCOUNTING-ENGINE.md) | دليل الحسابات، بوابة الترحيل، خريطة القيود، الضريبة، التسويات |
| [06-INVENTORY-MANUFACTURING](06-INVENTORY-MANUFACTURING.md) | الحركات، FIFO، التحويل/الجرد، الإنتاج، التعهيد، الجودة |
| [07-SECURITY-PERMISSIONS](07-SECURITY-PERMISSIONS.md) | الأدوار، 42 صلاحية، RLS، Edge، المخاطر الأمنية |
| [08-DEPLOYMENT-INFRASTRUCTURE](08-DEPLOYMENT-INFRASTRUCTURE.md) | CI/CD، النشر، النسخ الاحتياطي، الأسرار |
| [09-UI-UX-REFERENCE](09-UI-UX-REFERENCE.md) | الشاشات، المكوّنات، نظام التصميم، الوصولية |
| [10-TESTING-QUALITY](10-TESTING-QUALITY.md) | ما شُغّل فعلًا، التغطية، الفجوات |
| [11-ISSUES-RISKS](11-ISSUES-RISKS.md) | المشكلات المصنّفة بالأدلة والحلول |
| [12-ENVIRONMENT-COMPARISON](12-ENVIRONMENT-COMPARISON.md) | Test مقابل Production وانحراف السجل |
| [13-DEPENDENCY-MAP](13-DEPENDENCY-MAP.md) | من يعتمد على من |
| [14-GLOSSARY](14-GLOSSARY.md) | المصطلحات |
| [15-OPEN-ITEMS](15-OPEN-ITEMS.md) | غير المحسوم ويحتاج قرارًا/صلاحية |
| [16-ACCOUNTING-CYCLE-REVIEW](16-ACCOUNTING-CYCLE-REVIEW.md) | **مراجعة تسليم الدورة المحاسبية (حاجز/مؤثر/تحصين + خطة)** |

## 9) ملفات الاستمرارية القائمة (لم تُحذف ولم تُستبدل)
`README.md` · `PROJECT_RULES.md` · `AGENTS.md` · `PROJECT_LOG.md` · `docs/DELIVERY_ROADMAP.md` · `docs/EXECUTION-CONTINUITY.md` · `docs/project-context/MASTER_CONTEXT.md` — وثائق سلطة/قرار. **`docs/project-knowledge/`** هي مرجع الدراسة الهندسية (هذا الملف مدخلها).

## نقطة الاستئناف بين الجلسات
- `17-WORK-HANDOVER.md` — أحدث حالة تنفيذ + البنود المفتوحة + قواعد + أدوات جاهزة. **اقرأه أولًا في أي جلسة جديدة**.
