#!/usr/bin/env python3
"""Align cash documents and their journal cash line with the Manager report.

`receipts_payments.xlsx` records the actual cash/wallet/bank account of each
voucher. Imported cash documents kept the default cash box (111002) even when
Manager paid from a wallet or bank, so the voucher did not appear on the wallet
statement. This script matches single-cash-line vouchers by type/date/amount/
party, moves the journal cash line to the reported account, and sets the
document's wallet/bank/cash-box fields. Compound vouchers are left untouched.
"""
import argparse
import os
import re
import sys
from collections import Counter, defaultdict
from datetime import datetime
from decimal import Decimal

import openpyxl
import psycopg2
import psycopg2.extras

ORG = "23de778d-b852-42d5-9403-da2b56849425"
REPORT = "receipts_payments.xlsx"


def norm(value):
    text = str(value or "").strip()
    text = text.replace("أ", "ا").replace("إ", "ا").replace("آ", "ا")
    text = re.sub(r"[\s\(\)\-_/]+", "", text)
    return text.lower()


def parse_amount(value):
    text = str(value or "")
    text = text.replace("ج.م", "").replace(",", "").replace(" ", "")
    text = re.sub(r"[^\d.\-]", "", text)
    return Decimal(text or "0")


def load_report():
    wb = openpyxl.load_workbook(REPORT, data_only=True)
    ws = wb.active
    rows = list(ws.iter_rows(values_only=True))
    header = rows[0]
    out = []
    for raw in rows[1:]:
        r = dict(zip(header, raw))
        accounts = str(r.get("الحسابات") or "")
        if accounts.startswith("العملاء"):
            kind = "receipt"
        elif accounts.startswith("الموردون"):
            kind = "payment"
        else:
            continue
        account = r.get("حساب القبض") if kind == "receipt" else r.get("جهة الدفع")
        party = r.get("جهة الدفع") if kind == "receipt" else r.get("البيان")
        date = r.get("التاريخ")
        if isinstance(date, datetime):
            date = date.date()
        out.append(
            {
                "kind": kind,
                "date": date,
                "amount": parse_amount(r.get("المبلغ")),
                "account": str(account or "").strip(),
                "party": str(party or "").strip(),
                "reference": str(r.get("المرجع") or "").strip(),
            }
        )
    return out


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        sys.exit("TEST_DATABASE_URL is required")

    report = load_report()
    conn = psycopg2.connect(url)
    conn.autocommit = False
    cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
    try:
        cur.execute(
            """select cd.id, cd.document_type, cd.document_number, cd.document_date,
                      cd.amount, cd.payment_method, cd.wallet_account_id,
                      cd.bank_account_id, cd.cash_box_id, p.name_ar party,
                      coalesce((select sum(debit-credit) from journal_lines
                                where journal_id=cd.journal_id and account_code like '11%%'),0) cash_net
               from cash_documents cd left join parties p on p.id=cd.party_id
               where cd.organization_id=%s and cd.status='posted'
                 and cd.document_type in ('receipt','payment')""",
            (ORG,),
        )
        docs = cur.fetchall()
        cur.execute(
            """select jl.id, jl.journal_id, jl.account_code, jl.account_id,
                      coalesce(sum(jl.debit),0) debit, coalesce(sum(jl.credit),0) credit
               from journal_lines jl
               where jl.account_code like '11%%'
               group by jl.id, jl.journal_id, jl.account_code, jl.account_id"""
        )
        # Build one cash-line list per journal (line-level, not summed).
        cur.execute(
            """select jl.id, jl.journal_id, jl.account_code, jl.account_id,
                      jl.debit, jl.credit
               from journal_lines jl where jl.account_code like '11%%'"""
        )
        lines_by_journal = defaultdict(list)
        for r in cur.fetchall():
            lines_by_journal[r["journal_id"]].append(r)

        cur.execute(
            """select wa.id, wa.name_ar, wa.gl_account_id, wa.legacy_bank_account_id,
                      ba.id bank_id, ba.bank_name_ar
               from wallet_accounts wa
               left join bank_accounts ba on ba.wallet_account_id=wa.id"""
        )
        wallets = cur.fetchall()
        cur.execute("select id, bank_name_ar, gl_account_id from bank_accounts")
        banks = cur.fetchall()
        cur.execute("select id, name_ar, gl_account_id from cash_boxes")
        cash_boxes = cur.fetchall()
        cur.execute("select id, account_code from chart_of_accounts where organization_id=%s", (ORG,))
        codes = {r["id"]: r["account_code"] for r in cur.fetchall()}

        def account_for(name):
            key = norm(name)
            for w in wallets:
                if norm(w["name_ar"]) == key or key in norm(w["name_ar"]) or norm(w["name_ar"]) in key:
                    return ("wallet", w, w["gl_account_id"])
            for b in banks:
                if norm(b["bank_name_ar"]) == key or key in norm(b["bank_name_ar"]) or norm(b["bank_name_ar"]) in key:
                    return ("bank", b, b["gl_account_id"])
            for c in cash_boxes:
                if norm(c["name_ar"]) == key or key in norm(c["name_ar"]):
                    return ("cash", c, c["gl_account_id"])
            return None

        by_key = defaultdict(list)
        for r in report:
            by_key[(r["kind"], r["date"], r["amount"])].append(r)
        by_party = defaultdict(list)
        for r in report:
            by_party[(r["kind"], norm(r["party"]), r["amount"])].append(r)

        proposals = []
        unmatched = []
        for d in docs:
            key = (d["document_type"], d["document_date"], Decimal(str(d["amount"])))
            candidates = by_key.get(key, [])
            if not candidates:
                candidates = by_party.get((d["document_type"], norm(d["party"]), Decimal(str(d["amount"]))), [])
            if not candidates:
                unmatched.append((d, "no report row"))
                continue
            if len(candidates) > 1:
                exact = [r for r in candidates if r["reference"] and r["reference"] == str(d["document_number"])]
                if len(exact) == 1:
                    candidates = exact
                else:
                    party_exact = [r for r in candidates if norm(r["party"]) == norm(d["party"])]
                    if len(party_exact) == 1:
                        candidates = party_exact
                    else:
                        unmatched.append((d, f"ambiguous {len(candidates)}"))
                        continue
            r = candidates[0]
            acc = account_for(r["account"])
            if not acc:
                unmatched.append((d, f"unmapped account {r['account']}"))
                continue
            lines = lines_by_journal.get(d["journal_id"] if "journal_id" in d else None)
            # journal_id was not selected above; get it from the document row
            proposals.append((d, r, acc))

        # Re-fetch journal_id on documents (kept separate for clarity).
        cur.execute("select id, journal_id from cash_documents where organization_id=%s", (ORG,))
        journal_of = {r["id"]: r["journal_id"] for r in cur.fetchall()}
        for i, (d, r, acc) in enumerate(proposals):
            lines = lines_by_journal.get(journal_of[d["id"]], [])
            proposals[i] = (d, r, acc, lines)

        actionable = []
        skipped_multi = 0
        skipped_same = 0
        for d, r, (kind, obj, gl_id), lines in proposals:
            if len(lines) != 1:
                skipped_multi += 1
                continue
            line = lines[0]
            if line["account_id"] == gl_id and d["payment_method"] == kind:
                skipped_same += 1
                continue
            actionable.append((d, r, kind, obj, gl_id, line))

        print(f"report rows {len(report)}; docs {len(docs)}; proposals {len(proposals)}")
        print(f"actionable {len(actionable)}; multi-line skipped {skipped_multi}; already correct {skipped_same}; unmatched {len(unmatched)}")
        for d, r, kind, obj, gl_id, line in actionable[:80]:
            print(
                f"{d['document_type']} {d['document_number']} {d['document_date']} "
                f"{d['amount']} {d['party']} | {line['account_code']} -> {codes.get(gl_id)} "
                f"({kind} {obj.get('name_ar') or obj.get('bank_name_ar')})"
            )
        print("unmatched sample:", Counter(x[1].split()[0] for x in unmatched))
        for d, reason in unmatched[:10]:
            print("  UNMATCHED", d["document_type"], d["document_number"], d["document_date"], d["amount"], d["party"], reason)

        if not args.apply:
            print("dry run: no changes")
            conn.rollback()
            return

        for d, r, kind, obj, gl_id, line in actionable:
            code = codes[gl_id]
            cur.execute("update journal_lines set account_id=%s, account_code=%s where id=%s", (gl_id, code, line["id"]))
            if kind == "wallet":
                cur.execute(
                    """update cash_documents set payment_method='wallet', wallet_account_id=%s,
                       bank_account_id=%s, cash_box_id=null where id=%s""",
                    (obj["id"], obj["legacy_bank_account_id"], d["id"]),
                )
            elif kind == "bank":
                cur.execute(
                    """update cash_documents set payment_method='bank', wallet_account_id=null,
                       bank_account_id=%s, cash_box_id=null where id=%s""",
                    (obj["id"], d["id"]),
                )
            else:
                cur.execute(
                    """update cash_documents set payment_method='cash', wallet_account_id=null,
                       bank_account_id=null, cash_box_id=%s where id=%s""",
                    (obj["id"], d["id"]),
                )

        cur.execute("select count(*) c from journal_lines where account_id is null")
        if cur.fetchone()["c"]:
            raise RuntimeError("journal line without account_id")
        cur.execute("select count(*) c from journal_lines where account_code='1100'")
        if cur.fetchone()["c"]:
            raise RuntimeError("cash line left on 1100")
        cur.execute("select count(*) c from journals j where round((select coalesce(sum(debit),0) from journal_lines where journal_id=j.id),2)<>round((select coalesce(sum(credit),0) from journal_lines where journal_id=j.id),2)")
        if cur.fetchone()["c"]:
            raise RuntimeError("unbalanced journal after update")
        conn.commit()
        print(f"applied {len(actionable)} cash account corrections")
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


if __name__ == "__main__":
    main()
