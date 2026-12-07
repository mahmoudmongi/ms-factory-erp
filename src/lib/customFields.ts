export type CustomFieldEntityType =
 | "product"|"party"|"trade_document"|"cash_document"|"cash_transfer"|"bank_reconciliation"
 | "sales_return"|"purchase_return"|"sales_delivery"|"purchase_receipt"
 | "production_order"|"production_receipt"|"subcontract_job"|"subcontract_job_receipt"
 | "production_rework_order"|"quality_inspection"|"journal"|"hr_employee"|"financial_budget";

export const customFieldEntities:{value:CustomFieldEntityType;ar:string;en:string}[]=[
 {value:"product",ar:"الصنف",en:"Product"},
 {value:"party",ar:"العميل أو المورد",en:"Customer or supplier"},
 {value:"trade_document",ar:"فاتورة أو أمر بيع/شراء",en:"Sales or purchase document"},
 {value:"cash_document",ar:"سند خزينة",en:"Treasury voucher"},
 {value:"cash_transfer",ar:"تحويل خزينة",en:"Cash transfer"},
 {value:"bank_reconciliation",ar:"تسوية بنكية",en:"Bank reconciliation"},
 {value:"sales_return",ar:"مرتجع مبيعات",en:"Sales return"},
 {value:"purchase_return",ar:"مرتجع مشتريات",en:"Purchase return"},
 {value:"sales_delivery",ar:"إذن تسليم",en:"Sales delivery"},
 {value:"purchase_receipt",ar:"إذن استلام مشتريات",en:"Purchase receipt"},
 {value:"production_order",ar:"أمر إنتاج",en:"Production order"},
 {value:"production_receipt",ar:"استلام إنتاج",en:"Production receipt"},
 {value:"subcontract_job",ar:"أمر تصنيع لدى الغير",en:"Subcontract job"},
 {value:"subcontract_job_receipt",ar:"استلام تصنيع لدى الغير",en:"Subcontract receipt"},
 {value:"production_rework_order",ar:"أمر إعادة تشغيل",en:"Rework order"},
 {value:"quality_inspection",ar:"فحص جودة",en:"Quality inspection"},
 {value:"journal",ar:"قيد يومية",en:"Journal entry"},
 {value:"hr_employee",ar:"ملف موظف",en:"Employee file"},
 {value:"financial_budget",ar:"موازنة مالية",en:"Financial budget"}
];
