# محضر مطابقة الفروع وتسليم العمل — 2026-12-07

## النتيجة التنفيذية

**لم تتم مزامنة الفرعين فعلياً بعد.** تم إجراء مقارنة مباشرة بين `main` وفرع التطوير المرجعي `feat/reference-parity-core-workflows)، وفتح PR #17 لنقل تغييرات `main` إلى فرع التطوير دون عكس اتجاه الدمج. GitHub أعاد `mergeable=false)، لذلك لا تدمج PR #17 قبل معالجة التعارضات ومراجعة البناء.

- `main` هو الفرع الأساسي المعتمد للتطوير المستقر والتسليم.
- `feat/reference-parity-core-workflows` هو الفرع المرجعي الكبير الذي يحمل التطوير المستخرج من PR7.
- فرع التطوير متقدم بـ429 commit عن نقطة الالتقاء. عند أول مقارنة كان main متقدماً بـ21 commit؛ وبعد إضافة محضر التسليم وتحديث خارطة الطريق أصبح main متقدماً بـ23 commit في آخر مقارنة قبل هذا التحديث التوثيقي.
- المقارنة الحالية تعرض 137 ملفاً مختلفاً على جانب التطوير و43 ملفاً متغيراً في اتجاه مزامنة main إلى التطوير.
- يوجد 19 مساراً مشتركاً تغير في الفرعين، ما يفسر الحاجة إلى حل يدوي ومراجعة وظيفية قبل الدمج.

## طلبات الدمج وحالتها عند إعداد المحضر

| PR | الفرع | حالة المقارنة مع main | القرار |
|---|---|---|---|
| #7 | feat/reference-parity-core-workflows | 429 ahead / 21 behind، غير قابل للدمج | مرجع تطوير فقط؛ ممنوع الدمج المباشر |
| #10 | feat/port-pr7-barcode-labels | 4 ahead / 5 behind، غير قابل للدمج | يحتاج تحديثاً ومراجعة |
| #11 | feat/port-pr7-fixed-assets | 8 ahead / 5 behind، غير قابل للدمج | يحتاج تحديثاً ومراجعة |
| #12 | feat/port-pr7-budgets | 13 ahead / 5 behind، غير قابل للدمج | يحتاج تحديثاً ومراجعة |
| #13 | feat/port-pr7-quality-rework | 51 ahead / 5 behind، غير قابل للدمج | يحتاج تحديثاً ومراجعة |
| #14 | feat/port-pr7-document-attachments | 20 ahead / 4 behind، غير قابل للدمج | يحتاج تحديثاً ومراجعة |
| #15 | feat/port-pr7-custom-fields | 28 ahead / 4 behind، غير قابل للدمج | يحتاج تحديثاً ومراجعة |
| #16 | test/manager-import-qa-gate | 10 ahead / 3 behind، غير قابل للدمج حالياً | ما زال Draft؛ يلزم build/typecheck ومراجعة قبل الدمج |
| #17 | main → feat/reference-parity-core-workflows | 21 commit من main، غير قابل للدمج | PR مزامنة Draft؛ لا تدمجه حتى حل التعارضات |

جميع PRs من #10 إلى #17 غير مدمجة وقت إعداد هذا المحضر. كل PRs من #10 إلى #17 تعرض الآن `mergeable=false` بعد تحديث main؛ أعد الفحص بعد إعادة تأسيس الفروع.

## المسارات المتداخلة بين main وفرع التطوير

هذه المسارات تغيرت على الجانبين منذ نقطة الالتقاء، ولذلك تحتاج مقارنة سطرية واختباراً تكاملياً، لا استبدال نسخة بأخرى عشوائياً:

1. `.github/workflows/ci.yml`
2. `docs/DELIVERY_ROADMAP.md`
3. `docs/MANAGER-IMPORT-STATUS-AR.md`
4. `package.json`
5. `scripts/check-manager-import.mjs`
6. `src/main.tsx`
7. `src/mobile-ux-overrides.css`
8. `src/modules/accounting/AccountingPage.tsx`
9. `src/modules/hr/HRPage.tsx`
10. `src/modules/parties/PartiesPage.tsx`
11. `src/modules/production/SubcontractingPage.tsx`
12. `src/modules/treasury/TreasuryPage.tsx`
13. `src/ux-polish.css`
14. `supabase/migrations/20261206173813_secure_private_manager_import_tables_rls.sql`
15. `supabase/migrations/20261206174316_manager_import_entity_mapping.sql`
16. `supabase/migrations/20261207164000_document_attachment_access_rpc.sql`
17. `supabase/migrations/20261207171000_fix_custom_field_value_validation.sql`
18. `supabase/migrations/20261207175000_manager_purchase_invoice_draft_import.sql`
19. `supabase/tests/manager_purchase_invoice_import_gate.sql`

## تنبيه CI

