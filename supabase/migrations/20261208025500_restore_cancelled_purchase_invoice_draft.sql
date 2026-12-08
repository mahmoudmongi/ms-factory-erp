-- Allow a safely cancelled, never-posted supplier invoice draft to be restored.
create or replace function private.restore_cancelled_purchase_invoice_draft_impl(p_invoice_id uuid)
returns void language plpgsql security definer set search_path = '' as $function$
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
end;$function$;
create or replace function public.restore_cancelled_purchase_invoice_draft(p_invoice_id uuid)
returns void language sql set search_path='public','private','pg_temp' as $function$
 select private.restore_cancelled_purchase_invoice_draft_impl($1);
$function$;
revoke all on function private.restore_cancelled_purchase_invoice_draft_impl(uuid) from public,anon;
grant execute on function private.restore_cancelled_purchase_invoice_draft_impl(uuid) to authenticated;
revoke all on function public.restore_cancelled_purchase_invoice_draft(uuid) from public,anon;
grant execute on function public.restore_cancelled_purchase_invoice_draft(uuid) to authenticated;
