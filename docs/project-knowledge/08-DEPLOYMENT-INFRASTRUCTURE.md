# 08 — DEPLOYMENT & INFRASTRUCTURE · MS Factory ERP

## 1) البيئات المعتمدة (كما في المستودع)
| العنصر | Production | Test |
|---|---|---|
| Supabase project ref | `zscquwqjcjdzswbwzvsc` | `kgnucuzqiauufyiageez` |
| API URL | `https://zscquwqjcjdzswbwzvsc.supabase.co` | `https://kgnucuzqiauufyiageez.supabase.co` |
| GitHub secret لرابط القاعدة | `PRODUCTION_DATABASE_URL` | `TEST_DATABASE_URL` |
| Cloudflare Worker | `ms-factory-erp` | `ms-factory-erp-dev` |
| الدومين | `https://ms-factory-erp.msfsys.workers.dev` | `https://ms-factory-erp-dev.msfsys.workers.dev` |
| نسخ احتياطي | B2 يومي 02:17Z | لا نسخ آلي |

> **الدوران تبدّلا في 2026-12-24/25** (`docs/ENVIRONMENT_SWAP_2026-12-24.md`): المشروع الذي يحمل بيانات التشغيل الصحيحة (`zscquw`) صار Production، ومشروع QA القديم (`kgnuc`) صار Test. **لا تُنقل بيانات؛ تُقلب الأدوار.**

## 2) حالة التشغيل المقيسة (2026-12-25)
| المكوّن | القياس |
|---|---|
| GitHub HEAD | `26782c8` — CI نجحت (run 14:07Z) |
| آخر نشر إنتاج | من `06a1e29` (run 12:50Z) — Worker `ms-factory-erp` آخر تعديل 12:51Z |
| Worker التطوير | `ms-factory-erp-dev` آخر تعديل 12:43Z (بُني من `ca0c359`) |
| Worker إضافي | `ms-factory-card` (مشروع بطاقات مستقل، آخر تعديل 2026-12-22) |
| Realtime | 37 جدولًا في `supabase_realtime` |
| pg_cron | `renew-open-financial-periods` يوميًا 03:00 UTC (05:00 القاهرة شتاءً/06:00 صيفًا) + `financial-period-health-watchdog` كل 30 دقيقة |
| Storage | `ms-factory-attachments` (خاص) · `ms-factory-branding` (عام) |
| الامتدادات | plpgsql, pg_stat_statements, uuid-ossp, pgcrypto, supabase_vault, pg_cron |
| Auth | تسجيل عام مغلق، كلمة مرور ≥8، JWT 3600s، مزوّد بريد فقط، مستخدم واحد |

## 3) خط أنابيب النشر
### 3.1 الإنتاج (`production-deploy.yml`) — يدوي فقط
1. `workflow_dispatch` + بيئة GitHub `production`.
2. يتحقق من وجود `CLOUDFLARE_API_TOKEN` و`CLOUDFLARE_ACCOUNT_ID`.
3. يسأل Cloudflare API عن Worker `ms-factory-erp` — **يرفض** النشر إن لم يوجد.
4. `npm ci` ثم `npm run build` بمتغيرات Production مضمّنة في الملف.
5. **حاجز الحزمة:** يفشل إذا وُجد مرجع مشروع Test داخل `dist/assets/*.js`، ويشترط وجود مرجع Production.
6. `npx wrangler@4 deploy --config wrangler.jsonc`.
7. تحقق حي: يقرأ `index.html` من الدومين حتى 30 محاولة ويقارن اسم الـasset المضمّن.

### 3.2 التطوير (`preview-deploy.yml`) — يدوي (الأتمتة موقوفة)
نفس الخطوات لكن `wrangler.dev.jsonc` + متغيرات Test + حاجز معكوس (يرفض Production).

### 3.3 CI (`ci.yml`) — ثلاث وظائف
| الوظيفة | ما تفعله |
|---|---|
| `build` | `npm ci` → `check:all` (74 عقدًا) → `node supabase/tests/purchase-invoice-manual-pool.test.mjs` → `npm audit --audit-level=high` → `npm run build` → رفع `dist` كأثر (يومان) |
| `edge-functions` | Deno 2 + `deno install` + `deno check` لملفّي الحافة **فقط** |
| `db-invariants` | `check:env-isolation` ثم `npm run test:db` (PGlite) — لا يتصل بأي مشروع حقيقي |

`concurrency` يلغي التشغيل السابق لنفس الحالة. لا يوجد `lint` ولا اختبارات وحدة للواجهة.

## 4) هجرات قواعد البيانات
| المسار | الحاجز |
|---|---|
| `production-migrate.yml` (يدوي) | يتحقق أولًا أن النسخة الاحتياطية نجحت، ثم يتحقق من أن host+user يطابقان `zscquw…` بالضبط، ثم `psql -1 -f` لكل ملف (معاملة واحدة لكل هجرة) |
| `test-migrate.yml` (يدوي/وسم `test-migrate-*`) | يتحقق من `kgnuc…` بالضبط، ويرفض أي اسم به `/` أو `..` |
| `npm run test:db` | إعادة تشغيل كل الهجرات على PGlite — لا يتصل بأي مشروع |
| `check:migrations` | تفرّد الختم (14 رقمًا) + الاسم |

