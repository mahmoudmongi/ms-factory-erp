# SKILL_INVENTORY — MS Factory ERP

> سياسة الأولوية الملزمة موجودة في `AGENTS.md` (قسم «سياسة أولوية المهارات»). هذا الملف هو الجرد الرسمي للمصدر والفئة والأولوية والحالة. **لا تُستنتج الأولوية من اسم المجلد.**

آخر تحديث: 2026-12-22

## سلّم الأولوية

| الأولوية | الفئة | الوصف |
|---|---|---|
| 1 | Claude Code Skills | أعلى أولوية — المصادر الخمسة المحددة |
| 2 | GPT-compatible Skills | أولوية ثانية — مهارات GPT/Codex أو Generic Agent Skills |
| 3 | OpenHands Native Skills | أولوية ثالثة — مهارات OpenHands الرسمية + المخصصة للمشروع |

## المهارات المثبتة حالياً

| المهارة | المصدر | الفئة | الأولوية | الحالة | ملاحظات |
|---|---|---|---|---|---|
| `agent-memory` | OpenHands/extensions | Memory / Platform | 3 | مثبتة | trigger: `/remember` |
| `code-review` | OpenHands/extensions | Software Engineering / Review | 3 | مثبتة | triggers: `/codereview` |
| `code-simplifier` | OpenHands/extensions | Software Engineering / Refactoring | 3 | مثبتة | trigger: `/simplify` |
| `deno` | OpenHands/extensions | Runtime / Deno | 3 | مثبتة | triggers: `deno` |
| `frontend-design` | OpenHands/extensions | UI/UX | 3 | مثبتة | مشتقة من Anthropic |
| `github-actions` | OpenHands/extensions | CI/CD | 3 | مثبتة | triggers: `github actions` |
| `npm` | OpenHands/extensions | Package Management | 3 | مثبتة | trigger: `npm` |
| `security` | OpenHands/extensions | Security | 3 | مثبتة | triggers: security/auth/permissions... |
| `skill-creator` | OpenHands/extensions | Meta / Skill Authoring | 3 | مثبتة | — |
| `technical-writing` | OpenHands/extensions | Documentation | 3 | مثبتة | — |
| `machine-learning-engineer` | jshearin01/agent-skills | Machine Learning | 2 | مثبتة | Generic AgentSkill (GPT-compatible) |
| `ms-factory-erp-architect` | ms-factory-erp (custom) | ERP / Architecture | 3 | مثبتة | خاصة بالمشروع |
| `ms-factory-supabase-expert` | ms-factory-erp (custom) | Database / Supabase | 3 | مثبتة | خاصة بالمشروع |
| `ms-factory-accounting-expert` | ms-factory-erp (custom) | ERP / Accounting | 3 | مثبتة | خاصة بالمشروع |
| `ms-factory-inventory-expert` | ms-factory-erp (custom) | ERP / Inventory & Manufacturing | 3 | مثبتة | خاصة بالمشروع |
| `ms-factory-ml-expert` | ms-factory-erp (custom) | ML / ERP Forecasting | 3 | مثبتة | خاصة بالمشروع |
| `agent-readiness-report` | OpenHands/extensions (plugin `onboarding`) | Meta / Onboarding | 3 | مثبتة | plugin |
| `improve-agent-readiness` | OpenHands/extensions (plugin `onboarding`) | Meta / Onboarding | 3 | مثبتة | plugin |
| `setup-agents-md` | OpenHands/extensions (plugin `onboarding`) | Meta / Onboarding | 3 | مثبتة | plugin |
| `setup-openhands` | OpenHands/extensions (plugin `onboarding`) | Meta / Onboarding | 3 | مثبتة | plugin |
| `setup-pr-review` | OpenHands/extensions (plugin `onboarding`) | Meta / PR Review | 3 | معطّلة | `disabled_skills` — متعارضة مع منع PR |

