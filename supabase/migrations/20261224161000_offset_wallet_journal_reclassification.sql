-- Keep the owner-approved treasury balances after the wallet journal repair.
--
-- 20261224160000 moved the 320 posted wallet voucher control lines to the
-- wallet GL accounts. Those vouchers' net activity (550,030) had already been
-- included in the 2026-12-23 treasury split, which set the actual balances:
-- wallets 147,513, CIB 28,742 and cash 0. Without an offset, moving the
-- detailed lines again would double-count the wallet activity and make cash
-- negative.
--
-- This entry moves the same net amount back from the wallets to cash, leaving
-- each wallet at its approved actual balance and cash at zero. It is a
-- reclassification clearing entry: total cash + wallets is unchanged.
--
-- Idempotent: the journal number is unique, and on a database without the
-- repair audit rows (fresh replay or Production before the repair) it does
-- nothing.

do $repair$
declare
  v_org uuid;
  v_branch uuid;
  v_user uuid;
  v_cash uuid;
  v_currency text;
  v_journal uuid;
  v_lines jsonb;
  v_total numeric;
begin
  if exists (
    select 1 from public.journals
    where journal_number = 'MGR-ADJ-WALLET-RECLASS-OFFSET'
  ) then
    return;
  end if;

  select cd.organization_id, cd.branch_id
  into v_org, v_branch
  from public.cash_documents cd
  join public.audit_log a
    on a.entity_id = cd.id
   and a.action = 'wallet.journal_reclassified'
  where cd.status = 'posted'
  limit 1;

  if v_org is null then
    return;
  end if;

  select id into v_user
  from public.profiles
  where username = 'mahmoud.mongy' and is_active
  limit 1;
  if v_user is null then
    raise exception 'Wallet reclassification offset needs the Test import user';
  end if;

  select id into v_cash
  from public.chart_of_accounts
  where organization_id = v_org
    and account_code = '1100'
    and is_active
    and allow_posting;
  if v_cash is null then
    raise exception 'Cash account 1100 is missing';
  end if;

  select base_currency::text into v_currency
  from public.organizations where id = v_org;

  perform set_config(
    'request.jwt.claims',
    jsonb_build_object('sub', v_user, 'role', 'authenticated')::text,
    true
  );

  create temporary table _wallet_reclass_net on commit drop as
  select
    wa.id as wallet_id,
    wa.wallet_code,
    wa.gl_account_id,
    wa.currency_code::text as currency_code,
    sum(
      case when cd.document_type = 'receipt' then cd.amount
           when cd.document_type = 'payment' then -cd.amount
           else 0 end
    ) as net
  from public.cash_documents cd
  join public.audit_log a
    on a.entity_id = cd.id
   and a.action = 'wallet.journal_reclassified'
  join public.wallet_accounts wa on wa.id = cd.wallet_account_id
  where cd.status = 'posted'
  group by wa.id, wa.wallet_code, wa.gl_account_id, wa.currency_code
  having sum(
    case when cd.document_type = 'receipt' then cd.amount
         when cd.document_type = 'payment' then -cd.amount
         else 0 end
  ) <> 0;

  select coalesce(sum(net), 0) into v_total from _wallet_reclass_net;
  if v_total = 0 then
    return;
  end if;

  select jsonb_agg(
    jsonb_build_object(
      'account_id', line_account_id,
      'debit', case when amount > 0 then amount else 0 end,
      'credit', case when amount < 0 then -amount else 0 end,
      'currency_code', line_currency,
      'exchange_rate', 1,
      'description', line_description
    )
  )
  into v_lines
  from (
    select
      v_cash as line_account_id,
      v_total as amount,
      v_currency as line_currency,
      'تسوية إعادة تصنيف سندات المحافظ مقابل قيد توزيع الخزينة' as line_description
    union all
    select
      gl_account_id,
      -net,
      currency_code,
      'عكس أثر سندات المحفظة ' || wallet_code
    from _wallet_reclass_net
  ) lines
  where amount <> 0;

  if v_lines is null or jsonb_array_length(v_lines) < 2 then
    return;
  end if;

  v_journal := private.create_journal_draft_impl(
    v_org,
    v_branch,
    'MGR-ADJ-WALLET-RECLASS-OFFSET',
    '2026-12-24',
    'تسوية إعادة تصنيف سندات المحافظ: الحفاظ على الأرصدة الفعلية ومنع ازدواج الأثر',
    v_lines
  );
  perform private.post_journal_impl(v_journal);
end
$repair$;
