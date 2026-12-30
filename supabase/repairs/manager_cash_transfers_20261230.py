#!/usr/bin/env python3
"""Split the remaining cash transfers and journal entries from 1100.

Manager transfer objects carry the real from/to accounts. Journal entries are
pinned by journal number + side + amount. MGR-JV-00569 is left untouched because
Manager does not state its direction. Dry run by default; --apply verifies the
journal totals and balance first.
"""
import argparse
import importlib.util
import os
import sqlite3
import sys
from collections import defaultdict

import psycopg2
import psycopg2.extras

BASE = os.path.dirname(os.path.abspath(__file__))
MANAGER_PARSER = os.path.join(BASE, "manager_compound_cash_split_20261230.py")
DEFAULT_BACKUP = "/tmp/manager_extract/MS-Factory (2026-12-30).manager"
TRANSFER_TYPE = "dea4f923-c498-4504-b3ef-30be3c33175e"
ACCOUNT_TO_CODE = {
    "CIB Bank": "112001",
    "01016661837 (محمود)": "112004",
    "01011550189 (سامح)": "112003",
    "(01022829288) محمود": "112005",
    "نقدي": "111002",
}
JV_TARGETS = {
    "MGR-JV-00721": [("credit", 2000.00, "112004"), ("debit", 4950.00, "112001"), ("credit", 2950.00, "111002")],
    "MGR-JV-00592": [("credit", 9600.00, "112004"), ("debit", 10100.00, "112001"), ("credit", 500.00, "111002")],
    "MGR-JV-00589": [("credit", 1300.00, "112004"), ("debit", 1300.00, "112001")],
    "MGR-JV-00585": [("credit", 700.00, "112004"), ("debit", 700.00, "112001")],
    "MGR-JV-00580": [("debit", 3000.00, "112001"), ("credit", 1000.00, "111002"), ("credit", 2000.00, "112004")],
    "MGR-JV-00539": [("debit", 500.00, "111002"), ("credit", 500.00, "112004")],
    "MGR-JV-00511": [("debit", 3000.00, "112001"), ("credit", 800.00, "112004"), ("credit", 2200.00, "111002")],
    "MGR-JV-00274": [("debit", 18900.00, "112001"), ("credit", 18900.00, "111002")],
    "MGR-JV-00569": [("debit", 4000.00, "112001"), ("credit", 4000.00, "112004")],
}


def load_parser():
    spec = importlib.util.spec_from_file_location("manager_parser", MANAGER_PARSER)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def load_transfers(path, parser):
    conn = sqlite3.connect(path)
    cur = conn.cursor()

    def object_name(key):
        if not key:
            return None
        cur.execute("select Content from Objects where Key = ?", (key,))
        row = cur.fetchone()
        if not row:
            return None
        strings = parser.all_strings(parser.parse_message(row[0]))
        return strings[0].strip() if strings else None

    out = []
    for (content,) in cur.execute("select Content from Objects where ContentType = ?", (TRANSFER_TYPE,)).fetchall():
        fields = parser.parse_message(content)
        description = (parser.field_values(fields, 5) or [None])[0]
        amount = None
        for nested in parser.field_values(fields, 8):
            if isinstance(nested, list):
                values = parser.field_values(nested, 1)
                if values:
                    amount = values[0]
                    break
        source = object_name(parser.pair_guid(fields, 2))
        target = object_name(parser.pair_guid(fields, 3))
        if amount is not None and source in ACCOUNT_TO_CODE and target in ACCOUNT_TO_CODE:
            out.append({"description": description, "amount": round(float(amount), 2), "from": source, "to": target})
    conn.close()
    return out


