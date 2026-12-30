#!/usr/bin/env python3
"""Restore journal account ids and split Test cash lines onto the real wallet/bank accounts.

Production's 2026-12-11 Manager import kept the cash-side account on every voucher's
journal (112001/112002/112003/1110/1100). Test's 2026-12-30 import collapsed all of
them to 1100 and left journal_lines.account_id NULL, so every account statement is
empty. This script:
  1. backfills journal_lines.account_id from chart_of_accounts (code + organization);
  2. matches Test cash_documents to Production by date/type/amount/party;
  3. for exact 1:1 vouchers (single cash line on both sides, equal amount), moves the
     Test 1100 line to the matching Test account and sets the cash_document fields.

Dry run by default; --apply commits only if every invariant passes.
"""
import argparse
import os
import sys
from collections import defaultdict

import psycopg2
import psycopg2.extras

PROD_TO_TEST = {
    "112001": "112004",  # 01016661837 (محمود)
    "112002": "112003",  # 01011550189 (سامح)
    "112003": "112005",  # 01022829288 (محمود)
    "1110": "112001",    # CIB
    "1100": "111002",    # cash box
}
READ_ONLY = "set default_transaction_read_only=on"


def fetch(url, sql, read_only=True):
    conn = psycopg2.connect(url)
    conn.autocommit = True
    cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
    if read_only:
        cur.execute(READ_ONLY)
    cur.execute(sql)
    rows = cur.fetchall()
    conn.close()
    return rows


def load_data(prod_url, test_url):
    prod = fetch(
        prod_url,
        """
        select cd.id, cd.document_number, cd.document_date, cd.document_type,
               cd.amount, cd.journal_id, p.name_ar as party
          from cash_documents cd
          left join parties p on p.id = cd.party_id
        """,
    )
    test = fetch(
        test_url,
        """
        select cd.id, cd.document_number, cd.document_date, cd.document_type,
               cd.amount, cd.journal_id, p.name_ar as party
          from cash_documents cd
          left join parties p on p.id = cd.party_id
        """,
    )
    prod_lines = fetch(
        prod_url,
        """select journal_id, account_code, debit, credit from journal_lines
            where account_code like '11%'""",
    )
    test_lines = fetch(
        test_url,
        """select id, journal_id, account_code, debit, credit from journal_lines
            where account_code = '1100'""",
    )
    return prod, test, prod_lines, test_lines


