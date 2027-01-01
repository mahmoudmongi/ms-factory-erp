import pg from 'pg';
import puppeteer from 'puppeteer-core';
const BASE='https://ms-factory-erp-dev.msfsys.workers.dev';
const url='https://kgnucuzqiauufyiageez.supabase.co', key=process.env.VITE_SUPABASE_PUBLISHABLE_KEY;
const email=`tab.probe.${Date.now()}@dbtest.local`, password='Probe#2027!colour';
const c=new pg.Client({connectionString:process.env.TEST_DATABASE_URL,ssl:{rejectUnauthorized:false}});
const clean=[`delete from public.user_module_access where user_id in (select id from public.profiles where email=$1)`,`delete from public.user_branch_access where user_id in (select id from public.profiles where email=$1)`,`delete from public.user_roles where user_id in (select id from public.profiles where email=$1)`,`delete from public.profiles where email=$1`,`delete from auth.identities where identity_data->>'email'=$1`,`delete from auth.users where email=$1`];
await c.connect(); for (const s of clean) await c.query(s,[email]);
const {rows:[admin]}=await c.query(`select user_id as id from public.user_module_access group by user_id order by count(*) desc limit 1`);
const {rows:[u]}=await c.query(`insert into auth.users (instance_id,id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at,confirmation_token,recovery_token,email_change_token_new,email_change,email_change_token_current,phone_change,phone_change_token,reauthentication_token) values ('00000000-0000-0000-0000-000000000000',gen_random_uuid(),'authenticated','authenticated',$1,crypt($2,gen_salt('bf')),now(),'{"provider":"email","providers":["email"]}','{}',now(),now(),'','','','','','','','') returning id`,[email,password]);
await c.query(`insert into auth.identities (id,user_id,provider_id,identity_data,provider,last_sign_in_at,created_at,updated_at) values (gen_random_uuid(),$1::uuid,$1::uuid,jsonb_build_object('sub',$1::text,'email',$2::text),'email',now(),now(),now())`,[u.id,email]);
await c.query(`insert into public.profiles (id,email,display_name,is_active) values ($1,$2,'Tab Probe',true) on conflict (id) do update set email=excluded.email, is_active=true`,[u.id,email]);
await c.query(`insert into public.user_roles (user_id,role_id) select $1,role_id from public.user_roles where user_id=$2 on conflict do nothing`,[u.id,admin.id]);
await c.query(`insert into public.user_module_access (user_id,branch_id,module_code,access_level) select $1,branch_id,module_code,access_level from public.user_module_access where user_id=$2 on conflict do nothing`,[u.id,admin.id]);
await c.query(`insert into public.user_branch_access (user_id,branch_id) select $1,branch_id from public.user_branch_access where user_id=$2 on conflict do nothing`,[u.id,admin.id]);
await c.end();
const session=await (await fetch(`${url}/auth/v1/token?grant_type=password`,{method:'POST',headers:{apikey:key,'Content-Type':'application/json'},body:JSON.stringify({email,password})})).json();
const b=await puppeteer.launch({executablePath:'/usr/bin/chromium',headless:'new',args:['--no-sandbox','--disable-dev-shm-usage']});
const p=await b.newPage(); await p.setViewport({width:1440,height:900});
await p.evaluateOnNewDocument((k,v)=>localStorage.setItem(k,v),'sb-kgnucuzqiauufyiageez-auth-token',JSON.stringify(session));
await p.goto(`${BASE}/?page=warehouses`,{waitUntil:'domcontentloaded'}); await new Promise(r=>setTimeout(r,4000));
const tabs=await p.evaluate(()=>[...document.querySelectorAll('button')].map(x=>(x.textContent||'').trim()).filter(t=>t&&t.length<26).slice(0,40));
console.log('tabs:', JSON.stringify(tabs));
const step1=await p.evaluate(()=>{const b=[...document.querySelectorAll('button')].find(x=>(x.textContent||'').trim()==='الحركات والأرصدة');if(!b)return false;b.click();return true;});
await new Promise(r=>setTimeout(r,3000));
const step2=await p.evaluate(()=>{const b=[...document.querySelectorAll('button')].find(x=>(x.textContent||'').includes('توزيع الألوان'));if(!b)return false;b.click();return true;});
await new Promise(r=>setTimeout(r,4000));
console.log('step1:',step1,'step2:',step2);
const state=await p.evaluate(()=>({ found: !!document.querySelector('.color-allocation'), rows: document.querySelectorAll('.color-allocation tbody tr').length, text: (document.querySelector('.color-allocation h2')||{}).textContent||null, empty: (document.querySelector('.color-allocation .empty-state')||{}).textContent||null }));
console.log('state:', JSON.stringify(state));
await p.screenshot({path:'/tmp/shots/live-warehouse-tabs.png'});
// open the allocation dialog for the first item
const dlgOpen=await p.evaluate(()=>{const b=[...document.querySelectorAll('.color-allocation tbody button')][0];if(!b)return false;b.click();return true;});
await new Promise(r=>setTimeout(r,2500));
const dlg=await p.evaluate(()=>{
  const d=document.querySelector('.color-allocation-modal');
  if(!d)return {found:false};
  const r=d.getBoundingClientRect();
  const rows=d.querySelectorAll('.color-allocation-line').length;
  const groups=[...d.querySelectorAll('.color-allocation-group')].map(g=>({name:(g.querySelector('strong')||{}).textContent, n:g.querySelectorAll('.color-allocation-line').length}));
  return {found:true, rows, groups, search:!!d.querySelector('.color-allocation-search input'), inside: r.top>=-1&&r.bottom<=innerHeight+1&&r.left>=-1&&r.right<=innerWidth+1};
});
let narrowed=null;
if (dlg.search) {
  narrowed=await p.evaluate(()=>{
    const input=document.querySelector('.color-allocation-search input');
    const setter=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set;
    const before=document.querySelectorAll('.color-allocation-line').length;
    setter.call(input,'أسود'); input.dispatchEvent(new Event('input',{bubbles:true}));
    return new Promise(r=>setTimeout(()=>r({before, after:document.querySelectorAll('.color-allocation-line').length, empty:!!document.querySelector('.color-swatch-empty')}),500));
  });
}
console.log('dialog:', dlgOpen, JSON.stringify(dlg), 'search:', JSON.stringify(narrowed));
await p.screenshot({path:'/tmp/shots/live-allocation-dialog.png'});
// purchase entry modal + colour swatch panel geometry
await p.goto(`${BASE}/?page=purchases`,{waitUntil:'domcontentloaded'}); await new Promise(r=>setTimeout(r,4000));
const entry=await p.evaluate(()=>{const b=[...document.querySelectorAll('button')].find(x=>(x.textContent||'').includes('فاتورة شراء جديدة')||(x.textContent||'').includes('فاتورة مورد جديدة'));if(!b)return false;b.click();return true;});
await new Promise(r=>setTimeout(r,3000));
const swatch=await p.evaluate(()=>{
  const trigger=document.querySelector('.invoice-entry-modal .color-swatch-trigger');
  if(!trigger) return {found:false};
  trigger.click();
  return {found:true};
});
await new Promise(r=>setTimeout(r,1200));
const panel=await p.evaluate(()=>{
  const el=document.querySelector('.color-swatch-panel');
  if(!el) return {open:false};
  const r=el.getBoundingClientRect();
  const opts=el.querySelectorAll('.color-swatch-option').length;
  return {open:true, opts, inside: r.top>=-1&&r.bottom<=innerHeight+1&&r.left>=-1&&r.right<=innerWidth+1, top:Math.round(r.top), bottom:Math.round(r.bottom), parentIsBody: el.parentElement===document.body, z:getComputedStyle(el).zIndex};
});
console.log('entry:',entry,'swatch:',JSON.stringify(swatch),'panel:',JSON.stringify(panel));
await p.screenshot({path:'/tmp/shots/live-colour-panel.png'});
await b.close();
const c2=new pg.Client({connectionString:process.env.TEST_DATABASE_URL,ssl:{rejectUnauthorized:false}});
await c2.connect(); for (const s of clean) await c2.query(s,[email]); await c2.end();