## مهارات Claude Code المثبتة (الأولوية 1 — متحقق 2026-12-22)

| المهارة | المصدر | الفئة | الأولوية | الحالة |
|---|---|---|---|---|
| `react-patterns` | affaan-m/everything-claude-code | Software Engineering / React | 1 | مثبتة |
| `react-performance` | affaan-m/everything-claude-code | Software Engineering / React Performance | 1 | مثبتة |
| `typescript-patterns` | affaan-m/everything-claude-code | Software Engineering / TypeScript | 1 | مثبتة |
| `vite-patterns` | affaan-m/everything-claude-code | Software Engineering / Vite | 1 | مثبتة |
| `webapp-testing` | anthropics/skills | Software Engineering / Testing | 1 | مثبتة |
| `supabase` | supabase/agent-skills | Database / Supabase | 1 | مثبتة |
| `supabase-postgres-best-practices` | supabase/agent-skills | Database / PostgreSQL | 1 | مثبتة |
| `database-migrations` | affaan-m/everything-claude-code | Database / Migrations | 1 | مثبتة |
| `inventory-demand-planning` | affaan-m/everything-claude-code | ERP / Demand Planning | 1 | مثبتة |
| `production-scheduling` | affaan-m/everything-claude-code | ERP / Manufacturing | 1 | مثبتة |
| `returns-reverse-logistics` | affaan-m/everything-claude-code | ERP / Returns | 1 | مثبتة |
| `quality-nonconformance` | affaan-m/everything-claude-code | ERP / Quality | 1 | مثبتة |
| `metric-reconciliation` | affaan-m/everything-claude-code | ERP / Financial Reporting | 1 | مثبتة |
| `mle-workflow` | affaan-m/everything-claude-code | Machine Learning / MLOps | 1 | مثبتة |
| `pytorch-patterns` | affaan-m/everything-claude-code | Machine Learning / PyTorch | 1 | مثبتة |
| `ml-adoption-playbook` | affaan-m/everything-claude-code | Machine Learning / Adoption | 1 | مثبتة |
| `differential-review` | trailofbits/skills | Security / Code Review | 1 | مثبتة |
| `semgrep` | trailofbits/skills | Security / SAST | 1 | مثبتة |
| `supply-chain-risk-auditor` | trailofbits/skills | Security / Supply Chain | 1 | مثبتة |
| `sharp-edges` | trailofbits/skills | Security / API Safety | 1 | مثبتة |
| `fp-check` | trailofbits/skills | Security / False Positives | 1 | مثبتة |
| `agentic-actions-auditor` | trailofbits/skills | Security / GitHub Actions | 1 | مثبتة |
| `ui-ux-pro-max` | nextlevelbuilder/ui-ux-pro-max-skill | UI/UX / Design Intelligence | 1 | مثبتة |
| `design-system` | nextlevelbuilder/ui-ux-pro-max-skill | UI/UX / Design System | 1 | مثبتة |
| `make-interfaces-feel-better` | affaan-m/everything-claude-code | UI/UX / Polish | 1 | مثبتة |
| `frontend-a11y` | affaan-m/everything-claude-code | UI/UX / Accessibility | 1 | مثبتة |
| `i18n-sync` | affaan-m/everything-claude-code | UI/UX / i18n & RTL | 1 | مثبتة |

## إضافات اختيارية (لا تُثبّت تلقائياً)

| المهارة | المصدر | الفئة | الأولوية | الحالة |
|---|---|---|---|---|
| `change-impact` | affaan-m/everything-claude-code | Software Engineering / Impact Analysis | 1 | اختياري |
| `module-regression` | affaan-m/everything-claude-code | Software Engineering / Regression | 1 | اختياري |
| `audit-context-building` | trailofbits/skills | Security / Audit Context | 1 | اختياري |
| `cvss-scoring` | trailofbits/skills | Security / Scoring | 1 | اختياري |
| `ms-factory-erp-forecasting` | ms-factory-erp (custom) | ML / ERP Forecasting | 3 | مقترح (custom) |

