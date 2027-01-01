import pg from 'pg';
import puppeteer from 'puppeteer-core';
const BASE = 'https://ms-factory-erp-dev.msfsys.workers.dev';
const url = 'https://kgnucuzqiauufyiageez.supabase.co';
const key = process.env.VITE_SUPABASE_PUBLISHABLE_KEY;
const email = 'live.colour.probe@dbtest.local', password = 'Probe#2027!colour';
const ref = 'kgnucuzqiauufyiageez';
const c = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL, ssl: { rejectUnauthorized: false } });
const clean = [
  `delete from public.user_module_access where user_id in (select id from public.profiles where email=$1)`,
  `delete from public.user_branch_access where user_id in (select id from public.profiles where email=$1)`,
  `delete from public.user_roles where user_id in (select id from public.profiles where email=$1)`,
  `delete from public.profiles where email=$1`,
  `delete from auth.identities where identity_data->>'email'=$1`,
  `delete from auth.users where email=$1`,
];
await c.connect();
for (const sql of clean) await c.query(sql, [email]);
const { rows: [admin] } = await c.query(`select user_id as id from public.user_module_access group by user_id order by count(*) desc limit 1`);
const { rows: [user] } = await c.query(`insert into auth.users (instance_id,id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at,confirmation_token,recovery_token,email_change_token_new,email_change,email_change_token_current,phone_change,phone_change_token,reauthentication_token) values ('00000000-0000-0000-0000-000000000000',gen_random_uuid(),'authenticated','authenticated',$1,crypt($2,gen_salt('bf')),now(),'{"provider":"email","providers":["email"]}','{}',now(),now(),'','','','','','','','') returning id`,[email,password]);
await c.query(`insert into auth.identities (id,user_id,provider_id,identity_data,provider,last_sign_in_at,created_at,updated_at) values (gen_random_uuid(),$1::uuid,$1::uuid,jsonb_build_object('sub',$1::text,'email',$2::text),'email',now(),now(),now())`,[user.id,email]);
await c.query(`insert into public.profiles (id,email,display_name,is_active) values ($1,$2,'Live Colour Probe',true) on conflict (id) do update set email=excluded.email, is_active=true`,[user.id,email]);
await c.query(`insert into public.user_roles (user_id,role_id) select $1,role_id from public.user_roles where user_id=$2 on conflict do nothing`,[user.id,admin.id]);
await c.query(`insert into public.user_module_access (user_id,branch_id,module_code,access_level) select $1,branch_id,module_code,access_level from public.user_module_access where user_id=$2 on conflict do nothing`,[user.id,admin.id]);
await c.query(`insert into public.user_branch_access (user_id,branch_id) select $1,branch_id from public.user_branch_access where user_id=$2 on conflict do nothing`,[user.id,admin.id]);
const { rows: [coloured] } = await c.query(`select p.id, p.sku from public.product_variants pv join public.products p on p.id=pv.product_id where pv.color_id is not null group by p.id,p.sku order by count(*) desc limit 1`);
await c.end();

const session = await (await fetch(`${url}/auth/v1/token?grant_type=password`,{method:'POST',headers:{apikey:key,'Content-Type':'application/json'},body:JSON.stringify({email,password})})).json();
if (!session.access_token) throw new Error('login failed: ' + JSON.stringify(session).slice(0,200));
const browser = await puppeteer.launch({ executablePath:'/usr/bin/chromium', headless:'new', args:['--no-sandbox','--disable-dev-shm-usage'] });
const wait = ms => new Promise(r=>setTimeout(r,ms));
const out = [];
const errors = [];

async function newPage(w) {
  const page = await browser.newPage();
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text().slice(0, 140)); });
  page.on('pageerror', e => errors.push('pageerror: ' + String(e).slice(0, 140)));
  await page.setViewport({ width: w, height: w < 500 ? 844 : 900 });
  await page.evaluateOnNewDocument((k,v)=>localStorage.setItem(k,v),`sb-${ref}-auth-token`,JSON.stringify(session));
  return page;
}
const clickText = (page,t) => page.evaluate((t)=>{const b=[...document.querySelectorAll('button,[role="tab"],a')].find(x=>(x.textContent||'').trim()===t);if(!b)return false;b.click();return true;},t);

