-- Preserve complete manufacturing invoice components and source-line identity.
-- This is a review-only migration: it never posts a cost or clears an invoice.
begin;

alter table private.manager_import_batches
  add column if not exists source_sha256 text,
  add column if not exists imported_by uuid;

alter table private.manager_import_manufacturing_costs
  add column if not exists component_type text not null default 'unclassified',
  add column if not exists source_invoice_key text,
  add column if not exists source_line_index integer,
  add column if not exists source_line_key text,
  add column if not exists source_line_hash text,
  add column if not exists source_sha256 text,
  add column if not exists duplicate_of_id uuid references private.manager_import_manufacturing_costs(id) on delete restrict,
  add column if not exists source_journal_id uuid references public.journals(id) on delete restrict,
  add column if not exists source_expense_account_id uuid references public.chart_of_accounts(id) on delete restrict,
  add column if not exists production_operation_id uuid references public.production_operations(id) on delete restrict,
  add column if not exists clearing_journal_id uuid references public.journals(id) on delete restrict;

update private.manager_import_manufacturing_costs
set component_type = case source_account
  when 'مصروفات التصنيع لدى الغير' then 'outsourced_operation'
  when 'نثريات انتاج' then 'production_misc'
  when 'مصروفات شحن' then 'freight'
  when 'خصومات المشتريات' then 'purchase_discount'
  else 'unclassified'
end
where component_type='unclassified';

do $do$
begin
  if not exists(select 1 from pg_constraint where conrelid='private.manager_import_manufacturing_costs'::regclass and conname='manager_import_manufacturing_cost_component_type_check') then
    alter table private.manager_import_manufacturing_costs
      add constraint manager_import_manufacturing_cost_component_type_check
      check (component_type in ('outsourced_operation','production_misc','freight','purchase_discount','unclassified'));
  end if;
  if not exists(select 1 from pg_constraint where conrelid='private.manager_import_manufacturing_costs'::regclass and conname='manager_import_manufacturing_cost_source_line_index_check') then
    alter table private.manager_import_manufacturing_costs
      add constraint manager_import_manufacturing_cost_source_line_index_check
      check (source_line_index is null or source_line_index>0);
  end if;
end; $do$;

alter table private.manager_import_manufacturing_costs
  drop constraint if exists manager_import_manufacturing_cost_loaded_check;
alter table private.manager_import_manufacturing_costs
  add constraint manager_import_manufacturing_cost_loaded_check
  check (
    review_status <> 'loaded'
    or (
      component_type in ('outsourced_operation','production_misc','freight')
      and source_invoice_key is not null
      and source_line_key is not null
      and source_journal_id is not null
      and source_expense_account_id is not null
      and production_operation_id is not null
      and clearing_journal_id is not null
      and (
        (destination_type='production_order' and production_order_id is not null
          and production_cost_entry_id is not null and subcontract_job_cost_id is null)
        or
        (destination_type='subcontract_job' and subcontract_job_id is not null
          and subcontract_job_cost_id is not null and production_cost_entry_id is null)
      )
    )
  );

create index if not exists manager_import_manufacturing_cost_invoice_line_idx
  on private.manager_import_manufacturing_costs(source_invoice_key,source_line_index)
  where source_invoice_key is not null;
create index if not exists manager_import_manufacturing_cost_source_hash_idx
  on private.manager_import_manufacturing_costs(source_sha256,source_line_key)
  where source_line_key is not null;
create index if not exists manager_import_manufacturing_cost_operation_idx
  on private.manager_import_manufacturing_costs(production_operation_id)
  where production_operation_id is not null;
create index if not exists manager_import_manufacturing_cost_duplicate_of_idx
  on private.manager_import_manufacturing_costs(duplicate_of_id)
  where duplicate_of_id is not null;
create index if not exists manager_import_manufacturing_cost_source_journal_idx
  on private.manager_import_manufacturing_costs(source_journal_id)
  where source_journal_id is not null;
create index if not exists manager_import_manufacturing_cost_expense_account_idx
  on private.manager_import_manufacturing_costs(source_expense_account_id)
  where source_expense_account_id is not null;
create index if not exists manager_import_manufacturing_cost_clearing_journal_idx
  on private.manager_import_manufacturing_costs(clearing_journal_id)
  where clearing_journal_id is not null;
create index if not exists manager_import_manufacturing_cost_invoice_hash_idx
  on private.manager_import_manufacturing_costs(source_invoice_key,source_line_hash)
  where source_invoice_key is not null and source_line_hash is not null;

