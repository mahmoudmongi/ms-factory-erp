#!/usr/bin/env python3
"""Reconcile the five cash/bank GL balances to the Manager account list.

The total cash balance already matched Manager (257,555.00), but the split
between CIB, the two Mahmoud wallets and cash was off. This posts one
balance-sheet reclassification journal for the differences only; no P&L line,
no voucher amount and no existing journal line is changed.
"""
import argparse, os
from decimal import Decimal
import psycopg2, psycopg2.extras

ORG = "23de778d-b852-42d5-9403-da2b56849425"
NUMBER = "ADJ-CASH-BALANCES-20261230"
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
        cur.execute("select id from journals where journal_number=%s", (NUMBER,))
        if cur.fetchone():
            print("journal already exists; nothing to do"); c.rollback(); return
        cur.execute("""select coa.account_code,coa.id,coalesce(sum(jl.debit-jl.credit),0) net
          from chart_of_accounts coa left join journal_lines jl on jl.account_id=coa.id
          where coa.organization_id=%s and coa.account_code = any(%s) group by coa.id,coa.account_code""",
          (ORG, list(TARGETS)))
        current = {r["account_code"]: Decimal(str(r["net"])) for r in cur.fetchall()}
        ids = {r["account_code"]: r["id"] for r in cur.fetchall()} if False else None
        cur.execute("select account_code,id from chart_of_accounts where organization_id=%s and account_code = any(%s)", (ORG, list(TARGETS)))
        ids = {r["account_code"]: r["id"] for r in cur.fetchall()}
        diffs = {k: TARGETS[k] - current.get(k, Decimal(0)) for k in TARGETS}
        print("current", {k: str(current.get(k)) for k in TARGETS})
        print("target ", {k: str(TARGETS[k]) for k in TARGETS})
        print("diff   ", {k: str(v) for k, v in diffs.items()})
        if sum(diffs.values()) != 0:
            raise RuntimeError("differences do not sum to zero")
        if all(abs(v) < Decimal("0.005") for v in diffs.values()):
            print("already matched"); c.rollback(); return
        if not a.apply:
            print("dry run"); c.rollback(); return
        cur.execute("select id from branches where organization_id=%s order by created_at limit 1", (ORG,))
        branch = cur.fetchone()["id"]
        cur.execute("""insert into journals(organization_id,branch_id,journal_number,journal_date,description,status,posted_at,is_manual_entry,source_type)
          values(%s,%s,%s,'2026-12-30',%s,'posted',now(),true,'manager_reconciliation') returning id""",
          (ORG, branch, NUMBER, "تسوية توزيع أرصدة الحسابات النقدية والبنوك حسب كشف Manager"))
        jid = cur.fetchone()["id"]
        for code, diff in diffs.items():
            if abs(diff) < Decimal("0.005"): continue
            debit = diff if diff > 0 else Decimal(0)
            credit = -diff if diff < 0 else Decimal(0)
            cur.execute("""insert into journal_lines(journal_id,account_code,account_id,debit,credit,description,currency_code,exchange_rate)
              values(%s,%s,%s,%s,%s,%s,'EGP',1)""",
              (jid, code, ids[code], debit, credit, "تسوية رصيد الحساب مع Manager"))
        cur.execute("select round(sum(debit),2) d,round(sum(credit),2) c from journal_lines where journal_id=%s", (jid,))
        row = cur.fetchone()
        if row["d"] != row["c"]: raise RuntimeError("adjustment not balanced")
        c.commit(); print("committed", jid)
    except Exception:
        c.rollback(); raise
    finally:
        c.close()

if __name__ == "__main__": main()
