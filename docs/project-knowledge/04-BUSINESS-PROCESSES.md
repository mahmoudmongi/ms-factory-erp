# 04 — BUSINESS PROCESSES · MS Factory ERP

كل دورة أدناه موثّقة بنفس القالب: من أين تبدأ → الشروط → الصلاحيات → الجداول → القيود/الحركات → الأثر المحاسبي والمخزني → الإلغاء/التعديل → منع التكرار → الحالات الاستثنائية → الاختبار الذي يثبتها.

> **قاعدة عرض عامة تنطبق على كل الدورة:** لا أثر مخزني أو محاسبي للمسودة. الأثر يبدأ عند `post` (استثناء موثّق: `post_sales_delivery` و`post_purchase_receipt` تحرّك المخزون فقط بلا قيد).

---

## 1) فاتورة بيع مباشرة (Direct Sales Invoice)
| البند | التفصيل |
|---|---|
| نقطة البدء | `SalesInvoicePage` → `create_sales_invoice_one_step` (مسودة+ترحيل فوري) أو إنشاء مسودة ثم `post_sales_invoice` |
| البيانات المطلوبة | طرف من نوع customer، مخزن نشط في الفرع، سطور بمنتج/كمية/سعر/وحدة، معدل تحويل للوحدة، `exchange_rate>0` |
| شروط القبول | مخزن نشط؛ تخصيصات تغطي كل كمية سطر بالكامل؛ لا خلط بين تخصيص تسليم وتخصيص مباشر؛ كمية متاحة كافية؛ إجمالي موجب؛ خصم رأس `<` إجمالي السطور |
| الصلاحيات | `sales.post` **و** `accounting.journal.post` على فرع المستند |
| الجداول | `documents`, `document_lines`, `sales_invoices`, `sales_invoice_allocations`, `stock_movements`, `journals`, `journal_lines`, `audit_log` |
| الحركات | سطر `stock_movements(movement_type='sales_invoice', quantity_out)` لكل تخصيص، مع `unit_cost` من FIFO |
| القيد | مدين `1200` (الإجمالي − الخصم + ضريبة إن وجدت) / دائن `4100` (إجمالي − خصم، ناقص ضريبة الشامل عند التضمين) / [مدين `6120` للخصومات] / [دائن `2200` لضريبة المخرجات] / مدين `5100` مقابل دائن `1300`/`1320`/`1330` حسب `product_kind` |
| منع المكرر | `status='draft'` شرط + `FOR UPDATE` على المستند + `FOR UPDATE` على تخصيصات/الطرف + advisory lock لكل (مخزن، صنف، متغيّر) |
| الرفض | فترة مالية ≠ 1 مفتوحة؛ مخزون غير كافٍ (`23514`)؛ تجاوز حد ائتمان العميل؛ حساب غير مهيّأ |
| التعديل/الإلغاء | `edit_posted_sales_invoice` (قيد عكسي + قيد بديل داخل نفس العملية) أو `cancel_sales_invoice` — ممنوع العكس من شاشة القيود العامة |
| الاختبارات | `tests/db/accounting.test.mjs` (تعديل فاتورة مرحّلة مع خصم رأس ACC-H01)، `check-direct-sales-units`, `check-credit-limits`, `check-posted-invoice-edit` |

## 2) أمر بيع ← تسليم ← فاتورة
| البند | التفصيل |
|---|---|
| البدء | `sales_order` (مستند) ← `create_sales_delivery_draft` ← `post_sales_delivery` ← `create_sales_invoice_draft` (تخصيص لسطور التسليم) ← `post_sales_invoice` |
| السلوك المؤكد | `post_sales_delivery`/`apply_sales_delivery_posting` تُنشئ **حركة مخزون فقط** بلا قيد؛ تكلفة FIFO تُحفظ في `sales_delivery_costs.unit_cost` لكل سطر |
| القيد | يُنشأ كاملًا عند ترحيل الفاتورة، و`v_cogs` يُقرأ من `sales_delivery_costs` (لا يُعاد حسابه) |
| الشروط | لا تُفوتَرة كمية أكبر من المسلَّمة؛ لا تُرحَّل فاتورة على تسليم غير مرحّل أو من أمر بيع آخر |
| الإلغاء | إلغاء مسودة التسليم (`cancel_sales_delivery`)؛ التسليم المرحّل يُصحح بقيد عكسي/إرجاع لا بحذف |
| الاختبارات | `tests/db/operations.test.mjs` + `check-operational-workflows` |

