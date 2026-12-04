
alter table public.cash_documents
 add column if not exists approved_by uuid references public.profiles(id),
 add column if not exists approved_at timestamptz;
drop policy if exists cash_documents_insert on public.cash_documents;
drop policy if exists cash_documents_update on public.cash_documents;
drop policy if exists cash_allocations_insert on public.cash_document_allocations;
revoke insert,update,delete on public.cash_documents from anon,authenticated;
revoke insert,update,delete on public.cash_document_allocations from anon,authenticated;
grant select on public.cash_documents,public.cash_document_allocations to authenticated;

-- Treasury users need to read the party and invoice details that their vouchers settle.
drop policy if exists parties_select on public.parties;
create policy parties_select on public.parties for select to authenticated
using(private.has_org_permission(array['parties.view','sales.view','purchases.view','subcontracting.view','treasury.view','treasury.manage','parties.manage'],organization_id));
drop policy if exists documents_select on public.documents;
create policy documents_select on public.documents for select to authenticated
using(private.has_any_permission(array['sales.view','sales.create','sales.post','purchases.view','purchases.create','purchases.receive','accounting.view','treasury.view','treasury.manage'],branch_id));
drop policy if exists document_lines_select on public.document_lines;
create policy document_lines_select on public.document_lines for select to authenticated
using(exists(select 1 from public.documents d where d.id=document_lines.document_id
 and private.has_any_permission(array['sales.view','sales.create','sales.post','purchases.view','purchases.create','purchases.receive','accounting.view','treasury.view','treasury.manage'],d.branch_id)));

