#!/usr/bin/env python3
"""Link expense/capital/loan lines of each cash voucher to its GL accounts.

`cash_document_account_allocations` is the voucher-side link used by the
treasury screens for the non-cash, non-party side of a voucher. The import left
it empty, so expense/capital/loan vouchers showed no account. This backfills it
from the posted journal, excluding cash (11%) and party control (1200/2100)
lines. Vouchers whose non-party lines exceed the voucher amount are compound
loan/transfer vouchers and are left to their journal lines.
"""
import argparse, os
import psycopg2, psycopg2.extras
ORG="23de778d-b852-42d5-9403-da2b56849425"
def main():
    p=argparse.ArgumentParser(); p.add_argument("--apply",action="store_true"); a=p.parse_args()
    c=psycopg2.connect(os.environ["TEST_DATABASE_URL"]); c.autocommit=False
    cur=c.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
    try:
        cur.execute("""select cd.id,cd.document_number,cd.document_type,cd.amount,j.description,
          jl.account_id,coa.account_code,coa.name_ar,round(sum(jl.debit-jl.credit),4) net
          from cash_documents cd join journals j on j.id=cd.journal_id
          join journal_lines jl on jl.journal_id=j.id
          join chart_of_accounts coa on coa.id=jl.account_id
          where cd.organization_id=%s and cd.status='posted'
            and jl.account_code not like '11%%' and jl.account_code not in ('1200','2100')
          group by cd.id,jl.account_id,coa.account_code,coa.name_ar,j.description
          order by cd.document_date,cd.document_number,coa.account_code""",(ORG,))
        rows=cur.fetchall()
        sums={}
        for r in rows: sums[r["id"]]=sums.get(r["id"],0)+abs(r["net"])
        todo=[]; skipped=[]
        for r in rows:
            if abs(r["net"])<0.005: continue
            if sums[r["id"]]>float(r["amount"])+0.01:
                skipped.append((r["document_number"],r["amount"],sums[r["id"]])); continue
            todo.append(r)
        print("candidate lines",len(rows),"to insert",len(todo),"docs",len({r['id'] for r in todo}))
        print("skipped compound docs",len(set(s[0] for s in skipped)))
        for r in todo[:20]: print(r["document_type"],r["document_number"],r["account_code"],r["name_ar"],abs(r["net"]))
        if not a.apply:
            print("dry run"); c.rollback(); return
        cur.execute("delete from cash_document_account_allocations")
        for r in todo:
            cur.execute("""insert into cash_document_account_allocations(cash_document_id,account_id,allocated_amount,memo)
              values(%s,%s,%s,%s)""",(r["id"],r["account_id"],abs(r["net"]),r["description"]))
        cur.execute("select count(*) c,count(distinct cash_document_id) d from cash_document_account_allocations"); print("after",dict(cur.fetchone()))
        cur.execute("""select count(*) c from (select cash_document_id,sum(allocated_amount) s from cash_document_account_allocations group by 1) x
          join cash_documents cd on cd.id=x.cash_document_id where x.s>cd.amount+0.01""")
        if cur.fetchone()["c"]: raise RuntimeError("allocation exceeds voucher")
        cur.execute("select count(*) c from journals j where round((select coalesce(sum(debit),0) from journal_lines where journal_id=j.id),2)<>round((select coalesce(sum(credit),0) from journal_lines where journal_id=j.id),2)")
        if cur.fetchone()["c"]: raise RuntimeError("unbalanced journal")
        c.commit(); print("committed")
    except Exception:
        c.rollback(); raise
    finally: c.close()
if __name__=="__main__": main()
