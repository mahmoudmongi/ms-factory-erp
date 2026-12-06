do $$
begin
 if not exists(select 1 from pg_constraint where conrelid='public.parties'::regclass and conname='parties_credit_limit_nonnegative') then
  alter table public.parties add constraint parties_credit_limit_nonnegative check(credit_limit>=0);
 end if;
end $$;
