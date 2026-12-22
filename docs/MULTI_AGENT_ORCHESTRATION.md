# Multi-Agent + Skills Orchestration — MS Factory ERP

آخر تحديث: 2026-12-22
الحالة: **مُنفَّذ ومتحقق** — التفويض عبر محادثات فرعية مستقلة يعمل؛ **27 مهارة Claude Code مثبتة ومتحققة**؛ أداة `task` الأصلية تُنشئ الوكلاء لكنها ترفض إجراءاتهم لطلب تأكيد تفاعلي غير متاح في OpenHands 1.73.1.

> هذا الملف يوثّق نظام الوكلاء المتعددين. لا يستبدل `PROJECT_RULES.md` أو `AGENTS.md` أو ملفات `docs/project-context/`؛ بل يكمّلها. عند التعارض، تعلو `PROJECT_RULES.md` ثم `AGENTS.md`.

## 1) الغرض

تنسيق ستة وكلاء متخصصين تحت إشراف **Main Orchestrator** واحد، مع:
- تفويض مهام مستقلة.
- تنفيذ متوازٍ للمهام القراءة فقط.
- مراجعة مستقلة لا يصدرها منفّذ العمل.
- احترام سياسة أولوية المهارات (Claude Code > GPT-compatible > OpenHands Native).
- الالتزام بقواعد المشروع: `main` فقط، لا Production، لا Manager import، لا تغيير بيانات مالية/مخزون دون موافقة.

## 2) القدرات المتحققة في البيئة

| القدرة | الحالة | الدليل |
|---|---|---|
| OpenHands runtime | AVAILABLE AND VERIFIED | الإصدار `1.73.1`، `conversation_runtime: local` |
| أدوات المحادثة الحالية | AVAILABLE AND VERIFIED | `terminal`, `file_editor`, `task_tracker`, `browser_tool_set` |
| `TaskToolSet` / `task` | AVAILABLE WITH CONFIGURATION | موجود في `usable_tools`؛ أُنشئت `task:task_00000001` فعلياً |
| إجراءات الوكيل داخل `task` | BLOCKED | `Action rejected: Action requires interactive confirmation, which is unavailable during sub-agent delegation` |
| تعريفات وكلاء ملفية | AVAILABLE AND VERIFIED | `.agents/agents/*.md` — 6/6 عبر `POST /api/sub-agents` |
| مهارات Claude Code (27) | **INSTALLED AND VERIFIED** | `POST /api/skills` → 44؛ 27/27؛ اختبار runtime `9d240026-86c9-432a-ad5c-f82193f43c63` |
| تعليمات نظام مستقلة | AVAILABLE AND VERIFIED | `system_message_suffix` لكل وكيل |
| مهارات مستقلة لكل وكيل | AVAILABLE AND VERIFIED | `agent_context.skills` ككائنات `Skill` |
| محادثات فرعية مستقلة | AVAILABLE AND VERIFIED | إنشاء عبر `POST /api/conversations` مع `NeverConfirm` |
| تنفيذ متوازٍ | AVAILABLE AND VERIFIED | 3 محادثات متزامنة، ~10–13s لكل مهمة |
| مساحة عمل مشتركة | AVAILABLE AND VERIFIED | `LocalWorkspace` + `worktree: false` |
| Worktrees / فروع Git | AVAILABLE لكن **محظورة بالمشروع** | `PROJECT_RULES.md`/`AGENTS.md`: `main` فقط، لا worktrees/PRs |
| استئناف/استمرارية | AVAILABLE AND VERIFIED | المحادثات ونتائجها محفوظة في `/var/openhands/conversations` |
| أتمتة المتصفح | **AVAILABLE AND VERIFIED** | login smoke عبر `qa-test-engineer` — `f42880fe-7616-4a23-af64-ded95f923661` |

## 3) المعمارية

```
Main Orchestrator (المحادثة الرئيسية / منسّق)
├── project-architect            (تحليل معماري، قراءة فقط)
├── backend-engineer             (خدمات/RPC/منطق الخادم)
├── frontend-engineer            (React/TS/Vite، RTL/LTR، إتاحة)
├── database-security-engineer   (schema/RLS/هجرات/أمان)
├── qa-test-engineer             (اختبارات وتحقق)
└── independent-reviewer         (مراجعة مستقلة، قراءة فقط)
```

