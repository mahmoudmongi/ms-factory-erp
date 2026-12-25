# 06 — INVENTORY & MANUFACTURING · MS Factory ERP

## 1) القاعدة الحاكمة
> `stock_movements` هو **المصدر الوحيد** لكمية المخزون. لا يوجد عمود رصيد في أي جدول. كل واجهة/تقرير/تقييم يشتق الرصيد من الحركات (أو من views مبنية عليها).

| الطبقة | الكائن | الدور |
|---|---|---|
| الحركة | `stock_movements` (35 عمودًا) | `quantity_in/out` بالوحدة الأساسية + `unit_cost` + `movement_type` + روابط المصدر |
| التقييم | `stock_cost_layers` | طبقات FIFO: `quantity_remaining`, `unit_cost`, `layer_date`, `source_movement_id` |
| العرض | `inventory_valuation` (security_invoker) | كمية وقيمة لكل (مخزن، صنف، متغيّر) |
| العرض | `product_register` | سجل الأصناف مع الرصيد |
| الجرد | `stock_counts` / `stock_count_lines` | `system_quantity` / `counted_quantity` / `variance_quantity` |
| التحويل | `stock_transfers` / `stock_transfer_lines` | حركتان في معاملة واحدة |

**تحقق حيّ (2026-12-25):** مجموع `quantity_in − quantity_out` = **4,422.03** = مجموع `stock_cost_layers.quantity_remaining` = مجموع `inventory_valuation.quantity_on_hand`. قيمة الطبقات = **522,718.21** = مجموع `inventory_valuation.inventory_value`. 22 صنفًا `valued` و51 `zero`. لا صنف برصيد سالب.

## 2) وحدات القياس والتحويل
- الكمية تُخزَّن دائمًا بالوحدة **الأساسية** للصنف (`products.base_unit`).
- كل سطر مستند/حركة يحمل: `unit_code`, `conversion_to_base` (موجب), `base_quantity`/`entered_quantity`.
- الوحدات البديلة في `product_units` (لكل صنف): `is_base`, `is_purchase_unit`, `is_sales_unit`, مع `units_of_measure`.
- المقاس/اللون = `product_variants` (`size_code`, `color_code`) لا صنف مكرر.
- تصنيف الصنف (`product_kind`) يحدد حساب المخزون: `raw_material|accessory ⇒ 1300`، `finished_good ⇒ 1320`، `purchased_good ⇒ 1330`، `service ⇒ لا مخزون`.

حيًّا: 73 صنفًا = 20 خامة + 10 إكسسوار + 25 تام + 18 مشتراة.

## 3) المخازن الستة الحيّة
| الكود | النوع | الاستخدام |
|---|---|---|
| `RAW` | raw_materials | الخامات |
| `WIP` | work_in_progress | تحت التشغيل |
| `FG` | finished_goods | الإنتاج التام |
| `PUR` | purchased_goods | البضاعة المشتراة للبيع |
| `SCR` | scrap | الهالك |
| `SUB` | subcontractor | عهدة التصنيع لدى الغير |

قيود فاعلة في الكود: استلام الإنتاج يجب أن يكون في مخزن `finished_goods` (`enforce_production_receipt_finished_goods_warehouse`)، وفاتورة الشراء في مخزن نشط بفرعها (`enforce_purchase_invoice_warehouse_type` + `allow_finished_goods_in_purchased_warehouse`).

**درس موثّق من الواقع:** انقسام الصنف بين `PUR` و`FG` أنتج أرصدة سالبة في `FG` سابقًا؛ الحل كان نقل حركات الشراء إلى المخزن الذي يُباع منه الصنف — لا تعديل الأرصدة (لأنها مشتقة).

## 4) أنواع الحركات (8 أنواع، 492 حركة حيّة)
| النوع | المعنى | يُنشأ من |
|---|---|---|
| `purchase_invoice` | إدخال مشتريات | `post_purchase_invoice_impl` |
| `sales_invoice` | إخراج بيع | `post_sales_invoice_impl` (بيع مباشر) |
| `sales_return` | إدخال مرتجع بيع (المقبول) | `post_sales_return_impl` |
| `purchase_return` | إخراج مرتجع شراء | `post_purchase_return_impl` |
| `stock_count_adjustment` | فرق جرد | `post_stock_count_impl` |
| `stock_write_off` | هالك/شطب | إصلاحات معتمدة + `post_quality_rework` |
| `subcontract_sent` | خروج خامات لمتعهد | `dispatch_subcontract_materials` |
| `subcontract_receipt` | استلام من متعهد | `receive_subcontract_output` |

