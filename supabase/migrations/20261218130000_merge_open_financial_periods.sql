-- Merge the two overlapping QA open financial periods into a single open
-- period that covers 2025-01-01 through 2026-12-31.
--
-- Decision (project owner, 2026-12-18): close QA-2026-12 and extend the
-- original 2025-2026 period to the end of the year. Two overlapping open
-- periods make every posting fail the "exactly one open period" guard.
--
-- No ledger/journal row is modified. Posted journals dated in December 2026
-- remain valid under the extended period. The data-fix block is idempotent:
-- on a clean replay (tests/db) the QA period ids do not exist, so it no-ops.

-- Root-cause fix: the hourly renewal must only be capped by an OPEN successor.
-- Previously a CLOSED successor still shrank the open period's end_date to
-- (successor start - 1 day), which recreated the overlap after every merge.
create or replace function private.renew_open_financial_periods()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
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
$$;

revoke all on function private.renew_open_financial_periods() from public, anon, authenticated;

do $$
declare
  v_long_id uuid := '79d36d27-4b64-4caa-90a4-aff130f76e92'; -- 2025-2026
  v_short_id uuid := 'bcca685c-b3c8-4828-9ed9-aeb2cb7eafb8'; -- QA-2026-12
  v_actor_id uuid := '10f47d40-6220-4e3c-9846-4402adb82c1d'; -- super admin
  v_org uuid;
  v_open_count integer;
begin
  select organization_id into v_org
    from public.financial_periods
   where id = v_long_id and period_code = '2025-2026' and status = 'open';

  if v_org is null then
    raise notice 'period merge: expected open period 2025-2026 not found; skipping (idempotent)';
    return;
  end if;

  if not exists (
    select 1 from public.financial_periods
     where id = v_short_id and period_code = 'QA-2026-12' and status = 'open'
  ) then
    raise notice 'period merge: expected open period QA-2026-12 not found; skipping (idempotent)';
    return;
  end if;

  if exists (
    select 1 from public.journals
     where organization_id = v_org and status = 'draft'
       and journal_date between date '2026-12-01' and date '2026-12-31'
  ) then
    raise exception 'Cannot merge periods: draft journals exist in QA-2026-12';
  end if;

  update public.financial_periods
     set status = 'closed', closed_at = now()
   where id = v_short_id;

  insert into public.audit_log(organization_id, actor_id, action, entity_type, entity_id, before_data, after_data)
  values (
    v_org, v_actor_id, 'financial_period.merged_close', 'financial_periods', v_short_id,
    jsonb_build_object('status', 'open', 'period_code', 'QA-2026-12'),
    jsonb_build_object('status', 'closed', 'reason', 'merged into 2025-2026 through 2026-12-31')
  );

  update public.financial_periods
     set end_date = date '2026-12-31'
   where id = v_long_id;

  insert into public.audit_log(organization_id, actor_id, action, entity_type, entity_id, before_data, after_data)
  values (
    v_org, v_actor_id, 'financial_period.merged_extend', 'financial_periods', v_long_id,
    jsonb_build_object('end_date', '2026-12-18'),
    jsonb_build_object('end_date', '2026-12-31', 'reason', 'single open period through 2026 year end')
  );

  select count(*) into v_open_count
    from public.financial_periods
   where organization_id = v_org and status = 'open';

  if v_open_count <> 1 then
    raise exception 'Period merge verification failed: % open periods remain', v_open_count;
  end if;
end $$;