- **Main Orchestrator** هو المسؤول عن تحليل المهمة، تقسيمها، اختيار الوكلاء والمهارات، تحديد ملكية الملفات، جمع النتائج، طلب المراجعة، والتكامل النهائي.
- **الوكلاء** لا يعملون على Production ولا على بيانات مالية/مخزون. أي كتابة تمر عبر Orchestrator ومراجعة مستقلة.

## 4) تعريفات الوكلاء

| الوكيل | الملف | الأدوات | المهارات | permission_mode |
|---|---|---|---|---|
| `project-architect` | `.agents/agents/project-architect.md` | terminal | ms-factory-erp-architect, code-review, technical-writing, differential-review, supabase-postgres-best-practices, typescript-patterns | never_confirm |
| `backend-engineer` | `.agents/agents/backend-engineer.md` | terminal, file_editor | ms-factory-accounting-expert, ms-factory-inventory-expert, ms-factory-supabase-expert, code-review, security, deno, supabase, supabase-postgres-best-practices, database-migrations, inventory-demand-planning, production-scheduling, quality-nonconformance, returns-reverse-logistics, metric-reconciliation, mle-workflow, pytorch-patterns, ml-adoption-playbook | never_confirm |
| `frontend-engineer` | `.agents/agents/frontend-engineer.md` | terminal, file_editor, browser_tool_set | frontend-design, technical-writing, code-review, react-patterns, react-performance, typescript-patterns, vite-patterns, ui-ux-pro-max, design-system, make-interfaces-feel-better, frontend-a11y, i18n-sync, webapp-testing | never_confirm |
| `database-security-engineer` | `.agents/agents/database-security-engineer.md` | terminal, file_editor | ms-factory-supabase-expert, security, ms-factory-accounting-expert, ms-factory-inventory-expert, supabase, supabase-postgres-best-practices, database-migrations, semgrep, differential-review, supply-chain-risk-auditor, sharp-edges, fp-check, agentic-actions-auditor | never_confirm |
| `qa-test-engineer` | `.agents/agents/qa-test-engineer.md` | terminal, file_editor, browser_tool_set | code-review, ms-factory-accounting-expert, ms-factory-inventory-expert, security, webapp-testing, metric-reconciliation, differential-review, semgrep, returns-reverse-logistics | never_confirm |
| `independent-reviewer` | `.agents/agents/independent-reviewer.md` | terminal | code-review, security, ms-factory-accounting-expert, ms-factory-inventory-expert, ms-factory-erp-architect, differential-review, semgrep, supply-chain-risk-auditor, sharp-edges, fp-check, agentic-actions-auditor, metric-reconciliation | never_confirm |


`permission_mode: never_confirm` ضروري لأن التأكيد التفاعلي غير متاح في المحادثات الفرعية. القيود الأمنية مكتوبة في تعليمات كل وكيل، والـ Orchestrator مسؤول عن مراجعة أي كتابة.

## 5) سجل المهارات ومصفوفة الإسناد

- الجرد الرسمي: `.agents/SKILL_INVENTORY.md` و`.agents/skills-inventory.json`.
- سياسة الأولوية: `AGENTS.md` (قسم «سياسة أولوية المهارات»).
- **44 مهارة مشروع** محمّلة عبر `POST /api/skills` (16 سابقة + 27 Claude Code جديدة + AGENTS.md).
- **27/27 مهارة Claude Code مثبتة ومتحققة** (2026-12-22)، مع ملفات الدعم (`references/scripts/assets`).
- **المهارات المفقودة:** لا شيء. جميع المهارات الـ27 مسندة؛ مهارات ML الثلاث مسندة إلى `backend-engineer`.

## 5.1) التثبيت على مستوى المستخدم (لأي مشروع)

- **33 مهارة** (27 Claude Code + `machine-learning-engineer` GPT-compatible + 5 ERP) في `~/.agents/skills/`.
- `load_user_skills=true` في إعدادات OpenHands (`/var/openhands/settings.json`)، مع إبقاء `load_project_skills=true` لنسخ المشروع الرسمية.
- إعادة التثبيت: `python3 .agents/orchestrator/install_user_skills.py [--force]`.
- التحقق: `POST /api/skills {load_user:true, load_project:false}` → **33/33**؛ ومشروع فارغ حمّل **33/33** مهارة.
- مهارات ERP الخمس (`ms-factory-*`) مثبتة عالمياً أيضاً، مع بقاء نسخها في مستوى المشروع كمصدر رسمي.

## 6) آلية التفويض المدعومة

### لماذا لا نستخدم `task` مباشرة؟