create or replace function private.create_cash_document_draft_impl(
 p_organization_id uuid,p_branch_id uuid,p_document_type text,p_document_number text,p_document_date date,
 p_party_id uuid,p_payment_method text,p_cash_box_id uuid,p_bank_account_id uuid,
 p_currency_code text,p_exchange_rate numeric,p_amount numeric,p_reference_number text,p_notes text,p_allocations jsonb
) returns uuid language plpgsql security definer set search_path='' as $function$
declare v_party public.parties%rowtype;v_id uuid;v_account_currency text;v_allocation jsonb;v_invoice public.documents%rowtype;
 v_invoice_total numeric;v_paid numeric;v_allocated numeric:=0;v_expected_type text;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if not private.has_permission('treasury.manage',p_branch_id) then raise exception 'Treasury management permission required' using errcode='42501'; end if;
 if not exists(select 1 from public.branches b where b.id=p_branch_id and b.organization_id=p_organization_id) then raise exception 'Branch does not belong to organization' using errcode='22023'; end if;
 if p_document_type not in ('receipt','payment') or nullif(trim(p_document_number),'') is null or p_document_date is null
  or p_amount<=0 or p_exchange_rate<=0 or length(trim(coalesce(p_currency_code,'')))<>3
  or p_payment_method not in ('cash','bank','check','wallet') then raise exception 'Voucher header is invalid' using errcode='22023'; end if;
 select * into v_party from public.parties where id=p_party_id and organization_id=p_organization_id and is_active
  and ( (p_document_type='receipt' and party_kind in ('customer','both')) or (p_document_type='payment' and party_kind in ('supplier','both')) );
 if not found then raise exception 'Party is not valid for this voucher type' using errcode='22023'; end if;
 if p_payment_method='cash' then
  if p_cash_box_id is null or p_bank_account_id is not null then raise exception 'Select one cash box for cash vouchers' using errcode='22023'; end if;
  select currency_code into v_account_currency from public.cash_boxes where id=p_cash_box_id and branch_id=p_branch_id and is_active;
 else
  if p_bank_account_id is null or p_cash_box_id is not null then raise exception 'Select one bank account for bank/check/wallet vouchers' using errcode='22023'; end if;
  select currency_code into v_account_currency from public.bank_accounts where id=p_bank_account_id and branch_id=p_branch_id and is_active;
 end if;
 if v_account_currency is null or v_account_currency<>upper(p_currency_code) then raise exception 'Account currency must match voucher currency' using errcode='22023'; end if;
 if jsonb_typeof(coalesce(p_allocations,'[]'::jsonb))<>'array' or jsonb_array_length(coalesce(p_allocations,'[]'::jsonb))=0 then
  raise exception 'Allocate the voucher to at least one posted invoice' using errcode='22023'; end if;
 v_expected_type:=case when p_document_type='receipt' then 'sales_invoice' else 'purchase_invoice' end;
 for v_allocation in select value from jsonb_array_elements(p_allocations) loop
  if coalesce((v_allocation->>'allocated_amount')::numeric,0)<=0 then raise exception 'Invoice allocation must be greater than zero' using errcode='22023'; end if;
  select * into v_invoice from public.documents d where d.id=(v_allocation->>'invoice_document_id')::uuid
   and d.organization_id=p_organization_id and d.branch_id=p_branch_id and d.party_id=p_party_id
   and d.document_type=v_expected_type and d.status='posted' and d.currency_code=upper(p_currency_code);
  if not found then raise exception 'Invoice is not posted, does not belong to this party, or uses another currency' using errcode='22023'; end if;
  if p_document_type='receipt' and not exists(select 1 from public.sales_invoices si where si.document_id=v_invoice.id and si.journal_id is not null)
   then raise exception 'Sales invoice has no posted accounting journal' using errcode='22023'; end if;
  if p_document_type='payment' and not exists(select 1 from public.purchase_invoices pi where pi.document_id=v_invoice.id and pi.journal_id is not null)
   then raise exception 'Purchase invoice has no posted accounting journal' using errcode='22023'; end if;
  select coalesce(sum(dl.line_total),0) into v_invoice_total from public.document_lines dl where dl.document_id=v_invoice.id;
  select coalesce(sum(a.allocated_amount),0) into v_paid
   from public.cash_document_allocations a join public.cash_documents cd on cd.id=a.cash_document_id
   where a.invoice_document_id=v_invoice.id and cd.status='posted';
  v_allocated:=v_allocated+(v_allocation->>'allocated_amount')::numeric;
  if (v_allocation->>'allocated_amount')::numeric>v_invoice_total-v_paid+0.005 then
   raise exception 'Allocation exceeds the outstanding invoice balance' using errcode='23514'; end if;
 end loop;
 if round(v_allocated,2)<>round(p_amount,2) then raise exception 'Voucher amount must equal total invoice allocations' using errcode='23514'; end if;
 insert into public.cash_documents(organization_id,branch_id,document_type,document_number,document_date,party_id,payment_method,
  cash_box_id,bank_account_id,currency_code,exchange_rate,amount,reference_number,notes,status,created_by)
 values(p_organization_id,p_branch_id,p_document_type,upper(trim(p_document_number)),p_document_date,p_party_id,p_payment_method,
  p_cash_box_id,p_bank_account_id,upper(p_currency_code),p_exchange_rate,p_amount,nullif(trim(p_reference_number),''),nullif(trim(p_notes),''),'draft',auth.uid())
 returning id into v_id;
 for v_allocation in select value from jsonb_array_elements(p_allocations) loop
  insert into public.cash_document_allocations(cash_document_id,invoice_document_id,allocated_amount)
  values(v_id,(v_allocation->>'invoice_document_id')::uuid,(v_allocation->>'allocated_amount')::numeric);
 end loop;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(p_organization_id,p_branch_id,auth.uid(),'treasury.voucher.created','cash_documents',v_id,
  jsonb_build_object('document_type',p_document_type,'amount',p_amount,'currency',upper(p_currency_code),'allocations',p_allocations));
 return v_id;
end;$function$;

