-- Restore the six default warehouse types when a branch is missing any of them,
-- and merge the two halves of the same e-wallet into one wallet account.
--
-- Warehouses: raw_materials (RAW), purchased_goods (PUR), finished_goods (FG),
-- work_in_progress (WIP), subcontractor (SUB) and scrap (SCR). A warehouse type
-- that already exists in the branch is never duplicated or renamed; the insert
-- only fills the gaps so purchased ready goods and finished production always
-- have their dedicated warehouse.
insert into public.warehouses (branch_id, code, name_ar, name_en, warehouse_type, is_active, location)
select b.id, d.code, d.name_ar, d.name_en, d.warehouse_type, true, ''
from public.branches b
cross join (values
  ('RAW', 'مخزن الخامات', 'Raw Materials Warehouse', 'raw_materials'),
  ('PUR', 'مخزن البضاعة الجاهزة المشتراة', 'Purchased Ready Goods Warehouse', 'purchased_goods'),
  ('FG', 'مخزن المنتج التام', 'Finished Goods Warehouse', 'finished_goods'),
  ('WIP', 'مخزن تحت التشغيل', 'Work in Progress Warehouse', 'work_in_progress'),
  ('SUB', 'عهدة التصنيع لدى الغير', 'Subcontractor Custody Warehouse', 'subcontractor'),
  ('SCR', 'مخزن الهالك', 'Scrap Warehouse', 'scrap')
) as d(code, name_ar, name_en, warehouse_type)
where not exists (
  select 1 from public.warehouses w
  where w.branch_id = b.id and w.warehouse_type = d.warehouse_type
)
on conflict (branch_id, code) do nothing;

-- E-wallet merge: "Vodafone Wallet" (bank_code WALLET) and "Wallet Mahmoud"
-- (bank_code WALLET_MAHMOUD) are the same wallet kept as two bank accounts, so
-- their documents and ledger lines are consolidated onto the Mahmoud account,
-- which is renamed "Wallet - Mahmoud". "Wallet - Sameh" is renamed likewise.
-- Both survivors are registered in wallet_accounts (the e-wallets subledger)
-- and linked back from bank_accounts.wallet_account_id so the treasury wallets
-- tab lists them. The merged-away account is deactivated, never deleted, so
-- historical references stay intact.
do $merge$
declare
  v_survivor public.bank_accounts%rowtype;
  v_source public.bank_accounts%rowtype;
  v_sameh public.bank_accounts%rowtype;
  v_survivor_gl public.chart_of_accounts%rowtype;
  v_source_gl_id uuid;
  v_wallet_id uuid;
