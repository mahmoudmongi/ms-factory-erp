import { useEffect,useState,type ChangeEvent } from "react";
import { Download,FileText,Paperclip,Trash2,Upload,X } from "lucide-react";
import type { Language } from "../i18n";
import { getDatabaseError } from "../lib/erp";
import { supabase } from "../lib/supabase";

export type AttachmentEntityType =
 | "trade_document" | "cash_document" | "cash_transfer" | "bank_reconciliation"
 | "sales_return" | "purchase_return" | "sales_delivery" | "purchase_receipt"
 | "production_order" | "production_receipt" | "subcontract_job" | "subcontract_job_receipt"
 | "production_rework_order" | "quality_inspection" | "journal" | "hr_employee" | "financial_budget";

type Attachment={
 id:string;file_name:string;mime_type:string;file_size:number;description:string|null;
 storage_bucket:string;storage_path:string;uploaded_at:string|null;created_at:string;
};
type Access={can_view:boolean;can_manage:boolean};

const MAX_FILE_SIZE=20*1024*1024;
const ACCEPTED_MIME=[
 "application/pdf","image/jpeg","image/png","image/webp","application/msword",
 "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
 "application/vnd.ms-excel","application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
 "text/csv","text/plain"
];
const MIME_BY_EXTENSION:Record<string,string>={
 pdf:"application/pdf",jpg:"image/jpeg",jpeg:"image/jpeg",png:"image/png",webp:"image/webp",
 doc:"application/msword",docx:"application/vnd.openxmlformats-officedocument.wordprocessingml.document",
 xls:"application/vnd.ms-excel",xlsx:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
 csv:"text/csv",txt:"text/plain"
};

