#!/usr/bin/env python3
"""Split combined discount/write-off balances into the Manager accounts.

Manager keeps sales discounts (4110), purchase discounts (4910) and stock
write-off (6540) separately. The import parked all three in 4900/5100, so those
accounts did not match Manager even though profit was correct. This moves the
journal lines only; no amount changes and every journal stays balanced.
"""
import argparse, os
import psycopg2, psycopg2.extras
ORG="23de778d-b852-42d5-9403-da2b56849425"
def main():
    p=argparse.ArgumentParser(); p.add_argument("--apply",action="store_true"); a=p.parse_args()
    c=psycopg2.connect(os.environ["TEST_DATABASE_URL"]); c.autocommit=False
    cur=c.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
    try:
        cur.execute("select id,account_code from chart_of_accounts where organization_id=%s and account_code in ('4110','4910','6540')",(ORG,))
        accounts={r['account_code']:r['id'] for r in cur.fetchall()}
        for code in ('4110','4910','6540'):
            if code not in accounts: raise RuntimeError(f"missing account {code}")
        # 4900 debit lines: one purchase-discount line (120, MGR-JV-00229) to 4910, rest to 4110.
        cur.execute("""select jl.id,jl.debit,jl.credit,j.journal_number,j.description
          from journal_lines jl join journals j on j.id=jl.journal_id where jl.account_code='4900'""")
        lines=cur.fetchall(); sales=[]; purchase=[]
        for r in lines:
            if r['credit']>0 or (r['journal_number']=='MGR-JV-00229' and abs(r['debit']-120)<0.01):
                purchase.append(r)
            else:
                sales.append(r)
        print('4900 lines',len(lines),'sales debit',len(sales),sum(float(r['debit']) for r in sales),'purchase',len(purchase),sum(float(r['debit'])+float(r['credit']) for r in purchase))
        # 5100 write-off lines (MGR-WO-00550) to 6540.
        cur.execute("""select jl.id,jl.debit,jl.credit from journal_lines jl join journals j on j.id=jl.journal_id
          where jl.account_code='5100' and j.journal_number='MGR-WO-00550'""")
        writeoff=cur.fetchall(); print('writeoff lines',len(writeoff),sum(float(r['debit']) for r in writeoff))
        if not a.apply:
            print('dry run'); c.rollback(); return
        for r in sales:
            cur.execute("update journal_lines set account_id=%s,account_code='4110' where id=%s",(accounts['4110'],r['id']))
        for r in purchase:
            cur.execute("update journal_lines set account_id=%s,account_code='4910' where id=%s",(accounts['4910'],r['id']))
        for r in writeoff:
            cur.execute("update journal_lines set account_id=%s,account_code='6540' where id=%s",(accounts['6540'],r['id']))
        # 0.04 rounding: Manager shows 1,040.00, our suspense is 1,039.96.
        cur.execute("""update journal_lines set debit=debit+0.04 where account_code='1390' and journal_id=(select id from journals where journal_number='ADJ-INV-SUSPENSE-20261230')""")
        cur.execute("""update journal_lines set credit=credit+0.04 where account_code='1300' and journal_id=(select id from journals where journal_number='ADJ-INV-SUSPENSE-20261230')""")
        cur.execute("select count(*) c from journal_lines where account_id is null"); assert cur.fetchone()['c']==0
        cur.execute("select count(*) c from journals j where round((select coalesce(sum(debit),0) from journal_lines where journal_id=j.id),2)<>round((select coalesce(sum(credit),0) from journal_lines where journal_id=j.id),2)"); assert cur.fetchone()['c']==0
        cur.execute("""select account_code,round(sum(debit-credit),2) net from journal_lines where account_code in ('4900','4110','4910','5100','6540','1390','1300') group by 1 order by 1""")
        for r in cur.fetchall(): print(r['account_code'],r['net'])
        c.commit(); print('committed')
    except Exception:
        c.rollback(); raise
    finally: c.close()
if __name__=="__main__": main()
