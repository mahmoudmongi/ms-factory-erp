# 02 — REPOSITORY MAP · MS Factory ERP

**اللقطة:** `main` @ `26782c8` · 1,275 ملفًا متعقّبًا (1,293 بعد إضافة ملفات هذه الدراسة؛ بدون `.git` و`node_modules`).

## 1) الجذر (Root)
| الملف | الدور | ملاحظة تحقق |
|---|---|---|
| `index.html` | نقطة دخول Vite + meta/theme/PWA | — |
| `package.json` | 74 سكربت `check:*` + `typecheck`/`build`/`test:db`/`backup:db` | `prebuild` يشغّل `check:all` |
| `package-lock.json` | تثبيت التبعيات | 4 حزم إنتاج فقط: react, react-dom, lucide-react, @supabase/supabase-js |
| `vite.config.ts` | `host: "0.0.0.0"` + react plugin | **لا** `server.allowedHosts` ⇒ معاينة على دومين خارجي تحتاج إضافتها وإلا 403 |
| `tsconfig.json` / `tsconfig.app.json` / `tsconfig.node.json` | strict + noUnusedLocals/Parameters | — |
| `wrangler.jsonc` | Worker الإنتاج `ms-factory-erp` | يُمنع استخدامه في دورة التطوير |
| `wrangler.dev.jsonc` | Worker التطوير `ms-factory-erp-dev` | النشر التطويري عبر هذا فقط |
| `.env.example` | قالب متغيرات عامة (URL + publishable key) | `check:env-isolation` يمنع الإشارة إلى Production |
| `PROJECT_RULES.md` | القواعد الحاكمة (الفرع `main` فقط، لا PRs) | يتقدم على كل الوثائق |
| `AGENTS.md` | تعليمات الوكلاء + ثوابت محاسبية/مخزنية | — |
| `PROJECT_LOG.md` | سجل تنفيذ تاريخي (184KB) | 445/455 صفوف سجل، 491 هجرة، 156 اختبارًا |
| `README.md` | نظرة تقنية وتشغيلية | أرقام قديمة (جداول/سياسات) لا تُعتمد |
| `FINAL_*`, `PRODUCTION_READINESS_*` | تقارير جاهزية تاريخية | وثائق تاريخية، ليست حالة حالية |
| `vat-preview.html` | معاينة ضريبة مستقلة (ليست جزءًا من الحزمة) | — |
| `.gitignore` | يستثني `.env.local`, `dist`, `node_modules` | — |

## 2) `src/` — الواجهة (31,433 سطرًا في 33 ملف TSX داخل `modules` + بقية الملفات)
| المسار | الدور | الحجم |
|---|---|---|
| `main.tsx` | تهيئة + خطافات عالمية + SW (إنتاج فقط) | 60 |
| `App.tsx` | التنقل، التبويبات، الصلاحيات، بناء الصفحات | 1,035 |
| `i18n.ts` | قاموس `translations.ar`/`en`؛ `TranslationKey = keyof typeof translations.ar` | 153 |
| `lib/database.types.ts` | أنواع مولّدة من المخطط | 6,190 |
| `lib/erp.ts` | النطاق + helpers الجلب + ترجمة الأخطاء | 599 |
| `lib/queryCache.ts` | SWR-lite | ~140 |
| `lib/realtime.ts` | اشتراك فرع + تجميع | 241 |
| `lib/money.ts`, `format.ts`, `labels.ts` | عرض المبالغ/التواريخ/التسميات | — |
| `lib/pdf.ts`, `invoiceDocument.ts`, `export.ts` | طباعة/PDF/Excel | 582/721/— |
| `lib/financialReports.ts`, `partyBalances.ts`, `financialIndicators.ts` | حسابات التقارير في الواجهة (حيث لا يوجد RPC) | — |
| `lib/attachments.ts` + `components/attachments.tsx` | المرفقات (reserve/upload/finalize) | 201/364 |
| `lib/reportSource.ts`, `journalSource.ts`, `documentIntent.ts`, `createIntent.ts` | تمرير "افتح المستند المصدر" بين الوحدات | — |
| `lib/searchableSelect.ts` | ترقية كل `<select>` إلى قابل للبحث تلقائيًا | 438 |
| `lib/westernDigits.ts` | توحيد الأرقام اللاتينية | — |
| `lib/xlsxImport.ts` | استيراد Excel (بدون مكتبة خارجية) | 134 |
| `lib/attachments.ts`, `lib/branding.ts`, `lib/dashboardShortcuts.ts` | مرفقات/هوية/اختصارات | — |
| `styles.css` | طبقة الأنماط الأساسية | 1,259 |
| `mobile-ux-overrides.css` | طبقة الجوال (≤760px) | 238 |
| `ux-polish.css` | الطبقة الأخيرة (مالك أخير لكل إعلان) | 3,613 |

