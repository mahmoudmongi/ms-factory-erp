#!/usr/bin/env python3
"""Move the simple Manager vouchers that are still on 1100 to their real account.

The 2026-12-11 Production import kept the cash account of each Manager voucher.
Test collapsed the simple receipts/payments to 1100. This script reads the
Manager backup, matches only vouchers whose document number + type + amount are
unique, and moves the single 1100 line to the Manager account.

Compound/loan/transfer vouchers (MGR-JV-*) are deliberately skipped: their cash
side is split across several accounts and cannot be represented by one line.

Dry run by default; --apply commits only if every invariant passes.
"""
import argparse
import collections
import datetime
import os
import sqlite3
import struct
import sys
import uuid
from zoneinfo import ZoneInfo

import psycopg2
import psycopg2.extras

DEFAULT_BACKUP = "/tmp/manager_extract/MS-Factory (2026-12-30).manager"
READ_ONLY = "set default_transaction_read_only=on"

ACCOUNT_TO_CODE = {
    "CIB Bank": "112001",
    "01016661837 (محمود)": "112004",
    "01011550189 (سامح)": "112003",
    "(01022829288) محمود": "112005",
    "نقدي": "111002",
}


def read_varint(buf, pos):
    value = shift = 0
    while pos < len(buf):
        byte = buf[pos]
        pos += 1
        value |= (byte & 0x7F) << shift
        if not byte & 0x80:
            return value, pos
        shift += 7
    raise ValueError("truncated varint")


def parse_message(buf, depth=0):
    pos = 0
    fields = []
    while pos < len(buf):
        try:
            tag, pos = read_varint(buf, pos)
        except ValueError:
            break
        number, wire = tag >> 3, tag & 7
        if number == 0:
            break
        if wire == 0:
            value, pos = read_varint(buf, pos)
            fields.append((number, "varint", value))
        elif wire == 1:
            if pos + 8 > len(buf):
                break
            fields.append((number, "fixed64", struct.unpack("<Q", buf[pos:pos + 8])[0]))
            pos += 8
        elif wire == 5:
            if pos + 4 > len(buf):
                break
            fields.append((number, "fixed32", struct.unpack("<I", buf[pos:pos + 4])[0]))
            pos += 4
        elif wire == 2:
            length, pos = read_varint(buf, pos)
            if pos + length > len(buf):
                break
            chunk = buf[pos:pos + length]
            pos += length
            try:
                text = chunk.decode("utf-8")
                printable = all(ch.isprintable() or ch in "\r\n\t" for ch in text)
            except UnicodeDecodeError:
                printable = False
            if printable and text:
                fields.append((number, "str", text))
            else:
                nested = parse_message(chunk, depth + 1) if depth < 6 else []
                fields.append((number, "msg", nested if nested else chunk))
        else:
            break
    return fields


def field_values(fields, number):
    return [value for key, _, value in fields if key == number]


def guid_from_pair(first, second):
    raw = first.to_bytes(8, "little") + second.to_bytes(8, "little")
    return str(uuid.UUID(bytes_le=raw))


def pair_guid(fields, number):
    values = field_values(fields, number)
    if not values or not isinstance(values[0], list):
        return None
    first = field_values(values[0], 1)
    second = field_values(values[0], 2)
    if first and second:
        return guid_from_pair(first[0], second[0])
    return None


def line_amount(fields):
    for value in field_values(fields, 11):
        if isinstance(value, list):
            for key in (18, 13, 14):
                for nested in field_values(value, key):
                    if isinstance(nested, list):
                        first = field_values(nested, 1)
                        if first and isinstance(first[0], int):
                            return first[0]
    return None


