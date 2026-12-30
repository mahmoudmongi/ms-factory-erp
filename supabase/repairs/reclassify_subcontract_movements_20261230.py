#!/usr/bin/env python3
"""Reclassify imported subcontract movements from production_* to subcontract_*.

The 66 material issues and 28 finished receipts came from Manager as
production_issue/production_receipt, but every issue carries subcontract_job_id
and every receipt matches a subcontract_job_receipts row. This is a data
classification/link fix only: quantities, unit costs, stock value and journals
are unchanged. WIP journal posting remains a separate accounting step.
"""
import argparse
import os
import sys

import psycopg2
import psycopg2.extras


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
        cur.execute("select count(*) c, round(sum((quantity_in-quantity_out)*unit_cost),2) v from stock_movements")
        before = cur.fetchone()
        cur.execute("select count(*) c from journals")
        journals_before = cur.fetchone()["c"]

        cur.execute(
            """select id, movement_date, product_id, quantity_in, unit_cost
               from stock_movements
               where movement_type='production_receipt'
               order by movement_date, id"""
        )
        moves = cur.fetchall()
        cur.execute(
            """select r.id, r.subcontract_job_id, r.product_id, r.receipt_date,
                      r.received_quantity, r.unit_cost, sj.job_number
               from subcontract_job_receipts r
               join subcontract_jobs sj on sj.id=r.subcontract_job_id
               order by r.receipt_date, r.id"""
        )
        receipts = cur.fetchall()

        used = set()
        pairs = []
        for m in moves:
            candidates = [
                r for r in receipts
                if r["id"] not in used
                and r["product_id"] == m["product_id"]
                and abs(float(r["received_quantity"]) - float(m["quantity_in"])) < 0.0001
                and r["receipt_date"] == m["movement_date"].date()
            ]
            candidates.sort(key=lambda r: abs(float(r["unit_cost"]) - float(m["unit_cost"])))
            if not candidates or abs(float(candidates[0]["unit_cost"]) - float(m["unit_cost"])) >= 0.01:
                raise RuntimeError(f"no receipt match for movement {m['id']}")
            match = candidates[0]
            used.add(match["id"])
            pairs.append((m, match))

        if len(pairs) != 28 or len(used) != 28:
            raise RuntimeError(f"expected 28 receipt pairs, got {len(pairs)}")

        cur.execute("select count(*) c from stock_movements where movement_type='production_issue' and subcontract_job_id is not null")
        issues = cur.fetchone()["c"]
        if issues != 66:
            raise RuntimeError(f"expected 66 subcontract issues, got {issues}")

        print(f"reclassify {issues} production_issue -> subcontract_sent")
        for m, r in pairs:
            print(f"reclassify receipt {m['id']} -> subcontract_receipt | {r['job_number']} | {m['quantity_in']} @ {m['unit_cost']}")

        if not args.apply:
            print("dry run: no changes")
            conn.rollback()
            return

        cur.execute(
            """update stock_movements
               set movement_type='subcontract_sent'
               where movement_type='production_issue' and subcontract_job_id is not null"""
        )
        for m, r in pairs:
            cur.execute(
                """update stock_movements
                   set movement_type='subcontract_receipt',
                       subcontract_job_id=%s,
                       subcontract_job_receipt_id=%s
                   where id=%s""",
                (r["subcontract_job_id"], r["id"], m["id"]),
            )
            cur.execute(
                "update subcontract_job_receipts set stock_movement_id=%s where id=%s",
                (m["id"], r["id"]),
            )

        cur.execute("select count(*) c, round(sum((quantity_in-quantity_out)*unit_cost),2) v from stock_movements")
        after = cur.fetchone()
        cur.execute("select count(*) c from journals")
        journals_after = cur.fetchone()["c"]
        cur.execute("select count(*) c from journals j where round((select coalesce(sum(debit),0) from journal_lines where journal_id=j.id),2)<>round((select coalesce(sum(credit),0) from journal_lines where journal_id=j.id),2)")
        unbalanced = cur.fetchone()["c"]
        cur.execute("select count(*) c from stock_movements where movement_type in ('production_issue','production_receipt')")
        remaining = cur.fetchone()["c"]
        cur.execute("select count(*) c from subcontract_job_receipts where stock_movement_id is null")
        unlinked_receipts = cur.fetchone()["c"]

        if before != after:
            raise RuntimeError(f"stock changed: {before} -> {after}")
        if journals_before != journals_after:
            raise RuntimeError(f"journals changed: {journals_before} -> {journals_after}")
        if unbalanced:
            raise RuntimeError(f"{unbalanced} unbalanced journals")
        if remaining:
            raise RuntimeError(f"{remaining} production_* movements remain")
        if unlinked_receipts:
            raise RuntimeError(f"{unlinked_receipts} receipts still unlinked")

        conn.commit()
        print(f"applied: {issues} subcontract_sent, {len(pairs)} subcontract_receipt; stock {after}; journals {journals_after}; unbalanced 0")
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


if __name__ == "__main__":
    main()