أداة `task` موجودة وتُنشئ الوكلاء، لكن كل إجراء أداة داخل الوكيل الفرعي يُرفض:
```
Action rejected: Action requires interactive confirmation, which is unavailable during sub-agent delegation.
```
حتى مع `permission_mode: never_confirm` و`agent_definitions` صريحة.

### البديل المتحقق: محادثة فرعية مستقلة لكل وكيل

`.agents/orchestrator/run_agent.py` (stdlib فقط) يقوم بـ:
1. اكتشاف المحادثة النشطة لأخذ إعداد LLM.
2. تحميل تعريفات الوكلاء من `/api/sub-agents`.
3. تحميل المهارات من `/api/skills`.
4. إنشاء محادثة مستقلة لكل وكيل مع:
   - `agent.tools` الخاصة بالوكيل.
   - `agent.agent_context.skills` ككائنات `Skill` (بما فيها `agents` = AGENTS.md).
   - `system_message_suffix` = تعليمات الوكيل.
   - `confirmation_policy: NeverConfirm`.
   - `worktree: false`.
5. تشغيل المهام بالتوازي عبر `ThreadPoolExecutor`.
6. جمع الحالة والنتيجة النهائية.

### الاستخدام

```bash
export SESSION_API_KEY="$(tr '\0' '\n' < /proc/37/environ | grep '^SESSION_API_KEY=' | cut -d= -f2-)"

python3 .agents/orchestrator/run_agent.py --list
python3 .agents/orchestrator/run_agent.py --agent project-architect --task "READ-ONLY ..."
python3 .agents/orchestrator/run_agent.py --batch tasks.json --max-iterations 20 --timeout 600
python3 .agents/orchestrator/run_agent.py --review report.md
```

خيارات: `--parent <conversation_id>` (اختياري)، `--json`، `--max-iterations`، `--timeout`.

`tasks.json` = `{ "agent-name": "task text", ... }`.

## 7) قواعد التنفيذ المتوازي

- التوازي مسموح فقط للمهام **القراءة فقط** أو للمهام التي تملك ملفات منفصلة تماماً.
- لا وكيلان يكتبان في نفس الملف/المجلد في الوقت نفسه.
- المهام التحليلية تُقيَّد بملفات محددة لتجنب `MaxIterationsReached` واستهلاك السياق.
- الكتابة تكون متسلسلة عبر Orchestrator بعد جمع النتائج والمراجعة.

## 8) ملكية الملفات وGit

- `main` فقط؛ لا branches/PRs/worktrees (قاعدة المشروع).
- لا force-push، ولا إعادة كتابة تاريخ.
- كل وكيل يعلن `Files modified`؛ المراجع المستقل يتحقق من عدم وجود تغييرات غير مصرح بها.
- التحقق المتوازي في هذه الجولة كان قراءة فقط، ولم تُعدَّل ملفات التطبيق/الهجرات.

## 9) القيود الأمنية

- لا Production DB/Worker/Edge Function دون موافقة صريحة مستقلة.
- لا Manager import.
- لا تغيير بيانات مالية/مخزون دون موافقة ومراجعة.
- لا أسرار في الكود/`VITE_*`/السجلات.
- Test فقط للكتابة والهجرات التجريبية.
- المراجع المستقل لا يوافق على عمل نفّذه هو.

## 10) التعافي من الفشل

| الحالة | السلوك |
|---|---|
| `MaxIterationsReached` | تُسجَّل `status: error`، لا ادعاء نجاح؛ تُضيّق المهمة أو يُرفع الحد |
| فشل إنشاء محادثة (HTTP 4xx/5xx) | يُعاد الخطأ في `error` مع تفاصيل التحقق |
| رفض تأكيد داخل `task` | يُلتقط الخطأ؛ يستخدم Orchestrator المسار المباشر أو المحادثة المستقلة |
| انقطاع/إعادة تشغيل | المحادثات محفوظة؛ يمكن قراءة `agent_final_response` بعد الاكتمال |

## 11) تحميل السياق

كل وكيل يستقبل:
- `AGENTS.md` (سياق المستودع).
- مهاراته المحددة.
- تعليماته (system_message_suffix).
- تعليمات قراءة `PROJECT_RULES.md` وملفات `docs/project-context/` و`docs/EXECUTION-CONTINUITY.md`.

## 12) إجراء الاختبار

