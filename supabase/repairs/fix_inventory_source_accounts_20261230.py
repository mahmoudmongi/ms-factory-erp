#!/usr/bin/env python3
"""Move inventory reclassification/suspense into the source purchase journals.

Instead of standalone adjustment journals, the opening purchase invoices are
split by product kind: finished goods to 1320, purchased goods to 1330 and the
1,040 residual to 1390. The two ADJ inventory journals are then removed.
"""
import argparse, os
from decimal import Decimal
import psycopg2, psycopg2.extras

ORG = "23de778d-b852-42d5-9403-da2b56849425"
ADJS = ["ADJ-INV-RECLASS-20261230", "ADJ-INV-SUSPENSE-20261230"]
TARGETS = {
    "1300": Decimal("161630.29"),
    "1320": Decimal("302793.99"),
    "1330": Decimal("40612.01"),
    "1390": Decimal("1040.00"),
}

def main():
    p = argparse.ArgumentParser(); p.add_argument("--apply", action="store_true"); a = p.parse_args()
    c = psycopg2.connect(os.environ["TEST_DATABASE_URL"]); c.autocommit = False
    cur = c.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
    try:
        cur.execute("set local erp.allow_posted_edit='on'")
        cur.execute("select account_code,id from chart_of_accounts where organization_id=%s and account_code = any(%s)", (ORG, list(TARGETS)))
        ids = {r["account_code"]: r["id"] for r in cur.fetchall()}

        def line(journal, code, debit):
            cur.execute("""select jl.id,jl.debit,jl.credit,jl.description,jl.currency_code,jl.exchange_rate
              from journal_lines jl join journals j on j.id=jl.journal_id
              where j.journal_number=%s and jl.account_code=%s and abs(jl.debit-%s)<0.005""", (journal, code, debit))
            r = cur.fetchone()
            if not r: raise RuntimeError(f"line not found {journal} {code} {debit}")
            return r

        def set_line(journal, code, debit, new_code, new_debit, desc=None):
            r = line(journal, code, debit)
            cur.execute("""update journal_lines set account_code=%s,account_id=%s,debit=%s,description=coalesce(%s,description)
              where id=%s""", (new_code, ids[new_code], new_debit, desc, r["id"]))
            return r

        def add_line(journal, code, debit, desc=None):
            cur.execute("select id from journals where journal_number=%s", (journal,)); jid = cur.fetchone()["id"]
            cur.execute("""insert into journal_lines(journal_id,account_code,account_id,debit,credit,description,currency_code,exchange_rate)
              values(%s,%s,%s,%s,0,%s,'EGP',1)""", (jid, code, ids[code], debit, desc))

        # MGR-PI-01038: 192,600.19 finished goods + 1,040 suspense, rest raw.
        set_line("MGR-PI-01038", "1300", 40770.00, "1320", 40770.00)
        set_line("MGR-PI-01038", "1300", 39497.50, "1320", 37285.19)
        add_line("MGR-PI-01038", "1300", 2212.31)
        set_line("MGR-PI-01038", "1300", 64375.00, "1320", 64375.00)
        set_line("MGR-PI-01038", "1300", 50170.00, "1320", 50170.00)
        set_line("MGR-PI-01038", "1300", 37900.00, "1390", 1040.00, "فرق مخزون معلق")
        add_line("MGR-PI-01038", "1300", 36860.00)
        # MGR-PI-00082: remaining 110,193.80 finished goods.
        set_line("MGR-PI-00082", "1300", 144480.00, "1320", 110193.80)
        add_line("MGR-PI-00082", "1300", 34286.20)
        # MGR-PI-00333: 40,612.01 purchased goods.
        set_line("MGR-PI-00333", "1300", 52360.00, "1330", 40612.01)
        add_line("MGR-PI-00333", "1300", 11747.99)

        for num in ADJS:
            cur.execute("select id from journals where journal_number=%s", (num,)); j = cur.fetchone()
            if j:
                cur.execute("delete from journal_lines where journal_id=%s", (j["id"],))
                cur.execute("delete from journals where id=%s", (j["id"],))

        cur.execute("""select account_code,round(sum(debit-credit),2) net from journal_lines
          where account_code = any(%s) group by 1""", (list(TARGETS),))
        got = {r["account_code"]: Decimal(str(r["net"])) for r in cur.fetchall()}
        print("balances", {k: str(got.get(k)) for k in TARGETS})
        if any(got.get(k) != v for k, v in TARGETS.items()):
            raise RuntimeError("balances do not match targets")
        cur.execute("select count(*) c from journals where journal_number like 'ADJ%'")
        if cur.fetchone()["c"]: raise RuntimeError("adjustment journals remain")
        cur.execute("select count(*) c from journals j where round((select coalesce(sum(debit),0) from journal_lines where journal_id=j.id),2)<>round((select coalesce(sum(credit),0) from journal_lines where journal_id=j.id),2)")
        if cur.fetchone()["c"]: raise RuntimeError("unbalanced journal")
        if not a.apply:
            print("dry run"); c.rollback(); return
        c.commit(); print("committed")
    except Exception:
        c.rollback(); raise
    finally:
        c.close()

if __name__ == "__main__": main()
