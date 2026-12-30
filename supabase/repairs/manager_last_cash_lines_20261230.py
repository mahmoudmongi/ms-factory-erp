#!/usr/bin/env python3
"""Move the last 14 cash lines from 1100 to the Manager cash account.

Each line is pinned by document number + journal-line id + amount + side, so the
script cannot touch a different line. Dry run by default; --apply commits only
after the journal balances and totals are unchanged.
"""
import argparse
import os
import sys

import psycopg2
import psycopg2.extras

TARGETS = {
    "MGR-JV-00221": [("d9ce0dd1-7373-4323-95fc-b400279317f3", "credit", 2000.00, "112004")],
    "MGR-JV-00228": [("51820c06-2840-4842-aae6-d6144d5fd9ad", "credit", 2000.00, "112004")],
    "MGR-JV-00315": [("19ebc56f-07ad-4a6c-b559-0840a2ba7e88", "debit", 20100.00, "112004")],
    "MGR-JV-00338": [
        ("1e223194-8901-482c-ade0-791753dd952f", "credit", 10000.00, "112004"),
        ("6f4ade58-f308-407d-8219-e200fb0d8c04", "credit", 30000.00, "112001"),
        ("7be4eaae-92f5-4799-957b-ebbea62b4bc2", "credit", 5000.00, "112004"),
    ],
    "MGR-JV-00345": [("eb156007-d9b1-4b64-a142-18216c32d67f", "credit", 1550.00, "112004")],
    "MGR-JV-00424": [
        ("17023833-ac76-464d-b465-3667faebc445", "credit", 500.00, "112004"),
        ("fa607a5d-0ca5-4f77-b67c-500ad2de2cb4", "credit", 10000.00, "112004"),
    ],
    "MGR-JV-00437": [
        ("8409318c-66eb-4b6d-98c2-a480c617709d", "credit", 1500.00, "112004"),
        ("be89111b-cde2-4822-bd6f-3d9fe2145df5", "credit", 8335.00, "111002"),
        ("d7c0c110-8992-49e1-b875-bf633c0e4c56", "credit", 990.00, "112004"),
        ("dd0e2634-6fb5-4d62-9fcd-9873d51cbd30", "credit", 5085.00, "112001"),
    ],
    "MGR-JV-00789": [("ebc265e8-dd52-491f-83d6-b82921002135", "credit", 300.00, "111002")],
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
    cur.execute("set statement_timeout='120s'")
    try:
        cur.execute("select id, organization_id, account_code from chart_of_accounts")
        chart = {(r["organization_id"], r["account_code"]): r["id"] for r in cur.fetchall()}
        cur.execute("select distinct organization_id from journals")
        orgs = [r["organization_id"] for r in cur.fetchall()]
        if len(orgs) != 1:
            raise RuntimeError(f"expected one organization, found {len(orgs)}")
        org_id = orgs[0]

        cur.execute("select round(sum(debit),2) d, round(sum(credit),2) c from journal_lines")
        before = cur.fetchone()

        changes = []
        for doc_number, lines in TARGETS.items():
            for line_id, side, amount, code in lines:
                cur.execute(
                    """select jl.id, jl.journal_id, jl.account_id, jl.account_code,
                              jl.debit, jl.credit, jl.description
                         from journal_lines jl
                         join journals j on j.id = jl.journal_id
                         join cash_documents cd on cd.journal_id = j.id
                        where cd.document_number = %s and jl.id = %s""",
                    (doc_number, line_id),
                )
                row = cur.fetchone()
                if not row:
                    raise RuntimeError(f"line not found: {doc_number} {line_id}")
                value = row[side]
                if row["account_code"] != "1100":
                    raise RuntimeError(f"line not on 1100: {doc_number} {line_id} is {row['account_code']}")
                if round(float(value), 2) != amount:
                    raise RuntimeError(f"amount mismatch: {doc_number} {line_id} {value} != {amount}")
                target = chart.get((org_id, code))
                if not target:
                    raise RuntimeError(f"chart account missing: {code}")
                changes.append((doc_number, line_id, side, amount, code, row["description"]))

        print(f"target lines: {len(changes)}")
        for change in changes:
            print("  %s %s %s %.2f -> %s | %s" % change)

        if not args.apply:
            print("dry run: no changes")
            conn.rollback()
            return

        for doc_number, line_id, side, amount, code, _ in changes:
            target = chart[(org_id, code)]
            cur.execute(
                "update journal_lines set account_id = %s, account_code = %s where id = %s",
                (target, code, line_id),
            )

        cur.execute("select round(sum(debit),2) d, round(sum(credit),2) c from journal_lines")
        after = cur.fetchone()
        if before != after:
            raise RuntimeError(f"totals changed: {before} -> {after}")
        cur.execute(
            """select count(*) c from journal_lines where account_code = '1100'
                 and journal_id in (select journal_id from cash_documents
                                     where document_number = any(%s))""",
            (list(TARGETS),),
        )
        left = cur.fetchone()["c"]
        if left:
            raise RuntimeError(f"{left} target lines still on 1100")
        cur.execute("select count(*) c from journals j where round((select coalesce(sum(debit),0) from journal_lines where journal_id=j.id),2) <> round((select coalesce(sum(credit),0) from journal_lines where journal_id=j.id),2)")
        unbalanced = cur.fetchone()["c"]
        if unbalanced:
            raise RuntimeError(f"{unbalanced} unbalanced journals")
        conn.commit()
        print(f"applied {len(changes)} lines; totals unchanged {after['d']} / {after['c']}; unbalanced {unbalanced}")
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


if __name__ == "__main__":
    main()
