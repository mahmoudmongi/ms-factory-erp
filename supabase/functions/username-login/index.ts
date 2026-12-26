import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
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
const LOGIN_LIMIT=5;
const LOGIN_WINDOW_SECONDS=900;
const LOGIN_BLOCK_SECONDS=900;
function normalizeIp(value:string):string{
 let ip=value.trim().toLowerCase().split("%")[0]??"";
 if(ip.startsWith("[")){
  const end=ip.indexOf("]");
  ip=end>0?ip.slice(1,end):ip;
 }else if(/^\d{1,3}(?:\.\d{1,3}){3}:\d+$/.test(ip)){
  ip=ip.split(":")[0]??"";
 }
 if(!/^[0-9a-f:.]{3,45}$/.test(ip)||(!ip.includes(".")&&!ip.includes(":")))return "unknown";
 return ip;
}
function clientIp(req:Request):string{
 const forwarded=req.headers.get("x-forwarded-for")?.split(",")[0]??req.headers.get("cf-connecting-ip")??"unknown";
 return normalizeIp(forwarded);
}
async function loginRateLimitKey(username:string,ip:string,pepper:string):Promise<string>{
 // HMAC keeps username/IP unrecoverable if the throttle table is exposed.
 const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(pepper),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
 const digest=await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(`${username}|${ip}`));
 return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,"0")).join("");
}
Deno.serve(async(req:Request)=>{
 const cors=corsFor(req);
 const json=(body:unknown,status=200,extra:Record<string,string>={})=>new Response(JSON.stringify(body),{status,headers:{...cors,...extra}});
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(req.method!=="POST")return json({error:"Method not allowed"},405);
 const url=Deno.env.get("SUPABASE_URL"),serviceKey=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),anonKey=Deno.env.get("SUPABASE_ANON_KEY");
 if(!url||!serviceKey||!anonKey)return json({error:"Authentication service is not configured"},503);
 try{
  const body=await req.json(),username=String(body.username??"").trim().toLowerCase(),password=String(body.password??"");
  if(!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(username)||!password)return json({error:"Invalid username or password"},401);
  const admin=createClient(url,serviceKey,{auth:{persistSession:false,autoRefreshToken:false}});
  const rateLimitKey=await loginRateLimitKey(username,clientIp(req),serviceKey);
  const throttle=await admin.rpc("consume_login_attempt",{
   p_key_hash:rateLimitKey,
   p_limit:LOGIN_LIMIT,
   p_window_seconds:LOGIN_WINDOW_SECONDS,
   p_block_seconds:LOGIN_BLOCK_SECONDS
  });
  if(throttle.error){
   console.error("login rate limit check failed",throttle.error.message);
   return json({error:"Authentication service is temporarily unavailable"},503);
  }
  const throttleRow=(Array.isArray(throttle.data)?throttle.data[0]:throttle.data) as {allowed?:boolean;retry_after?:number}|null;
  if(!throttleRow?.allowed){
   const retryAfter=Math.max(1,Math.floor(Number(throttleRow?.retry_after)||LOGIN_BLOCK_SECONDS));
   return json({error:"Too many login attempts. Try again later."},429,{"Retry-After":String(retryAfter)});
  }
  const {data:profile,error:profileError}=await admin.from("profiles").select("id,is_active").eq("username",username).maybeSingle();
  if(profileError||!profile?.is_active)return json({error:"Invalid username or password"},401);
  const {data:userData,error:userError}=await admin.auth.admin.getUserById(profile.id);
  const email=userData.user?.email;
  if(userError||!email)return json({error:"Invalid username or password"},401);
  const response=await fetch(url+"/auth/v1/token?grant_type=password",{method:"POST",headers:{"Content-Type":"application/json","apikey":anonKey},body:JSON.stringify({email,password})});
  const result=await response.json();
  if(!response.ok)return json({error:"Invalid username or password"},401);
  const reset=await admin.rpc("reset_login_attempts",{p_key_hash:rateLimitKey});
  if(reset.error)console.error("login rate limit reset failed",reset.error.message);
  return json(result,200);
 }catch{return json({error:"Invalid username or password"},401);}
});