// ---- products: item colour manager
for (const w of [1440, 390]) {
  const page = await newPage(w);
  await page.goto(`${BASE}/?page=warehouses`,{waitUntil:'domcontentloaded'}); await wait(3500);
  await clickText(page,'الأصناف'); await wait(2500);
  await page.evaluate((sku)=>{const i=[...document.querySelectorAll('input')].find(x=>(x.placeholder||'').includes('ابحث'));if(!i)return;const setter=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set;setter.call(i,sku);i.dispatchEvent(new Event('input',{bubbles:true}));}, coloured.sku);
  await wait(2500);
  const opened = await page.evaluate(()=>{
    const cell=document.querySelector('tbody tr td[data-label*="المقاسات"]');
    const btn=cell&&cell.querySelector('button');
    if(!btn) return false; btn.click(); return true;
  });
  await wait(2500);
  const manager = await page.evaluate(()=>{
    const el=document.querySelector('.item-colour-manager');
    if(!el) return {found:false};
    const chips=[...el.querySelectorAll('.item-colour-chip')];
    const r=el.getBoundingClientRect();
    return {found:true, chips:chips.length, insideViewport: r.left>=-1 && r.right<=innerWidth+1, hasRemove:!!el.querySelector('.item-colour-chip button'), linkControl:!!el.querySelector('.item-colour-link')};
  });
  out.push({step:`products@${w}`, opened, manager});
  await page.screenshot({path:`/tmp/shots/live-item-colours-${w}.png`});
  await page.close();
}

// ---- inventory: allocation panel + dialog
{
  const page = await newPage(1440);
  await page.goto(`${BASE}/?page=warehouses`,{waitUntil:'domcontentloaded'}); await wait(3500);
  await clickText(page,'توزيع الألوان'); await wait(3500);
  const panel = await page.evaluate(()=>{
    const el=document.querySelector('.color-allocation');
    if(!el) return {found:false};
    const rows=[...el.querySelectorAll('tbody tr')];
    return {found:true, rows:rows.length, title:(el.querySelector('h2')||{}).textContent};
  });
  if (panel.found && panel.rows) {
    await page.evaluate(()=>{const b=[...document.querySelectorAll('.color-allocation tbody button')][0]; if(b) b.click();});
    await wait(2500);
    const dialog = await page.evaluate(()=>{
      const d=document.querySelector('.color-allocation-modal');
      if(!d) return {found:false};
      const groups=[...d.querySelectorAll('.color-allocation-group')].length;
      const rows=d.querySelectorAll('.color-allocation-line').length;
      const search=!!d.querySelector('.color-allocation-search input');
      const r=d.getBoundingClientRect();
      return {found:true, groups, rows, search, insideViewport: r.top>=-1 && r.bottom<=innerHeight+1 && r.left>=-1 && r.right<=innerWidth+1};
    });
    // type in the search box and make sure the list narrows
    let filtered = null;
    if (dialog.search) {
      filtered = await page.evaluate(()=>{
        const input=document.querySelector('.color-allocation-search input');
        const setter=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set;
        const before=document.querySelectorAll('.color-allocation-line').length;
        setter.call(input,'zzz'); input.dispatchEvent(new Event('input',{bubbles:true}));
        return new Promise(res=>setTimeout(()=>res({before, after:document.querySelectorAll('.color-allocation-line').length}),400));
      });
    }
    out.push({step:'inventory-allocation', panel, dialog, filtered});
    await page.screenshot({path:'/tmp/shots/live-allocation-dialog.png'});
  } else out.push({step:'inventory-allocation', panel});
  await page.close();
}

// ---- purchases: colour swatch panel inside the entry modal
{
  const page = await newPage(1440);
  await page.goto(`${BASE}/?page=purchases`,{waitUntil:'domcontentloaded'}); await wait(3500);
  const opened = await page.evaluate(()=>{const b=[...document.querySelectorAll('button')].find(x=>(x.textContent||'').includes('فاتورة شراء جديدة')||(x.textContent||'').includes('فاتورة مورد جديدة'));if(!b)return false;b.click();return true;});
  await wait(2500);
  const modal = await page.evaluate(()=>!!document.querySelector('.invoice-entry-modal'));
  out.push({step:'purchases', opened, modal});
  await page.screenshot({path:'/tmp/shots/live-purchase-entry.png'});
  await page.close();
}
console.log(JSON.stringify(out, null, 1));
console.log('errors:', [...new Set(errors)].slice(0,6));
await browser.close();
const c2 = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL, ssl: { rejectUnauthorized: false } });
await c2.connect(); for (const sql of clean) await c2.query(sql, [email]); await c2.end();
