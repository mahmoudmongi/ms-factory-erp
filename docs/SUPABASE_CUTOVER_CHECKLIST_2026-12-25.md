# قائمة تنفيذ ما بعد تبديل البيئتين — Supabase (2026-12-25)

> الأدوار: **Production = `MS-Factory-ERP` (`zscquwqjcjdzswbwzvsc`)** · **Test = `MS-Factory-ERP-QA` (`kgnucuzqiauufyiageez`)**.
> كل ما في «الحالة المتحقق منها» قياس فعلي (قراءة فقط) في 2026-12-25، وليس نقلًا من وثيقة قديمة.

## الحالة المتحقق منها

| العنصر | Production (`zscquw`) | Test (`kgnuc`) |
|---|---|---|
| مفتاح `sb_publishable` | ✅ صالح (`auth/v1/health` = 200) | ✅ صالح (200) |
| Site URL | ✅ `https://ms-factory-erp.msfsys.workers.dev` | ✅ `https://ms-factory-erp-dev.msfsys.workers.dev` |
| Redirect URLs | ✅ `/**` | ✅ `/**` |
| طول كلمة المرور | ✅ 8 | ✅ 8 |
| مزوّدو الدخول | email فقط | email فقط |
| التسجيل العام | ✅ **مغلق** (`disable_signup=true`) | ✅ **مغلق** |
| تأكيد البريد تلقائيًا | `mailer_autoconfirm=false` | `false` |
| `username-login` | ✅ منشورة (401 على جسم فارغ) | ✅ منشورة |
| `admin-create-user` | ✅ منشورة (401) | ✅ منشورة |
| جداول Realtime | **37** جدولًا في `supabase_realtime` | يحتاج قياسًا (انظر §5) |
| Storage buckets | `ms-factory-attachments` (خاص) · `ms-factory-branding` (عام) | يحتاج إنشاءًا (§4) |
| pg_cron | job 2 كل ساعة: `private.renew_open_financial_periods()` | يحتاج مطابقة (§6) |
| الامتدادات | pg_cron, pg_stat_statements, pgcrypto, supabase_vault, uuid-ossp | يحتاج مطابقة (§7) |
| مستخدمو Auth | 3 (كلهم مؤكدون) | بيانات QA |

## 1) Auth — `MS-Factory-ERP` (Production) — ✅ مُطبَّق 2026-12-25

Authentication → URL Configuration:
- **Site URL:** `https://ms-factory-erp.msfsys.workers.dev`
- **Redirect URLs:** `https://ms-factory-erp.msfsys.workers.dev/**` و`https://ms-factory-erp.msfsys.workers.dev/?page=*`

Authentication → Providers → Email:
- ✅ `disable_signup=true` مُطبَّق (إنشاء المستخدمين عبر `admin-create-user` فقط). إنشاء المستخدمين يجب أن يبقى عبر `admin-create-user` (service role) فقط؛ ترك التسجيل مفتوحًا يسمح بإنشاء حسابات Auth بلا إذن إداري.
- أبقِ `Confirm email` متسقًا مع الدالة: `admin-create-user` تنشئ المستخدم مؤكدًا، فلا حاجة لتأكيد يدوي.

Authentication → Sessions / Security:
- ✅ JWT expiry = 3600 ثانية.
- ✅ الحد الأدنى لكلمة المرور = 8.
- ⬜ تفعيل **Leaked password protection** (يحتاج خطة Pro) — غير مطبّق.
- (مستحسن) تفعيل MFA/TOTP للمديرين.
- SMTP مخصص مطلوب لوصول روابط إعادة تعيين كلمة المرور بموثوقية.

## 2) Auth — `MS-Factory-ERP-QA` (Test) — ✅ مُطبَّق 2026-12-25

- **Site URL:** `https://ms-factory-erp-dev.msfsys.workers.dev`
- **Redirect URLs:** `https://ms-factory-erp-dev.msfsys.workers.dev/**`
- ✅ `disable_signup=true` و`password_min_length=8` مطبّقان، وSMTP يبقى معطّلًا (بيئة اختبار).

## 3) Edge Functions — توحيد النسخ

النسخ الحالية قد تختلف بين المشروعين (مصدر محلي واحد، ونشر يدوي سابق). استخدم الـworkflow الجديد:

`.github/workflows/deploy-functions.yml` — `Deploy Edge Functions (manual, target-guarded)`
- inputs: `target` = `test` أو `production` · `functions` = `admin-create-user,username-login` · `confirm` = `DEPLOY_FUNCTIONS`.
- يتحقق من: الـconfirm، أن التشغيل من `main`، صحة أسماء الدوال، وجود `supabase/functions/<name>/index.ts`، وجود `SUPABASE_ACCESS_TOKEN`، ثم ينشر ويختبر كل نقطة (يرفض 404).
- الترتيب الآمن: `test` أولًا، اختبر الدخول، ثم `production`.

## 4) Storage (على QA)

```sql
select id, public from storage.buckets order by id;
```
المطلوب مطابقة الإنتاج: `ms-factory-attachments` (private) و`ms-factory-branding` (public)، مع سياسات `storage.objects` المكافئة (المرفقات تُقرأ بالصلاحية، والشعار عام).

## 5) Realtime (على QA)

```sql
select tablename from pg_publication_tables where pubname = 'supabase_realtime' order by 1;
```
الإنتاج فيه 37 جدولًا (documents, journals, stock_movements, hr_*, production_*, quality_*, subcontract_*, notifications, ...). أضف الناقص:
```sql
alter publication supabase_realtime add table public.<table>;
```

## 6) pg_cron (على QA)

```sql
select jobid, schedule, command from cron.job order by jobid;
```
الإنتاج: وظيفة واحدة كل ساعة `select private.renew_open_financial_periods();`. لا تكرّرها مرتين.

## 7) الامتدادات (على QA)

```sql
select extname from pg_extension order by 1;
```
المطلوب: `pg_cron`, `pg_stat_statements`, `pgcrypto`, `supabase_vault`, `uuid-ossp` (بحسب ما تحتاجه الهجرات فعليًا).

## 8) تحقق نهائي (بعد كل خطوة)

```bash
# مفتاح وAuth
curl -s -o /dev/null -w "%{http_code}\n" -H "apikey: <PUBLISHABLE_KEY>" https://<ref>.supabase.co/auth/v1/health

# الدوال منشورة وتستجيب (401 متوقع على جسم فارغ، وليس 404)
curl -s -X POST https://<ref>.supabase.co/functions/v1/username-login \
  -H "apikey: <PUBLISHABLE_KEY>" -H "Content-Type: application/json" -d '{}'
curl -s -X POST https://<ref>.supabase.co/functions/v1/admin-create-user \
  -H "apikey: <PUBLISHABLE_KEY>" -H "Content-Type: application/json" -d '{}'
```
ثم تسجيل دخول فعلي بحساب إداري على النطاقين، والتأكد من ظهور لوحة التحكم.

## ملاحظات

- لا تُشغّل أي SQL كتابة على `zscquw` (الإنتاج) من هذه القائمة؛ كل استعلامات §4–§7 تُنفَّذ على QA فقط، عدا الفحص القرائي على الإنتاج.
- تغيير `disable_signup` إلى `true` لا يعطّل `admin-create-user` (تعمل بمفتاح service role).
