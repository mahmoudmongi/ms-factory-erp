import { useEffect,useState } from "react";
import { SlidersHorizontal,Save,X } from "lucide-react";
import type { Language } from "../i18n";
import { getDatabaseError } from "../lib/erp";
import { supabase } from "../lib/supabase";
import { customFieldEntities, type CustomFieldEntityType } from "../modules/settings/CustomFieldsManager";

type FieldType="text"|"number"|"date"|"select"|"boolean";
type FieldOption={value:string;label_ar:string;label_en:string};
type CustomField={field_id:string;field_key:string;label_ar:string;label_en:string;field_type:FieldType;is_required:boolean;options:FieldOption[];sort_order:number;value:string|number|boolean|null};

export default function CustomFieldsPanel({
 entityType,entityId,language,compact=false
}:{entityType:CustomFieldEntityType;entityId:string;language:Language;compact?:boolean}){
 const ar=language==="ar",db=supabase as any;
 const [open,setOpen]=useState(false),[loading,setLoading]=useState(false),[saving,setSaving]=useState(false);
 const [canManage,setCanManage]=useState(false),[fields,setFields]=useState<CustomField[]>([]);
 const [error,setError]=useState(""),[notice,setNotice]=useState("");
 const t={
  title:ar?"حقول إضافية":"Custom fields",
  open:ar?"فتح الحقول الإضافية":"Open custom fields",
  close:ar?"إغلاق":"Close",
  save:ar?"حفظ القيم":"Save values",
  empty:ar?"لا توجد حقول معرفة لهذا النوع.":"No custom fields are configured for this record type.",
  loading:ar?"جارٍ تحميل الحقول...":"Loading custom fields...",
  readOnly:ar?"يمكنك عرض الحقول فقط؛ لا تملك صلاحية تعديلها.":"You can view these fields but do not have permission to edit them.",
  required:ar?"هذا الحقل مطلوب.":"This field is required.",
  saved:ar?"تم حفظ الحقول الإضافية.":"Custom fields saved.",
  config:ar?"اتصال قاعدة البيانات غير متاح.":"Database connection is unavailable."
 };

 async function load(){
  if(!db){setError(t.config);setLoading(false);return;}
  setLoading(true);setError("");
  try{
   const result=await db.rpc("get_custom_fields",{p_entity_type:entityType,p_entity_id:entityId});
   if(result.error)throw result.error;
   setCanManage(!!result.data?.can_manage);
   setFields((result.data?.fields||[]) as CustomField[]);
  }catch(e){setError(getDatabaseError(e,language));setFields([]);setCanManage(false);}
  finally{setLoading(false);}
 }
 useEffect(()=>{if(open)void load();},[open,entityType,entityId,language]);

 function changeValue(fieldId:string,value:string|number|boolean|null){
  setFields(current=>current.map(field=>field.field_id===fieldId?{...field,value}:field));
 }
 async function save(){
  if(!db||!canManage)return;
  for(const field of fields){
   if(field.is_required&&(field.value===null||field.value==="")){
    setError(\`${ar?field.label_ar:field.label_en}: ${t.required}\`);return;
   }
  }
  setSaving(true);setError("");setNotice("");
  try{
   const values=fields.map(field=>({
    field_id:field.field_id,
    value:field.value===null||(field.field_type==="text"&&typeof field.value==="string"&&!field.value.trim())?null:field.value
   }));
   const result=await db.rpc("save_custom_field_values",{p_entity_type:entityType,p_entity_id:entityId,p_values:values});
   if(result.error)throw result.error;
   setNotice(t.saved);await load();
  }catch(e){setError(getDatabaseError(e,language));}
  finally{setSaving(false);}
 }

 return <>
  <button type="button" className="catalog-button" aria-label={t.open} title={t.open} onClick={()=>{setOpen(true);setError("");setNotice("");}}>
   <SlidersHorizontal size={14}/>{compact?null:t.title}{fields.length>0&&<span className="attachment-count">{fields.length}</span>}
  </button>
  {open&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setOpen(false);}}>
   <div className="catalog-modal custom-fields-modal" role="dialog" aria-modal="true" aria-label={t.title}>
    <div className="attachment-heading">
     <div><h2><SlidersHorizontal size={18} style={{verticalAlign:"middle",marginInlineEnd:8}}/>{t.title}</h2><p>{ar?customFieldEntities.find(x=>x.value===entityType)?.ar:customFieldEntities.find(x=>x.value===entityType)?.en}</p></div>
     <button type="button" className="catalog-button" onClick={()=>setOpen(false)} aria-label={t.close}><X size={16}/></button>
    </div>
    {error&&<div className="auth-message error" role="alert">{error}</div>}
    {notice&&<div className="notice"><span className="notice-dot"/>{notice}</div>}
    {loading?<div className="empty-state">{t.loading}</div>:<>
     {!canManage&&fields.length>0&&<div className="custom-fields-readonly">{t.readOnly}</div>}
     {!fields.length?<div className="empty-state">{t.empty}</div>:<div className="custom-fields-grid">
      {fields.map(field=><label className="custom-field-item" key={field.field_id}>
       <span>{ar?field.label_ar:field.label_en}{field.is_required&&<b className="custom-field-required"> *</b>}</span>
       {field.field_type==="text"&&<input type="text" value={typeof field.value==="string"?field.value:""} disabled={!canManage||saving} maxLength={2000} onChange={e=>changeValue(field.field_id,e.target.value)}/>}
       {field.field_type==="number"&&<input type="number" step="any" value={field.value===null?"":String(field.value)} disabled={!canManage||saving} onChange={e=>changeValue(field.field_id,e.target.value===""?null:Number(e.target.value))}/>}
       {field.field_type==="date"&&<input type="date" value={typeof field.value==="string"?field.value:""} disabled={!canManage||saving} onChange={e=>changeValue(field.field_id,e.target.value||null)}/>}
       {field.field_type==="select"&&<select value={typeof field.value==="string"?field.value:""} disabled={!canManage||saving} onChange={e=>changeValue(field.field_id,e.target.value||null)}>
        <option value="">{ar?"— اختر —":"— Select —"}</option>{field.options.map(option=><option key={option.value} value={option.value}>{ar?option.label_ar:option.label_en}</option>)}
       </select>}
       {field.field_type==="boolean"&&<span className="custom-field-checkbox"><input type="checkbox" checked={field.value===true} disabled={!canManage||saving} onChange={e=>changeValue(field.field_id,e.target.checked)}/>{ar?"نعم":"Yes"}</span>}
      </label>)}
     </div>}
     {canManage&&fields.length>0&&<div className="catalog-form-actions"><button type="button" className="catalog-button primary" onClick={()=>void save()} disabled={saving}><Save size={15}/>{saving?"…":t.save}</button></div>}
    </>}
   </div>
  </div>}
 </>;
}
