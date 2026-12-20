-- Align Test with Production's committed subcontract piece-cost reporting.
-- Read-only function replacement; no operational or financial data changes.
begin;

CREATE OR REPLACE FUNCTION public.report_subcontracting_rows(p_branch_id uuid, p_from timestamp with time zone DEFAULT NULL::timestamp with time zone, p_to timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS TABLE(id uuid, job_number text, contractor_id uuid, contractor_name_ar text, contractor_name_en text, product_name_ar text, product_name_en text, planned_quantity numeric, received_sum numeric, accepted_sum numeric, rejected_sum numeric, cost_base numeric, status text)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_branch_id is null then raise exception 'A valid branch is required' using errcode = '22023'; end if;
  if not private.has_any_permission(array['reports.view','accounting.view','dashboard.view','subcontracting.view'], p_branch_id) then
    raise exception 'Report permission required' using errcode = '42501';
  end if;
  return query
  with receipt_sums as (
    select sub.subcontract_job_id, sum(sub.received_quantity) as received_sum,
           sum(sub.accepted_quantity) as accepted_sum, sum(sub.rejected_quantity) as rejected_sum
    from public.subcontract_job_receipts sub
    group by sub.subcontract_job_id
  ),
  cost_sums as (
    select c.subcontract_job_id, sum(c.amount * c.exchange_rate) as cost_sum
    from public.subcontract_job_costs c
    group by c.subcontract_job_id
  )
  select j.id, j.job_number::text, j.subcontractor_id, pa.name_ar, pa.name_en,
         p.name_ar, p.name_en, j.planned_quantity,
         coalesce(rs.received_sum, 0), coalesce(rs.accepted_sum, 0), coalesce(rs.rejected_sum, 0),
         coalesce(j.labor_cost, 0) + coalesce(cs.cost_sum, 0)
           + coalesce(j.planned_quantity * j.manufacturing_unit_cost, 0),
         j.status::text
  from public.subcontract_jobs j
  left join public.parties pa on pa.id = j.subcontractor_id
  left join public.products p on p.id = j.product_id
  left join receipt_sums rs on rs.subcontract_job_id = j.id
  left join cost_sums cs on cs.subcontract_job_id = j.id
  where j.branch_id = p_branch_id
    and j.status not in ('draft','cancelled')
    and (p_from is null or j.created_at >= p_from)
    and (p_to is null or j.created_at <= p_to)
  order by j.created_at desc, j.id asc;
end;
$function$
;

commit;
