import { useEffect,useState,type FormEvent } from "react";
import { Plus,Pencil,Power,Save,X,SlidersHorizontal } from "lucide-react";
import type { Language } from "../../i18n";
import { getDatabaseError } from "../../lib/erp";
import { supabase } from "../../lib/supabase";

export type CustomFieldEntityType=
 | "product"|"party"|"trade_document"|"cash_document"|"cash_transfer"|"bank_reconciliation"
 | "sales_return"|"purchase_return"|"sales_delivery"|"purchase_receipt"
 | "production_order"|"production_receipt"|"subcontract_job"|"subcontract_job_receipt"
 | "production_rework_order"|"quality_inspection"|"journal"|"hr_employee"|"financial_budget";

type FieldType="text"|"number"|"date"|"select"|"boolean";
type Definition={
 id:string;entity_type:CustomFieldEntityType;field_key:string;label_ar:string;label_en:string;
 field_type:FieldType;is_required:boolean;options:{value:string;label_ar:string;label_en:string}[];
 sort_order:number;is_active:boolean;
};
type Draft={field_key:string;label_ar:string;label_en:string;field_type:FieldType;is_required:boolean;options_text:string;sort_order:string};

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

const emptyDraft:Draft={field_key:"",label_ar:"",label_en:"",field_type:"text",is_required:false,options_text:"",sort_order:"0"};

