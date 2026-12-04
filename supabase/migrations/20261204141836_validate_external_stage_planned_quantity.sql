
create or replace function private.create_external_production_operation_impl(p_order_id uuid,p_operation_code text,p_name_ar text,p_name_en text,p_sequence_no integer,p_planned_quantity numeric,p_contractor_party_id uuid,p_service_notes text default null)
returns uuid language plpgsql security definer set search_path='' as $function$
declare v_order public.production_orders%rowtype;v_party public.parties%rowtype;v_id uuid;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_order from public.production_orders where id=p_order_id for update;
 if not found then raise exception 'Production order not found' using errcode='P0002'; end if;
 if not private.has_permission('production.manage',v_order.branch_id) then raise exception 'Production management permission required' using errcode='42501'; end if;
 if v_order.status not in ('draft','released','in_progress') or exists(select 1 from public.production_receipts where production_order_id=p_order_id) then raise exception 'Operations cannot be added after final production receipt' using errcode='22023'; end if;
 select * into v_party from public.parties where id=p_contractor_party_id and organization_id=v_order.organization_id and is_active and party_kind in ('subcontractor','supplier','both');
 if not found then raise exception 'Choose an active subcontractor or supplier in this organization' using errcode='22023'; end if;
 if nullif(trim(p_operation_code),'') is null or nullif(trim(p_name_ar),'') is null or p_sequence_no<=0 or p_planned_quantity<=0 or p_planned_quantity>v_order.planned_quantity then
  raise exception 'Operation details or planned quantity are invalid' using errcode='22023'; end if;
 if exists(select 1 from public.production_operations where production_order_id=p_order_id and sequence_no=p_sequence_no) then raise exception 'Operation sequence number already exists' using errcode='23505'; end if;
 insert into public.production_operations(production_order_id,operation_code,name_ar,name_en,sequence_no,planned_quantity,completed_quantity,status,operation_type,contractor_party_id,service_notes)
 values(p_order_id,trim(p_operation_code),trim(p_name_ar),nullif(trim(p_name_en),''),p_sequence_no,p_planned_quantity,0,'pending','external',p_contractor_party_id,nullif(trim(p_service_notes),'')) returning id into v_id;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(v_order.organization_id,v_order.branch_id,auth.uid(),'production.external_operation.created','production_operations',v_id,jsonb_build_object('operation_code',p_operation_code,'contractor_id',p_contractor_party_id,'planned_quantity',p_planned_quantity));
 return v_id;
end;$function$;
