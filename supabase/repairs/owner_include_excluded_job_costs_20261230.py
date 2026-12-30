#!/usr/bin/env python3
"""Add the owner-approved excluded invoice components to their job costs.

The purchase invoices already carry the accounting entry, so these rows are
cost-allocation only: they must stay with journal_id = NULL and must not create
a second 1310/2210 accrual. The insert therefore runs with user triggers
bypassed, matching the 42 imported rows that already have journal_id = NULL.
Dry run by default; --apply verifies that journal and stock totals are unchanged.
"""
import argparse
import os
import sys

import psycopg2
import psycopg2.extras

TARGETS = [
    ("SPO-25-1104", "other", "شريط تومي — فاتورة 96", 1280.00, "2026-10-27"),
    ("SPO-26-1118", "overhead", "نثريات إنتاج — فاتورة 126", 1560.00, "2026-11-20"),
    ("SPO-26-1118", "freight", "شحن — فاتورة 126", 225.00, "2026-11-20"),
    ("SPO-23-0506", "freight", "شحن — فاتورة 81", 100.00, "2026-05-20"),
    ("SPO-25-1104", "overhead", "نثريات إنتاج — فرق تكلفة التصنيع", 2625.02, "2026-11-04"),
    ("SPO-27-1126", "overhead", "نثريات إنتاج — فرق تكلفة التصنيع", 844.96, "2026-11-26"),
]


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
        cur.execute("select id, job_number, branch_id, organization_id from subcontract_jobs where job_number = any(%s)", ([t[0] for t in TARGETS],))
        jobs = {r["job_number"]: r for r in cur.fetchall()}
        missing = [t[0] for t in TARGETS if t[0] not in jobs]
        if missing:
            raise RuntimeError(f"missing jobs: {missing}")

        cur.execute("select count(*) c from journals")
        journals_before = cur.fetchone()["c"]
        cur.execute("select round(sum(amount),2) total from subcontract_job_costs")
        cost_before = cur.fetchone()["total"]
        cur.execute("select round(sum(debit),2) d, round(sum(credit),2) c from journal_lines")
        totals_before = cur.fetchone()
        cur.execute("select round(sum(quantity_in-quantity_out),4) q, round(sum((quantity_in-quantity_out)*unit_cost),2) v from stock_movements")
        stock_before = cur.fetchone()

        rows = []
        for job_number, cost_type, description, amount, cost_date in TARGETS:
            job = jobs[job_number]
            cur.execute(
                """select id from subcontract_job_costs
                    where subcontract_job_id=%s and description=%s and amount=%s""",
                (job["id"], description, amount),
            )
            if cur.fetchone():
                print(f"exists, skip: {job_number} | {description} | {amount:.2f}")
                continue
            rows.append((job, cost_type, description, amount, cost_date))
            print(f"add: {job_number} | {cost_type} | {description} | {amount:.2f} | {cost_date}")

        if not args.apply:
            print("dry run: no changes")
            conn.rollback()
            return

        if rows:
            # The invoice is already posted; do not let the cost trigger post a
            # second 1310/2210 journal. Existing imported cost rows use the same
            # journal_id = NULL shape.
            cur.execute("set local session_replication_role = replica")
            for job, cost_type, description, amount, cost_date in rows:
                cur.execute(
                    """insert into subcontract_job_costs(
                           subcontract_job_id, cost_type, description, amount,
                           currency_code, exchange_rate, cost_date, created_by,
                           branch_id, journal_id)
                       values(%s,%s,%s,%s,'EGP',1,%s,null,%s,null)""",
                    (job["id"], cost_type, description, amount, cost_date, job["branch_id"]),
                )
            cur.execute("set local session_replication_role = origin")

        cur.execute("select count(*) c from journals")
        journals_after = cur.fetchone()["c"]
        cur.execute("select round(sum(amount),2) total from subcontract_job_costs")
        cost_after = cur.fetchone()["total"]
        cur.execute("select round(sum(debit),2) d, round(sum(credit),2) c from journal_lines")
        totals_after = cur.fetchone()
        cur.execute("select round(sum(quantity_in-quantity_out),4) q, round(sum((quantity_in-quantity_out)*unit_cost),2) v from stock_movements")
        stock_after = cur.fetchone()
        cur.execute("select count(*) c from journals j where round((select coalesce(sum(debit),0) from journal_lines where journal_id=j.id),2)<>round((select coalesce(sum(credit),0) from journal_lines where journal_id=j.id),2)")
        unbalanced = cur.fetchone()["c"]

        if journals_after != journals_before:
            raise RuntimeError(f"journals changed: {journals_before} -> {journals_after}")
        if totals_after != totals_before:
            raise RuntimeError(f"journal totals changed: {totals_before} -> {totals_after}")
        if stock_after != stock_before:
            raise RuntimeError(f"stock changed: {stock_before} -> {stock_after}")
        if unbalanced:
            raise RuntimeError(f"{unbalanced} unbalanced journals")
        if round(float(cost_after) - float(cost_before), 2) != round(sum(r[3] for r in rows), 2):
            raise RuntimeError(f"cost delta mismatch: {cost_before} -> {cost_after}")

        conn.commit()
        print(f"applied {len(rows)} rows; job costs {cost_before} -> {cost_after}; journals {journals_after}; unbalanced {unbalanced}")
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


if __name__ == "__main__":
    main()
