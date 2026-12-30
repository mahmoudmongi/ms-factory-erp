#!/usr/bin/env python3
"""Set a cash document's wallet/bank/cash-box fields from its single journal cash line."""
import argparse, os, sys
import psycopg2, psycopg2.extras
ORG="23de778d-b852-42d5-9403-da2b56849425"
def main():
    p=argparse.ArgumentParser(); p.add_argument("--apply",action="store_true"); a=p.parse_args()
    c=psycopg2.connect(os.environ["TEST_DATABASE_URL"]); c.autocommit=False
    cur=c.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
    try:
        cur.execute("""select cd.id,cd.document_number,cd.document_type,cd.payment_method,
          jl.account_id,coa.account_code,
          wa.id wallet_id,wa.legacy_bank_account_id,
          ba.id bank_id,cb.id cashbox_id
          from cash_documents cd join journals j on j.id=cd.journal_id
          join journal_lines jl on jl.journal_id=j.id and jl.account_code like '11%%'
          join chart_of_accounts coa on coa.id=jl.account_id
          left join wallet_accounts wa on wa.gl_account_id=jl.account_id
          left join bank_accounts ba on ba.gl_account_id=jl.account_id
          left join cash_boxes cb on cb.gl_account_id=jl.account_id
          where cd.organization_id=%s and cd.status='posted'
          group by cd.id,jl.account_id,coa.account_code,wa.id,wa.legacy_bank_account_id,ba.id,cb.id
          having count(*)=1""",(ORG,))
        rows=cur.fetchall()
        todo=[]
        for r in rows:
            kind="wallet" if r["wallet_id"] else "bank" if r["bank_id"] else "cash" if r["cashbox_id"] else None
            if not kind: continue
            if r["payment_method"]==kind: continue
            todo.append((r,kind))
        print("single-line docs",len(rows),"to update",len(todo))
        for r,k in todo: print(r["document_type"],r["document_number"],r["account_code"],"->",k)
        if not a.apply:
            print("dry run"); c.rollback(); return
        for r,k in todo:
            if k=="wallet":
                cur.execute("update cash_documents set payment_method='wallet',wallet_account_id=%s,bank_account_id=%s,cash_box_id=null where id=%s",(r["wallet_id"],r["legacy_bank_account_id"],r["id"]))
            elif k=="bank":
                cur.execute("update cash_documents set payment_method='bank',wallet_account_id=null,bank_account_id=%s,cash_box_id=null where id=%s",(r["bank_id"],r["id"]))
            else:
                cur.execute("update cash_documents set payment_method='cash',wallet_account_id=null,bank_account_id=null,cash_box_id=%s where id=%s",(r["cashbox_id"],r["id"]))
        c.commit(); print("updated",len(todo))
    except Exception:
        c.rollback(); raise
    finally: c.close()
if __name__=="__main__": main()