## 3) فاتورة شراء مباشرة (Direct Purchase Invoice)
| البند | التفصيل |
|---|---|
| البدء | `create_purchase_invoice_one_step` / `post_purchase_invoice` |
| الشروط | مخزن استلام نشط؛ كل كمية مقبولة مخصّصة للمخزون؛ `unit_cost`/`unit_code`/`conversion_to_base` مكتملة؛ `received_quantity` لا تُفوتر أكثر من المقبول |
| القيد | مدين `1300`/`1320`/`1330` (قيمة المخزون + الشحن المرسمل) / دائن `2100` (الإجمالي + ضريبة غير الشاملة) / [مدين `1210` ضريبة مدخلات] / [دائن `2240` شحن مستحق] / [دائن `4910` خصم مشتريات مكتسب] |
| مطابقة القيمة | يجب أن تساوي قيمة المخزون (صافي الفاتورة + الشحن) بهامش **0.02** أو أن يفسّر الفرق خصم الرأس |
| حارس ازدواج | ACC-H12: فاتورة خدمة تساوي تكلفة تشغيل خارجي مُستحقة لنفس المتعهد (±45 يومًا، ±0.02) ⇒ **رفض** وتوجيه لسداد بسند صرف |
| الاختبارات | `check-direct-purchase-units`, `check-purchase-warehouse-routing`, `tests/db/full-cost.test.mjs`, `supabase/tests/purchase-invoice-manual-pool.test.mjs` |

## 4) أمر شراء ← استلام ← فاتورة
`purchase_order` ← `purchase_receipt` (`post_purchase_receipt` = مخزون فقط + `unit_cost`) ← فاتورة بتخصيصات `purchase_invoice_allocations(receipt_line_id)` ← `post_purchase_invoice`. القيد يُنشأ عند الفاتورة فقط، والقيمة تُقرأ من `purchase_receipt_lines.unit_cost`. الشحن المرسمل مسموح **فقط** على الفاتورة المباشرة (`v_meta.purchase_order_id is null`).

## 5) مرتجع بيع
| البند | التفصيل |
|---|---|
| البدء | `ReturnsPage` → `create_sales_return_draft` → `post_sales_return` |
| القيود | كميات: `accepted + rejected = returned`؛ لا يُرجع أكثر من المفوتر |
| القيد | مدين `4200` (مردودات المبيعات) / دائن `1200` (إشعار دائن للعميل) ⟵ للجزء المقبول؛ ثم مدين `1300/1320/1330` / دائن `5100` (عكس تكلفة المبيعات) بقيمة `unit_cost` |
| المخزون | حركة `sales_return` للكمية المقبولة فقط؛ المرفوض لا يدخل المخزن |
| التسوية | يمكن سداده بسند (`cash_document_return_allocations`) أو تعويضه برصيد دائن |
| الاختبارات | `tests/db/returns.test.mjs`, `tests/db/sales-return-delivery-units.test.mjs`, `check-visible-returns-transfers` |

## 6) مرتجع شراء
القيد: مدين `2100` (إشعار مدين من المورد) / دائن `1300/1320/1330` بقيمة المخزون؛ وعند وجود خصم رأس يُعكس جزء `4910` أولًا (يُفضّل مسار الخصم إن كان أقرب لقيمة المخزون). حركة `purchase_return` بالكمية المرتجعة. **ملاحظة حيّة مهمة:** 3 حركات `purchase_return` (51 + 5 + 2.2 وحدة) بلا `journal_id` وبلا `source_document_id` — أُنشئت بترحيل إصلاح مرتبط بمرتجعات Manager، ولا قيد AP لها (قرار مالك موثّق).

