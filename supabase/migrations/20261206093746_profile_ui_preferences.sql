alter table public.profiles
  add column if not exists ui_preferences jsonb not null default '{}'::jsonb;

comment on column public.profiles.ui_preferences is
  'Per-user presentation preferences synchronized across devices; contains no business records or access grants.';