(+ أنواع تصنيع داخلي موجودة في الكود ولم تُستخدم بعد: `production_issue`, `production_consumption`, `production_return`, `production_receipt`, `production_scrap`، وأنواع التحويل/الافتتاحي.)

## 5) FIFO — كيف يُحسب
1. **عند الصرف:** `private.fifo_unit_cost(warehouse, product, variant, qty)` يحسب متوسط التكلفة من الطبقات المتاحة بالترتيب الزمني ويُستهلك منها.
2. **عند الإدخال:** طبقة جديدة بـ`unit_cost` المصدر (`stock_movements.unit_cost`).
3. **إعادة البناء:** `20261213147000_fifo_layer_rebuild_and_valuation` و`test_rebuild_fifo_layers_dated.sql` لتصحيح الطبقات عند الانحراف.
4. **إعادة تشغيل FIFO يدويًا** يلزمها ترحيل عجز/فائض بين الاستلام والقطع، وإلا حملت الطبقات كمية أكبر من رصيد الحركات (لوحظ 4,616 مقابل 4,422 قبل الإصلاح).
5. **قيود لا تُخترق:** لا يُحدَّث رصيد مباشرة، ولا `float`.

## 6) التحويل المخزني
`post_stock_transfer` (غلاف عام رقيق) → `private.apply_stock_transfer_posting`:
- حركة صادرة من المصدر + حركة واردة إلى الوجهة **في نفس المعاملة**.
- الكمية تُحوَّل للوحدة الأساسية (`base_quantity = entered_quantity × conversion_to_base`).
- الرصيد يُفحص بالحركات لا بعمود.
- لا قيد محاسبي (نقل داخلي لا يغيّر التقييم الكلي).
- بوابة: `tests/db/operations.test.mjs` تتحقق من الحركتين.

## 7) الجرد
`create_stock_count_draft` → إدخال العدّ → `post_stock_count`:
- يُنشئ حركة **واحدة** بالفرق المعتمد (`stock_count_adjustment`) — لا يكتب رصيدًا.
- زيادة ⇒ دائن `4900` (أرباح فروق الجرد)، نقص ⇒ مدين `6400` (خسائر فروق الجرد) مقابل حساب المخزون.
- ممنوع ترحيل جرد إذا وُجدت حركة لاحقة لتاريخ الجرد.
- حيًّا: 11 حركة جرد؛ و`6400` مثبت على 1,029.04 وفق قرار المالك (و`3900` معلق).

## 8) التصنيع الداخلي (مبني ومختبَر، غير مستخدم حيًّا)
```
create_production_order(_with_variant)  → production_orders (+ production_order_materials, boms اختياري)
release_production_order                → status='released'
issue_production_materials_selected     → production_material_transactions + stock_movements(issue) + قيد 1310/1300
(اكتمال الصرف)                          → status='ready_to_receive'
receive_production_output (دفعات)       → production_receipts + حركة production_receipt
                                          + هالك: قيد 7300/1310
                                          + أجرة قطعة: قيد 1310/2210
add_production_cost / late_production_cost_variance → production_cost_entries
```
- **التكلفة:** إجمالي تكلفة الأمر = (كل المصروف − المرتجع) × التكلفة + تكاليف إضافية + مواد إعادة التشغيل المستهلكة + `planned_quantity × manufacturing_unit_cost`، ثم تُقسم على **الكمية المخططة** (لا المقبولة) لتفادي ترسيم كامل التكلفة على دفعة جزئية.
- **الرفض:** يُرحَّل على `7300` هالك إنتاج.
- **WIP** = `1310`، **التزام التصنيع** = `2210`.
- **BOM:** `create_bom_with_variant` مع `version`/`is_active`، و`validate_bom_*_variant`؛ لا BOM مستخدم حيًّا.
- **الواقع:** `production_orders = 0`، `production_operations = 0`، `production_receipts = 0`.

