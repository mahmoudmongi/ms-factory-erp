CREATE OR REPLACE FUNCTION private.cancel_sales_invoice_impl(p_invoice_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare v_invoice public.documents%rowtype; v_meta public.sales_invoices%rowtype;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_invoice from public.documents where id=p_invoice_id and document_type='sales_invoice' for update;
 if not found then raise exception 'Sales invoice not found' using errcode='P0002'; end if;
 if not private.has_permission('sales.create',v_invoice.branch_id) then raise exception 'You do not have permission to cancel this invoice' using errcode='42501'; end if;
 if v_invoice.status<>'draft' then raise exception 'Only draft sales invoices can be cancelled' using errcode='22023'; end if;
 select * into v_meta from public.sales_invoices where document_id=p_invoice_id for update;
 perform 1 from public.documents where id=v_meta.sales_order_id for update;
 update public.documents set status='cancelled' where id=p_invoice_id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(v_invoice.organization_id,v_invoice.branch_id,auth.uid(),'sales_invoice.cancelled','documents',p_invoice_id,
 jsonb_build_object('status','draft'),jsonb_build_object('status','cancelled'));
end $function$

CREATE OR REPLACE FUNCTION public.cancel_sales_invoice(p_invoice_id uuid)
 RETURNS void
 LANGUAGE sql
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$ select private.cancel_sales_invoice_impl(p_invoice_id); $function$

revoke all on function private.cancel_sales_invoice_impl(uuid) from public,anon;
grant execute on function private.cancel_sales_invoice_impl(uuid) to authenticated;
revoke all on function public.cancel_sales_invoice(uuid) from public,anon;
grant execute on function public.cancel_sales_invoice(uuid) to authenticated;
