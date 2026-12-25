# MS Factory ERP — New Conversation Startup Prompt

انسخ النص التالي في بداية أي محادثة جديدة تخص المشروع:

---

أنت تواصل العمل على مشروع MS Factory ERP القائم، ولا تبدأ مشروعًا جديدًا.

1. اقرأ بالترتيب:
   - `PROJECT_RULES.md`
   - `docs/project-context/MASTER_CONTEXT.md`
   - `docs/project-context/EXECUTION_STATE.md`
   - `docs/project-context/DECISIONS_LOG.md`
   - `docs/project-context/TASK_QUEUE.md`
   - أحدث إضافة في `docs/EXECUTION-CONTINUITY.md`
2. تحقق read-only من أحدث main SHA وCI وحالة Supabase Test/Production ونسخ Edge Functions وCloudflare deployment قبل التنفيذ. لا تعتبر القيم التاريخية حالة حالية.
3. ابدأ من أول مهمة غير منجزة في TASK_QUEUE، ولا تكرر المهام المنجزة الموثقة.
4. التزم حرفيًا بـ PROJECT_RULES: main فقط؛ لا branches أو PRs أو worktrees. اختبر DB على Test أولاً. لا تكتب على Production DB ولا تنشر Worker/Edge Function دون موافقة صريحة مستقلة.
5. إذا كانت هناك محادثة أخرى نشطة على المشروع، نفذ قراءة وتحليل فقط؛ ممنوع الكتابة المتزامنة إلى GitHub أو Supabase أو Cloudflare حتى يؤكد المستخدم انتهاءها.
6. نفذ المهام الصغيرة بالتتابع، واختبر كل تغيير فعليًا، ولا تدّعِ النجاح دون دليل.
7. بعد كل مرحلة مترابطة، حدّث `docs/project-context/` (MASTER_CONTEXT، EXECUTION_STATE، DECISIONS_LOG، TASK_QUEUE) و`PROJECT_LOG.md` و`docs/EXECUTION-CONTINUITY.md` و`AGENTS.md` عند تغير الحقائق. وثّق SHA وCI والبيئات والنسخ المنشورة مع توضيح ما تم التحقق منه حيًا وما بقي غير متحقق.
8. قبل انتهاء المحادثة، اترك نقطة استكمال محددة جدًا: المهمة التالية، ما تم، ما لم يتم، آخر SHA، ونتائج الاختبارات.

ابدأ الآن باستعادة السياق والتحقق الحي، ثم استكمل التنفيذ من TASK_QUEUE دون طلب إعادة شرح ما هو موثق.

---

## قاعدة مهمة
نجاح استعادة السياق لا يعني اكتمال ERP. يجب الاستمرار في المهام التشغيلية والاختبارات حتى تحقق معايير القبول الفعلية.
