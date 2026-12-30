#!/usr/bin/env python3
"""Remove the cash-balance plug and split voucher MGR-JV-00345 correctly.

The 15,910 loan repayment was all on CIB, which left CIB high by 15,000 and
cash/Mahmoud wallet low. Manager's account balances show the receipt split as
910 CIB + 6,590 cash + 8,410 wallet, with the existing 1,550 wallet payment
kept on the same voucher.
"""
import argparse, os
from decimal import Decimal
import psycopg2, psycopg2.extras

ORG = "23de778d-b852-42d5-9403-da2b56849425"
PLUG = "ADJ-CASH-BALANCES-20261230"
JV = "MGR-JV-00345"
TARGETS = {
    "111002": Decimal("0.00"),
    "112001": Decimal("23742.00"),
    "112003": Decimal("39500.00"),
    "112004": Decimal("171268.00"),
    "112005": Decimal("23045.00"),
}

def main():
    p = argparse.ArgumentParser(); p.add_argument("--apply", action="store_true"); a = p.parse_args()
    c = psycopg2.connect(os.environ["TEST_DATABASE_URL"]); c.autocommit = False
    cur = c.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
    try:
        cur.execute("set local erp.allow_posted_edit='on'")
        cur.execute("select id from journals where journal_number=%s", (PLUG,))
        plug = cur.fetchone()
        cur.execute("select id from journals where journal_number=%s", (JV,))
        jv = cur.fetchone()
        if not jv: raise RuntimeError("MGR-JV-00345 not found")
        cur.execute("""select jl.id,jl.account_code,jl.debit,jl.credit from journal_lines jl
          where jl.journal_id=%s and jl.account_code like '11%%' order by jl.account_code""", (jv["id"],))
        lines = cur.fetchall()
        print("plug", plug["id"] if plug else None, "cash lines", [dict(x) for x in lines])
        if not any(x["account_code"] == "112001" and x["debit"] == 15910 for x in lines):
            raise RuntimeError("unexpected JV345 cash lines")
        cur.execute("select account_code,id from chart_of_accounts where organization_id=%s and account_code = any(%s)", (ORG, ["111002", "112001", "112004"]))
        ids = {r["account_code"]: r["id"] for r in cur.fetchall()}
        cur.execute("select id from cash_documents where journal_id=%s", (jv["id"],))
        doc = cur.fetchone()["id"]
        cur.execute("select id, bank_name_ar from bank_accounts where id in ('7e23f85a-61a4-4cfc-a617-c0be26a9a87e','6b80e403-8732-4b62-b2ce-6918e4ee858e')")
        banks = {r["id"]: r for r in cur.fetchall()}
        cur.execute("select id,name_ar from cash_boxes where id='8015de26-7822-4cc2-ab8e-406ea2c56a6a'")
        box = cur.fetchone()
        cur.execute("select id,name_ar,legacy_bank_account_id from wallet_accounts where id='1e01edb0-9eae-4ff7-a3d3-77dc8e65a8fe'")
        wallet = cur.fetchone()
        if not (box and wallet): raise RuntimeError("cash box/wallet missing")
        if not a.apply:
            print("dry run: would remove plug and split JV345"); c.rollback(); return
        if plug:
            cur.execute("delete from journal_lines where journal_id=%s", (plug["id"],))
            cur.execute("delete from journals where id=%s", (plug["id"],))
        cur.execute("update journal_lines set debit=910 where journal_id=%s and account_code='112001'", (jv["id"],))
        cur.execute("""insert into journal_lines(journal_id,account_code,account_id,debit,credit,description,currency_code,exchange_rate)
          values(%s,'111002',%s,6590,0,'سداد قرض محمود - نقدي', 'EGP',1)""", (jv["id"], ids["111002"]))
        cur.execute("""insert into journal_lines(journal_id,account_code,account_id,debit,credit,description,currency_code,exchange_rate)
          values(%s,'112004',%s,8410,0,'سداد قرض محمود - محفظة', 'EGP',1)""", (jv["id"], ids["112004"]))
        cur.execute("""update cash_documents set payment_method='mixed',wallet_account_id=null,bank_account_id=null,cash_box_id=null where id=%s""", (doc,))
        cur.execute("delete from cash_document_tenders where cash_document_id=%s", (doc,))
        tenders = [
            ("bank", None, "7e23f85a-61a4-4cfc-a617-c0be26a9a87e", None, Decimal("910.00")),
            ("cash", "8015de26-7822-4cc2-ab8e-406ea2c56a6a", None, None, Decimal("6590.00")),
            ("wallet", None, "6b80e403-8732-4b62-b2ce-6918e4ee858e", "1e01edb0-9eae-4ff7-a3d3-77dc8e65a8fe", Decimal("6860.00")),
        ]
        for method, box_id, bank_id, wallet_id, amount in tenders:
            cur.execute("""insert into cash_document_tenders(cash_document_id,payment_method,cash_box_id,bank_account_id,wallet_account_id,currency_code,exchange_rate,amount)
              values(%s,%s,%s,%s,%s,'EGP',1,%s)""", (doc, method, box_id, bank_id, wallet_id, amount))
        cur.execute("""select account_code,round(sum(debit-credit),2) net from journal_lines where account_code like '11%%' group by 1 order by 1""")
        got = {r["account_code"]: Decimal(str(r["net"])) for r in cur.fetchall()}
        print("balances", {k: str(got.get(k)) for k in TARGETS})
        if any(got.get(k, Decimal(0)) != TARGETS[k] for k in TARGETS):
            raise RuntimeError("balances do not match targets")
        cur.execute("select count(*) c from journals j where round((select coalesce(sum(debit),0) from journal_lines where journal_id=j.id),2)<>round((select coalesce(sum(credit),0) from journal_lines where journal_id=j.id),2)")
        if cur.fetchone()["c"]: raise RuntimeError("unbalanced journal")
        c.commit(); print("committed")
    except Exception:
        c.rollback(); raise
    finally:
        c.close()

if __name__ == "__main__": main()