**التسجيل (أُصلح 2026-12-25):** الـworkflowان يطبّقان الهجرة بـ`psql` ثم يستدعيان `supabase/tools/record_migration_ledger.sql` (`-v version -v name`، تحقق ختم 14 رقمًا، إدخال idempotent، يطبع الصف). أُثبت من الطرف للطرف: تشغيل `test-migrate.yml` سجّل `20261225230000` تلقائيًا، وهجرتا 2026-12-25 على Production كتبتا صفيهما. الأختام القديمة تبقى منحرفة (إعادة ترقيم تاريخية) ⇒ للحكم على «ما هو مطبّق» استخدم `npm run report:migration-drift`.

## 5) النسخ الاحتياطي والاستعادة (`backup.yml` + `docs/BACKUP_RUNBOOK.md`)
- جدولة `17 2 * * *` (يوميًا 02:17Z) على قاعدة **Production** فقط (`EXPECTED_SUPABASE_PROJECT_REF=zscquw…`).
- `pg_dump` ثم رفع إلى Backblaze B2 (`B2_BUCKET`, `B2_KEY_ID`, `B2_APP_KEY`, `B2_REGION`) مع manifest.
- **تدريب استعادة داخل نفس الـworkflow:** ينزّل النسخة من B2 ويعيدها إلى PostgreSQL مؤقت (`restore_drill`)، ويضبط `cron.database_name` مؤقتًا لعزل pg_cron.
- أثر جانبي سابق: `maintenance_archive.test_reset_snapshot` في مشروع التشغيل — أثر تشغيل reset (المخصص لـTest) قبل تبديل الأدوار.

## 6) متغيرات البيئة والأسرار
| المصدر | المحتوى | قاعدة |
|---|---|---|
| `.env.example` | `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` (قيم وهمية) | `check:env-isolation` يرفض أي إشارة إلى Production |
| `.env.local` (محلي، غير مدفوع) | نفس المتغيرين بقيم Test | يستلزم `MSF_ALLOW_QA_TEST_DATABASE=1` لمنع الكتابة العرضية |
| GitHub secrets | `PRODUCTION_DATABASE_URL`, `TEST_DATABASE_URL`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `SUPABASE_ACCESS_TOKEN`, `B2_*` | لا تُطبع أبدًا |
| متغيرات Supabase Functions | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ANON_KEY`, `APP_ORIGIN`, سرّ pepper لـHMAC | service role في الخادم فقط |
| أسرار المشروع (Vault) | لا إشارات لمعرّف المشروع داخل دوال `zscquw` أو cron (تم التحقق سابقًا) | — |

المفاتيح المنشورة (`publishable/anon`) عامة بطبيعتها وتُحقن وقت البناء؛ لا تُكتب في هذه الوثائق.

## 7) عمليات تشغيلية معرّفة (كلها يدوية بحاجز `confirm`)
| العملية | الملف | الحاجز |
|---|---|---|
| تطهير بيانات Test | `test-cleanup.yml` | `confirm=CLEAN_TEST` + تحقق ref + `pg_dump` + dry-run |
| إعادة ضبط Test إلى الافتراضي | `test-reset-defaults.yml` | `confirm=RESET_TEST_DEFAULTS` + حذف الحركات وإعادة `seed.sql` |
| إصلاح بيانات Test | `test-data-repair.yml` | ref + سكربت محدد |
| قراءة SQL على Test | `test-sql-read.yml` | يرفض أي ملف فيه INSERT/UPDATE/DDL |
| تدقيق Production | `production-audit.yml` | `supabase/audit/production_integrity.sql` (SELECT فقط) |
| مقارنة Schema | `schema-compare.yml`, `schema-parity-dump.yml`, `production-parity-dryrun.yml` | migra/psql للقراءة |
| إعداد Auth | `supabase-auth-config.yml`, `supabase-config-report.yml` | `SUPABASE_ACCESS_TOKEN` |
| Keepalive | `keepalive.yml` | ping دوري لمشروع QA (قراءة فقط) |

## 8) مخاطر نشر/بنية تحتية (ملخص؛ التفصيل في 11)
1. **`vite.config.ts` لا يضبط `server.allowedHosts`** ⇒ معاينة محلية على دومين خارجي تُرجع 403 (`server.host=0.0.0.0` فقط).
2. **حجم الحزمة:** الـchunk الرئيسي ~527KB (gzip ~148KB) فوق عتبة Vite 500KB — تحذير بناء فقط.
3. **Service Worker في الإنتاج فقط** ولا يخزّن بيانات؛ أي محاولة «إصلاح» عبر `npm run dev` مضلّلة.
4. **`private` schema exposure** غير مؤكد من الواجهة (يحتاج `SUPABASE_ACCESS_TOKEN`).
5. **الحزم لا تُوقَّع** ولا يوجد نشر تلقائي بعد CI؛ النشر يدوي بالكامل (مقصود).
6. `.github` يعمل على `main` و`development-next` في `ci.yml` بينما القاعدة الحاكمة تمنع أي فرع غير `main` ⇒ إشارة تاريخية غير ضارة لكنها غير متسقة.
