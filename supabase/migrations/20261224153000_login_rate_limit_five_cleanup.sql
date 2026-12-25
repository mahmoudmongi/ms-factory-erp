-- Tighten the login throttle to five failed attempts and purge stale hashed IP keys.
create index if not exists login_rate_limits_updated_at_idx
  on public.login_rate_limits (updated_at);

create or replace function public.cleanup_login_rate_limits(
  p_retention_seconds integer default 86400
)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_now timestamptz := clock_timestamp();
  v_deleted integer;
begin
  if p_retention_seconds < 3600 then
    raise exception 'Retention must be at least one hour' using errcode = '22023';
  end if;

  delete from public.login_rate_limits
  where updated_at < v_now - make_interval(secs => p_retention_seconds)
    and (blocked_until is null or blocked_until <= v_now);

  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$function$;

create or replace function public.consume_login_attempt(
  p_key_hash text,
  p_limit integer default 5,
  p_window_seconds integer default 900,
  p_block_seconds integer default 900
)
returns table(allowed boolean, retry_after integer)
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_now timestamptz := clock_timestamp();
  v_row public.login_rate_limits%rowtype;
begin
  if p_key_hash is null or p_key_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'A valid rate-limit key is required' using errcode = '22023';
  end if;
  if p_limit < 1 or p_window_seconds < 1 or p_block_seconds < 1 then
    raise exception 'Rate-limit parameters must be positive' using errcode = '22023';
  end if;

  perform public.cleanup_login_rate_limits(86400);

  insert into public.login_rate_limits (key_hash, window_start, attempts, updated_at)
  values (p_key_hash, v_now, 0, v_now)
  on conflict (key_hash) do nothing;

  select * into v_row
  from public.login_rate_limits
  where key_hash = p_key_hash
  for update;

  if v_row.blocked_until is not null and v_row.blocked_until > v_now then
    allowed := false;
    retry_after := greatest(1, ceil(extract(epoch from (v_row.blocked_until - v_now)))::integer);
    return next;
    return;
  end if;

  if v_row.blocked_until is not null
     or v_row.window_start <= v_now - make_interval(secs => p_window_seconds) then
    v_row.window_start := v_now;
    v_row.attempts := 0;
    v_row.blocked_until := null;
  end if;

  v_row.attempts := v_row.attempts + 1;

  if v_row.attempts > p_limit then
    v_row.blocked_until := v_now + make_interval(secs => p_block_seconds);
    allowed := false;
    retry_after := greatest(1, ceil(extract(epoch from (v_row.blocked_until - v_now)))::integer);
  else
    allowed := true;
    retry_after := 0;
  end if;

  update public.login_rate_limits
  set window_start = v_row.window_start,
      attempts = v_row.attempts,
      blocked_until = v_row.blocked_until,
      updated_at = v_now
  where key_hash = p_key_hash;

  return next;
end;
$function$;

revoke all on function public.cleanup_login_rate_limits(integer)
  from public, anon, authenticated;
revoke all on function public.consume_login_attempt(text, integer, integer, integer)
  from public, anon, authenticated;
grant execute on function public.cleanup_login_rate_limits(integer)
  to service_role;
grant execute on function public.consume_login_attempt(text, integer, integer, integer)
  to service_role;