create or replace function private.approve_cash_document_impl(p_cash_document_id uuid)
returns void language plpgsql security definer set search_path='' as $function$
declare v_doc public.cash_documents%rowtype;v_allocated numeric;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_doc from public.cash_documents where id=p_cash_document_id for update;
 if not found then raise exception 'Cash voucher not found' using errcode='P0002'; end if;
 if not private.has_permission('treasury.manage',v_doc.branch_id) then raise exception 'Treasury management permission required' using errcode='42501'; end if;
 if v_doc.status<>'draft' then raise exception 'Only draft vouchers can be approved' using errcode='22023'; end if;
 select coalesce(sum(allocated_amount),0) into v_allocated from public.cash_document_allocations where cash_document_id=v_doc.id;
 if round(v_allocated,2)<>round(v_doc.amount,2) then raise exception 'Voucher allocations do not equal voucher amount' using errcode='23514'; end if;
 update public.cash_documents set status='approved',approved_by=auth.uid(),approved_at=now() where id=v_doc.id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(v_doc.organization_id,v_doc.branch_id,auth.uid(),'treasury.voucher.approved','cash_documents',v_doc.id,
  jsonb_build_object('status','draft'),jsonb_build_object('status','approved'));
end;$function$;

create or replace function private.post_cash_document_impl(p_cash_document_id uuid)
returns uuid language plpgsql security definer set search_path='' as $function$
declare v_doc public.cash_documents%rowtype;v_gl_account uuid;v_control_account uuid;v_journal uuid;v_base_amount numeric;v_account_code text;v_expected_type text;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_doc from public.cash_documents where id=p_cash_document_id for update;
 if not found then raise exception 'Cash voucher not found' using errcode='P0002'; end if;
 if not private.has_permission('treasury.manage',v_doc.branch_id) then raise exception 'Treasury management permission required' using errcode='42501'; end if;
 if not private.has_permission('accounting.journal.create',v_doc.branch_id) or not private.has_permission('accounting.journal.post',v_doc.branch_id) then
  raise exception 'Accounting journal create and post permissions are required' using errcode='42501'; end if;
 if v_doc.status<>'approved' then raise exception 'Only approved cash vouchers can be posted' using errcode='22023'; end if;
 if v_doc.payment_method='cash' then select gl_account_id into v_gl_account from public.cash_boxes where id=v_doc.cash_box_id and branch_id=v_doc.branch_id and is_active;
 else select gl_account_id into v_gl_account from public.bank_accounts where id=v_doc.bank_account_id and branch_id=v_doc.branch_id and is_active; end if;
 v_account_code:=case when v_doc.document_type='receipt' then '1200' else '2100' end;
 select id into v_control_account from public.chart_of_accounts where organization_id=v_doc.organization_id and account_code=v_account_code and is_active and allow_posting;
 if v_gl_account is null or v_control_account is null then raise exception 'Cash/bank GL account or control account % is not configured' ,v_account_code using errcode='22023'; end if;
 v_base_amount:=round(v_doc.amount*v_doc.exchange_rate,2);
 v_journal:=private.create_journal_draft_impl(v_doc.organization_id,v_doc.branch_id,
  'JV-'||v_doc.document_number,v_doc.document_date,
  case when v_doc.document_type='receipt' then 'Cash receipt ' else 'Cash payment ' end||v_doc.document_number,
  jsonb_build_array(
   jsonb_build_object('account_id',v_gl_account,'debit',case when v_doc.document_type='receipt' then v_base_amount else 0 end,
    'credit',case when v_doc.document_type='payment' then v_base_amount else 0 end,'currency_code',v_doc.currency_code,'exchange_rate',v_doc.exchange_rate,'description',v_doc.document_number),
   jsonb_build_object('account_id',v_control_account,'debit',case when v_doc.document_type='payment' then v_base_amount else 0 end,
    'credit',case when v_doc.document_type='receipt' then v_base_amount else 0 end,'currency_code',v_doc.currency_code,'exchange_rate',v_doc.exchange_rate,'description',v_doc.document_number)
  ));
 perform private.post_journal_impl(v_journal);
 update public.cash_documents set status='posted',journal_id=v_journal,posted_at=now() where id=v_doc.id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(v_doc.organization_id,v_doc.branch_id,auth.uid(),'treasury.voucher.posted','cash_documents',v_doc.id,
  jsonb_build_object('status','approved'),jsonb_build_object('status','posted','journal_id',v_journal,'base_amount',v_base_amount));
 return v_journal;