### 2.1 الوحدات (`src/modules/<area>/`)
| المجلد | الصفحات | الدور |
|---|---|---|
| `auth` | `AuthPage`, `PasswordUpdateModal` | دخول/تحديث كلمة مرور (مستوردتان مباشرة) |
| `dashboard` | `DashboardPage`, `DocumentQuickEditModal`, `dashboardDrilldown.ts` | لوحة تحكم + كروت + رسوم + تنقيب |
| `trading` | `TradingPage` (حاوية) + `SalesInvoicePage`, `PurchaseInvoicePage`, `SalesDeliveryPage`, `PurchaseReceivingPage`, `ReturnsPage`, `QuotationsPage` | المبيعات والمشتريات وسلاسل العمل |
| `products` | `ProductsPage`, `ProductExcelImport` | الأصناف + استيراد Excel |
| `warehouses` | `WarehousesPage` | المخازن |
| `inventory` | `InventoryPage` (5 تبويبات: movements/balances/valuation/transfers/counts) | حركات وأرصدة المخزون |
| `parties` | `PartiesPage` | العملاء/الموردون/المتعهدون |
| `production` | `ProductionPage` (kind=inHouse|subcontracting|quality), `InternalProductionPage`, `SubcontractingPage`, `ProductionStagesPage`, `QualityPage` | التصنيع والتعهيد والجودة |
| `accounting` | `AccountingPage`, `BudgetsPage`, `FixedAssetsPage` | القيود/دليل الحسابات/الفترات/الموازنات/الأصول |
| `treasury` | `TreasuryPage` (تبويبات: vouchers/transfers/accounts/statement) | الخزينة والبنوك والمحافظ |
| `hr` | `HRPage` | الموظفون/الحضور/الرواتب |
| `reports` | `ReportsPage`, `MovementTimelinePage` | 24 تقريرًا + سجل الحركات |
| `users` | `UsersPage` | المستخدمون والصلاحيات |
| `settings` | `SettingsPage` (9 تبويبات), `ErrorLogsPage`, `ManagerCsvIntake` | الإعدادات وأدوات الاستيراد وسجل الأخطاء |
| `units` | `UnitsPage` | وحدات القياس |

### 2.2 المكوّنات المشتركة (`src/components/`)
`BarcodeCameraScanner`, `ConfirmDialog`, `DateInput`, `DateRangeFilter`, `ExcelImportButton`, `GlobalContainsFilter`, `MoneyInput`, `NotificationBell`, `PlaceholderSelect`, `ProductPicker`, `ReportSourceDetail`, `SearchSelect`, `ShareDocumentMenu`, `SortDirectionButton`, `SortableOrderList`, `TableColumnPicker`, `WorkspaceErrorBoundary`, `attachments`.