export default function DocumentAttachments({
 entityType,entityId,language,compact=false
}:{entityType:AttachmentEntityType;entityId:string;language:Language;compact?:boolean}){
 const ar=language==="ar";
 const db=supabase as any;
 const [open,setOpen]=useState(false),[loading,setLoading]=useState(false),[uploading,setUploading]=useState(false);
 const [access,setAccess]=useState<Access>({can_view:false,can_manage:false});
 const [attachments,setAttachments]=useState<Attachment[]>([]);
 const [description,setDescription]=useState(""),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const entityLabels:Record<AttachmentEntityType,{ar:string;en:string}>={
  trade_document:{ar:"الفاتورة أو أمر البيع والشراء",en:"Sales or purchase document"},
  cash_document:{ar:"سند خزينة",en:"Treasury voucher"},
  cash_transfer:{ar:"تحويل خزينة",en:"Cash transfer"},
  bank_reconciliation:{ar:"تسوية بنكية",en:"Bank reconciliation"},
  sales_return:{ar:"مرتجع مبيعات",en:"Sales return"},
  purchase_return:{ar:"مرتجع مشتريات",en:"Purchase return"},
  sales_delivery:{ar:"إذن تسليم",en:"Sales delivery"},
  purchase_receipt:{ar:"إذن استلام مشتريات",en:"Purchase receipt"},
  production_order:{ar:"أمر إنتاج",en:"Production order"},
  production_receipt:{ar:"استلام إنتاج",en:"Production receipt"},
  subcontract_job:{ar:"أمر تصنيع لدى الغير",en:"Subcontract job"},
  subcontract_job_receipt:{ar:"استلام تصنيع لدى الغير",en:"Subcontract receipt"},
  production_rework_order:{ar:"أمر إعادة تشغيل",en:"Rework order"},
  quality_inspection:{ar:"فحص جودة",en:"Quality inspection"},
  journal:{ar:"قيد يومية",en:"Journal entry"},
  hr_employee:{ar:"ملف موظف",en:"Employee file"},
  financial_budget:{ar:"موازنة مالية",en:"Financial budget"}
 };

 const t={
  title:ar?"المرفقات":"Attachments",
  upload:ar?"رفع ملف":"Upload file",
  open:ar?"عرض المرفقات":"Open attachments",
  download:ar?"تنزيل":"Download",
  remove:ar?"حذف":"Delete",
  close:ar?"إغلاق":"Close",
  empty:ar?"لا توجد مرفقات لهذا السجل.":"No attachments for this record.",
  loading:ar?"جارٍ تحميل المرفقات...":"Loading attachments...",
  noPermission:ar?"ليس لديك صلاحية عرض مرفقات هذا السجل.":"You do not have permission to view this record's attachments.",
  uploadHint:ar?"PDF وصور وملفات Word وExcel وCSV وTXT — بحد أقصى 20 ميجابايت.":"PDF, images, Word, Excel, CSV and TXT — maximum 20 MB.",
  description:ar?"وصف مختصر (اختياري)":"Short description (optional)",
  uploaded:ar?"تم رفع الملف وحفظه.":"File uploaded and saved.",
  deleted:ar?"تم حذف المرفق.":"Attachment deleted.",
  cleanup:ar?"تم إخفاء المرفق، لكن تعذر تنظيف الملف من التخزين. يرجى مراجعة المسؤول.":"Attachment was hidden, but storage cleanup failed. Please contact an administrator.",
  invalid:ar?"نوع الملف غير مدعوم أو حجمه أكبر من 20 ميجابايت.":"Unsupported file type or file exceeds 20 MB.",
  confirm:ar?"هل تريد حذف هذا المرفق؟":"Delete this attachment?",
  config:ar?"اتصال قاعدة البيانات غير متاح.":"Database connection is unavailable."
 };

 async function load(){
  if(!db){setError(t.config);setLoading(false);return;}
  setLoading(true);setError("");
  try{
   const accessResult=await db.rpc("get_document_attachment_access",{p_entity_type:entityType,p_entity_id:entityId});
   if(accessResult.error)throw accessResult.error;
   const next:Access={can_view:!!accessResult.data?.can_view,can_manage:!!accessResult.data?.can_manage};
   setAccess(next);
   if(!next.can_view){setAttachments([]);setError(t.noPermission);return;}
   const result=await db.from("document_attachments")
    .select("id,file_name,mime_type,file_size,description,storage_bucket,storage_path,uploaded_at,created_at")
    .eq("entity_type",entityType).eq("entity_id",entityId).eq("status","uploaded")
    .order("created_at",{ascending:false});
   if(result.error)throw result.error;
   setAttachments((result.data||[]) as Attachment[]);
  }catch(e){setError(getDatabaseError(e,language));}
  finally{setLoading(false);}
 }

 useEffect(()=>{if(open)void load();},[open,entityType,entityId,language]);

 function inferMime(file:File){
  const extension=file.name.split(".").pop()?.toLowerCase()||"";
  return file.type||MIME_BY_EXTENSION[extension]||"";
 }

 async function removePending(meta:{attachment_id:string;bucket_id:string;storage_path:string}){
  try{
   await db.rpc("delete_document_attachment",{p_attachment_id:meta.attachment_id});
   await db.storage.from(meta.bucket_id).remove([meta.storage_path]);
  }catch{/* Preserve the original upload/finalize error; deleted metadata is no longer readable. */}
 }

 async function uploadFile(event:ChangeEvent<HTMLInputElement>){
  const input=event.currentTarget;
  const file=input.files?.[0];
  if(!file)return;
  const mime=inferMime(file);
  if(file.size<1||file.size>MAX_FILE_SIZE||!ACCEPTED_MIME.includes(mime)){
   setError(t.invalid);input.value="";return;
  }
  if(!db||!access.can_manage){setError(t.noPermission);input.value="";return;}
  setUploading(true);setError("");setNotice("");
  let meta:{attachment_id:string;bucket_id:string;storage_path:string}|null=null;
  let isFinalized=false;
  try{
   const created=await db.rpc("create_document_attachment",{
    p_entity_type:entityType,p_entity_id:entityId,p_file_name:file.name,
    p_mime_type:mime,p_file_size:file.size,p_description:description.trim()||null
   });
   if(created.error)throw created.error;
   meta=created.data as typeof meta;
   if(!meta?.attachment_id||!meta.bucket_id||!meta.storage_path)throw new Error(ar?"تعذر إنشاء سجل المرفق.":"Attachment metadata was not created.");
   const stored=await db.storage.from(meta.bucket_id).upload(meta.storage_path,file,{
    cacheControl:"3600",upsert:false,contentType:mime
   });
   if(stored.error)throw stored.error;
   const finalized=await db.rpc("finalize_document_attachment",{p_attachment_id:meta.attachment_id});
   if(finalized.error)throw finalized.error;
   isFinalized=true;
   setDescription("");setNotice(t.uploaded);await load();
  }catch(e){
   if(meta&&!isFinalized)await removePending(meta);
   setError(getDatabaseError(e,language));
  }finally{setUploading(false);input.value="";}
 }

 async function downloadFile(file:Attachment){
  if(!db)return;
  setError("");setNotice("");
  try{
   const result=await db.storage.from(file.storage_bucket).download(file.storage_path);
   if(result.error)throw result.error;
   const url=URL.createObjectURL(result.data);
   const link=document.createElement("a");
   link.href=url;link.download=file.file_name;link.rel="noopener";
   document.body.appendChild(link);link.click();link.remove();
   window.setTimeout(()=>URL.revokeObjectURL(url),30000);
  }catch(e){setError(getDatabaseError(e,language));}
 }

 async function deleteFile(file:Attachment){
  if(!db||!window.confirm(t.confirm))return;
  setError("");setNotice("");
  try{
   const removed=await db.rpc("delete_document_attachment",{p_attachment_id:file.id});
   if(removed.error)throw removed.error;
   const result=await db.storage.from(file.storage_bucket).remove([file.storage_path]);
   setNotice(result.error?t.cleanup:t.deleted);
   await load();
  }catch(e){setError(getDatabaseError(e,language));}
 }

 function sizeLabel(size:number){
  if(size<1024)return \`${size} B\`;
  if(size<1024*1024)return \`${(size/1024).toFixed(1)} KB\`;
  return \`${(size/1024/1024).toFixed(1)} MB\`;
 }

 return <>
  <button type="button" className="catalog-button" aria-label={t.open} title={t.open} onClick={()=>{setOpen(true);setError("");setNotice("");}}>
   {compact?<Paperclip size={14}/>:<><Paperclip size={14}/>{t.title}</>}{attachments.length>0&&<span className="attachment-count">{attachments.length}</span>}
  </button>
  {open&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setOpen(false);}}>
   <div className="catalog-modal attachment-modal" role="dialog" aria-modal="true" aria-label={t.title}>
    <div className="attachment-heading">
     <div><h2><Paperclip size={18} style={{verticalAlign:"middle",marginInlineEnd:8}}/>{t.title}</h2><p>{ar?entityLabels[entityType].ar:entityLabels[entityType].en}</p></div>
     <button type="button" className="catalog-button" onClick={()=>setOpen(false)} aria-label={t.close}><X size={16}/></button>
    </div>
    {error&&<div className="auth-message error" role="alert">{error}</div>}
    {notice&&<div className="notice"><span className="notice-dot"/>{notice}</div>}
    {loading?<div className="empty-state">{t.loading}</div>:access.can_view&&<>
     {access.can_manage&&<div className="attachment-upload">
      <label className="attachment-description">{t.description}<input value={description} onChange={e=>setDescription(e.target.value)} maxLength={500}/></label>
      <label className="catalog-button primary attachment-upload-button">
       <Upload size={15}/>{uploading?t.loading:t.upload}
       <input type="file" accept=".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx,.xls,.xlsx,.csv,.txt" disabled={uploading} onChange={uploadFile}/>
      </label>
      <small>{t.uploadHint}</small>
     </div>}
     <div className="attachment-list">
      {attachments.length===0?<div className="empty-state">{t.empty}</div>:attachments.map(file=><div className="attachment-row" key={file.id}>
       <div className="attachment-file">
        <FileText size={18}/>
        <div><strong>{file.file_name}</strong><small>{sizeLabel(Number(file.file_size))} · {new Date(file.uploaded_at||file.created_at).toLocaleString(ar?"ar-EG":"en-US")}{file.description?\` · ${file.description}\`:""}</small></div>
       </div>
       <div className="catalog-actions">
        <button type="button" className="catalog-button" onClick={()=>void downloadFile(file)}><Download size={14}/>{t.download}</button>
        {access.can_manage&&<button type="button" className="catalog-button" onClick={()=>void deleteFile(file)}><Trash2 size={14}/>{t.remove}</button>}
       </div>
      </div>)}
     </div>
    </>}
   </div>
  </div>}
 </>;
}
