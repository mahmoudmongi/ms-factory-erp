#!/usr/bin/env python3
"""Expose every cash journal line of a voucher as a tender row.

A compound Manager voucher can pay from more than one wallet/bank/cash box.
`cash_documents` holds one primary account, while `cash_document_tenders`
supports one row per account. This backfills the tender rows from the posted
11% journal lines so every voucher is linked to every account it touched.
"""
import argparse, os, sys
import psycopg2, psycopg2.extras
ORG="23de778d-b852-42d5-9403-da2b56849425"
def main():
    p=argparse.ArgumentParser(); p.add_argument("--apply",action="store_true"); a=p.parse_args()
    c=psycopg2.connect(os.environ["TEST_DATABASE_URL"]); c.autocommit=False
    cur=c.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
    cur.execute("set local lock_timeout='5s'")
    cur.execute("set local statement_timeout='60s'")
    try:
        cur.execute("""select cd.id,cd.document_number,cd.currency_code,cd.exchange_rate,cd.reference_number,
          jl.account_id,coa.account_code,round(sum(jl.debit-jl.credit),4) net,
          wa.id wallet_id,wa.legacy_bank_account_id,ba.id bank_id,cb.id cashbox_id
          from cash_documents cd join journals j on j.id=cd.journal_id
          join journal_lines jl on jl.journal_id=j.id and jl.account_code like '11%%'
          join chart_of_accounts coa on coa.id=jl.account_id
          left join wallet_accounts wa on wa.gl_account_id=jl.account_id
          left join bank_accounts ba on ba.gl_account_id=jl.account_id
          left join cash_boxes cb on cb.gl_account_id=jl.account_id
          where cd.organization_id=%s and cd.status='posted'
          group by cd.id,jl.account_id,coa.account_code,wa.id,wa.legacy_bank_account_id,ba.id,cb.id
          order by cd.document_date,cd.document_number,coa.account_code""",(ORG,))
        rows=cur.fetchall()
        todo=[]
        for r in rows:
            if abs(r["net"])<0.005: continue
            if r["wallet_id"]: kind="wallet"
            elif r["bank_id"]: kind="bank"
            elif r["cashbox_id"]: kind="cash"
            else: continue
            todo.append((r,kind))
        print("journal cash groups",len(rows),"tender rows to insert",len(todo),"docs",len({r['id'] for r,_ in todo}))
        cur.execute("select count(*) c from cash_document_tenders"); print("existing tenders",cur.fetchone()["c"])
        for r,k in todo[:20]: print(r["document_number"],r["account_code"],abs(r["net"]),k)
        if not a.apply:
            print("dry run"); c.rollback(); return
        cur.execute("delete from cash_document_tenders")
        for idx,(r,k) in enumerate(todo,1):
            if idx % 100 == 0: print("inserted",idx,flush=True)
            amount=abs(r["net"])
            if k=="wallet":
                cur.execute("""insert into cash_document_tenders(cash_document_id,payment_method,cash_box_id,bank_account_id,wallet_account_id,currency_code,exchange_rate,amount,reference_number)
                  values(%s,'wallet',null,%s,%s,%s,%s,%s,%s)""",(r["id"],r["legacy_bank_account_id"],r["wallet_id"],r["currency_code"],r["exchange_rate"],amount,r["reference_number"]))
            elif k=="bank":
                cur.execute("""insert into cash_document_tenders(cash_document_id,payment_method,cash_box_id,bank_account_id,wallet_account_id,currency_code,exchange_rate,amount,reference_number)
                  values(%s,'bank',null,%s,null,%s,%s,%s,%s)""",(r["id"],r["bank_id"],r["currency_code"],r["exchange_rate"],amount,r["reference_number"]))
            else:
                cur.execute("""insert into cash_document_tenders(cash_document_id,payment_method,cash_box_id,bank_account_id,wallet_account_id,currency_code,exchange_rate,amount,reference_number)
                  values(%s,'cash',%s,null,null,%s,%s,%s,%s)""",(r["id"],r["cashbox_id"],r["currency_code"],r["exchange_rate"],amount,r["reference_number"]))
        cur.execute("select count(*) c from cash_document_tenders"); print("tenders after",cur.fetchone()["c"])
        cur.execute("select count(*) c from journals j where round((select coalesce(sum(debit),0) from journal_lines where journal_id=j.id),2)<>round((select coalesce(sum(credit),0) from journal_lines where journal_id=j.id),2)")
        if cur.fetchone()["c"]: raise RuntimeError("unbalanced journal")
        c.commit(); print("committed")
    except Exception:
        c.rollback(); raise
    finally: c.close()
if __name__=="__main__": main()
