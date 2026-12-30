#!/usr/bin/env python3
"""Move the exact Manager-proven lines that are still on 1100.

Each entry below is a (document number, amount, side, account) tuple taken from
the matching Manager journal entry. Only lines with that exact amount and side
are moved; any remaining 1100 line stays untouched.
"""
import argparse
import os
import sys

import psycopg2
import psycopg2.extras

TARGETS = {
    "MGR-JV-00325": [(40200, "credit", "112004")],
    "MGR-JV-00313": [(9030, "debit", "112004"), (9040, "debit", "112004")],
    "MGR-JV-00292": [(1000, "debit", "112004"), (2000, "debit", "111002")],
    "MGR-JV-00287": [(15200, "credit", "112004")],
    "MGR-JV-00789": [(550, "credit", "112004")],
    "MGR-JV-00345": [(15910, "debit", "112001")],
    "MGR-JV-00315": [(40200, "credit", "112004")],
    "116": [(2200, "debit", "111002")],
    "200": [(2560, "debit", "112004")],
    "252": [(6700, "debit", "112004")],
}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()

    test_url = os.environ.get("TEST_DATABASE_URL")
    if not test_url:
        sys.exit("TEST_DATABASE_URL is required")

    conn = psycopg2.connect(test_url)
    conn.autocommit = False
    cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
    cur.execute("set statement_timeout='300s'")
    try:
        cur.execute("select id, organization_id, account_code from chart_of_accounts")
        chart = {(r["organization_id"], r["account_code"]): r["id"] for r in cur.fetchall()}
        cur.execute("select distinct organization_id from journals")
        org_ids = [r["organization_id"] for r in cur.fetchall()]
        if len(org_ids) != 1:
            raise RuntimeError(f"expected one organization, found {len(org_ids)}")
        org_id = org_ids[0]

        def account_id(code):
            value = chart.get((org_id, code))
            if not value:
                raise RuntimeError(f"chart account missing: {code}")
            return value

        cur.execute(
            """select round(sum(debit),2) d, round(sum(credit),2) c,
                      round(sum(case when account_code like '11%' then debit-credit else 0 end),2) cash_net
                 from journal_lines"""
        )
        before = cur.fetchone()

        updates = []
        found = []
        for number, targets in TARGETS.items():
            for amount, side, code in targets:
                column = "debit" if side == "debit" else "credit"
                cur.execute(
                    f"""select l.id, l.debit, l.credit
                          from journal_lines l
                          join cash_documents cd on cd.journal_id = l.journal_id
                         where cd.document_number = %s
                           and l.account_code = '1100'
                           and abs(l.{column} - %s) < 0.005""",
                    (number, amount),
                )
                lines = cur.fetchall()
                if not lines:
                    print(f"  missing {number} {side} {amount} -> {code}")
                    continue
                for line in lines:
                    updates.append((line["id"], code, account_id(code)))
                found.append((number, side, amount, code, len(lines)))

        print(f"targets found: {len(found)} | lines to move: {len(updates)}")
        for number, side, amount, code, count in found:
            print(f"  {number} {side:6} {amount:>10} -> {code} ({count} line(s))")

        if updates:
            psycopg2.extras.execute_values(
                cur,
                """update journal_lines jl
                      set account_code = v.code, account_id = v.aid::uuid
                     from (values %s) as v(id, code, aid)
                    where jl.id = v.id::uuid and jl.account_code = '1100'""",
                updates,
                page_size=1000,
            )
            if cur.rowcount != len(updates):
                raise RuntimeError(f"expected {len(updates)} lines, updated {cur.rowcount}")

        cur.execute(
            """select round(sum(debit),2) d, round(sum(credit),2) c,
                      round(sum(case when account_code like '11%' then debit-credit else 0 end),2) cash_net
                 from journal_lines"""
        )
        after = cur.fetchone()
        cur.execute("select count(*) c from journal_lines where account_id is null")
        null_ids = cur.fetchone()["c"]
        cur.execute(
            """select account_code, count(*) c, round(sum(debit-credit),2) net
                 from journal_lines where account_code like '11%' group by 1 order by 1"""
        )
        distribution = cur.fetchall()

        print("totals before/after:", dict(before), dict(after))
        print("11% distribution:", [dict(r) for r in distribution])
        print("null account_id:", null_ids)

        ok = (
            null_ids == 0
            and abs(float(after["d"]) - float(before["d"])) < 0.005
            and abs(float(after["c"]) - float(before["c"])) < 0.005
            and abs(float(after["cash_net"]) - float(before["cash_net"])) < 0.005
        )
        if not ok:
            raise RuntimeError("invariant failed")

        if args.apply:
            conn.commit()
            print("COMMITTED")
        else:
            conn.rollback()
            print("DRY RUN — rolled back")
    except Exception as exc:
        conn.rollback()
        print("ROLLED BACK:", exc)
        raise
    finally:
        cur.close()
        conn.close()


if __name__ == "__main__":
    main()