begin
  select * into v_survivor
  from public.bank_accounts
  where upper(bank_code) = 'WALLET_MAHMOUD'
     or account_name ilike '%محمود%'
  order by account_number
  limit 1;

  select * into v_source
  from public.bank_accounts
  where upper(bank_code) = 'WALLET'
     or account_name ilike '%فودافون%'
  order by account_number
  limit 1;

  if found and v_survivor.id is not null and v_source.id is not null
     and v_survivor.id <> v_source.id then
    update public.cash_documents
      set bank_account_id = v_survivor.id
      where bank_account_id = v_source.id;
    update public.cash_document_tenders
      set bank_account_id = v_survivor.id
      where bank_account_id = v_source.id;
    update public.treasury_opening_balances
      set bank_account_id = v_survivor.id
      where bank_account_id = v_source.id;
    update public.bank_reconciliations
      set bank_account_id = v_survivor.id
      where bank_account_id = v_source.id;
    update public.cash_transfers
      set source_bank_account_id = v_survivor.id
      where source_bank_account_id = v_source.id;
    update public.cash_transfers
      set destination_bank_account_id = v_survivor.id
      where destination_bank_account_id = v_source.id;
    update public.hr_payroll_disbursements
      set bank_account_id = v_survivor.id
      where bank_account_id = v_source.id;

    v_source_gl_id := v_source.gl_account_id;
    if v_source_gl_id is not null and v_survivor.gl_account_id is not null
       and v_source_gl_id <> v_survivor.gl_account_id then
      select * into v_survivor_gl
      from public.chart_of_accounts
      where id = v_survivor.gl_account_id;
      update public.journal_lines
        set account_id = v_survivor.gl_account_id,
            account_code = v_survivor_gl.account_code
        where account_id = v_source_gl_id;
      update public.chart_of_accounts
        set is_active = false, allow_posting = false
        where id = v_source_gl_id;
    end if;

    update public.bank_accounts
      set is_active = false
      where id = v_source.id;
  end if;

  if v_survivor.id is not null then
    if v_survivor.gl_account_id is not null then
      update public.chart_of_accounts
        set name_ar = 'Wallet - Mahmoud', name_en = 'Wallet - Mahmoud'
        where id = v_survivor.gl_account_id;
    end if;
    update public.bank_accounts
      set account_name = 'Wallet - Mahmoud',
          bank_name_ar = 'Wallet - Mahmoud',
          bank_name_en = 'Wallet - Mahmoud',
          is_active = true
      where id = v_survivor.id;

    insert into public.wallet_accounts (
      organization_id, branch_id, wallet_code, provider_code, name_ar, name_en,
      wallet_number, currency_code, gl_account_id, legacy_bank_account_id, is_active
    )
    select b.organization_id, v_survivor.branch_id, 'WALLET_MAHMOUD', 'vodafone',
           'Wallet - Mahmoud', 'Wallet - Mahmoud', v_survivor.account_number,
           coalesce(v_survivor.currency_code, 'EGP'), v_survivor.gl_account_id,
           v_survivor.id, true
    from public.branches b
    where b.id = v_survivor.branch_id
    on conflict (legacy_bank_account_id) do update
      set name_ar = excluded.name_ar, name_en = excluded.name_en,
          provider_code = excluded.provider_code,
          wallet_number = excluded.wallet_number,
          gl_account_id = excluded.gl_account_id,
          organization_id = excluded.organization_id,
          branch_id = excluded.branch_id,
          is_active = true
    returning id into v_wallet_id;
    if v_wallet_id is null then
      select id into v_wallet_id from public.wallet_accounts
      where legacy_bank_account_id = v_survivor.id;
    end if;
    if v_wallet_id is not null then
      update public.bank_accounts
        set wallet_account_id = v_wallet_id
        where id = v_survivor.id;
    end if;
  end if;

  select * into v_sameh
  from public.bank_accounts
  where upper(bank_code) = 'WALLET_SAMAH'
     or account_name ilike '%سامح%'
  order by account_number
  limit 1;

  if v_sameh.id is not null then
    if v_sameh.gl_account_id is not null then
      update public.chart_of_accounts
        set name_ar = 'Wallet - Sameh', name_en = 'Wallet - Sameh'
        where id = v_sameh.gl_account_id;
    end if;
    update public.bank_accounts
      set account_name = 'Wallet - Sameh',
          bank_name_ar = 'Wallet - Sameh',
          bank_name_en = 'Wallet - Sameh',
          is_active = true
      where id = v_sameh.id;

    v_wallet_id := null;
    insert into public.wallet_accounts (
      organization_id, branch_id, wallet_code, provider_code, name_ar, name_en,
      wallet_number, currency_code, gl_account_id, legacy_bank_account_id, is_active
    )
    select b.organization_id, v_sameh.branch_id, 'WALLET_SAMEH', 'vodafone',
           'Wallet - Sameh', 'Wallet - Sameh', v_sameh.account_number,
           coalesce(v_sameh.currency_code, 'EGP'), v_sameh.gl_account_id,
           v_sameh.id, true
    from public.branches b
    where b.id = v_sameh.branch_id
    on conflict (legacy_bank_account_id) do update
      set name_ar = excluded.name_ar, name_en = excluded.name_en,
          provider_code = excluded.provider_code,
          wallet_number = excluded.wallet_number,
          gl_account_id = excluded.gl_account_id,
          organization_id = excluded.organization_id,
          branch_id = excluded.branch_id,
          is_active = true
    returning id into v_wallet_id;
    if v_wallet_id is null then
      select id into v_wallet_id from public.wallet_accounts
      where legacy_bank_account_id = v_sameh.id;
    end if;
    if v_wallet_id is not null then
      update public.bank_accounts
        set wallet_account_id = v_wallet_id
        where id = v_sameh.id;
    end if;
  end if;
end
$merge$;