## 3) `supabase/`
| المسار | المحتوى | العدد |
|---|---|---|
| `migrations/` | الهجرات (ختم 14 رقمًا + اسم) | **491** |
| `functions/username-login/` | Deno: دخول بالاسم + حد محاولات + CORS allowlist | — |
| `functions/admin-create-user/` | Deno: إنشاء/تعديل مستخدم بصلاحية خادمية + rollback | — |
| `functions/deno.json`, `deno.lock` | تبعيات Deno | — |
| `seed.sql` | بيانات البداية (منشأة/فرع/مخازن/دليل حسابات…) | — |
| `audit/production_integrity.sql`, `audit/accounting_cycle_checks.sql` | تدقيق **قراءة فقط** | — |
| `cleanup/` | سكربتات تشخيص/تنظيف يدوية (test_*.sql) | ~100 ملف |
| `tests/*.sql`, `tests/purchase-invoice-manual-pool.test.mjs` | بوابات قبول يدوية + اختبار CI إضافي | 8 |

## 4) `scripts/` — 74 فحص عقد + أدوات
| الفئة | أمثلة |
|---|---|
| أمان/بيئة | `check-env-isolation`, `check-env-isolation-tests`, `check-user-management-security`, `check-migrations` |
| محاسبة | `check-payroll-accounting`, `check-invoice-settlement`, `check-credit-limits`, `check-auto-post-derived-invoices`, `check-posted-invoice-edit`, `check-party-balances-vouchers`, `check-accounting-table-sorting` |
| مخزون/تصنيع | `check-inventory-workflows`, `check-manufacturing-units`, `check-direct-purchase-units`, `check-direct-sales-units`, `check-phase2-auto-stock`, `check-purchase-warehouse-routing`, `check-subcontracting-legacy-safety` |
| واجهة/UX | `check-css-conflicts`, `check-mobile-layout`, `check-picker-accessibility`, `check-printable-a4`, `check-table-column-picker`, `check-name-only-dropdowns` |
| أداء/كاش | `check-query-cache`, `check-reference-cache`, `check-reference-preload`, `check-perf-truncation`, `check-login-performance`, `perf-scale` |
| تقارير/تصدير | `check-export-pagination`, `check-invoice-register-server-query`, `check-return-register-server-pagination`, `check-trade-order-register`, `check-report-row-details` |
| استيراد مانجر | `check-manager-import`, `check-manager-csv-date`, `check-manager-import-review`, `check-manager-cost-accounting`, `check-manager-code-display` |
| أدوات | `backup-db.mjs`, `perf-scale.mjs` |

## 5) `tests/db/` — بوابات PGlite
`harness.mjs` (تشغيل كل الهجرات + `shims.sql`/`shims-post.sql` + `DATA_DEPENDENT_MIGRATIONS` المتخطاة), و28 ملف اختبار يغطي: accounting, settlement-rpc, returns, fifo-aging, full-cost, manufacturing-unit-cost, hr_payroll, wallet*, quality*, rls-permissions, table-privileges, frontend-schema-contract, server-aggregation-c3, report-aggregates, product-*, quotations, notifications, login-rate-limit, draft-*, expense-voucher, external-production-stage-guards, final-parity-contracts.

## 6) `.github/workflows/` — 22 ملفًا
| العملية | الملفات |
|---|---|
| تحقق | `ci.yml` (build + edge-functions + db-invariants), `perf-test.yml`, `keepalive.yml` |
| نشر | `production-deploy.yml` (يدوي), `preview-deploy.yml` (يدوي حاليًا), `deploy-functions.yml`, `deploy-username-login.yml`, `test-deploy-username-login.yml` |
| قاعدة البيانات | `production-migrate.yml`, `test-migrate.yml`, `schema-compare.yml`, `schema-parity-dump.yml`, `production-parity-dryrun.yml`, `production-audit.yml`, `test-sql-read.yml` |
| تنظيف/إصلاح (Test فقط) | `test-cleanup.yml` (`confirm=CLEAN_TEST`), `test-reset-defaults.yml` (`confirm=RESET_TEST_DEFAULTS`), `test-data-repair.yml`, `test-import-mj56.yml` |
| نسخ احتياطي | `backup.yml` (B2 + `PRODUCTION_DATABASE_URL`) |
| إعدادات | `supabase-auth-config.yml`, `supabase-config-report.yml` |

