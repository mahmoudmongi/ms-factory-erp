#!/usr/bin/env python3
"""Complete the Manager document/accounting links on Test without creating entries.

1. Link the 45 posted documents that still have no journal to their existing
   Manager journal, matched by date + party + document type + amount
   (purchase/sales invoices use the 1200/2100 line; sales returns use the 1300
   cost line, which equals the return document total).
2. Link stock movements to the documents/journals that already exist:
   - 11 sales returns -> return document + credit-note journal;
   - 4 sales issues of invoice 47 -> its journal;
   - 2 purchase receipts of invoices 9/12 -> their journals;
   - 11 sales issues on the exact invoice dates -> invoice + journal.
3. Leave the 7 sales issues with no matching invoice, the 58 expense/capital/loan
   vouchers with no party, and the subcontractor payments with no job-cost
   allocation table; they are reported, not guessed.

Dry run by default; --apply commits only after every invariant passes.
"""
import argparse
import os
import sys
from collections import defaultdict

import psycopg2
import psycopg2.extras

READ_ONLY = "set default_transaction_read_only=on"

SALES_ISSUE_DATE_TO_INVOICE = {
    "2025-05-27": "39",
    "2025-05-28": "42",
    "2025-05-31": "44",
    "2025-06-02": "43",
    "2025-06-03": "45",
    "2025-08-30": "60",
}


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


def prefix_ok(document_type, journal_number):
    number = journal_number or ""
    prefixes = {
        "sales_invoice": ("MGR-SI-", "SI-JV-"),
        "purchase_invoice": ("MGR-PI-", "PI-JV-"),
        "sales_return": ("MGR-CN-", "CN-JV-"),
        "purchase_return": ("MGR-DN-", "DN-JV-"),
    }
    return number.startswith(prefixes.get(document_type, ("",)))


def load_documents(url):
    return fetch(
        url,
        """
        select d.id, d.document_type, d.document_number, d.document_date, d.party_id,
               p.name_ar as party,
               coalesce((select sum(l.quantity * l.unit_price) from document_lines l
                          where l.document_id = d.id), 0) as total,
               d.journal_id
          from documents d
          left join parties p on p.id = d.party_id
         order by d.document_date, d.document_type, d.document_number
        """,
    )


def load_journals(url):
    rows = fetch(
        url,
        """
        select j.id, j.journal_number, j.journal_date,
               round(sum(case when l.account_code in ('1200','2100')
                              then abs(l.debit - l.credit) else 0 end), 2) as ap_ar,
               round(sum(case when l.account_code = '1300'
                              then l.debit else 0 end), 2) as cost,
               array_remove(array_agg(distinct l.party_id), null) as parties
          from journals j
          join journal_lines l on l.journal_id = j.id
         group by j.id, j.journal_number, j.journal_date
        """,
    )
    return {row["id"]: row for row in rows}


