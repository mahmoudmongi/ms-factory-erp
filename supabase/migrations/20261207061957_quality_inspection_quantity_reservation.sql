create or replace function private.validate_quality_inspection_quantity()
returns trigger language plpgsql security definer set search_path=public,private,pg_temp as $$
declare v_planned numeric;v_received numeric;v_reserved numeric;
begin
 if new.source_type='production_order' then
  select planned_quantity into v_planned from public.production_orders where id=new.source_id for update;
  if not found then raise exception 'Production order not found' using errcode='P0002'; end if;
  select coalesce(sum(received_quantity),0) into v_received from public.production_receipts where production_order_id=new.source_id;
 elsif new.source_type='subcontract_job' then
  select planned_quantity into v_planned from public.subcontract_jobs where id=new.source_id for update;
  if not found then raise exception 'Subcontract job not found' using errcode='P0002'; end if;
  select coalesce(sum(received_quantity),0) into v_received from public.subcontract_job_receipts where subcontract_job_id=new.source_id;
 else raise exception 'Unsupported quality source' using errcode='22023'; end if;
 select coalesce(sum(case when i.status='draft' then i.presented_quantity when i.status='finalized' then coalesce(d.receipt_quantity,0) else 0 end),0)
 into v_reserved from public.quality_inspections i
 left join lateral (select coalesce(sum(quantity) filter(where decision in ('accepted','scrapped')),0) as receipt_quantity from public.quality_dispositions where inspection_id=i.id) d on true
 where i.source_type=new.source_type and i.source_id=new.source_id and i.status in ('draft','finalized')
 and not exists(select 1 from public.quality_receipt_links l where l.inspection_id=i.id);
 if new.presented_quantity>v_planned-v_received-v_reserved then
  raise exception 'Inspection quantity exceeds unreceived and unreserved output: remaining % requested %',greatest(0,v_planned-v_received-v_reserved),new.presented_quantity using errcode='23514';
 end if;
 return new;
end $$;
create trigger quality_inspections_quantity_guard before insert on public.quality_inspections
for each row execute function private.validate_quality_inspection_quantity();
revoke all on function private.validate_quality_inspection_quantity() from public,anon,authenticated;