alter table public.subcontract_job_costs
  add column if not exists production_operation_id uuid references public.production_operations(id) on delete restrict,
  add column if not exists manager_source_line_key text,
  add column if not exists manager_source_allocation_key text;
alter table public.production_cost_entries
  add column if not exists production_operation_id uuid references public.production_operations(id) on delete restrict,
  add column if not exists manager_source_line_key text,
  add column if not exists manager_source_allocation_key text;

create unique index if not exists subcontract_job_costs_manager_allocation_uq
  on public.subcontract_job_costs(manager_source_allocation_key)
  where manager_source_allocation_key is not null;
create unique index if not exists production_cost_entries_manager_allocation_uq
  on public.production_cost_entries(manager_source_allocation_key)
  where manager_source_allocation_key is not null;
create index if not exists subcontract_job_costs_production_operation_idx
  on public.subcontract_job_costs(production_operation_id)
  where production_operation_id is not null;
create index if not exists production_cost_entries_production_operation_idx
  on public.production_cost_entries(production_operation_id)
  where production_operation_id is not null;

create or replace function private.validate_manager_manufacturing_cost_operation_link()
returns trigger language plpgsql security definer set search_path=''
as $function$
declare v_operation record;
begin
  if new.production_operation_id is null then return new; end if;
  select production_order_id,subcontract_job_id into v_operation
  from public.production_operations where id=new.production_operation_id;
  if not found then raise exception 'The selected manufacturing operation does not exist' using errcode='23503'; end if;
  if new.destination_type='subcontract_job'
     and (v_operation.subcontract_job_id is distinct from new.subcontract_job_id or v_operation.production_order_id is not null) then
    raise exception 'The selected operation does not belong to this subcontract job' using errcode='23514';
  elsif new.destination_type='production_order'
     and (v_operation.production_order_id is distinct from new.production_order_id or v_operation.subcontract_job_id is not null) then
    raise exception 'The selected operation does not belong to this production order' using errcode='23514';
  elsif new.destination_type is null then
    raise exception 'Choose a production or subcontract destination before linking an operation' using errcode='23514';
  end if;
  return new;
end;
$function$;

drop trigger if exists manager_import_cost_operation_parent_guard on private.manager_import_manufacturing_costs;
create trigger manager_import_cost_operation_parent_guard
before insert or update of production_operation_id,destination_type,production_order_id,subcontract_job_id
on private.manager_import_manufacturing_costs
for each row execute function private.validate_manager_manufacturing_cost_operation_link();

revoke all on function private.validate_manager_manufacturing_cost_operation_link() from public,anon,authenticated;