end;$function$;

create or replace function private.cancel_cash_document_impl(p_cash_document_id uuid)
returns void language plpgsql security definer set search_path='' as $function$
declare v_doc public.cash_documents%rowtype;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_doc from public.cash_documents where id=p_cash_document_id for update;
 if not found then raise exception 'Cash voucher not found' using errcode='P0002'; end if;
 if not private.has_permission('treasury.manage',v_doc.branch_id) then raise exception 'Treasury management permission required' using errcode='42501'; end if;
 if v_doc.status not in ('draft','approved') then raise exception 'Only draft or approved vouchers can be cancelled' using errcode='22023'; end if;
 update public.cash_documents set status='cancelled' where id=v_doc.id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(v_doc.organization_id,v_doc.branch_id,auth.uid(),'treasury.voucher.cancelled','cash_documents',v_doc.id,
  jsonb_build_object('status',v_doc.status),jsonb_build_object('status','cancelled'));
end;$function$;

create or replace function public.create_cash_document_draft(p_organization_id uuid,p_branch_id uuid,p_document_type text,p_document_number text,p_document_date date,p_party_id uuid,p_payment_method text,p_cash_box_id uuid,p_bank_account_id uuid,p_currency_code text,p_exchange_rate numeric,p_amount numeric,p_reference_number text,p_notes text,p_allocations jsonb)
returns uuid language sql set search_path='public','private','pg_temp'
as $function$ select private.create_cash_document_draft_impl($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15); $function$;
create or replace function public.approve_cash_document(p_cash_document_id uuid)
returns void language sql set search_path='public','private','pg_temp'
as $function$ select private.approve_cash_document_impl($1); $function$;
create or replace function public.post_cash_document(p_cash_document_id uuid)
returns uuid language sql set search_path='public','private','pg_temp'
as $function$ select private.post_cash_document_impl($1); $function$;
create or replace function public.cancel_cash_document(p_cash_document_id uuid)
returns void language sql set search_path='public','private','pg_temp'
as $function$ select private.cancel_cash_document_impl($1); $function$;

revoke all on function private.create_cash_document_draft_impl(uuid,uuid,text,text,date,uuid,text,uuid,uuid,text,numeric,numeric,text,text,jsonb) from public,anon;
revoke all on function private.approve_cash_document_impl(uuid) from public,anon;
revoke all on function private.post_cash_document_impl(uuid) from public,anon;
revoke all on function private.cancel_cash_document_impl(uuid) from public,anon;
grant execute on function private.create_cash_document_draft_impl(uuid,uuid,text,text,date,uuid,text,uuid,uuid,text,numeric,numeric,text,text,jsonb) to authenticated;
grant execute on function private.approve_cash_document_impl(uuid) to authenticated;
grant execute on function private.post_cash_document_impl(uuid) to authenticated;
grant execute on function private.cancel_cash_document_impl(uuid) to authenticated;
revoke all on function public.create_cash_document_draft(uuid,uuid,text,text,date,uuid,text,uuid,uuid,text,numeric,numeric,text,text,jsonb) from public,anon;
revoke all on function public.approve_cash_document(uuid) from public,anon;
revoke all on function public.post_cash_document(uuid) from public,anon;
revoke all on function public.cancel_cash_document(uuid) from public,anon;
grant execute on function public.create_cash_document_draft(uuid,uuid,text,text,date,uuid,text,uuid,uuid,text,numeric,numeric,text,text,jsonb) to authenticated;
grant execute on function public.approve_cash_document(uuid) to authenticated;
grant execute on function public.post_cash_document(uuid) to authenticated;
grant execute on function public.cancel_cash_document(uuid) to authenticated;
