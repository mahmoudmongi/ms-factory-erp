# 14 — GLOSSARY · قاموس MS Factory ERP

## 1) مصطلحات المستندات
| المصطلح | الترجمة/المعنى | الكائن |
|---|---|---|
| quotation | عرض سعر | `documents` (document_type) + `create_quotation` |
| sales_order / purchase_order | أمر بيع / أمر شراء | `documents` |
| sales_delivery | تسليم بيع (يُخرج المخزون بلا قيد) | `sales_deliveries` |
| purchase_receipt | استلام مشتريات (يُدخل المخزون بلا قيد) | `purchase_receipts` |
| sales_invoice / purchase_invoice | فاتورة بيع/شراء (هنا يُنشأ القيد) | `documents` + `sales_invoices`/`purchase_invoices` |
| sales_return / purchase_return | مرتجع بيع / مرتجع شراء | `sales_returns` / `purchase_returns` |
| cash_document | سند خزينة (قبض/صرف/مردود) | `cash_documents` |
| cash_transfer | تحويل بين خزائن/بنوك/محافظ | `cash_transfers` |
| stock_transfer | تحويل مخزني | `stock_transfers` |
| stock_count | جرد | `stock_counts` |
| production_order | أمر تصنيع داخلي | `production_orders` |
| subcontract_job | مهمة تصنيع لدى الغير | `subcontract_jobs` |
| direct vs linked invoice | فاتورة مباشرة (بلا أمر) مقابل فاتورة مرتبطة بأمر تسليم/استلام | `sales_invoices.sales_order_id IS NULL` |

## 2) مصطلحات الحالة (Status)
| الحالة | المعنى | أين |
|---|---|---|
| `draft` مسودة | لا أثر مخزني/محاسبي | كل المستندات |
| `approved` معتمد | جاهز للترحيل (السندات) | `cash_documents` |
| `posted` مرحّل | أثر كامل + قيد + حركة؛ غير قابل للتعديل | `documents`, `cash_documents`, `journals` |
| `cancelled` ملغي | لا أثر أو أثر معكوس | المستندات |
| `released` مُصدر | أمر إنتاج صدر للتنفيذ | `production_orders` |
| `ready_to_receive` جاهز للاستلام | اكتمل صرف المواد | `production_orders` |
| `completed` مكتمل | استُلمت كل الكمية | `production_orders`, `subcontract_jobs` |
| `finalized` نهائي | فحص جودة مُقفل | `quality_inspections` |
| `open` / `closed` | فترة مالية مفتوحة/مقفلة | `financial_periods` |
| `valued` / `zero` | صنف له قيمة مخزنية / رصيد صفري | `inventory_valuation.valuation_status` |

## 3) مصطلحات المخزون
| المصطلح | المعنى |
|---|---|
| `stock_movement` | حركة مخزنية (المصدر الوحيد للكمية) |
| `quantity_in` / `quantity_out` | كمية داخلة/خارجة بالوحدة الأساسية |
| `unit_code` / `conversion_to_base` / `base_quantity` | الوحدة المُدخلة ومعاملها والكمية بالأساسية |
| `variant` | مقاس/لون (`product_variants`) لا صنف مستقل |
| `product_kind` | `raw_material`, `accessory`, `finished_good`, `purchased_good`, `service` |
| `stock_cost_layers` (FIFO) | طبقات تكلفة تُستهلك بالترتيب الزمني |
| WIP | تحت التشغيل = `1310` و/أو مخزن `WIP` |
| scrap | هالك = `7300` و/أو مخزن `SCR` |
| custody | عهدة المتعهد (`subcontract_operation_custody_transactions`) |
| `stock_write_off` | شطب/هالك مخزني |
| `stock_count_adjustment` | حركة تسوية الجرد بالفرق المعتمد |

## 4) مصطلحات محاسبية
| المصطلح | المعنى |
|---|---|
| `account_code` | كود الحساب (مثل 1200) |
| `normal_balance` | طبيعة الحساب (debit/credit) — تحكم اتجاه القيد اليدوي |
| `allow_posting` | هل يمكن الترحيل على الحساب؟ (الحسابات الرأسية لا) |
| `account_type` | asset/liability/equity/revenue/expense/cost_of_sales — يحدد موقع الحساب في القوائم |
| `cash_flow_category` | operating/investing/financing/excluded — تصنيف التدفقات |
| `financial_period` | فترة مالية؛ الترحيل يتطلب **واحدة مفتوحة بالضبط** تغطي التاريخ |
| `reversal_of` | قيد عكسي يشير للأصل |
| `is_manual_entry` | قيد يدوي (يُفعّل حارس اتجاه الطبيعة ACC-H10) |
| `is_closing_entry` / `closing_period_id` | قيد إقفال فترة |
| `party_id` على سطر القيد | نسبة السطر لطرف (أساس أرصدة الأطراف والتسوية اليدوية) |
| settlement pool | بركة المبالغ غير المخصّصة القابلة للتسوية يدويًا |
| `MGRJV-P*` | بادئة قيود ترحيل Manager التاريخية — مستبعدة من التسوية اليدوية |
| COGS | تكلفة البضاعة المباعة (`5100`) |
| GRNI / 2240 | شحن مستحق (غير مُنشأ حاليًا) |

## 5) مصطلحات التعهيد والتصنيع
| المصطلح | المعنى |
|---|---|
| `outsourced_operation` | تكلفة تشغيل خارجي تُستحق للمتعهد |
| `external_operation` | مرحلة تشغيل خارجية (تطريز/طباعة) لها تسليم واستلام |
| `manufacturing_unit_cost` | أجر قطعة يُرسمل على `1310` مقابل `2210` |
| `production_cost_entries` | تكاليف إضافية على الأمر |
| `rework` | إعادة تشغيل بعد عيب جودة |
| BOM | قائمة المواد (`boms` + `bom_lines`) بإصدار `version` |

## 6) مصطلحات النظام والتشغيل
| المصطلح | المعنى |
|---|---|
| scope | (منشأة، فرع، مستخدم) — يُشتق من `user_branch_access` |
| `moduleAccessLevels` | خريطة `module → none/read/write` في الواجهة |
| `has_permission(code, branch)` | فحص صلاحية على مستوى الفرع |
| `SECURITY DEFINER` / `INVOKER` | تنفيذ بصلاحية المالك / المستدعي |
| `search_path = ''` | تثبيت مسار البحث (تحصين ضد اختطاف الكائنات) |
| `security_invoker` | view يعمل بصلاحية المستدعي لا المالك |
| `user_module_access` | وصول المستخدم لكل وحدة/فرع |
| RLS | أمن على مستوى الصف |
| PGlite | Postgres داخل WASM يُستخدم في الاختبارات |
| `check:*` | فحوص عقود نصية/بنية تعمل قبل البناء |
| `check:all` | 75 فحصًا متسلسلًا |
| keepalive | ping دوري لمنع إيقاف مشروع QA المجاني |
| `prebuild` | تشغيل `check:all` قبل `build` |
| `Wrangler` | أداة نشر Cloudflare Workers |
| `APP_ORIGIN` | allowlist CORS لدوال الحافة |
| pepper | سرّ يستخدمه HMAC لمفتاح حد المحاولات |

## 7) اختصارات ظهرت في الكود
`MGR` = Manager.io (النظام السابق) · `MJ` = قيد مانجر · `PR` = مرتجع شراء مانجر · `DN` = إشعار مدين · `SI-JV`/`PI-JV` = بادئات قيود فواتير البيع/الشراء · `ACC-Hxx` = أرقام حراس محاسبية موثقة في الهجرات والتقارير.
