select
  to_regclass('public.login_rate_limits') is not null as table_exists,
  (select relrowsecurity from pg_class where oid = 'public.login_rate_limits'::regclass) as rls_enabled,
  has_table_privilege('anon', 'public.login_rate_limits', 'SELECT') as anon_table_select,
  has_table_privilege('authenticated', 'public.login_rate_limits', 'SELECT') as authenticated_table_select,
  has_function_privilege('anon', 'public.consume_login_attempt(text,integer,integer,integer)', 'EXECUTE') as anon_exec,
  has_function_privilege('authenticated', 'public.consume_login_attempt(text,integer,integer,integer)', 'EXECUTE') as authenticated_exec,
  has_function_privilege('service_role', 'public.consume_login_attempt(text,integer,integer,integer)', 'EXECUTE') as service_exec,
  has_function_privilege('service_role', 'public.reset_login_attempts(text)', 'EXECUTE') as service_reset_exec;

select proname, prosecdef, proconfig
from pg_proc
where proname in ('consume_login_attempt', 'reset_login_attempts')
order by proname;