آخر حالة تشغيل CI مقروءة على commit الحالي لـ`main` كانت `failure` (run #1775). لم يتم تشغيل أو إعادة تشغيل GitHub Actions خلال هذه المراجعة. يجب فحص سبب الفشل وإصلاحه، ثم إعادة تحقق البناء والاختبارات قبل التسليم.

## طريقة العمل الآمنة للمطور التالي

1. ابدأ من `main` فقط لأي تطوير جديد، وأنشئ فرعاً قصير العمر من آخر commit على main.
2. لا تبدأ عملاً جديداً مباشرة على PR7 أو `feat/reference-parity-core-workflows` قبل إتمام PR #17 أو إنشاء فرع تطوير موحد بعد حل التعارضات.
3. لا تدمج PR #10–#15 قبل تحديثها إلى main ومراجعة الملفات المتداخلة؛ لا تستخدم force-push أو إعادة كتابة تاريخ الفروع.
4. افحص ترتيب migrations وسجل تطبيقها على QA قبل أي تطبيق. لا تعِد تشغيل migrations الموجودة فعلياً تحت أرقام قديمة بعد نقلها بأرقام جديدة.
5. جميع اختبارات البيانات التجريبية يجب أن تكون داخل معاملات rollback، ولا تلمس Production.
6. قبل الدمج شغّل محلياً: `npm ci`، `npm run typecheck`، `npm run build`، `npm run check:migrations`، `npm run check:manager-import`، `npm run check:ui`، ثم `npm run check:all` بعد التأكد من وجود كل scripts المشار إليها.
7. أعد مقارنة `main` وفرع الهدف بعد كل دفعة دمج، وتأكد أن تغييرات main لم تُفقد وأن migrations لم تتكرر.

## حدود ما تم إنجازه

- تم إجراء المقارنة وتسجيل الفروقات وفتح PR #17.
- لم يتم دمج PR #17 أو PR7، ولم يتم دفع أي تحديث إجباري للفروع.
- لم يتم تطبيق أي migration أو تعديل على Production.
- هذا المحضر لا يعلن اكتمال مطابقة الفروع؛ المطابقة متوقفة لحين حل تعارضات PR #17 ومراجعة حزم PR #10–#16.


## تحديث متابعة — 2026-12-07 (بعد إعادة الفحص)

- آخر مقارنة مباشرة: `main` عند commit `5711613d460e4da13f538a98c0a6d7fce785868f`، وفرع `feat/reference-parity-core-workflows` متقدم بـ429 commit ومتأخر عن main بـ24 commit؛ الحالة `diverged` وPR #17 ما زال `mergeable=false`.
- لتجنب بدء المطور التالي من فرع متشعب، تم إنشاء `development-next` مباشرة من آخر `main` والتحقق أن المقارنة بينهما `identical` (0 ahead / 0 behind) عند الإنشاء.
- `development-next` هو نقطة بداية آمنة للأعمال الجديدة فقط؛ لا يعني ذلك أن ميزات فرع التطوير المرجعي نُقلت إليه. تبقى حزم PR #10–#16 قيد المراجعة المنفصلة، ولا تُدمج تلقائياً.
- يظل `main` المصدر الأساسي، ويظل الفرع المرجعي القديم محفوظاً دون حذف أو force-push. لا تغيير على Production.


## إعادة فحص التنفيذ — 2026-12-07 21:25 بتوقيت القاهرة

- آخر commit مثبت على `development-next`: `a8267a8ff11e544dd1616f1a1984055a670ad02d`، وهو تعديل صغير في `ReportsPage.tsx` لإزالة متغير غير مستخدم.
- المقارنة الحالية مع `main`: ahead 1 / behind 0. لا تُحدّث main تلقائياً ولا تدمج دون تحقق.
- فحص status وworkflow runs لهذا commit أعاد قوائم فارغة؛ لم يتم إثبات نجاح CI أو build من GitHub.
- وثيقة خارطة الطريق تسجل Workers Builds على `feat/reference-parity-core-workflows`؛ يلزم تصحيح/التحقق من ربط البناء إلى `development-next` قبل الاعتماد على رابط المعاينة لعرض أحدث كود.
- PR #13: Draft، غير مدمج، head `5807fd3345d5e8bbfc46f5951fc0e1e3463ac0cb`، 46 ملفاً و32 migration حسب وصف PR. مقارنة الفرع `feat/port-pr7-quality-rework` مع `development-next`: 51 ahead / 9 behind، لذلك الدمج المباشر غير آمن.
- لا تزال اختبارات الواجهة والبناء الشامل غير منفذة بحسب وصف PR. لا تعِد تطبيق migrations الجودة على QA؛ الترحيلات الأصلية موجودة بالفعل في سجل QA تحت أرقامها القديمة، والأرقام الجديدة مخصصة لمسار main بعد تسوية السجل.
- لا تغييرات على main أو Production أو قاعدة QA في هذه المتابعة، ولم يتم تشغيل GitHub Actions أو نشر Worker.


## تحديث توحيد الفروع والمعاينة — 2026-12-07

- تم تحديث `main` Fast-forward إلى `41a1a61cfd0b918568eaed07f844d4d10628c519`؛ وهو نفس رأس `development-next`. GitHub compare أكد identical (0 ahead / 0 behind).
- Worker التطوير `ms-factory-erp-dev` موجود مسبقاً على Cloudflare. إعداد Workers Builds مربوط بفرع `development-next` مع auto-build مفعّل وأمر deploy يستخدم `wrangler.dev.jsonc`، ومتغيرات البناء تتجه إلى QA فقط. لم تكن هناك حاجة لتغيير الفرع في إعداد Cloudflare لأنه كان مضبوطاً بالفعل.
- تم طلب build يدوي للـcommit الموحد `41a1a61cfd0b918568eaed07f844d4d10628c519`، Build UUID `1a8609ad-5219-4133-a2a5-10d6f0734b51`. آخر حالة مقروءة queued؛ لم يبدأ البناء بعد، فلا يُعلن نجاح النشر أو تحديث محتوى المعاينة قبل التحقق من النتيجة.
- آخر build سابق على `a8267a8` انتهى بالفشل. يجب مراجعة نتيجة البناء الجديد عند انتهائه.
- لا تغيير على Worker الإنتاج أو قاعدة Production أو QA. لا حذف للفروع ولا force-push ولا دمج PRs.