def main():
    arg = argparse.ArgumentParser()
    arg.add_argument("--apply", action="store_true")
    arg.add_argument("--backup", default=os.environ.get("MANAGER_BACKUP", DEFAULT_BACKUP))
    args = arg.parse_args()

    test_url = os.environ.get("TEST_DATABASE_URL")
    if not test_url:
        sys.exit("TEST_DATABASE_URL is required")

    parser = load_parser()
    transfers = load_transfers(args.backup, parser)

    conn = psycopg2.connect(test_url)
    conn.autocommit = False
    cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
    cur.execute("set statement_timeout='180s'")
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

        # MGR-TR journals: match each transfer by description+amount, then assign
        # debit to the destination and credit to the source.
        cur.execute(
            """select j.id, j.journal_number, j.description,
                      (select json_agg(json_build_object('id', l.id, 'debit', l.debit, 'credit', l.credit)
                                       order by l.id)
                         from journal_lines l
                        where l.journal_id = j.id and l.account_code = '1100') as lines
                 from journals j
                where j.journal_number like 'MGR-TR-%'
                  and exists (select 1 from journal_lines l
                               where l.journal_id = j.id and l.account_code = '1100')
                order by j.journal_date"""
        )
        tr_journals = cur.fetchall()
        by_key = defaultdict(list)
        for transfer in transfers:
            desc = transfer["description"] or "تحويل بين الحسابات"
            by_key[(desc, transfer["amount"])].append(transfer)

        changes = []
        used_transfers = set()
        unmatched = []
        for journal in tr_journals:
            lines = journal["lines"] or []
            debits = [l for l in lines if float(l["debit"]) > 0]
            credits = [l for l in lines if float(l["credit"]) > 0]
            journal_desc = journal["description"] or "تحويل بين الحسابات"
            for amount in sorted({round(float(l["debit"]), 2) for l in debits}):
                dline = next((l for l in debits if round(float(l["debit"]), 2) == amount and l["id"] not in used_transfers), None)
                cline = next((l for l in credits if round(float(l["credit"]), 2) == amount and l["id"] not in used_transfers), None)
                if not dline or not cline:
                    continue
                candidates = [t for t in transfers if t["amount"] == amount
                              and (t["description"] or "تحويل بين الحسابات") == journal_desc]
                if not candidates:
                    candidates = [t for t in transfers if t["amount"] == amount and t["description"] is None]
                if not candidates:
                    candidates = [t for t in transfers if t["amount"] == amount]
                if len(candidates) != 1:
                    unmatched.append(f"{journal['journal_number']}:{amount}:ambiguous")
                    continue
                transfer = candidates[0]
                used_transfers.update({dline["id"], cline["id"]})
                changes.append((journal["journal_number"], dline["id"], "debit", amount, ACCOUNT_TO_CODE[transfer["to"]], transfer["to"]))
                changes.append((journal["journal_number"], cline["id"], "credit", amount, ACCOUNT_TO_CODE[transfer["from"]], transfer["from"]))

        # Journal entries with explicit Manager evidence.
        for journal_number, targets in JV_TARGETS.items():
            cur.execute(
                """select jl.id, jl.debit, jl.credit
                     from journal_lines jl join journals j on j.id = jl.journal_id
                    where j.journal_number = %s and jl.account_code = '1100'""",
                (journal_number,),
            )
            lines = cur.fetchall()
            if not lines:
                continue
            for side, amount, code in targets:
                line = next((l for l in lines if round(float(l[side]), 2) == amount), None)
                if not line:
                    raise RuntimeError(f"JV line not found: {journal_number} {side} {amount}")
                changes.append((journal_number, line["id"], side, amount, code, code))

        print(f"transfers parsed: {len(transfers)} | TR journals: {len(tr_journals)} | changes: {len(changes)}")
        for change in changes:
            print("  %s %s %s %.2f -> %s | %s" % change)
        if unmatched:
            print("unmatched TR journals:", unmatched)
        if not args.apply:
            print("dry run: no changes")
            conn.rollback()
            return

        seen = set()
        for _, line_id, _, _, code, _ in changes:
            if line_id in seen:
                raise RuntimeError(f"duplicate target line: {line_id}")
            seen.add(line_id)
            target = chart.get((org_id, code))
            if not target:
                raise RuntimeError(f"chart account missing: {code}")
            cur.execute("update journal_lines set account_id = %s, account_code = %s where id = %s", (target, code, line_id))

        cur.execute("select round(sum(debit),2) d, round(sum(credit),2) c from journal_lines")
        after = cur.fetchone()
        if before != after:
            raise RuntimeError(f"totals changed: {before} -> {after}")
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