export default function CustomFieldsManager({organizationId,language,canManage=true}:{organizationId:string;language:Language;canManage?:boolean}){
 const ar=language==="ar",db=supabase as any;
 const [entityType,setEntityType]=useState<CustomFieldEntityType>("product");
 const [rows,setRows]=useState<Definition[]>([]);
 const [draft,setDraft]=useState<Draft>(emptyDraft);
 const [editingId,setEditingId]=useState("");
 const [showForm,setShowForm]=useState(false);
 const [loading,setLoading]=useState(false),[saving,setSaving]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");

 const t={
  title:ar?"الحقول المخصصة":"Custom fields",
  help:ar?"أنشئ حقولاً إضافية تظهر داخل سجلات النظام، وتُحفظ حسب المؤسسة ونوع السجل.":"Create additional fields that appear on ERP records and are stored by organization and record type.",
  entity:ar?"نوع السجل":"Record type",
  add:ar?"إضافة حقل":"Add field",
  edit:ar?"تعديل":"Edit",
  deactivate:ar?"إيقاف":"Deactivate",
  status:ar?"الحالة":"Status",
  active:ar?"نشط":"Active",
  inactive:ar?"موقوف":"Inactive",
  key:ar?"مفتاح الحقل":"Field key",
  keyHelp:ar?"إنجليزي صغير بدون مسافات، مثال: fabric_grade":"Lowercase English, no spaces, e.g. fabric_grade",
  labelAr:ar?"الاسم بالعربية":"Arabic label",
  labelEn:ar?"الاسم بالإنجليزية":"English label",
  type:ar?"نوع البيانات":"Data type",
  required:ar?"إلزامي":"Required",
  order:ar?"ترتيب العرض":"Display order",
  options:ar?"الاختيارات":"Options",
  optionsHelp:ar?"كل سطر بالشكل: value|الاسم العربي|English label":"One option per line: value|Arabic label|English label",
  text:ar?"نص":"Text",
  number:ar?"رقم":"Number",
  date:ar?"تاريخ":"Date",
  select:ar?"قائمة اختيار":"Select list",
  boolean:ar?"نعم / لا":"Yes / No",
  save:ar?"حفظ":"Save",
  cancel:ar?"إلغاء":"Cancel",
  noFields:ar?"لا توجد حقول لهذا النوع من السجلات.":"No fields configured for this record type.",
  loading:ar?"جارٍ تحميل الحقول...":"Loading fields...",
  saved:ar?"تم حفظ الحقل.":"Field saved.",
  deactivated:ar?"تم إيقاف الحقل مع الاحتفاظ بقيمه السابقة.":"Field deactivated; historical values were preserved.",
  requiredData:ar?"أكمل المفتاح والاسمين والاختيارات المطلوبة.":"Complete the key, both labels and any required options.",
  confirm:ar?"هل تريد إيقاف هذا الحقل؟ ستظل القيم السابقة محفوظة.":"Deactivate this field? Existing values will be preserved.",
  permission:ar?"تحتاج صلاحية إدارة الإعدادات لإدارة الحقول المخصصة.":"Settings management permission is required to manage custom fields."
 };

 async function load(){
  if(!db||!organizationId){setRows([]);return;}
  setLoading(true);setError("");
  try{
   const result=await db.rpc("list_custom_field_definitions",{p_organization_id:organizationId,p_entity_type:entityType});
   if(result.error)throw result.error;
   setRows((result.data||[]) as Definition[]);
  }catch(e){setError(getDatabaseError(e,language));}
  finally{setLoading(false);}
 }
 useEffect(()=>{void load();},[organizationId,entityType,language]);

 function resetForm(){setDraft(emptyDraft);setEditingId("");setShowForm(false);}
 function editField(field:Definition){
  setEditingId(field.id);
  setDraft({
   field_key:field.field_key,label_ar:field.label_ar,label_en:field.label_en,field_type:field.field_type,
   is_required:field.is_required,
   options_text:field.options.map(o=>[o.value,o.label_ar,o.label_en].join("|")).join("\n"),
   sort_order:String(field.sort_order)
  });
  setShowForm(true);setError("");setNotice("");
 }
 function parseOptions(){
  if(draft.field_type!=="select")return [];
  return draft.options_text.split(/\r?\n/).map(line=>line.trim()).filter(Boolean).map(line=>{
   const [value,label_ar,label_en]=line.split("|").map(part=>part.trim());
   return {value,label_ar,label_en};
  });
 }
 async function submit(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  if(!db||!canManage)return;
  const options=parseOptions(),sortOrder=Number(draft.sort_order);
  if(!draft.label_ar.trim()||!draft.label_en.trim()||!Number.isInteger(sortOrder)
   ||(!editingId&&!/^[a-z][a-z0-9_]{1,49}$/.test(draft.field_key))
   ||(draft.field_type==="select"&&(!options.length||options.some(o=>!o.value||!o.label_ar||!o.label_en)))) {
   setError(t.requiredData);return;
  }
  setSaving(true);setError("");setNotice("");
  try{
   if(editingId){
    const result=await db.rpc("update_custom_field_definition",{
     p_field_id:editingId,p_label_ar:draft.label_ar.trim(),p_label_en:draft.label_en.trim(),
     p_is_required:draft.is_required,p_options:options,p_sort_order:sortOrder
    });
    if(result.error)throw result.error;
   }else{
    const result=await db.rpc("create_custom_field_definition",{
     p_organization_id:organizationId,p_entity_type:entityType,p_field_key:draft.field_key.trim(),
     p_label_ar:draft.label_ar.trim(),p_label_en:draft.label_en.trim(),p_field_type:draft.field_type,
     p_is_required:draft.is_required,p_options:options,p_sort_order:sortOrder
    });
    if(result.error)throw result.error;
   }
   setNotice(t.saved);resetForm();await load();
  }catch(e){setError(getDatabaseError(e,language));}
  finally{setSaving(false);}
 }
 async function deactivate(field:Definition){
  if(!db||!canManage||!window.confirm(t.confirm))return;
  setSaving(true);setError("");setNotice("");
  try{
   const result=await db.rpc("deactivate_custom_field_definition",{p_field_id:field.id});
   if(result.error)throw result.error;
   setNotice(t.deactivated);await load();
  }catch(e){setError(getDatabaseError(e,language));}
  finally{setSaving(false);}
 }

 return <div className="custom-fields-manager">
  <div className="module-toolbar"><div><h2><SlidersHorizontal size={18} style={{verticalAlign:"middle",marginInlineEnd:7}}/>{t.title}</h2><p>{t.help}</p></div>
   <button className="catalog-button primary" type="button" disabled={!canManage||!organizationId} onClick={()=>{resetForm();setShowForm(true);setError("");setNotice("");}}><Plus size={15}/>{t.add}</button>
  </div>
  {!canManage&&<div className="auth-message error">{t.permission}</div>}
  <div className="catalog-form custom-fields-filter"><label>{t.entity}<select value={entityType} onChange={e=>{setEntityType(e.target.value as CustomFieldEntityType);resetForm();}}>{customFieldEntities.map(x=><option key={x.value} value={x.value}>{ar?x.ar:x.en}</option>)}</select></label></div>
  {error&&<div className="auth-message error" role="alert">{error}</div>}
  {notice&&<div className="notice"><span className="notice-dot"/>{notice}</div>}
  {showForm&&<form className="panel custom-field-editor" onSubmit={submit}>
   <div className="panel-heading"><div><h3>{editingId?(ar?"تعديل الحقل":"Edit field"):(ar?"حقل جديد":"New field")}</h3></div><button type="button" className="catalog-button" onClick={resetForm}><X size={15}/>{t.cancel}</button></div>
   <div className="catalog-form">
    <label>{t.key}<input value={draft.field_key} disabled={!!editingId} onChange={e=>setDraft({...draft,field_key:e.target.value.toLowerCase().replace(/[^a-z0-9_]/g,"")})} required/><small>{t.keyHelp}</small></label>
    <label>{t.labelAr}<input value={draft.label_ar} onChange={e=>setDraft({...draft,label_ar:e.target.value})} maxLength={120} required/></label>
    <label>{t.labelEn}<input value={draft.label_en} onChange={e=>setDraft({...draft,label_en:e.target.value})} maxLength={120} required/></label>
    <label>{t.type}<select value={draft.field_type} disabled={!!editingId} onChange={e=>setDraft({...draft,field_type:e.target.value as FieldType,options_text:""})}>
     <option value="text">{t.text}</option><option value="number">{t.number}</option><option value="date">{t.date}</option><option value="select">{t.select}</option><option value="boolean">{t.boolean}</option>
    </select></label>
    {draft.field_type==="select"&&<label className="full">{t.options}<textarea rows={4} value={draft.options_text} onChange={e=>setDraft({...draft,options_text:e.target.value})} placeholder={"A|درجة أ|Grade A\nB|درجة ب|Grade B"}/><small>{t.optionsHelp}</small></label>}
    <label>{t.order}<input type="number" step="1" value={draft.sort_order} onChange={e=>setDraft({...draft,sort_order:e.target.value})}/></label>
    <label className="checkbox-field"><input type="checkbox" checked={draft.is_required} onChange={e=>setDraft({...draft,is_required:e.target.checked})}/>{t.required}</label>
   </div>
   <div className="catalog-form-actions"><button className="catalog-button primary" type="submit" disabled={saving}><Save size={15}/>{saving?"…":t.save}</button><button className="catalog-button" type="button" onClick={resetForm}>{t.cancel}</button></div>
  </form>}
  <div className="table-wrap"><table><thead><tr><th>{t.key}</th><th>{t.labelAr}</th><th>{t.labelEn}</th><th>{t.type}</th><th>{t.required}</th><th>{t.status}</th><th>{ar?"الإجراءات":"Actions"}</th></tr></thead><tbody>
   {rows.map(field=><tr key={field.id}><td className="document-number">{field.field_key}</td><td>{field.label_ar}</td><td>{field.label_en}</td><td>{t[field.field_type]}</td><td>{field.is_required?(ar?"نعم":"Yes"):(ar?"لا":"No")}</td><td>{field.is_active?t.active:t.inactive}</td><td><div className="catalog-actions"><button type="button" className="catalog-button" onClick={()=>editField(field)} disabled={!canManage||saving}><Pencil size={14}/>{t.edit}</button>{field.is_active&&<button type="button" className="catalog-button" onClick={()=>void deactivate(field)} disabled={!canManage||saving}><Power size={14}/>{t.deactivate}</button>}</div></td></tr>)}
  </tbody></table>{!loading&&!rows.length&&<div className="empty-state">{t.noFields}</div>}{loading&&<div className="empty-state">{t.loading}</div>}</div>
 </div>;
}