-- Freight and purchase discounts are included only when their invoice has manufacturing cost lines.
-- The trigger works regardless of whether companion lines arrive before or after the manufacturing line.
create or replace function private.stage_manager_manufacturing_cost_source_row()
returns trigger language plpgsql security definer set search_path=''
as $function$
declare v_account text; v_has_manufacturing_component boolean;
begin
  if new.document_type<>'purchase_invoice' or new.document_subtype<>'manager-api2-line' then return new; end if;
  v_account:=coalesce(trim(new.raw_cells->>'account'),'');
  if v_account not in ('مصروفات التصنيع لدى الغير','نثريات انتاج','مصروفات شحن','خصومات المشتريات') then return new; end if;

  select exists(
    select 1 from private.manager_import_source_rows l
    where l.batch_id=new.batch_id and l.document_type='purchase_invoice' and l.document_subtype='manager-api2-line'
      and l.raw_cells->>'issueDate'=new.raw_cells->>'issueDate'
      and l.raw_cells->>'reference'=new.raw_cells->>'reference'
      and l.raw_cells->>'supplier'=new.raw_cells->>'supplier'
      and coalesce(trim(l.raw_cells->>'account'),'') in ('مصروفات التصنيع لدى الغير','نثريات انتاج')
  ) into v_has_manufacturing_component;

  if v_account in ('مصروفات التصنيع لدى الغير','نثريات انتاج') or v_has_manufacturing_component then
    insert into private.manager_import_manufacturing_costs(
      batch_id,source_row_number,source_invoice_reference,source_invoice_date,
      source_supplier_name,source_account,source_description,source_quantity,source_unit_price,
      source_amount,currency_code,component_type,source_sha256,source_line_hash,review_status,review_note
    )
    select l.batch_id,l.source_row_number,nullif(trim(l.raw_cells->>'reference'),''),
      nullif(l.raw_cells->>'issueDate','')::date,nullif(trim(l.raw_cells->>'supplier'),''),
      trim(l.raw_cells->>'account'),
      coalesce(nullif(trim(l.raw_cells->>'item'),''),nullif(trim(l.raw_cells->>'description'),''),trim(l.raw_cells->>'account')),
      nullif(trim(l.raw_cells->>'qty'),'')::numeric,nullif(l.raw_cells->'unitPrice'->>'value','')::numeric,
      (l.raw_cells->'amount'->>'value')::numeric,
      case when l.raw_cells->'amount'->>'currency'='001' then 'EGP' else coalesce(l.raw_cells->'amount'->>'currency','EGP') end,
      case trim(l.raw_cells->>'account')
        when 'مصروفات التصنيع لدى الغير' then 'outsourced_operation'
        when 'نثريات انتاج' then 'production_misc'
        when 'مصروفات شحن' then 'freight'
        when 'خصومات المشتريات' then 'purchase_discount'
      end,
      (select b.source_sha256 from private.manager_import_batches b where b.id=l.batch_id),
      md5(l.raw_cells::text),'pending_review',
      'معلق للمراجعة: يلزم ربط سطر المصدر بقيد الفاتورة وحساب المصروف وأمر/مرحلة التشغيل وتخصيص الخصم قبل التحميل'
    from private.manager_import_source_rows l
    where l.batch_id=new.batch_id and l.document_type='purchase_invoice' and l.document_subtype='manager-api2-line'
      and l.raw_cells->>'issueDate'=new.raw_cells->>'issueDate'
      and l.raw_cells->>'reference'=new.raw_cells->>'reference'
      and l.raw_cells->>'supplier'=new.raw_cells->>'supplier'
      and coalesce(trim(l.raw_cells->>'account'),'') in ('مصروفات التصنيع لدى الغير','نثريات انتاج','مصروفات شحن','خصومات المشتريات')
    on conflict(batch_id,source_row_number) do nothing;
  end if;
  return new;
end;
$function$;

revoke all on function private.stage_manager_manufacturing_cost_source_row() from public,anon,authenticated;

-- Refresh invoice/line identity after each source-row INSERT statement. This handles chunked uploads.
create or replace function private.refresh_manager_manufacturing_cost_source_identity()
returns trigger language plpgsql security definer set search_path=''
as $function$
declare v_batch_id uuid;
begin
  for v_batch_id in select distinct batch_id from new_rows where batch_id is not null loop
    with matched as (
      select l.batch_id,l.source_row_number,h.raw_cells->>'key' as invoice_key,
        count(*) over(partition by l.batch_id,l.source_row_number) as header_matches,
        md5(l.raw_cells::text) as line_hash,b.source_sha256
      from private.manager_import_source_rows l
      join private.manager_import_batches b on b.id=l.batch_id
      join private.manager_import_source_rows h
        on h.batch_id=l.batch_id and h.document_type='purchase_invoice' and h.document_subtype='manager-api2-header'
       and h.raw_cells->>'issueDate'=l.raw_cells->>'issueDate'
       and h.raw_cells->>'reference'=l.raw_cells->>'reference'
       and h.raw_cells->>'supplier'=l.raw_cells->>'supplier'
      where l.batch_id=v_batch_id and l.document_type='purchase_invoice' and l.document_subtype='manager-api2-line'
    ),
    ranked as (
      select m.batch_id,m.source_row_number,m.invoice_key,m.line_hash,m.source_sha256,
        row_number() over(partition by m.batch_id,m.invoice_key order by m.source_row_number)::integer as line_index
      from matched m where m.header_matches=1 and nullif(m.invoice_key,'') is not null
    )
    update private.manager_import_manufacturing_costs c
    set source_invoice_key=r.invoice_key,source_line_index=r.line_index,
        source_line_key=r.invoice_key||':line:'||r.line_index::text,
        source_line_hash=r.line_hash,source_sha256=r.source_sha256
    from ranked r where c.batch_id=r.batch_id and c.source_row_number=r.source_row_number;

    with duplicate_candidates as (
      select c.id as current_id,p.id as prior_id,p.source_line_hash as prior_hash,c.source_line_hash as current_hash,
        row_number() over(partition by c.id order by p.created_at,p.id) as duplicate_rank
      from private.manager_import_manufacturing_costs c
      join private.manager_import_manufacturing_costs p
        on p.source_invoice_key=c.source_invoice_key
       and (p.source_line_index=c.source_line_index or p.source_line_hash=c.source_line_hash)
       and p.batch_id<>c.batch_id
       and (p.created_at<c.created_at or (p.created_at=c.created_at and p.id<c.id))
      where c.batch_id=v_batch_id and c.source_invoice_key is not null and c.review_status<>'loaded'
    )
    update private.manager_import_manufacturing_costs c
    set duplicate_of_id=d.prior_id,review_status='held',
        review_note=case when d.prior_hash=d.current_hash
          then 'معلق: سطر المصدر مكرر من دفعة سابقة؛ يمنع تحميله مرة أخرى'
          else 'معلق: سطر الفاتورة تغير بين دفعتين؛ يلزم فحص الفروقات قبل أي تحميل' end
    from duplicate_candidates d where d.duplicate_rank=1 and c.id=d.current_id;
  end loop;
  return null;
