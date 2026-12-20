# MS Factory ERP — Master Context

آخر تحديث: 2026-12-20

## هوية المشروع
- المستودع: https://github.com/mahmoudmongi/ms-factory-erp
- الفرع التشغيلي الوحيد: `main`. توجد قاعدة صريحة تمنع إنشاء/استخدام فروع أخرى أو PRs أو worktrees.
- التطبيق: React 19 + TypeScript + Vite؛ Supabase للمصادقة وقاعدة البيانات وRPC؛ Cloudflare Workers للنشر.
- واجهة عربية افتراضياً مع الإنجليزية ودعم RTL/LTR.
- المشروع ERP لتجارة وتصنيع الملابس الجاهزة، بما يشمل التصنيع الداخلي والتصنيع لدى الغير.
- مشروع HR القديم خارج النطاق تماماً.

## البيئات المعتمدة
| البيئة | Supabase project ref | الاستخدام |
|---|---|---|
| Production — MS-Factory-ERP | `kgnucuzqiauufyiageez` | الإنتاج فقط |
| Test — ms-factory-erp-Test | `zscquwqjcjdzswbwzvsc` | التطوير والاختبار |

لا تستخدم أي مشروع أو بيانات اعتماد غير مؤكدة تخص MS Factory ERP. لا تضع service_role أو أي سر في الواجهة أو متغير VITE_.

## نشر Cloudflare
- Worker الإنتاج: `ms-factory-erp`.
- آخر حالة موثقة: rollback deployment يوجه 100% من الحركة إلى Worker version 346، version ID `7efd8c37-6ae9-4fea-b056-fd5595eaf0b6`، عبر deployment ID `0958e856-dc62-4716-99c1-533dcb1c754a`.
- لا تنشر UI الحالية إلى Production قبل معالجة توافق Edge Function `admin-create-user` مع قيمة `inherit` والتحقق الوظيفي.
- لا تفترض أن معلومات النشر القديمة ما زالت حية؛ أعد التحقق قبل أي نشر.

## قواعد تشغيل حاكمة
راجع `PROJECT_RULES.md` قبل أي تغيير. من أهمها:
1. العمل على `main` فقط؛ لا فروع ولا PRs ولا worktrees.
2. اختبار DB على Test أولاً؛ لا تغييرات Production إلا بموافقة صريحة مستقلة.
3. لا تعتبر المهمة منتهية دون اختبار فعلي موثق.
4. لا تعدل أرصدة المخزون مباشرة؛ مصدرها `stock_movements`.
5. ترحيل المستندات التشغيلية عبر RPC ذرية تتحقق من الصلاحيات والكميات والفترة المحاسبية.
6. بعد أي تعديل، افحص التعارضات من المصدر واختبر الوظائف المتأثرة.

## مراجع المشروع الموجودة
- `README.md`: التقنية والبيئات والتشغيل.
- `PROJECT_RULES.md`: القواعد والقرارات الحاكمة.
- `PROJECT_LOG.md`: سجل التنفيذ التاريخي.
- `docs/EXECUTION-CONTINUITY.md`: سجل الاستمرارية التفصيلي، وآخر حالة موثقة للأنظمة السحابية.
- `docs/DELIVERY_ROADMAP.md`: خارطة التسليم.
- `docs/ARCHITECTURE.md`: المعمارية.

## تنبيه حول دقة السياق
هذه الملفات مرجع للاستمرارية وليست بديلاً عن التحقق الحي. عند بدء أي جلسة، اقرأ ملفات السياق وسجل الاستمرارية ثم تحقق من GitHub وSupabase وCloudflare قبل إجراء تغييرات. لا تستنتج نجاح نشر أو CI أو migration من سجل تاريخي فقط.
