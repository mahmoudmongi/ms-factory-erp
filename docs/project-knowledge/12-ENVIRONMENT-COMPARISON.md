# 12 — ENVIRONMENT COMPARISON (Test ⇄ Production) · MS Factory ERP

## 1) الخريطة الرسمية (من المستودع)
| العنصر | Production | Test |
|---|---|---|
| الاسم | `MS-Factory-ERP` | `MS-Factory-ERP-QA` |
| project ref | `zscquwqjcjdzswbwzvsc` | `kgnucuzqiauufyiageez` |
| Worker | `ms-factory-erp` | `ms-factory-erp-dev` |
| حاجز الـworkflow | كل `test-*` ترفض `zscquw…` | كل `production-*` و`preview-deploy` ترفض `kgnuc…` |
| نسخ احتياطي B2 | نعم (يومي) | لا |
| البيانات | بيانات التشغيل الصحيحة | بيانات QA قديمة (تحتاج تنظيفًا) |

## 2) ما أمكن قياسه فعليًا، وما لم يُمكن
| البند | Production (`zscquw`) | Test (`kgnuc`) |
|---|---|---|
| الوصول من هذه الجلسة | ✅ قراءة فقط (SELECT) بصلاحية `postgres` | ❌ **غير متاح**: لا يوجد رابط/مفتاح صالح لهذا المشروع في بيئة العمل |
| المصدر | `PRODUCTION_DATABASE_URL` | — |
| **`TEST_DATABASE_URL` الفعلي** | ⚠️ يشير **أيضًا** إلى `zscquw` (انظر SEC-01) | — |

> لذلك: **لا توجد مقارنة جدول-بجدول بين Test وProduction في هذه الدراسة.** كل ما يلي عن Production مقيس؛ وكل ما يُقال عن Test مستنَد إلى المستودع/الوثائق فقط ويُوسَم «غير متحقق».

## 3) لقطة Production الحيّة (مقيسة)
| المؤشر | القيمة |
|---|---|
| إصدار Postgres | 17.12 |
| جداول `public` | 106 (كلها RLS) |
| Views | 11 (كلها `security_invoker`) |
| دوال `public` / `private` | 256 / 265 |
| سياسات | 191 |
| فهارس | 641 |
| FK | 464 (100 جدولًا) |
| أعمدة float/real | 0 |
| منح `anon` | 0 (جداول ودوال) |
| Realtime | 37 جدولًا |
| pg_cron | `renew-open-financial-periods` يوميًا 03:00 UTC + `financial-period-health-watchdog` كل 30 دقيقة (البيئتان بعد `20261225110000`) |
| Storage | `ms-factory-attachments` (خاص)، `ms-factory-branding` (عام) |
| مخططات إضافية | `maintenance_archive` (فيه `test_reset_snapshot`) |
| سجل الهجرات | 445 صفًا / 430 اسمًا |
| المستخدمون | 1 (Auth) / 1 (profiles) / 1 (user_roles) |
| الفترة المالية | `MGR-2025-2026` مفتوحة |
| الضريبة | معطّلة |
| حجم البيانات | 252 مستندًا · 1,392 قيدًا · 492 حركة · 519 سندًا · 27 مهمة تعهيد · 73 صنفًا · 40 طرفًا |

## 4) انحراف السجل مقابل المستودع (Production)
| الفئة | العدد | التفصيل |
|---|---|---|
| ملفات المستودع | 491 | — |
| صفوف السجل | 445 | 430 اسمًا |
| أسماء مكررة في السجل | 11 | إعادة تطبيق يدوي لنفس الاسم بأختام مختلفة |
| أسماء في السجل لا في المستودع | 8 | إصلاحات/بوابات أُنشئت محليًا ثم لم تُرفع كملفات |
| ملفات بلا صف سجل | 69 | 68 كائناتها موجودة (تحقق بالكائن)، و**1 غير مطبّق**: `20261224090000_document_notes_placeholder_guard` |

**طريقة التحقق المستخدمة:** لكل هجرة بلا صف سجل، استُخرجت الكائنات التي تُنشئها (tables/functions/columns/indexes) ثم اختُبر وجودها في الكتالوج الحيّ. مثال النتيجة: `cash_flow_category` موجود على كل الحسابات، و`consume_login_attempt`/`reset_login_attempts`/`cleanup_login_rate_limits` موجودة، و`document_net_amount` موجودة، و`notifications` موجود، و`cash_voucher_register_page` موجود — أي أن الهجرات مطبّقة فعلًا خارج السجل.

## 5) فروق إعدادات معروفة (من الوثائق، غير متحقَّقة حيًّا على Test)
| البند | Production (متحقق) | Test (غير متحقق) |
|---|---|---|
| `disable_signup` | true | مُعلن true في `SUPABASE_CUTOVER_CHECKLIST` |
| Site URL | `https://ms-factory-erp.msfsys.workers.dev` | `https://ms-factory-erp-dev.msfsys.workers.dev` |
| Realtime | 37 جدولًا | «يحتاج قياسًا» |
| Storage buckets | موجودة | «يحتاج إنشاءًا» |
| pg_cron | موجود | «يحتاج مطابقة» |
| الامتدادات | 6 امتدادات | «يحتاج مطابقة» |
| مستخدمو Auth | 1 (لا 3 كما تذكر الوثيقة) | بيانات QA |

## 6) ما يجب فعله لإكمال المقارنة (يتطلب صلاحيات غير متاحة هنا)
1. توفير رابط `kgnuc…` صحيح باسم `TEST_DATABASE_URL` (بعد موافقة — تغيير سرّ).
2. تشغيل `schema-compare.yml` أو `schema-parity-dump.yml` (يستخدمان `migra` لمقارنة المخططين).
3. تشغيل `production-audit.yml` على الإنتاج و`test-sql-read.yml` على Test بنفس سكربت القراءة لتوليد جدولين قابلين للمقارنة.
4. قياس Storage/Realtime/pg_cron على Test عبر `supabase-config-report.yml` (يحتاج `SUPABASE_ACCESS_TOKEN`).

## 7) مخاطر التبديل غير المكتمل
- **بيانات QA القديمة** قد تُستخدم في اختبارات مالية إن اعتُبر Test جاهزًا (تحذير وارد في `ENVIRONMENT_SWAP_2026-12-24.md` و`SUPABASE_CUTOVER_CHECKLIST_2026-12-25.md`).
- **أسرار غير متزامنة:** السرّان في هذه البيئة يشيران للإنتاج ⇒ خطر تشغيل «اختبار» على بيانات حقيقية.
- **سجل الهجرات مختلف بين البيئتين تاريخيًا** (445 هنا؛ التوثيق يذكر 455 للطرف الآخر) ⇒ لا تُقارن بالعدد.