def match_documents(docs, journals):
    linked = {d["journal_id"] for d in docs if d["journal_id"]}
    matches = []
    for doc in docs:
        if doc["journal_id"] or doc["document_type"] not in (
            "sales_invoice",
            "purchase_invoice",
            "sales_return",
            "purchase_return",
        ):
            continue

        def candidates(day):
            out = []
            for journal in journals.values():
                if journal["id"] in linked or journal["journal_date"] != day:
                    continue
                if doc["party_id"] not in journal["parties"]:
                    continue
                if not prefix_ok(doc["document_type"], journal["journal_number"]):
                    continue
                total = float(doc["total"])
                amount = (
                    float(journal["cost"])
                    if doc["document_type"] == "sales_return"
                    else float(journal["ap_ar"])
                )
                if total > 0.005 and abs(amount - total) > 0.06:
                    continue
                out.append(journal)
            return out

        found = candidates(doc["document_date"])
        if not found and float(doc["total"]) < 0.005:
            for delta in (-1, 1):
                day = doc["document_date"].fromordinal(
                    doc["document_date"].toordinal() + delta
                )
                found = candidates(day)
                if found:
                    break
        if len(found) == 1:
            matches.append((doc, found[0]))
            linked.add(found[0]["id"])
        else:
            raise RuntimeError(
                f"{doc['document_type']} {doc['document_number']} matched {len(found)} journals"
            )
    return matches


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()

    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        sys.exit("TEST_DATABASE_URL is required")

    docs = load_documents(url)
    journals = load_journals(url)
    doc_matches = match_documents(docs, journals)
    doc_by_id = {d["id"]: d for d in docs}
    journal_by_doc = {doc["id"]: journal["id"] for doc, journal in doc_matches}
    # Documents already linked keep their journal.
    for doc in docs:
        if doc["journal_id"]:
            journal_by_doc[doc["id"]] = doc["journal_id"]

    print(f"documents to link: {len(doc_matches)}")
    for doc, journal in doc_matches:
        print(
            f"  {doc['document_type']:16} {doc['document_number']:10} "
            f"{doc['document_date']} -> {journal['journal_number']}"
        )

    # Return documents by (date, product, quantity) for the stock movements.
    return_lines = fetch(
        url,
        """
        select d.id as document_id, d.document_number, d.document_date,
               l.product_id, l.quantity
          from documents d
          join document_lines l on l.document_id = d.id
         where d.document_type = 'sales_return'
        """,
    )
    return_index = defaultdict(list)
    for line in return_lines:
        return_index[
            (line["document_date"], line["product_id"], float(line["quantity"]))
        ].append(line)

    return_moves = fetch(
        url,
        """
        select id, movement_date::date as day, product_id, quantity_in
          from stock_movements
         where movement_type = 'sales_return' and journal_id is null
        """,
    )
    return_links = []
    for move in return_moves:
        key = (move["day"], move["product_id"], float(move["quantity_in"]))
        candidates = return_index.get(key, [])
        if len(candidates) != 1:
            raise RuntimeError(f"sales return movement {move['id']} has {len(candidates)} docs")
        line = candidates[0]
        journal_id = journal_by_doc.get(line["document_id"])
        if not journal_id:
            raise RuntimeError(f"return document {line['document_number']} has no journal")
        return_links.append((move["id"], line["document_id"], journal_id))

    # Exact stock-movement links.
    exact_moves = fetch(
        url,
        """
        select s.id, s.source_document_id, d.document_number, d.journal_id
          from stock_movements s
          join documents d on d.id = s.source_document_id
         where s.journal_id is null
           and ((s.movement_type = 'purchase_receipt'
                 and d.document_type = 'purchase_invoice'
                 and d.document_number in ('9','12'))
             or (s.movement_type = 'sales_issue'
                 and d.document_type = 'sales_invoice'
                 and d.document_number = '47'))
        """,
    )
    exact_links = []
    for move in exact_moves:
        journal_id = journal_by_doc.get(move["source_document_id"]) or move["journal_id"]
        if not journal_id:
            raise RuntimeError(f"movement {move['id']} source doc has no journal")
        exact_links.append((move["id"], journal_id))

    # Sales issues on the exact invoice date: link to that invoice and journal.
    sales_issue_moves = fetch(
        url,
        """
        select id, movement_date::date as day
          from stock_movements
         where movement_type = 'sales_issue'
           and source_document_id is null
           and journal_id is null
        """,
    )
    shirt_links = []
    left_shirt = []
    for move in sales_issue_moves:
        number = SALES_ISSUE_DATE_TO_INVOICE.get(str(move["day"]))
        if not number:
            left_shirt.append(move["id"])
            continue
        invoice = next(
            (
                d
                for d in docs
                if d["document_type"] == "sales_invoice" and d["document_number"] == number
            ),
            None,
        )
        journal_id = journal_by_doc.get(invoice["id"]) if invoice else None
        if not invoice or not journal_id:
            raise RuntimeError(f"invoice {number} is missing or has no journal")
        shirt_links.append((move["id"], invoice["id"], journal_id))

    print(f"sales return movement links: {len(return_links)}")
    print(f"exact stock movement journal links: {len(exact_links)}")
    print(f"sales issue invoice links: {len(shirt_links)} (left {len(left_shirt)})")

    # A few imported invoices point at a cash voucher journal instead of their
    # invoice journal. The invoice table owns the correct journal.
    invoice_journal_fixes = fetch(
        url,
        """
        select d.id, d.document_type, d.document_number, d.journal_id as old_journal,
               coalesce(si.journal_id, pi.journal_id) as journal_id
          from documents d
          left join sales_invoices si on si.document_id = d.id
          left join purchase_invoices pi on pi.document_id = d.id
         where (si.journal_id is not null and d.journal_id is distinct from si.journal_id)
            or (pi.journal_id is not null and d.journal_id is distinct from pi.journal_id)
        """,
    )
    print(f"invoice journal corrections: {len(invoice_journal_fixes)}")
    for row in invoice_journal_fixes:
        print(
            f"  {row['document_type']:16} {row['document_number']:10} "
            f"{row['old_journal']} -> {row['journal_id']}"
        )

    conn = psycopg2.connect(url)
    conn.autocommit = False
    cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
    cur.execute("set statement_timeout='300s'")

    cur.execute("select count(*) as c from documents")
    docs_before = cur.fetchone()["c"]
    cur.execute(
        """select round(sum(debit),2) d, round(sum(credit),2) c,
                  round(sum(case when account_code like '13%' then debit-credit else 0 end),2) stock_net
             from journal_lines"""
    )
    journal_before = cur.fetchone()
    cur.execute(
        """select round(sum(quantity_in-quantity_out),2) q,
                  round(sum((quantity_in-quantity_out)*unit_cost),2) v
             from stock_movements"""
    )
    stock_before = cur.fetchone()

    try:
        if doc_matches:
            psycopg2.extras.execute_values(
                cur,
                """update documents d set journal_id = v.jid::uuid
                     from (values %s) as v(id, jid) where d.id = v.id::uuid""",
                [(doc["id"], journal["id"]) for doc, journal in doc_matches],
                page_size=1000,
            )
            if cur.rowcount != len(doc_matches):
                raise RuntimeError(f"linked {cur.rowcount}/{len(doc_matches)} documents")

        if return_links:
            psycopg2.extras.execute_values(
                cur,
                """update stock_movements s
                      set source_document_id = v.doc::uuid, journal_id = v.jid::uuid
                     from (values %s) as v(id, doc, jid) where s.id = v.id::uuid""",
                return_links,
                page_size=1000,
            )
            if cur.rowcount != len(return_links):
                raise RuntimeError(f"linked {cur.rowcount}/{len(return_links)} return movements")

        if exact_links:
            psycopg2.extras.execute_values(
                cur,
                """update stock_movements s set journal_id = v.jid::uuid
                     from (values %s) as v(id, jid) where s.id = v.id::uuid""",
                exact_links,
                page_size=1000,
            )
            if cur.rowcount != len(exact_links):
                raise RuntimeError(f"linked {cur.rowcount}/{len(exact_links)} exact movements")

        if shirt_links:
            psycopg2.extras.execute_values(
                cur,
                """update stock_movements s
                      set source_document_id = v.doc::uuid, journal_id = v.jid::uuid
                     from (values %s) as v(id, doc, jid) where s.id = v.id::uuid""",
                shirt_links,
                page_size=1000,
            )
            if cur.rowcount != len(shirt_links):
                raise RuntimeError(f"linked {cur.rowcount}/{len(shirt_links)} sales issues")

        if invoice_journal_fixes:
            psycopg2.extras.execute_values(
                cur,
                """update documents d set journal_id = v.jid::uuid
                     from (values %s) as v(id, jid) where d.id = v.id::uuid""",
                [(row["id"], row["journal_id"]) for row in invoice_journal_fixes],
                page_size=1000,
            )
            if cur.rowcount != len(invoice_journal_fixes):
                raise RuntimeError(f"fixed {cur.rowcount}/{len(invoice_journal_fixes)} invoices")

        # Invariants.
        cur.execute("select count(*) as c from documents")
        docs_after = cur.fetchone()["c"]
        cur.execute(
            """select count(*) as c from documents d
                 where d.status = 'posted' and d.journal_id is null"""
        )
        posted_without_journal = cur.fetchone()["c"]
        cur.execute(
            """select count(*) as c from documents d
                 join sales_invoices si on si.document_id = d.id
                where d.journal_id is distinct from si.journal_id"""
        )
        sales_invoice_mismatch = cur.fetchone()["c"]
        cur.execute(
            """select count(*) as c from documents d
                 join purchase_invoices pi on pi.document_id = d.id
                where d.journal_id is distinct from pi.journal_id"""
        )
        purchase_invoice_mismatch = cur.fetchone()["c"]
        cur.execute(
            """select round(sum(debit),2) d, round(sum(credit),2) c,
                      round(sum(case when account_code like '13%' then debit-credit else 0 end),2) stock_net
                 from journal_lines"""
        )
        journal_after = cur.fetchone()
        cur.execute(
            """select round(sum(quantity_in-quantity_out),2) q,
                      round(sum((quantity_in-quantity_out)*unit_cost),2) v
                 from stock_movements"""
        )
        stock_after = cur.fetchone()
        cur.execute(
            """select movement_type, count(*) c,
                      count(*) filter (where source_document_id is null) nodoc,
                      count(*) filter (where journal_id is null) nojournal
                 from stock_movements group by 1 order by 1"""
        )
        movement_state = cur.fetchall()

        print("posted documents without journal:", posted_without_journal)
        print("sales invoice journal mismatches:", sales_invoice_mismatch)
        print("purchase invoice journal mismatches:", purchase_invoice_mismatch)
        print("journal totals before/after:", dict(journal_before), dict(journal_after))
        print("stock totals before/after:", dict(stock_before), dict(stock_after))
        print("movement state:", [dict(row) for row in movement_state])

        ok = (
            docs_after == docs_before
            and posted_without_journal == 0
            and sales_invoice_mismatch == 0
            and purchase_invoice_mismatch == 0
            and abs(float(journal_after["d"]) - float(journal_before["d"])) < 0.005
            and abs(float(journal_after["c"]) - float(journal_before["c"])) < 0.005
            and abs(float(journal_after["stock_net"]) - float(journal_before["stock_net"])) < 0.005
            and abs(float(stock_after["q"]) - float(stock_before["q"])) < 0.005
            and abs(float(stock_after["v"]) - float(stock_before["v"])) < 0.005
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