## 7) سند قبض / صرف / مردود (الخزينة)
| البند | التفصيل |
|---|---|
| الدورة | `create_cash_document_draft` → `approve_cash_document` → `post_cash_document` |
| الشروط | `status='approved'` شرط للترحيل؛ `treasury.manage` + صلاحيتا إنشاء وترحيل قيود |
| المصادر | `cash_document_tenders` (متعدد المصادر) أو خزنة/بنك/محفظة مفردة؛ كل مصدر له `gl_account_id` |
| القيد | القبض: مدين حساب المصدر / دائن `1200` (عميل) أو حساب GL للتخصيص. الصرف: مدين `2100` أو GL / دائن المصدر. مردود العميل: دائن المصدر؛ مردود المورد: مدين المصدر |
| سندات تكلفة الأوامر | إن ارتبط السند بأمر إنتاج/تعهيد يُرسمل على `1320` أو `7350`/`7300`/`1310` حسب نوع التكلفة |
| التخصيص | تخصيص الفاتورة ≤ المتبقي و≤ مبلغ السند، ومجموع التخصيصات = مبلغ السند |
| منع المكرر | قفل الصف، ومطابقة السند الواحد بمصدر واحد وتوزيع واحد؛ السندات متعددة المصادر تحتاج إعادة مطابقة |
| الاختبارات | `tests/db/wallets.test.mjs`, `wallet-journal-reclass`, `expense-voucher`, `check-treasury-wallets`, `check-invoice-settlement`, `check-party-balances-vouchers` |

## 8) تحويل بين خزائن/بنوك/محافظ
`create_cash_transfer_draft` → `post_cash_transfer`: قيد واحد مدين الوجهة / دائن المصدر (بعد فحص كفاية رصيد المصدر `assert_treasury_source_balance`). لا حركة مخزنية.

## 9) تسوية الفواتير (Settlement)
- التعريف الموحّد في view `invoice_settlement_status` وRPC `invoice_settlement_for_branch(_fast)`:
  - **المدفوع** = تخصيصات سندات القبض/الصرف + تسويات القيود اليدوية (FIFO).
  - **المرتجع** = إشعارات دائنة/مدينة مرتبطة.
  - **المردود** = refunds.
  - **المتبقي** = إجمالي الفاتورة − (مدفوع + مرتجع + مردود).
- بركة التسوية اليدوية (`invoice_manual_settlement_pool`) = مجموع (دائن−مدين) على `1200` أو (مدين−دائن) على `2100` لأسطر **لها `party_id`** في قيود مرحّلة **بلا** فاتورة/سند/مرتجع يملك القيد ولا `MGRJV-P*` — أي أن قيود الترحيل التاريخي مستبعدة عمدًا.
- نطاق الفرع إلزامي؛ لا توسيع لمنشأة كاملة.

## 10) المخزون: تحويل وجرد
| العملية | السلوك |
|---|---|
| تحويل | `post_stock_transfer` (غلاف رقيق) → `apply_stock_transfer_posting`: حركة صادرة + واردة في نفس المعاملة؛ الوحدة تُحوَّل إلى الأساسية؛ لا قيد محاسبي (تحويل داخلي) |
| جرد | `create_stock_count_draft` → إدخال `counted_quantity` → `post_stock_count`: حركة `stock_count_adjustment` واحدة بالفرق المعتمد + قيد: زيادة ⇒ دائن `4900` (أرباح فروق الجرد)، نقص ⇒ مدين `6400` (خسائر فروق الجرد) مقابل حساب المخزون |
| منع | لا يمكن ترحيل جرد بعد وجود حركة لاحقة؛ لا تُكتب الأرصدة مباشرة أبدًا |
| الاختبارات | `check-inventory-workflows`, `tests/db/operations.test.mjs` |

## 11) التصنيع الداخلي
`create_production_order(_with_variant)` (يربط `boms` اختياريًا) → `release_production_order` → `issue_production_materials_selected` (صرف خامات ⇒ `1310` مقابل `1300`) → عند اكتمال الصرف `status='ready_to_receive'` → `receive_production_output` (دفعات): قبول ⇒ حركة `production_receipt` + تكلفة الوحدة = إجمالي تكلفة الأمر ÷ الكمية المخططة؛ رفض ⇒ قيد `7300` دائن `1310`؛ وأجرة القطعة ⇒ `1310` مدين `2210` دائن. `add_production_cost` لتكاليف إضافية، و`late_production_cost_variance` للفروق المتأخرة.

**الواقع الحيّ:** `production_orders = 0` — الدورة موجودة ومختبرة (`tests/db/manufacturing-unit-cost.test.mjs`, `check-manufacturing-units`) لكنها **غير مستخدمة فعليًا** في بيانات التشغيل.

