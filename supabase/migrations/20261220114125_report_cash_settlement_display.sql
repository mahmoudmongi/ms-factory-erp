-- Cash and settlement reports return their indicators alongside the rows.
create or replace function public.report_cash_settlement_display(
  p_branch_id uuid,p_kind text,p_from date,p_to date
)
returns table(rows jsonb,metrics jsonb)
language plpgsql stable security invoker set search_path = ''
as $$
begin
  if p_kind='dailyCashFlow' then
    return query with source as materialized (
      select * from public.report_daily_cash_flow(p_branch_id,p_from,p_to)
    ), totals as (select count(*) as n,coalesce(sum(inflow_base),0) as inflow,coalesce(sum(outflow_base),0) as outflow from source)
    select coalesce((select jsonb_agg(to_jsonb(s)||jsonb_build_object('balance',s.inflow_base-s.outflow_base)
      order by s.doc_date desc) from source s),'[]'::jsonb),
      jsonb_build_object('total',t.inflow,'count',t.n,'average',t.inflow-t.outflow,'secondary',t.outflow) from totals t;
  elsif p_kind='invoiceAllocations' then
    return query with source as materialized (
      select s.*,d.document_number,p.name_ar as party_name_ar,p.name_en as party_name_en,
        least(greatest(coalesce(s.journal_settled_amount,0),0),coalesce(s.paid_amount,0)) as journal_paid
      from public.invoice_settlement_for_branch(p_branch_id,p_open_only=>false,p_limit=>null,p_offset=>0) s
      left join public.documents d on d.id=s.invoice_document_id left join public.parties p on p.id=s.party_id
      where s.document_type='sales_invoice' and (p_from is null or s.document_date>=p_from)
        and (p_to is null or s.document_date<=p_to)
    ), totals as (select count(*) as n,coalesce(sum(invoice_total),0) as amount,
      coalesce(sum(paid_amount),0) as paid,coalesce(sum(outstanding_amount),0) as outstanding from source)
    select coalesce((select jsonb_agg(to_jsonb(s)||jsonb_build_object('cash_paid',greatest(0,s.paid_amount-s.journal_paid))
      order by s.document_date desc,s.invoice_document_id) from source s),'[]'::jsonb),
      jsonb_build_object('total',t.amount,'count',t.n,'average',t.paid,'secondary',t.outstanding) from totals t;
  elsif p_kind='treasuryBalances' then
    return query with balances as materialized (select * from public.get_treasury_balances(p_branch_id)),
    source as (
      select c.id,c.gl_account_id,c.account_code::text as code,c.name_ar,c.name_en,'cash'::text as kind,
        coalesce(b.balance_base,0) as balance from public.cash_boxes c left join balances b on b.account_id=c.gl_account_id where c.branch_id=p_branch_id
      union all
      select a.id,a.gl_account_id,a.bank_code::text,a.account_name::text,a.account_name::text,'bank',coalesce(b.balance_base,0)
      from public.bank_accounts a left join balances b on b.account_id=a.gl_account_id where a.branch_id=p_branch_id and a.wallet_account_id is null
      union all
      select w.id,w.gl_account_id,w.wallet_code::text,w.name_ar,w.name_en,'wallet',coalesce(b.balance_base,0)
      from public.wallet_accounts w left join balances b on b.account_id=w.gl_account_id where w.branch_id=p_branch_id
    ), totals as (select count(*) as n,coalesce(sum(balance),0) as amount,
      coalesce(sum(balance) filter(where kind='cash'),0) as cash,coalesce(sum(balance) filter(where kind='bank'),0) as bank from source)
    select coalesce((select jsonb_agg(to_jsonb(s) order by s.code) from source s),'[]'::jsonb),
      jsonb_build_object('total',t.amount,'count',t.n,'average',0,'secondary',t.cash,'extra',t.bank) from totals t;
  else
    raise exception 'Unsupported cash report kind' using errcode='22023';
  end if;
end;
$$;
