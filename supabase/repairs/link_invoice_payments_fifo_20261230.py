#!/usr/bin/env python3
"""Link unallocated customer/supplier vouchers to open invoices.

Pass 1 matches an open invoice exactly. Pass 2 allocates oldest-first (FIFO)
for trade vouchers, skipping notes that clearly describe capital, loans,
expenses or asset purchases. Allocations are subledger links only: no journal,
party balance or stock value is changed. Dry run by default; --apply validates
voucher and invoice caps before committing.
"""
import argparse
import json
import os
import sys
from collections import defaultdict
from decimal import Decimal

import psycopg2
import psycopg2.extras

ORG = "23de778d-b852-42d5-9403-da2b56849425"
EXCLUDE = [
    "رأس مال", "رأس المال", "حصة", "قرض", "سلف", "مصروف", "بنزين", "سفر",
    "شحن", "تبرع", "عمولة", "ماكينة", "قسط", "ايجار", "إيجار", "كهرباء",
    "مياه", "مرتب", "راتب", "اميرة", "لبس", "هدية", "صدقة", "تكت", "كارت",
    "اكياس", "أكياس", "تكتب", "عطار", "بابا", "بادج", "غانم", "علامة",
    "فودافون", "الرحمة", "سامح", "سعد الجندي",
]
EPS = Decimal("0.01")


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
            """with n as (select * from private.document_net_amounts(%s,null))
               select d.id, d.party_id, d.document_type, d.document_number,
                      d.document_date, n.amount
               from documents d join n on n.document_id=d.id
               where d.organization_id=%s and d.status='posted'
                 and d.document_type in ('sales_invoice','purchase_invoice')
                 and d.party_id is not null""",
            (ORG, ORG),
        )
        invoices = []
        for r in cur.fetchall():
            r["amount"] = Decimal(str(r["amount"]))
            invoices.append(r)
        cur.execute(
            "select invoice_document_id, sum(allocated_amount) alloc from cash_document_allocations group by 1"
        )
        allocated = {r["invoice_document_id"]: Decimal(str(r["alloc"])) for r in cur.fetchall()}
        for inv in invoices:
            inv["open"] = inv["amount"] - allocated.get(inv["id"], Decimal("0"))

        cur.execute(
            """select cd.id, cd.party_id, cd.document_type, cd.document_number,
                      cd.document_date, cd.amount, coalesce(cd.notes,'') notes,
                      coalesce((select sum(a.allocated_amount) from cash_document_allocations a
                                where a.cash_document_id=cd.id),0) alloc
               from cash_documents cd
               where cd.organization_id=%s and cd.status='posted'
                 and cd.document_type in ('receipt','payment') and cd.party_id is not null
               order by cd.document_date, cd.document_number""",
            (ORG,),
        )
        vouchers = []
        for r in cur.fetchall():
            r["amount"] = Decimal(str(r["amount"]))
            r["alloc"] = Decimal(str(r["alloc"]))
            r["remaining"] = r["amount"] - r["alloc"]
            if r["remaining"] > EPS:
                vouchers.append(r)

        by_party_type = defaultdict(list)
        for inv in invoices:
            if inv["open"] > EPS:
                by_party_type[(inv["party_id"], inv["document_type"])].append(inv)
        for key in by_party_type:
            by_party_type[key].sort(key=lambda x: (x["document_date"], x["document_number"]))

        used_invoice = defaultdict(lambda: Decimal("0"))
        proposals = []

        # Pass 1: exact open amount.
        for v in vouchers:
            target = "purchase_invoice" if v["document_type"] == "payment" else "sales_invoice"
            candidates = []
            for inv in by_party_type.get((v["party_id"], target), []):
                open_now = inv["open"] - used_invoice[inv["id"]]
                if inv["document_date"] <= v["document_date"] and abs(open_now - v["remaining"]) <= EPS:
                    candidates.append((abs((v["document_date"] - inv["document_date"]).days), inv, open_now))
            if candidates:
                candidates.sort(key=lambda x: (x[0], x[1]["document_number"]))
                _, inv, open_now = candidates[0]
                proposals.append((v, inv, min(v["remaining"], open_now), "exact"))
                used_invoice[inv["id"]] += min(v["remaining"], open_now)

        exact_ids = {(p[0]["id"], p[1]["id"]) for p in proposals}

        # Pass 2: FIFO for remaining trade vouchers.
        for v in vouchers:
            if any((v["id"], p[1]["id"]) in exact_ids for p in proposals if p[0]["id"] == v["id"]):
                continue
            target = "purchase_invoice" if v["document_type"] == "payment" else "sales_invoice"
            candidates = by_party_type.get((v["party_id"], target), [])
            if not candidates:
                continue
            if any(word in v["notes"] for word in EXCLUDE):
                continue
            remaining = v["remaining"]
            for inv in candidates:
                if inv["document_date"] > v["document_date"]:
                    continue
                open_now = inv["open"] - used_invoice[inv["id"]]
                if open_now <= EPS:
                    continue
                amount = min(remaining, open_now)
                proposals.append((v, inv, amount, "fifo"))
                used_invoice[inv["id"]] += amount
                remaining -= amount
                if remaining <= EPS:
                    break

        # Validate caps.
        voucher_total = defaultdict(lambda: Decimal("0"))
        invoice_total = defaultdict(lambda: Decimal("0"))
        for v, inv, amount, mode in proposals:
            voucher_total[v["id"]] += amount
            invoice_total[inv["id"]] += amount
        for v in vouchers:
            if v["alloc"] + voucher_total[v["id"]] > v["amount"] + EPS:
                raise RuntimeError(f"voucher over-allocated: {v['document_number']}")
        for inv in invoices:
            if allocated.get(inv["id"], Decimal("0")) + invoice_total[inv["id"]] > inv["amount"] + EPS:
                raise RuntimeError(f"invoice over-allocated: {inv['document_number']}")

        print(f"vouchers with remaining: {len(vouchers)}; proposals: {len(proposals)}")
        for v, inv, amount, mode in proposals:
            print(
                f"{mode:5} {v['document_type']} {v['document_number']} {v['document_date']} "
                f"{amount:>10.2f} -> {inv['document_number']} {inv['document_date']}"
            )
        print(f"total proposed {sum(p[2] for p in proposals):.2f}")

        if not args.apply:
            print("dry run: no changes")
            conn.rollback()
            return

        inserted = []
        for v, inv, amount, mode in proposals:
            cur.execute(
                """insert into cash_document_allocations(id, cash_document_id, invoice_document_id, allocated_amount)
                   values(gen_random_uuid(),%s,%s,%s) returning id""",
                (v["id"], inv["id"], amount),
            )
            inserted.append(str(cur.fetchone()["id"]))

        cur.execute("select count(*) c, round(sum(allocated_amount),2) total from cash_document_allocations")
        after = dict(cur.fetchone())
        cur.execute("select count(*) c from journals")
        journals_after = cur.fetchone()["c"]
        if journals_after != 1051:
            raise RuntimeError(f"journal count changed to {journals_after}")

        with open("/tmp/invoice_payment_links_20261230.json", "w") as fh:
            json.dump(inserted, fh)
        conn.commit()
        print(f"inserted {len(inserted)} allocations; after {after}; journals {journals_after}")
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


if __name__ == "__main__":
    main()
