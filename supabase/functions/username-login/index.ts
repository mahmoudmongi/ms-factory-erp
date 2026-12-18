import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
const DEFAULT_ORIGINS="https://ms-factory-erp.msfsys.workers.dev,https://ms-factory-erp-dev.msfsys.workers.dev,http://127.0.0.1:5173,http://localhost:5173";
const ALLOWED_ORIGINS=(Deno.env.get("APP_ORIGIN")??DEFAULT_ORIGINS).split(",").map(x=>x.trim()).filter(Boolean);
const BASE_HEADERS={"Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS","Vary":"Origin","Content-Type":"application/json"} as Record<string,string>;
function corsFor(req:Request):Record<string,string>{
 const origin=req.headers.get("Origin");
 const allowed=origin&&ALLOWED_ORIGINS.includes(origin)?origin:ALLOWED_ORIGINS[0];
 return {...BASE_HEADERS,"Access-Control-Allow-Origin":allowed};
}
Deno.serve(async(req:Request)=>{
 const cors=corsFor(req);
 const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:cors});
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(req.method!=="POST")return json({error:"Method not allowed"},405);
 const url=Deno.env.get("SUPABASE_URL"),serviceKey=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),anonKey=Deno.env.get("SUPABASE_ANON_KEY");
 if(!url||!serviceKey||!anonKey)return json({error:"Authentication service is not configured"},503);
 try{
  const body=await req.json(),username=String(body.username??"").trim().toLowerCase(),password=String(body.password??"");
  if(!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(username)||!password)return json({error:"Invalid username or password"},401);
  const admin=createClient(url,serviceKey,{auth:{persistSession:false,autoRefreshToken:false}});
  const {data:profile,error:profileError}=await admin.from("profiles").select("id,is_active").eq("username",username).maybeSingle();
  if(profileError||!profile?.is_active)return json({error:"Invalid username or password"},401);
  const {data:userData,error:userError}=await admin.auth.admin.getUserById(profile.id);
  const email=userData.user?.email;
  if(userError||!email)return json({error:"Invalid username or password"},401);
  const response=await fetch(url+"/auth/v1/token?grant_type=password",{method:"POST",headers:{"Content-Type":"application/json","apikey":anonKey},body:JSON.stringify({email,password})});
  const result=await response.json();
  if(!response.ok)return json({error:"Invalid username or password"},401);
  return json(result,200);
 }catch{return json({error:"Invalid username or password"},401);}
});