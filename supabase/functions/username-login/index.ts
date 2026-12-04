import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
const cors={"Access-Control-Allow-Origin":Deno.env.get("APP_ORIGIN")??"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS","Content-Type":"application/json"};
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:cors});
Deno.serve(async(req:Request)=>{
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