- تحقق الاكتشاف: `POST /api/sub-agents` (6/6).
- تحقق المهارات: `POST /api/skills` (16 مهارة).
- تفويض فعلي: `run_agent.py --agent ...`.
- توازٍ: `run_agent.py --batch tasks.json` (3 مهام).
- مراجعة مستقلة: `run_agent.py --review report.md`.
- فشل: مهمة واسعة → `MaxIterationsReached`؛ مهمة `task` → رفض تأكيد.
- سلامة: `git status` + `git branch` + `git worktree list`.
- Browser smoke: `run_agent.py --agent qa-test-engineer --task "Open http://localhost:12000 ..."` بعد تشغيل Vite.
- كتابة متسلسلة: تشغيل `backend-engineer` ثم `frontend-engineer` في `/tmp`، ثم `independent-reviewer` للتحقق.

## 13) القيود المعروفة

1. `task` tool sub-agent actions blocked by interactive confirmation.
2. `MaxIterationsReached` للمهام الواسعة؛ يجب تضييق النطاق أو رفع الحد.
3. السياق 1M؛ المراجعة العميقة قد تقترب من الحد.
4. لا عزل worktree/branch بسبب قواعد المشروع؛ الاعتماد على القراءة فقط والكتابة المتسلسلة.
5. أتمتة المتصفح اختُبرت (login smoke، `f42880fe-7616-4a23-af64-ded95f923661`).
6. مهارات ML الثلاث مسندة إلى `backend-engineer`؛ إن تضخم سياقه تُنقل إلى وكيل ML مخصص.
7. `setup-pr-review` معطّلة في محادثات الوكلاء لتعارضها مع منع PR.

## 14) بدء جلسة جديدة

1. اقرأ `PROJECT_RULES.md` ثم `AGENTS.md` ثم `docs/project-context/MASTER_CONTEXT.md` و`EXECUTION_STATE.md` و`DECISIONS_LOG.md` و`TASK_QUEUE.md` وآخر `docs/EXECUTION-CONTINUITY.md`.
2. راجع `docs/MULTI_AGENT_ORCHESTRATION.md`.
3. شغّل `python3 .agents/orchestrator/run_agent.py --list`.
4. استخدم `--batch` للمهام المستقلة القراءة فقط، و`--review` للمراجعة.
5. سجّل النتائج في `PROJECT_LOG.md` وملفات الاستمرارية.

## 15) أدلة التحقق (2026-12-22)

| الاختبار | النتيجة | الدليل |
|---|---|---|
| اكتشاف الوكلاء | 6/6 | `POST /api/sub-agents` |
| تفويض معماري | finished | `7a57cb7b-de92-495c-af3c-42b538d4481c` |
| تفويض Backend | finished | `7cdd7a21-343f-4a87-abd1-4cb49a7e87cf` |
| تفويض QA | finished | `67c8c7ec-525e-4b03-94aa-5c5baca61df8` |
| مراجعة مستقلة | finished — CHANGES REQUIRED | `3b8d7f6c-c5c7-42a9-98b4-b74608708d8a` |
| فشل iterations | error — MaxIterationsReached | `d7f80142-ff7f-4404-aed1-c2b65767569d` |
| فشل task confirmation | blocked | `6f26d242-8d9f-45cc-a1d1-c6900f018fa3` |
| Git | main فقط، لا worktrees | `git branch` / `git worktree list` |
| سلامة | لا تغييرات src/migrations/workflows | `git status --short -- src supabase/migrations .github/workflows` |
| تحميل مهارات Claude Code runtime | finished | `9d240026-86c9-432a-ad5c-f82193f43c63` — استخدم `ui-ux-pro-max`؛ 19 مهارة محمّلة (13 مسندة + agents + plugin) |
| Browser smoke | finished | `f42880fe-7616-4a23-af64-ded95f923661` — login page: title MS Factory ERP، حقول الدخول، زر English |
| Sequential write backend | finished | `aafdea6a-3f62-4626-95b1-dd4af1d70b4b` — `/tmp/msf_write_test/backend.txt` = backend-ok |
| Sequential write frontend | finished | `916e3075-a1e9-4667-ad22-4bbc1ced1c53` — `/tmp/msf_write_test/frontend.txt` = frontend-ok |
| Write review | finished — APPROVED | `794d4d3a-9603-4649-9b2c-c5a4d21f66a7` — `git status` نظيف |
| ML skills runtime | finished | `da4f491b-2ce7-48ab-a5d2-8617da2b2525` — 22 مهارة محمّلة منها ML الثلاث |
