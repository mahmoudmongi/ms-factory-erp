-- Link HR employee records to Supabase Auth users. Prepared, not applied.
alter table public.hr_employees
  add column if not exists user_id uuid references auth.users(id) on delete set null;

create unique index if not exists hr_employees_user_id_unique
  on public.hr_employees(user_id) where user_id is not null;
