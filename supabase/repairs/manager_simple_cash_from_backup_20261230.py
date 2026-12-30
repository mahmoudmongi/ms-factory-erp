#!/usr/bin/env python3
"""Move the remaining simple vouchers to their Manager account by amount+party.

Some Test documents have a shifted document number (329/328/330/333) or a
discount (the 1100 line is smaller than the voucher amount). Matching on
amount + party + type recovers the Manager account without trusting the number.
Only single-account vouchers are touched; compound journal vouchers are skipped.
"""
import argparse
import collections
import os
import sqlite3
import struct
import sys
import uuid

import psycopg2
import psycopg2.extras

DEFAULT_BACKUP = "/tmp/manager_extract/MS-Factory (2026-12-30).manager"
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
                nested = parse_message(chunk, depth + 1) if depth < 8 else []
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


def amount(fields):
    total = 0
    found = False
    for value in field_values(fields, 11):
        if isinstance(value, list):
            for key in (18, 13, 14):
                for nested in field_values(value, key):
                    if isinstance(nested, list):
                        first = field_values(nested, 1)
                        if first and isinstance(first[0], int):
                            total += first[0]
                            found = True
    return total if found else None


def all_strings(fields):
    out = []
    for _, kind, value in fields:
        if kind == "str":
            out.append(value)
        elif kind == "msg":
            out += all_strings(value)
    return out


def load_manager_vouchers(path):
    conn = sqlite3.connect(path)
    cur = conn.cursor()
    names = conn.cursor()

    def object_name(key):
        if not key:
            return None
        names.execute("select Content from Objects where Key = ?", (key,))
        row = names.fetchone()
        if not row:
            return None
        strings = all_strings(parse_message(row[0]))
        return strings[0].strip() if strings else None

    vouchers = []
    for content_type, kind, party_field, account_field in (
        ("7662b887-c8d8-486e-98fd-f9dbcd41c6dc", "receipt", 4, 7),
        ("79f99d26-e43a-4ecb-a9c9-0774601a9b2e", "payment", 5, 7),
    ):
        rows = cur.execute(
            "select Content from Objects where ContentType = ?", (content_type,)
        ).fetchall()
        for (content,) in rows:
            fields = parse_message(content)
            vouchers.append(
                {
                    "type": kind,
                    "amount": amount(fields),
                    "party": object_name(pair_guid(fields, party_field)),
                    "account": object_name(pair_guid(fields, account_field)),
                }
            )
    conn.close()
    return vouchers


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
    by_amount_type = collections.defaultdict(list)
    for voucher in vouchers:
        if voucher["amount"] is not None:
            amount_key = (voucher["type"], round(float(voucher["amount"]), 2))
            by_key[amount_key + (voucher["party"],)].append(voucher)
            by_amount_type[amount_key].append(voucher)

    conn = psycopg2.connect(test_url)
    conn.autocommit = False
    cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
    cur.execute("set statement_timeout='300s'")
    try:
        cur.execute(
            """
            select cd.id, cd.document_type, cd.document_number, cd.document_date,
                   cd.amount, p.name_ar as party,
                   (select json_agg(json_build_object('id', l.id, 'amount', abs(l.debit-l.credit))
                                    order by l.id)
                      from journal_lines l
                     where l.journal_id = cd.journal_id and l.account_code = '1100') as lines
              from cash_documents cd
              left join parties p on p.id = cd.party_id
             where exists (select 1 from journal_lines l
                            where l.journal_id = cd.journal_id and l.account_code = '1100')
             order by cd.document_date
            """
        )
        docs = cur.fetchall()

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
        matched = 0
        skipped = []
        for doc in docs:
            amount_key = (doc["document_type"], round(float(doc["amount"]), 2))
            candidates = by_key.get(amount_key + (doc["party"],), [])
            if not candidates:
                candidates = by_amount_type.get(amount_key, [])
            accounts = {c["account"] for c in candidates if c["account"] in ACCOUNT_TO_CODE}
            if not candidates or not accounts:
                skipped.append((doc, "no unique Manager account"))
                continue
            if len(accounts) != 1:
                skipped.append((doc, f"multiple Manager accounts {sorted(accounts)}"))
                continue
            code = ACCOUNT_TO_CODE[next(iter(accounts))]
            for line in doc["lines"]:
                updates.append((line["id"], code, account_id(code)))
            matched += 1

        print(f"manager vouchers: {len(vouchers)} | docs on 1100: {len(docs)}")
        print(f"matched docs: {matched} | lines to move: {len(updates)} | skipped: {len(skipped)}")
        for doc, reason in skipped:
            print(f"  skip {doc['document_type']:8} {doc['document_number']:12} {doc['amount']:>10} — {reason}")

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