## 12) التصنيع لدى الغير (التعهيد)
| المرحلة | الوظيفة/الجدول | الأثر |
|---|---|---|
| إنشاء | `create_subcontract_job(_with_variant)` → `subcontract_jobs` | لا أثر |
| تسليم خامات | `dispatch_subcontract_materials` → حركة `subcontract_sent` (خارج من مخزن الفرع) + `subcontract_job_material_transactions` | مخزون فقط |
| مراحل تشغيل خارجية | `create_external_subcontract_operation` / `dispatch_*` / `receive_*` | حركات عهدة في `subcontract_operation_custody_transactions` (منفصلة عن `stock_movements`) |
| استلام نهائي | `receive_subcontract_output` (دفعات، مقبول/مرفوض) | حركة `subcontract_receipt` للمقبول + قيد هالك `7300`/`1310` للمرفوض + استحقاق أجرة `1310`/`2210` |
| تكاليف | `subcontract_job_costs` (outsourced_operation…) | قيد `1310` مدين `2100` دائن بذمة المتعهد |
| إغلاق | `complete_subcontract_job` | شرط: المُرسل = المستهلك + المرتجع + الهالك + المتبقي بالعهدة |
| الواقع | 27 مهمة كلها `completed`؛ حركات: 66 تسليمًا و27 استلامًا | التعهيد هو المسار المصنعي المُثبت عمليًا |
| الاختبارات | `tests/db/operations.test.mjs`, `external-production-stage-guards.test.mjs`, `check-subcontracting-legacy-safety` |

## 13) الجودة وإعادة التشغيل
`create_quality_inspection` (تحفظ كمية محجوزة) → `finalize_quality_inspection` (قرار لكل كمية) → `production_rework_orders` → `record_quality_rework_materials` (استهلاك) → `complete_quality_rework` (إعادة للمخزون). كل قيد جودة يُرحَّل عبر `post_journal_impl` بحارس: `production_rework_order_id` غير null ⇒ يتطلب صلاحية `quality.rework.manage` ووجود حركة/تكلفة مرتبطة فعلًا.
الواقع: 27 فحصًا كلها `finalized`.

## 14) الرواتب
`hr_create_payroll_draft` → `hr_post_payroll` (قيد: مدين `6110` مصروف الرواتب / دائن `2220` مستحق الرواتب؛ الاستقطاعات ⇒ `2230`؛ السلف ⇒ `1250`) → `hr_create_payroll_disbursement` (صرف) → `hr_post_payroll_disbursement` (مدين `2220`/دائن الخزنة). إلغاء الصرف يعيد الحجز (`hr_payroll_reversed_disbursement_reservations`). الفترة تُقفل ولا تُعدّل بعد الترحيل.
الواقع: لا توجد فترات رواتب حيّة.

## 15) الأصول الثابتة والموازنات
- الإهلاك: `post_fixed_asset_depreciation_batch` — قيد لكل أصل لكل فترة؛ بوابة `fixed_asset_depreciation_gate.sql` تمنع الإهلاك المزدوج لنفس الفترة.
- الموازنات: `create_financial_budget(_revision)` → `save_financial_budget_line` → `approve_financial_budget` → `close_financial_budget`، مع `financial_budget_vs_actual_impl` للمقارنة.

## 16) عروض الأسعار
`create_quotation` → `replace_quotation_lines` → `convert_quotation_to_invoice` (يستخدم `documents.valid_until` و`converted_invoice_id` و`parties.payment_terms_days`). الدوال موجودة حيًّا؛ لا توجد بيانات عروض أسعار.

## 17) جدول: أي دورة تُنشئ قيدًا؟
| الدورة | قيد؟ | الحسابات الأساسية |
|---|---|---|
| فاتورة بيع | نعم | 1200 / 4100 / 6120 / 2200 / 5100 ↔ 1300·1320·1330 |
| تسليم بيع | لا (مخزون فقط) | — |
| فاتورة شراء | نعم | 1300·1320·1330 / 2100 / 1210 / 2240 / 4910 |
| استلام شراء | لا (مخزون فقط) | — |
| مرتجع بيع | نعم | 4200 / 1200 + 1300·1320·1330 / 5100 |
| مرتجع شراء | نعم | 2100 / 1300·1320·1330 (+4910) |
| سند خزينة | نعم | المصدر ↔ 1200/2100/GL/13xx/73xx |
| تحويل خزينة | نعم | الوجهة / المصدر |
| تحويل مخزني | لا | — |
| جرد | نعم (فرق) | 4900 أو 6400 ↔ المخزون |
| إنتاج/تعهيد | نعم عند الاستلام/الأجرة/الهالك | 1310 / 2210 / 7300 / 1320 |
| رواتب | نعم | 6110 / 2220 / 2230 / 1250 |
| إهلاك أصول | نعم | مصروف الإهلاك / مجمع الإهلاك |
