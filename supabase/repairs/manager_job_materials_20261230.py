#!/usr/bin/env python3
"""Rebuild Test subcontract_job_materials from the per-order detail held in Production.

The earlier Manager import on Production already carries the real per-order material
lines (66 rows across 27 jobs). Test's 66 production_issue movements carry the same
items but were linked to the wrong jobs when several jobs shared one issue date.
This script maps Production materials -> Test jobs (by MGR-PO-N / SPO-N-MMDD) ->
Test issue movements (exact product name + qty + date, then unique qty + date),
inserts the material rows and re-links the movements.

Dry run by default; --apply commits only if every invariant passes.
"""
import argparse
import os
import re
import sys
from collections import defaultdict

import psycopg2
import psycopg2.extras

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


def job_number_n(value):
    match = re.match(r"MGR-PO-(\d+)$", value)
    return int(match.group(1)) if match else None


def test_job_parts(value):
    match = re.match(r"SPO-(\d+)-(\d{2})(\d{2})$", value)
    return (int(match.group(1)), int(match.group(2)), int(match.group(3))) if match else None


def build_mapping(prod_url, test_url):
    prod = fetch(
        prod_url,
        """
        select j.job_number as job_number, p.name_ar as product_name, p.base_unit as base_unit,
               m.planned_quantity as quantity, m.unit_code as unit_code, m.unit_cost as unit_cost
          from subcontract_job_materials m
          join subcontract_jobs j on j.id = m.subcontract_job_id
          join products p on p.id = m.material_product_id
         order by j.job_number, p.name_ar
        """,
    )
    jobs = fetch(test_url, "select id, job_number from subcontract_jobs")
    movements = fetch(
        test_url,
        """
        select m.id, m.movement_date, m.product_id, p.name_ar as product_name,
               p.base_unit as base_unit, m.quantity_out, m.unit_cost, m.variant_id,
               j.job_number as current_job_number
          from stock_movements m
          join products p on p.id = m.product_id
          left join subcontract_jobs j on j.id = m.subcontract_job_id
         where m.movement_type = 'production_issue'
         order by m.movement_date, p.name_ar
        """,
    )

    jobs_by_n = {}
    for job in jobs:
        parts = test_job_parts(job["job_number"])
        if parts:
            jobs_by_n[parts[0]] = (job, parts)

    used = set()
    assigned = {}

    def candidates(material, month, day):
        return [
            movement
            for movement in movements
            if movement["id"] not in used
            and abs(float(movement["quantity_out"]) - float(material["quantity"])) < 1e-9
            and (movement["movement_date"].month, movement["movement_date"].day) == (month, day)
        ]

    # Pass 1: exact product name, quantity and issue date.
    for index, material in enumerate(prod):
        job_n = job_number_n(material["job_number"])
        if job_n not in jobs_by_n:
            continue
        _, (_, month, day) = jobs_by_n[job_n]
        exact = [
            movement
            for movement in candidates(material, month, day)
            if movement["product_name"].strip() == material["product_name"].strip()
        ]
        if len(exact) == 1:
            used.add(exact[0]["id"])
            assigned[index] = exact[0]

    # Pass 2: remaining rows are name variants; accept only an unambiguous qty/date match.
    for index, material in enumerate(prod):
        if index in assigned:
            continue
        job_n = job_number_n(material["job_number"])
        if job_n not in jobs_by_n:
            continue
        _, (_, month, day) = jobs_by_n[job_n]
        remaining = candidates(material, month, day)
        if len(remaining) == 1:
            used.add(remaining[0]["id"])
            assigned[index] = remaining[0]

    return prod, jobs_by_n, movements, assigned


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()

    prod_url = os.environ.get("PRODUCTION_DATABASE_URL")
    test_url = os.environ.get("TEST_DATABASE_URL")
    if not prod_url or not test_url:
        sys.exit("PRODUCTION_DATABASE_URL and TEST_DATABASE_URL are required")

    prod, jobs_by_n, movements, assigned = build_mapping(prod_url, test_url)
    print(f"production material rows: {len(prod)}")
    print(f"test issue movements: {len(movements)}")
    print(f"mapped: {len(assigned)}")

    if len(assigned) != len(prod) or len(assigned) != len(movements):
        missing = [i for i in range(len(prod)) if i not in assigned]
        print("UNMAPPED production rows:", [(prod[i]["job_number"], prod[i]["product_name"]) for i in missing])
        print("UNUSED movements:", [m["current_job_number"] for m in movements if m["id"] not in {x["id"] for x in assigned.values()}])
        sys.exit("mapping is incomplete; refusing to write")

    conn = psycopg2.connect(test_url)
    conn.autocommit = False
    cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
    cur.execute("set statement_timeout='300s'")
    cur.execute("select count(*) as c from subcontract_job_materials")
    if cur.fetchone()["c"] != 0:
        conn.rollback()
        sys.exit("subcontract_job_materials is not empty; refusing to duplicate")

    cur.execute(
        """select round(sum(quantity_in-quantity_out),2) as qty,
                  round(sum((quantity_in-quantity_out)*unit_cost),2) as value
             from stock_movements"""
    )
    before_stock = cur.fetchone()
    cur.execute(
        """select round(sum(l.debit-l.credit),2) as net
             from journal_lines l join journals j on j.id=l.journal_id
            where j.status='posted'"""
    )
    before_journal = cur.fetchone()

    inserted = []
    try:
        for index in sorted(assigned):
            material = prod[index]
            movement = assigned[index]
            job_n = job_number_n(material["job_number"])
            job = jobs_by_n[job_n][0]
            quantity = float(material["quantity"])
            if abs(quantity - float(movement["quantity_out"])) > 1e-9:
                raise RuntimeError(f"quantity mismatch for {material['job_number']} {material['product_name']}")
            cur.execute(
                """
                insert into public.subcontract_job_materials
                  (subcontract_job_id, material_product_id, variant_id, unit_code,
                   planned_quantity, sent_quantity, consumed_quantity, returned_quantity,
                   waste_quantity, unit_cost, source_unit_code, conversion_to_base)
                values (%s,%s,%s,%s,%s,%s,0,0,0,%s,%s,1)
                returning id
                """,
                (
                    job["id"],
                    movement["product_id"],
                    movement["variant_id"],
                    movement["base_unit"],
                    quantity,
                    quantity,
                    movement["unit_cost"],
                    movement["base_unit"],
                ),
            )
            material_id = cur.fetchone()["id"]
            cur.execute(
                """
                update public.stock_movements
                   set subcontract_job_id = %s, subcontract_job_material_id = %s
                 where id = %s
                """,
                (job["id"], material_id, movement["id"]),
            )
            inserted.append((material_id, job["job_number"], material["product_name"], quantity))

        # Invariants.
        cur.execute(
            """select count(*) as rows, count(distinct subcontract_job_id) as jobs,
                      round(sum(planned_quantity),2) as planned,
                      round(sum(sent_quantity),2) as sent,
                      round(sum(planned_quantity*unit_cost),2) as value
                 from public.subcontract_job_materials"""
        )
        totals = cur.fetchone()
        cur.execute(
            """select count(*) as c from public.stock_movements
                where movement_type='production_issue'
                  and (subcontract_job_material_id is null
                       or subcontract_job_id is distinct from (
                           select subcontract_job_id from public.subcontract_job_materials m
                            where m.id = stock_movements.subcontract_job_material_id))"""
        )
        unlinked = cur.fetchone()["c"]
        cur.execute(
            """select round(sum(quantity_in-quantity_out),2) as qty,
                      round(sum((quantity_in-quantity_out)*unit_cost),2) as value
                 from stock_movements"""
        )
        after_stock = cur.fetchone()
        cur.execute(
            """select round(sum(l.debit-l.credit),2) as net
                 from journal_lines l join journals j on j.id=l.journal_id
                where j.status='posted'"""
        )
        after_journal = cur.fetchone()

        print("materials:", dict(totals))
        print("unlinked issue movements:", unlinked)
        print("stock before/after:", dict(before_stock), dict(after_stock))
        print("journal net before/after:", dict(before_journal), dict(after_journal))

        ok = (
            totals["rows"] == len(prod)
            and totals["jobs"] == 27
            and abs(float(totals["planned"]) - 15397.41) < 0.01
            and abs(float(totals["sent"]) - 15397.41) < 0.01
            and abs(float(totals["value"]) - 897463.09) < 0.02
            and unlinked == 0
            and abs(float(after_stock["qty"]) - float(before_stock["qty"])) < 0.005
            and abs(float(after_stock["value"]) - float(before_stock["value"])) < 0.005
            and abs(float(after_journal["net"]) - float(before_journal["net"])) < 0.005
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
