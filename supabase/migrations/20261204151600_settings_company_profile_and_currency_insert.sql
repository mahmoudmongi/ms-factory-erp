-- Persist company identity fields and allow authorized currency creation.
-- Existing organization data is preserved; new fields are optional.
alter table public.organizations
  add column if not exists tax_number text,
  add column if not exists address text;

drop policy if exists currencies_insert on public.currencies;
create policy currencies_insert on public.currencies
  for insert to authenticated
  with check (private.has_permission('settings.manage'));

comment on column public.organizations.tax_number is
  'Optional legal/tax registration number for the organization.';
comment on column public.organizations.address is
  'Optional registered address for the organization.';
