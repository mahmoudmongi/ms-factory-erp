import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
// No localhost fallback: a page served from the developer machine must never be
// able to call these functions in a deployed project. Local runs set APP_ORIGIN.
const DEFAULT_ORIGINS="https://ms-factory-erp.msfsys.workers.dev,https://ms-factory-erp-dev.msfsys.workers.dev";
const ALLOWED_ORIGINS=(Deno.env.get("APP_ORIGIN")??DEFAULT_ORIGINS).split(",").map(x=>x.trim()).filter(Boolean);
const BASE_HEADERS={"Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS","Vary":"Origin","Content-Type":"application/json"} as Record<string,string>;
function corsFor(req:Request):Record<string,string>{
 const origin=req.headers.get("Origin");
 const allowed=origin&&ALLOWED_ORIGINS.includes(origin)?origin:ALLOWED_ORIGINS[0];
 return {...BASE_HEADERS,"Access-Control-Allow-Origin":allowed};
}
const modules=["dashboard","sales","purchases","parties","products","warehouses","inventory","production","subcontracting","accounting","treasury","reports","users","settings","hr","quality"];
const accessRank:Record<string,number>={none:0,read:1,write:2};
Deno.serve(async(req:Request)=>{
 const cors=corsFor(req);
 const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:cors});
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(req.method!=="POST")return json({error:"Method not allowed"},405);
 const url=Deno.env.get("SUPABASE_URL"),key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),token=(req.headers.get("Authorization")??"").replace(/^Bearer\s+/i,"");
 if(!url||!key||!token)return json({error:"Unauthorized"},401);
 const admin=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
 const {data:authData,error:authError}=await admin.auth.getUser(token);
 if(authError||!authData.user)return json({error:"Invalid session"},401);
 const callerId=authData.user.id;
 try{
  const {data:profile,error:profileErr}=await admin.from("profiles").select("is_active").eq("id",callerId).maybeSingle();
  if(profileErr)throw profileErr;if(!profile?.is_active)return json({error:"Your account is inactive"},403);
  const {data:roleRows,error:roleErr}=await admin.from("user_roles").select("role_id,roles(code)").eq("user_id",callerId);
  if(roleErr)throw roleErr;
  const roleIds=(roleRows??[]).map((x:any)=>x.role_id);
  if(!roleIds.length)return json({error:"You do not have permission to manage users"},403);
  const {data:grants,error:grantErr}=await admin.from("role_permissions").select("permission_id").in("role_id",roleIds);
  if(grantErr)throw grantErr;
  const {data:manage,error:manageErr}=await admin.from("permissions").select("id").eq("code","users.manage").maybeSingle();
  if(manageErr)throw manageErr;
  if(!manage||(grants??[]).every((x:any)=>x.permission_id!==manage.id))return json({error:"You do not have permission to manage users"},403);
  const callerIsSuper=(roleRows??[]).some((x:any)=>x.roles?.code==="super_admin");
  const body=await req.json();
  if(!body||typeof body!=="object"||Array.isArray(body))return json({error:"Invalid request body"},400);
  const username=String(body.username??"").trim().toLowerCase();
  const email=String(body.email??"").trim().toLowerCase();
  const password=String(body.password??"");
  const action=body.action==="update"?"update":"create";
  const targetUserId=String(body.user_id??"");
  const employeeId=String(body.employee_id??"");
  const roleId=String(body.role_id??"");
  const requestedBranchIds:string[]=Array.isArray(body.branch_ids)?body.branch_ids.map((value:unknown)=>String(value)):[String(body.branch_id??"")];
  const branchIds=[...new Set(requestedBranchIds.filter(Boolean))];
  if(body.module_access!==undefined&&!Array.isArray(body.module_access))return json({error:"Invalid module permission"},400);
  const moduleAccess=Array.isArray(body.module_access)?body.module_access:[];
  if(!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(username)||!roleId||!branchIds.length||branchIds.length>50||(action==="create"&&password.length<10)||(action==="update"&&password.length>0&&password.length<10)||(action==="update"&&!targetUserId))return json({error:"Use a valid username, role, 1–50 branches, and a password of at least 10 characters when creating or changing a password."},400);
  if(email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return json({error:"Enter a valid email address or leave it empty."},400);
  const {data:existing,error:existingErr}=await admin.from("profiles").select("id").ilike("username",username).maybeSingle();
  if(existingErr)throw existingErr;if(existing&&existing.id!==targetUserId)return json({error:"This username is already in use."},409);
  const {data:overrides,error:overrideErr}=await admin.from("user_module_access").select("access_level,branch_id").eq("user_id",callerId).eq("module_code","users");
  if(overrideErr)throw overrideErr;
  for(const branchId of branchIds){
   const scoped=(overrides??[]).find((x:any)=>x.branch_id===branchId)??(overrides??[]).find((x:any)=>x.branch_id===null);
   if(scoped&&scoped.access_level!=="write")return json({error:"User administration is read-only for one or more selected branches"},403);
  }
  const {data:branchRows,error:branchErr}=await admin.from("branches").select("id,organization_id").in("id",branchIds).eq("is_active",true);
  if(branchErr)throw branchErr;
  if((branchRows??[]).length!==branchIds.length)return json({error:"One or more selected branches were not found or are inactive"},400);
  if(new Set((branchRows??[]).map((x:any)=>x.organization_id)).size!==1)return json({error:"All selected branches must belong to the same organization"},400);
  const {data:callerBranches,error:callerBranchErr}=await admin.from("user_branch_access").select("branch_id").eq("user_id",callerId);
  if(callerBranchErr)throw callerBranchErr;
  const callerBranchSet=new Set<string>((callerBranches??[]).map((x:any)=>String(x.branch_id)));
  if(!callerIsSuper&&branchIds.some((id:string)=>!callerBranchSet.has(id)))return json({error:"You do not have access to every selected branch"},403);
  const {data:role,error:roleError}=await admin.from("roles").select("id,code").eq("id",roleId).maybeSingle();
  if(roleError)throw roleError;if(!role)return json({error:"Selected role was not found"},400);
  if(role.code==="super_admin"&&!callerIsSuper)return json({error:"Only a Super Admin can assign the Super Admin role."},403);
  const [callerRolePermissionsResult,permissionCatalogResult,callerModuleAccessResult,targetRolePermissionsResult]=await Promise.all([
   admin.from("role_permissions").select("permission_id").in("role_id",roleIds),
   admin.from("permissions").select("id,code"),
   admin.from("user_module_access").select("branch_id,module_code,access_level").eq("user_id",callerId),
   admin.from("role_permissions").select("permission_id").eq("role_id",roleId)
  ]);
  if(callerRolePermissionsResult.error)throw callerRolePermissionsResult.error;
  if(permissionCatalogResult.error)throw permissionCatalogResult.error;
  if(callerModuleAccessResult.error)throw callerModuleAccessResult.error;
  if(targetRolePermissionsResult.error)throw targetRolePermissionsResult.error;
  const permissionCodeById=new Map((permissionCatalogResult.data??[]).map((x:any)=>[x.id,String(x.code)]));
  const allPermissionCodes=(permissionCatalogResult.data??[]).map((x:any)=>String(x.code));
  const callerRoleCodes=new Set((callerRolePermissionsResult.data??[]).map((x:any)=>permissionCodeById.get(x.permission_id)).filter(Boolean) as string[]);
  const targetRoleCodes=(targetRolePermissionsResult.data??[]).map((x:any)=>permissionCodeById.get(x.permission_id)).filter(Boolean) as string[];
  const callerModuleRows=(callerModuleAccessResult.data??[]) as any[];
  const getCallerModuleLevel=(branchId:string,moduleCode:string):string=>{
   const override=callerModuleRows.find(x=>x.module_code===moduleCode&&x.branch_id===branchId)??callerModuleRows.find(x=>x.module_code===moduleCode&&x.branch_id===null);
   if(override)return String(override.access_level);
   const codes=[...callerRoleCodes].filter(code=>code.startsWith(moduleCode+"."));
   const modulePermissionCodes=allPermissionCodes.filter(code=>code.startsWith(moduleCode+"."));
   const nonViewCodes=modulePermissionCodes.filter(code=>code!==moduleCode+".view");
   return nonViewCodes.length>0&&modulePermissionCodes.every(code=>codes.includes(code))?"write":codes.includes(moduleCode+".view")?"read":"none";
  };
  const getCallerEffectivePermissions=(branchId:string):Set<string>=>{
   const effective=new Set<string>();
   for(const moduleCode of modules){
    const override=callerModuleRows.find(x=>x.module_code===moduleCode&&x.branch_id===branchId)??callerModuleRows.find(x=>x.module_code===moduleCode&&x.branch_id===null);
    if(override){
     if(override.access_level==="write"){
      for(const code of allPermissionCodes)if(code.startsWith(moduleCode+"."))effective.add(code);
     }else if(override.access_level==="read"&&allPermissionCodes.includes(moduleCode+".view"))effective.add(moduleCode+".view");
    }else{
     for(const code of callerRoleCodes)if(code.startsWith(moduleCode+"."))effective.add(code);
    }
   }
   return effective;
  };
  if(!callerIsSuper){
   for(const branchId of branchIds){
    const effective=getCallerEffectivePermissions(branchId);
    if(targetRoleCodes.some(code=>!effective.has(code)))return json({error:"You cannot assign a role with permissions beyond your own access."},403);
    if(moduleAccess.some((item:any)=>item.access_level!=="inherit"&&accessRank[String(item.access_level)]>accessRank[getCallerModuleLevel(branchId,String(item.module_code))]))return json({error:"You cannot grant module access beyond your own access."},403);
   }
  }
  const validLevels=new Set(["inherit","none","read","write"]);
  const moduleCodes=moduleAccess.map((item:any)=>String(item?.module_code??""));
  if(moduleAccess.length>modules.length||new Set(moduleCodes).size!==moduleCodes.length)return json({error:"Invalid module permission"},400);
  for(const item of moduleAccess)if(!item||!modules.includes(String(item.module_code))||!validLevels.has(String(item.access_level)))return json({error:"Invalid module permission"},400);
  const authEmail=email||`${username}@accounts.ms-factory.invalid`;
  if(action==="update"){
   if(!callerIsSuper&&targetUserId===callerId)return json({error:"You cannot change your own role or access."},403);
   const {data:target,error:targetError}=await admin.from("profiles").select("id").eq("id",targetUserId).maybeSingle();
   if(targetError)throw targetError;if(!target)return json({error:"User account was not found"},404);
   const {data:targetRoleRows,error:targetRoleRowsError}=await admin.from("user_roles").select("role_id,roles(code)").eq("user_id",targetUserId);
   if(targetRoleRowsError)throw targetRoleRowsError;
   if(!callerIsSuper&&(targetRoleRows??[]).some((x:any)=>x.roles?.code==="super_admin"))return json({error:"Only a Super Admin can modify a Super Admin account."},403);
   const {data:targetBranches,error:targetBranchesError}=await admin.from("user_branch_access").select("branch_id").eq("user_id",targetUserId);
   if(targetBranchesError)throw targetBranchesError;
   const targetBranchIds=(targetBranches??[]).map((x:any)=>String(x.branch_id)) as string[];
   if(!callerIsSuper&&(!targetBranchIds.length||targetBranchIds.some((id:string)=>!callerBranchSet.has(id))))return json({error:"You cannot manage a user assigned to branches outside your access."},403);
   if(targetBranchIds.length){
    const {data:targetBranchRows,error:targetBranchRowsError}=await admin.from("branches").select("id,organization_id").in("id",targetBranchIds);
    if(targetBranchRowsError)throw targetBranchRowsError;
    const selectedOrganization=(branchRows??[])[0]?.organization_id;
    if((targetBranchRows??[]).some((x:any)=>x.organization_id!==selectedOrganization))return json({error:"You cannot edit a user assigned to another organization"},403);
   }
   let employeeRecord:any=null;
   if(employeeId){
    const {data:employee,error:employeeError}=await admin.from("hr_employees").select("id,branch_id,user_id").eq("id",employeeId).maybeSingle();
    if(employeeError)throw employeeError;
    if(!employee||!branchIds.includes(employee.branch_id))return json({error:"Employee must belong to one of the selected branches"},400);
    if(employee.user_id&&employee.user_id!==targetUserId)return json({error:"This employee is already linked to another login account"},409);
    employeeRecord=employee;
   }
   // Snapshot before any write so a mid-sequence failure restores the old
   // state instead of leaving a user with no role/branch/module access.
   const [profileSnapshot,rolesSnapshot,branchesSnapshot,modulesSnapshot]=await Promise.all([
    admin.from("profiles").select("username,display_name,email,preferred_language,is_active,email_confirmed").eq("id",targetUserId).maybeSingle(),
    admin.from("user_roles").select("role_id").eq("user_id",targetUserId),
    admin.from("user_branch_access").select("branch_id").eq("user_id",targetUserId),
    admin.from("user_module_access").select("branch_id,module_code,access_level").eq("user_id",targetUserId)
   ]);
   if(profileSnapshot.error)throw profileSnapshot.error;
   if(rolesSnapshot.error)throw rolesSnapshot.error;
   if(branchesSnapshot.error)throw branchesSnapshot.error;
   if(modulesSnapshot.error)throw modulesSnapshot.error;
   if(!profileSnapshot.data)return json({error:"User account was not found"},404);
   const beforeProfile=profileSnapshot.data as any;
   const beforeRoles=(rolesSnapshot.data??[]) as any[];
   const beforeBranches=(branchesSnapshot.data??[]) as any[];
   const beforeModules=(modulesSnapshot.data??[]) as any[];
   const previousEmployeeUserId=employeeRecord?.user_id??null;
   const rollback=async()=>{
    const rollbackErrors:string[]=[];
    try{
     if(beforeProfile){const r=await admin.from("profiles").update(beforeProfile).eq("id",targetUserId);if(r.error)rollbackErrors.push("profile");}
     const rd=await admin.from("user_roles").delete().eq("user_id",targetUserId);if(rd.error)rollbackErrors.push("clear roles");
     if(beforeRoles.length){const ri=await admin.from("user_roles").insert(beforeRoles.map((x:any)=>({user_id:targetUserId,role_id:x.role_id})));if(ri.error)rollbackErrors.push("restore roles");}
     const bd=await admin.from("user_branch_access").delete().eq("user_id",targetUserId);if(bd.error)rollbackErrors.push("clear branches");
     if(beforeBranches.length){const bi=await admin.from("user_branch_access").insert(beforeBranches.map((x:any)=>({user_id:targetUserId,branch_id:x.branch_id})));if(bi.error)rollbackErrors.push("restore branches");}
     const md=await admin.from("user_module_access").delete().eq("user_id",targetUserId);if(md.error)rollbackErrors.push("clear module access");
     if(beforeModules.length){const mi=await admin.from("user_module_access").insert(beforeModules.map((x:any)=>({user_id:targetUserId,branch_id:x.branch_id,module_code:x.module_code,access_level:x.access_level})));if(mi.error)rollbackErrors.push("restore module access");}
     if(employeeRecord){const er=await admin.from("hr_employees").update({user_id:previousEmployeeUserId}).eq("id",employeeId);if(er.error)rollbackErrors.push("restore employee link");}
    }catch{rollbackErrors.push("unexpected rollback failure");}
    if(rollbackErrors.length){console.error("admin-create-user rollback incomplete",rollbackErrors);return false;}
    return true;
   };
   try{
    const {error:profileUpdateError}=await admin.from("profiles").update({username,display_name:username,email:email||null,preferred_language:body.preferred_language==="en"?"en":"ar",is_active:body.is_active!==false,email_confirmed:true}).eq("id",targetUserId);
    if(profileUpdateError)throw profileUpdateError;
    const {error:roleDeleteError}=await admin.from("user_roles").delete().eq("user_id",targetUserId);if(roleDeleteError)throw roleDeleteError;
    const {error:roleInsertError}=await admin.from("user_roles").insert({user_id:targetUserId,role_id:roleId});if(roleInsertError)throw roleInsertError;
    const {error:branchDeleteError}=await admin.from("user_branch_access").delete().eq("user_id",targetUserId);if(branchDeleteError)throw branchDeleteError;
    const {error:branchInsertError}=await admin.from("user_branch_access").insert(branchIds.map(branch_id=>({user_id:targetUserId,branch_id})));if(branchInsertError)throw branchInsertError;
    const {error:moduleDeleteError}=await admin.from("user_module_access").delete().eq("user_id",targetUserId);if(moduleDeleteError)throw moduleDeleteError;
    const rows=branchIds.flatMap(branch_id=>moduleAccess.filter((item:any)=>item.access_level!=="inherit").map((item:any)=>({user_id:targetUserId,branch_id,module_code:String(item.module_code),access_level:String(item.access_level)})));
    if(rows.length){const {error:moduleInsertError}=await admin.from("user_module_access").insert(rows);if(moduleInsertError)throw moduleInsertError;}
    if(employeeRecord){const {error:employeeLinkError}=await admin.from("hr_employees").update({user_id:targetUserId}).eq("id",employeeId);if(employeeLinkError)throw employeeLinkError;}
    // Auth is last: one atomic admin API call. A new password is only applied
    // here, so a failed update never changes it, and failures roll back the DB writes.
    const authAttributes:any={email:authEmail,email_confirm:true,user_metadata:{display_name:username,username,preferred_language:body.preferred_language==="en"?"en":"ar"}};
    if(password)authAttributes.password=password;
    const {error:authUpdateError}=await admin.auth.admin.updateUserById(targetUserId,authAttributes);
    if(authUpdateError)throw authUpdateError;
   }catch(e){const restored=await rollback();if(!restored)throw new Error("User update failed and rollback was incomplete");throw e;}
   return json({success:true,user_id:targetUserId,username,branch_ids:branchIds,updated:true});
  }
  const {data:created,error:createError}=await admin.auth.admin.createUser({email:authEmail,password,email_confirm:true,user_metadata:{display_name:username,username,preferred_language:body.preferred_language==="en"?"en":"ar"}});
  if(createError)throw createError;
  const userId=created.user?.id;if(!userId)throw new Error("User creation did not return an ID");
  try{
   const {error:e1}=await admin.from("profiles").upsert({id:userId,username,display_name:username,email:email||null,preferred_language:body.preferred_language==="en"?"en":"ar",is_active:true,email_confirmed:true});
   if(e1)throw e1;
   const {error:e2}=await admin.from("user_roles").insert({user_id:userId,role_id:roleId});if(e2)throw e2;
   const {error:e3}=await admin.from("user_branch_access").insert(branchIds.map(branch_id=>({user_id:userId,branch_id})));if(e3)throw e3;
   const rows=branchIds.flatMap(branch_id=>moduleAccess.filter((item:any)=>item.access_level!=="inherit").map((item:any)=>({user_id:userId,branch_id,module_code:String(item.module_code),access_level:String(item.access_level)})));
   if(rows.length){const {error:e4}=await admin.from("user_module_access").insert(rows);if(e4)throw e4;}
  }catch(e){const cleanup=await admin.auth.admin.deleteUser(userId);if(cleanup.error){console.error("admin-create-user auth cleanup failed");throw new Error("User provisioning failed and account cleanup was incomplete");}throw e;}
  return json({success:true,user_id:userId,username,branch_ids:branchIds,invited:false});
 }catch(e){console.error("admin-create-user failed",e instanceof Error?e.name:"unknown");return json({error:"Unable to create or update user"},500);}
});