## 7) `.agents/` و`.opencode/` و`.openhands/`
| المسار | المحتوى |
|---|---|
| `.agents/skills/` | 43 مهارة (Claude Code + ERP مخصصة: accounting/inventory/supabase/architect/ml) |
| `.agents/agents/` | 6 وكلاء هندسيين (backend, database-security, frontend, reviewer, architect, qa) |
| `.agents/orchestrator/` | `run_agent.py`, `install_user_skills.py` |
| `.agents/SKILL_INVENTORY.md` + `skills-inventory.json` | جرد رسمي للمهارات وأولوياتها |
| `.opencode/agents/` | `erp-architect`, `erp-coder`, `erp-auditor`, `ui-builder`, `invoice-extractor`, `vision-fallback` |
| `.openhands/memory/` | ذاكرة المشروع (حقائق تشغيلية/محاسبية تراكمية) |

## 8) `docs/` — 55 ملفًا قبل هذه الدراسة
| المجموعة | أمثلة |
|---|---|
| معمارية/قرارات | `ARCHITECTURE.md`, `DESIGN_FOUNDATION.md`, `project-context/{MASTER_CONTEXT,DECISIONS_LOG,EXECUTION_STATE,TASK_QUEUE,NEW_CHAT_PROMPT}.md` |
| بيئات/نشر | `DATABASE_ENVIRONMENTS.md`, `ENVIRONMENT_SWAP_2026-12-24.md`, `SUPABASE_CUTOVER_CHECKLIST_2026-12-25.md`, `BACKUP_RUNBOOK.md`, `MIGRATION_LEDGER_MAP.csv`, `MIGRATION_LEDGER_RECONCILIATION.md` |
| دورات عمل | `MANUFACTURING_ROUTING.md`, `RETURNS_WORKFLOW.md`, `QUALITY-REWORK-WORKFLOW.md`, `INTERNAL_PRODUCTION_RECEIPTS.md`, `PURCHASE-WAREHOUSE-ROUTING-AR.md`, `PHASE2-AUTO-STOCK-PLAN-AR.md` |
| محاسبة/تدقيق | `audit/06-ACCOUNTING-AUDIT-2026-12-13.md`, `ACCOUNTING_RECONCILIATION_LEDGER_REVIEW.md`, `COA_REVIEW_2026-12-15.md`, `MANAGER_ERP_RECONCILIATION_20261219.md`, `STOCK_MOVEMENTS_REVIEW_2026-12-24.md` |
| UX | `UX_REVIEW_DESKTOP_MOBILE.md`, `UI_UNIFICATION_TRACKER.md`, `REFERENCE-UX-PERFORMANCE-ROADMAP-AR.md` |
| جاهزية | `DELIVERY_ROADMAP.md`, `FINAL_DELIVERY_REVIEW_2026-12-21.md`, `UAT_2026-12-21.md` |

## 9) `public/`
`sw.js` (قشرة التطبيق فقط، إنتاج فقط), `_headers`, `manifest.webmanifest`, `icons/*`.

## 10) خرائط سريعة
- **تريد أن تعدّل شاشة؟** `src/modules/<area>/<Page>.tsx` + `src/i18n.ts` + `src/ux-polish.css` (بترتيب المالك الوحيد).
- **تريد تعديل منطق ترحيل؟** `supabase/migrations/<new>.sql` (غلاف `public` + `private` impl) ثم `npm run test:db`.
- **تريد تعديل تقرير؟** `src/modules/reports/ReportsPage.tsx` + RPC في `supabase/migrations` (لا يوجد محرك تقارير منفصل).
- **تريد تعديل صلاحية؟** `permissions`/`role_permissions`/`user_module_access` + سياسات RLS + `App.tsx` (`moduleAccessLevels`) معًا.
