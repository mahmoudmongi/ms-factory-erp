#!/usr/bin/env python3
"""Read-only check of Test production-order materials against Manager.

Manager stores one main material line per production order (with a quantity
that may be in a smaller unit: the Test quantity is the Manager quantity / 10
or / 100). The check matches each Manager order to a Test subcontract job by
finished item + finished quantity, then compares the main material quantity.
It also prints the labour-cost gap (Test labor_cost is zero, Manager has a
manufacturing expense per order). No database writes.
"""
import sqlite3, struct, uuid, os, collections, psycopg2, psycopg2.extras
p='/tmp/manager_extract/MS-Factory (2026-12-30).manager'
con=sqlite3.connect(p); cur=con.cursor(); cur2=con.cursor()
def rv(b,i):
    v=0;s=0
    while i<len(b):
        x=b[i];i+=1;v|=(x&0x7f)<<s
        if not x&0x80:return v,i
        s+=7
    raise ValueError
def parse(b,d=0):
    i=0;out=[]
    while i<len(b):
        try:t,i=rv(b,i)
        except:break
        f=t>>3;w=t&7
        if f==0:break
        if w==0:
            v,i=rv(b,i);out.append((f,'v',v))
        elif w==1:
            if i+8>len(b):break
            out.append((f,'f64',struct.unpack('<Q',b[i:i+8])[0]));i+=8
        elif w==5:
            if i+4>len(b):break
            out.append((f,'f32',struct.unpack('<I',b[i:i+4])[0]));i+=4
        elif w==2:
            ln,i=rv(b,i)
            if i+ln>len(b):break
            ch=b[i:i+ln];i+=ln
            try:
                s=ch.decode('utf-8'); pr=all(c.isprintable() or c in '\r\n\t' for c in s)
            except: pr=False
            if pr and s: out.append((f,'s',s))
            else:
                sub=parse(ch,d+1) if d<8 else []
                out.append((f,'m',sub if sub else ch))
        else:break
    return out
def find(n,f): return [v for k,t,v in n if k==f]
def strings(n):
    out=[]
    for f,t,v in n:
        if t=='s':out.append(v)
        elif t=='m':out+=strings(v)
    return out
def guid_of(v):
    if isinstance(v,list):
        a=find(v,1);b=find(v,2)
        if a and b and isinstance(a[0],int) and isinstance(b[0],int):
            return str(uuid.UUID(bytes_le=a[0].to_bytes(8,'little')+b[0].to_bytes(8,'little')))
    return None
def name(g):
    if not g:return None
    cur2.execute("select Content from Objects where Key=?",(g,))
    r=cur2.fetchone()
    if not r:return None
    ss=strings(parse(r[0]));return ss[0] if ss else None
orders=[]
for key,content in cur.execute("select Key,Content from Objects where ContentType='da996523-e77e-493c-b134-31c6c6ccae4a'").fetchall():
    n=parse(content); desc=(find(n,2) or [None])[0]
    f3=find(n,3); mat=None; qty=None; unit=None
    if f3 and isinstance(f3[0],list):
        mat=name(guid_of(find(f3[0],1)[0])) if find(f3[0],1) else None
        f33=find(f3[0],3)
        if f33 and isinstance(f33[0],list):
            q=find(f33[0],1); u=find(f33[0],3)
            qty=q[0] if q else None; unit=u[0] if u else None
    fin=name(guid_of(find(n,4)[0])) if find(n,4) else None
    f10=find(n,10); exp_amt=None
    if f10 and isinstance(f10[0],list):
        f102=find(f10[0],2)
        if f102 and isinstance(f102[0],list):
            a=find(f102[0],1); exp_amt=a[0] if a else None
    f18=find(n,18); qty_fin=None
    if f18 and isinstance(f18[0],list):
        a=find(f18[0],1); qty_fin=a[0] if a else None
    if desc and fin and qty_fin is not None:
        orders.append({'key':key,'desc':desc,'material':mat,'mat_qty':qty,'mat_unit':unit,'finished':fin,'finished_qty':qty_fin,'expense':exp_amt})
print('manager orders',len(orders))
c=psycopg2.connect(os.environ['TEST_DATABASE_URL']);c.autocommit=True
cu=c.cursor(cursor_factory=psycopg2.extras.RealDictCursor);cu.execute("set default_transaction_read_only=on")
cu.execute("""select sj.job_number,sj.planned_quantity,sj.received_quantity,sj.labor_cost,p.name_ar finished,
 sjm.planned_quantity mat_qty,sjm.sent_quantity,sjm.unit_cost,m.name_ar material,m.sku
 from subcontract_job_materials sjm join subcontract_jobs sj on sj.id=sjm.subcontract_job_id
 left join products p on p.id=sj.product_id left join products m on m.id=sjm.material_product_id
 order by sj.job_number""")
tests=cu.fetchall()
by_fin=collections.defaultdict(list)
for t in tests: by_fin[(t['finished'],float(t['planned_quantity']))].append(t)
matched=[]; missing=[]; mism=[]
for o in orders:
    cands=by_fin.get((o['finished'],float(o['finished_qty'])),[])
    if not cands:
        missing.append(o); continue
    # find the row with same material name
    rows=[r for r in cands if r['material']==o['material']]
    if not rows:
        mism.append((o,cands,'material name not found')); continue
    r=rows[0]; ratio=float(o['mat_qty'])/float(r['mat_qty']) if r['mat_qty'] else None
    matched.append((o,r,ratio))
print('matched orders',len(matched),'missing',len(missing),'material mismatch',len(mism))
for o,r,ratio in matched:
    print(f"OK {o['desc']} | {o['finished']} {o['finished_qty']} | mat {o['material']} mgr={o['mat_qty']} test={r['mat_qty']} ratio={ratio:.3f} | job {r['job_number']} | labor test={r['labor_cost']} mgr_exp={o['expense']}")
print('\nMISSING')
for o in missing: print(o)
print('\nMISMATCH')
for o,cands,reason in mism: print(o,reason,[(r['job_number'],r['material'],r['mat_qty']) for r in cands])