def build_mapping(prod, test, prod_lines, test_lines):
    prod_by_key = defaultdict(list)
    for row in prod:
        prod_by_key[
            (row["document_date"], row["document_type"], round(float(row["amount"]), 2), row["party"])
        ].append(row)

    prod_cash = defaultdict(list)
    for line in prod_lines:
        prod_cash[line["journal_id"]].append(line)
    test_cash = defaultdict(list)
    for line in test_lines:
        test_cash[line["journal_id"]].append(line)

    safe, unsafe = [], []
    for doc in test:
        key = (doc["document_date"], doc["document_type"], round(float(doc["amount"]), 2), doc["party"])
        candidates = prod_by_key.get(key, [])
        if len(candidates) != 1:
            unsafe.append((doc, None))
            continue
        source = candidates[0]
        source_lines = prod_cash.get(source["journal_id"], [])
        target_lines = test_cash.get(doc["journal_id"], [])
        amount = float(doc["amount"])
        if len(source_lines) != 1 or len(target_lines) != 1:
            unsafe.append((doc, source))
            continue
        source_amount = abs(float(source_lines[0]["debit"]) - float(source_lines[0]["credit"]))
        target_amount = abs(float(target_lines[0]["debit"]) - float(target_lines[0]["credit"]))
        if abs(source_amount - amount) > 0.005 or abs(target_amount - amount) > 0.005:
            unsafe.append((doc, source))
            continue
        safe.append((doc, source, source_lines[0]["account_code"], target_lines[0]["id"]))
    return safe, unsafe


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()

    prod_url = os.environ.get("PRODUCTION_DATABASE_URL")
    test_url = os.environ.get("TEST_DATABASE_URL")
    if not prod_url or not test_url:
        sys.exit("PRODUCTION_DATABASE_URL and TEST_DATABASE_URL are required")

    prod, test, prod_lines, test_lines = load_data(prod_url, test_url)
    safe, unsafe = build_mapping(prod, test, prod_lines, test_lines)
    print(f"cash_documents: {len(test)} | exact mappings: {len(safe)} | left on 1100: {len(unsafe)}")

    conn = psycopg2.connect(test_url)
    conn.autocommit = False
    cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
    cur.execute("set statement_timeout='300s'")

    # Chart lookup for the Test organization.
    cur.execute("select id, organization_id, account_code from chart_of_accounts")
    chart = {(row["organization_id"], row["account_code"]): row["id"] for row in cur.fetchall()}
    cur.execute("select distinct organization_id from journals")
    org_ids = [row["organization_id"] for row in cur.fetchall()]
    if len(org_ids) != 1:
        conn.rollback()
        sys.exit(f"expected one organization, found {len(org_ids)}")
    org_id = org_ids[0]

    def account_id(code):
        value = chart.get((org_id, code))
        if not value:
            raise RuntimeError(f"chart account missing: {code}")
        return value

    cur.execute(
        """select w.id, a.account_code from wallet_accounts w join chart_of_accounts a on a.id = w.gl_account_id"""
    )
    wallet_by_code = {row["account_code"]: row["id"] for row in cur.fetchall()}
    cur.execute(
        """select b.id, a.account_code from bank_accounts b join chart_of_accounts a on a.id = b.gl_account_id"""
    )
    bank_by_code = {row["account_code"]: row["id"] for row in cur.fetchall()}
    cur.execute("select id from cash_boxes where account_code = '111002'")
    cash_box = cur.fetchone()
    if not cash_box:
        conn.rollback()
        sys.exit("cash box 111002 is missing")
    cash_box_id = cash_box["id"]

    cur.execute("select count(*) as c, count(account_id) as a from journal_lines")
    before_ids = cur.fetchone()
    cur.execute(
        """select round(sum(debit),2) as d, round(sum(credit),2) as c,
                  round(sum(case when account_code like '11%' then debit-credit else 0 end),2) as cash_net
             from journal_lines"""
    )
    before_totals = cur.fetchone()

    try:
        # 1) Backfill every account_id from its code.
        cur.execute(
            """
            update journal_lines jl
               set account_id = a.id
              from journals j, chart_of_accounts a
             where jl.journal_id = j.id
               and a.organization_id = j.organization_id
               and a.account_code = jl.account_code
               and jl.account_id is null
            """
        )
        backfilled = cur.rowcount
        cur.execute("select count(*) as c, count(account_id) as a from journal_lines")
        after_ids = cur.fetchone()
        if after_ids["a"] != after_ids["c"]:
            raise RuntimeError(f"account_id still missing on {after_ids['c'] - after_ids['a']} lines")

        # 2) Move the exact cash lines and update their documents in bulk.
        line_updates = []
        doc_updates = []
        for doc, source, source_code, line_id in safe:
            target_code = PROD_TO_TEST[source_code]
            target_id = account_id(target_code)
            line_updates.append((line_id, target_code, target_id))
            if target_code == "111002":
                doc_updates.append((doc["id"], "cash", cash_box_id, None, None))
            elif target_code in wallet_by_code:
                doc_updates.append((doc["id"], "wallet", None, wallet_by_code[target_code], None))
            elif target_code in bank_by_code:
                doc_updates.append((doc["id"], "bank", None, None, bank_by_code[target_code]))
            else:
                raise RuntimeError(f"no cash document target for {target_code}")

        psycopg2.extras.execute_values(
            cur,
            """update journal_lines jl set account_code = v.code, account_id = v.aid::uuid
                 from (values %s) as v(id, code, aid)
                where jl.id = v.id::uuid and jl.account_code = '1100'""",
            line_updates,
            page_size=1000,
        )
        moved_lines = cur.rowcount
        if moved_lines != len(line_updates):
            raise RuntimeError(f"expected {len(line_updates)} journal lines, updated {moved_lines}")

        psycopg2.extras.execute_values(
            cur,
            """update cash_documents cd
                  set payment_method = v.method, cash_box_id = v.cash_box::uuid,
                      wallet_account_id = v.wallet::uuid, bank_account_id = v.bank::uuid
                 from (values %s) as v(id, method, cash_box, wallet, bank)
                where cd.id = v.id::uuid""",
            doc_updates,
            page_size=1000,
        )
        moved_docs = cur.rowcount
        if moved_docs != len(doc_updates):
            raise RuntimeError(f"expected {len(doc_updates)} cash documents, updated {moved_docs}")

        # Invariants.
        cur.execute(
            """select round(sum(debit),2) as d, round(sum(credit),2) as c,
                      round(sum(case when account_code like '11%' then debit-credit else 0 end),2) as cash_net
                 from journal_lines"""
        )
        after_totals = cur.fetchone()
        cur.execute(
            """select account_code, count(*) as c, round(sum(debit-credit),2) as net
                 from journal_lines where account_code like '11%' group by 1 order by 1"""
        )
        dist = cur.fetchall()
        cur.execute(
            """select payment_method, count(*) as c from cash_documents group by 1 order by 1"""
        )
        methods = cur.fetchall()
        cur.execute(
            """select count(*) as c from journal_lines where account_id is null"""
        )
        null_ids = cur.fetchone()["c"]

        print("account_id backfilled:", backfilled)
        print("journal ids before/after:", dict(before_ids), dict(after_ids))
        print("totals before/after:", dict(before_totals), dict(after_totals))
        print("11% distribution:", [dict(row) for row in dist])
        print("cash methods:", [dict(row) for row in methods])
        print("null account_id:", null_ids)

        ok = (
            null_ids == 0
            and abs(float(after_totals["d"]) - float(before_totals["d"])) < 0.005
            and abs(float(after_totals["c"]) - float(before_totals["c"])) < 0.005
            and abs(float(after_totals["cash_net"]) - float(before_totals["cash_net"])) < 0.005
            and len(safe) == 598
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
