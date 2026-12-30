#!/usr/bin/env python3
"""Compare Manager's Receipts & Payments report dates with Test cash documents.

The report has two sections (receipts and payments). Match by type + reference
+ amount first; for discounted vouchers the report amount is the net cash line,
so fall back to type + reference when that reference is unique. Read-only.
"""
import datetime
import os
import re
import sys

import openpyxl
import psycopg2
import psycopg2.extras

DEFAULT_REPORT = "manager_exports/receipts_payments.xlsx"


def amount(value):
    if isinstance(value, (int, float)):
        return float(value)
    match = re.search(r"([\d,]+(?:\.\d+)?)", str(value).replace("٫", "."))
    return float(match.group(1).replace(",", "")) if match else None


def load_report(path):
    book = openpyxl.load_workbook(path, read_only=True, data_only=True)
    rows = list(book.active.iter_rows(values_only=True))
    section = None
    out = []
    for row in rows:
        if row and row[0] == "التاريخ":
            section = "receipt" if row[2] == "جهة الدفع" else "payment"
            continue
        if not isinstance(row[0], (datetime.date, datetime.datetime)):
            continue
        if section == "receipt":
            out.append(
                {
                    "type": "receipt",
                    "date": row[0].date(),
                    "ref": str(row[1]) if row[1] is not None else None,
                    "party": row[2],
                    "cash": row[3],
                    "amount": amount(row[6]),
                }
            )
        elif section == "payment":
            out.append(
                {
                    "type": "payment",
                    "date": row[0].date(),
                    "ref": str(row[1]) if row[1] is not None else None,
                    "party": row[4],
                    "cash": row[2],
                    "amount": amount(row[6]),
                }
            )
    return out


def main():
    path = sys.argv[1] if len(sys.argv) > 1 else DEFAULT_REPORT
    test_url = os.environ.get("TEST_DATABASE_URL")
    if not test_url:
        sys.exit("TEST_DATABASE_URL is required")

    report = load_report(path)
    conn = psycopg2.connect(test_url)
    conn.autocommit = True
    cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
    cur.execute("set default_transaction_read_only=on")
    cur.execute("select document_type, document_number, document_date, amount from cash_documents")
    docs = cur.fetchall()

    by_amount = {}
    by_ref = {}
    for doc in docs:
        key = (doc["document_type"], str(doc["document_number"]), round(float(doc["amount"]), 2))
        by_amount.setdefault(key, []).append(doc)
        by_ref.setdefault((doc["document_type"], str(doc["document_number"])), []).append(doc)

    exact = different = missing = ambiguous = 0
    diffs = []
    misses = []
    for row in report:
        key = (row["type"], row["ref"], round(float(row["amount"]), 2))
        candidates = by_amount.get(key, [])
        if len(candidates) != 1:
            candidates = by_ref.get((row["type"], row["ref"]), [])
            if len(candidates) > 1:
                candidates = []
        if len(candidates) != 1:
            if candidates:
                ambiguous += 1
            else:
                missing += 1
                misses.append(row)
            continue
        delta = (candidates[0]["document_date"] - row["date"]).days
        if delta == 0:
            exact += 1
        else:
            different += 1
            diffs.append((row, candidates[0], delta))

    print(f"report rows: {len(report)} | exact date: {exact} | different: {different} | missing: {missing} | ambiguous: {ambiguous}")
    for row, doc, delta in diffs[:50]:
        print(f"  diff {row['type']} {row['ref']} report={row['date']} test={doc['document_date']} days={delta}")
    for row in misses[:20]:
        print(f"  missing {row['type']} {row['ref']} {row['amount']} {row['date']}")


if __name__ == "__main__":
    main()
