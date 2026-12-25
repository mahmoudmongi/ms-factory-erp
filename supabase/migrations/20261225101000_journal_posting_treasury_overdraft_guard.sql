-- TRE-R01: the treasury balance guard runs inside the cash-voucher, transfer,
-- refund and payroll paths, but a journal posted directly through
-- private.post_journal_impl (manual journal, or any path that forgot the
-- upstream guard) could credit a cash/bank/wallet GL account below zero.
-- Observed: 1110 reached -130,327.00 on 2026-12-23 through reversal journals.
-- Reversals stay exempt (they are corrections of already posted effects and
-- the source document may have consumed the money since); every other journal
-- must not drive a treasury account negative at its own date.

do $migration$
declare
  v_definition text;
  v_anchor text;
  v_insert text;
begin
  select pg_catalog.pg_get_functiondef('private.post_journal_impl(uuid)'::regprocedure)
  into v_definition;

  v_anchor := '  update public.journals set status=''posted'',posted_at=now() where id=p_journal_id;';
  if strpos(v_definition,v_anchor)=0 then
    raise exception 'Could not locate the journal posting statement in private.post_journal_impl';
  end if;
  if strpos(v_definition,'Treasury account would go negative')>0 then
    return; -- already hardened
  end if;

  v_insert := $snippet$
  -- TRE-R01: no journal other than a reversal may overdraw a treasury account.
  if v_journal.reversal_of is null and not coalesce(v_journal.is_closing_entry,false) then
    if exists(
      with outflow as (
        select jl.account_id,
               upper(jl.currency_code) as currency_code,
               sum((jl.credit-jl.debit)/nullif(jl.exchange_rate,0)) as amount
        from public.journal_lines jl
        where jl.journal_id=p_journal_id
        group by jl.account_id, upper(jl.currency_code)
        having sum((jl.credit-jl.debit)/nullif(jl.exchange_rate,0))>0
      ), treasury as (
        select cb.gl_account_id as account_id
        from public.cash_boxes cb
        where cb.branch_id=v_journal.branch_id and cb.gl_account_id is not null
        union
        select ba.gl_account_id
        from public.bank_accounts ba
        where ba.branch_id=v_journal.branch_id and ba.gl_account_id is not null
        union
        select wa.gl_account_id
        from public.wallet_accounts wa
        where wa.branch_id=v_journal.branch_id and wa.gl_account_id is not null
      )
      select 1
      from outflow o
      join treasury t on t.account_id=o.account_id
      where round(coalesce((
              select sum((jl.debit-jl.credit)/nullif(jl.exchange_rate,0))
              from public.journal_lines jl
              join public.journals j on j.id=jl.journal_id
              where jl.account_id=o.account_id
                and upper(jl.currency_code)=o.currency_code
                and j.branch_id=v_journal.branch_id
                and j.status='posted'
                and j.journal_date<=v_journal.journal_date
            ),0),2)+0.005 < round(o.amount,2)
    ) then
      raise exception 'Treasury account would go negative on %: post the receipt first or use a reversal',v_journal.journal_date
        using errcode='23514';
    end if;
  end if;

$snippet$ || v_anchor;

  execute pg_catalog.replace(v_definition, v_anchor, v_insert);
end;
$migration$;
