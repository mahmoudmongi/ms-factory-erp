import os, psycopg2, psycopg2.extras
conn=psycopg2.connect(os.environ['PRODUCTION_DATABASE_URL']); conn.autocommit=False
cur=conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor); cur.execute("set statement_timeout='300s'")
cur.execute("select set_config('erp.allow_posted_edit','on',true)")

def balances():
    cur.execute("""select a.account_code, round(sum(l.debit-l.credit),2) bal
        from public.journal_lines l join public.journals j on j.id=l.journal_id
        join public.chart_of_accounts a on a.account_code=l.account_code
        where j.status='posted' group by 1""")
    return {r['account_code']: float(r['bal']) for r in cur.fetchall()}
before=balances()
cur.execute("select count(*) c, round(coalesce(sum(amount),2),2) s from public.cash_documents"); c0=dict(cur.fetchone())

# reference master data
cur.execute("select id, bank_name_ar, gl_account_id, wallet_account_id from public.bank_accounts")
banks={r['gl_account_id']: r for r in cur.fetchall()}
cur.execute("select w.id, w.name_ar, a.account_code from public.wallet_accounts w join public.chart_of_accounts a on a.id=w.gl_account_id")
wallets={r['account_code']: r for r in cur.fetchall()}
cur.execute("select id from public.cash_boxes where account_code='MGR-CASH-1' limit 1")
cash_box=cur.fetchone()['id']
cur.execute("select id, account_code from public.chart_of_accounts"); acct_ids={r['account_code']: r['id'] for r in cur.fetchall()}

# candidate journals: orphan MGR-PV/MGR-RV journals with a party-tagged control line
cur.execute("""
  select j.id, j.journal_number, j.journal_date, j.organization_id, j.branch_id, j.posted_at,
         coalesce(sum(l.debit),0) amt,
         (array_agg(distinct l.party_id) filter (where l.party_id is not null))[1] party_id,
         (array_agg(distinct l.account_code) filter (where l.account_code like '11%'))[1] cash_code,
         bool_or(l.account_code in ('1200','2100')) has_control
    from public.journals j join public.journal_lines l on l.journal_id=j.id
   where (j.journal_number like 'MGR-PV-%' or j.journal_number like 'MGR-RV-%')
     and j.status='posted'
     and not exists (select 1 from public.cash_documents c where c.document_number = j.journal_number)
   group by j.id""")
cands=cur.fetchall()
# one voucher per Manager ref: prefer number ending with '-M' when both exist
by_ref={}
for r in cands:
    num=r['journal_number']
    ref=num[:-2] if num.endswith('-M') else num
    prev=by_ref.get(ref)
    if prev is None or (num.endswith('-M') and not prev['journal_number'].endswith('-M')):
        by_ref[ref]=r
created=0; skipped=[]
for ref, r in sorted(by_ref.items()):
    code=r['cash_code'] or '1100'
    if code.startswith('1120'):
        w=wallets.get(code); method='wallet'; box=None; bank=banks.get(acct_ids.get(code))
    elif code=='1110':
        w=None; method='bank'; box=None; bank=banks.get(acct_ids.get('1110'))
    else:
        w=None; method='cash'; box=cash_box; bank=None
    dtype='payment' if ref.startswith('MGR-PV-') else 'receipt'
    notes=f"قيد مستورد من Manager — {'سند صرف' if dtype=='payment' else 'سند قبض'} {ref.split('-')[-1]}"
    cur.execute("""insert into public.cash_documents
        (organization_id, branch_id, document_type, document_number, document_date, party_id, payment_method,
         cash_box_id, bank_account_id, wallet_account_id, currency_code, exchange_rate, amount, notes,
         status, journal_id, posted_at)
        values (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,'EGP',1,%s,%s,'posted',%s,coalesce(%s, now()))""",
        (r['organization_id'], r['branch_id'], dtype, ref, r['journal_date'], r['party_id'], method,
         box, bank['id'] if bank else None, w['id'] if w else None, r['amt'], notes, r['id'], r['posted_at']))
    created+=1
    # mark the suspended twin (same ref, account 3900, no party) so it is never used as a voucher
    cur.execute("""update public.journals set description = coalesce(description,'') || ' — نسخة معلّقة مستبدلة (لا تُستخدم في السندات)'
                    where journal_number = %s and status='posted'
                      and exists (select 1 from public.journal_lines l where l.journal_id=journals.id and l.account_code='3900')""", (ref,))

after=balances()
diff={k:(after.get(k,0)-before.get(k,0)) for k in set(before)|set(after) if abs(after.get(k,0)-before.get(k,0))>0.005}
cur.execute("select count(*) c, round(coalesce(sum(amount),2),2) s from public.cash_documents"); c1=dict(cur.fetchone())
print('vouchers created:', created, '| cash_documents', c0, '->', c1)
print('balance differences:', diff if diff else 'NONE — كل الأرصدة ثابتة')
if diff:
    conn.rollback(); print('ROLLED BACK because balances changed'); raise SystemExit(1)
conn.commit(); print('committed')
cur.close(); conn.close()
