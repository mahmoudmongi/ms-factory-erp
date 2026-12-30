#!/usr/bin/env python3
"""Reclassify the aggregate 1300 inventory balance into finished/purchased accounts.

The imported opening balance left all stock in 1300 while stock_movements carry
the correct value by product_kind. This posts a balanced, non-P&L reclassification
for the current balances only. Historical subcontract movements stay linked in
the subledger; no WIP journal is created because all jobs are complete.
Dry run by default; --apply verifies total inventory and journal balance.
"""
import argparse
import os
import sys
import uuid

import psycopg2
import psycopg2.extras

ORG = "23de778d-b852-42d5-9403-da2b56849425"
BRANCH = "614f90b7-0da2-4d21-9e5d-d795d775a9d8"
JOURNAL_NUMBER = "ADJ-INV-RECLASS-20261230"
LINES = [
    ("1320", 302793.99, 0.00, "إعادة تصنيف: مخزون إنتاج تام"),
    ("1330", 40612.01, 0.00, "إعادة تصنيف: مخزون بضاعة مشتراة"),
    ("1300", 0.00, 343406.00, "إعادة تصنيف: تحويل من مخزون خامات"),
]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        sys.exit("TEST_DATABASE_URL is required")

    conn = psycopg2.connect(url)
    conn.autocommit = False
    cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
    cur.execute("set statement_timeout='120s'")
    try:
        cur.execute("select count(*) c from journals where journal_number=%s", (JOURNAL_NUMBER,))
        if cur.fetchone()["c"]:
            print("already posted")
            conn.rollback()
            return

        cur.execute(
            """select account_code, id from chart_of_accounts
               where organization_id=%s and account_code = any(%s)""",
            (ORG, [l[0] for l in LINES]),
        )
        accounts = {r["account_code"]: r["id"] for r in cur.fetchall()}
        if set(accounts) != {l[0] for l in LINES}:
            raise RuntimeError(f"missing accounts: {accounts}")

        cur.execute(
            """select round(sum(debit-credit),2) total from journal_lines jl
               join journals j on j.id=jl.journal_id
               where j.organization_id=%s and jl.account_code in ('1300','1310','1320','1330')""",
            (ORG,),
        )
        inv_before = cur.fetchone()["total"]
        cur.execute("select count(*) c from journals")
        journals_before = cur.fetchone()["c"]
        cur.execute("select round(sum(debit),2) d, round(sum(credit),2) c from journal_lines")
        totals_before = cur.fetchone()

        print(f"inventory before {inv_before}; journals {journals_before}")
        for code, debit, credit, desc in LINES:
            print(f"  {code} Dr {debit:,.2f} Cr {credit:,.2f} | {desc}")

        if not args.apply:
            print("dry run: no changes")
            conn.rollback()
            return

        journal_id = str(uuid.uuid4())
        cur.execute(
            """insert into journals(id, organization_id, branch_id, journal_number,
                   journal_date, description, status, is_manual_entry, posted_at)
               values(%s,%s,%s,%s,'2026-12-30',%s,'posted',true,now())""",
            (journal_id, ORG, BRANCH, JOURNAL_NUMBER,
             "إعادة تصنيف المخزون حسب النوع (تام الصنع/مشتريات) من حساب 1300"),
        )
        for code, debit, credit, desc in LINES:
            cur.execute(
                """insert into journal_lines(journal_id, account_code, debit, credit,
                       description, currency_code, exchange_rate, account_id)
                   values(%s,%s,%s,%s,%s,'EGP',1,%s)""",
                (journal_id, code, debit, credit, desc, accounts[code]),
            )

        cur.execute(
            """select round(sum(debit-credit),2) total from journal_lines jl
               join journals j on j.id=jl.journal_id
               where j.organization_id=%s and jl.account_code in ('1300','1310','1320','1330')""",
            (ORG,),
        )
        inv_after = cur.fetchone()["total"]
        cur.execute("select count(*) c from journals")
        journals_after = cur.fetchone()["c"]
        cur.execute("select round(sum(debit),2) d, round(sum(credit),2) c from journal_lines")
        totals_after = cur.fetchone()
        cur.execute(
            """select count(*) c from journals j
               where round((select coalesce(sum(debit),0) from journal_lines where journal_id=j.id),2)
                  <> round((select coalesce(sum(credit),0) from journal_lines where journal_id=j.id),2)"""
        )
        unbalanced = cur.fetchone()["c"]
        cur.execute(
            """select account_code, round(sum(debit-credit),2) bal from journal_lines
               where account_code in ('1300','1310','1320','1330') group by 1 order by 1"""
        )
        balances = {r["account_code"]: r["bal"] for r in cur.fetchall()}

        if inv_before != inv_after:
            raise RuntimeError(f"inventory total changed: {inv_before} -> {inv_after}")
        if journals_after != journals_before + 1:
            raise RuntimeError(f"journal count {journals_before} -> {journals_after}")
        if totals_after["d"] - totals_before["d"] != 343406.00 or totals_after["c"] - totals_before["c"] != 343406.00:
            raise RuntimeError(f"journal totals delta wrong: {totals_before} -> {totals_after}")
        if unbalanced:
            raise RuntimeError(f"{unbalanced} unbalanced journals")
        if {k: round(float(v), 2) for k, v in balances.items()} != {"1300": 162670.29, "1320": 302793.99, "1330": 40612.01}:
            raise RuntimeError(f"unexpected balances: {balances}")

        conn.commit()
        print(f"posted {JOURNAL_NUMBER}; inventory {inv_after}; balances {balances}; journals {journals_after}")
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


if __name__ == "__main__":
    main()
