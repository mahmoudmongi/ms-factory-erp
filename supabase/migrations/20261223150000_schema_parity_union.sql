-- Schema parity union: Test and Production converge on the same public/private objects.
-- Forward-only; idempotent where PostgreSQL permits. No business data is changed.
begin;
alter table public.journals add column if not exists created_at timestamp with time zone not null default now();
alter table public.stock_movements add column if not exists created_at timestamp with time zone not null default now();
set check_function_bodies = off;
CREATE OR REPLACE FUNCTION private.mgr_import_cash_gl(p_batch uuid, p_key text, p_entity text, p_doctype text, p_number text, p_date date, p_cash_key text, p_amount numeric, p_notes text, p_gl jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_org constant uuid := '23de778d-b852-42d5-9403-da2b56849425';
  v_br constant uuid := '614f90b7-0da2-4d21-9e5d-d795d775a9d8';
  v_cb uuid; v_ba uuid; v_method text; v_inv_type text; v_kinds text[];
  v_party uuid; v_need numeric; v_rec record; v_take numeric;
  v_ids uuid[] := '{}'; v_amts numeric[] := '{}'; v_i int; v_found boolean;
  v_seed_json jsonb := '[]'::jsonb; v_gl_json jsonb := '[]'::jsonb; v_line jsonb; v_acct uuid; v_cid uuid;
begin
  if exists(select 1 from private.manager_import_entity_map where batch_id=p_batch and source_key=p_key) then
    return;
  end if;
  begin
    select target_id into v_cb from private.manager_import_entity_map
      where batch_id=p_batch and entity_type='cash_box' and source_key=p_cash_key;
    if v_cb is not null then v_method:='cash';
    else
      select target_id into v_ba from private.manager_import_entity_map
        where batch_id=p_batch and entity_type='bank_account' and source_key=p_cash_key;
      if v_ba is null then raise exception 'cash source not mapped: %', p_cash_key; end if;
      v_method:='bank';
    end if;
    if p_doctype='receipt' then v_inv_type:='sales_invoice'; v_kinds:=array['customer','both'];
    else v_inv_type:='purchase_invoice'; v_kinds:=array['supplier','both','subcontractor']; end if;
    for v_line in select value from jsonb_array_elements(coalesce(p_gl,'[]'::jsonb)) loop
      select id into v_acct from public.chart_of_accounts
        where organization_id=v_org and account_code=v_line->>'code' and is_active and allow_posting;
      if v_acct is null then raise exception 'GL account not found: %', v_line->>'code'; end if;
      v_gl_json := v_gl_json || jsonb_build_array(jsonb_build_object(
        'account_id',v_acct,'allocated_amount',(v_line->>'amt')::numeric,
        'memo',left(coalesce(v_line->>'memo',p_notes,''),120)));
    end loop;
    select sub.party_id into v_party from (
      select d.party_id, sum(greatest(0,
        coalesce((select sum(line_total) from public.document_lines where document_id=d.id),0)
        - coalesce((select sum(a.allocated_amount) from public.cash_document_allocations a join public.cash_documents cd on cd.id=a.cash_document_id where a.invoice_document_id=d.id and cd.status<>'cancelled'),0)
        - case when v_inv_type='sales_invoice'
            then coalesce((select sum(r.total_amount) from public.sales_returns r where r.sales_invoice_document_id=d.id and r.status='posted'),0)
            else coalesce((select sum(r.total_amount) from public.purchase_returns r where r.purchase_invoice_document_id=d.id and r.status='posted'),0) end
      )) as tot
      from public.documents d join public.parties pt on pt.id=d.party_id
      where d.document_type=v_inv_type and d.status='posted' and d.currency_code='EGP'
        and pt.party_kind=any(v_kinds) and pt.is_active
      group by d.party_id
    ) sub order by case when sub.tot>=p_amount then 0 else 1 end, sub.tot desc limit 1;
    if v_party is null then raise exception 'no seed party for GL voucher'; end if;
    v_need := p_amount;
    for v_rec in
      select d.id as inv_id, greatest(0,
        coalesce((select sum(line_total) from public.document_lines where document_id=d.id),0)
        - coalesce((select sum(a.allocated_amount) from public.cash_document_allocations a join public.cash_documents cd on cd.id=a.cash_document_id where a.invoice_document_id=d.id and cd.status<>'cancelled'),0)
        - case when v_inv_type='sales_invoice'
            then coalesce((select sum(r.total_amount) from public.sales_returns r where r.sales_invoice_document_id=d.id and r.status='posted'),0)
            else coalesce((select sum(r.total_amount) from public.purchase_returns r where r.purchase_invoice_document_id=d.id and r.status='posted'),0) end
      ) as outst2
      from public.documents d
      where d.party_id=v_party and d.document_type=v_inv_type and d.status='posted' and d.currency_code='EGP'
      order by d.document_date, d.document_number::numeric
    loop
      if v_need<=0 then exit; end if;
      v_take := least(v_rec.outst2, v_need);
      if v_take>0 then
        v_ids:=v_ids||v_rec.inv_id; v_amts:=v_amts||v_take; v_need:=v_need-v_take;
      end if;
    end loop;
    if v_need>0.005 then raise exception 'no seed invoice capacity: remaining % of %', v_need, p_amount; end if;
    for v_i in 1..coalesce(array_length(v_ids,1),0) loop
      v_seed_json := v_seed_json || jsonb_build_array(jsonb_build_object('invoice_document_id',v_ids[v_i],'allocated_amount',v_amts[v_i]));
    end loop;
    v_cid := private.create_cash_document_draft_impl(v_org,v_br,p_doctype,p_number,p_date,v_party,v_method,v_cb,v_ba,'EGP',1,p_amount,null,left(coalesce(p_notes,''),200),v_seed_json);
    perform private.update_cash_document_draft_match_multi(v_cid,null,'[]'::jsonb,v_gl_json);
    perform private.approve_cash_document_impl(v_cid);
    perform private.post_cash_document_impl(v_cid);
    insert into private.manager_import_entity_map(batch_id,entity_type,source_key,target_table,target_id)
    values(p_batch,p_entity,p_key,'cash_documents',v_cid);
  exception when others then
    insert into private.manager_import_exceptions(batch_id,source_key,kind,error)
    values(p_batch,p_key,p_entity,SQLERRM);
  end;
end $function$
;

CREATE OR REPLACE FUNCTION private.mgr_import_cash_invoice(p_batch uuid, p_key text, p_entity text, p_doctype text, p_number text, p_date date, p_party_key text, p_cash_key text, p_amount numeric, p_notes text, p_segments jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_org constant uuid := '23de778d-b852-42d5-9403-da2b56849425';
  v_br constant uuid := '614f90b7-0da2-4d21-9e5d-d795d775a9d8';
  v_party uuid; v_cb uuid; v_ba uuid; v_method text; v_inv_type text; v_kind text;
  v_ids uuid[] := '{}'; v_amts numeric[] := '{}'; v_idx int; v_found boolean;
  v_seg jsonb; v_inv uuid; v_seg_amt numeric; v_fifo_amt numeric := 0; v_take numeric;
  v_rec record; v_alloc_json jsonb := '[]'::jsonb; v_cid uuid; v_i int;
  v_alloc_amt numeric; v_jid2 uuid; v_cash_gl uuid; v_ctrl uuid; v_jlines jsonb;
begin
  if exists(select 1 from private.manager_import_entity_map where batch_id=p_batch and source_key=p_key) then
    return;
  end if;
  begin
    select target_id into v_party from private.manager_import_entity_map
      where batch_id=p_batch and entity_type='party' and source_key=p_party_key;
    if v_party is null then raise exception 'party not mapped: %', p_party_key; end if;
    select target_id into v_cb from private.manager_import_entity_map
      where batch_id=p_batch and entity_type='cash_box' and source_key=p_cash_key;
    if v_cb is not null then v_method:='cash';
    else
      select target_id into v_ba from private.manager_import_entity_map
        where batch_id=p_batch and entity_type='bank_account' and source_key=p_cash_key;
      if v_ba is null then raise exception 'cash source not mapped: %', p_cash_key; end if;
      v_method:='bank';
    end if;
    v_inv_type := case when p_doctype='receipt' then 'sales_invoice' else 'purchase_invoice' end;
    v_kind := v_inv_type;
    for v_seg in select value from jsonb_array_elements(coalesce(p_segments,'[]'::jsonb)) loop
      v_seg_amt := (v_seg->>'amt')::numeric;
      if v_seg_amt<=0 then continue; end if;
      if nullif(v_seg->>'inv_key','') is not null then
        select d.id into v_inv from public.documents d
          join private.manager_import_entity_map m on m.target_id=d.id
          where m.batch_id=p_batch and m.entity_type=v_inv_type and m.source_key=v_seg->>'inv_key'
            and d.party_id=v_party and d.status='posted';
        if v_inv is null then
          v_fifo_amt := v_fifo_amt + v_seg_amt; continue;
        end if;
        select greatest(0,
          coalesce((select sum(line_total) from public.document_lines where document_id=v_inv),0)
          - coalesce((select sum(a.allocated_amount) from public.cash_document_allocations a join public.cash_documents cd on cd.id=a.cash_document_id where a.invoice_document_id=v_inv and cd.status<>'cancelled' and cd.id<>coalesce(v_cid,'00000000-0000-0000-0000-000000000000'::uuid)),0)
          - case when v_inv_type='sales_invoice'
              then coalesce((select sum(r.total_amount) from public.sales_returns r where r.sales_invoice_document_id=v_inv and r.status='posted'),0)
              else coalesce((select sum(r.total_amount) from public.purchase_returns r where r.purchase_invoice_document_id=v_inv and r.status='posted'),0) end
          + coalesce((select sum(a2.allocated_amount) from public.cash_document_return_allocations a2 join public.cash_documents cd2 on cd2.id=a2.cash_document_id where cd2.status in ('draft','approved','posted') and ((v_inv_type='sales_invoice' and exists(select 1 from public.sales_returns sr where sr.id=a2.sales_return_id and sr.sales_invoice_document_id=v_inv)) or (v_inv_type='purchase_invoice' and exists(select 1 from public.purchase_returns pr where pr.id=a2.purchase_return_id and pr.purchase_invoice_document_id=v_inv)))),0)
        ) into v_take;
        v_take := least(v_take, v_seg_amt);
        if v_take>0 then
          v_found:=false;
          for v_i in 1..coalesce(array_length(v_ids,1),0) loop
            if v_ids[v_i]=v_inv then v_amts[v_i]:=v_amts[v_i]+v_take; v_found:=true; end if;
          end loop;
          if not v_found then v_ids:=v_ids||v_inv; v_amts:=v_amts||v_take; end if;
        end if;
        v_fifo_amt := v_fifo_amt + (v_seg_amt - v_take);
      else
        v_fifo_amt := v_fifo_amt + v_seg_amt;
      end if;
    end loop;
    if v_fifo_amt>0 then
      for v_rec in
        select d.id as inv_id,
          greatest(0,
            coalesce((select sum(line_total) from public.document_lines where document_id=d.id),0)
            - coalesce((select sum(a.allocated_amount) from public.cash_document_allocations a join public.cash_documents cd on cd.id=a.cash_document_id where a.invoice_document_id=d.id and cd.status<>'cancelled'),0)
            - case when v_inv_type='sales_invoice'
                then coalesce((select sum(r.total_amount) from public.sales_returns r where r.sales_invoice_document_id=d.id and r.status='posted'),0)
                else coalesce((select sum(r.total_amount) from public.purchase_returns r where r.purchase_invoice_document_id=d.id and r.status='posted'),0) end
          ) as outst2
        from public.documents d
        where d.party_id=v_party and d.document_type=v_inv_type and d.status='posted' and d.currency_code='EGP'
        order by case when d.document_date<=p_date then 0 else 1 end, d.document_date, d.document_number::numeric
      loop
        if v_fifo_amt<=0 then exit; end if;
        v_take := v_rec.outst2;
        -- subtract reductions already applied in v_ids for this invoice during this call
        for v_i in 1..coalesce(array_length(v_ids,1),0) loop
          if v_ids[v_i]=v_rec.inv_id then v_take:=v_take-v_amts[v_i]; end if;
        end loop;
        v_take := least(greatest(v_take,0), v_fifo_amt);
        if v_take>0 then
          v_found:=false;
          for v_i in 1..coalesce(array_length(v_ids,1),0) loop
            if v_ids[v_i]=v_rec.inv_id then v_amts[v_i]:=v_amts[v_i]+v_take; v_found:=true; end if;
          end loop;
          if not v_found then v_ids:=v_ids||v_rec.inv_id; v_amts:=v_amts||v_take; end if;
          v_fifo_amt := v_fifo_amt - v_take;
        end if;
      end loop;
    end if;
    v_alloc_amt := p_amount - v_fifo_amt;
    for v_i in 1..coalesce(array_length(v_ids,1),0) loop
      v_alloc_json := v_alloc_json || jsonb_build_array(jsonb_build_object('invoice_document_id',v_ids[v_i],'allocated_amount',v_amts[v_i]));
    end loop;
    v_jid2 := null;
    if v_fifo_amt > 0.005 then
      if v_method='cash' then
        select gl_account_id into v_cash_gl from public.cash_boxes where id=v_cb;
      else
        select gl_account_id into v_cash_gl from public.bank_accounts where id=v_ba;
      end if;
      select id into v_ctrl from public.chart_of_accounts
        where organization_id=v_org and account_code=case when p_doctype='receipt' then '1200' else '2100' end;
      if v_cash_gl is null or v_ctrl is null then
        raise exception 'cannot build companion journal: cash_gl=% ctrl=%', v_cash_gl, v_ctrl;
      end if;
      if p_doctype='receipt' then
        v_jlines := jsonb_build_array(
          jsonb_build_object('account_id',v_cash_gl,'debit',v_fifo_amt,'credit',0,'description',left(coalesce(p_notes,'')||' (AR companion)',200)),
          jsonb_build_object('account_id',v_ctrl,'debit',0,'credit',v_fifo_amt,'description',left(coalesce(p_notes,'')||' (AR companion)',200)));
      else
        v_jlines := jsonb_build_array(
          jsonb_build_object('account_id',v_ctrl,'debit',v_fifo_amt,'credit',0,'description',left(coalesce(p_notes,'')||' (AP companion)',200)),
          jsonb_build_object('account_id',v_cash_gl,'debit',0,'credit',v_fifo_amt,'description',left(coalesce(p_notes,'')||' (AP companion)',200)));
      end if;
      v_jid2 := private.create_journal_draft_impl(v_org,v_br,left(p_number,28)||'J',p_date,left(coalesce(p_notes,'')||' (companion journal)',200),v_jlines);
      perform private.post_journal_impl(v_jid2);
    end if;
    v_cid := null;
    if v_alloc_amt > 0.005 then
      if jsonb_array_length(v_alloc_json)=0 then raise exception 'no allocations built for allocated amount %', v_alloc_amt; end if;
      v_cid := private.create_cash_document_draft_impl(v_org,v_br,p_doctype,p_number,p_date,v_party,v_method,v_cb,v_ba,'EGP',1,v_alloc_amt,null,left(coalesce(p_notes,''),200),v_alloc_json);
      perform private.approve_cash_document_impl(v_cid);
      perform private.post_cash_document_impl(v_cid);
      insert into private.manager_import_entity_map(batch_id,entity_type,source_key,target_table,target_id)
      values(p_batch,p_entity,p_key,'cash_documents',v_cid);
    end if;
    if v_jid2 is not null then
      if v_cid is null then
        insert into private.manager_import_entity_map(batch_id,entity_type,source_key,target_table,target_id)
        values(p_batch,p_entity,p_key,'journals',v_jid2);
      else
        insert into private.manager_import_entity_map(batch_id,entity_type,source_key,target_table,target_id)
        values(p_batch,'journal_companion',p_key||'#apj','journals',v_jid2);
      end if;
    end if;
    if v_cid is null and v_jid2 is null then raise exception 'nothing posted for amount %', p_amount; end if;
  exception when others then
    insert into private.manager_import_exceptions(batch_id,source_key,kind,error)
    values(p_batch,p_key,p_entity,SQLERRM);
  end;
end $function$
;

CREATE OR REPLACE FUNCTION private.mgr_import_journal(p_batch uuid, p_key text, p_number text, p_date date, p_desc text, p_lines jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_org constant uuid := '23de778d-b852-42d5-9403-da2b56849425';
  v_br constant uuid := '614f90b7-0da2-4d21-9e5d-d795d775a9d8';
  v_lines jsonb := '[]'::jsonb; v_line jsonb; v_acct uuid; v_kind text; v_jid uuid;
  v_dr numeric; v_cr numeric;
begin
  if exists(select 1 from private.manager_import_entity_map where batch_id=p_batch and source_key=p_key) then
    return;
  end if;
  begin
    for v_line in select value from jsonb_array_elements(coalesce(p_lines,'[]'::jsonb)) loop
      v_dr := coalesce((v_line->>'dr')::numeric,0);
      v_cr := coalesce((v_line->>'cr')::numeric,0);
      if v_dr=0 and v_cr=0 then continue; end if;
      v_acct := null;
      if v_line->>'code' is not null then
        select id into v_acct from public.chart_of_accounts
          where organization_id=v_org and account_code=v_line->>'code';
      elsif v_line->>'cash' is not null then
        select cb.gl_account_id into v_acct from public.cash_boxes cb
          join private.manager_import_entity_map m on m.target_id=cb.id
          where m.batch_id=p_batch and m.entity_type='cash_box' and m.source_key=v_line->>'cash';
        if v_acct is null then
          select ba.gl_account_id into v_acct from public.bank_accounts ba
            join private.manager_import_entity_map m on m.target_id=ba.id
            where m.batch_id=p_batch and m.entity_type='bank_account' and m.source_key=v_line->>'cash';
        end if;
      elsif v_line->>'item' is not null then
        select p.product_kind into v_kind from public.products p
          join private.manager_import_entity_map m on m.target_id=p.id
          where m.batch_id=p_batch and m.entity_type='product' and m.source_key=v_line->>'item';
        select id into v_acct from public.chart_of_accounts
          where organization_id=v_org and account_code=case v_kind
            when 'finished_good' then '1320' when 'purchased_good' then '1330' else '1300' end;
      end if;
      if v_acct is null then
        raise exception 'unresolved account for line code=% cash=% item=%', coalesce(v_line->>'code','-'), coalesce(v_line->>'cash','-'), coalesce(v_line->>'item','-');
      end if;
      v_lines := v_lines || jsonb_build_array(jsonb_build_object(
        'account_id',v_acct,'debit',v_dr,'credit',v_cr,
        'description',coalesce(nullif(v_line->>'desc',''),p_desc)));
    end loop;
    if jsonb_array_length(v_lines)<2 then
      raise exception 'journal has fewer than 2 effective lines';
    end if;
    v_jid := private.create_journal_draft_impl(v_org,v_br,p_number,p_date,p_desc,v_lines);
    perform private.post_journal_impl(v_jid);
    insert into private.manager_import_entity_map(batch_id,entity_type,source_key,target_table,target_id)
    values(p_batch,'journal',p_key,'journals',v_jid);
  exception when others then
    insert into private.manager_import_exceptions(batch_id,source_key,kind,error)
    values(p_batch,p_key,'journal',SQLERRM);
  end;
end $function$
;

CREATE OR REPLACE FUNCTION private.mgr_import_production(p_batch uuid, p_key text, p_ref text, p_date date, p_supplier_guid text, p_finished_guid text, p_finished_qty numeric, p_dispatch_wh_code text, p_receipt_wh_code text, p_materials jsonb, p_costs jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_org constant uuid := '23de778d-b852-42d5-9403-da2b56849425';
  v_br constant uuid := '614f90b7-0da2-4d21-9e5d-d795d775a9d8';
  v_job uuid; v_status text; v_finished uuid; v_supplier uuid; v_dwh uuid; v_rwh uuid;
  v_line jsonb; v_mat record; v_mats jsonb := '[]'::jsonb; v_lines jsonb := '[]'::jsonb;
  v_total numeric := 0; v_jl jsonb := '[]'::jsonb; v_jid uuid;
  v_count uuid; v_cline uuid; v_unit numeric; v_pid uuid; v_cl record;
begin
  -- Component-less production order (Manager ref 22, leftover pieces):
  -- native stock-count adjustment in, then reclass the gain against the
  -- subcontract expense already booked by the purchase companion journal.
  if coalesce(jsonb_array_length(coalesce(p_materials,'[]'::jsonb)),0)=0 then
    if exists(select 1 from private.manager_import_entity_map where batch_id=p_batch and source_key=p_key) then
      return;
    end if;
    select target_id into v_finished from private.manager_import_entity_map
      where batch_id=p_batch and entity_type='product' and source_key=p_finished_guid;
    if v_finished is null then
      select id into v_finished from public.products where organization_id=v_org
        and sku='MGR-'||upper(substr(replace(p_finished_guid,'-',''),1,12));
    end if;
    select target_id into v_rwh from private.manager_import_entity_map
      where batch_id=p_batch and entity_type='warehouse' and source_key=p_receipt_wh_code;
    if v_rwh is null then
      select id into v_rwh from public.warehouses where branch_id=v_br and code=p_receipt_wh_code;
    end if;
    select coalesce(sum((c->>'amt')::numeric),0) into v_total
      from jsonb_array_elements(coalesce(p_costs,'[]'::jsonb)) c;
    if v_finished is null or v_rwh is null or v_total<=0 or p_finished_qty<=0 then
      insert into private.manager_import_exceptions(batch_id,source_key,kind,error)
      values(p_batch,p_key,'production_stock_count','unresolved finished/warehouse or zero cost');
      return;
    end if;
    v_unit := v_total / p_finished_qty;
    begin
      v_count := private.create_stock_count_draft_impl(v_org,v_br,v_rwh,'MGR-PO-'||p_ref,current_date,
        'Manager production order ref '||p_ref||' (no components)');
      v_cline := private.add_stock_count_line_impl(v_count,v_finished,null,v_unit);
      perform private.update_stock_count_line_impl(v_cline,p_finished_qty,v_unit,null);
      for v_cl in select * from public.stock_count_lines where stock_count_id=v_count and counted_quantity is null loop
        perform private.update_stock_count_line_impl(v_cl.id,v_cl.system_quantity,null,null);
      end loop;
      perform private.post_stock_count_impl(v_count);
      insert into private.manager_import_entity_map(batch_id,entity_type,source_key,target_table,target_id)
      values(p_batch,'stock_count',p_key,'stock_counts',v_count);
    exception when others then
      insert into private.manager_import_exceptions(batch_id,source_key,kind,error)
      values(p_batch,p_key,'production_stock_count',SQLERRM);
      return;
    end;
    begin
      v_jl := jsonb_build_array(jsonb_build_object(
        'account_id',(select id from public.chart_of_accounts where organization_id=v_org and account_code='4900'),
        'debit',v_total,'credit',0,'description','Manager production ref '||p_ref||' subcontract capitalization'));
      for v_cl in
        select code, sum(amt) amt from (
          select c->>'code' code, (c->>'amt')::numeric amt
          from jsonb_array_elements(coalesce(p_costs,'[]'::jsonb)) c
        ) s group by code loop
        v_jl := v_jl || jsonb_build_array(jsonb_build_object(
          'account_id',(select id from public.chart_of_accounts where organization_id=v_org and account_code=v_cl.code),
          'debit',0,'credit',v_cl.amt,'description','Manager production ref '||p_ref||' subcontract capitalization'));
      end loop;
      v_jid := private.create_journal_draft_impl(v_org,v_br,'MGRJV-PROD-'||p_ref,p_date,
        'استيراد Manager: رأسملة تكلفة تصنيع أمر إنتاج رقم '||p_ref,v_jl);
      perform private.post_journal_impl(v_jid);
      insert into private.manager_import_entity_map(batch_id,entity_type,source_key,target_table,target_id)
      values(p_batch,'production_reclass',p_key||':reclass','journals',v_jid);
    exception when others then
      insert into private.manager_import_exceptions(batch_id,source_key,kind,error)
      values(p_batch,p_key||':reclass','production_reclass',SQLERRM);
    end;
    return;
  end if;

  select target_id into v_job from private.manager_import_entity_map
    where batch_id=p_batch and entity_type='subcontract_job' and source_key=p_key;
  select target_id into v_supplier from private.manager_import_entity_map
    where batch_id=p_batch and entity_type='party' and source_key=p_supplier_guid;
  if v_supplier is null then
    select id into v_supplier from public.parties where organization_id=v_org
      and party_code='MGR-'||upper(substr(replace(p_supplier_guid,'-',''),1,12));
  end if;
  select target_id into v_finished from private.manager_import_entity_map
    where batch_id=p_batch and entity_type='product' and source_key=p_finished_guid;
  if v_finished is null then
    select id into v_finished from public.products where organization_id=v_org
      and sku='MGR-'||upper(substr(replace(p_finished_guid,'-',''),1,12));
  end if;
  select target_id into v_dwh from private.manager_import_entity_map
    where batch_id=p_batch and entity_type='warehouse' and source_key=p_dispatch_wh_code;
  if v_dwh is null then
    select id into v_dwh from public.warehouses where branch_id=v_br and code=p_dispatch_wh_code;
  end if;
  select target_id into v_rwh from private.manager_import_entity_map
    where batch_id=p_batch and entity_type='warehouse' and source_key=p_receipt_wh_code;
  if v_rwh is null then
    select id into v_rwh from public.warehouses where branch_id=v_br and code=p_receipt_wh_code;
  end if;
  if v_supplier is null or v_finished is null or v_dwh is null or v_rwh is null then
    insert into private.manager_import_exceptions(batch_id,source_key,kind,error)
    values(p_batch,p_key,'subcontract_job','unresolved supplier/product/warehouse');
    return;
  end if;

  if v_job is null then
    begin
      for v_line in select value from jsonb_array_elements(p_materials) loop
        select target_id into v_pid from private.manager_import_entity_map
          where batch_id=p_batch and entity_type='product' and source_key=v_line->>'guid';
        if v_pid is null then
          select id into v_pid from public.products where organization_id=v_org
            and sku='MGR-'||upper(substr(replace(v_line->>'guid','-',''),1,12));
        end if;
        if v_pid is null then raise exception 'material product not found %', v_line->>'guid'; end if;
        v_mats := v_mats || jsonb_build_array(jsonb_build_object(
          'material_product_id',v_pid,'quantity',(v_line->>'qty')::numeric));
      end loop;
      v_job := private.create_subcontract_job_impl(v_org,v_br,'MGR-PO-'||p_ref,v_supplier,v_finished,
        p_finished_qty,p_date,v_mats);
      insert into private.manager_import_entity_map(batch_id,entity_type,source_key,target_table,target_id)
      values(p_batch,'subcontract_job',p_key,'subcontract_jobs',v_job);
    exception when others then
      insert into private.manager_import_exceptions(batch_id,source_key,kind,error)
      values(p_batch,p_key,'subcontract_job',SQLERRM);
      return;
    end;
  end if;

  select status into v_status from public.subcontract_jobs where id=v_job;
  if v_status='draft' then
    begin
      perform private.dispatch_subcontract_materials_impl(v_job,v_dwh);
    exception when others then
      insert into private.manager_import_exceptions(batch_id,source_key,kind,error)
      values(p_batch,p_key,'subcontract_pending',SQLERRM);
      return;
    end;
    select status into v_status from public.subcontract_jobs where id=v_job;
  end if;

  if v_status='in_progress' then
    begin
      for v_mat in select * from public.subcontract_job_materials where subcontract_job_id=v_job loop
        v_lines := v_lines || jsonb_build_array(jsonb_build_object(
          'material_id',v_mat.id,'consumed_quantity',v_mat.sent_quantity,
          'returned_quantity',0,'waste_quantity',0));
      end loop;
      perform private.record_subcontract_material_usage_impl(v_job,v_lines);
    exception when others then
      insert into private.manager_import_exceptions(batch_id,source_key,kind,error)
      values(p_batch,p_key,'subcontract_usage',SQLERRM);
      return;
    end;
    select status into v_status from public.subcontract_jobs where id=v_job;
  end if;

  if jsonb_array_length(coalesce(p_costs,'[]'::jsonb))>0
     and not exists(select 1 from public.subcontract_job_costs where subcontract_job_id=v_job) then
    begin
      for v_line in select value from jsonb_array_elements(p_costs) loop
        if coalesce((v_line->>'amt')::numeric,0)>0 then
          perform private.add_subcontract_job_cost_impl(v_job,v_line->>'type',
            'Manager production ref '||p_ref||' '||(v_line->>'code'),(v_line->>'amt')::numeric,'EGP',1,p_date);
        end if;
      end loop;
    exception when others then
      insert into private.manager_import_exceptions(batch_id,source_key,kind,error)
      values(p_batch,p_key,'subcontract_cost',SQLERRM);
      return;
    end;
  end if;

  if jsonb_array_length(coalesce(p_costs,'[]'::jsonb))>0
     and not exists(select 1 from private.manager_import_entity_map
       where batch_id=p_batch and source_key=p_key||':reclass') then
    begin
      select coalesce(sum((c->>'amt')::numeric),0) into v_total
        from jsonb_array_elements(p_costs) c;
      v_jl := jsonb_build_array(jsonb_build_object(
        'account_id',(select id from public.chart_of_accounts where organization_id=v_org and account_code='2210'),
        'debit',v_total,'credit',0,'description','Manager production ref '||p_ref||' subcontract settlement'));
      for v_cl in
        select code, sum(amt) amt from (
          select c->>'code' code, (c->>'amt')::numeric amt
          from jsonb_array_elements(p_costs) c where coalesce((c->>'amt')::numeric,0)>0
        ) s group by code loop
        v_jl := v_jl || jsonb_build_array(jsonb_build_object(
          'account_id',(select id from public.chart_of_accounts where organization_id=v_org and account_code=v_cl.code),
          'debit',0,'credit',v_cl.amt,'description','Manager production ref '||p_ref||' subcontract settlement'));
      end loop;
      v_jid := private.create_journal_draft_impl(v_org,v_br,'MGRJV-PROD-'||p_ref,p_date,
        'استيراد Manager: تسوية تكلفة تصنيع لدى الغير لأمر إنتاج رقم '||p_ref,v_jl);
      perform private.post_journal_impl(v_jid);
      insert into private.manager_import_entity_map(batch_id,entity_type,source_key,target_table,target_id)
      values(p_batch,'production_reclass',p_key||':reclass','journals',v_jid);
    exception when others then
      insert into private.manager_import_exceptions(batch_id,source_key,kind,error)
      values(p_batch,p_key||':reclass','production_reclass',SQLERRM);
    end;
  end if;

  select status into v_status from public.subcontract_jobs where id=v_job;
  if v_status='ready_to_receive' then
    begin
      perform private.receive_subcontract_output_impl(v_job,v_rwh,p_finished_qty,p_finished_qty,0,p_date,
        'Manager production order ref '||p_ref);
    exception when others then
      insert into private.manager_import_exceptions(batch_id,source_key,kind,error)
      values(p_batch,p_key,'subcontract_receipt',SQLERRM);
    end;
  end if;
end $function$
;

CREATE OR REPLACE FUNCTION private.mgr_import_purchase_return(p_batch uuid, p_key text, p_return_number text, p_date date, p_invoice_key text, p_warehouse_code text, p_lines jsonb, p_notes text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_org constant uuid := '23de778d-b852-42d5-9403-da2b56849425';
  v_br constant uuid := '614f90b7-0da2-4d21-9e5d-d795d775a9d8';
  v_doc uuid; v_wh uuid; v_ret uuid; v_lines jsonb := '[]'::jsonb;
  v_line jsonb; v_prod uuid; v_remaining numeric; v_take numeric; v_alloc record;
begin
  if exists(select 1 from private.manager_import_entity_map where batch_id=p_batch and source_key=p_key) then
    return;
  end if;

  select target_id into v_doc from private.manager_import_entity_map
    where batch_id=p_batch and entity_type='purchase_invoice' and source_key=p_invoice_key;
  if v_doc is null then
    insert into private.manager_import_exceptions(batch_id,source_key,kind,error)
    values(p_batch,p_key,'purchase_return','original purchase invoice not imported: '||p_invoice_key);
    return;
  end if;

  select target_id into v_wh from private.manager_import_entity_map
    where batch_id=p_batch and entity_type='warehouse' and source_key=p_warehouse_code;
  if v_wh is null then
    select id into v_wh from public.warehouses where branch_id=v_br and code=p_warehouse_code;
  end if;
  if v_wh is null then
    insert into private.manager_import_exceptions(batch_id,source_key,kind,error)
    values(p_batch,p_key,'purchase_return','warehouse not found: '||p_warehouse_code);
    return;
  end if;

  for v_line in select value from jsonb_array_elements(coalesce(p_lines,'[]'::jsonb)) loop
    select target_id into v_prod from private.manager_import_entity_map
      where batch_id=p_batch and entity_type='product' and source_key=v_line->>'pguid';
    if v_prod is null then
      select id into v_prod from public.products where organization_id=v_org
        and sku='MGR-'||upper(substr(replace(v_line->>'pguid','-',''),1,12));
    end if;
    if v_prod is null then
      insert into private.manager_import_exceptions(batch_id,source_key,kind,error)
      values(p_batch,p_key,'purchase_return','product not found: '||(v_line->>'pguid'));
      return;
    end if;
    v_remaining := (v_line->>'qty')::numeric;
    for v_alloc in
      select a.id alloc_id,
             a.quantity -
               coalesce((select sum(rl.returned_quantity) from public.purchase_return_lines rl
                         join public.purchase_returns rh on rh.id=rl.purchase_return_id
                         where rl.purchase_invoice_allocation_id=a.id and rh.status in ('draft','posted')),0) avail
      from public.purchase_invoice_allocations a
      join public.document_lines il on il.id=a.invoice_line_id
      where il.document_id=v_doc and il.product_id=v_prod
      order by abs(round(il.line_total/nullif(il.quantity,0),6) - coalesce((v_line->>'price')::numeric,0)), a.id
    loop
      exit when v_remaining<=0;
      v_take := least(v_alloc.avail, v_remaining);
      if v_take>0 then
        v_lines := v_lines || jsonb_build_array(jsonb_build_object(
          'allocation_id',v_alloc.alloc_id,'returned_quantity',v_take));
        v_remaining := v_remaining - v_take;
      end if;
    end loop;
    if v_remaining>0 then
      insert into private.manager_import_exceptions(batch_id,source_key,kind,error)
      values(p_batch,p_key,'purchase_return',
        'returnable quantity insufficient for product '||(v_line->>'pguid')||', missing '||v_remaining);
      return;
    end if;
  end loop;

  if jsonb_array_length(v_lines)=0 then
    insert into private.manager_import_exceptions(batch_id,source_key,kind,error)
    values(p_batch,p_key,'purchase_return','no lines resolved');
    return;
  end if;

  begin
    v_ret := private.create_purchase_return_draft_impl(v_doc,p_return_number,p_date,v_wh,v_lines,
      'Manager purchase debit note',p_notes);
    perform private.post_purchase_return_impl(v_ret);
    insert into private.manager_import_entity_map(batch_id,entity_type,source_key,target_table,target_id)
    values(p_batch,'purchase_return',p_key,'purchase_returns',v_ret);
  exception when others then
    insert into private.manager_import_exceptions(batch_id,source_key,kind,error)
    values(p_batch,p_key,'purchase_return',SQLERRM);
  end;
end $function$
;

CREATE OR REPLACE FUNCTION private.mgr_import_sales_return(p_batch uuid, p_key text, p_return_number text, p_date date, p_invoice_key text, p_warehouse_code text, p_lines jsonb, p_notes text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_org constant uuid := '23de778d-b852-42d5-9403-da2b56849425';
  v_br constant uuid := '614f90b7-0da2-4d21-9e5d-d795d775a9d8';
  v_doc uuid; v_wh uuid; v_ret uuid; v_lines jsonb := '[]'::jsonb;
  v_line jsonb; v_prod uuid; v_remaining numeric; v_take numeric; v_alloc record;
begin
  if exists(select 1 from private.manager_import_entity_map where batch_id=p_batch and source_key=p_key) then
    return;
  end if;

  select target_id into v_doc from private.manager_import_entity_map
    where batch_id=p_batch and entity_type='sales_invoice' and source_key=p_invoice_key;
  if v_doc is null then
    insert into private.manager_import_exceptions(batch_id,source_key,kind,error)
    values(p_batch,p_key,'sales_return','original sales invoice not imported: '||p_invoice_key);
    return;
  end if;

  select target_id into v_wh from private.manager_import_entity_map
    where batch_id=p_batch and entity_type='warehouse' and source_key=p_warehouse_code;
  if v_wh is null then
    select id into v_wh from public.warehouses where branch_id=v_br and code=p_warehouse_code;
  end if;
  if v_wh is null then
    insert into private.manager_import_exceptions(batch_id,source_key,kind,error)
    values(p_batch,p_key,'sales_return','warehouse not found: '||p_warehouse_code);
    return;
  end if;

  for v_line in select value from jsonb_array_elements(coalesce(p_lines,'[]'::jsonb)) loop
    select target_id into v_prod from private.manager_import_entity_map
      where batch_id=p_batch and entity_type='product' and source_key=v_line->>'pguid';
    if v_prod is null then
      select id into v_prod from public.products where organization_id=v_org
        and sku='MGR-'||upper(substr(replace(v_line->>'pguid','-',''),1,12));
    end if;
    if v_prod is null then
      insert into private.manager_import_exceptions(batch_id,source_key,kind,error)
      values(p_batch,p_key,'sales_return','product not found: '||(v_line->>'pguid'));
      return;
    end if;
    v_remaining := (v_line->>'qty')::numeric;
    for v_alloc in
      select a.id alloc_id,
             a.quantity -
               coalesce((select sum(rl.returned_quantity) from public.sales_return_lines rl
                         join public.sales_returns rh on rh.id=rl.sales_return_id
                         where rl.sales_invoice_allocation_id=a.id and rh.status in ('draft','posted')),0) avail,
             round(il.line_total/nullif(il.quantity,0),6) unit_price
      from public.sales_invoice_allocations a
      join public.document_lines il on il.id=a.invoice_line_id
      where il.document_id=v_doc and il.product_id=v_prod
      order by abs(round(il.line_total/nullif(il.quantity,0),6) - coalesce((v_line->>'price')::numeric,0)), a.id
    loop
      exit when v_remaining<=0;
      v_take := least(v_alloc.avail, v_remaining);
      if v_take>0 then
        v_lines := v_lines || jsonb_build_array(jsonb_build_object(
          'allocation_id',v_alloc.alloc_id,'returned_quantity',v_take,
          'accepted_quantity',v_take,'rejected_quantity',0));
        v_remaining := v_remaining - v_take;
      end if;
    end loop;
    if v_remaining>0 then
      insert into private.manager_import_exceptions(batch_id,source_key,kind,error)
      values(p_batch,p_key,'sales_return',
        'returnable quantity insufficient for product '||(v_line->>'pguid')||', missing '||v_remaining);
      return;
    end if;
  end loop;

  if jsonb_array_length(v_lines)=0 then
    insert into private.manager_import_exceptions(batch_id,source_key,kind,error)
    values(p_batch,p_key,'sales_return','no lines resolved');
    return;
  end if;

  begin
    v_ret := private.create_sales_return_draft_impl(v_doc,p_return_number,p_date,v_wh,v_lines,
      'Manager sales credit note',p_notes);
    perform private.post_sales_return_impl(v_ret);
    insert into private.manager_import_entity_map(batch_id,entity_type,source_key,target_table,target_id)
    values(p_batch,'sales_return',p_key,'sales_returns',v_ret);
  exception when others then
    insert into private.manager_import_exceptions(batch_id,source_key,kind,error)
    values(p_batch,p_key,'sales_return',SQLERRM);
  end;
end $function$
;

CREATE OR REPLACE FUNCTION private.mgr_import_trade(p_batch uuid, p_kind text, p_key text, p_ref text, p_date date, p_party_code text, p_wh_code text, p_notes text, p_due date, p_lines jsonb, p_companion jsonb, p_counterpart text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_org constant uuid := '23de778d-b852-42d5-9403-da2b56849425';
  v_br constant uuid := '614f90b7-0da2-4d21-9e5d-d795d775a9d8';
  v_party uuid; v_wh uuid; v_id uuid; v_line jsonb; v_cl jsonb := '[]'::jsonb;
  v_entry jsonb; v_signed numeric; v_debit numeric; v_credit numeric; v_total numeric := 0; v_jl jsonb := '[]'::jsonb; v_jid uuid;
begin
  if exists(select 1 from private.manager_import_entity_map where batch_id=p_batch and source_key=p_key) then return; end if;
  if jsonb_array_length(coalesce(p_lines,'[]'::jsonb))>0 then
  begin
    select target_id into v_party from private.manager_import_entity_map where batch_id=p_batch and entity_type='party' and source_key=p_party_code;
    if v_party is null then select id into v_party from public.parties where organization_id=v_org and party_code=p_party_code; end if;
    select target_id into v_wh from private.manager_import_entity_map where batch_id=p_batch and entity_type='warehouse' and source_key=p_wh_code;
    if v_wh is null then select id into v_wh from public.warehouses where branch_id=v_br and code=p_wh_code; end if;
    if v_wh is null then select id into v_wh from public.warehouses where branch_id=v_br and code='002'; end if;
    if v_party is null or v_wh is null then raise exception 'party/warehouse not found %/%', p_party_code, p_wh_code; end if;
    for v_line in select value from jsonb_array_elements(coalesce(p_lines,'[]'::jsonb)) loop
      if p_kind='sales_invoice' then
        v_cl := v_cl || jsonb_build_array(jsonb_build_object('product_id',coalesce((select target_id from private.manager_import_entity_map where batch_id=p_batch and entity_type='product' and source_key=v_line->>'guid'),(select id from public.products where organization_id=v_org and sku=v_line->>'sku')),'quantity',(v_line->>'q')::numeric,'unit_price',(v_line->>'p')::numeric,'discount_amount',coalesce((v_line->>'d')::numeric,0)));
      else
        v_cl := v_cl || jsonb_build_array(jsonb_build_object('product_id',coalesce((select target_id from private.manager_import_entity_map where batch_id=p_batch and entity_type='product' and source_key=v_line->>'guid'),(select id from public.products where organization_id=v_org and sku=v_line->>'sku')),'received_quantity',(v_line->>'q')::numeric,'accepted_quantity',(v_line->>'q')::numeric,'rejected_quantity',0,'unit_price',(v_line->>'p')::numeric,'discount_amount',coalesce((v_line->>'d')::numeric,0)));
      end if;
    end loop;
    if jsonb_array_length(v_cl)=0 then raise exception 'no lines'; end if;
    if p_kind='sales_invoice' then v_id := private.create_sales_invoice_one_step_impl(v_org,v_br,v_party,v_wh,p_ref,p_date,'EGP',1,v_cl,true);
    else v_id := private.create_purchase_invoice_one_step_impl(v_org,v_br,v_party,v_wh,p_ref,p_date,'EGP',1,v_cl,true); end if;
    update public.documents set notes=nullif(p_notes,''), due_date=p_due where id=v_id;
    insert into private.manager_import_entity_map(batch_id,entity_type,source_key,target_table,target_id) values(p_batch,p_kind,p_key,'documents',v_id);
  exception when others then
    insert into private.manager_import_exceptions(batch_id,source_key,kind,error) values(p_batch,p_key,p_kind,SQLERRM); return;
  end;
  end if;
  if p_companion is not null and jsonb_array_length(p_companion)>0 and not exists(select 1 from private.manager_import_entity_map where batch_id=p_batch and source_key=p_key||':companion') then
    begin
      for v_entry in select value from jsonb_array_elements(p_companion) loop
        v_signed := (v_entry->>'s')::numeric; v_total := v_total + v_signed;
        if p_kind='sales_invoice' then v_debit:=greatest(-v_signed,0); v_credit:=greatest(v_signed,0); else v_debit:=greatest(v_signed,0); v_credit:=greatest(-v_signed,0); end if;
        if v_debit=0 and v_credit=0 then continue; end if;
        v_jl := v_jl || jsonb_build_array(jsonb_build_object('account_id',(select id from public.chart_of_accounts where organization_id=v_org and account_code=v_entry->>'code'),'debit',v_debit,'credit',v_credit,'description','Manager '||p_kind||' #'||p_ref));
      end loop;
      if jsonb_array_length(v_jl)=0 then return; end if;
      if p_kind='sales_invoice' then v_debit:=greatest(v_total,0); v_credit:=greatest(-v_total,0); else v_debit:=greatest(-v_total,0); v_credit:=greatest(v_total,0); end if;
      if v_debit<>0 or v_credit<>0 then
        v_jl := v_jl || jsonb_build_array(jsonb_build_object('account_id',(select id from public.chart_of_accounts where organization_id=v_org and account_code=p_counterpart),'debit',v_debit,'credit',v_credit,'description','Manager counterpart'));
      end if;
      v_jid := private.create_journal_draft_impl(v_org,v_br,'MGRJV-'||case when p_kind='sales_invoice' then 'S' else 'P' end||p_ref,p_date,'استيراد Manager: قيد مصاحب لفاتورة '||case when p_kind='sales_invoice' then 'بيع' else 'شراء' end||' رقم '||p_ref,v_jl);
      perform private.post_journal_impl(v_jid);
      insert into private.manager_import_entity_map(batch_id,entity_type,source_key,target_table,target_id) values(p_batch,'journal_companion',p_key||':companion','journals',v_jid);
    exception when others then
      insert into private.manager_import_exceptions(batch_id,source_key,kind,error) values(p_batch,p_key||':companion','journal_companion',SQLERRM);
    end;
  end if;
end $function$
;

CREATE OR REPLACE FUNCTION private.mgr_import_transfer(p_batch uuid, p_key text, p_number text, p_date date, p_from_key text, p_to_key text, p_amount numeric, p_notes text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_org constant uuid := '23de778d-b852-42d5-9403-da2b56849425';
  v_br constant uuid := '614f90b7-0da2-4d21-9e5d-d795d775a9d8';
  v_st text; v_sid uuid; v_dt text; v_did uuid; v_tid uuid;
begin
  if exists(select 1 from private.manager_import_entity_map where batch_id=p_batch and source_key=p_key) then
    return;
  end if;
  begin
    select target_id into v_sid from private.manager_import_entity_map
      where batch_id=p_batch and entity_type='cash_box' and source_key=p_from_key;
    if v_sid is not null then v_st:='cash';
    else
      select target_id into v_sid from private.manager_import_entity_map
        where batch_id=p_batch and entity_type='bank_account' and source_key=p_from_key;
      v_st:='bank';
    end if;
    select target_id into v_did from private.manager_import_entity_map
      where batch_id=p_batch and entity_type='cash_box' and source_key=p_to_key;
    if v_did is not null then v_dt:='cash';
    else
      select target_id into v_did from private.manager_import_entity_map
        where batch_id=p_batch and entity_type='bank_account' and source_key=p_to_key;
      v_dt:='bank';
    end if;
    if v_sid is null or v_did is null then raise exception 'transfer source/destination not mapped'; end if;
    v_tid := private.create_cash_transfer_draft_impl(v_org,v_br,p_number,p_date,v_st,v_sid,v_dt,v_did,'EGP',1,p_amount,null,left(coalesce(p_notes,''),200));
    perform private.post_cash_transfer_impl(v_tid);
    insert into private.manager_import_entity_map(batch_id,entity_type,source_key,target_table,target_id)
    values(p_batch,'cash_transfer',p_key,'cash_transfers',v_tid);
  exception when others then
    insert into private.manager_import_exceptions(batch_id,source_key,kind,error)
    values(p_batch,p_key,'cash_transfer',SQLERRM);
  end;
end $function$
;

CREATE OR REPLACE FUNCTION private.mgr_import_writeoff(p_batch uuid, p_key text, p_number text, p_date date, p_desc text, p_warehouse_key text, p_loss_code text, p_items jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_org constant uuid := '23de778d-b852-42d5-9403-da2b56849425';
  v_br constant uuid := '614f90b7-0da2-4d21-9e5d-d795d775a9d8';
  v_wh uuid; v_count uuid; v_line jsonb; v_pid uuid; v_qty numeric;
  v_sys numeric; v_cl record; v_journal uuid; v_total numeric; v_jid uuid;
begin
  if exists(select 1 from private.manager_import_entity_map where batch_id=p_batch and source_key=p_key) then
    return;
  end if;
  begin
    select target_id into v_wh from private.manager_import_entity_map
      where batch_id=p_batch and entity_type='warehouse' and source_key=p_warehouse_key;
    if v_wh is null then raise exception 'warehouse not mapped: %', p_warehouse_key; end if;
    v_count := private.create_stock_count_draft_impl(v_org,v_br,v_wh,p_number,current_date,p_desc);
    for v_line in select value from jsonb_array_elements(coalesce(p_items,'[]'::jsonb)) loop
      v_qty := (v_line->>'qty')::numeric;
      select target_id into v_pid from private.manager_import_entity_map
        where batch_id=p_batch and entity_type='product' and source_key=v_line->>'guid';
      if v_pid is null then raise exception 'product not mapped: %', v_line->>'guid'; end if;
      select system_quantity into v_sys from public.stock_count_lines
        where stock_count_id=v_count and product_id=v_pid and variant_id is null;
      if v_sys is null then raise exception 'no stock count line for product % in warehouse', v_pid; end if;
      if v_sys - v_qty < -0.000001 then
        raise exception 'write-off qty % exceeds stock % for product %', v_qty, v_sys, v_pid;
      end if;
      perform private.update_stock_count_line_impl(
        (select id from public.stock_count_lines where stock_count_id=v_count and product_id=v_pid and variant_id is null),
        greatest(0, v_sys - v_qty), null, left(p_desc,120));
    end loop;
    for v_cl in select * from public.stock_count_lines where stock_count_id=v_count and counted_quantity is null loop
      perform private.update_stock_count_line_impl(v_cl.id, v_cl.system_quantity, null, null);
    end loop;
    perform private.post_stock_count_impl(v_count);
    insert into private.manager_import_entity_map(batch_id,entity_type,source_key,target_table,target_id)
    values(p_batch,'write_off',p_key,'stock_counts',v_count);
    -- Reclass native 6400 shortage to Manager loss account (doc1: هالك مخزن)
    if p_loss_code is not null and p_loss_code <> '6400' then
      select journal_id into v_journal from public.stock_counts where id=v_count;
      select coalesce(sum(debit),0) into v_total from public.journal_lines
        where journal_id=v_journal and account_code='6400';
      if v_total > 0 then
        v_jid := private.create_journal_draft_impl(v_org,v_br,'MGRJV-'||p_number,p_date,
          left(coalesce(p_desc,'')||' (write-off reclass)',200),
          jsonb_build_array(
            jsonb_build_object('account_id',(select id from public.chart_of_accounts where organization_id=v_org and account_code=p_loss_code),'debit',v_total,'credit',0,'description',left(coalesce(p_desc,''),150)),
            jsonb_build_object('account_id',(select id from public.chart_of_accounts where organization_id=v_org and account_code='6400'),'debit',0,'credit',v_total,'description',left(coalesce(p_desc,''),150))));
        perform private.post_journal_impl(v_jid);
        insert into private.manager_import_entity_map(batch_id,entity_type,source_key,target_table,target_id)
        values(p_batch,'write_off_reclass',p_key||':reclass','journals',v_jid);
      end if;
    end if;
  exception when others then
    insert into private.manager_import_exceptions(batch_id,source_key,kind,error)
    values(p_batch,p_key,'write_off',SQLERRM);
  end;
end $function$
;



-- Public schema parity.
alter table "public"."journal_lines" drop constraint if exists "journal_lines_one_sided_amount_check";

alter table "public"."stock_movements" drop constraint if exists "stock_movements_single_direction_check";

alter table "public"."journal_lines" drop constraint if exists "journal_lines_check";

drop view if exists "public"."inventory_valuation";

drop view if exists "public"."invoice_register";

drop function if exists "public"."invoice_register_page"(p_branch_id uuid, p_document_type text, p_limit integer, p_offset integer);

drop view if exists "public"."invoice_settlement_status";

drop view if exists "public"."product_register";

drop view if exists "public"."purchase_returnable_allocations";

drop view if exists "public"."sales_returnable_allocations";

drop function if exists "public"."update_cash_document_draft_match"(p_cash_document_id uuid, p_party_id uuid, p_invoice_document_id uuid, p_allocated_amount numeric);

create table if not exists "public"."document_number_sequences" (
    "organization_id" uuid not null,
    "branch_id" uuid not null,
    "prefix" text not null,
    "last_value" bigint not null default 0
);


alter table "public"."document_number_sequences" enable row level security;

create table if not exists "public"."notifications" (
    "id" uuid not null default gen_random_uuid(),
    "organization_id" uuid not null,
    "branch_id" uuid not null,
    "user_id" uuid not null,
    "kind" text not null default 'system'::text,
    "severity" text not null default 'info'::text,
    "title_ar" text not null,
    "title_en" text not null,
    "body_ar" text,
    "body_en" text,
    "link_page" text,
    "entity_type" text,
    "entity_id" uuid,
    "dedupe_key" text,
    "created_by" uuid,
    "created_at" timestamp with time zone not null default now(),
    "read_at" timestamp with time zone
);


alter table "public"."notifications" enable row level security;

alter table "public"."documents" add column if not exists "converted_invoice_id" uuid;

alter table "public"."documents" add column if not exists "valid_until" date;

alter table "public"."parties" add column if not exists "payment_terms_days" integer not null default 30;

CREATE UNIQUE INDEX IF NOT EXISTS document_number_sequences_pkey ON public.document_number_sequences USING btree (organization_id, branch_id, prefix);

CREATE INDEX IF NOT EXISTS documents_converted_invoice_idx ON public.documents USING btree (converted_invoice_id) WHERE (converted_invoice_id IS NOT NULL);

CREATE INDEX IF NOT EXISTS documents_quotation_open_idx ON public.documents USING btree (branch_id, valid_until) WHERE ((document_type = 'quotation'::text) AND (status = ANY (ARRAY['draft'::text, 'sent'::text, 'accepted'::text])));

CREATE INDEX IF NOT EXISTS notifications_branch_created_idx ON public.notifications USING btree (branch_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS notifications_pkey ON public.notifications USING btree (id);

CREATE UNIQUE INDEX IF NOT EXISTS notifications_user_id_dedupe_key_key ON public.notifications USING btree (user_id, dedupe_key);

CREATE INDEX IF NOT EXISTS notifications_user_unread_idx ON public.notifications USING btree (user_id, read_at, created_at DESC);

do $p$ begin
 if not exists (select 1 from pg_constraint where conname='document_number_sequences_pkey' and conrelid='public.document_number_sequences'::regclass) then
  alter table "public"."document_number_sequences" add constraint "document_number_sequences_pkey" PRIMARY KEY using index "document_number_sequences_pkey";
 end if;
end $p$;

do $p$ begin
 if not exists (select 1 from pg_constraint where conname='notifications_pkey' and conrelid='public.notifications'::regclass) then
  alter table "public"."notifications" add constraint "notifications_pkey" PRIMARY KEY using index "notifications_pkey";
 end if;
end $p$;

do $p$ begin
 if not exists (select 1 from pg_constraint where conname='document_number_sequences_branch_id_fkey' and conrelid='public.document_number_sequences'::regclass) then
  alter table "public"."document_number_sequences" add constraint "document_number_sequences_branch_id_fkey" FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE CASCADE;
 end if;
end $p$;

alter table "public"."document_number_sequences" validate constraint "document_number_sequences_branch_id_fkey";

do $p$ begin
 if not exists (select 1 from pg_constraint where conname='document_number_sequences_last_value_check' and conrelid='public.document_number_sequences'::regclass) then
  alter table "public"."document_number_sequences" add constraint "document_number_sequences_last_value_check" CHECK ((last_value >= 0));
 end if;
end $p$;

alter table "public"."document_number_sequences" validate constraint "document_number_sequences_last_value_check";

do $p$ begin
 if not exists (select 1 from pg_constraint where conname='document_number_sequences_organization_id_fkey' and conrelid='public.document_number_sequences'::regclass) then
  alter table "public"."document_number_sequences" add constraint "document_number_sequences_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
 end if;
end $p$;

alter table "public"."document_number_sequences" validate constraint "document_number_sequences_organization_id_fkey";

do $p$ begin
 if not exists (select 1 from pg_constraint where conname='document_number_sequences_prefix_check' and conrelid='public.document_number_sequences'::regclass) then
  alter table "public"."document_number_sequences" add constraint "document_number_sequences_prefix_check" CHECK ((prefix ~ '^[A-Z]{2,3}$'::text));
 end if;
end $p$;

alter table "public"."document_number_sequences" validate constraint "document_number_sequences_prefix_check";

do $p$ begin
 if not exists (select 1 from pg_constraint where conname='documents_converted_invoice_id_fkey' and conrelid='public.documents'::regclass) then
  alter table "public"."documents" add constraint "documents_converted_invoice_id_fkey" FOREIGN KEY (converted_invoice_id) REFERENCES documents(id);
 end if;
end $p$;

alter table "public"."documents" validate constraint "documents_converted_invoice_id_fkey";

do $p$ begin
 if not exists (select 1 from pg_constraint where conname='journal_lines_exactly_one_side_positive' and conrelid='public.journal_lines'::regclass) then
  alter table "public"."journal_lines" add constraint "journal_lines_exactly_one_side_positive" CHECK ((((debit > (0)::numeric) AND (credit = (0)::numeric)) OR ((credit > (0)::numeric) AND (debit = (0)::numeric))));
 end if;
end $p$;

alter table "public"."journal_lines" validate constraint "journal_lines_exactly_one_side_positive";

do $p$ begin
 if not exists (select 1 from pg_constraint where conname='notifications_body_ar_check' and conrelid='public.notifications'::regclass) then
  alter table "public"."notifications" add constraint "notifications_body_ar_check" CHECK (((body_ar IS NULL) OR (length(body_ar) <= 2000)));
 end if;
end $p$;

alter table "public"."notifications" validate constraint "notifications_body_ar_check";

do $p$ begin
 if not exists (select 1 from pg_constraint where conname='notifications_body_en_check' and conrelid='public.notifications'::regclass) then
  alter table "public"."notifications" add constraint "notifications_body_en_check" CHECK (((body_en IS NULL) OR (length(body_en) <= 2000)));
 end if;
end $p$;

alter table "public"."notifications" validate constraint "notifications_body_en_check";

do $p$ begin
 if not exists (select 1 from pg_constraint where conname='notifications_branch_id_fkey' and conrelid='public.notifications'::regclass) then
  alter table "public"."notifications" add constraint "notifications_branch_id_fkey" FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE CASCADE;
 end if;
end $p$;

alter table "public"."notifications" validate constraint "notifications_branch_id_fkey";

do $p$ begin
 if not exists (select 1 from pg_constraint where conname='notifications_created_by_fkey' and conrelid='public.notifications'::regclass) then
  alter table "public"."notifications" add constraint "notifications_created_by_fkey" FOREIGN KEY (created_by) REFERENCES profiles(id) ON DELETE SET NULL;
 end if;
end $p$;

alter table "public"."notifications" validate constraint "notifications_created_by_fkey";

do $p$ begin
 if not exists (select 1 from pg_constraint where conname='notifications_kind_check' and conrelid='public.notifications'::regclass) then
  alter table "public"."notifications" add constraint "notifications_kind_check" CHECK ((kind = ANY (ARRAY['system'::text, 'approval'::text, 'inventory'::text, 'production'::text, 'sales'::text, 'purchases'::text, 'accounting'::text, 'hr'::text, 'message'::text])));
 end if;
end $p$;

alter table "public"."notifications" validate constraint "notifications_kind_check";

do $p$ begin
 if not exists (select 1 from pg_constraint where conname='notifications_link_page_check' and conrelid='public.notifications'::regclass) then
  alter table "public"."notifications" add constraint "notifications_link_page_check" CHECK (((link_page IS NULL) OR (link_page ~ '^[a-z_]+$'::text)));
 end if;
end $p$;

alter table "public"."notifications" validate constraint "notifications_link_page_check";

do $p$ begin
 if not exists (select 1 from pg_constraint where conname='notifications_organization_id_fkey' and conrelid='public.notifications'::regclass) then
  alter table "public"."notifications" add constraint "notifications_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
 end if;
end $p$;

alter table "public"."notifications" validate constraint "notifications_organization_id_fkey";

do $p$ begin
 if not exists (select 1 from pg_constraint where conname='notifications_severity_check' and conrelid='public.notifications'::regclass) then
  alter table "public"."notifications" add constraint "notifications_severity_check" CHECK ((severity = ANY (ARRAY['info'::text, 'success'::text, 'warning'::text, 'critical'::text])));
 end if;
end $p$;

alter table "public"."notifications" validate constraint "notifications_severity_check";

do $p$ begin
 if not exists (select 1 from pg_constraint where conname='notifications_title_ar_check' and conrelid='public.notifications'::regclass) then
  alter table "public"."notifications" add constraint "notifications_title_ar_check" CHECK (((length(TRIM(BOTH FROM title_ar)) >= 1) AND (length(TRIM(BOTH FROM title_ar)) <= 200)));
 end if;
end $p$;

alter table "public"."notifications" validate constraint "notifications_title_ar_check";

do $p$ begin
 if not exists (select 1 from pg_constraint where conname='notifications_title_en_check' and conrelid='public.notifications'::regclass) then
  alter table "public"."notifications" add constraint "notifications_title_en_check" CHECK (((length(TRIM(BOTH FROM title_en)) >= 1) AND (length(TRIM(BOTH FROM title_en)) <= 200)));
 end if;
end $p$;

alter table "public"."notifications" validate constraint "notifications_title_en_check";

do $p$ begin
 if not exists (select 1 from pg_constraint where conname='notifications_user_id_dedupe_key_key' and conrelid='public.notifications'::regclass) then
  alter table "public"."notifications" add constraint "notifications_user_id_dedupe_key_key" UNIQUE using index "notifications_user_id_dedupe_key_key";
 end if;
end $p$;

do $p$ begin
 if not exists (select 1 from pg_constraint where conname='notifications_user_id_fkey' and conrelid='public.notifications'::regclass) then
  alter table "public"."notifications" add constraint "notifications_user_id_fkey" FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE;
 end if;
end $p$;

alter table "public"."notifications" validate constraint "notifications_user_id_fkey";

do $p$ begin
 if not exists (select 1 from pg_constraint where conname='parties_payment_terms_days_check' and conrelid='public.parties'::regclass) then
  alter table "public"."parties" add constraint "parties_payment_terms_days_check" CHECK (((payment_terms_days >= 0) AND (payment_terms_days <= 365)));
 end if;
end $p$;

alter table "public"."parties" validate constraint "parties_payment_terms_days_check";

do $p$ begin
 if not exists (select 1 from pg_constraint where conname='stock_movements_check' and conrelid='public.stock_movements'::regclass) then
  alter table "public"."stock_movements" add constraint "stock_movements_check" CHECK ((NOT ((quantity_in > (0)::numeric) AND (quantity_out > (0)::numeric))));
 end if;
end $p$;

alter table "public"."stock_movements" validate constraint "stock_movements_check";

do $p$ begin
 if not exists (select 1 from pg_constraint where conname='journal_lines_check' and conrelid='public.journal_lines'::regclass) then
  alter table "public"."journal_lines" add constraint "journal_lines_check" CHECK ((NOT ((debit > (0)::numeric) AND (credit > (0)::numeric))));
 end if;
end $p$;

alter table "public"."journal_lines" validate constraint "journal_lines_check";

set check_function_bodies = off;

CREATE OR REPLACE FUNCTION public.cancel_quotation(p_quotation_id uuid, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_doc public.documents%rowtype;
  v_reason text := btrim(coalesce(p_reason,''));
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if v_reason='' or length(v_reason)>500 then
    raise exception 'A cancellation reason of at most 500 characters is required' using errcode='22023';
  end if;
  select * into v_doc from public.documents where id=p_quotation_id for update;
  if not found or v_doc.document_type <> 'quotation' then
    raise exception 'Quotation not found' using errcode='P0002';
  end if;
  if v_doc.status not in ('draft','sent') then
    raise exception 'Only open quotations can be cancelled' using errcode='22023';
  end if;
  if not private.has_permission('sales.create',v_doc.branch_id) then
    raise exception 'Sales create permission is required' using errcode='42501';
  end if;
  update public.documents set status='cancelled' where id=p_quotation_id;
  insert into public.audit_log(
    organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data
  ) values (
    v_doc.organization_id,v_doc.branch_id,auth.uid(),'quotation.cancelled','documents',p_quotation_id,
    jsonb_build_object('status',v_doc.status),jsonb_build_object('status','cancelled','reason',v_reason)
  );
end;
$function$
;

CREATE OR REPLACE FUNCTION public.convert_quotation_to_invoice(p_quotation_id uuid, p_warehouse_id uuid, p_invoice_number text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_doc public.documents%rowtype;
  v_lines jsonb;
  v_invoice uuid;
  v_number text := upper(trim(coalesce(p_invoice_number,'')));
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select * into v_doc from public.documents where id=p_quotation_id for update;
  if not found or v_doc.document_type <> 'quotation' then
    raise exception 'Quotation not found' using errcode='P0002';
  end if;
  if v_doc.converted_invoice_id is not null or v_doc.status='converted' then
    raise exception 'Quotation has already been converted' using errcode='22023';
  end if;
  if v_doc.status not in ('draft','sent','accepted') then
    raise exception 'This quotation cannot be converted' using errcode='22023';
  end if;
  if v_doc.valid_until is not null and v_doc.valid_until < current_date then
    raise exception 'Quotation has expired' using errcode='22023';
  end if;
  if v_number='' then raise exception 'Invoice number is required' using errcode='22023'; end if;
  if not private.has_permission('sales.create',v_doc.branch_id) then
    raise exception 'Sales create permission is required' using errcode='42501';
  end if;
  if not exists (
    select 1 from public.warehouses w
    where w.id=p_warehouse_id and w.branch_id=v_doc.branch_id and w.is_active
  ) then
    raise exception 'Select an active warehouse in this branch' using errcode='22023';
  end if;

  select jsonb_agg(jsonb_build_object(
    'product_id',l.product_id,
    'variant_id',l.variant_id,
    'quantity',l.quantity,
    'unit_price',l.unit_price,
    'discount_amount',l.discount_amount,
    'unit_code',l.unit_code,
    'conversion_to_base',l.conversion_to_base
  )) into v_lines
  from public.document_lines l where l.document_id=p_quotation_id;

  v_invoice := private.create_sales_invoice_one_step_impl(
    v_doc.organization_id,v_doc.branch_id,v_doc.party_id,p_warehouse_id,v_number,
    current_date,v_doc.currency_code,v_doc.exchange_rate,v_lines,false,0
  );

  update public.documents
  set status='converted',converted_invoice_id=v_invoice
  where id=p_quotation_id;

  insert into public.audit_log(
    organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data
  ) values (
    v_doc.organization_id,v_doc.branch_id,auth.uid(),'quotation.converted','documents',p_quotation_id,
    jsonb_build_object('status',v_doc.status),
    jsonb_build_object('status','converted','invoice_id',v_invoice,'invoice_number',v_number)
  );
  return v_invoice;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.create_quotation(p_organization_id uuid, p_branch_id uuid, p_party_id uuid, p_quotation_number text, p_quotation_date date, p_valid_until date, p_currency_code text, p_exchange_rate numeric, p_lines jsonb, p_notes text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_id uuid;
  v_total numeric;
  v_number text := upper(trim(coalesce(p_quotation_number,'')));
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if not private.has_permission('sales.create',p_branch_id) then
    raise exception 'Sales create permission is required' using errcode='42501';
  end if;
  if not exists (select 1 from public.branches b where b.id=p_branch_id and b.organization_id=p_organization_id) then
    raise exception 'Branch does not belong to organization' using errcode='22023';
  end if;
  if v_number='' then raise exception 'Quotation number is required' using errcode='22023'; end if;
  if p_quotation_date is null or p_valid_until is null or p_valid_until < p_quotation_date then
    raise exception 'Quotation validity must end on or after its date' using errcode='22023';
  end if;
  if p_valid_until > p_quotation_date + 365 then
    raise exception 'Quotation validity cannot exceed one year' using errcode='22023';
  end if;
  if p_exchange_rate is null or p_exchange_rate <= 0 then
    raise exception 'Quotation exchange rate is invalid' using errcode='22023';
  end if;
  if not exists (
    select 1 from public.parties p
    where p.id=p_party_id and p.organization_id=p_organization_id and p.is_active
      and p.party_kind in ('customer','both')
  ) then
    raise exception 'Select an active customer in this organization' using errcode='22023';
  end if;
  if not exists (select 1 from public.currencies where code=upper(p_currency_code) and is_active) then
    raise exception 'Quotation currency is not active' using errcode='22023';
  end if;

  insert into public.documents(
    organization_id,branch_id,document_type,document_number,document_date,
    party_id,currency_code,exchange_rate,status,notes,created_by,valid_until
  ) values (
    p_organization_id,p_branch_id,'quotation',v_number,p_quotation_date,
    p_party_id,upper(p_currency_code),p_exchange_rate,'draft',p_notes,auth.uid(),p_valid_until
  ) returning id into v_id;

  v_total := private.replace_quotation_lines(v_id,p_organization_id,p_lines);
  insert into public.audit_log(
    organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data
  ) values (
    p_organization_id,p_branch_id,auth.uid(),'quotation.created','documents',v_id,null,
    jsonb_build_object('document_number',v_number,'total',v_total,'valid_until',p_valid_until)
  );
  return v_id;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.next_document_number(p_prefix text, p_organization_id uuid, p_branch_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_prefix text := upper(trim(p_prefix));
  v_next bigint;
begin
  if v_prefix !~ '^[A-Z]{2,3}$' then
    raise exception 'Document prefix must be 2 or 3 Latin letters' using errcode = '22023';
  end if;
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if not exists (
    select 1
    from public.branches b
    join public.user_branch_access uba on uba.branch_id = b.id
    where b.id = p_branch_id
      and b.organization_id = p_organization_id
      and uba.user_id = auth.uid()
  ) then
    raise exception 'Not allowed to number documents in this branch' using errcode = '42501';
  end if;

  insert into public.document_number_sequences(organization_id, branch_id, prefix, last_value)
  values (p_organization_id, p_branch_id, v_prefix, 1)
  on conflict (organization_id, branch_id, prefix)
  do update set last_value = public.document_number_sequences.last_value + 1
  returning last_value into v_next;

  return v_prefix || '-' || lpad(v_next::text, 4, '0');
end;
$function$
;

CREATE OR REPLACE FUNCTION public.notifications_delete(p_notification_id uuid)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  delete from public.notifications
  where id = p_notification_id and user_id = auth.uid();
$function$
;

CREATE OR REPLACE FUNCTION public.notifications_mark_all_read(p_branch_id uuid)
 RETURNS integer
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  with updated as (
    update public.notifications
    set read_at = now()
    where user_id = auth.uid() and branch_id = p_branch_id and read_at is null
    returning 1
  )
  select count(*)::integer from updated;
$function$
;

CREATE OR REPLACE FUNCTION public.notifications_mark_read(p_notification_id uuid)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  update public.notifications
  set read_at = coalesce(read_at, now())
  where id = p_notification_id and user_id = auth.uid();
$function$
;

CREATE OR REPLACE FUNCTION public.notifications_send(p_organization_id uuid, p_branch_id uuid, p_title_ar text, p_title_en text, p_body_ar text, p_body_en text, p_link_page text, p_user_id uuid DEFAULT NULL::uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_users uuid[];
begin
  if not (
    private.has_permission('users.manage', p_branch_id)
    or private.has_permission('settings.manage', p_branch_id)
  ) then
    raise exception 'Not allowed to send notifications' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.branches b
    where b.id = p_branch_id and b.organization_id = p_organization_id
  ) then
    raise exception 'Branch does not belong to the organization' using errcode = '22023';
  end if;
  if p_user_id is not null then
    if not exists (
      select 1 from public.user_branch_access
      where user_id = p_user_id and branch_id = p_branch_id
    ) then
      raise exception 'Recipient has no access to this branch' using errcode = '22023';
    end if;
    v_users := array[p_user_id];
  else
    select array_agg(distinct uba.user_id)
    into v_users
    from public.user_branch_access uba
    join public.profiles pr on pr.id = uba.user_id and pr.is_active
    where uba.branch_id = p_branch_id;
  end if;

  if v_users is null then
    return 0;
  end if;

  return private.notify_users(
    v_users, p_organization_id, p_branch_id, 'message', 'info',
    p_title_ar, p_title_en, p_body_ar, p_body_en,
    nullif(trim(coalesce(p_link_page, '')), ''),
    null, null, null, auth.uid()
  );
end;
$function$
;

CREATE OR REPLACE FUNCTION public.update_quotation_draft(p_quotation_id uuid, p_party_id uuid, p_quotation_date date, p_valid_until date, p_currency_code text, p_exchange_rate numeric, p_lines jsonb, p_notes text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_doc public.documents%rowtype;
  v_total numeric;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select * into v_doc from public.documents where id=p_quotation_id for update;
  if not found or v_doc.document_type <> 'quotation' then
    raise exception 'Quotation not found' using errcode='P0002';
  end if;
  if v_doc.status <> 'draft' then
    raise exception 'Only draft quotations can be edited' using errcode='22023';
  end if;
  if not private.has_permission('sales.create',v_doc.branch_id) then
    raise exception 'Sales create permission is required' using errcode='42501';
  end if;
  if p_quotation_date is null or p_valid_until is null or p_valid_until < p_quotation_date then
    raise exception 'Quotation validity must end on or after its date' using errcode='22023';
  end if;
  if p_valid_until > p_quotation_date + 365 then
    raise exception 'Quotation validity cannot exceed one year' using errcode='22023';
  end if;
  if p_exchange_rate is null or p_exchange_rate <= 0 then
    raise exception 'Quotation exchange rate is invalid' using errcode='22023';
  end if;
  if not exists (
    select 1 from public.parties p
    where p.id=p_party_id and p.organization_id=v_doc.organization_id and p.is_active
      and p.party_kind in ('customer','both')
  ) then
    raise exception 'Select an active customer in this organization' using errcode='22023';
  end if;
  if not exists (select 1 from public.currencies where code=upper(p_currency_code) and is_active) then
    raise exception 'Quotation currency is not active' using errcode='22023';
  end if;

  update public.documents
  set party_id=p_party_id,document_date=p_quotation_date,valid_until=p_valid_until,
      currency_code=upper(p_currency_code),exchange_rate=p_exchange_rate,notes=p_notes
  where id=p_quotation_id;

  v_total := private.replace_quotation_lines(p_quotation_id,v_doc.organization_id,p_lines);
  insert into public.audit_log(
    organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data
  ) values (
    v_doc.organization_id,v_doc.branch_id,auth.uid(),'quotation.updated','documents',p_quotation_id,
    jsonb_build_object('document_number',v_doc.document_number,'party_id',v_doc.party_id,'valid_until',v_doc.valid_until),
    jsonb_build_object('party_id',p_party_id,'valid_until',p_valid_until,'total',v_total)
  );
end;
$function$
;

CREATE OR REPLACE FUNCTION public.create_journal_draft(p_organization_id uuid, p_branch_id uuid, p_journal_number text, p_journal_date date, p_description text, p_lines jsonb)
 RETURNS uuid
 LANGUAGE sql
 SET search_path TO ''
AS $function$
  select private.create_manual_journal_draft_impl(
    p_organization_id,p_branch_id,p_journal_number,p_journal_date,p_description,p_lines
  );
$function$
;

CREATE OR REPLACE FUNCTION public.create_purchase_invoice_draft(p_purchase_order_id uuid, p_invoice_number text, p_invoice_date date, p_allocations jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
DECLARE
  v_invoice_id uuid;
BEGIN
  v_invoice_id := private.create_purchase_invoice_draft_impl(
    p_purchase_order_id,
    p_invoice_number,
    p_invoice_date,
    p_allocations
  );

  PERFORM private.post_purchase_invoice_impl(v_invoice_id);
  RETURN v_invoice_id;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.create_quality_defect_code(p_organization_id uuid, p_code text, p_name_ar text, p_name_en text, p_category text, p_severity text)
 RETURNS uuid
 LANGUAGE sql
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$ select private.create_quality_defect_code_impl(p_organization_id,p_code,p_name_ar,p_name_en,p_category,p_severity); $function$
;

CREATE OR REPLACE FUNCTION public.create_quality_inspection(p_source_type text, p_source_id uuid, p_inspection_number text, p_presented_quantity numeric, p_inspection_type text DEFAULT 'full'::text, p_inspector_name text DEFAULT NULL::text, p_inspected_at timestamp with time zone DEFAULT now(), p_previous_inspection_id uuid DEFAULT NULL::uuid, p_rework_order_id uuid DEFAULT NULL::uuid, p_notes text DEFAULT NULL::text, p_defects jsonb DEFAULT '[]'::jsonb)
 RETURNS uuid
 LANGUAGE sql
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$select private.create_quality_inspection_impl(p_source_type,p_source_id,p_inspection_number,p_presented_quantity,p_inspection_type,p_inspector_name,p_inspected_at,p_previous_inspection_id,p_rework_order_id,p_notes,p_defects);$function$
;

CREATE OR REPLACE FUNCTION public.create_sales_invoice_draft(p_sales_order_id uuid, p_invoice_number text, p_invoice_date date, p_allocations jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
DECLARE
  v_invoice_id uuid;
BEGIN
  v_invoice_id := private.create_sales_invoice_draft_impl(
    p_sales_order_id,
    p_invoice_number,
    p_invoice_date,
    p_allocations
  );

  PERFORM private.post_sales_invoice_impl(v_invoice_id);
  RETURN v_invoice_id;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.dashboard_invoice_outstanding(p_branch_id uuid, p_as_of_date date)
 RETURNS TABLE(invoice_id uuid, document_type text, party_id uuid, document_date date, due_date date, exchange_rate numeric, invoice_total numeric, remaining numeric, paid_amount numeric, returned_amount numeric, refunded_amount numeric, document_number text, currency_code text)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if p_branch_id is null then raise exception 'A valid branch is required' using errcode='22023'; end if;
 if not private.has_any_permission(array['dashboard.view','sales.view','sales.create','sales.post','purchases.view','purchases.create','purchases.post','purchases.receive','accounting.view','reports.view','treasury.view','treasury.manage'],p_branch_id) then raise exception 'Invoice outstanding permission required' using errcode='42501'; end if;
 return query
 with docs as (
  select d.* from public.documents d where d.branch_id=p_branch_id and d.status='posted'
  and ((d.document_type='sales_invoice' and private.has_any_permission(array['sales.view','sales.create','sales.post','dashboard.view','reports.view','accounting.view','treasury.view','treasury.manage'],p_branch_id))
    or (d.document_type='purchase_invoice' and private.has_any_permission(array['purchases.view','purchases.create','purchases.post','dashboard.view','reports.view','accounting.view','treasury.view','treasury.manage'],p_branch_id)))
  and (p_as_of_date is null or d.document_date<=p_as_of_date)
 ), line_totals as (
  select dl.document_id,coalesce(sum(dl.line_total),0) subtotal from public.document_lines dl join docs d on d.id=dl.document_id group by dl.document_id
 ), paid as (select d.id invoice_document_id,private.invoice_paid_amount(d.id) paid_amount from docs d),
 returned as (select d.id agg_invoice_id,private.invoice_returned_amount(d.id) returned_amount from docs d),
 returned_totals as (select r.agg_invoice_id,coalesce(sum(r.returned_amount),0) returned_amount from returned r group by r.agg_invoice_id),
 refunded as (select d.id agg_invoice_id,private.invoice_refunded_amount(d.id) refunded_amount from docs d),
 refunded_totals as (select r.agg_invoice_id,coalesce(sum(r.refunded_amount),0) refunded_amount from refunded r group by r.agg_invoice_id),
 base_calc as (
  select d.id,d.branch_id,d.document_type,d.party_id,d.document_date,d.due_date,coalesce(nullif(d.exchange_rate,0),1) rate,
  greatest(coalesce(lt.subtotal,0)-coalesce(d.header_discount_amount,0)+coalesce(d.tax_amount,0)+case when d.document_type='purchase_invoice' then coalesce(public.purchase_invoice_additional_cost_for_document(d.branch_id,d.id),0) else 0 end,0) net_ccy,
  coalesce(p.paid_amount,0) voucher_paid_ccy,coalesce(rt.returned_amount,0) returned_ccy,coalesce(rf.refunded_amount,0) refunded_ccy,d.document_number,d.currency_code
  from docs d left join line_totals lt on lt.document_id=d.id left join paid p on p.invoice_document_id=d.id left join returned_totals rt on rt.agg_invoice_id=d.id left join refunded_totals rf on rf.agg_invoice_id=d.id
 ), with_before_manual as (
  select *,greatest(net_ccy-voucher_paid_ccy-returned_ccy+refunded_ccy,0) rem_before_ccy,greatest(net_ccy-voucher_paid_ccy-returned_ccy+refunded_ccy,0)*coalesce(nullif(rate,0),1) rem_before_base from base_calc
 ), manual_pool_keys as (
  select distinct d.branch_id,d.party_id,case when d.document_type='sales_invoice' then '1200' else '2100' end account_code from base_calc d
 ), manual_pools as (
  select k.branch_id,k.party_id,k.account_code,private.invoice_manual_settlement_pool(k.branch_id,k.party_id,k.account_code) pool_base from manual_pool_keys k
 ), fifo as (
  select b.*,coalesce(m.pool_base,0) pool_base,coalesce(sum(b.rem_before_base) over(partition by b.branch_id, b.party_id, b.document_type order by b.document_date asc,b.id asc rows between unbounded preceding and 1 preceding),0) cum_before_base
  from with_before_manual b left join manual_pools m on m.branch_id=b.branch_id and m.party_id=b.party_id and m.account_code=case when b.document_type='sales_invoice' then '1200' else '2100' end
 ), allocated as (
  select *,least(greatest(pool_base-cum_before_base,0),rem_before_base) manual_alloc_base from fifo
 )
 select a.id,a.document_type,a.party_id,a.document_date,a.due_date,a.rate,a.net_ccy,
 greatest(a.net_ccy-a.voucher_paid_ccy-a.manual_alloc_base/a.rate-a.returned_ccy+a.refunded_ccy,0),
 a.voucher_paid_ccy+a.manual_alloc_base/a.rate,a.returned_ccy,a.refunded_ccy,a.document_number,a.currency_code::text
 from allocated a order by a.document_date desc;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.delete_operation_permanently(p_kind text, p_id uuid)
 RETURNS void
 LANGUAGE sql
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
 select private.delete_operation_permanently_impl($1,$2); $function$
;

CREATE OR REPLACE FUNCTION public.edit_draft_purchase_return(p_return_id uuid, p_return_date date, p_reason text, p_notes text, p_lines jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  perform private.edit_draft_purchase_return_impl(p_return_id, p_return_date, p_reason, p_notes, p_lines);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.edit_draft_sales_return(p_return_id uuid, p_return_date date, p_reason text, p_notes text, p_lines jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  perform private.edit_draft_sales_return_impl(p_return_id, p_return_date, p_reason, p_notes, p_lines);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.guard_product_manufacture()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_can boolean;
begin
  select can_manufacture into v_can from public.products where id = new.product_id;
  if v_can is false then
    raise exception 'Product % is classified as not manufacturable', new.product_id
      using errcode = '23514';
  end if;
  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.guard_product_purchase_ready()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_can boolean;
  v_type text;
begin
  if new.product_id is null then
    return new;
  end if;
  select document_type into v_type from public.documents where id = new.document_id;
  if v_type is distinct from 'purchase_invoice' then
    return new;
  end if;
  select can_purchase_ready into v_can from public.products where id = new.product_id;
  if v_can is false then
    raise exception 'Product % is classified as not purchasable ready-made', new.product_id
      using errcode = '23514';
  end if;
  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.hr_create_payroll_draft(p_period_id uuid)
 RETURNS uuid
 LANGUAGE sql
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
  select private.hr_create_payroll_draft_impl($1);
$function$
;

CREATE OR REPLACE FUNCTION public.hr_update_payroll_item(p_item_id uuid, p_overtime_amount numeric, p_bonus_amount numeric, p_deduction_amount numeric, p_advance_deduction numeric)
 RETURNS void
 LANGUAGE sql
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
  select private.hr_update_payroll_item_impl($1,$2,$3,$4,$5);
$function$
;

create or replace view "public"."inventory_valuation" as  WITH lay AS (
         SELECT l.warehouse_id,
            l.product_id,
            l.variant_id,
            sum((l.quantity_remaining * l.unit_cost)) AS layer_value
           FROM stock_cost_layers l
          WHERE (l.quantity_remaining > (0)::numeric)
          GROUP BY l.warehouse_id, l.product_id, l.variant_id
        )
 SELECT sm.organization_id,
    sm.branch_id,
    sm.warehouse_id,
    w.code AS warehouse_code,
    w.name_ar AS warehouse_name_ar,
    w.name_en AS warehouse_name_en,
    w.warehouse_type,
    sm.product_id,
    p.sku,
    p.name_ar AS product_name_ar,
    p.name_en AS product_name_en,
    p.product_kind,
    sm.variant_id,
    pv.size_code,
    pv.color_code,
    sum(sm.quantity_in) AS total_in_quantity,
    sum(sm.quantity_out) AS total_out_quantity,
    sum((sm.quantity_in - sm.quantity_out)) AS quantity_on_hand,
    round(COALESCE(lay.layer_value, (0)::numeric), 4) AS inventory_value,
        CASE
            WHEN (sum((sm.quantity_in - sm.quantity_out)) > (0)::numeric) THEN round((COALESCE(lay.layer_value, (0)::numeric) / sum((sm.quantity_in - sm.quantity_out))), 6)
            ELSE (0)::numeric
        END AS average_unit_cost,
    min(sm.movement_date) AS first_movement_at,
    max(sm.movement_date) AS last_movement_at,
    count(*) AS movement_count,
        CASE
            WHEN (sum((sm.quantity_in - sm.quantity_out)) < (0)::numeric) THEN 'negative'::text
            WHEN (sum((sm.quantity_in - sm.quantity_out)) = (0)::numeric) THEN 'zero'::text
            WHEN (COALESCE(lay.layer_value, (0)::numeric) <= (0)::numeric) THEN 'unvalued'::text
            ELSE 'valued'::text
        END AS valuation_status
   FROM ((((stock_movements sm
     JOIN warehouses w ON ((w.id = sm.warehouse_id)))
     JOIN products p ON ((p.id = sm.product_id)))
     LEFT JOIN product_variants pv ON ((pv.id = sm.variant_id)))
     LEFT JOIN lay ON (((lay.warehouse_id = sm.warehouse_id) AND (lay.product_id = sm.product_id) AND (NOT (lay.variant_id IS DISTINCT FROM sm.variant_id)))))
  WHERE (p.product_kind <> 'service'::text)
  GROUP BY sm.organization_id, sm.branch_id, sm.warehouse_id, w.code, w.name_ar, w.name_en, w.warehouse_type, sm.product_id, p.sku, p.name_ar, p.name_en, p.product_kind, sm.variant_id, pv.size_code, pv.color_code, lay.layer_value;


CREATE OR REPLACE FUNCTION public.invoice_register_page(p_branch_id uuid, p_document_type text, p_limit integer DEFAULT 50, p_offset integer DEFAULT 0)
 RETURNS TABLE(document_id uuid, document_number text, document_date date, status text, party_id uuid, party_code text, party_name_ar text, party_name_en text, currency_code text, due_date date, notes text, warehouse_id uuid, warehouse_name_ar text, warehouse_name_en text, journal_id uuid, header_discount_amount numeric, tax_amount numeric, invoice_total numeric, paid_amount numeric, returned_amount numeric, outstanding_amount numeric, payment_status text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_limit integer := greatest(1, least(coalesce(p_limit, 50), 200));
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_branch_id is null then
    raise exception 'A valid branch is required' using errcode = '22023';
  end if;
  if p_document_type = 'sales_invoice' then
    if not private.has_any_permission(array['sales.view','sales.create','sales.post','sales.manage','reports.view'], p_branch_id) then
      raise exception 'Sales invoice register permission required' using errcode = '42501';
    end if;
  elsif p_document_type = 'purchase_invoice' then
    if not private.has_any_permission(array['purchases.view','purchases.create','purchases.receive','purchases.manage','reports.view'], p_branch_id) then
      raise exception 'Purchase invoice register permission required' using errcode = '42501';
    end if;
  else
    raise exception 'A valid invoice type is required' using errcode = '22023';
  end if;

  return query
  with page_docs as (
    select d.*
    from public.documents d
    where d.branch_id = p_branch_id
      and d.document_type = p_document_type
    order by d.document_date desc, d.id asc
    limit v_limit
    offset v_offset
  ),
  page_ids as (
    select coalesce(array_agg(d.id), '{}'::uuid[]) as ids
    from page_docs d
  ),
  line_aggregates as (
    select d.id as document_id,
      coalesce(sum(dl.line_total), 0) as line_subtotal,
      greatest(coalesce(sum(dl.line_total), 0) - coalesce(d.header_discount_amount, 0), 0) as invoice_total
    from page_docs d
    left join public.document_lines dl on dl.document_id = d.id
    group by d.id, d.header_discount_amount
  ),
  settled as (
    select s.*
    from public.invoice_settlement_for_branch(
      p_branch_id,
      null,
      (select ids from page_ids),
      false,
      null,
      0
    ) s
  ),
  purchase_docs as (
    select d.*
    from page_docs d
    where d.document_type = 'purchase_invoice'
      and d.status = 'posted'
      and d.document_number ~ '^[0-9]+$'
  ),
  purchase_companions as (
    select d.id as document_id, d.branch_id, j.id as journal_id
    from purchase_docs d
    join public.journals j
      on j.branch_id = d.branch_id
     and j.status = 'posted'
     and j.journal_number = 'MGRJV-P' || d.document_number
  ),
  purchase_linked_journals as (
    select c.document_id, c.journal_id from purchase_companions c
    union
    select c.document_id, j.id
    from purchase_companions c
    join public.journals j
      on j.reversal_of = c.journal_id
     and j.branch_id = c.branch_id
     and j.status = 'posted'
    union
    select d.id, j.id
    from purchase_docs d
    join purchase_companions c on c.document_id = d.id
    join public.journals j
      on j.branch_id = d.branch_id
     and j.status = 'posted'
     and substring(j.description, '^Reversal of MGRJV-P([0-9]+)[[:space:]]—') = d.document_number
  ),
  purchase_grouped_costs as (
    select l.document_id,
      jl.account_id,
      jl.account_code,
      coalesce(jl.currency_code::text, '') as currency_code,
      sum(coalesce(jl.debit, 0) - coalesce(jl.credit, 0)) as amount
    from purchase_linked_journals l
    join public.journal_lines jl on jl.journal_id = l.journal_id
    group by l.document_id, jl.account_id, jl.account_code, jl.currency_code
    having abs(sum(coalesce(jl.debit, 0) - coalesce(jl.credit, 0))) > 0.005
  ),
  purchase_costs as (
    select d.id as document_id,
      coalesce(sum(g.amount) filter (
        where g.account_code <> '2100'
          and g.account_code <> '6120'
          and (g.currency_code = '' or g.currency_code = d.currency_code::text or d.currency_code is null)
      ), 0) as additional_cost
    from purchase_docs d
    left join purchase_grouped_costs g on g.document_id = d.id
    group by d.id, d.currency_code
  )
  select
    d.id as document_id,
    d.document_number,
    d.document_date,
    d.status,
    d.party_id,
    p.party_code,
    p.name_ar as party_name_ar,
    p.name_en as party_name_en,
    d.currency_code::text,
    d.due_date,
    d.notes,
    coalesce(si.warehouse_id, pi.warehouse_id) as warehouse_id,
    w.name_ar as warehouse_name_ar,
    w.name_en as warehouse_name_en,
    coalesce(si.journal_id, pi.journal_id) as journal_id,
    coalesce(d.header_discount_amount, 0)::numeric(20,4) as header_discount_amount,
    coalesce(d.tax_amount, 0)::numeric(20,4) as tax_amount,
    case
      when d.document_type = 'purchase_invoice' then
        greatest(
          coalesce(
            s.invoice_total,
            coalesce(lines.line_subtotal, 0) - coalesce(d.header_discount_amount, 0) + coalesce(d.tax_amount, 0),
            0
          ) + coalesce(pc.additional_cost, 0),
          0
        )::numeric(20,4)
      else
        coalesce(s.invoice_total, lines.invoice_total, 0)::numeric(20,4)
    end as invoice_total,
    coalesce(s.paid_amount, 0)::numeric(20,4) as paid_amount,
    coalesce(s.returned_amount, 0)::numeric(20,4) as returned_amount,
    case
      when d.document_type = 'purchase_invoice' then
        greatest(
          coalesce(
            s.outstanding_amount,
            coalesce(lines.line_subtotal, 0) - coalesce(d.header_discount_amount, 0) + coalesce(d.tax_amount, 0)
          ) + coalesce(pc.additional_cost, 0),
          0
        )::numeric(20,4)
      else
        coalesce(s.outstanding_amount, 0)::numeric(20,4)
    end as outstanding_amount,
    case
      when d.document_type = 'purchase_invoice' and s.invoice_document_id is not null then
        case
          when greatest(coalesce(s.outstanding_amount, 0) + coalesce(pc.additional_cost, 0), 0) <= 0.005 then 'settled'
          when coalesce(s.paid_amount, 0) > 0 or coalesce(s.returned_amount, 0) > 0 then 'partial'
          else 'unpaid'
        end
      else s.payment_status
    end as payment_status
  from page_docs d
  left join public.parties p on p.id = d.party_id
  left join public.sales_invoices si on si.document_id = d.id and d.document_type = 'sales_invoice'
  left join public.purchase_invoices pi on pi.document_id = d.id and d.document_type = 'purchase_invoice'
  left join public.warehouses w on w.id = coalesce(si.warehouse_id, pi.warehouse_id)
  left join settled s on s.invoice_document_id = d.id
  left join line_aggregates lines on lines.document_id = d.id
  left join purchase_costs pc on pc.document_id = d.id
  order by d.document_date desc, d.id asc;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.party_balances(p_organization_id uuid, p_as_of_date date)
 RETURNS TABLE(party_id uuid, balance numeric)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_organization_id is null then
    raise exception 'A valid organization is required' using errcode = '22023';
  end if;
  if not private.has_org_permission(
       array['dashboard.view','sales.view','sales.create','sales.post','purchases.view','purchases.create','purchases.post','purchases.receive','accounting.view','treasury.view','treasury.manage','reports.view','settings.view','settings.manage','parties.view','parties.manage'],
       p_organization_id) then
    raise exception 'Party balance permission required' using errcode = '42501';
  end if;

  return query
  with movements as (
    select d.party_id as mv_party_id,
           case d.document_type
             when 'sales_invoice' then 1
             when 'sales' then 1
             when 'purchase_invoice' then -1
             when 'purchase' then -1
             else 0
           end
           * greatest(coalesce((
               select sum(dl.line_total) from public.document_lines dl
               where dl.document_id = d.id
             ), 0) - coalesce(d.header_discount_amount, 0) + coalesce(d.tax_amount, 0), 0)
           * (case when d.exchange_rate is null or d.exchange_rate <= 0
                   then 1 else d.exchange_rate end) as mv_amount
    from public.documents d
    where d.organization_id = p_organization_id
      and d.status = 'posted'
      and d.party_id is not null
      and (p_as_of_date is null or d.document_date <= p_as_of_date)
    union all
    select c.party_id,
           case c.document_type
             when 'payment' then 1
             when 'customer_refund' then 1
             when 'receipt' then -1
             when 'supplier_refund' then -1
             else 0
           end
           * coalesce(c.amount, 0)
           * (case when c.exchange_rate is null or c.exchange_rate <= 0
                   then 1 else c.exchange_rate end)
    from public.cash_documents c
    where c.organization_id = p_organization_id
      and c.status = 'posted'
      and c.party_id is not null
      and (p_as_of_date is null or c.document_date <= p_as_of_date)
    union all
    select r.party_id,
           -coalesce(r.total_amount, 0)
           * (case when r.exchange_rate is null or r.exchange_rate <= 0
                   then 1 else r.exchange_rate end)
    from public.sales_returns r
    where r.organization_id = p_organization_id
      and r.status = 'posted'
      and r.party_id is not null
      and (p_as_of_date is null or r.return_date <= p_as_of_date)
    union all
    select r.party_id,
           coalesce(r.total_amount, 0)
           * (case when r.exchange_rate is null or r.exchange_rate <= 0
                   then 1 else r.exchange_rate end)
    from public.purchase_returns r
    where r.organization_id = p_organization_id
      and r.status = 'posted'
      and r.party_id is not null
      and (p_as_of_date is null or r.return_date <= p_as_of_date)
    union all
    select jl.party_id, coalesce(jl.debit, 0) - coalesce(jl.credit, 0)
    from public.journal_lines jl
    join public.journals j
      on j.id = jl.journal_id
     and j.organization_id = p_organization_id
     and j.status = 'posted'
     and (p_as_of_date is null or j.journal_date <= p_as_of_date)
    where jl.account_code in ('1200', '2100')
      and jl.party_id is not null
      and not exists (
        select 1 from public.sales_invoices si where si.journal_id = j.id)
      and not exists (
        select 1 from public.purchase_invoices pi where pi.journal_id = j.id)
      and not exists (
        select 1 from public.cash_documents cd
        where cd.journal_id = j.id and cd.organization_id = p_organization_id)
      and not exists (
        select 1 from public.sales_returns sr
        where sr.journal_id = j.id and sr.organization_id = p_organization_id)
      and not exists (
        select 1 from public.purchase_returns pr
        where pr.journal_id = j.id and pr.organization_id = p_organization_id)
  )
  select m.mv_party_id, coalesce(sum(m.mv_amount), 0)
  from movements m
  where m.mv_party_id is not null
  group by m.mv_party_id;
end;
$function$
;

create or replace view "public"."product_register" as  SELECT p.id,
    p.organization_id,
    p.sku,
    p.name_ar,
    p.name_en,
    p.product_kind,
    p.base_unit,
    p.barcode,
    p.is_active,
    p.created_at,
    p.reorder_level,
    p.default_warehouse_id,
    COALESCE(v.variant_count, (0)::bigint) AS variant_count,
        CASE
            WHEN (p.product_kind = 'service'::text) THEN (0)::numeric
            ELSE COALESCE(b.qty_on_hand, (0)::numeric)
        END AS current_balance,
    p.can_manufacture,
    p.can_purchase_ready
   FROM ((products p
     LEFT JOIN ( SELECT pv.product_id,
            count(*) AS variant_count
           FROM product_variants pv
          GROUP BY pv.product_id) v ON ((v.product_id = p.id)))
     LEFT JOIN ( SELECT sm.product_id,
            sum((sm.quantity_in - sm.quantity_out)) AS qty_on_hand
           FROM stock_movements sm
          GROUP BY sm.product_id) b ON ((b.product_id = p.id)));


CREATE OR REPLACE FUNCTION public.purchase_invoice_additional_cost_for_document(p_branch_id uuid, p_document_id uuid)
 RETURNS numeric
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
with doc as materialized (
 select d.id,d.document_number,d.currency_code from public.documents d
 where d.id=p_document_id and d.branch_id=p_branch_id and d.document_type='purchase_invoice' and d.status='posted'
), companions as materialized (
 select d.id as document_id,j.id as journal_id from doc d join public.journals j on j.branch_id=p_branch_id and j.status='posted' and j.journal_number='MGRJV-P'||d.document_number where d.document_number ~ '^[0-9]+$'
), linked as (
 select document_id,journal_id from companions
 union select c.document_id,j.id from companions c join public.journals j on j.reversal_of=c.journal_id where j.branch_id=p_branch_id and j.status='posted'
 union select d.id,j.id from doc d join companions c on c.document_id=d.id join public.journals j on j.branch_id=p_branch_id and j.status='posted' and substring(j.description from '^Reversal of MGRJV-P([0-9]+)[[:space:]]—')=d.document_number where d.document_number ~ '^[0-9]+$'
), grouped as materialized (
 select l.document_id,jl.account_id,jl.account_code::text as account_code,coalesce(jl.currency_code::text,'') as currency_code,sum(coalesce(jl.debit,0)-coalesce(jl.credit,0)) as amount
 from linked l join public.journal_lines jl on jl.journal_id=l.journal_id group by l.document_id,jl.account_id,jl.account_code,jl.currency_code having abs(sum(coalesce(jl.debit,0)-coalesce(jl.credit,0)))>0.005
)
select coalesce(sum(g.amount) filter(where g.account_code<>'2100' and g.account_code<>'0001' and (g.currency_code='' or g.currency_code=d.currency_code or d.currency_code is null)),0)
from doc d left join grouped g on g.document_id=d.id;
$function$
;

CREATE OR REPLACE FUNCTION public.purchase_invoice_display(p_branch_id uuid, p_ids uuid[], p_include_costs boolean DEFAULT false)
 RETURNS TABLE(document_id uuid, invoice_total numeric, additional_cost numeric, outstanding numeric, payment_status text, costs jsonb)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
WITH docs AS MATERIALIZED (SELECT d.id,d.document_number,d.currency_code,d.header_discount_amount,d.tax_amount,d.status FROM public.documents d WHERE d.branch_id=p_branch_id AND d.document_type='purchase_invoice' AND d.id=ANY(p_ids)),
lines AS (SELECT d.id,coalesce(sum(l.line_total),0) amount FROM docs d LEFT JOIN public.document_lines l ON l.document_id=d.id GROUP BY d.id),
companions AS MATERIALIZED (SELECT d.id document_id,j.id journal_id FROM docs d JOIN public.journals j ON j.branch_id=p_branch_id AND j.status='posted' AND j.journal_number='MGRJV-P'||d.document_number WHERE d.status='posted' AND d.document_number ~ '^[0-9]+$'),
linked AS (SELECT document_id,journal_id FROM companions UNION SELECT c.document_id,j.id FROM companions c JOIN public.journals j ON j.reversal_of=c.journal_id WHERE j.branch_id=p_branch_id AND j.status='posted' UNION SELECT d.id,j.id FROM docs d JOIN companions c ON c.document_id=d.id JOIN public.journals j ON substring(j.description from '^Reversal of MGRJV-P([0-9]+)[[:space:]]—')=d.document_number WHERE j.branch_id=p_branch_id AND j.status='posted' AND d.document_number ~ '^[0-9]+$'),
grouped AS MATERIALIZED (SELECT l.document_id,jl.account_id,jl.account_code::text account_code,coalesce(jl.currency_code::text,'') currency_code,coalesce(a.name_ar,jl.account_code::text,'') label_ar,coalesce(a.name_en,a.name_ar,jl.account_code::text,'') label_en,sum(coalesce(jl.debit,0)-coalesce(jl.credit,0)) amount FROM linked l JOIN public.journal_lines jl ON jl.journal_id=l.journal_id LEFT JOIN public.chart_of_accounts a ON a.id=jl.account_id WHERE jl.account_code<>'2100' AND jl.account_code<>'0001' GROUP BY l.document_id,jl.account_id,jl.account_code,jl.currency_code,a.name_ar,a.name_en HAVING abs(sum(coalesce(jl.debit,0)-coalesce(jl.credit,0)))>0.005),
extra AS (SELECT d.id,coalesce(sum(g.amount) FILTER(WHERE g.currency_code='' OR g.currency_code=d.currency_code OR d.currency_code IS NULL),0) amount,CASE WHEN p_include_costs THEN coalesce(jsonb_agg(jsonb_build_object('account_code',g.account_code,'label_ar',g.label_ar,'label_en',g.label_en,'currency_code',g.currency_code,'amount',g.amount) ORDER BY g.amount DESC) FILTER(WHERE g.document_id IS NOT NULL AND (g.currency_code='' OR g.currency_code=d.currency_code)),'[]'::jsonb) ELSE '[]'::jsonb END costs FROM docs d LEFT JOIN grouped g ON g.document_id=d.id GROUP BY d.id,d.currency_code),
settlements AS MATERIALIZED (SELECT * FROM public.invoice_settlement_for_branch(p_branch_id,p_invoice_ids=>p_ids,p_open_only=>false,p_limit=>null,p_offset=>0)),
totals AS (SELECT d.id,greatest(0,l.amount-coalesce(d.header_discount_amount,0)+coalesce(d.tax_amount,0)+e.amount) total,greatest(0,l.amount-coalesce(d.header_discount_amount,0)+coalesce(d.tax_amount,0)) base_total,e.amount extra,e.costs FROM docs d JOIN lines l ON l.id=d.id JOIN extra e ON e.id=d.id)
SELECT t.id,t.total,t.extra,greatest(0,coalesce(s.outstanding_amount,t.base_total+t.extra)),CASE WHEN s.invoice_document_id IS NULL THEN NULL WHEN greatest(0,coalesce(s.outstanding_amount,t.base_total+t.extra))<=0.005 THEN 'settled' WHEN coalesce(s.paid_amount,0)>0 OR coalesce(s.returned_amount,0)>0 THEN 'partial' ELSE 'unpaid' END,t.costs
FROM totals t LEFT JOIN settlements s ON s.invoice_document_id=t.id;
$function$
;

create or replace view "public"."purchase_returnable_allocations" as  SELECT a.id AS allocation_id,
    inv.id AS invoice_document_id,
    inv.document_number AS invoice_number,
    inv.document_date AS invoice_date,
    inv.party_id,
    p.party_code,
    p.name_ar AS party_name_ar,
    p.name_en AS party_name_en,
    rl.id AS receipt_line_id,
    COALESCE(prh.warehouse_id, pi.warehouse_id) AS warehouse_id,
    il.product_id,
    il.variant_id,
    pr.sku,
    pr.name_ar AS product_name_ar,
    pr.name_en AS product_name_en,
    v.size_code,
    v.color_code,
    COALESCE(rl.unit_code, a.unit_code, pr.base_unit) AS unit_code,
    (COALESCE(rl.conversion_to_base, a.conversion_to_base, (1)::numeric))::numeric(20,8) AS conversion_to_base,
    (COALESCE(rl.unit_cost, a.unit_cost))::numeric(20,4) AS unit_cost,
    a.quantity AS allocated_quantity,
    COALESCE(sum(prl.returned_quantity) FILTER (WHERE (phr.id IS NOT NULL)), (0)::numeric) AS returned_quantity,
    (a.quantity - COALESCE(sum(prl.returned_quantity) FILTER (WHERE (phr.id IS NOT NULL)), (0)::numeric)) AS available_quantity,
    round((il.line_total / NULLIF(il.quantity, (0)::numeric)), 6) AS unit_price
   FROM (((((((((((purchase_invoice_allocations a
     JOIN document_lines il ON ((il.id = a.invoice_line_id)))
     JOIN documents inv ON (((inv.id = il.document_id) AND (inv.document_type = 'purchase_invoice'::text) AND (inv.status = 'posted'::text))))
     JOIN purchase_invoices pi ON ((pi.document_id = inv.id)))
     LEFT JOIN purchase_receipt_lines rl ON ((rl.id = a.receipt_line_id)))
     LEFT JOIN purchase_receipts prh ON (((prh.id = rl.receipt_id) AND (prh.status = 'posted'::text))))
     LEFT JOIN document_lines ol ON (((ol.id = rl.purchase_order_line_id) AND (ol.product_id = il.product_id) AND (NOT (ol.variant_id IS DISTINCT FROM il.variant_id)))))
     JOIN products pr ON ((pr.id = il.product_id)))
     LEFT JOIN parties p ON ((p.id = inv.party_id)))
     LEFT JOIN product_variants v ON ((v.id = il.variant_id)))
     LEFT JOIN purchase_return_lines prl ON ((prl.purchase_invoice_allocation_id = a.id)))
     LEFT JOIN purchase_returns phr ON (((phr.id = prl.purchase_return_id) AND (phr.status = ANY (ARRAY['draft'::text, 'posted'::text])))))
  WHERE (((pi.purchase_order_id IS NULL) AND (a.receipt_line_id IS NULL)) OR ((pi.purchase_order_id IS NOT NULL) AND (prh.id IS NOT NULL) AND (prh.purchase_order_id = pi.purchase_order_id) AND (ol.id IS NOT NULL)))
  GROUP BY a.id, inv.id, inv.document_number, inv.document_date, inv.party_id, p.party_code, p.name_ar, p.name_en, rl.id, prh.warehouse_id, pi.warehouse_id, il.product_id, il.variant_id, pr.sku, pr.name_ar, pr.name_en, v.size_code, v.color_code, rl.unit_code, a.unit_code, pr.base_unit, rl.conversion_to_base, a.conversion_to_base, rl.unit_cost, a.unit_cost, a.quantity, il.line_total, il.quantity;


CREATE OR REPLACE FUNCTION public.reopen_financial_period(p_period_id uuid, p_reason text)
 RETURNS void
 LANGUAGE sql
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$ select private.reopen_financial_period_impl(p_period_id,p_reason); $function$
;

CREATE OR REPLACE FUNCTION public.report_invoice_remaining(p_branch_id uuid, p_document_type text, p_as_of date)
 RETURNS TABLE(id uuid, document_number text, document_date date, due_date date, party_id uuid, party_name_ar text, party_name_en text, currency_code text, exchange_rate numeric, remaining_base numeric)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_branch_id is null or p_as_of is null then raise exception 'A valid branch and as-of date are required' using errcode = '22023'; end if;
  if not private.has_any_permission(array['reports.view','accounting.view','dashboard.view','sales.view','purchases.view'], p_branch_id) then
    raise exception 'Report permission required' using errcode = '42501';
  end if;
  return query
  with docs as (
    select d.*
    from public.documents d
    where d.branch_id = p_branch_id
      and d.document_type = p_document_type
      and d.status = 'posted'
      and d.document_date <= p_as_of
  ),
  totals as (
    select d.id,
           greatest(coalesce((select sum(dl.line_total) from public.document_lines dl where dl.document_id = d.id), 0)
                    - coalesce(d.header_discount_amount, 0), 0) as net_ccy,
           coalesce((select sum(a.allocated_amount)
                     from public.cash_document_allocations a
                     join public.cash_documents cd on cd.id = a.cash_document_id and cd.status = 'posted'
                     where a.invoice_document_id = d.id), 0) as paid_ccy,
           coalesce((select sum(r.total_amount) from public.sales_returns r
                     where r.sales_invoice_document_id = d.id and r.status = 'posted'), 0)
           + coalesce((select sum(r.total_amount) from public.purchase_returns r
                       where r.purchase_invoice_document_id = d.id and r.status = 'posted'), 0) as returned_ccy,
           coalesce((select sum(ra.allocated_amount)
                     from public.cash_document_return_allocations ra
                     join public.cash_documents cd2 on cd2.id = ra.cash_document_id and cd2.status = 'posted'
                     join public.sales_returns sr on sr.id = ra.sales_return_id and sr.status = 'posted'
                     where sr.sales_invoice_document_id = d.id), 0)
           + coalesce((select sum(ra.allocated_amount)
                       from public.cash_document_return_allocations ra
                       join public.cash_documents cd2 on cd2.id = ra.cash_document_id and cd2.status = 'posted'
                       join public.purchase_returns pr on pr.id = ra.purchase_return_id and pr.status = 'posted'
                       where pr.purchase_invoice_document_id = d.id), 0) as refunded_ccy
    from docs d
  )
  select t.id, t.document_number::text, t.document_date, t.due_date, t.party_id,
         pa.name_ar, pa.name_en, t.currency_code::text,
         coalesce(nullif(t.exchange_rate, 0), 1) as exchange_rate,
         t.remaining_ccy * coalesce(nullif(t.exchange_rate, 0), 1) as remaining_base
  from (
    select d2.id, d2.document_number, d2.document_date, d2.due_date, d2.party_id,
           d2.currency_code, d2.exchange_rate,
           greatest(tt.net_ccy - tt.paid_ccy - tt.returned_ccy + tt.refunded_ccy, 0) as remaining_ccy
    from docs d2
    join totals tt on tt.id = d2.id
  ) t
  left join public.parties pa on pa.id = t.party_id
  where t.remaining_ccy > 0.005
  order by t.document_date desc, t.id desc;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.restore_cancelled_cash_document(p_cash_document_id uuid)
 RETURNS void
 LANGUAGE sql
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
 select private.restore_cancelled_cash_document_impl($1); $function$
;

CREATE OR REPLACE FUNCTION public.restore_cancelled_cash_transfer(p_transfer_id uuid)
 RETURNS void
 LANGUAGE sql
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
 select private.restore_cancelled_cash_transfer_impl($1); $function$
;

CREATE OR REPLACE FUNCTION public.restore_cancelled_purchase_invoice_draft(p_invoice_id uuid)
 RETURNS void
 LANGUAGE sql
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
 select private.restore_cancelled_purchase_invoice_draft_impl($1);
$function$
;

CREATE OR REPLACE FUNCTION public.restore_cancelled_sales_invoice_draft(p_invoice_id uuid)
 RETURNS void
 LANGUAGE sql
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
 select private.restore_cancelled_sales_invoice_draft_impl($1); $function$
;

CREATE OR REPLACE FUNCTION public.reverse_journal(p_journal_id uuid, p_reversal_date date, p_reason text)
 RETURNS uuid
 LANGUAGE sql
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$ SELECT private.reverse_journal_impl($1, $2, $3); $function$
;

create or replace view "public"."sales_returnable_allocations" as  SELECT a.id AS allocation_id,
    inv.id AS invoice_document_id,
    inv.document_number AS invoice_number,
    inv.document_date AS invoice_date,
    inv.party_id,
    p.party_code,
    p.name_ar AS party_name_ar,
    p.name_en AS party_name_en,
    il.product_id,
    il.variant_id,
    pr.sku,
    pr.name_ar AS product_name_ar,
    pr.name_en AS product_name_en,
    v.size_code,
    v.color_code,
    dl.id AS delivery_line_id,
    COALESCE(sd.warehouse_id, si.warehouse_id) AS original_warehouse_id,
    a.quantity AS allocated_quantity,
    COALESCE(sum(srl.returned_quantity) FILTER (WHERE (sr.id IS NOT NULL)), (0)::numeric) AS returned_quantity,
    (a.quantity - COALESCE(sum(srl.returned_quantity) FILTER (WHERE (sr.id IS NOT NULL)), (0)::numeric)) AS available_quantity,
    round((il.line_total / NULLIF(il.quantity, (0)::numeric)), 6) AS unit_price,
    COALESCE(a.unit_cost, c.unit_cost) AS unit_cost,
    il.unit_code,
    il.conversion_to_base
   FROM ((((((((((((sales_invoice_allocations a
     JOIN document_lines il ON ((il.id = a.invoice_line_id)))
     JOIN documents inv ON (((inv.id = il.document_id) AND (inv.document_type = 'sales_invoice'::text) AND (inv.status = 'posted'::text))))
     JOIN sales_invoices si ON ((si.document_id = inv.id)))
     LEFT JOIN sales_delivery_lines dl ON ((dl.id = a.delivery_line_id)))
     LEFT JOIN sales_deliveries sd ON (((sd.id = dl.delivery_id) AND (sd.status = 'posted'::text) AND (sd.sales_order_id = si.sales_order_id))))
     LEFT JOIN document_lines ol ON (((ol.id = dl.sales_order_line_id) AND (ol.product_id = il.product_id) AND (NOT (ol.variant_id IS DISTINCT FROM il.variant_id)))))
     LEFT JOIN sales_delivery_costs c ON ((c.sales_delivery_line_id = dl.id)))
     JOIN products pr ON ((pr.id = il.product_id)))
     LEFT JOIN parties p ON ((p.id = inv.party_id)))
     LEFT JOIN product_variants v ON ((v.id = il.variant_id)))
     LEFT JOIN sales_return_lines srl ON ((srl.sales_invoice_allocation_id = a.id)))
     LEFT JOIN sales_returns sr ON (((sr.id = srl.sales_return_id) AND (sr.status = ANY (ARRAY['draft'::text, 'posted'::text])))))
  WHERE (((si.sales_order_id IS NULL) AND (a.delivery_line_id IS NULL)) OR ((si.sales_order_id IS NOT NULL) AND (sd.id IS NOT NULL) AND (ol.id IS NOT NULL)))
  GROUP BY a.id, inv.id, inv.document_number, inv.document_date, inv.party_id, p.party_code, p.name_ar, p.name_en, il.product_id, il.variant_id, pr.sku, pr.name_ar, pr.name_en, v.size_code, v.color_code, dl.id, sd.warehouse_id, si.warehouse_id, a.quantity, il.line_total, il.quantity, a.unit_cost, c.unit_cost, il.unit_code, il.conversion_to_base;


CREATE OR REPLACE FUNCTION public.set_purchase_invoice_draft_warehouse(p_invoice_id uuid, p_warehouse_id uuid)
 RETURNS void
 LANGUAGE sql
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
 select private.set_purchase_invoice_draft_warehouse_impl($1,$2);
$function$
;

CREATE OR REPLACE FUNCTION public.set_sales_invoice_draft_warehouse(p_invoice_id uuid, p_warehouse_id uuid)
 RETURNS void
 LANGUAGE sql
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
 select private.set_sales_invoice_draft_warehouse_impl($1,$2);
$function$
;

CREATE OR REPLACE FUNCTION public.update_cash_document_draft_match(p_cash_document_id uuid, p_party_id uuid, p_invoice_document_id uuid, p_allocated_amount numeric)
 RETURNS void
 LANGUAGE sql
 SET search_path TO ''
AS $function$
  select private.update_cash_document_draft_match($1,$2,$3,$4);
$function$
;

CREATE OR REPLACE FUNCTION public.update_draft_trade_document_line(p_document_id uuid, p_line_id uuid, p_product_id uuid, p_variant_id uuid, p_quantity numeric, p_unit_price numeric, p_discount_amount numeric)
 RETURNS void
 LANGUAGE sql
 SET search_path TO ''
AS $function$
  select private.update_draft_trade_document_line(
    p_document_id, p_line_id, p_product_id, p_variant_id,
    p_quantity, p_unit_price, p_discount_amount
  );
$function$
;

create or replace view "public"."invoice_settlement_status" as  WITH all_docs AS (
         SELECT d.id,
            d.organization_id,
            d.branch_id,
            d.document_type,
            d.document_number,
            d.document_date,
            d.party_id,
            d.currency_code,
            d.exchange_rate,
            d.status,
            d.notes,
            d.created_by,
            d.created_at,
            d.approved_at,
            d.approved_by,
            d.due_date,
            d.header_discount_amount,
            d.header_discount_rate,
            d.tax_amount
           FROM documents d
          WHERE ((d.status = 'posted'::text) AND (d.document_type = ANY (ARRAY['sales_invoice'::text, 'purchase_invoice'::text])) AND (((d.document_type = 'sales_invoice'::text) AND private.has_any_permission(ARRAY['sales.view'::text, 'sales.create'::text, 'sales.post'::text], d.branch_id)) OR ((d.document_type = 'purchase_invoice'::text) AND private.has_any_permission(ARRAY['purchases.view'::text, 'purchases.create'::text, 'purchases.post'::text], d.branch_id))))
        ), line_totals AS (
         SELECT dl.document_id,
            COALESCE(sum(dl.line_total), (0)::numeric) AS subtotal
           FROM (document_lines dl
             JOIN all_docs d ON ((d.id = dl.document_id)))
          GROUP BY dl.document_id
        ), voucher_paid AS (
         SELECT d.id AS invoice_document_id,
            private.invoice_paid_amount(d.id) AS paid_amount
           FROM all_docs d
        ), returned_agg AS (
         SELECT d.id AS agg_invoice_id,
            private.invoice_returned_amount(d.id) AS returned_amount
           FROM all_docs d
        ), returned_totals AS (
         SELECT returned_agg.agg_invoice_id,
            COALESCE(sum(returned_agg.returned_amount), (0)::numeric) AS returned_amount
           FROM returned_agg
          GROUP BY returned_agg.agg_invoice_id
        ), refunded_agg AS (
         SELECT d.id AS agg_invoice_id,
            private.invoice_refunded_amount(d.id) AS refunded_amount
           FROM all_docs d
        ), refunded_totals AS (
         SELECT refunded_agg.agg_invoice_id,
            COALESCE(sum(refunded_agg.refunded_amount), (0)::numeric) AS refunded_amount
           FROM refunded_agg
          GROUP BY refunded_agg.agg_invoice_id
        ), base_calc AS (
         SELECT d.id,
            d.organization_id,
            d.branch_id,
            d.document_type,
            d.party_id,
            d.currency_code,
            d.document_date,
            d.due_date,
            COALESCE(NULLIF(d.exchange_rate, (0)::numeric), (1)::numeric) AS rate,
            GREATEST((((COALESCE(lt.subtotal, (0)::numeric) - COALESCE(d.header_discount_amount, (0)::numeric)) + COALESCE(d.tax_amount, (0)::numeric)) +
                CASE
                    WHEN (d.document_type = 'purchase_invoice'::text) THEN COALESCE(purchase_invoice_additional_cost_for_document(d.branch_id, d.id), (0)::numeric)
                    ELSE (0)::numeric
                END), (0)::numeric) AS net_ccy,
            COALESCE(vp.paid_amount, (0)::numeric) AS voucher_paid_ccy,
            COALESCE(rt.returned_amount, (0)::numeric) AS returned_ccy,
            COALESCE(rf.refunded_amount, (0)::numeric) AS refunded_ccy
           FROM ((((all_docs d
             LEFT JOIN line_totals lt ON ((lt.document_id = d.id)))
             LEFT JOIN voucher_paid vp ON ((vp.invoice_document_id = d.id)))
             LEFT JOIN returned_totals rt ON ((rt.agg_invoice_id = d.id)))
             LEFT JOIN refunded_totals rf ON ((rf.agg_invoice_id = d.id)))
        ), with_before_manual AS (
         SELECT base_calc.id,
            base_calc.organization_id,
            base_calc.branch_id,
            base_calc.document_type,
            base_calc.party_id,
            base_calc.currency_code,
            base_calc.document_date,
            base_calc.due_date,
            base_calc.rate,
            base_calc.net_ccy,
            base_calc.voucher_paid_ccy,
            base_calc.returned_ccy,
            base_calc.refunded_ccy,
            GREATEST((((base_calc.net_ccy - base_calc.voucher_paid_ccy) - base_calc.returned_ccy) + base_calc.refunded_ccy), (0)::numeric) AS rem_before_ccy,
            (GREATEST((((base_calc.net_ccy - base_calc.voucher_paid_ccy) - base_calc.returned_ccy) + base_calc.refunded_ccy), (0)::numeric) * COALESCE(NULLIF(base_calc.rate, (0)::numeric), (1)::numeric)) AS rem_before_base
           FROM base_calc
        ), manual_pool_keys AS (
         SELECT DISTINCT b.branch_id,
            b.party_id,
                CASE
                    WHEN (b.document_type = 'sales_invoice'::text) THEN '1200'::text
                    ELSE '2100'::text
                END AS account_code
           FROM with_before_manual b
        ), manual_pools AS (
         SELECT k.branch_id,
            k.party_id,
            k.account_code,
            private.invoice_manual_settlement_pool(k.branch_id, k.party_id, k.account_code) AS pool_base
           FROM manual_pool_keys k
        ), fifo AS (
         SELECT b.id,
            b.organization_id,
            b.branch_id,
            b.document_type,
            b.party_id,
            b.currency_code,
            b.document_date,
            b.due_date,
            b.rate,
            b.net_ccy,
            b.voucher_paid_ccy,
            b.returned_ccy,
            b.refunded_ccy,
            b.rem_before_ccy,
            b.rem_before_base,
            COALESCE(m.pool_base, (0)::numeric) AS pool_base,
            COALESCE(sum(b.rem_before_base) OVER (PARTITION BY b.branch_id, b.party_id, b.document_type ORDER BY b.document_date, b.id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), (0)::numeric) AS cum_before_base
           FROM (with_before_manual b
             LEFT JOIN manual_pools m ON (((m.branch_id = b.branch_id) AND (m.party_id = b.party_id) AND (m.account_code =
                CASE
                    WHEN (b.document_type = 'sales_invoice'::text) THEN '1200'::text
                    ELSE '2100'::text
                END))))
        ), allocated AS (
         SELECT fifo.id,
            fifo.organization_id,
            fifo.branch_id,
            fifo.document_type,
            fifo.party_id,
            fifo.currency_code,
            fifo.document_date,
            fifo.due_date,
            fifo.rate,
            fifo.net_ccy,
            fifo.voucher_paid_ccy,
            fifo.returned_ccy,
            fifo.refunded_ccy,
            fifo.rem_before_ccy,
            fifo.rem_before_base,
            fifo.pool_base,
            fifo.cum_before_base,
            LEAST(GREATEST((fifo.pool_base - fifo.cum_before_base), (0)::numeric), fifo.rem_before_base) AS manual_alloc_base
           FROM fifo
        )
 SELECT id AS invoice_document_id,
    organization_id,
    branch_id,
    document_type,
    party_id,
    currency_code,
    document_date,
    due_date,
    (net_ccy)::numeric(20,4) AS invoice_total,
    (LEAST((voucher_paid_ccy + (manual_alloc_base / rate)), GREATEST(((net_ccy - returned_ccy) + refunded_ccy), (0)::numeric)))::numeric(20,4) AS paid_amount,
    (LEAST(returned_ccy, net_ccy))::numeric(20,4) AS returned_amount,
    (GREATEST((((net_ccy - (voucher_paid_ccy + (manual_alloc_base / rate))) - returned_ccy) + refunded_ccy), (0)::numeric))::numeric(20,4) AS outstanding_amount,
        CASE
            WHEN (net_ccy <= ((((voucher_paid_ccy + (manual_alloc_base / rate)) + returned_ccy) - refunded_ccy) + 0.005)) THEN 'settled'::text
            WHEN (((voucher_paid_ccy + (manual_alloc_base / rate)) > (0)::numeric) OR (returned_ccy > (0)::numeric)) THEN 'partial'::text
            ELSE 'unpaid'::text
        END AS payment_status,
    ((manual_alloc_base / rate))::numeric(20,4) AS journal_settled_amount
   FROM allocated a
  WHERE (((document_type = 'sales_invoice'::text) AND (EXISTS ( SELECT 1
           FROM sales_invoices si
          WHERE ((si.document_id = a.id) AND (si.journal_id IS NOT NULL)))) AND private.has_any_permission(ARRAY['sales.view'::text, 'sales.create'::text, 'sales.post'::text], branch_id)) OR ((document_type = 'purchase_invoice'::text) AND (EXISTS ( SELECT 1
           FROM purchase_invoices pi
          WHERE ((pi.document_id = a.id) AND (pi.journal_id IS NOT NULL)))) AND private.has_any_permission(ARRAY['purchases.view'::text, 'purchases.create'::text, 'purchases.post'::text], branch_id)));


create or replace view "public"."invoice_register" as  WITH register_docs AS NOT MATERIALIZED (
         SELECT d_1.id,
            d_1.organization_id,
            d_1.branch_id,
            d_1.document_type,
            d_1.document_number,
            d_1.document_date,
            d_1.status,
            d_1.party_id,
            d_1.currency_code,
            d_1.due_date,
            d_1.notes,
            d_1.tax_amount,
            d_1.header_discount_amount
           FROM documents d_1
          WHERE ((d_1.document_type = ANY (ARRAY['sales_invoice'::text, 'purchase_invoice'::text])) AND (((d_1.document_type = 'sales_invoice'::text) AND private.has_any_permission(ARRAY['sales.view'::text, 'sales.create'::text, 'sales.post'::text, 'sales.manage'::text, 'reports.view'::text], d_1.branch_id)) OR ((d_1.document_type = 'purchase_invoice'::text) AND private.has_any_permission(ARRAY['purchases.view'::text, 'purchases.create'::text, 'purchases.receive'::text, 'purchases.manage'::text, 'reports.view'::text], d_1.branch_id))))
        ), line_aggregates AS NOT MATERIALIZED (
         SELECT d_1.id AS document_id,
            COALESCE(sum(dl.line_total), (0)::numeric) AS line_subtotal,
            GREATEST((COALESCE(sum(dl.line_total), (0)::numeric) - COALESCE(d_1.header_discount_amount, (0)::numeric)), (0)::numeric) AS invoice_total,
            string_agg(concat_ws(' '::text, pr.sku, pr.name_ar, pr.name_en, pr.barcode), ' '::text) AS product_search
           FROM ((register_docs d_1
             LEFT JOIN document_lines dl ON ((dl.document_id = d_1.id)))
             LEFT JOIN products pr ON ((pr.id = dl.product_id)))
          GROUP BY d_1.id, d_1.header_discount_amount
        ), purchase_docs AS NOT MATERIALIZED (
         SELECT d_1.id,
            d_1.branch_id,
            d_1.document_number,
            d_1.currency_code
           FROM register_docs d_1
          WHERE ((d_1.document_type = 'purchase_invoice'::text) AND (d_1.status = 'posted'::text) AND (d_1.document_number ~ '^[0-9]+$'::text))
        ), purchase_companions AS NOT MATERIALIZED (
         SELECT d_1.id AS document_id,
            d_1.branch_id,
            j.id AS journal_id
           FROM (purchase_docs d_1
             JOIN journals j ON (((j.branch_id = d_1.branch_id) AND (j.status = 'posted'::text) AND (j.journal_number = ('MGRJV-P'::text || d_1.document_number)))))
        ), purchase_linked_journals AS NOT MATERIALIZED (
         SELECT purchase_companions.document_id,
            purchase_companions.journal_id
           FROM purchase_companions
        UNION
         SELECT c.document_id,
            j.id
           FROM (purchase_companions c
             JOIN journals j ON (((j.reversal_of = c.journal_id) AND (j.branch_id = c.branch_id) AND (j.status = 'posted'::text))))
        UNION
         SELECT d_1.id,
            j.id
           FROM ((purchase_docs d_1
             JOIN purchase_companions c ON ((c.document_id = d_1.id)))
             JOIN journals j ON (((j.branch_id = d_1.branch_id) AND (j.status = 'posted'::text) AND ("substring"(j.description, '^Reversal of MGRJV-P([0-9]+)[[:space:]]—'::text) = d_1.document_number))))
        ), purchase_grouped_costs AS NOT MATERIALIZED (
         SELECT l.document_id,
            jl.account_id,
            jl.account_code,
            COALESCE((jl.currency_code)::text, ''::text) AS currency_code,
            sum((COALESCE(jl.debit, (0)::numeric) - COALESCE(jl.credit, (0)::numeric))) AS amount
           FROM (purchase_linked_journals l
             JOIN journal_lines jl ON ((jl.journal_id = l.journal_id)))
          GROUP BY l.document_id, jl.account_id, jl.account_code, jl.currency_code
         HAVING (abs(sum((COALESCE(jl.debit, (0)::numeric) - COALESCE(jl.credit, (0)::numeric)))) > 0.005)
        ), purchase_costs AS NOT MATERIALIZED (
         SELECT d_1.id AS document_id,
            COALESCE(sum(g.amount) FILTER (WHERE ((g.account_code <> '2100'::text) AND (g.account_code <> '0001'::text) AND ((g.currency_code = ''::text) OR (g.currency_code = (d_1.currency_code)::text) OR (d_1.currency_code IS NULL)))), (0)::numeric) AS additional_cost
           FROM (purchase_docs d_1
             LEFT JOIN purchase_grouped_costs g ON ((g.document_id = d_1.id)))
          GROUP BY d_1.id
        )
 SELECT d.id AS document_id,
    d.organization_id,
    d.branch_id,
    d.document_type,
    d.document_number,
    d.document_date,
    d.status,
    d.party_id,
    p.party_code,
    p.name_ar AS party_name_ar,
    p.name_en AS party_name_en,
    d.currency_code,
    d.due_date,
    d.notes,
    COALESCE(si.warehouse_id, pi.warehouse_id) AS warehouse_id,
    w.name_ar AS warehouse_name_ar,
    w.name_en AS warehouse_name_en,
    COALESCE(si.journal_id, pi.journal_id) AS journal_id,
        CASE
            WHEN (d.document_type = 'purchase_invoice'::text) THEN (GREATEST(COALESCE(s.invoice_total, (((COALESCE(lines.line_subtotal, (0)::numeric) - COALESCE(d.header_discount_amount, (0)::numeric)) + COALESCE(d.tax_amount, (0)::numeric)) + COALESCE(pc.additional_cost, (0)::numeric)), (0)::numeric), (0)::numeric))::numeric(20,4)
            ELSE (COALESCE(s.invoice_total, lines.invoice_total, (0)::numeric))::numeric(20,4)
        END AS invoice_total,
    (COALESCE(s.paid_amount, (0)::numeric))::numeric(20,4) AS paid_amount,
    (COALESCE(s.returned_amount, (0)::numeric))::numeric(20,4) AS returned_amount,
        CASE
            WHEN (d.document_type = 'purchase_invoice'::text) THEN (GREATEST(COALESCE(s.outstanding_amount, (((COALESCE(lines.line_subtotal, (0)::numeric) - COALESCE(d.header_discount_amount, (0)::numeric)) + COALESCE(d.tax_amount, (0)::numeric)) + COALESCE(pc.additional_cost, (0)::numeric))), (0)::numeric))::numeric(20,4)
            ELSE (COALESCE(s.outstanding_amount, (0)::numeric))::numeric(20,4)
        END AS outstanding_amount,
        CASE
            WHEN ((d.document_type = 'purchase_invoice'::text) AND (s.invoice_document_id IS NOT NULL)) THEN
            CASE
                WHEN (GREATEST(COALESCE(s.outstanding_amount, (0)::numeric), (0)::numeric) <= 0.005) THEN 'settled'::text
                WHEN ((COALESCE(s.paid_amount, (0)::numeric) > (0)::numeric) OR (COALESCE(s.returned_amount, (0)::numeric) > (0)::numeric)) THEN 'partial'::text
                ELSE 'unpaid'::text
            END
            ELSE s.payment_status
        END AS payment_status,
    concat_ws(' '::text, d.document_number, p.party_code, p.name_ar, p.name_en, lines.product_search) AS search_text,
    (COALESCE(d.header_discount_amount, (0)::numeric))::numeric(20,4) AS header_discount_amount
   FROM (((((((register_docs d
     LEFT JOIN parties p ON ((p.id = d.party_id)))
     LEFT JOIN sales_invoices si ON (((si.document_id = d.id) AND (d.document_type = 'sales_invoice'::text))))
     LEFT JOIN purchase_invoices pi ON (((pi.document_id = d.id) AND (d.document_type = 'purchase_invoice'::text))))
     LEFT JOIN warehouses w ON ((w.id = COALESCE(si.warehouse_id, pi.warehouse_id))))
     LEFT JOIN invoice_settlement_status s ON ((s.invoice_document_id = d.id)))
     LEFT JOIN line_aggregates lines ON ((lines.document_id = d.id)))
     LEFT JOIN purchase_costs pc ON ((pc.document_id = d.id)));


drop policy if exists "notifications_select_own" on "public"."notifications";
create policy "notifications_select_own"
on "public"."notifications"
as permissive
for select
to authenticated
using ((user_id = auth.uid()));









-- Private function parity.
set check_function_bodies = off;

CREATE OR REPLACE FUNCTION private.create_manual_journal_draft_impl(p_organization_id uuid, p_branch_id uuid, p_journal_number text, p_journal_date date, p_description text, p_lines jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  v_id := private.create_journal_draft_impl(
    p_organization_id, p_branch_id, p_journal_number, p_journal_date, p_description, p_lines
  );
  update public.journals set is_manual_entry = true where id = v_id;
  return v_id;
end;
$function$
;

CREATE OR REPLACE FUNCTION private.notify_approval_request()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if new.status <> 'pending' then
    return new;
  end if;
  perform private.notify_branch_users(
    new.organization_id, new.branch_id, 'approval', 'info',
    'طلب اعتماد جديد',
    'New approval request',
    'هناك طلب اعتماد جديد على ' || new.entity_type || ' بانتظار المراجعة.',
    'A new approval request for ' || new.entity_type || ' is waiting for review.',
    'dashboard', 'approval_request', new.id,
    'approval-request:' || new.id,
    array['sales.approve', 'purchases.approve', 'accounting.journal.post', 'settings.manage'],
    null
  );
  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION private.notify_branch_users(p_organization_id uuid, p_branch_id uuid, p_kind text, p_severity text, p_title_ar text, p_title_en text, p_body_ar text, p_body_en text, p_link_page text, p_entity_type text, p_entity_id uuid, p_dedupe_key text, p_permission_codes text[], p_created_by uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_users uuid[];
begin
  select array_agg(distinct uba.user_id)
  into v_users
  from public.user_branch_access uba
  join public.profiles pr on pr.id = uba.user_id and pr.is_active
  where uba.branch_id = p_branch_id
    and (
      p_permission_codes is null
      or exists (
        select 1
        from public.user_roles ur
        join public.roles r on r.id = ur.role_id
        where ur.user_id = uba.user_id and r.code in ('admin', 'super_admin')
      )
      or exists (
        select 1
        from public.user_roles ur
        join public.role_permissions rp on rp.role_id = ur.role_id
        join public.permissions pe on pe.id = rp.permission_id
        where ur.user_id = uba.user_id and pe.code = any(p_permission_codes)
      )
    );

  if v_users is null then
    return 0;
  end if;

  return private.notify_users(
    v_users, p_organization_id, p_branch_id, p_kind, p_severity,
    p_title_ar, p_title_en, p_body_ar, p_body_en, p_link_page,
    p_entity_type, p_entity_id, p_dedupe_key, p_created_by
  );
end;
$function$
;

CREATE OR REPLACE FUNCTION private.notify_low_stock()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_product record;
  v_delta numeric;
  v_balance numeric;
  v_previous numeric;
begin
  select p.organization_id, w.branch_id, p.reorder_level, p.name_ar, p.name_en
  into v_product
  from public.products p
  join public.warehouses w on w.id = new.warehouse_id
  where p.id = new.product_id;

  if v_product is null or coalesce(v_product.reorder_level, 0) <= 0 then
    return new;
  end if;

  v_delta := coalesce(new.quantity_in, 0) - coalesce(new.quantity_out, 0);
  if v_delta >= 0 then
    return new;
  end if;

  select coalesce(sum(coalesce(quantity_in, 0) - coalesce(quantity_out, 0)), 0)
  into v_balance
  from public.stock_movements
  where product_id = new.product_id and warehouse_id = new.warehouse_id;

  v_previous := v_balance - v_delta;
  if v_balance <= v_product.reorder_level and v_previous > v_product.reorder_level then
    perform private.notify_branch_users(
      v_product.organization_id, v_product.branch_id, 'inventory', 'warning',
      'مخزون منخفض: ' || v_product.name_ar,
      'Low stock: ' || coalesce(nullif(v_product.name_en, ''), v_product.name_ar),
      'الرصيد الحالي ' || v_balance || ' أقل من أو يساوي حد إعادة الطلب ' || v_product.reorder_level || '.',
      'Current balance ' || v_balance || ' is at or below the reorder level ' || v_product.reorder_level || '.',
      'warehouses', 'product', new.product_id,
      'low-stock:' || new.product_id || ':' || new.warehouse_id,
      array['inventory.view', 'warehouses.manage', 'products.manage'],
      null
    );
  end if;
  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION private.notify_production_deviation()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_order record;
begin
  if coalesce(new.rejected_quantity, 0) <= 0 then
    return new;
  end if;
  select o.organization_id, o.branch_id, o.order_number, p.name_ar, p.name_en
  into v_order
  from public.production_orders o
  join public.products p on p.id = new.product_id
  where o.id = new.production_order_id;

  if v_order is null then
    return new;
  end if;

  perform private.notify_branch_users(
    v_order.organization_id, v_order.branch_id, 'production', 'warning',
    'هالك في أمر التصنيع ' || v_order.order_number,
    'Rejected output on production order ' || v_order.order_number,
    'تم تسجيل كمية مرفوضة ' || new.rejected_quantity || ' من ' || new.received_quantity || ' للصنف ' || v_order.name_ar || '.',
    new.rejected_quantity || ' of ' || new.received_quantity || ' received units were rejected for ' || coalesce(nullif(v_order.name_en, ''), v_order.name_ar) || '.',
    'manufacturing', 'production_order', new.production_order_id,
    'production-rejected:' || new.id,
    array['production.manage', 'quality.inspect', 'quality.approve', 'dashboard.view'],
    null
  );
  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION private.notify_subcontract_deviation()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_job record;
begin
  if coalesce(new.rejected_quantity, 0) <= 0 then
    return new;
  end if;
  select j.organization_id, j.branch_id, j.job_number, p.name_ar, p.name_en
  into v_job
  from public.subcontract_jobs j
  join public.products p on p.id = new.product_id
  where j.id = new.subcontract_job_id;

  if v_job is null then
    return new;
  end if;

  perform private.notify_branch_users(
    v_job.organization_id, v_job.branch_id, 'production', 'warning',
    'هالك في أمر التصنيع لدى الغير ' || v_job.job_number,
    'Rejected output on subcontract job ' || v_job.job_number,
    'تم تسجيل كمية مرفوضة ' || new.rejected_quantity || ' من ' || new.received_quantity || ' للصنف ' || v_job.name_ar || '.',
    new.rejected_quantity || ' of ' || new.received_quantity || ' received units were rejected for ' || coalesce(nullif(v_job.name_en, ''), v_job.name_ar) || '.',
    'manufacturing', 'subcontract_job', new.subcontract_job_id,
    'subcontract-rejected:' || new.id,
    array['subcontracting.manage', 'quality.inspect', 'quality.approve', 'dashboard.view'],
    null
  );
  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION private.notify_users(p_user_ids uuid[], p_organization_id uuid, p_branch_id uuid, p_kind text, p_severity text, p_title_ar text, p_title_en text, p_body_ar text, p_body_en text, p_link_page text, p_entity_type text, p_entity_id uuid, p_dedupe_key text, p_created_by uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_count integer;
begin
  insert into public.notifications(
    organization_id, branch_id, user_id, kind, severity,
    title_ar, title_en, body_ar, body_en, link_page,
    entity_type, entity_id, dedupe_key, created_by
  )
  select
    p_organization_id, p_branch_id, recipient_id, p_kind, p_severity,
    p_title_ar, p_title_en, p_body_ar, p_body_en, p_link_page,
    p_entity_type, p_entity_id, p_dedupe_key, p_created_by
  from unnest(p_user_ids) as recipient_id
  where exists (
    select 1 from public.profiles pr
    where pr.id = recipient_id and pr.is_active
  )
  on conflict (user_id, dedupe_key) do nothing;

  get diagnostics v_count = row_count;
  return v_count;
end;
$function$
;

CREATE OR REPLACE FUNCTION private.replace_quotation_lines(p_quotation_id uuid, p_organization_id uuid, p_lines jsonb)
 RETURNS numeric
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_line jsonb;
  v_product public.products%rowtype;
  v_quantity numeric;
  v_price numeric;
  v_discount numeric;
  v_unit_code text;
  v_conversion numeric;
  v_line_total numeric;
  v_total numeric := 0;
begin
  if jsonb_typeof(coalesce(p_lines,'[]'::jsonb)) <> 'array'
     or jsonb_array_length(coalesce(p_lines,'[]'::jsonb)) = 0 then
    raise exception 'At least one quotation line is required' using errcode='22023';
  end if;

  delete from public.document_lines where document_id=p_quotation_id;

  for v_line in select value from jsonb_array_elements(p_lines) loop
    v_quantity := coalesce((v_line->>'quantity')::numeric,0);
    v_price := coalesce((v_line->>'unit_price')::numeric,0);
    v_discount := coalesce((v_line->>'discount_amount')::numeric,0);
    if v_quantity <= 0 or v_price < 0 or v_discount < 0 or v_discount > v_quantity*v_price then
      raise exception 'Quotation line quantity, price or discount is invalid' using errcode='22023';
    end if;

    select * into v_product from public.products
    where id=(v_line->>'product_id')::uuid
      and organization_id=p_organization_id and is_active;
    if not found then
      raise exception 'Quotation contains an inactive or unrelated product' using errcode='22023';
    end if;

    v_unit_code := coalesce(nullif(trim(v_line->>'unit_code'),''),v_product.base_unit);
    v_conversion := coalesce(nullif(v_line->>'conversion_to_base','')::numeric,1);
    if v_conversion <= 0 or v_unit_code is null then
      raise exception 'Quotation unit conversion is invalid' using errcode='22023';
    end if;
    if v_unit_code = v_product.base_unit then
      if v_conversion <> 1 then
        raise exception 'Base unit conversion must equal one' using errcode='22023';
      end if;
    elsif not exists (
      select 1 from public.product_units pu
      where pu.product_id=v_product.id and pu.unit_code=v_unit_code
        and pu.is_sales_unit and pu.conversion_to_base=v_conversion
    ) then
      raise exception 'Selected unit is not configured as a sales unit for this product' using errcode='22023';
    end if;

    if nullif(v_line->>'variant_id','') is not null and not exists (
      select 1 from public.product_variants pv
      where pv.id=(v_line->>'variant_id')::uuid and pv.product_id=v_product.id
    ) then
      raise exception 'Quotation variant does not belong to its product' using errcode='22023';
    end if;

    v_line_total := round(v_quantity*v_price-v_discount,2);
    v_total := v_total+v_line_total;
    insert into public.document_lines(
      document_id,product_id,variant_id,quantity,unit_price,discount_amount,line_total,unit_code,conversion_to_base
    ) values (
      p_quotation_id,v_product.id,nullif(v_line->>'variant_id','')::uuid,
      v_quantity,v_price,v_discount,v_line_total,v_unit_code,v_conversion
    );
  end loop;

  if v_total <= 0 then
    raise exception 'Quotation total must be positive' using errcode='23514';
  end if;
  return v_total;
end;
$function$
;

CREATE OR REPLACE FUNCTION private.add_subcontract_job_materials_impl(p_job_id uuid, p_materials jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare
  v_job public.subcontract_jobs%rowtype;
  v_line jsonb;
  v_material public.products%rowtype;
  v_material_variant_id uuid;
  v_unit text;
  v_factor numeric;
  v_base_quantity numeric;
  v_added integer:=0;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select * into v_job from public.subcontract_jobs where id=p_job_id for update;
  if not found then raise exception 'Subcontract job not found' using errcode='P0002'; end if;
  if not private.has_permission('subcontracting.manage',v_job.branch_id) then
    raise exception 'You do not have permission to add subcontract materials' using errcode='42501';
  end if;
  if v_job.status not in ('draft','in_progress') then
    raise exception 'Materials can only be added before output receipt' using errcode='22023';
  end if;
  if exists(select 1 from public.subcontract_job_receipts where subcontract_job_id=p_job_id) then
    raise exception 'Materials are locked after subcontract output receipt' using errcode='22023';
  end if;
  if jsonb_typeof(coalesce(p_materials,'[]'::jsonb))<>'array' or jsonb_array_length(coalesce(p_materials,'[]'::jsonb))=0 then
    raise exception 'At least one material line is required' using errcode='22023';
  end if;

  for v_line in select value from jsonb_array_elements(p_materials) loop
    select * into v_material from public.products where id=(v_line->>'material_product_id')::uuid and organization_id=v_job.organization_id and is_active;
    if not found or v_material.id=v_job.product_id then raise exception 'Subcontract material is invalid' using errcode='22023'; end if;
    if coalesce((v_line->>'quantity')::numeric,0)<=0 then raise exception 'Planned material quantity must be positive' using errcode='22023'; end if;
    v_material_variant_id:=nullif(v_line->>'variant_id','')::uuid;
    if v_material_variant_id is not null and not exists(select 1 from public.product_variants where id=v_material_variant_id and product_id=v_material.id) then
      raise exception 'Material variant does not belong to its material product' using errcode='22023';
    end if;
    v_unit:=coalesce(nullif(v_line->>'unit_code',''),v_material.base_unit);
    if v_unit=v_material.base_unit then v_factor:=1;
    else
      select pu.conversion_to_base into v_factor from public.product_units pu where pu.product_id=v_material.id and pu.unit_code=v_unit;
      if not found or v_factor<=0 then raise exception 'Selected subcontract material unit is not configured for this product' using errcode='22023'; end if;
    end if;
    v_base_quantity:=round((v_line->>'quantity')::numeric*v_factor,6);
    insert into public.subcontract_job_materials(subcontract_job_id,material_product_id,variant_id,unit_code,planned_quantity,source_unit_code,conversion_to_base)
    values(p_job_id,v_material.id,v_material_variant_id,v_material.base_unit,v_base_quantity,v_unit,v_factor);
    v_added:=v_added+1;
  end loop;

  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
  values(v_job.organization_id,v_job.branch_id,auth.uid(),'subcontract_job.materials_added','subcontract_jobs',p_job_id,
    jsonb_build_object('lines_added',v_added,'status',v_job.status));
end $function$
;

CREATE OR REPLACE FUNCTION private.approve_cash_document_impl(p_cash_document_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_doc public.cash_documents%rowtype;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_doc from public.cash_documents where id=p_cash_document_id for update;
 if not found then raise exception 'Cash voucher not found' using errcode='P0002'; end if;
 if not private.has_permission('treasury.manage',v_doc.branch_id) then raise exception 'Treasury management permission required' using errcode='42501'; end if;
 if v_doc.status<>'draft' then raise exception 'Only draft vouchers can be approved' using errcode='22023'; end if;
 perform private.validate_cash_document_allocations_with_gl_impl(v_doc.id);
 update public.cash_documents set status='approved',approved_by=auth.uid(),approved_at=now() where id=v_doc.id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(v_doc.organization_id,v_doc.branch_id,auth.uid(),'treasury.voucher.approved','cash_documents',v_doc.id,jsonb_build_object('status','draft'),jsonb_build_object('status','approved'));
end;$function$
;

CREATE OR REPLACE FUNCTION private.complete_subcontract_job_without_materials_impl(p_job_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare v_job public.subcontract_jobs%rowtype;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select * into v_job from public.subcontract_jobs where id=p_job_id for update;
  if not found then raise exception 'Subcontract job not found' using errcode='P0002'; end if;
  if not private.has_permission('subcontracting.manage',v_job.branch_id) then
    raise exception 'You do not have permission to complete subcontract jobs' using errcode='42501';
  end if;
  if v_job.status not in ('draft','in_progress') then
    raise exception 'Only a draft or in-progress subcontract job can be completed without materials' using errcode='22023';
  end if;
  if exists(select 1 from public.subcontract_job_materials where subcontract_job_id=p_job_id) then
    raise exception 'This subcontract job has materials; record their usage instead' using errcode='22023';
  end if;
  if exists(select 1 from public.subcontract_job_receipts where subcontract_job_id=p_job_id) then
    raise exception 'Subcontract output has already been received' using errcode='22023';
  end if;
  update public.subcontract_jobs set status='ready_to_receive' where id=p_job_id;
  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
  values(v_job.organization_id,v_job.branch_id,auth.uid(),'subcontract_job.completed_without_materials','subcontract_jobs',p_job_id,
    jsonb_build_object('status','ready_to_receive'));
end $function$
;

CREATE OR REPLACE FUNCTION private.create_cash_document_draft_impl(p_organization_id uuid, p_branch_id uuid, p_document_type text, p_document_number text, p_document_date date, p_party_id uuid, p_payment_method text, p_cash_box_id uuid, p_bank_account_id uuid, p_currency_code text, p_exchange_rate numeric, p_amount numeric, p_reference_number text, p_notes text, p_allocations jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_party public.parties%rowtype;v_id uuid;v_account_currency text;v_allocation jsonb;v_invoice public.documents%rowtype;
 v_invoice_total numeric;v_paid numeric;v_return_total numeric:=0;v_refund_total numeric:=0;v_allocated numeric:=0;v_expected_type text;v_party_settlement boolean:=false;v_manual numeric:=0;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if not private.has_permission('treasury.manage',p_branch_id) then raise exception 'Treasury management permission required' using errcode='42501'; end if;
 if not exists(select 1 from public.branches b where b.id=p_branch_id and b.organization_id=p_organization_id) then raise exception 'Branch does not belong to organization' using errcode='22023'; end if;
 if p_document_type not in ('receipt','payment') or nullif(trim(p_document_number),'') is null or p_document_date is null
  or p_amount<=0 or p_exchange_rate<=0 or length(trim(coalesce(p_currency_code,'')))<>3
  or p_payment_method not in ('cash','bank','check','wallet') then raise exception 'Voucher header is invalid' using errcode='22023'; end if;
 select * into v_party from public.parties where id=p_party_id and organization_id=p_organization_id and is_active
  and ( (p_document_type='receipt' and party_kind in ('customer','both')) or (p_document_type='payment' and party_kind in ('supplier','both','subcontractor')) );
 if not found then raise exception 'Party is not valid for this voucher type' using errcode='22023'; end if;
 if p_payment_method='cash' then
  if p_cash_box_id is null or p_bank_account_id is not null then raise exception 'Select one cash box for cash vouchers' using errcode='22023'; end if;
  select currency_code into v_account_currency from public.cash_boxes where id=p_cash_box_id and branch_id=p_branch_id and is_active;
 else
  if p_bank_account_id is null or p_cash_box_id is not null then raise exception 'Select one bank account for bank/check/wallet vouchers' using errcode='22023'; end if;
  select currency_code into v_account_currency from public.bank_accounts where id=p_bank_account_id and branch_id=p_branch_id and is_active;
 end if;
 if v_account_currency is null or v_account_currency<>upper(p_currency_code) then raise exception 'Account currency must match voucher currency' using errcode='22023'; end if;
 if jsonb_typeof(coalesce(p_allocations,'[]'::jsonb))<>'array' then
  raise exception 'Allocations must be an array' using errcode='22023'; end if;
 v_party_settlement:=jsonb_array_length(coalesce(p_allocations,'[]'::jsonb))=0;
 if exists (
  select 1 from jsonb_array_elements(coalesce(p_allocations,'[]'::jsonb)) as item(value)
  group by value->>'invoice_document_id' having count(*)>1
 ) then raise exception 'Duplicate invoice allocations are not allowed' using errcode='22023'; end if;
 v_expected_type:=case when p_document_type='receipt' then 'sales_invoice' else 'purchase_invoice' end;
 for v_allocation in select value from jsonb_array_elements(p_allocations) loop
  if coalesce((v_allocation->>'allocated_amount')::numeric,0)<=0 then raise exception 'Invoice allocation must be greater than zero' using errcode='22023'; end if;
  select * into v_invoice from public.documents d where d.id=(v_allocation->>'invoice_document_id')::uuid
   and d.organization_id=p_organization_id and d.branch_id=p_branch_id and d.party_id=p_party_id
   and d.document_type=v_expected_type and d.status='posted' and d.currency_code=upper(p_currency_code) for update;
  if not found then raise exception 'Invoice is not posted, does not belong to this party, or uses another currency' using errcode='22023'; end if;
  if abs(coalesce(v_invoice.exchange_rate,1)-p_exchange_rate)>0.000001 then
   raise exception 'Invoice and voucher exchange rates differ' using errcode='23514'; end if;
  if p_document_type='receipt' and not exists(select 1 from public.sales_invoices si where si.document_id=v_invoice.id and si.journal_id is not null)
   then raise exception 'Sales invoice has no posted accounting journal' using errcode='22023'; end if;
  if p_document_type='payment' and not exists(select 1 from public.purchase_invoices pi where pi.document_id=v_invoice.id and pi.journal_id is not null)
   then raise exception 'Purchase invoice has no posted accounting journal' using errcode='22023'; end if;
  select greatest(coalesce(sum(dl.line_total),0)-coalesce(v_invoice.header_discount_amount,0)+coalesce(v_invoice.tax_amount,0),0) into v_invoice_total from public.document_lines dl where dl.document_id=v_invoice.id;
  select coalesce(sum(a.allocated_amount),0) into v_paid
   from public.cash_document_allocations a join public.cash_documents cd on cd.id=a.cash_document_id
   where a.invoice_document_id=v_invoice.id and cd.status in ('draft','approved','posted');
  if p_document_type='receipt' then
   select coalesce(sum(r.total_amount),0) into v_return_total
    from public.sales_returns r where r.sales_invoice_document_id=v_invoice.id and r.status='posted';
   select coalesce(sum(a.allocated_amount),0) into v_refund_total
    from public.cash_document_return_allocations a join public.cash_documents cd on cd.id=a.cash_document_id
    join public.sales_returns r on r.id=a.sales_return_id
    where r.sales_invoice_document_id=v_invoice.id and cd.status in ('draft','approved','posted');
  else
   select coalesce(sum(r.total_amount),0) into v_return_total
    from public.purchase_returns r where r.purchase_invoice_document_id=v_invoice.id and r.status='posted';
   select coalesce(sum(a.allocated_amount),0) into v_refund_total
    from public.cash_document_return_allocations a join public.cash_documents cd on cd.id=a.cash_document_id
    join public.purchase_returns r on r.id=a.purchase_return_id
    where r.purchase_invoice_document_id=v_invoice.id and cd.status in ('draft','approved','posted');
  end if;
  -- MANUAL: portion already settled by posted manual journals (FIFO).
  select coalesce(private.invoice_manual_settlement_amount(v_invoice.id),0) into v_manual;
  v_allocated:=v_allocated+(v_allocation->>'allocated_amount')::numeric;
  if (v_allocation->>'allocated_amount')::numeric>greatest(0,v_invoice_total-v_paid-v_return_total+v_refund_total-v_manual)+0.005 then
   raise exception 'Allocation exceeds the outstanding invoice balance' using errcode='23514'; end if;
 end loop;
 if not v_party_settlement and round(v_allocated,2)<>round(p_amount,2) then raise exception 'Voucher amount must equal total invoice allocations' using errcode='23514'; end if;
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
  jsonb_build_object('document_type',p_document_type,'amount',p_amount,'currency',upper(p_currency_code),'allocations',p_allocations,'party_settlement',v_party_settlement));
 return v_id;
end;$function$
;

CREATE OR REPLACE FUNCTION private.create_purchase_invoice_one_step_impl(p_organization_id uuid, p_branch_id uuid, p_party_id uuid, p_warehouse_id uuid, p_invoice_number text, p_invoice_date date, p_currency_code text, p_exchange_rate numeric, p_lines jsonb, p_auto_stock_effect boolean DEFAULT true, p_header_discount_amount numeric DEFAULT 0, p_freight_amount numeric DEFAULT 0)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_invoice_id uuid;
  v_line jsonb;
  v_product public.products%rowtype;
  v_party public.parties%rowtype;
  v_warehouse public.warehouses%rowtype;
  v_line_id uuid;
  v_received numeric;
  v_accepted numeric;
  v_rejected numeric;
  v_price numeric;
  v_discount numeric;
  v_accepted_discount numeric;
  v_line_total numeric;
  v_unit_cost numeric;
  v_unit_code text;
  v_conversion numeric;
  v_total numeric := 0;
  v_auto_stock boolean := coalesce(p_auto_stock_effect,true);
  v_header_discount numeric := round(coalesce(p_header_discount_amount,0),2);
  v_freight numeric := round(coalesce(p_freight_amount,0),2);
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if not exists (
    select 1 from public.branches b
    where b.id=p_branch_id and b.organization_id=p_organization_id
  ) then raise exception 'Branch does not belong to organization' using errcode='22023'; end if;
  if not private.has_permission('purchases.create',p_branch_id) then
    raise exception 'Purchase create permission is required' using errcode='42501';
  end if;
  if v_auto_stock and (
       not private.has_permission('purchases.post',p_branch_id)
       or not private.has_permission('inventory.move',p_branch_id)
       or not private.has_permission('accounting.journal.post',p_branch_id)
     ) then
    raise exception 'Purchase post, inventory movement and journal posting permissions are required when stock effect is enabled' using errcode='42501';
  end if;
  if nullif(trim(p_invoice_number),'') is null or p_invoice_date is null
     or p_exchange_rate is null or p_exchange_rate <= 0
     or length(trim(coalesce(p_currency_code,''))) <> 3 then
    raise exception 'Purchase invoice header is invalid' using errcode='22023';
  end if;
  if v_header_discount < 0 then raise exception 'Purchase invoice header discount is invalid' using errcode='22023'; end if;
  if v_freight < 0 then raise exception 'Purchase invoice freight is invalid' using errcode='22023'; end if;
  select * into v_party from public.parties
  where id=p_party_id and organization_id=p_organization_id and is_active
    and party_kind in ('supplier','both','subcontractor');
  if not found then raise exception 'Select an active supplier in this organization' using errcode='22023'; end if;
  select * into v_warehouse from public.warehouses
  where id=p_warehouse_id and branch_id=p_branch_id and is_active;
  if not found then raise exception 'Select an active receiving warehouse in this branch' using errcode='22023'; end if;
  if not exists(select 1 from public.currencies where code=upper(p_currency_code) and is_active) then
    raise exception 'Invoice currency is not active' using errcode='22023';
  end if;
  if jsonb_typeof(coalesce(p_lines,'[]'::jsonb)) <> 'array'
     or jsonb_array_length(coalesce(p_lines,'[]'::jsonb)) = 0 then
    raise exception 'At least one purchase invoice line is required' using errcode='22023';
  end if;

  insert into public.documents(
    organization_id,branch_id,document_type,document_number,document_date,
    party_id,currency_code,exchange_rate,status,notes,created_by,header_discount_amount,freight_amount
  ) values (
    p_organization_id,p_branch_id,'purchase_invoice',upper(trim(p_invoice_number)),p_invoice_date,
    p_party_id,upper(p_currency_code),p_exchange_rate,'draft',
    case when v_auto_stock then 'Direct purchase invoice' else 'Direct purchase invoice (draft, no stock effect)' end,
    auth.uid(),v_header_discount,v_freight
  ) returning id into v_invoice_id;

  insert into public.purchase_invoices(document_id,purchase_order_id,warehouse_id)
  values(v_invoice_id,null,p_warehouse_id);

  for v_line in select value from jsonb_array_elements(p_lines) loop
    v_received := coalesce((v_line->>'received_quantity')::numeric,(v_line->>'quantity')::numeric,0);
    v_accepted := coalesce((v_line->>'accepted_quantity')::numeric,v_received);
    v_rejected := coalesce((v_line->>'rejected_quantity')::numeric,0);
    v_price := coalesce((v_line->>'unit_price')::numeric,0);
    v_discount := coalesce((v_line->>'discount_amount')::numeric,0);

    if v_received <= 0 or v_accepted < 0 or v_rejected < 0
       or v_received <> v_accepted+v_rejected
       or v_price < 0 or v_discount < 0 or v_discount > v_received*v_price then
      raise exception 'Received, accepted and rejected purchase quantities or price are invalid' using errcode='22023';
    end if;
    select * into v_product from public.products
    where id=(v_line->>'product_id')::uuid
      and organization_id=p_organization_id and is_active;
    if not found then raise exception 'Purchase invoice contains an inactive or unrelated product' using errcode='22023'; end if;
    v_unit_code := coalesce(nullif(trim(v_line->>'unit_code'),''),v_product.base_unit);
    v_conversion := coalesce(nullif(v_line->>'conversion_to_base','')::numeric,1);
    if v_conversion <= 0 or v_unit_code is null then
      raise exception 'Purchase invoice unit conversion is invalid' using errcode='22023';
    end if;
    if v_unit_code = v_product.base_unit then
      if v_conversion <> 1 then raise exception 'Base unit conversion must equal one' using errcode='22023'; end if;
    elsif not exists (
      select 1 from public.product_units pu
      where pu.product_id=v_product.id and pu.unit_code=v_unit_code
        and pu.is_purchase_unit and pu.conversion_to_base=v_conversion
    ) then raise exception 'Selected unit is not configured as a purchase unit for this product' using errcode='22023';
    end if;

    if nullif(v_line->>'variant_id','') is not null and not exists (
      select 1 from public.product_variants pv
      where pv.id=(v_line->>'variant_id')::uuid and pv.product_id=v_product.id
    ) then raise exception 'Purchase invoice variant does not belong to its product' using errcode='22023'; end if;

    if v_accepted > 0 then
      v_accepted_discount := round(v_discount*v_accepted/v_received,2);
      v_line_total := round(v_accepted*v_price-v_accepted_discount,2);
      if v_line_total <= 0 then raise exception 'Accepted purchase line value must be positive' using errcode='23514'; end if;
      v_unit_cost := round((v_line_total/(v_accepted*v_conversion))*p_exchange_rate,6);
      insert into public.document_lines(
        document_id,product_id,variant_id,quantity,unit_price,discount_amount,line_total,
        received_quantity,accepted_quantity,rejected_quantity,unit_code,conversion_to_base
      ) values (
        v_invoice_id,v_product.id,nullif(v_line->>'variant_id','')::uuid,
        v_accepted,v_price,v_accepted_discount,v_line_total,
        v_received,v_accepted,v_rejected,v_unit_code,v_conversion
      ) returning id into v_line_id;

      insert into public.purchase_invoice_allocations(
        invoice_line_id,receipt_line_id,quantity,unit_cost,unit_code,conversion_to_base
      ) values (
        v_line_id,null,v_accepted,v_unit_cost,v_unit_code,v_conversion
      );
      v_total := v_total+v_line_total;
    else
      -- Keep fully rejected lines visible on the invoice without creating stock or payable value.
      insert into public.document_lines(
        document_id,product_id,variant_id,quantity,unit_price,discount_amount,line_total,
        received_quantity,accepted_quantity,rejected_quantity,unit_code,conversion_to_base
      ) values (
        v_invoice_id,v_product.id,nullif(v_line->>'variant_id','')::uuid,
        v_received,v_price,0,0,v_received,0,v_rejected,v_unit_code,v_conversion
      );
    end if;
  end loop;

  if v_total <= 0 then raise exception 'Purchase invoice must contain at least one accepted item with a positive value' using errcode='23514'; end if;
  if v_header_discount >= v_total then
    raise exception 'Purchase invoice header discount must be less than the subtotal after line discounts' using errcode='23514';
  end if;
  if v_header_discount > 0 then
    -- Spread the header discount proportionally into accepted-line unit
    -- costs so stock is valued net and inventory cost equals the payable.
    update public.purchase_invoice_allocations a
    set unit_cost = round(a.unit_cost * ((v_total - v_header_discount) / v_total), 6)
    from public.document_lines il
    where il.id = a.invoice_line_id and il.document_id = v_invoice_id
      and a.unit_cost is not null;
  end if;
  if v_freight > 0 then
    -- Capitalize freight proportionally into accepted-line unit costs
    -- (same spread precedent as the header discount). The supplier payable
    -- stays at the goods total; post_purchase_invoice_impl credits the
    -- freight residual to Freight Payable (2240).
    update public.purchase_invoice_allocations a
    set unit_cost = round(a.unit_cost * ((v_total - v_header_discount + v_freight) / (v_total - v_header_discount)), 6)
    from public.document_lines il
    where il.id = a.invoice_line_id and il.document_id = v_invoice_id
      and a.unit_cost is not null;
  end if;
  if v_auto_stock then
    perform private.post_purchase_invoice_impl(v_invoice_id);
  end if;
  return v_invoice_id;
end
$function$
;

CREATE OR REPLACE FUNCTION private.delete_operation_permanently_impl(p_kind text, p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 v_org uuid; v_branch uuid; v_snapshot jsonb; v_journals uuid[]; v_journal uuid;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if p_kind not in ('sales_invoice','purchase_invoice','cash_document','cash_transfer') then
  raise exception 'Operation type is not supported for permanent deletion' using errcode='22023';
 end if;

 if p_kind in ('sales_invoice','purchase_invoice') then
  select d.organization_id,d.branch_id,to_jsonb(d) into v_org,v_branch,v_snapshot
   from public.documents d where d.id=p_id and d.document_type=p_kind for update;
  if v_org is null then raise exception 'Operation not found' using errcode='P0002'; end if;
  if p_kind='sales_invoice' and not private.has_permission('sales.create',v_branch) then
   raise exception 'You do not have permission to permanently delete this operation' using errcode='42501';
  end if;
  if p_kind='purchase_invoice' and not private.has_permission('purchases.create',v_branch) then
   raise exception 'You do not have permission to permanently delete this operation' using errcode='42501';
  end if;
  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
  values(v_org,v_branch,auth.uid(),'operation.permanently_deleted',p_kind,p_id,v_snapshot,jsonb_build_object('deleted',true));

  perform set_config('storage.allow_delete_query','true',true);
  delete from storage.objects o where o.bucket_id='ms-factory-attachments'
   and o.name in (select storage_path from public.document_attachments where entity_id=p_id);
  perform set_config('storage.allow_delete_query','false',true);
  delete from public.document_attachments where entity_id=p_id;

  delete from public.cash_document_allocations where invoice_document_id=p_id;
  delete from public.cash_document_return_allocations
   where sales_return_id in (select id from public.sales_returns where sales_invoice_document_id=p_id)
      or purchase_return_id in (select id from public.purchase_returns where purchase_invoice_document_id=p_id);
  delete from public.sales_invoice_allocations
   where invoice_line_id in (select id from public.document_lines where document_id=p_id);

  delete from public.stock_movements
   where sales_return_id in (select id from public.sales_returns where sales_invoice_document_id=p_id)
      or purchase_return_id in (select id from public.purchase_returns where purchase_invoice_document_id=p_id);
  delete from public.sales_return_lines
   where sales_return_id in (select id from public.sales_returns where sales_invoice_document_id=p_id);
  delete from public.purchase_return_lines
   where purchase_return_id in (select id from public.purchase_returns where purchase_invoice_document_id=p_id);
  delete from public.sales_returns where sales_invoice_document_id=p_id;
  delete from public.purchase_returns where purchase_invoice_document_id=p_id;

  delete from public.stock_movements where source_document_id=p_id;

  with recursive chain(id) as (
   select journal_id from (
    select journal_id from public.sales_invoices where document_id=p_id
    union all
    select journal_id from public.purchase_invoices where document_id=p_id
   ) s where journal_id is not null
   union
   select j.id from public.journals j join chain c on j.reversal_of=c.id
  ) select coalesce(array_agg(distinct id),'{}'::uuid[]) into v_journals from chain;

  update public.sales_invoices set journal_id=null where document_id=p_id and journal_id=any(v_journals);
  update public.purchase_invoices set journal_id=null where document_id=p_id and journal_id=any(v_journals);
  update public.stock_counts set journal_id=null where journal_id=any(v_journals);
  update public.production_cost_entries set journal_id=null where journal_id=any(v_journals);
  update public.production_receipts set journal_id=null where journal_id=any(v_journals);
  update public.production_receipts set scrap_journal_id=null where scrap_journal_id=any(v_journals);
  update public.subcontract_job_costs set journal_id=null where journal_id=any(v_journals);
  update public.subcontract_job_receipts set journal_id=null where journal_id=any(v_journals);
  update public.subcontract_job_receipts set waste_journal_id=null where waste_journal_id=any(v_journals);
  update public.treasury_opening_balances set journal_id=null where journal_id=any(v_journals);
  update public.hr_payroll_disbursements set journal_id=null where journal_id=any(v_journals);

  loop
   delete from public.journals j where j.id=any(v_journals)
    and not exists(select 1 from public.journals r where r.reversal_of=j.id);
   exit when not found;
  end loop;

  delete from public.document_lines where document_id=p_id;
  delete from public.documents where id=p_id;

 elsif p_kind='cash_document' then
  select c.organization_id,c.branch_id,c.journal_id,to_jsonb(c) into v_org,v_branch,v_journal,v_snapshot
   from public.cash_documents c where c.id=p_id for update;
  if v_org is null then raise exception 'Operation not found' using errcode='P0002'; end if;
  if not private.has_permission('treasury.manage',v_branch) then
   raise exception 'You do not have permission to permanently delete this operation' using errcode='42501';
  end if;
  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
  values(v_org,v_branch,auth.uid(),'operation.permanently_deleted',p_kind,p_id,v_snapshot,jsonb_build_object('deleted',true));

  perform set_config('storage.allow_delete_query','true',true);
  delete from storage.objects o where o.bucket_id='ms-factory-attachments'
   and o.name in (select storage_path from public.document_attachments where entity_id=p_id);
  perform set_config('storage.allow_delete_query','false',true);
  delete from public.document_attachments where entity_id=p_id;

  delete from public.bank_reconciliation_lines where cash_document_id=p_id;
  delete from public.cash_document_return_allocations where cash_document_id=p_id;
  delete from public.cash_document_allocations where cash_document_id=p_id;

  if v_journal is not null then
   with recursive chain(id) as (
    select v_journal
    union
    select j.id from public.journals j join chain c on j.reversal_of=c.id
   ) select coalesce(array_agg(distinct id),'{}'::uuid[]) into v_journals from chain;
   update public.cash_documents set journal_id=null where id=p_id;
   update public.stock_counts set journal_id=null where journal_id=any(v_journals);
   update public.production_cost_entries set journal_id=null where journal_id=any(v_journals);
   update public.production_receipts set journal_id=null where journal_id=any(v_journals);
   update public.production_receipts set scrap_journal_id=null where scrap_journal_id=any(v_journals);
   update public.subcontract_job_costs set journal_id=null where journal_id=any(v_journals);
   update public.subcontract_job_receipts set journal_id=null where journal_id=any(v_journals);
   update public.subcontract_job_receipts set waste_journal_id=null where waste_journal_id=any(v_journals);
   update public.treasury_opening_balances set journal_id=null where journal_id=any(v_journals);
   update public.hr_payroll_disbursements set journal_id=null where journal_id=any(v_journals);
   loop
    delete from public.journals j where j.id=any(v_journals)
     and not exists(select 1 from public.journals r where r.reversal_of=j.id);
    exit when not found;
   end loop;
  end if;

  delete from public.cash_documents where id=p_id;

 else
  select t.organization_id,t.branch_id,t.journal_id,to_jsonb(t) into v_org,v_branch,v_journal,v_snapshot
   from public.cash_transfers t where t.id=p_id for update;
  if v_org is null then raise exception 'Operation not found' using errcode='P0002'; end if;
  if not private.has_permission('treasury.manage',v_branch) then
   raise exception 'You do not have permission to permanently delete this operation' using errcode='42501';
  end if;
  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
  values(v_org,v_branch,auth.uid(),'operation.permanently_deleted',p_kind,p_id,v_snapshot,jsonb_build_object('deleted',true));

  delete from public.bank_reconciliation_lines where cash_transfer_id=p_id;

  if v_journal is not null then
   with recursive chain(id) as (
    select v_journal
    union
    select j.id from public.journals j join chain c on j.reversal_of=c.id
   ) select coalesce(array_agg(distinct id),'{}'::uuid[]) into v_journals from chain;
   update public.cash_transfers set journal_id=null where id=p_id;
   update public.stock_counts set journal_id=null where journal_id=any(v_journals);
   update public.production_cost_entries set journal_id=null where journal_id=any(v_journals);
   update public.production_receipts set journal_id=null where journal_id=any(v_journals);
   update public.production_receipts set scrap_journal_id=null where scrap_journal_id=any(v_journals);
   update public.subcontract_job_costs set journal_id=null where journal_id=any(v_journals);
   update public.subcontract_job_receipts set journal_id=null where journal_id=any(v_journals);
   update public.subcontract_job_receipts set waste_journal_id=null where waste_journal_id=any(v_journals);
   update public.treasury_opening_balances set journal_id=null where journal_id=any(v_journals);
   update public.hr_payroll_disbursements set journal_id=null where journal_id=any(v_journals);
   loop
    delete from public.journals j where j.id=any(v_journals)
     and not exists(select 1 from public.journals r where r.reversal_of=j.id);
    exit when not found;
   end loop;
  end if;

  delete from public.cash_transfers where id=p_id;
 end if;
end;$function$
;

CREATE OR REPLACE FUNCTION private.edit_draft_sales_return_impl(p_return_id uuid, p_return_date date, p_reason text, p_notes text, p_lines jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_return public.sales_returns%rowtype;
  v_line jsonb;
  v_row public.sales_return_lines%rowtype;
  v_alloc record;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_qty numeric; v_accepted numeric; v_rejected numeric; v_reserved numeric; v_total numeric;
  v_before jsonb; v_after jsonb;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if v_reason = '' or length(v_reason) > 500 then
    raise exception 'A reason of at most 500 characters is required' using errcode = '22023';
  end if;
  if jsonb_typeof(coalesce(p_lines, '[]'::jsonb)) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'Return lines are required' using errcode = '22023';
  end if;

  select * into v_return from public.sales_returns where id = p_return_id for update;
  if not found then raise exception 'Sales return not found' using errcode = 'P0002'; end if;
  if v_return.status <> 'draft' then raise exception 'Only draft sales returns can be edited' using errcode = '23514'; end if;
  if not private.has_permission('sales.manage', v_return.branch_id)
     or not private.has_permission('inventory.move', v_return.branch_id) then
    raise exception 'Sales and inventory permissions are required to edit a return' using errcode = '42501';
  end if;
  if jsonb_array_length(p_lines) <>
     (select count(*) from public.sales_return_lines where sales_return_id = p_return_id)
     or (select count(distinct (value->>'id')) from jsonb_array_elements(p_lines)) <> jsonb_array_length(p_lines) then
    raise exception 'All return lines must be supplied exactly once' using errcode = '22023';
  end if;

  select jsonb_build_object(
    'return_date', v_return.return_date, 'reason', v_return.reason, 'notes', v_return.notes,
    'lines', (select coalesce(jsonb_agg(to_jsonb(l) order by l.id), '[]'::jsonb)
              from public.sales_return_lines l where l.sales_return_id = p_return_id)
  ) into v_before;

  for v_line in select value from jsonb_array_elements(p_lines) loop
    select * into v_row from public.sales_return_lines
      where id = (v_line->>'id')::uuid and sales_return_id = p_return_id for update;
    if not found then raise exception 'Return line does not belong to this draft' using errcode = '22023'; end if;

    select a.quantity as allocated_quantity into v_alloc
      from public.sales_invoice_allocations a where a.id = v_row.sales_invoice_allocation_id;
    if not found then raise exception 'Original invoice allocation is missing' using errcode = '23514'; end if;

    v_qty := coalesce((v_line->>'returned_quantity')::numeric, 0);
    v_accepted := coalesce((v_line->>'accepted_quantity')::numeric, 0);
    v_rejected := coalesce((v_line->>'rejected_quantity')::numeric, 0);
    if v_qty <= 0 or v_accepted < 0 or v_rejected < 0 or v_accepted + v_rejected <> v_qty then
      raise exception 'Returned quantity must equal accepted plus rejected quantities' using errcode = '23514';
    end if;
    if v_accepted > 0 and v_row.unit_cost is null then
      raise exception 'Original delivery cost is unavailable for accepted returned goods' using errcode = '23514';
    end if;
    select coalesce(sum(rl.returned_quantity), 0) into v_reserved
      from public.sales_return_lines rl join public.sales_returns rh on rh.id = rl.sales_return_id
      where rl.sales_invoice_allocation_id = v_row.sales_invoice_allocation_id
        and rh.status in ('draft','posted') and rh.id <> p_return_id;
    if v_reserved + v_qty > v_alloc.allocated_quantity then
      raise exception 'Sales return exceeds the quantity available for this line (available %, requested %)',
        v_alloc.allocated_quantity - v_reserved, v_qty using errcode = '23514';
    end if;

    update public.sales_return_lines
      set returned_quantity = v_qty, accepted_quantity = v_accepted, rejected_quantity = v_rejected,
          line_total = round(v_qty * v_row.unit_price, 2),
          notes = coalesce(v_line->>'notes', v_row.notes)
      where id = v_row.id;
  end loop;

  update public.sales_returns
    set return_date = coalesce(p_return_date, return_date),
        reason = v_reason, notes = coalesce(p_notes, notes),
        total_amount = (select coalesce(sum(line_total), 0) from public.sales_return_lines where sales_return_id = p_return_id)
    where id = p_return_id;

  select jsonb_build_object(
    'return_date', r.return_date, 'reason', r.reason, 'notes', r.notes,
    'lines', (select coalesce(jsonb_agg(to_jsonb(l) order by l.id), '[]'::jsonb)
              from public.sales_return_lines l where l.sales_return_id = r.id)
  ) into v_after from public.sales_returns r where r.id = p_return_id;

  insert into public.audit_log(organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data)
  values (v_return.organization_id, v_return.branch_id, auth.uid(), 'sales_return.edited', 'sales_returns', p_return_id,
          v_before, v_after || jsonb_build_object('reason', v_reason));
end
$function$
;

CREATE OR REPLACE FUNCTION private.enforce_production_receipt_finished_goods_warehouse()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_warehouse_type text;
  v_is_active boolean;
begin
  select warehouse_type, is_active into v_warehouse_type, v_is_active
  from public.warehouses
  where id = new.warehouse_id;
  if not found or not coalesce(v_is_active,false) or v_warehouse_type is distinct from 'finished_goods' then
    raise exception 'Finished goods warehouse is invalid' using errcode='22023';
  end if;
  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION private.enforce_purchase_invoice_warehouse_type()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_invoice_id uuid;
  v_warehouse_id uuid;
  v_document_type text;
begin
  if tg_table_name = 'purchase_invoices' then
    if tg_op = 'UPDATE' and new.warehouse_id is not distinct from old.warehouse_id then
      return new;
    end if;
    v_invoice_id := new.document_id;
    v_warehouse_id := new.warehouse_id;
  elsif tg_table_name = 'stock_movements' then
    if new.movement_type <> 'purchase_invoice' or new.source_document_id is null then
      return new;
    end if;
    v_invoice_id := new.source_document_id;
    v_warehouse_id := new.warehouse_id;
  else
    return new;
  end if;

  select d.document_type
    into v_document_type
  from public.documents d
  join public.purchase_invoices pi on pi.document_id = d.id
  where d.id = v_invoice_id;

  if v_document_type is distinct from 'purchase_invoice' or v_warehouse_id is null then
    return new;
  end if;

  if not exists (
    select 1
    from public.warehouses w
    where w.id = v_warehouse_id and w.is_active
  ) then
    raise exception 'Purchase invoice requires an active warehouse'
      using errcode = '23514';
  end if;

  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION private.erp_light_bootstrap_impl(p_branch_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid := auth.uid();
  v_organization_id uuid;
  v_org jsonb;
  v_branch jsonb;
begin
  if v_uid is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_branch_id is null then
    raise exception 'A valid branch is required' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.profiles p where p.id = v_uid and p.is_active
  ) then
    raise exception 'User is inactive' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.user_branch_access a
    where a.user_id = v_uid and a.branch_id = p_branch_id
  ) then
    raise exception 'Branch access is not assigned' using errcode = '42501';
  end if;

  select b.organization_id into v_organization_id
  from public.branches b
  where b.id = p_branch_id and b.is_active;
  if v_organization_id is null then
    raise exception 'Branch not found' using errcode = 'P0002';
  end if;

  select to_jsonb(o) into v_org
  from (
    select id, base_currency, name_ar, name_en, address, tax_number, logo_path, tax_enabled
    from public.organizations o
    where o.id = v_organization_id
  ) o;

  select to_jsonb(b) into v_branch
  from (
    select id, code, name_ar, name_en, organization_id
    from public.branches b
    where b.id = p_branch_id
  ) b;

  return jsonb_build_object(
    'organization', v_org,
    'branch', v_branch,
    'modules', coalesce((
      select jsonb_agg(to_jsonb(m) order by m.module_code)
      from private.get_my_module_access_impl(p_branch_id) m
    ), '[]'::jsonb),
    'references', jsonb_build_object(
      'warehouses', coalesce((
        select jsonb_agg(to_jsonb(w) order by w.code)
        from (
          select id, code, name_ar, name_en, warehouse_type
          from public.warehouses w
          where w.branch_id = p_branch_id and w.is_active
        ) w
      ), '[]'::jsonb),
      'units', coalesce((
        select jsonb_agg(to_jsonb(u) order by u.code)
        from (
          select code, name_ar, name_en
          from public.units_of_measure u
          where u.is_active
        ) u
      ), '[]'::jsonb),
      'currencies', coalesce((
        select jsonb_agg(to_jsonb(c) order by c.code)
        from (
          select code, name_ar, name_en
          from public.currencies c
          where c.is_active
        ) c
      ), '[]'::jsonb)
    ),
    'counts', jsonb_build_object(
      'parties', (select count(*) from public.parties p where p.organization_id = v_organization_id),
      'products', (select count(*) from public.products p where p.organization_id = v_organization_id),
      'warehouses', (select count(*) from public.warehouses w where w.branch_id = p_branch_id)
    )
  );
end;
$function$
;

CREATE OR REPLACE FUNCTION private.get_document_attachment_access_impl(p_entity_type text, p_entity_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare s record;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into s from private.resolve_document_attachment_scope(p_entity_type,p_entity_id);
 return jsonb_build_object(
  'can_view',private.has_any_permission(s.view_permissions,s.branch_id),
  'can_manage',private.has_permission(s.manage_permission,s.branch_id)
 );
end;
$function$
;

CREATE OR REPLACE FUNCTION private.invoice_manual_settlement_amount(p_invoice_document_id uuid)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_invoice public.documents%rowtype;
  v_pool numeric := 0;
  v_result numeric := 0;
begin
  select * into v_invoice from public.documents
  where id = p_invoice_document_id and status = 'posted'
    and document_type in ('sales_invoice', 'purchase_invoice');
  if not found or v_invoice.party_id is null then return 0; end if;

  select greatest(sum(case when v_invoice.document_type = 'sales_invoice'
         then coalesce(jl.credit, 0) - coalesce(jl.debit, 0)
         else coalesce(jl.debit, 0) - coalesce(jl.credit, 0) end), 0)
  into v_pool
  from public.journal_lines jl
  join public.journals j
    on j.id = jl.journal_id and j.status = 'posted'
   and j.organization_id = v_invoice.organization_id
  where jl.party_id = v_invoice.party_id
    and jl.account_code = case when v_invoice.document_type = 'sales_invoice' then '1200' else '2100' end
    and not exists (select 1 from public.sales_invoices si where si.journal_id = j.id)
    and not exists (select 1 from public.purchase_invoices pi where pi.journal_id = j.id)
    and not exists (select 1 from public.cash_documents cd where cd.journal_id = j.id and cd.organization_id = j.organization_id)
    and not exists (select 1 from public.sales_returns sr where sr.journal_id = j.id and sr.organization_id = j.organization_id)
    and not exists (select 1 from public.purchase_returns pr where pr.journal_id = j.id and pr.organization_id = j.organization_id);
  if coalesce(v_pool, 0) <= 0 then return 0; end if;

  with docs2 as (
    select d.id,
           greatest(
             greatest(coalesce((select sum(dl.line_total) from public.document_lines dl where dl.document_id = d.id), 0)
               - coalesce(d.header_discount_amount, 0) + coalesce(d.tax_amount, 0), 0)
             - coalesce((select sum(a.allocated_amount) from public.cash_document_allocations a
                          join public.cash_documents cd on cd.id = a.cash_document_id and cd.status = 'posted'
                          where a.invoice_document_id = d.id
                            and ((d.document_type = 'sales_invoice' and cd.document_type = 'receipt')
                              or (d.document_type = 'purchase_invoice' and cd.document_type = 'payment'))), 0)
             - coalesce((select sum(r.total_amount) from public.sales_returns r where r.sales_invoice_document_id = d.id and r.status = 'posted'), 0)
             - coalesce((select sum(r.total_amount) from public.purchase_returns r where r.purchase_invoice_document_id = d.id and r.status = 'posted'), 0)
             + coalesce((select sum(a.allocated_amount) from public.cash_document_return_allocations a
                          join public.cash_documents cd on cd.id = a.cash_document_id and cd.status = 'posted' and cd.document_type = 'customer_refund'
                          join public.sales_returns r on r.id = a.sales_return_id and r.status = 'posted'
                          where r.sales_invoice_document_id = d.id), 0)
             + coalesce((select sum(a.allocated_amount) from public.cash_document_return_allocations a
                          join public.cash_documents cd on cd.id = a.cash_document_id and cd.status = 'posted' and cd.document_type = 'supplier_refund'
                          join public.purchase_returns r on r.id = a.purchase_return_id and r.status = 'posted'
                          where r.purchase_invoice_document_id = d.id), 0),
             0) * coalesce(nullif(d.exchange_rate, 0), 1) as rem_before_base
    from public.documents d
    where d.organization_id = v_invoice.organization_id
      and d.party_id = v_invoice.party_id
      and d.document_type = v_invoice.document_type
      and d.status = 'posted'
      and (d.document_date < v_invoice.document_date
        or (d.document_date = v_invoice.document_date and d.id <= v_invoice.id))
  )
  select least(
           greatest(v_pool - coalesce(sum(rem_before_base) filter (where id <> v_invoice.id), 0), 0),
           coalesce(max(rem_before_base) filter (where id = v_invoice.id), 0))
         / coalesce(nullif(v_invoice.exchange_rate, 0), 1)
  into v_result
  from docs2;
  return coalesce(v_result, 0);
end;
$function$
;

CREATE OR REPLACE FUNCTION private.invoice_manual_settlement_pool(p_branch_id uuid, p_party_id uuid, p_account_code text)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_org_id uuid; v_pool numeric := 0;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if p_branch_id is null or p_party_id is null or p_account_code not in ('1200','2100') then
    raise exception 'Invalid branch, party or control account for manual settlement' using errcode='22023';
  end if;
  select b.organization_id into v_org_id from public.branches b where b.id=p_branch_id;
  if not found then raise exception 'Branch not found' using errcode='P0002'; end if;
  if not exists(
    select 1 from public.parties p
    where p.id=p_party_id and p.organization_id=v_org_id
      and ((p_account_code='1200' and p.party_kind in ('customer','both'))
        or (p_account_code='2100' and p.party_kind in ('supplier','both','subcontractor')))
  ) then return 0; end if;
  if p_account_code='1200' then
    if not private.has_any_permission(array['sales.view','sales.create','sales.post','dashboard.view','reports.view','accounting.view','treasury.view','treasury.manage'],p_branch_id) then
      raise exception 'Sales invoice settlement permission required' using errcode='42501';
    end if;
  else
    if not private.has_any_permission(array['purchases.view','purchases.create','purchases.post','dashboard.view','reports.view','accounting.view','treasury.view','treasury.manage'],p_branch_id) then
      raise exception 'Purchase invoice settlement permission required' using errcode='42501';
    end if;
  end if;
  select greatest(case p_account_code
    when '1200' then coalesce(sum(coalesce(jl.credit,0)-coalesce(jl.debit,0)),0)
    when '2100' then coalesce(sum(coalesce(jl.debit,0)-coalesce(jl.credit,0)),0)
    else 0 end,0)
  into v_pool
  from public.journal_lines jl
  join public.journals j on j.id=jl.journal_id
    and j.status='posted' and j.branch_id=p_branch_id and j.organization_id=v_org_id
  where jl.party_id=p_party_id and jl.account_code=p_account_code
    and not exists(select 1 from public.sales_invoices si where si.journal_id=j.id)
    and not exists(select 1 from public.purchase_invoices pi where pi.journal_id=j.id)
    and not exists(select 1 from public.cash_documents cd where cd.journal_id=j.id and cd.organization_id=j.organization_id)
    and not exists(select 1 from public.sales_returns sr where sr.journal_id=j.id and sr.organization_id=j.organization_id)
    and not exists(select 1 from public.purchase_returns pr where pr.journal_id=j.id and pr.organization_id=j.organization_id)
    and coalesce(j.journal_number,'') !~ '^MGRJV-P[0-9]+$'
    and not exists(
      select 1 from public.journals original
      where original.id=j.reversal_of and original.branch_id=j.branch_id
        and original.journal_number ~ '^MGRJV-P[0-9]+$'
    )
    and coalesce(j.description,'') !~ '^Reversal of MGRJV-P[0-9]+[[:space:]]—';
  return coalesce(v_pool,0);
end;
$function$
;

CREATE OR REPLACE FUNCTION private.post_cash_transfer_impl(p_transfer_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_transfer public.cash_transfers%rowtype;
  v_source_gl uuid;
  v_destination_gl uuid;
  v_journal uuid;
  v_base_amount numeric;
  v_source_balance numeric;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode='42501';
  end if;

  select * into v_transfer
  from public.cash_transfers
  where id=p_transfer_id
  for update;

  if not found then
    raise exception 'Cash transfer not found' using errcode='P0002';
  end if;

  if not private.has_permission('treasury.manage',v_transfer.branch_id) then
    raise exception 'Treasury management permission required' using errcode='42501';
  end if;
  if not private.has_permission('accounting.journal.create',v_transfer.branch_id)
     or not private.has_permission('accounting.journal.post',v_transfer.branch_id) then
    raise exception 'Accounting journal create and post permissions are required' using errcode='42501';
  end if;
  if v_transfer.status<>'draft' then
    raise exception 'Only draft transfers can be posted' using errcode='22023';
  end if;

  if v_transfer.source_type='cash' then
    select gl_account_id into v_source_gl
    from public.cash_boxes
    where id=v_transfer.source_cash_box_id
      and branch_id=v_transfer.branch_id
      and is_active
      and currency_code=v_transfer.currency_code
    for update;
  else
    select gl_account_id into v_source_gl
    from public.bank_accounts
    where id=v_transfer.source_bank_account_id
      and branch_id=v_transfer.branch_id
      and is_active
      and currency_code=v_transfer.currency_code
    for update;
  end if;

  if v_transfer.destination_type='cash' then
    select gl_account_id into v_destination_gl
    from public.cash_boxes
    where id=v_transfer.destination_cash_box_id
      and branch_id=v_transfer.branch_id
      and is_active
      and currency_code=v_transfer.currency_code;
  else
    select gl_account_id into v_destination_gl
    from public.bank_accounts
    where id=v_transfer.destination_bank_account_id
      and branch_id=v_transfer.branch_id
      and is_active
      and currency_code=v_transfer.currency_code;
  end if;

  if v_source_gl is null or v_destination_gl is null then
    raise exception 'Source or destination account is no longer valid' using errcode='22023';
  end if;

  -- The advisory lock serializes concurrent transfers from the same ledger account.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('treasury-source:'||v_transfer.branch_id::text||':'||v_source_gl::text,0)
  );

  select coalesce(sum((jl.debit-jl.credit)/nullif(jl.exchange_rate,0)),0)
  into v_source_balance
  from public.journal_lines jl
  join public.journals j on j.id=jl.journal_id
  where jl.account_id=v_source_gl
    and jl.currency_code=v_transfer.currency_code
    and j.branch_id=v_transfer.branch_id
    and j.status='posted'
    and j.journal_date<=v_transfer.transfer_date;

  if round(v_source_balance,2)+0.005 < round(v_transfer.amount,2) then
    raise exception 'Insufficient source balance: available %, requested % %',
      round(v_source_balance,2),round(v_transfer.amount,2),v_transfer.currency_code
      using errcode='23514';
  end if;

  if v_source_gl=v_destination_gl then
    raise exception 'Source and destination must use different GL accounts' using errcode='22023';
  end if;

  v_base_amount:=round(v_transfer.amount*v_transfer.exchange_rate,2);
  v_journal:=private.create_journal_draft_impl(
    v_transfer.organization_id,
    v_transfer.branch_id,
    'JV-'||v_transfer.transfer_number,
    v_transfer.transfer_date,
    'Cash/bank transfer '||v_transfer.transfer_number,
    jsonb_build_array(
      jsonb_build_object('account_id',v_destination_gl,'debit',v_base_amount,'credit',0,
        'currency_code',v_transfer.currency_code,'exchange_rate',v_transfer.exchange_rate,'description','Transfer in'),
      jsonb_build_object('account_id',v_source_gl,'debit',0,'credit',v_base_amount,
        'currency_code',v_transfer.currency_code,'exchange_rate',v_transfer.exchange_rate,'description','Transfer out')
    )
  );
  perform private.post_journal_impl(v_journal);

  update public.cash_transfers
  set status='posted',journal_id=v_journal,posted_at=now()
  where id=v_transfer.id;

  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
  values(v_transfer.organization_id,v_transfer.branch_id,auth.uid(),'treasury.transfer.posted',
    'cash_transfers',v_transfer.id,jsonb_build_object(
      'journal_id',v_journal,'base_amount',v_base_amount,
      'source_balance_before',v_source_balance,
      'source_balance_after',round(v_source_balance-v_transfer.amount,2)
    ));

  return v_journal;
end;
$function$
;

CREATE OR REPLACE FUNCTION private.prepare_manager_purchase_invoice_batch_impl(p_branch_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_user uuid := auth.uid();
  v_doc record;
  v_meta public.purchase_invoices%rowtype;
  v_wh uuid;
  v_line_count integer;
  v_wh_count integer;
  v_cost_ok boolean;
  v_qty_ok boolean;
  v_alloc_count integer;
  v_stock_count integer;
  v_prepared integer := 0;
  v_skipped_cost integer := 0;
  v_skipped_warehouse integer := 0;
  v_skipped_other integer := 0;
  v_branch public.branches%rowtype;
begin
  if v_user is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select * into v_branch from public.branches where id=p_branch_id and is_active;
  if not found then raise exception 'Target branch is inactive or unavailable' using errcode='22023'; end if;
  if not (private.has_permission('purchases.create',p_branch_id) or private.has_permission('purchases.manage',p_branch_id)) then
    raise exception 'You do not have permission to prepare supplier invoices in this branch' using errcode='42501';
  end if;
  for v_doc in
    select d.id,d.document_number,d.organization_id,d.branch_id,d.status,d.exchange_rate,pi.warehouse_id,pi.purchase_order_id
    from public.documents d join public.purchase_invoices pi on pi.document_id=d.id
    where d.document_type='purchase_invoice' and d.document_number like 'MGR-PUR-%'
      and d.branch_id=p_branch_id and d.status='draft' and pi.purchase_order_id is null
    order by d.document_date,d.document_number for update of d,pi
  loop
    select count(*),count(distinct p.default_warehouse_id),min(p.default_warehouse_id::text)::uuid,
      coalesce(bool_and(dl.quantity>0 and dl.unit_price>0 and dl.unit_code is not null
        and dl.conversion_to_base=1 and abs(dl.line_total-dl.quantity*dl.unit_price)<=0.01
        and dl.accepted_quantity is null and dl.received_quantity is null and dl.rejected_quantity is null
        and p.is_active and p.product_kind in ('raw_material','purchased_good','finished_good')),false),
      coalesce(bool_and(dl.quantity>0 and dl.quantity is not null),false)
    into v_line_count,v_wh_count,v_wh,v_cost_ok,v_qty_ok
    from public.document_lines dl join public.products p on p.id=dl.product_id
    where dl.document_id=v_doc.id;
    select count(*) into v_alloc_count from public.purchase_invoice_allocations a
      join public.document_lines dl on dl.id=a.invoice_line_id where dl.document_id=v_doc.id;
    select count(*) into v_stock_count from public.stock_movements sm where sm.source_document_id=v_doc.id;
    if v_line_count=0 or v_alloc_count>0 or v_stock_count>0 or not v_qty_ok or v_doc.exchange_rate<>1 then
      v_skipped_other:=v_skipped_other+1; continue;
    end if;
    if not v_cost_ok then v_skipped_cost:=v_skipped_cost+1; continue; end if;
    if v_wh_count<>1 or v_wh is null
       or (v_doc.warehouse_id is not null and v_doc.warehouse_id<>v_wh)
       or not exists(select 1 from public.warehouses w where w.id=v_wh and w.branch_id=p_branch_id and w.is_active) then
      v_skipped_warehouse:=v_skipped_warehouse+1; continue;
    end if;
    select * into v_meta from public.purchase_invoices where document_id=v_doc.id for update;
    update public.document_lines set received_quantity=quantity,accepted_quantity=quantity,rejected_quantity=0
      where document_id=v_doc.id and received_quantity is null and accepted_quantity is null and rejected_quantity is null;
    if not found then v_skipped_other:=v_skipped_other+1; continue; end if;
    insert into public.purchase_invoice_allocations(invoice_line_id,receipt_line_id,quantity,unit_cost,unit_code,conversion_to_base)
      select dl.id,null,dl.quantity,dl.unit_price,dl.unit_code,dl.conversion_to_base
      from public.document_lines dl where dl.document_id=v_doc.id;
    update public.purchase_invoices set warehouse_id=coalesce(v_meta.warehouse_id,v_wh) where document_id=v_doc.id;
    insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
      values(v_doc.organization_id,v_doc.branch_id,v_user,'purchase_invoice.draft_inventory_prepared','documents',v_doc.id,
        jsonb_build_object('status','draft','warehouse_id',v_meta.warehouse_id),
        jsonb_build_object('status','draft','warehouse_id',coalesce(v_meta.warehouse_id,v_wh),
          'accepted_quantity_source','confirmed document line quantity','allocated_lines',v_line_count,'posted',false));
    v_prepared:=v_prepared+1;
  end loop;
  return jsonb_build_object('prepared',v_prepared,'skipped_cost_conflict',v_skipped_cost,
    'skipped_warehouse_conflict',v_skipped_warehouse,'skipped_other',v_skipped_other,
    'posted',0,'stock_movements_created',0);
end;
$function$
;

CREATE OR REPLACE FUNCTION private.reopen_financial_period_impl(p_period_id uuid, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare
  v_period public.financial_periods%rowtype;
  v_reason text := nullif(trim(coalesce(p_reason,'')),'');
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode='42501';
  end if;
  if v_reason is null or length(v_reason)<10 then
    raise exception 'A reopening reason of at least 10 characters is required' using errcode='22023';
  end if;
  select * into v_period from public.financial_periods where id=p_period_id for update;
  if not found then raise exception 'Financial period not found' using errcode='P0002'; end if;
  if not private.has_org_permission(array['settings.manage']::text[],v_period.organization_id) then
    raise exception 'You do not have permission to reopen financial periods' using errcode='42501';
  end if;
  if v_period.status<>'closed' then raise exception 'Only closed periods can be reopened' using errcode='22023'; end if;
  if exists (
    select 1 from public.financial_periods p
    where p.organization_id=v_period.organization_id and p.id<>v_period.id and p.status='open'
      and daterange(p.start_date,p.end_date,'[]') && daterange(v_period.start_date,v_period.end_date,'[]')
  ) then raise exception 'Another open financial period overlaps this period' using errcode='23P01'; end if;
  update public.financial_periods set status='open',closed_by=null,closed_at=null where id=p_period_id;
  insert into public.audit_log(organization_id,actor_id,action,entity_type,entity_id,before_data,after_data)
  values(v_period.organization_id,auth.uid(),'financial_period.reopened','financial_periods',p_period_id,
    jsonb_build_object('status','closed','closed_by',v_period.closed_by,'closed_at',v_period.closed_at),
    jsonb_build_object('status','open','reason',v_reason,'reopened_at',now()));
end;
$function$
;

CREATE OR REPLACE FUNCTION private.resolve_document_attachment_scope(p_entity_type text, p_entity_id uuid)
 RETURNS TABLE(organization_id uuid, branch_id uuid, view_permissions text[], manage_permission text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
begin
 if p_entity_id is null then raise exception 'Attachment entity is required' using errcode='22023'; end if;
 case p_entity_type
  when 'trade_document' then
   return query
   select d.organization_id,d.branch_id,
    case when d.document_type like 'sales%' then
      array['sales.view','sales.create','sales.post','accounting.view','reports.view','treasury.view','treasury.manage']::text[]
     else
      array['purchases.view','purchases.create','purchases.receive','purchases.post','accounting.view','reports.view','treasury.view','treasury.manage']::text[]
    end,
    case when d.document_type like 'sales%' then 'sales.create' else 'purchases.create' end
   from public.documents d
   where d.id=p_entity_id and d.document_type in(
    'sales_invoice','purchase_invoice','sales_order','purchase_order','sales_return','purchase_return'
   );
  when 'cash_document' then
   return query select d.organization_id,d.branch_id,
    array['treasury.view','treasury.manage','reports.view']::text[],'treasury.manage'::text
   from public.cash_documents d where d.id=p_entity_id;
  when 'cash_transfer' then
   return query select d.organization_id,d.branch_id,
    array['treasury.view','treasury.manage']::text[],'treasury.manage'::text
   from public.cash_transfers d where d.id=p_entity_id;
  when 'bank_reconciliation' then
   return query select b.organization_id,b.branch_id,
    array['treasury.view','treasury.manage']::text[],'treasury.manage'::text
   from public.bank_reconciliations r join public.bank_accounts b on b.id=r.bank_account_id
   where r.id=p_entity_id;
  when 'sales_return' then
   return query select r.organization_id,r.branch_id,
    array['sales.view','sales.create','sales.post','reports.view']::text[],'sales.create'::text
   from public.sales_returns r where r.id=p_entity_id;
  when 'purchase_return' then
   return query select r.organization_id,r.branch_id,
    array['purchases.view','purchases.create','purchases.post','reports.view']::text[],'purchases.create'::text
   from public.purchase_returns r where r.id=p_entity_id;
  when 'sales_delivery' then
   return query select d.organization_id,d.branch_id,
    array['sales.view','sales.create','sales.post']::text[],'sales.create'::text
   from public.sales_deliveries d where d.id=p_entity_id;
  when 'purchase_receipt' then
   return query select r.organization_id,r.branch_id,
    array['purchases.view','purchases.create','purchases.receive','purchases.post']::text[],'purchases.receive'::text
   from public.purchase_receipts r where r.id=p_entity_id;
  when 'production_order' then
   return query select o.organization_id,o.branch_id,
    array['production.view','production.manage','reports.view']::text[],'production.manage'::text
   from public.production_orders o where o.id=p_entity_id;
  when 'production_receipt' then
   return query select o.organization_id,o.branch_id,
    array['production.view','production.manage','reports.view']::text[],'production.manage'::text
   from public.production_receipts r join public.production_orders o on o.id=r.production_order_id
   where r.id=p_entity_id;
  when 'subcontract_job' then
   return query select j.organization_id,j.branch_id,
    array['subcontracting.view','subcontracting.manage','reports.view']::text[],'subcontracting.manage'::text
   from public.subcontract_jobs j where j.id=p_entity_id;
  when 'subcontract_job_receipt' then
   return query select j.organization_id,j.branch_id,
    array['subcontracting.view','subcontracting.manage','reports.view']::text[],'subcontracting.manage'::text
   from public.subcontract_job_receipts r join public.subcontract_jobs j on j.id=r.subcontract_job_id
   where r.id=p_entity_id;
  when 'production_rework_order' then
   return query select r.organization_id,r.branch_id,
    array['quality.view']::text[],'quality.rework.manage'::text
   from public.production_rework_orders r where r.id=p_entity_id;
  when 'quality_inspection' then
   return query select q.organization_id,q.branch_id,
    array['quality.view']::text[],'quality.inspect'::text
   from public.quality_inspections q where q.id=p_entity_id;
  when 'journal' then
   return query select j.organization_id,j.branch_id,
    array['accounting.view','reports.view']::text[],'accounting.journal.create'::text
   from public.journals j where j.id=p_entity_id;
  when 'hr_employee' then
   return query select e.organization_id,e.branch_id,
    array['hr.view','hr.manage']::text[],'hr.manage'::text
   from public.hr_employees e where e.id=p_entity_id;
  when 'financial_budget' then
   return query select b.organization_id,b.branch_id,
    array['accounting.view','reports.view','accounting.budget.manage','accounting.budget.approve','accounting.budget.close']::text[],
    'accounting.budget.manage'::text
   from public.financial_budgets b where b.id=p_entity_id;
  when 'product' then
   return query select p.organization_id,
    coalesce(w.branch_id, private.current_user_branch_id()),
    array['products.view','products.manage','warehouses.view','inventory.view','sales.view','sales.create','sales.post','purchases.view','purchases.create','purchases.receive','purchases.post','accounting.view','reports.view']::text[],
    'products.manage'::text
   from public.products p
   left join public.warehouses w on w.id=p.default_warehouse_id
   where p.id=p_entity_id;
  else
   raise exception 'Unsupported attachment entity type' using errcode='22023';
 end case;
 if not found then raise exception 'Attachment entity was not found' using errcode='P0002'; end if;
end;
$function$
;

CREATE OR REPLACE FUNCTION private.restore_cancelled_purchase_invoice_draft_impl(p_invoice_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_doc public.documents%rowtype; v_meta public.purchase_invoices%rowtype;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_doc from public.documents where id=p_invoice_id and document_type='purchase_invoice' for update;
 if not found then raise exception 'Supplier invoice not found' using errcode='P0002'; end if;
 if v_doc.status<>'cancelled' then raise exception 'Only cancelled supplier invoice drafts can be restored' using errcode='22023'; end if;
 if not private.has_permission('purchases.create',v_doc.branch_id) then
  raise exception 'You do not have permission to restore supplier invoice drafts in this branch' using errcode='42501';
 end if;
 select * into v_meta from public.purchase_invoices where document_id=p_invoice_id for update;
 if not found then raise exception 'Supplier invoice metadata is missing' using errcode='23514'; end if;
 if v_meta.journal_id is not null or v_meta.posted_at is not null
    or exists(select 1 from public.stock_movements sm where sm.source_document_id=p_invoice_id) then
  raise exception 'This invoice has posting effects and cannot be restored as a draft' using errcode='22023';
 end if;
 update public.documents set status='draft' where id=p_invoice_id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(v_doc.organization_id,v_doc.branch_id,auth.uid(),'purchase_invoice.draft_restored','documents',p_invoice_id,
 jsonb_build_object('status','cancelled'),jsonb_build_object('status','draft'));
end;$function$
;

CREATE OR REPLACE FUNCTION private.restore_cancelled_sales_invoice_draft_impl(p_invoice_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_doc public.documents%rowtype; v_meta public.sales_invoices%rowtype;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_doc from public.documents where id=p_invoice_id and document_type='sales_invoice' for update;
 if not found then raise exception 'Sales invoice not found' using errcode='P0002'; end if;
 if v_doc.status<>'cancelled' then raise exception 'Only cancelled sales invoice drafts can be restored' using errcode='22023'; end if;
 if not private.has_permission('sales.create',v_doc.branch_id) then
  raise exception 'You do not have permission to restore sales invoice drafts in this branch' using errcode='42501';
 end if;
 select * into v_meta from public.sales_invoices where document_id=p_invoice_id for update;
 if not found then raise exception 'Sales invoice metadata is missing' using errcode='23514'; end if;
 if v_meta.journal_id is not null or v_meta.posted_at is not null
    or exists(select 1 from public.stock_movements sm where sm.source_document_id=p_invoice_id) then
  raise exception 'This invoice has posting effects and cannot be restored as a draft' using errcode='22023';
 end if;
 update public.documents set status='draft' where id=p_invoice_id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(v_doc.organization_id,v_doc.branch_id,auth.uid(),'sales_invoice.draft_restored','documents',p_invoice_id,
 jsonb_build_object('status','cancelled'),jsonb_build_object('status','draft'));
end;$function$
;

CREATE OR REPLACE FUNCTION private.save_custom_field_values_impl(p_entity_type text, p_entity_id uuid, p_values jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare s record;v_can_manage boolean;v_item jsonb;d public.custom_field_definitions%rowtype;
 v_value jsonb;v_found boolean;v_count integer:=0;v_total integer;v_distinct integer;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if p_values is null or jsonb_typeof(p_values)<>'array' or jsonb_array_length(p_values)>100 then
  raise exception 'Custom field values must be a JSON array with at most 100 entries' using errcode='22023';
 end if;
 select * into s from private.resolve_custom_field_scope(p_entity_type,p_entity_id);
 if s.branch_id is null then v_can_manage:=private.has_org_permission(array[s.manage_permission]::text[],s.organization_id);
 else v_can_manage:=private.has_permission(s.manage_permission,s.branch_id); end if;
 if not v_can_manage then raise exception 'You do not have permission to edit custom fields for this record' using errcode='42501'; end if;

 select count(*),count(distinct x.item->>'field_id') into v_total,v_distinct
 from jsonb_array_elements(p_values) x(item);
 if v_total<>v_distinct then raise exception 'Custom field values contain duplicate field identifiers' using errcode='22023'; end if;

 for v_item in select value from jsonb_array_elements(p_values) loop
  if nullif(v_item->>'field_id','') is null then raise exception 'Each custom field value requires a field identifier' using errcode='22023'; end if;
  if not exists(select 1 from public.custom_field_definitions defs
   where defs.id=(v_item->>'field_id')::uuid and defs.organization_id=s.organization_id
    and defs.entity_type=p_entity_type and defs.is_active) then
   raise exception 'Custom field does not belong to this record type or is inactive' using errcode='42501';
  end if;
 end loop;

 for d in select * from public.custom_field_definitions
  where organization_id=s.organization_id and entity_type=p_entity_type and is_active
  order by sort_order,created_at,field_key
 loop
  select x.item->'value' into v_value from jsonb_array_elements(p_values) x(item)
   where x.item->>'field_id'=d.id::text;
  v_found:=found;
  if not v_found then
   if d.is_required then raise exception 'Required custom field is missing: %',d.field_key using errcode='23514'; end if;
   continue;
  end if;
  if v_value is null or v_value='null'::jsonb or (d.field_type='text' and nullif(trim(v_value#>>'{}'),'') is null) then
   if d.is_required then raise exception 'Required custom field is empty: %',d.field_key using errcode='23514'; end if;
   delete from public.custom_field_values where field_id=d.id and entity_id=p_entity_id;
   v_count:=v_count+1;
   continue;
  end if;
  perform private.assert_custom_field_value(d.field_type,v_value,d.options);
  insert into public.custom_field_values(organization_id,branch_id,entity_type,entity_id,field_id,value,created_by,updated_by)
  values(s.organization_id,s.branch_id,p_entity_type,p_entity_id,d.id,v_value,auth.uid(),auth.uid())
  on conflict(field_id,entity_id) do update set value=excluded.value,updated_by=auth.uid(),updated_at=now();
  v_count:=v_count+1;
 end loop;

 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(s.organization_id,s.branch_id,auth.uid(),'custom_fields.values_saved',p_entity_type,p_entity_id,
  jsonb_build_object('field_count',v_count));
 return v_count;
end;
$function$
;

CREATE OR REPLACE FUNCTION private.set_invoice_due_date_default()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_days integer;
begin
  if new.document_type in ('sales_invoice','purchase_invoice')
     and new.due_date is null
     and new.document_date is not null then
    if new.party_id is not null then
      select payment_terms_days into v_days from public.parties where id=new.party_id;
    end if;
    new.due_date:=new.document_date+coalesce(v_days,30);
  end if;
  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION private.set_purchase_invoice_draft_warehouse_impl(p_invoice_id uuid, p_warehouse_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_doc public.documents%rowtype; v_warehouse public.warehouses%rowtype; v_meta public.purchase_invoices%rowtype; v_source_count integer:=0; v_source_warehouse uuid;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_doc from public.documents where id=p_invoice_id and document_type='purchase_invoice' for update;
 if not found then raise exception 'Supplier invoice not found' using errcode='P0002'; end if;
 if v_doc.status<>'draft' then raise exception 'Only draft supplier invoices can change warehouse' using errcode='22023'; end if;
 if not (private.has_permission('purchases.create',v_doc.branch_id) or private.has_permission('purchases.manage',v_doc.branch_id)) then
  raise exception 'You do not have permission to edit supplier invoice warehouse in this branch' using errcode='42501';
 end if;
 select * into v_meta from public.purchase_invoices where document_id=p_invoice_id for update;
 if not found then raise exception 'Supplier invoice metadata is missing' using errcode='23514'; end if;
 select * into v_warehouse from public.warehouses where id=p_warehouse_id and branch_id=v_doc.branch_id and is_active;
 if not found then raise exception 'Selected warehouse is inactive or belongs to another branch' using errcode='22023'; end if;
 select count(distinct r.warehouse_id),(array_agg(distinct r.warehouse_id))[1]
 into v_source_count,v_source_warehouse
 from public.purchase_invoice_allocations a
 join public.document_lines dl on dl.id=a.invoice_line_id
 join public.purchase_receipt_lines rl on rl.id=a.receipt_line_id
 join public.purchase_receipts r on r.id=rl.receipt_id
 where dl.document_id=p_invoice_id and a.receipt_line_id is not null;
 if v_source_count>1 then raise exception 'Invoice allocations refer to more than one receiving warehouse; split the invoice before changing warehouse' using errcode='22023';
 elsif v_source_count=1 and v_source_warehouse<>p_warehouse_id then raise exception 'Warehouse must match the linked goods receipt' using errcode='22023'; end if;
 update public.purchase_invoices set warehouse_id=p_warehouse_id where document_id=p_invoice_id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(v_doc.organization_id,v_doc.branch_id,auth.uid(),'purchase_invoice.draft_warehouse_updated','purchase_invoices',p_invoice_id,
 jsonb_build_object('warehouse_id',v_meta.warehouse_id),jsonb_build_object('warehouse_id',p_warehouse_id));
end;$function$
;

CREATE OR REPLACE FUNCTION private.set_sales_invoice_draft_warehouse_impl(p_invoice_id uuid, p_warehouse_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_doc public.documents%rowtype; v_warehouse public.warehouses%rowtype; v_meta public.sales_invoices%rowtype; v_source_count integer:=0; v_source_warehouse uuid;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_doc from public.documents where id=p_invoice_id and document_type='sales_invoice' for update;
 if not found then raise exception 'Sales invoice not found' using errcode='P0002'; end if;
 if v_doc.status<>'draft' then raise exception 'Only draft sales invoices can change warehouse' using errcode='22023'; end if;
 if not (private.has_permission('sales.create',v_doc.branch_id) or private.has_permission('sales.manage',v_doc.branch_id)) then
  raise exception 'You do not have permission to edit sales invoice warehouse in this branch' using errcode='42501';
 end if;
 select * into v_meta from public.sales_invoices where document_id=p_invoice_id for update;
 if not found then raise exception 'Sales invoice metadata is missing' using errcode='23514'; end if;
 select * into v_warehouse from public.warehouses where id=p_warehouse_id and branch_id=v_doc.branch_id and is_active;
 if not found then raise exception 'Selected warehouse is inactive or belongs to another branch' using errcode='22023'; end if;
 select count(distinct d.warehouse_id),(array_agg(distinct d.warehouse_id))[1]
 into v_source_count,v_source_warehouse
 from public.sales_invoice_allocations a
 join public.document_lines dl on dl.id=a.invoice_line_id
 join public.sales_delivery_lines sl on sl.id=a.delivery_line_id
 join public.sales_deliveries d on d.id=sl.delivery_id
 where dl.document_id=p_invoice_id and a.delivery_line_id is not null;
 if v_source_count>1 then raise exception 'Invoice allocations refer to more than one issue warehouse; split the invoice before changing warehouse' using errcode='22023';
 elsif v_source_count=1 and v_source_warehouse<>p_warehouse_id then raise exception 'Warehouse must match the linked sales delivery' using errcode='22023'; end if;
 update public.sales_invoices set warehouse_id=p_warehouse_id where document_id=p_invoice_id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(v_doc.organization_id,v_doc.branch_id,auth.uid(),'sales_invoice.draft_warehouse_updated','sales_invoices',p_invoice_id,
 jsonb_build_object('warehouse_id',v_meta.warehouse_id),jsonb_build_object('warehouse_id',p_warehouse_id));
end;$function$
;

CREATE OR REPLACE FUNCTION private.sync_wallet_legacy_bank_account()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_legacy_id uuid;
  v_legacy_code text;
begin
  if new.legacy_bank_account_id is null then
    v_legacy_code := 'LEGACY-WALLET-' || regexp_replace(upper(new.wallet_code), '[^A-Z0-9]+', '-', 'g');
    select ba.id into v_legacy_id
    from public.bank_accounts ba
    where ba.branch_id = new.branch_id and ba.bank_code = v_legacy_code;

    if v_legacy_id is null then
      insert into public.bank_accounts(
        branch_id, bank_code, bank_name_ar, bank_name_en, account_name,
        account_number, iban, currency_code, gl_account_id, is_active, wallet_account_id
      ) values (
        new.branch_id, v_legacy_code, new.name_ar, new.name_en,
        coalesce(nullif(trim(new.name_en), ''), nullif(trim(new.wallet_number), ''), new.name_ar),
        nullif(trim(new.wallet_number), ''), null, new.currency_code,
        new.gl_account_id, new.is_active, new.id
      ) returning id into v_legacy_id;
    else
      update public.bank_accounts set wallet_account_id=new.id where id=v_legacy_id;
    end if;
    new.legacy_bank_account_id := v_legacy_id;
  else
    update public.bank_accounts
      set bank_name_ar = new.name_ar,
          bank_name_en = new.name_en,
          account_name = coalesce(nullif(trim(new.name_en), ''), nullif(trim(new.wallet_number), ''), new.name_ar),
          account_number = nullif(trim(new.wallet_number), ''),
          currency_code = new.currency_code,
          gl_account_id = new.gl_account_id,
          is_active = new.is_active,
          wallet_account_id = new.id
      where id = new.legacy_bank_account_id
        and branch_id = new.branch_id;
  end if;
  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION private.update_cash_document_draft_match(p_cash_document_id uuid, p_party_id uuid, p_invoice_document_id uuid, p_allocated_amount numeric)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_doc public.cash_documents%rowtype;v_party public.parties%rowtype;v_invoice public.documents%rowtype;v_expected_invoice_type text;v_invoice_total numeric;v_reserved numeric;
begin
 if auth.uid() is null then raise exception 'Authentication required'; end if;
 select * into v_doc from public.cash_documents where id=p_cash_document_id for update;
 if not found then raise exception 'Voucher not found'; end if;
 if v_doc.status<>'draft' then raise exception 'Only draft vouchers can be matched'; end if;
 if not private.has_permission('treasury.manage',v_doc.branch_id) then raise exception 'Treasury management permission required'; end if;
 if p_party_id is null then raise exception 'Select the customer or supplier before matching the voucher'; end if;
 select * into v_party from public.parties where id=p_party_id and organization_id=v_doc.organization_id and is_active and case when v_doc.document_type in ('receipt','customer_refund') then party_kind in ('customer','both') else party_kind in ('supplier','both','subcontractor') end;
 if not found then raise exception 'Selected party does not match the voucher type'; end if;
 v_expected_invoice_type:=case when v_doc.document_type in ('receipt','customer_refund') then 'sales_invoice' else 'purchase_invoice' end;
 if p_invoice_document_id is null then if coalesce(p_allocated_amount,0)<>0 then raise exception 'Choose an invoice before entering an allocation amount'; end if;
 else
  if p_allocated_amount is null or p_allocated_amount<=0 or p_allocated_amount>v_doc.amount then raise exception 'Invoice allocation must be positive and cannot exceed voucher amount'; end if;
  select * into v_invoice from public.documents d where d.id=p_invoice_document_id and d.organization_id=v_doc.organization_id and d.branch_id=v_doc.branch_id and d.party_id=p_party_id and d.document_type=v_expected_invoice_type and d.status='posted' and d.currency_code=v_doc.currency_code for update;
  if not found then raise exception 'Invoice must be posted and belong to the selected party and currency'; end if;
  if v_expected_invoice_type='sales_invoice' and not exists(select 1 from public.sales_invoices si where si.document_id=v_invoice.id and si.journal_id is not null) then raise exception 'Sales invoice has no posted accounting journal'; end if;
  if v_expected_invoice_type='purchase_invoice' and not exists(select 1 from public.purchase_invoices pi where pi.document_id=v_invoice.id and pi.journal_id is not null) then raise exception 'Purchase invoice has no posted accounting journal'; end if;
  select coalesce(sum(dl.line_total),0) into v_invoice_total from public.document_lines dl where dl.document_id=v_invoice.id;
  select coalesce(sum(a.allocated_amount),0) into v_reserved from public.cash_document_allocations a join public.cash_documents cd on cd.id=a.cash_document_id where a.invoice_document_id=v_invoice.id and cd.status<>'cancelled' and a.cash_document_id<>v_doc.id;
  if p_allocated_amount>v_invoice_total-v_reserved+0.005 then raise exception 'Allocation exceeds the remaining invoice balance'; end if;
 end if;
 update public.cash_documents set party_id=p_party_id where id=v_doc.id;
 delete from public.cash_document_allocations where cash_document_id=v_doc.id;
 if p_invoice_document_id is not null then insert into public.cash_document_allocations(cash_document_id,invoice_document_id,allocated_amount) values(v_doc.id,p_invoice_document_id,p_allocated_amount); end if;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data) values(v_doc.organization_id,v_doc.branch_id,auth.uid(),'treasury.voucher.matched','cash_documents',v_doc.id,jsonb_build_object('party_id',p_party_id,'invoice_document_id',p_invoice_document_id,'allocated_amount',coalesce(p_allocated_amount,0)));
end; $function$
;

CREATE OR REPLACE FUNCTION private.update_draft_trade_document_line(p_document_id uuid, p_line_id uuid, p_product_id uuid, p_variant_id uuid, p_quantity numeric, p_unit_price numeric, p_discount_amount numeric)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_doc public.documents%rowtype;
  v_product public.products%rowtype;
  v_line public.document_lines%rowtype;
  v_has_variants boolean;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  select * into v_doc
  from public.documents
  where id = p_document_id
  for update;

  if not found or v_doc.document_type not in ('sales_order','purchase_order') then
    raise exception 'Trade order not found';
  end if;
  if v_doc.status <> 'draft' then
    raise exception 'Only draft trade orders can be edited';
  end if;
  if v_doc.document_type = 'purchase_order'
     and not private.has_permission('purchases.create', v_doc.branch_id) then
    raise exception 'Missing purchases.create permission';
  end if;
  if v_doc.document_type = 'sales_order'
     and not private.has_permission('sales.create', v_doc.branch_id) then
    raise exception 'Missing sales.create permission';
  end if;

  select * into v_line
  from public.document_lines
  where id = p_line_id and document_id = p_document_id
  for update;
  if not found then
    raise exception 'Trade order line not found';
  end if;

  if p_quantity is null or p_quantity <= 0
     or p_unit_price is null or p_unit_price < 0
     or p_discount_amount is null or p_discount_amount < 0
     or p_discount_amount > p_quantity * p_unit_price then
    raise exception 'Invalid trade order line values';
  end if;

  select * into v_product
  from public.products
  where id = p_product_id
    and organization_id = v_doc.organization_id
    and is_active = true;
  if not found then
    raise exception 'Selected item is inactive or outside this organization';
  end if;

  if p_variant_id is not null and not exists (
    select 1 from public.product_variants
    where id = p_variant_id and product_id = p_product_id
  ) then
    raise exception 'Selected variant does not belong to the selected item';
  end if;
  select exists(
    select 1 from public.product_variants where product_id = p_product_id
  ) into v_has_variants;
  if v_has_variants and p_variant_id is null then
    raise exception 'Select a size/color variant for this item';
  end if;

  update public.document_lines
  set product_id = p_product_id,
      variant_id = p_variant_id,
      quantity = p_quantity,
      unit_price = p_unit_price,
      discount_amount = p_discount_amount,
      line_total = round(p_quantity * p_unit_price - p_discount_amount, 2)
  where id = p_line_id and document_id = p_document_id;
end;
$function$
;

CREATE OR REPLACE FUNCTION private.update_journal_draft_impl(p_journal_id uuid, p_journal_date date, p_description text, p_lines jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare v_journal public.journals%rowtype; v_line jsonb; v_account public.chart_of_accounts%rowtype; v_debit numeric; v_credit numeric; v_total_debit numeric:=0; v_total_credit numeric:=0;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_journal from public.journals where id=p_journal_id for update;
 if not found then raise exception 'Journal not found' using errcode='P0002'; end if;
 if v_journal.status<>'draft' then raise exception 'Only draft journals can be edited' using errcode='22023'; end if;
 if not private.has_permission('accounting.journal.create',v_journal.branch_id) then raise exception 'You do not have permission to edit journal drafts' using errcode='42501'; end if;
 if jsonb_typeof(coalesce(p_lines,'[]'::jsonb))<>'array' or jsonb_array_length(coalesce(p_lines,'[]'::jsonb))<2 then raise exception 'At least two journal lines are required' using errcode='22023'; end if;
 for v_line in select value from jsonb_array_elements(p_lines) loop
  v_debit:=coalesce((v_line->>'debit')::numeric,0); v_credit:=coalesce((v_line->>'credit')::numeric,0);
  if v_debit<0 or v_credit<0 or (v_debit>0 and v_credit>0) or (v_debit=0 and v_credit=0) then raise exception 'Journal line debit/credit values are invalid' using errcode='22023'; end if;
  select * into v_account from public.chart_of_accounts where id=(v_line->>'account_id')::uuid and organization_id=v_journal.organization_id and is_active and allow_posting;
  if not found then raise exception 'Journal line account is invalid or does not allow posting' using errcode='22023'; end if;
  v_total_debit:=v_total_debit+v_debit; v_total_credit:=v_total_credit+v_credit;
 end loop;
 if v_total_debit<=0 or abs(v_total_debit-v_total_credit)>0.000001 then raise exception 'Journal is unbalanced' using errcode='22023'; end if;
 delete from public.journal_lines where journal_id=p_journal_id;
 for v_line in select value from jsonb_array_elements(p_lines) loop
  select * into v_account from public.chart_of_accounts where id=(v_line->>'account_id')::uuid and organization_id=v_journal.organization_id and is_active and allow_posting;
  insert into public.journal_lines(journal_id,account_code,account_id,cost_center_id,description,debit,credit,currency_code,exchange_rate)
  values(p_journal_id,v_account.account_code,v_account.id,nullif(v_line->>'cost_center_id','')::uuid,nullif(trim(v_line->>'description'),''),coalesce((v_line->>'debit')::numeric,0),coalesce((v_line->>'credit')::numeric,0),coalesce(nullif(v_line->>'currency_code',''),'EGP'),coalesce(nullif(v_line->>'exchange_rate','')::numeric,1));
 end loop;
 update public.journals set journal_date=p_journal_date,description=nullif(trim(p_description),'') where id=p_journal_id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(v_journal.organization_id,v_journal.branch_id,auth.uid(),'journal.draft_updated','journals',p_journal_id,jsonb_build_object('journal_date',v_journal.journal_date,'description',v_journal.description),jsonb_build_object('journal_date',p_journal_date,'description',nullif(trim(p_description),''),'debit',v_total_debit,'credit',v_total_credit));
end $function$
;

CREATE OR REPLACE FUNCTION private.validate_cash_document_allocations_impl(p_cash_document_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_doc public.cash_documents%rowtype;
  v_alloc record;
  v_invoice public.documents%rowtype;
  v_sales public.sales_returns%rowtype;
  v_purchase public.purchase_returns%rowtype;
  v_total numeric;
  v_reserved numeric;
  v_paid_total numeric;
  v_return_total numeric;
  v_settled_total numeric;
  v_outstanding numeric;
  v_manual numeric;
  v_sum numeric:=0;
  v_expected text;
begin
  select * into v_doc from public.cash_documents where id=p_cash_document_id for update;
  if not found then raise exception 'Cash voucher not found' using errcode='P0002'; end if;

  if v_doc.document_type in ('receipt','payment') then
   v_expected:=case when v_doc.document_type='receipt' then 'sales_invoice' else 'purchase_invoice' end;
   for v_alloc in select invoice_document_id,allocated_amount from public.cash_document_allocations where cash_document_id=v_doc.id loop
    select * into v_invoice from public.documents d where d.id=v_alloc.invoice_document_id
     and d.organization_id=v_doc.organization_id and d.branch_id=v_doc.branch_id
     and d.party_id=v_doc.party_id and d.document_type=v_expected and d.status='posted'
     and d.currency_code=v_doc.currency_code for update;
    if not found then raise exception 'Allocated invoice is no longer eligible for settlement' using errcode='23514'; end if;
    if abs(v_invoice.exchange_rate-v_doc.exchange_rate)>0.000001 then
     raise exception 'Invoice and voucher exchange rates differ' using errcode='23514';
    end if;
    select greatest(coalesce(sum(line_total),0)-coalesce(v_invoice.header_discount_amount,0)
      +coalesce(v_invoice.tax_amount,0),0) into v_total from public.document_lines where document_id=v_invoice.id;
    select coalesce(sum(a.allocated_amount),0) into v_reserved from public.cash_document_allocations a
     join public.cash_documents cd on cd.id=a.cash_document_id
     where a.invoice_document_id=v_invoice.id and cd.id<>v_doc.id and cd.status in ('draft','approved','posted');

    if v_doc.document_type='receipt' then
     select coalesce(sum(r.total_amount),0) into v_return_total
     from public.sales_returns r where r.sales_invoice_document_id=v_invoice.id and r.status='posted';
     select coalesce(sum(a.allocated_amount),0) into v_settled_total
     from public.cash_document_return_allocations a
     join public.cash_documents cd on cd.id=a.cash_document_id
     join public.sales_returns r on r.id=a.sales_return_id
     where r.sales_invoice_document_id=v_invoice.id and cd.status in ('draft','approved','posted');
    else
     select coalesce(sum(r.total_amount),0) into v_return_total
     from public.purchase_returns r where r.purchase_invoice_document_id=v_invoice.id and r.status='posted';
     select coalesce(sum(a.allocated_amount),0) into v_settled_total
     from public.cash_document_return_allocations a
     join public.cash_documents cd on cd.id=a.cash_document_id
     join public.purchase_returns r on r.id=a.purchase_return_id
     where r.purchase_invoice_document_id=v_invoice.id and cd.status in ('draft','approved','posted');
    end if;

    -- MANUAL: portion already settled by posted manual journals (FIFO).
    select coalesce(private.invoice_manual_settlement_amount(v_invoice.id),0) into v_manual;
    v_outstanding:=v_total-v_reserved-v_return_total+v_settled_total-v_manual;
    if v_alloc.allocated_amount>greatest(0,v_outstanding)+0.005 then
     raise exception 'Invoice outstanding balance changed after returns or settlements; review the allocation (remaining %)',greatest(0,v_outstanding) using errcode='23514';
    end if;
    v_sum:=v_sum+v_alloc.allocated_amount;
   end loop;
  else
   if v_doc.document_type not in ('customer_refund','supplier_refund') then
    raise exception 'Unsupported cash voucher type' using errcode='22023';
   end if;
   for v_alloc in
    select sales_return_id,purchase_return_id,allocated_amount
    from public.cash_document_return_allocations where cash_document_id=v_doc.id
   loop
    if v_doc.document_type='customer_refund' then
     if v_alloc.sales_return_id is null or v_alloc.purchase_return_id is not null then
      raise exception 'Customer refund must allocate to a customer sales return' using errcode='23514';
     end if;
     select * into v_sales from public.sales_returns
     where id=v_alloc.sales_return_id and organization_id=v_doc.organization_id
       and branch_id=v_doc.branch_id and party_id=v_doc.party_id and status='posted'
       and currency_code=v_doc.currency_code and journal_id is not null
     for update;
     if not found or abs(v_sales.exchange_rate-v_doc.exchange_rate)>0.000001 then
      raise exception 'Customer return credit note is no longer eligible for refund' using errcode='23514';
     end if;
     select coalesce(sum(a.allocated_amount),0) into v_reserved
     from public.cash_document_return_allocations a join public.cash_documents cd on cd.id=a.cash_document_id
     where a.sales_return_id=v_sales.id and cd.id<>v_doc.id and cd.status in ('draft','approved','posted');
     if v_alloc.allocated_amount>v_sales.total_amount-v_reserved+0.005 then
      raise exception 'Customer refund exceeds the remaining credit note balance' using errcode='23514';
     end if;

     select greatest(coalesce(sum(line_total),0)-coalesce((select header_discount_amount from public.documents where id=v_sales.sales_invoice_document_id),0)
       +coalesce((select tax_amount from public.documents where id=v_sales.sales_invoice_document_id),0),0) into v_total
     from public.document_lines where document_id=v_sales.sales_invoice_document_id;
     select coalesce(sum(a.allocated_amount),0) into v_paid_total
     from public.cash_document_allocations a join public.cash_documents cd on cd.id=a.cash_document_id
     where a.invoice_document_id=v_sales.sales_invoice_document_id and cd.document_type='receipt' and cd.status='posted';
     -- MANUAL: journal-settled portion counts as paid credit.
     v_paid_total:=v_paid_total+coalesce(private.invoice_manual_settlement_amount(v_sales.sales_invoice_document_id),0);
     select coalesce(sum(r.total_amount),0) into v_return_total
     from public.sales_returns r where r.sales_invoice_document_id=v_sales.sales_invoice_document_id and r.status='posted';
     select coalesce(sum(a.allocated_amount),0) into v_settled_total
     from public.cash_document_return_allocations a
     join public.cash_documents cd on cd.id=a.cash_document_id
     join public.sales_returns r on r.id=a.sales_return_id
     where r.sales_invoice_document_id=v_sales.sales_invoice_document_id and cd.status in ('draft','approved','posted');
     if v_settled_total>greatest(0,v_paid_total+v_return_total-v_total)+0.005 then
      raise exception 'Customer refund exceeds the paid credit balance; available %',greatest(0,v_paid_total+v_return_total-v_total) using errcode='23514';
     end if;
    else
     if v_alloc.purchase_return_id is null or v_alloc.sales_return_id is not null then
      raise exception 'Supplier refund must allocate to a supplier purchase return' using errcode='23514';
     end if;
     select * into v_purchase from public.purchase_returns
     where id=v_alloc.purchase_return_id and organization_id=v_doc.organization_id
       and branch_id=v_doc.branch_id and party_id=v_doc.party_id and status='posted'
       and currency_code=v_doc.currency_code and journal_id is not null
     for update;
     if not found or abs(v_purchase.exchange_rate-v_doc.exchange_rate)>0.000001 then
      raise exception 'Supplier return credit note is no longer eligible for collection' using errcode='23514';
     end if;
     select coalesce(sum(a.allocated_amount),0) into v_reserved
     from public.cash_document_return_allocations a join public.cash_documents cd on cd.id=a.cash_document_id
     where a.purchase_return_id=v_purchase.id and cd.id<>v_doc.id and cd.status in ('draft','approved','posted');
     if v_alloc.allocated_amount>v_purchase.total_amount-v_reserved+0.005 then
      raise exception 'Supplier refund collection exceeds the remaining credit note balance' using errcode='23514';
     end if;

     select greatest(coalesce(sum(line_total),0)-coalesce((select header_discount_amount from public.documents where id=v_purchase.purchase_invoice_document_id),0)
       +coalesce((select tax_amount from public.documents where id=v_purchase.purchase_invoice_document_id),0),0) into v_total
     from public.document_lines where document_id=v_purchase.purchase_invoice_document_id;
     select coalesce(sum(a.allocated_amount),0) into v_paid_total
     from public.cash_document_allocations a join public.cash_documents cd on cd.id=a.cash_document_id
     where a.invoice_document_id=v_purchase.purchase_invoice_document_id and cd.document_type='payment' and cd.status='posted';
     -- MANUAL: journal-settled portion counts as paid credit.
     v_paid_total:=v_paid_total+coalesce(private.invoice_manual_settlement_amount(v_purchase.purchase_invoice_document_id),0);
     select coalesce(sum(r.total_amount),0) into v_return_total
     from public.purchase_returns r where r.purchase_invoice_document_id=v_purchase.purchase_invoice_document_id and r.status='posted';
     select coalesce(sum(a.allocated_amount),0) into v_settled_total
     from public.cash_document_return_allocations a
     join public.cash_documents cd on cd.id=a.cash_document_id
     join public.purchase_returns r on r.id=a.purchase_return_id
     where r.purchase_invoice_document_id=v_purchase.purchase_invoice_document_id and cd.status in ('draft','approved','posted');
     if v_settled_total>greatest(0,v_paid_total+v_return_total-v_total)+0.005 then
      raise exception 'Supplier refund collection exceeds the paid credit balance; available %',greatest(0,v_paid_total+v_return_total-v_total) using errcode='23514';
     end if;
    end if;
    v_sum:=v_sum+v_alloc.allocated_amount;
   end loop;
  end if;

  if round(v_sum,2)<>round(v_doc.amount,2) or v_sum<=0 then
   raise exception 'Voucher allocations do not equal voucher amount' using errcode='23514';
  end if;
 end
$function$
;





-- Notification triggers after the private functions exist.
DROP TRIGGER IF EXISTS notify_approval_request_after_insert ON public.approval_requests;
CREATE TRIGGER notify_approval_request_after_insert AFTER INSERT ON public.approval_requests FOR EACH ROW EXECUTE FUNCTION private.notify_approval_request();
DROP TRIGGER IF EXISTS notify_production_deviation_after_insert ON public.production_receipts;
CREATE TRIGGER notify_production_deviation_after_insert AFTER INSERT ON public.production_receipts FOR EACH ROW EXECUTE FUNCTION private.notify_production_deviation();
DROP TRIGGER IF EXISTS notify_low_stock_after_insert ON public.stock_movements;
CREATE TRIGGER notify_low_stock_after_insert AFTER INSERT ON public.stock_movements FOR EACH ROW EXECUTE FUNCTION private.notify_low_stock();
DROP TRIGGER IF EXISTS notify_subcontract_deviation_after_insert ON public.subcontract_job_receipts;
CREATE TRIGGER notify_subcontract_deviation_after_insert AFTER INSERT ON public.subcontract_job_receipts FOR EACH ROW EXECUTE FUNCTION private.notify_subcontract_deviation();

-- ACL parity for new objects (dynamic resolution avoids signature ambiguity).
do $p$
declare r record;
begin
  for r in
    select p.oid::regprocedure as sig, p.proname
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname in ('public','private')
      and p.proname in (
        'create_manual_journal_draft_impl','notify_approval_request','notify_branch_users',
        'notify_low_stock','notify_production_deviation','notify_subcontract_deviation','notify_users',
        'replace_quotation_lines','cancel_quotation','convert_quotation_to_invoice','create_quotation',
        'next_document_number','notifications_delete','notifications_mark_all_read','notifications_mark_read',
        'notifications_send','update_quotation_draft','invoice_register_page','update_cash_document_draft_match'
      )
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', r.sig);
    if r.proname = 'create_manual_journal_draft_impl' then
      execute format('grant execute on function %s to authenticated', r.sig);
    elsif r.proname like 'notify_%' or r.proname = 'replace_quotation_lines' then
      execute format('grant execute on function %s to service_role', r.sig);
    else
      execute format('grant execute on function %s to authenticated, service_role', r.sig);
    end if;
  end loop;
  for r in
    select p.oid::regprocedure as sig
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='private' and p.proname like 'mgr_import_%'
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', r.sig);
  end loop;
end $p$;
grant select, insert, update, delete, truncate, references, trigger on table public.document_number_sequences to service_role;
grant select on table public.notifications to authenticated;
grant select, insert, update, delete, truncate, references, trigger on table public.notifications to service_role;
grant all on table public.inventory_valuation to authenticated, service_role;
grant all on table public.invoice_register to authenticated, service_role;
grant all on table public.product_register to authenticated, service_role;
grant all on table public.purchase_returnable_allocations to authenticated, service_role;
grant all on table public.sales_returnable_allocations to authenticated, service_role;
grant all on table public.invoice_settlement_status to authenticated;
commit;
