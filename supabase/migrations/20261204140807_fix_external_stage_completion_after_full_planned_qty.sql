
create or replace function private.receive_external_production_operation_impl(p_operation_id uuid,p_received_quantity numeric,p_rejected_quantity numeric,p_warehouse_id uuid,p_cost_amount numeric,p_currency_code text,p_exchange_rate numeric,p_transaction_date date,p_notes text default null)
returns uuid language plpgsql security definer set search_path='' as $function$
declare v_op public.production_operations%rowtype; v_order public.production_orders%rowtype; v_total_returned numeric; v_accepted numeric; v_rejected numeric; v_tx uuid; v_cost_id uuid;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_op from public.production_operations where id=p_operation_id for update;
 if not found or v_op.operation_type<>'external' then raise exception 'External production operation not found' using errcode='P0002'; end if;
 select * into v_order from public.production_orders where id=v_op.production_order_id for update;
 if not private.has_permission('production.manage',v_order.branch_id) then raise exception 'Production management permission required' using errcode='42501'; end if;
 select coalesce(sum(quantity),0) into v_total_returned from public.production_operation_transactions where production_operation_id=p_operation_id and transaction_type='received';
 if p_received_quantity<0 or p_rejected_quantity<0 or p_received_quantity+p_rejected_quantity<=0 or p_received_quantity+p_rejected_quantity>v_op.sent_quantity-v_total_returned then
  raise exception 'Received and rejected quantities exceed the outstanding dispatched quantity' using errcode='23514'; end if;
 if p_cost_amount<0 or p_exchange_rate<=0 or length(trim(coalesce(p_currency_code,'')))<>3 then raise exception 'Operation service cost or currency is invalid' using errcode='22023'; end if;
 if not exists(select 1 from public.warehouses where id=p_warehouse_id and branch_id=v_order.branch_id and is_active) then raise exception 'Choose a valid receiving warehouse' using errcode='22023'; end if;
 insert into public.production_operation_transactions(production_operation_id,transaction_type,quantity,rejected_quantity,warehouse_id,contractor_party_id,cost_amount,currency_code,exchange_rate,transaction_date,notes,created_by)
 values(p_operation_id,'received',p_received_quantity+p_rejected_quantity,p_rejected_quantity,p_warehouse_id,v_op.contractor_party_id,p_cost_amount,upper(p_currency_code),p_exchange_rate,coalesce(p_transaction_date,current_date),p_notes,auth.uid()) returning id into v_tx;
 if p_cost_amount>0 then
  insert into public.production_cost_entries(production_order_id,cost_type,description,amount,currency_code,exchange_rate,cost_date,created_by)
  values(v_order.id,'outsourced_operation',v_op.name_ar||' - '||coalesce(p_notes,'خدمة تشغيل خارجية'),p_cost_amount,upper(p_currency_code),p_exchange_rate,coalesce(p_transaction_date,current_date),auth.uid()) returning id into v_cost_id;
 end if;
 select coalesce(sum(quantity-rejected_quantity),0),coalesce(sum(rejected_quantity),0) into v_accepted,v_rejected
 from public.production_operation_transactions where production_operation_id=p_operation_id and transaction_type='received';
 update public.production_operations set completed_quantity=v_accepted,rejected_quantity=v_rejected,
  status=case when v_op.sent_quantity>=v_op.planned_quantity and v_op.sent_quantity<=v_accepted+v_rejected then 'completed' else 'in_progress' end
 where id=p_operation_id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(v_order.organization_id,v_order.branch_id,auth.uid(),'production.external_operation.received','production_operations',p_operation_id,
 jsonb_build_object('accepted_quantity',p_received_quantity,'rejected_quantity',p_rejected_quantity,'cost_amount',p_cost_amount,'currency',upper(p_currency_code),'journal_cost_entry_id',v_cost_id));
 return v_tx;
end;$function$;
