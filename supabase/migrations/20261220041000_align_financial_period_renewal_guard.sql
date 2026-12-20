-- Keep automated financial-period renewal from treating a non-open next
-- period as a valid continuation. Align Test with Production's guard.
begin;

CREATE OR REPLACE FUNCTION private.renew_open_financial_periods()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_today date := (now() at time zone 'Africa/Cairo')::date;
  v_count integer;
begin
  update public.financial_periods fp
     set end_date = least(v_today, coalesce((
           select min(nx.start_date) - 1
             from public.financial_periods nx
            where nx.organization_id = fp.organization_id
              and nx.status = 'open'
              and nx.start_date > fp.start_date
         ), v_today))
   where fp.status = 'open'
     and (fp.end_date < v_today
          or exists (select 1 from public.financial_periods nx
                      where nx.organization_id = fp.organization_id
                        and nx.status = 'open'
                        and nx.start_date > fp.start_date
                        and nx.start_date <= fp.end_date));
  get diagnostics v_count = row_count;
  return v_count;
end;
$function$
;

commit;