def load_manager_vouchers(path):
    conn = sqlite3.connect(path)
    cur = conn.cursor()

    def object_name(key):
        cur.execute("select Content from Objects where Key = ?", (key,))
        row = cur.fetchone()
        if not row:
            return None
        fields = parse_message(row[0])
        for number in (1, 3, 2, 10):
            for value in field_values(fields, number):
                if isinstance(value, str) and value.strip():
                    return value.strip()
                if isinstance(value, list):
                    for inner in (1, 3, 2, 10):
                        for nested in field_values(value, inner):
                            if isinstance(nested, str) and nested.strip():
                                return nested.strip()
        return None

    vouchers = []
    for content_type, kind, party_field, account_field, description_field in (
        ("7662b887-c8d8-486e-98fd-f9dbcd41c6dc", "receipt", 4, 7, 19),
        ("79f99d26-e43a-4ecb-a9c9-0774601a9b2e", "payment", 5, 7, 10),
    ):
        cur.execute("select Content, Timestamp from Objects where ContentType = ?", (content_type,))
        for content, timestamp in cur.fetchall():
            fields = parse_message(content)
            party_key = pair_guid(fields, party_field)
            account_key = pair_guid(fields, account_field)
            vouchers.append(
                {
                    "type": kind,
                    "number": (field_values(fields, 2) or [None])[0],
                    "amount": line_amount(fields),
                    "party": object_name(party_key) if party_key else None,
                    "account": object_name(account_key) if account_key else None,
                    "description": (field_values(fields, description_field) or [None])[0],
                    "modified": datetime.datetime(1, 1, 1)
                    + datetime.timedelta(microseconds=int(timestamp) / 10),
                }
            )
    conn.close()
    return vouchers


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


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--backup", default=os.environ.get("MANAGER_BACKUP", DEFAULT_BACKUP))
    args = parser.parse_args()

    test_url = os.environ.get("TEST_DATABASE_URL")
    if not test_url:
        sys.exit("TEST_DATABASE_URL is required")

    vouchers = load_manager_vouchers(args.backup)
    by_key = collections.defaultdict(list)
    for voucher in vouchers:
        if voucher["number"] and voucher["amount"] is not None:
            key = (voucher["type"], str(voucher["number"]), round(float(voucher["amount"]), 2))
            by_key[key].append(voucher)

    rows = fetch(
        test_url,
        """
        select cd.id, cd.document_type, cd.document_number, cd.document_date,
               cd.amount, p.name_ar as party,
               count(l.id) as cash_lines,
               (array_agg(l.id))[1] as line_id,
               round(sum(abs(l.debit - l.credit)), 2) as cash_amount
          from cash_documents cd
          join journal_lines l on l.journal_id = cd.journal_id and l.account_code = '1100'
          left join parties p on p.id = cd.party_id
         group by cd.id, cd.document_type, cd.document_number, cd.document_date, cd.amount, p.name_ar
         order by cd.document_date
        """,
    )

    safe, skipped = [], []
    for row in rows:
        key = (row["document_type"], str(row["document_number"]), round(float(row["amount"]), 2))
        candidates = by_key.get(key, [])
        if len(candidates) != 1:
            skipped.append((row, "no unique Manager voucher"))
            continue
        voucher = candidates[0]
        code = ACCOUNT_TO_CODE.get(voucher["account"] or "")
        if not code:
            skipped.append((row, f"unknown Manager account {voucher['account']!r}"))
            continue
        if row["cash_lines"] != 1:
            skipped.append((row, f"compound cash side ({row['cash_lines']} lines)"))
            continue
        if abs(float(row["cash_amount"]) - float(row["amount"])) > 0.005:
            skipped.append((row, "cash line amount differs"))
            continue
        safe.append((row, voucher, code))

    print(f"manager vouchers: {len(vouchers)} | test docs on 1100: {len(rows)}")
    print(f"safe single-account moves: {len(safe)} | skipped: {len(skipped)}")
    for row, voucher, code in safe:
        print(
            f"  {row['document_type']:8} {row['document_number']:12} "
            f"{row['document_date']} {row['amount']:>10} -> {code} ({voucher['account']})"
        )
    for row, reason in skipped:
        print(f"  skip {row['document_type']:8} {row['document_number']:12} {row['amount']:>10} — {reason}")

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
            """select w.id, a.account_code from wallet_accounts w
                 join chart_of_accounts a on a.id = w.gl_account_id"""
        )
        wallets = {r["account_code"]: r["id"] for r in cur.fetchall()}
        cur.execute(
            """select b.id, a.account_code from bank_accounts b
                 join chart_of_accounts a on a.id = b.gl_account_id"""
        )
        banks = {r["account_code"]: r["id"] for r in cur.fetchall()}
        cur.execute("select id from cash_boxes where account_code = '111002'")
        cash_box = cur.fetchone()
        if not cash_box:
            raise RuntimeError("cash box 111002 is missing")

        cur.execute(
            """select round(sum(debit),2) d, round(sum(credit),2) c,
                      round(sum(case when account_code like '11%' then debit-credit else 0 end),2) cash_net
                 from journal_lines"""
        )
        before = cur.fetchone()

        line_updates, doc_updates = [], []
        for row, voucher, code in safe:
            line_updates.append((row["line_id"], code, account_id(code)))
            if code == "111002":
                doc_updates.append((row["id"], "cash", cash_box["id"], None, None))
            elif code in wallets:
                doc_updates.append((row["id"], "wallet", None, wallets[code], None))
            elif code in banks:
                doc_updates.append((row["id"], "bank", None, None, banks[code]))
            else:
                raise RuntimeError(f"no cash target for {code}")

        psycopg2.extras.execute_values(
            cur,
            """update journal_lines jl set account_code = v.code, account_id = v.aid::uuid
                 from (values %s) as v(id, code, aid)
                where jl.id = v.id::uuid and jl.account_code = '1100'""",
            line_updates,
            page_size=1000,
        )
        if cur.rowcount != len(line_updates):
            raise RuntimeError(f"expected {len(line_updates)} lines, updated {cur.rowcount}")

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
        if cur.rowcount != len(doc_updates):
            raise RuntimeError(f"expected {len(doc_updates)} documents, updated {cur.rowcount}")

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