## 9) التصنيع لدى الغير (المسار المُثبت عمليًا: 27 مهمة)
### 9.1 دفتر العهدة — منفصل عن `stock_movements`
`subcontract_operation_custody_transactions` (22 عمودًا) يسجل لكل مرحلة تشغيل: `movement_type` (send/receive/consume/return/waste…)، `product_id`, `source_party_id`, `contractor_party_id`، وروابط بـ`production_operation_transactions`.
- **قاعدة الإغلاق:** المُرسل = المستهلك + المرتجع + الهالك + المتبقي بالعهدة.
- العهدة **لا تُنتج** أثرًا محاسبيًا أو مخزنيًا إلا في نقاط الترحيل المحددة (تسليم/استلام/تكلفة).
- الكشفان `subcontractor_custody_statement` و`subcontractor_custody_valuation` يبنيان الصورة للعرض.

### 9.2 الدورة
| الخطوة | الدالة | الأثر |
|---|---|---|
| إنشاء | `create_subcontract_job(_with_variant)` | لا أثر |
| تسليم خامات | `dispatch_subcontract_materials` | حركة `subcontract_sent` (خروج) + `subcontract_job_material_transactions` |
| مرحلة تشغيل خارجية | `create_external_subcontract_operation` → `dispatch_*` → `receive_*` | حركات عهدة + تكلفة `outsourced_operation` (قيد `1310`/`2100` بذمة المتعهد) |
| استلام نهائي (دفعات) | `receive_subcontract_output` (+ `edit_subcontract_receipt`) | حركة `subcontract_receipt` + هالك `7300`/`1310` + أجرة `1310`/`2210` |
| تكاليف | `add_subcontract_job_cost(_after_receipt)` | `subcontract_job_costs` + قيد |
| إغلاق | `complete_subcontract_job(_without_materials)` | يتحقق من معادلة العهدة |
| تعديل الخطة/المواد | `edit_subcontract_job_plan` / `edit_subcontract_job_materials` / `edit_subcontract_job_unit_cost` | محظورة إذا وُجد استلام/استهلاك مرتبط |

### 9.3 حارس ازدواج التكلفة
عند ترحيل فاتورة شراء لصنف `service`، إذا وُجدت تكلفة `outsourced_operation` مُستحقة لنفس المتعهد بنفس المبلغ (±0.02) خلال ±45 يومًا ⇒ **رفض** (`post_purchase_invoice_impl`, ACC-H12)؛ التوجيه: سداد بسند صرف لا بفاتورة.

## 10) الجودة وإعادة التشغيل
- `quality_inspections` (مصدر: إنتاج/تعهيد) → `quality_inspection_defects` (أكواد عيوب) → `quality_dispositions` (قرار بالكمية).
- إعادة التشغيل: `production_rework_orders` + `quality_rework_material_transactions` (استهلاك/مرتجع) + `production_cost_entries` بربط `production_rework_order_id`.
- كل قيد ناتج عن إعادة تشغيل يمر بـ`post_journal_impl` بفرع خاص: يتطلب `quality.rework.manage` **و**وجود حركة/تكلفة مرتبطة فعلًا (منع قيد يتيم).
- حيًّا: 27 فحصًا `finalized` و27 مهمة تعهيد؛ إعادة التشغيل مربوطة بها.

## 11) التقارير المخزنية
`inventory_valuation` (قيمة/كمية)، `report_movement_ledger` (سجل الحركات مع المستند المصدر)، `product_balance`/`product_branch_balances`, `inventory_fifo_aging` (أعمار الطبقات), `report_inventory_*` في `ReportsPage`, وتقرير «أصناف تحت حد الطلب» (`products.reorder_level`).
**تنبيه موثّق:** تقرير المخزون كان يحسب القيمة من `stock_movements.unit_cost` فيعرض **607,677.37**؛ الصحيح هو التقييم بـFIFO **522,718.21** (505,111.93 مخزون + 17,606.28 تحت التشغيل). لا تُعِد استخدام `unit_cost` للتقييم.

## 12) حركات بلا قيد (حالة حيّة يجب فهمها)
3 حركات `purchase_return` (51 + 5 + 2.2 وحدة) بـ`journal_id = null` و`source_document_id = null`، أُنشئت 2026-12-23 بترحيل إصلاح لربط مرتجعات Manager بالحركات، **بلا قيد AP** لأن مرتجعات Manager المستوردة تحمل قيودها الخاصة (`MGR-MJ-DN2-*`). أي قيد AP إضافي كان سيضاعف تخفيض المورد.