end;
$function$;

drop trigger if exists manager_import_refresh_manufacturing_cost_identity on private.manager_import_source_rows;
create trigger manager_import_refresh_manufacturing_cost_identity
after insert on private.manager_import_source_rows
referencing new table as new_rows
for each statement execute function private.refresh_manager_manufacturing_cost_source_identity();

revoke all on function private.refresh_manager_manufacturing_cost_source_identity() from public,anon,authenticated;

create or replace function private.get_manager_import_manufacturing_cost_review_impl(p_batch_id uuid,p_branch_id uuid)
returns jsonb language plpgsql security definer set search_path=''
as $function$
declare v_batch record; v_rows jsonb; v_total integer; v_pending integer; v_duplicates integer;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if not private.has_permission('settings.company.manage',p_branch_id) then
    raise exception 'Settings management permission is required' using errcode='42501';
  end if;
  select * into v_batch from private.manager_import_batches b
  where b.id=p_batch_id and b.imported_by=auth.uid();
  if not found then raise exception 'Import batch not found or not accessible' using errcode='P0002'; end if;

  select count(*),count(*) filter(where review_status in ('pending_review','linked')),
    count(*) filter(where duplicate_of_id is not null)
  into v_total,v_pending,v_duplicates
  from private.manager_import_manufacturing_costs c where c.batch_id=p_batch_id;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id',c.id,'source_row_number',c.source_row_number,'source_invoice_reference',c.source_invoice_reference,
    'source_invoice_date',c.source_invoice_date,'source_supplier_name',c.source_supplier_name,
    'source_account',c.source_account,'component_type',c.component_type,'source_description',c.source_description,
    'source_quantity',c.source_quantity,'source_unit_price',c.source_unit_price,'source_amount',c.source_amount,
    'currency_code',c.currency_code,'source_invoice_key',c.source_invoice_key,'source_line_index',c.source_line_index,
    'source_line_key',c.source_line_key,'review_status',c.review_status,'review_note',c.review_note,
    'is_duplicate',c.duplicate_of_id is not null,'source_journal_linked',c.source_journal_id is not null,
    'expense_account_linked',c.source_expense_account_id is not null,'operation_linked',c.production_operation_id is not null,
    'clearing_journal_linked',c.clearing_journal_id is not null
  ) order by c.source_invoice_date desc,c.source_invoice_reference,c.source_row_number),'[]'::jsonb)
  into v_rows from private.manager_import_manufacturing_costs c where c.batch_id=p_batch_id;

  return jsonb_build_object('batch_id',p_batch_id,'total_rows',v_total,'pending_rows',v_pending,'duplicate_rows',v_duplicates,'rows',v_rows);
end;
$function$;

create or replace function public.get_manager_import_manufacturing_cost_review(p_batch_id uuid,p_branch_id uuid)
returns jsonb language sql security invoker set search_path=''
as $function$
  select private.get_manager_import_manufacturing_cost_review_impl($1,$2);
$function$;

revoke all on function private.get_manager_import_manufacturing_cost_review_impl(uuid,uuid) from public,anon;
grant execute on function private.get_manager_import_manufacturing_cost_review_impl(uuid,uuid) to authenticated;
revoke all on function public.get_manager_import_manufacturing_cost_review(uuid,uuid) from public,anon;
grant execute on function public.get_manager_import_manufacturing_cost_review(uuid,uuid) to authenticated;

comment on table private.manager_import_manufacturing_costs is
 'Review-only ledger for manufacturing, production petty expense, freight and purchase-discount components. Source identity and duplicate lineage are retained. No row may be loaded until source journal/account and exact production operation are linked and cost plus clearing journals are created atomically.';

commit;
