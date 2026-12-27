import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Plus, ShieldCheck, X, Search, KeyRound, Pencil, Eye, EyeOff, Copy, Check } from "lucide-react";
import type { Language } from "../../i18n";
import { supabase } from "../../lib/supabase";
import { getDatabaseError, fetchAllRows } from "../../lib/erp";
import PlaceholderSelect from "../../components/PlaceholderSelect";
import UserPermissionsDialog from "./UserPermissionsDialog";

type Role={id:string;code:string;name_ar:string;name_en:string};
type Branch={id:string;code:string;name_ar:string;name_en:string;is_active:boolean};
type Profile={id:string;username:string|null;display_name:string;email:string|null;is_active:boolean;email_confirmed:boolean};
type UserRow=Profile & {role:Role|null;branches:Branch[]};
const multiBranchProvisioningEnabled=true; // Multi-branch support is handled by the updated admin-create-user Edge Function.
type AccessLevel="inherit"|"none"|"read"|"write";
const modules=[
 {code:"dashboard",ar:"لوحة التحكم",en:"Dashboard"},
 {code:"sales",ar:"المبيعات",en:"Sales"},
 {code:"purchases",ar:"المشتريات",en:"Purchases"},
 {code:"parties",ar:"العملاء والموردون",en:"Customers & Suppliers"},
 {code:"products",ar:"الأصناف",en:"Products"},
 {code:"warehouses",ar:"المخازن",en:"Warehouses"},
 {code:"inventory",ar:"حركات وأرصدة المخزون",en:"Inventory"},
 {code:"production",ar:"التصنيع الداخلي",en:"In-house Manufacturing"},
 {code:"subcontracting",ar:"التصنيع لدى الغير",en:"Subcontracting"},
 {code:"accounting",ar:"الحسابات",en:"Accounting"},
 {code:"treasury",ar:"الخزينة والبنوك",en:"Treasury & Banks"},
 {code:"reports",ar:"التقارير",en:"Reports"},
 {code:"users",ar:"المستخدمون والصلاحيات",en:"Users & Permissions"},
 {code:"settings",ar:"الإعدادات",en:"Settings"},
 {code:"hr",ar:"الموارد البشرية",en:"Human Resources"},
 {code:"quality",ar:"الجودة",en:"Quality"},
] as const;
const words={
 ar:{title:"المستخدمون والصلاحيات",subtitle:"إنشاء حسابات فعلية وإسناد الأدوار والصلاحيات حسب كل وحدة",users:"المستخدمون",add:"إضافة مستخدم",edit:"تعديل المستخدم",passwordOptional:"اتركها فارغة للاحتفاظ بكلمة المرور الحالية",activeToggle:"الحساب نشط",updated:"تم تحديث بيانات المستخدم وصلاحياته.",search:"ابحث باسم المستخدم أو البريد...",name:"اسم المستخدم",email:"بريد إلكتروني اختياري",password:"كلمة المرور المبدئية",showPassword:"إظهار كلمة المرور",hidePassword:"إخفاء كلمة المرور",copyPassword:"نسخ كلمة المرور",copied:"تم النسخ",generatePassword:"توليد كلمة مرور قوية",presetReadonly:"قراءة فقط لكل الوحدات",presetDefaults:"إعادة افتراضيات الدور",role:"الدور الافتراضي",branch:"الفروع المسندة",branchesHint:"اختر فرعاً واحداً أو أكثر. يمكن إسناد المستخدم إلى فروع متعددة داخل المنشأة نفسها.",multiBranchPending:"يمكن إسناد المستخدم إلى عدة فروع داخل المنشأة نفسها.",status:"الحالة",active:"نشط",pending:"دعوة مرسلة / بانتظار تفعيل البريد",inactive:"موقوف",create:"إنشاء المستخدم وحفظ الصلاحيات",cancel:"إلغاء",refresh:"تحديث",required:"أكمل اسم المستخدم وكلمة المرور والدور واختر فرعاً واحداً على الأقل.",empty:"لا يوجد مستخدمون مطابقون.",loading:"جارٍ تحميل المستخدمين...",read:"قراءة فقط",write:"قراءة وكتابة",none:"بدون صلاحية",inherit:"حسب صلاحيات الدور",module:"الوحدة",level:"مستوى الصلاحية",defaults:"الصلاحيات الافتراضية للدور",extra:"استخدم صلاحيات الدور كما هي أو ضع مستوى وصول صريحاً لكل وحدة.",sent:"تم إنشاء المستخدم. يمكنه تسجيل الدخول باسم المستخدم وكلمة المرور.",error:"تعذر تنفيذ العملية.",noAccess:"لا تملك صلاحية إدارة المستخدمين.",invitation:"اسم المستخدم هو بيانات الدخول. البريد الإلكتروني اختياري، وكلمة المرور المبدئية يحددها المدير.",usersCount:"إجمالي المستخدمين",rolesCount:"الأدوار",requiredConfig:"اتصال قاعدة البيانات غير متاح."},
 en:{title:"Users & Permissions",subtitle:"Create real accounts and assign role defaults with per-module access",users:"Users",add:"Add User",edit:"Edit User",passwordOptional:"Leave blank to keep the current password",activeToggle:"Account is active",updated:"User details and permissions updated.",search:"Search username or email...",name:"Username",email:"Optional email",password:"Initial password",showPassword:"Show password",hidePassword:"Hide password",copyPassword:"Copy password",copied:"Copied",generatePassword:"Generate strong password",presetReadonly:"Read-only for all modules",presetDefaults:"Reset role defaults",role:"Default role",branch:"Assigned Branches",branchesHint:"Select one or more branches. A user can be assigned to multiple branches within the same organization.",multiBranchPending:"Users can be assigned to multiple branches within the same organization.",status:"Status",active:"Active",pending:"Invitation sent / awaiting email confirmation",inactive:"Inactive",create:"Create user and save permissions",cancel:"Cancel",refresh:"Refresh",required:"Complete username, initial password and role, then select at least one branch.",empty:"No matching users.",loading:"Loading users...",read:"Read only",write:"Read & write",none:"No access",inherit:"Inherit role permissions",module:"Module",level:"Access level",defaults:"Role default permissions",extra:"Inherit the role permissions as-is or set an explicit access level per module.",sent:"User created. They can sign in with their username and password.",error:"Unable to complete the operation.",noAccess:"You do not have permission to manage users.",invitation:"Username is the sign-in ID. Email is optional; the administrator sets an initial password.",usersCount:"Total users",rolesCount:"Roles",requiredConfig:"Database connection is unavailable."}
};
export default function UsersPage({language,canWrite=false,isActive=true}:{language:Language;canWrite?:boolean;isActive?:boolean}){
 const ar=language==="ar",t=words[language],db=supabase as any;
 const [users,setUsers]=useState<UserRow[]>([]),[roles,setRoles]=useState<Role[]>([]),[branches,setBranches]=useState<Branch[]>([]);
 const [permissionsUser,setPermissionsUser]=useState<UserRow|null>(null);
 const [userModuleAccessRows,setUserModuleAccessRows]=useState<{user_id:string;branch_id:string;module_code:string;access_level:AccessLevel}[]>([]);
 const [query,setQuery]=useState(""),[show,setShow]=useState(false),[editingUserId,setEditingUserId]=useState<string|null>(null),[loading,setLoading]=useState(true),[saving,setSaving]=useState(false);
 const [sortKey,setSortKey]=useState<"username"|"email"|"role"|"branches"|"status">("username"),[sortDirection,setSortDirection]=useState<"asc"|"desc">("asc");
 const [error,setError]=useState(""),[notice,setNotice]=useState("");
 const [draft,setDraft]=useState({username:"",email:"",password:"",role_id:"",branch_ids:[] as string[],is_active:true});
 const [showPassword,setShowPassword]=useState(false),[passwordCopied,setPasswordCopied]=useState(false);
 const [moduleAccess,setModuleAccess]=useState<Record<string,AccessLevel>>({});
 async function load(){
  if(!db){setError(t.requiredConfig);setLoading(false);return;}
  setLoading(true);setError("");
  try{
   const [p,r,b,ur,uba,uma]=await Promise.all([
    fetchAllRows(db.from("profiles").select("id,username,display_name,email,is_active,email_confirmed").order("created_at",{ascending:false}).order("id",{ascending:false})),
    fetchAllRows(db.from("roles").select("id,code,name_ar,name_en").order("code").order("id")),
    fetchAllRows(db.from("branches").select("id,code,name_ar,name_en,is_active").order("code").order("id")),
    fetchAllRows(db.from("user_roles").select("user_id,role_id").order("user_id").order("role_id")),
    fetchAllRows(db.from("user_branch_access").select("user_id,branch_id").order("user_id").order("branch_id")),
    fetchAllRows(db.from("user_module_access").select("user_id,branch_id,module_code,access_level").order("user_id").order("branch_id").order("module_code"))
   ]);
   for(const x of [p,r,b,ur,uba,uma])if(x.error)throw x.error;
   const roleMap=new Map((r.data||[]).map((x:Role)=>[x.id,x]));
   const branchMap=new Map((b.data||[]).map((x:Branch)=>[x.id,x]));
   const roleByUser=new Map((ur.data||[]).map((x:any)=>[x.user_id,x.role_id]));
   const branchByUser=new Map<string,string[]>();
   for(const row of uba.data||[]){const assigned=branchByUser.get(row.user_id)||[];assigned.push(row.branch_id);branchByUser.set(row.user_id,assigned);}
   setUsers((p.data||[]).map((x:Profile)=>({...x,role:roleMap.get(roleByUser.get(x.id)||"")||null,branches:(branchByUser.get(x.id)||[]).map(id=>branchMap.get(id)).filter(Boolean) as Branch[]})));
   setRoles(r.data||[]);setBranches(b.data||[]);setUserModuleAccessRows((uma.data||[]) as {user_id:string;branch_id:string;module_code:string;access_level:AccessLevel}[]);
  }catch(e){setError(getDatabaseError(e,language));}finally{setLoading(false);}
 }
 useEffect(()=>{ if(isActive) void load(); },[language,isActive]);
 const filtered=useMemo(()=>users.filter(u=>[u.username||u.display_name,u.email||""].some(v=>v.toLowerCase().includes(query.trim().toLowerCase()))).sort((a,b)=>{const value=(u:UserRow):string|number=>sortKey==="username"?(u.username||u.display_name):sortKey==="email"?(u.email||""):sortKey==="role"?(ar?(u.role?.name_ar||""):(u.role?.name_en||u.role?.name_ar||"")):sortKey==="branches"?u.branches.map(branch=>ar?branch.name_ar:branch.name_en||branch.name_ar).join(" "):Number(u.is_active);const left=value(a),right=value(b);const result=typeof left==="number"&&typeof right==="number"?left-right:String(left).localeCompare(String(right),ar?"ar":"en",{numeric:true,sensitivity:"base"});return (sortDirection==="asc"?1:-1)*result||String(a.username||a.display_name).localeCompare(String(b.username||b.display_name));}),[users,query,sortKey,sortDirection,ar]);
 function toggleSort(key:typeof sortKey){if(sortKey!==key){setSortKey(key);setSortDirection("desc");}else if(sortDirection==="desc")setSortDirection("asc");else if(key==="username")setSortDirection("desc");else{setSortKey("username");setSortDirection("asc");}}
 function sortHeader(label:string,key:typeof sortKey){return <button type="button" className={`table-sort-trigger${sortKey===key?" active":""}`} onClick={()=>toggleSort(key)} aria-label={`${label}: ${sortKey===key?(sortDirection==="asc"?"ascending":"descending"):"sort"}`}>{label}</button>;}
 function defaultsForRole(_roleId:string):Record<string,AccessLevel>{
  return Object.fromEntries(modules.map(m=>[m.code,"inherit" as AccessLevel]));
 }
 function generatePassword(){const alphabet="ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#$%";const bytes=new Uint32Array(16);crypto.getRandomValues(bytes);setDraft(v=>({...v,password:Array.from(bytes,x=>alphabet[x%alphabet.length]).join("")}));setPasswordCopied(false);setShowPassword(true);}
 function copyPassword(){if(!draft.password)return;navigator.clipboard?.writeText(draft.password).then(()=>{setPasswordCopied(true);setTimeout(()=>setPasswordCopied(false),2000);}).catch(()=>{});}
 function openCreate(){const roleId="";const firstBranch=branches.find(branch=>branch.is_active);setShowPassword(false);setPasswordCopied(false);setEditingUserId(null);setDraft({username:"",email:"",password:"",role_id:roleId,branch_ids:firstBranch?[firstBranch.id]:[],is_active:true});setModuleAccess({});setError("");setNotice("");setShow(true);}
 function openEdit(user:UserRow){
  setShowPassword(false);setPasswordCopied(false);setEditingUserId(user.id);
  setDraft({username:user.username||user.display_name,email:user.email||"",password:"",role_id:user.role?.id||"",branch_ids:user.branches.map(branch=>branch.id),is_active:user.is_active});
  const overrides=userModuleAccessRows.filter(row=>row.user_id===user.id);
  const access:Record<string,AccessLevel>={};
  for(const module of modules){const branchOverride=overrides.find(row=>row.module_code===module.code);access[module.code]=branchOverride?.access_level||"inherit";}
  setModuleAccess(access);setError("");setNotice("");setShow(true);
 }
 function toggleBranch(branchId:string,checked:boolean){if(checked&&!multiBranchProvisioningEnabled&&draft.branch_ids.length>=1&&!draft.branch_ids.includes(branchId)){setError(t.multiBranchPending);return;}setError("");setDraft(v=>({...v,branch_ids:checked?[...new Set([...v.branch_ids,branchId])]:v.branch_ids.filter(id=>id!==branchId)}));}
 function changeRole(roleId:string){setDraft(v=>({...v,role_id:roleId}));setModuleAccess(defaultsForRole(roleId));}
 async function submit(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!db)return;
  if(!draft.username.trim()||(!editingUserId&&draft.password.length<10)||(editingUserId&&draft.password.length>0&&draft.password.length<10)||!draft.role_id||!draft.branch_ids.length){setError(t.required);return;}
  setSaving(true);setError("");setNotice("");
  try{
   const payload={action:editingUserId?"update":"create",user_id:editingUserId,username:draft.username.trim().toLowerCase(),email:draft.email.trim(),password:draft.password,role_id:draft.role_id,branch_id:draft.branch_ids[0],branch_ids:draft.branch_ids,is_active:draft.is_active,preferred_language:language,
    module_access:modules.map(m=>({module_code:m.code,access_level:moduleAccess[m.code]||"inherit"}))};
   const {data,error}=await db.functions.invoke("admin-create-user",{body:payload});
   if(error)throw error;if(data?.error)throw new Error(data.error);
   setShow(false);setNotice(editingUserId?t.updated:t.sent);setEditingUserId(null);await load();
  }catch(e){setError(getDatabaseError(e,language)||t.error);}finally{setSaving(false);}
 }
 const roleName=(r:Role|null)=>r?(ar?r.name_ar:r.name_en||r.name_ar):"—";
 return <section>
  <div className="module-toolbar"><div><h2>{t.title}</h2><p>{t.subtitle}</p></div><div className="catalog-actions"><div className="user-search"><Search size={16}/><input type="search" className="catalog-search" value={query} onChange={e=>setQuery(e.target.value)} placeholder={t.search}/></div>{canWrite&&<button className="catalog-button primary" onClick={openCreate}><Plus size={16}/>{t.add}</button>}</div></div>
  <div className="catalog-summary"><article><span>{t.usersCount}</span><strong>{users.length}</strong></article><article><span>{t.rolesCount}</span><strong>{roles.length}</strong></article><article><span>{t.active}</span><strong>{users.filter(u=>u.is_active&&u.email_confirmed).length}</strong></article></div>
  {notice&&<div className="auth-message success">{notice}</div>}{error&&<div className="auth-message error" role="alert">{error}</div>}
  <div className="panel catalog-table-panel"><div className="table-wrap"><table><thead><tr><th>{sortHeader(t.name,"username")}</th><th>{sortHeader(t.email,"email")}</th><th>{sortHeader(t.role,"role")}</th><th>{sortHeader(t.branch,"branches")}</th><th>{sortHeader(t.status,"status")}</th>{canWrite&&<th>{ar?"إجراءات":"Actions"}</th>}</tr></thead><tbody>{filtered.map(u=><tr key={u.id}><td>{u.username||u.display_name}</td><td dir="ltr">{u.email||"—"}</td><td><span className="type-chip">{roleName(u.role)}</span></td><td>{u.branches.length?u.branches.map(branch=>ar?branch.name_ar:branch.name_en||branch.name_ar).join(" / "):"—"}</td><td><span className={u.is_active&&u.email_confirmed?"stock-pill":"stock-pill low"}>{!u.is_active?t.inactive:u.email_confirmed?t.active:t.pending}</span></td>{canWrite&&<td className="row-actions"><button className="catalog-button" onClick={()=>openEdit(u)} title={t.edit} aria-label={t.edit}><Pencil size={15}/>{t.edit}</button><button className="catalog-button" onClick={()=>setPermissionsUser(u)} title={ar?"صلاحيات الإجراءات":"Action permissions"} aria-label={ar?"صلاحيات الإجراءات":"Action permissions"}><ShieldCheck size={15}/>{ar?"الصلاحيات":"Permissions"}</button></td>}</tr>)}</tbody><tfoot><tr><th>{ar?"الإجمالي":"Total"}: {filtered.length}</th><th/><th/><th/><th/>{canWrite&&<th/>}</tr></tfoot></table>{loading&&<div className="empty-state">{t.loading}</div>}{!loading&&!filtered.length&&<div className="empty-state">{t.empty}</div>}</div></div>
  {show&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget&&!saving)setShow(false);}}><div className="catalog-modal wide user-modal" role="dialog" aria-modal="true"><div className="user-modal-head"><div><h2>{editingUserId?t.edit:t.add}</h2><p>{t.invitation}</p></div><button className="catalog-button icon-only-action" onClick={()=>setShow(false)} disabled={saving} title={ar?"إغلاق":"Close"} aria-label={ar?"إغلاق":"Close"}><X size={17}/></button></div>
   <form onSubmit={submit}><div className="catalog-form"><label>{t.name}<input autoFocus dir="ltr" autoComplete="username" minLength={3} maxLength={32} pattern="[A-Za-z0-9][A-Za-z0-9._-]{2,31}" value={draft.username} onChange={e=>setDraft({...draft,username:e.target.value.toLowerCase()})} required/></label><label>{t.email}<input dir="ltr" type="email" autoComplete="email" value={draft.email} onChange={e=>setDraft({...draft,email:e.target.value})}/></label><label className="full">{t.password}<span className="password-field-row"><input dir="ltr" type={showPassword?"text":"password"} autoComplete="new-password" minLength={10} value={draft.password} onChange={e=>{setDraft({...draft,password:e.target.value});setPasswordCopied(false);}} required={!editingUserId}/><button type="button" className="catalog-button icon-only-action" onClick={()=>setShowPassword(v=>!v)} title={showPassword?t.hidePassword:t.showPassword} aria-label={showPassword?t.hidePassword:t.showPassword}>{showPassword?<EyeOff size={16}/>:<Eye size={16}/>}</button><button type="button" className="catalog-button icon-only-action" onClick={()=>void copyPassword()} disabled={!draft.password} title={passwordCopied?t.copied:t.copyPassword} aria-label={t.copyPassword}>{passwordCopied?<Check size={16}/>:<Copy size={16}/>}</button><button type="button" className="catalog-button" onClick={generatePassword} title={t.generatePassword} aria-label={t.generatePassword}><KeyRound size={15}/></button></span>{editingUserId&&<small className="operation-subtitle">{t.passwordOptional}</small>}</label><label>{t.role}<PlaceholderSelect value={draft.role_id} required hint={ar?"اختر الدور":"Select a role"} label={t.role} onChange={e=>changeRole(e.target.value)}>{roles.map(r=><option key={r.id} value={r.id}>{roleName(r)}</option>)}</PlaceholderSelect></label><div className="full"><span className="field-label">{t.branch}</span><p className="caption">{t.branchesHint}</p><div className="user-branch-list">{branches.filter(branch=>branch.is_active).map(branch=><label key={branch.id}><input type="checkbox" checked={draft.branch_ids.includes(branch.id)} disabled={!multiBranchProvisioningEnabled&&!draft.branch_ids.includes(branch.id)&&draft.branch_ids.length>=1} onChange={e=>toggleBranch(branch.id,e.target.checked)}/><span>{ar?branch.name_ar:branch.name_en||branch.name_ar}</span></label>)}</div></div></div>
    <label className="user-active-toggle full"><input type="checkbox" checked={draft.is_active} onChange={e=>setDraft({...draft,is_active:e.target.checked})}/><span>{t.activeToggle}</span></label>
    <div className="user-permissions-head"><div><h3>{t.defaults}</h3><p>{t.extra}</p><div className="catalog-actions"><button type="button" className="catalog-button" onClick={()=>setModuleAccess(Object.fromEntries(modules.map(m=>[m.code,"read" as AccessLevel])))}>{t.presetReadonly}</button><button type="button" className="catalog-button" onClick={()=>setModuleAccess(defaultsForRole(draft.role_id))} disabled={!draft.role_id}>{t.presetDefaults}</button></div></div><ShieldCheck size={20}/></div>
    <div className="user-permissions-grid">{modules.map(m=><label key={m.code}><span>{ar?m.ar:m.en}</span><select value={moduleAccess[m.code]||"inherit"} onChange={e=>setModuleAccess(v=>({...v,[m.code]:e.target.value as AccessLevel}))}><option value="inherit">{t.inherit}</option><option value="none">{t.none}</option><option value="read">{t.read}</option><option value="write">{t.write}</option></select></label>)}</div>
    {error&&<div className="auth-message error">{error}</div>}<div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>setShow(false)} disabled={saving}>{t.cancel}</button><button type="submit" className="catalog-button primary" disabled={saving||!roles.length||!branches.some(branch=>branch.is_active)||!draft.branch_ids.length}><KeyRound size={15}/>{saving?"…":editingUserId?t.edit:t.create}</button></div>
   </form></div></div>}
  {permissionsUser&&<UserPermissionsDialog language={language} userId={permissionsUser.id} userName={permissionsUser.username||permissionsUser.display_name} branches={permissionsUser.branches} onClose={()=>setPermissionsUser(null)}/>}
 </section>;
}