## مهارات OpenHands العامة (غير مثبتة في المشروع)

- متاحة من السجل العام عند الحاجة، وتُعدّ **OpenHands Native (أولوية 3)**.
- لا تُثبّت تلقائياً في المشروع، ولا تسبق أي مهارة Claude Code أو GPT-compatible مناسبة.

## ملاحظات التوافق

- حقول Claude Code الخاصة (`allowed-tools`، `argument-hint`، `metadata`) تُحفظ ولا يفسّرها OpenHands كقيود تنفيذ.
- ملفات `agents/openai.yaml` وسكربتات المهارات تُحفظ كملفات داعمة، ولا تُنفّذ تلقائياً.
- hooks/commands/MCP الخاصة بـ Claude Code لا تُفعّل في OpenHands.
- عند تعارض أي مهارة مع `PROJECT_RULES.md`/`AGENTS.md` أو ثوابت المحاسبة/المخزون/الأمان، تعلو قواعد المشروع.

## سجل الوكلاء الفرعيين (Sub-Agent Registry) — متحقق 2026-12-22

| الوكيل | الملف | الأدوات | المهارات | permission_mode | الاكتشاف |
|---|---|---|---|---|---|
| `project-architect` | `.agents/agents/project-architect.md` | terminal | ms-factory-erp-architect, code-review, technical-writing, differential-review, supabase-postgres-best-practices, typescript-patterns | never_confirm | متحقق |
| `backend-engineer` | `.agents/agents/backend-engineer.md` | terminal, file_editor | ms-factory-accounting-expert, ms-factory-inventory-expert, ms-factory-supabase-expert, code-review, security, deno, supabase, supabase-postgres-best-practices, database-migrations, inventory-demand-planning, production-scheduling, quality-nonconformance, returns-reverse-logistics, metric-reconciliation, mle-workflow, pytorch-patterns, ml-adoption-playbook | never_confirm | متحقق |
| `frontend-engineer` | `.agents/agents/frontend-engineer.md` | terminal, file_editor, browser_tool_set | frontend-design, technical-writing, code-review, react-patterns, react-performance, typescript-patterns, vite-patterns, ui-ux-pro-max, design-system, make-interfaces-feel-better, frontend-a11y, i18n-sync, webapp-testing | never_confirm | متحقق |
| `database-security-engineer` | `.agents/agents/database-security-engineer.md` | terminal, file_editor | ms-factory-supabase-expert, security, ms-factory-accounting-expert, ms-factory-inventory-expert, supabase, supabase-postgres-best-practices, database-migrations, semgrep, differential-review, supply-chain-risk-auditor, sharp-edges, fp-check, agentic-actions-auditor | never_confirm | متحقق |
| `qa-test-engineer` | `.agents/agents/qa-test-engineer.md` | terminal, file_editor, browser_tool_set | code-review, ms-factory-accounting-expert, ms-factory-inventory-expert, security, webapp-testing, metric-reconciliation, differential-review, semgrep, returns-reverse-logistics | never_confirm | متحقق |
| `independent-reviewer` | `.agents/agents/independent-reviewer.md` | terminal | code-review, security, ms-factory-accounting-expert, ms-factory-inventory-expert, ms-factory-erp-architect, differential-review, semgrep, supply-chain-risk-auditor, sharp-edges, fp-check, agentic-actions-auditor, metric-reconciliation | never_confirm | متحقق |

**المهارات المفقودة:** لا شيء ضمن المثبت.

**آلية التفويض المتحققة:** محادثات فرعية مستقلة عبر `.agents/orchestrator/run_agent.py` مع `NeverConfirm` و`system_message_suffix` و`Skill` كاملة. أداة `task` تُنشئ الوكلاء لكنها ترفض إجراءاتهم لطلب تأكيد تفاعلي غير متاح.
