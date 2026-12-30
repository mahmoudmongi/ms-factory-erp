#!/usr/bin/env python3
"""Create 1390 pending inventory differences and move the 1,039.96 residual.

Balance-sheet reclassification only: Dr 1390 / Cr 1300. No P&L impact.
Dry run by default; --apply verifies inventory total and journal balance.
"""
import argparse
import os
import sys
import uuid

import psycopg2
import psycopg2.extras

ORG = "23de778d-b852-42d5-9403-da2b56849425"
BRANCH = "614f90b7-0da2-4d21-9e5d-d795d775a9d8"
ACCOUNT_CODE = "1390"
ACCOUNT_NAME_AR = "فروق مخزون معلقة"
ACCOUNT_NAME_EN = "Pending Inventory Differences"
PARENT_ID = "9a4fc3e2-2f25-49c1-9c4b-1742809685ef"
AMOUNT = 1039.96
JOURNAL_NUMBER = "ADJ-INV-SUSPENSE-20261230"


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
        cur.execute(
            "select id from chart_of_accounts where organization_id=%s and account_code=%s",
            (ORG, ACCOUNT_CODE),
        )
        existing = cur.fetchone()
        if existing:
            account_id = existing["id"]
            print(f"account exists {ACCOUNT_CODE}")
        else:
            account_id = str(uuid.uuid4())
            print(f"create {ACCOUNT_CODE} {ACCOUNT_NAME_AR}")

        cur.execute("select count(*) c from journals where journal_number=%s", (JOURNAL_NUMBER,))
        if cur.fetchone()["c"]:
            print("already posted")
            conn.rollback()
            return

        cur.execute(
            """select round(sum(debit-credit),2) total from journal_lines jl
               join journals j on j.id=jl.journal_id
               where j.organization_id=%s and jl.account_code in ('1300','1310','1320','1330')""",
            (ORG,),
        )
        inventory_before = cur.fetchone()["total"]
        cur.execute("select count(*) c from journals")
        journals_before = cur.fetchone()["c"]
        cur.execute("select round(sum(debit),2) d, round(sum(credit),2) c from journal_lines")
        totals_before = cur.fetchone()

        print(f"inventory before {inventory_before}; journals {journals_before}")
        print(f"  Dr {ACCOUNT_CODE} {AMOUNT:,.2f} / Cr 1300 {AMOUNT:,.2f}")

        if not args.apply:
            print("dry run: no changes")
            conn.rollback()
            return

        if not existing:
            cur.execute(
                """insert into chart_of_accounts(id, organization_id, parent_account_id,
                       account_code, name_ar, name_en, account_type, normal_balance,
                       allow_posting, is_active)
                   values(%s,%s,%s,%s,%s,%s,'asset','debit',true,true)""",
                (account_id, ORG, PARENT_ID, ACCOUNT_CODE, ACCOUNT_NAME_AR, ACCOUNT_NAME_EN),
            )

        journal_id = str(uuid.uuid4())
        cur.execute(
            """insert into journals(id, organization_id, branch_id, journal_number,
                   journal_date, description, status, is_manual_entry, posted_at)
               values(%s,%s,%s,%s,'2026-12-30',%s,'posted',true,now())""",
            (journal_id, ORG, BRANCH, JOURNAL_NUMBER,
             "نقل فرق مخزون معلق 1,039.96 من 1300 إلى فروق مخزون معلقة"),
        )
        cur.executemany(
            """insert into journal_lines(journal_id, account_code, debit, credit,
                   description, currency_code, exchange_rate, account_id)
               values(%s,%s,%s,%s,%s,'EGP',1,%s)""",
            [
                (journal_id, ACCOUNT_CODE, AMOUNT, 0.00, "فرق مخزون معلق", account_id),
                (journal_id, "1300", 0.00, AMOUNT, "نقل فرق المخزون المعلق", None),
            ],
        )
        # fill the 1300 account id
        cur.execute(
            """update journal_lines set account_id=(select id from chart_of_accounts
                   where organization_id=%s and account_code='1300')
               where journal_id=%s and account_code='1300'""",
            (ORG, journal_id),
        )

        cur.execute(
            """select round(sum(debit-credit),2) total from journal_lines jl
               join journals j on j.id=jl.journal_id
               where j.organization_id=%s and jl.account_code in ('1300','1310','1320','1330')""",
            (ORG,),
        )
        inventory_after = cur.fetchone()["total"]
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
               where account_code in ('1300','1310','1320','1330',%s) group by 1 order by 1""",
            (ACCOUNT_CODE,),
        )
        balances = {r["account_code"]: float(r["bal"]) for r in cur.fetchall()}

        if round(float(inventory_before) - AMOUNT, 2) != round(float(inventory_after), 2):
            raise RuntimeError(f"inventory total changed: {inventory_before} -> {inventory_after}")
        if journals_after != journals_before + 1:
            raise RuntimeError(f"journal count {journals_before} -> {journals_after}")
        if round(float(totals_after["d"] - totals_before["d"]), 2) != AMOUNT or round(float(totals_after["c"] - totals_before["c"]), 2) != AMOUNT:
            raise RuntimeError(f"journal totals delta wrong: {totals_before} -> {totals_after}")
        if unbalanced:
            raise RuntimeError(f"{unbalanced} unbalanced journals")
        if balances != {"1300": 161630.33, "1320": 302793.99, "1330": 40612.01, ACCOUNT_CODE: 1039.96}:
            raise RuntimeError(f"unexpected balances: {balances}")

        conn.commit()
        print(f"posted {JOURNAL_NUMBER}; inventory {inventory_after}; balances {balances}; journals {journals_after}")
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


if __name__ == "__main__":
    main()
