-- CRM: lead collection, telesales follow-up, pipeline and conversion to parties.
-- Catalogues are edited directly under RLS; every lead state change goes through a
-- SECURITY DEFINER RPC so numbering, dedupe, permissions and the audit trail cannot
-- be bypassed from the client.

create table if not exists public.crm_settings (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  hot_threshold numeric(5,2) not null default 70 check (hot_threshold between 0 and 100),
  warm_threshold numeric(5,2) not null default 40 check (warm_threshold between 0 and 100),
  stale_days integer not null default 14 check (stale_days between 1 and 365),
  followup_overdue_hours integer not null default 24 check (followup_overdue_hours between 0 and 720),
  auto_assign_enabled boolean not null default false,
  default_assignee_id uuid references public.profiles(id),
  lead_sequence integer not null default 0,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id),
  constraint crm_settings_thresholds check (hot_threshold >= warm_threshold)
);

create table if not exists public.crm_lead_sources (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  code text not null,
  name_ar text not null,
  name_en text,
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (organization_id, code)
);

create table if not exists public.crm_pipeline_stages (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  code text not null,
  name_ar text not null,
  name_en text,
  sort_order integer not null default 0,
  is_won boolean not null default false,
  is_lost boolean not null default false,
  color text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (organization_id, code),
  constraint crm_pipeline_stages_outcome check (not (is_won and is_lost))
);

create table if not exists public.crm_loss_reasons (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  code text not null,
  name_ar text not null,
  name_en text,
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (organization_id, code)
);

create table if not exists public.crm_interaction_results (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  code text not null,
  name_ar text not null,
  name_en text,
  outcome_group text not null default 'contacted'
    check (outcome_group in ('no_answer','contacted','interested','quotation','negotiation','won','lost','follow_up')),
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (organization_id, code)
);

create table if not exists public.crm_scoring_rules (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  code text not null,
  name_ar text not null,
  name_en text,
  weight numeric(5,2) not null default 0 check (weight between 0 and 100),
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (organization_id, code)
);

create table if not exists public.crm_leads (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  branch_id uuid not null references public.branches(id) on delete cascade,
  lead_number text not null,
  full_name text not null,
  company_name text,
  phone text,
  phone_alt text,
  email text,
  governorate text,
  city text,
  address text,
  business_activity text,
  activity_type text,
  industry text,
  interested_products text,
  business_size text,
  contact_person text,
  contact_position text,
  social_url text,
  website text,
  source_id uuid references public.crm_lead_sources(id),
  source_url text,
  collected_by uuid references public.profiles(id),
  collected_at date not null default current_date,
  notes text,
  status text not null default 'new'
    check (status in ('new','assigned','contacted','qualified','negotiation','won','lost','duplicate','archived')),
  stage_id uuid references public.crm_pipeline_stages(id),
  assigned_to uuid references public.profiles(id),
  assigned_at timestamptz,
  expected_value numeric(20,4) not null default 0 check (expected_value >= 0),
  probability numeric(5,2) not null default 0 check (probability between 0 and 100),
  score numeric(5,2) not null default 0 check (score between 0 and 100),
  score_band text check (score_band in ('hot','warm','cold')),
  score_override_band text check (score_override_band in ('hot','warm','cold')),
  score_override_reason text,
  score_override_by uuid references public.profiles(id),
  score_override_at timestamptz,
  priority text not null default 'normal' check (priority in ('low','normal','high','urgent')),
  competitor text,
  loss_reason_id uuid references public.crm_loss_reasons(id),
  lost_at timestamptz,
  won_at timestamptz,
  next_follow_up_at timestamptz,
  last_contact_at timestamptz,
  contact_attempts integer not null default 0 check (contact_attempts >= 0),
  converted_party_id uuid references public.parties(id),
  converted_at timestamptz,
  converted_by uuid references public.profiles(id),
  duplicate_of uuid references public.crm_leads(id),
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, lead_number)
);

create index if not exists crm_leads_org_branch_status_idx on public.crm_leads(organization_id, branch_id, status);
create index if not exists crm_leads_assigned_idx on public.crm_leads(assigned_to, next_follow_up_at);
create index if not exists crm_leads_source_idx on public.crm_leads(source_id);
create index if not exists crm_leads_stage_idx on public.crm_leads(stage_id);
create index if not exists crm_leads_created_at_idx on public.crm_leads(organization_id, created_at desc);
create index if not exists crm_leads_phone_idx on public.crm_leads(organization_id, right(regexp_replace(coalesce(phone,''), '\D', '', 'g'), 9));
create index if not exists crm_leads_email_idx on public.crm_leads(organization_id, lower(coalesce(email,'')));
create index if not exists crm_leads_collected_by_idx on public.crm_leads(collected_by);

create table if not exists public.crm_lead_assignments (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references public.crm_leads(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  branch_id uuid not null references public.branches(id) on delete cascade,
  assigned_to uuid not null references public.profiles(id),
  assigned_by uuid references public.profiles(id),
  method text not null default 'manual' check (method in ('manual','round_robin','region','specialty','workload','auto')),
  note text,
  created_at timestamptz not null default now()
);
create index if not exists crm_lead_assignments_lead_idx on public.crm_lead_assignments(lead_id, created_at desc);
create index if not exists crm_lead_assignments_user_idx on public.crm_lead_assignments(assigned_to, created_at desc);

create table if not exists public.crm_interactions (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references public.crm_leads(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  branch_id uuid not null references public.branches(id) on delete cascade,
  interaction_type text not null default 'call'
    check (interaction_type in ('call','whatsapp','email','meeting','visit','other')),
  result_id uuid references public.crm_interaction_results(id),
  result_code text,
  outcome_group text,
  occurred_at timestamptz not null default now(),
  duration_minutes integer check (duration_minutes is null or duration_minutes >= 0),
  feedback text,
  customer_response text,
  interested_products text,
  needs text,
  budget numeric(20,4) check (budget is null or budget >= 0),
  objections text,
  next_step text,
  next_follow_up_at timestamptz,
  loss_reason_id uuid references public.crm_loss_reasons(id),
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);
create index if not exists crm_interactions_lead_idx on public.crm_interactions(lead_id, occurred_at desc);
create index if not exists crm_interactions_user_idx on public.crm_interactions(organization_id, created_by, occurred_at desc);

create table if not exists public.crm_followups (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references public.crm_leads(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  branch_id uuid not null references public.branches(id) on delete cascade,
  assigned_to uuid not null references public.profiles(id),
  title text not null,
  notes text,
  due_at timestamptz not null,
  priority text not null default 'normal' check (priority in ('low','normal','high','urgent')),
  status text not null default 'open' check (status in ('open','done','cancelled')),
  completed_at timestamptz,
  completed_by uuid references public.profiles(id),
  outcome text,
  interaction_id uuid references public.crm_interactions(id),
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);
create index if not exists crm_followups_user_due_idx on public.crm_followups(assigned_to, status, due_at);
create index if not exists crm_followups_lead_idx on public.crm_followups(lead_id, due_at desc);

create table if not exists public.crm_opportunities (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references public.crm_leads(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  branch_id uuid not null references public.branches(id) on delete cascade,
  title text,
  stage_id uuid references public.crm_pipeline_stages(id),
  expected_value numeric(20,4) not null default 0 check (expected_value >= 0),
  probability numeric(5,2) not null default 0 check (probability between 0 and 100),
  expected_close_date date,
  owner_id uuid references public.profiles(id),
  status text not null default 'open' check (status in ('open','won','lost')),
  opened_at timestamptz not null default now(),
  closed_at timestamptz,
  loss_reason_id uuid references public.crm_loss_reasons(id),
  competitor text,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists crm_opportunities_one_open_per_lead on public.crm_opportunities(lead_id) where status = 'open';
create index if not exists crm_opportunities_stage_idx on public.crm_opportunities(organization_id, branch_id, status, stage_id);

create table if not exists public.crm_activity_logs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  branch_id uuid references public.branches(id) on delete cascade,
  lead_id uuid references public.crm_leads(id) on delete cascade,
  actor_id uuid references public.profiles(id),
  action text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists crm_activity_logs_lead_idx on public.crm_activity_logs(lead_id, created_at desc);
create index if not exists crm_activity_logs_org_idx on public.crm_activity_logs(organization_id, created_at desc);

-- Telesales team roster: who can receive leads, which regions/specialities they
-- cover, and how many open leads they may hold. Drives round-robin and
-- region/speciality distribution.
create table if not exists public.crm_team_members (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  branch_id uuid not null references public.branches(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  regions text[] not null default '{}'::text[],
  specialties text[] not null default '{}'::text[],
  max_open_leads integer not null default 50 check (max_open_leads between 1 and 5000),
  is_available boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (branch_id, user_id)
);
create index if not exists crm_team_members_branch_idx on public.crm_team_members(organization_id, branch_id, is_available);

-- ---------------------------------------------------------------------------
-- Row level security: branch-scoped, and inside a branch a collector sees what
-- they collected while telesales sees what was assigned to them; supervisors,
-- managers and report readers see the whole branch.
-- ---------------------------------------------------------------------------

alter table public.crm_settings enable row level security;
alter table public.crm_lead_sources enable row level security;
alter table public.crm_pipeline_stages enable row level security;
alter table public.crm_loss_reasons enable row level security;
alter table public.crm_interaction_results enable row level security;
alter table public.crm_scoring_rules enable row level security;
alter table public.crm_leads enable row level security;
alter table public.crm_lead_assignments enable row level security;
alter table public.crm_interactions enable row level security;
alter table public.crm_followups enable row level security;
alter table public.crm_opportunities enable row level security;
alter table public.crm_activity_logs enable row level security;

create or replace function private.crm_lead_visible(p_branch_id uuid, p_collected_by uuid, p_assigned_to uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select private.has_permission('crm.view', p_branch_id)
    and (
      private.has_any_permission(array['crm.distribute','crm.reports.view','crm.settings.manage'], p_branch_id)
      or p_collected_by = (select auth.uid())
      or p_assigned_to = (select auth.uid())
    );
$function$;
revoke all on function private.crm_lead_visible(uuid, uuid, uuid) from public, anon;
grant execute on function private.crm_lead_visible(uuid, uuid, uuid) to authenticated;

create or replace function private.crm_lead_child_visible(p_lead_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1 from public.crm_leads l
    where l.id = p_lead_id
      and private.crm_lead_visible(l.branch_id, l.collected_by, l.assigned_to)
  );
$function$;
revoke all on function private.crm_lead_child_visible(uuid) from public, anon;
grant execute on function private.crm_lead_child_visible(uuid) to authenticated;

drop policy if exists crm_leads_select on public.crm_leads;
create policy crm_leads_select on public.crm_leads for select to authenticated
using (private.crm_lead_visible(branch_id, collected_by, assigned_to));

drop policy if exists crm_leads_update on public.crm_leads;
create policy crm_leads_update on public.crm_leads for update to authenticated
using (private.crm_lead_visible(branch_id, collected_by, assigned_to)
       and private.has_any_permission(array['crm.leads.edit','crm.distribute'], branch_id))
with check (private.has_any_permission(array['crm.leads.edit','crm.distribute'], branch_id));

drop policy if exists crm_lead_assignments_select on public.crm_lead_assignments;
create policy crm_lead_assignments_select on public.crm_lead_assignments for select to authenticated
using (private.crm_lead_child_visible(lead_id));

drop policy if exists crm_interactions_select on public.crm_interactions;
create policy crm_interactions_select on public.crm_interactions for select to authenticated
using (private.crm_lead_child_visible(lead_id));

drop policy if exists crm_followups_select on public.crm_followups;
create policy crm_followups_select on public.crm_followups for select to authenticated
using (private.crm_lead_child_visible(lead_id));

drop policy if exists crm_opportunities_select on public.crm_opportunities;
create policy crm_opportunities_select on public.crm_opportunities for select to authenticated
using (private.crm_lead_child_visible(lead_id));

drop policy if exists crm_activity_logs_select on public.crm_activity_logs;
create policy crm_activity_logs_select on public.crm_activity_logs for select to authenticated
using (lead_id is null
       and private.has_permission('crm.settings.manage', branch_id)
       or (lead_id is not null and private.crm_lead_child_visible(lead_id)));

drop policy if exists crm_settings_select on public.crm_settings;
create policy crm_settings_select on public.crm_settings for select to authenticated
using (private.has_org_permission(array['crm.view'], organization_id));

drop policy if exists crm_settings_write on public.crm_settings;
create policy crm_settings_write on public.crm_settings for all to authenticated
using (private.has_org_permission(array['crm.settings.manage'], organization_id))
with check (private.has_org_permission(array['crm.settings.manage'], organization_id));

drop policy if exists crm_lead_sources_select on public.crm_lead_sources;
create policy crm_lead_sources_select on public.crm_lead_sources for select to authenticated
using (private.has_org_permission(array['crm.view'], organization_id));

drop policy if exists crm_lead_sources_write on public.crm_lead_sources;
create policy crm_lead_sources_write on public.crm_lead_sources for all to authenticated
using (private.has_org_permission(array['crm.settings.manage'], organization_id))
with check (private.has_org_permission(array['crm.settings.manage'], organization_id));

drop policy if exists crm_pipeline_stages_select on public.crm_pipeline_stages;
create policy crm_pipeline_stages_select on public.crm_pipeline_stages for select to authenticated
using (private.has_org_permission(array['crm.view'], organization_id));

drop policy if exists crm_pipeline_stages_write on public.crm_pipeline_stages;
create policy crm_pipeline_stages_write on public.crm_pipeline_stages for all to authenticated
using (private.has_org_permission(array['crm.settings.manage'], organization_id))
with check (private.has_org_permission(array['crm.settings.manage'], organization_id));

drop policy if exists crm_loss_reasons_select on public.crm_loss_reasons;
create policy crm_loss_reasons_select on public.crm_loss_reasons for select to authenticated
using (private.has_org_permission(array['crm.view'], organization_id));

drop policy if exists crm_loss_reasons_write on public.crm_loss_reasons;
create policy crm_loss_reasons_write on public.crm_loss_reasons for all to authenticated
using (private.has_org_permission(array['crm.settings.manage'], organization_id))
with check (private.has_org_permission(array['crm.settings.manage'], organization_id));

drop policy if exists crm_interaction_results_select on public.crm_interaction_results;
create policy crm_interaction_results_select on public.crm_interaction_results for select to authenticated
using (private.has_org_permission(array['crm.view'], organization_id));

drop policy if exists crm_interaction_results_write on public.crm_interaction_results;
create policy crm_interaction_results_write on public.crm_interaction_results for all to authenticated
using (private.has_org_permission(array['crm.settings.manage'], organization_id))
with check (private.has_org_permission(array['crm.settings.manage'], organization_id));

drop policy if exists crm_scoring_rules_select on public.crm_scoring_rules;
create policy crm_scoring_rules_select on public.crm_scoring_rules for select to authenticated
using (private.has_org_permission(array['crm.view'], organization_id));

drop policy if exists crm_scoring_rules_write on public.crm_scoring_rules;
create policy crm_scoring_rules_write on public.crm_scoring_rules for all to authenticated
using (private.has_org_permission(array['crm.settings.manage'], organization_id))
with check (private.has_org_permission(array['crm.settings.manage'], organization_id));

revoke all on public.crm_settings from public, anon, authenticated;
revoke all on public.crm_lead_sources from public, anon, authenticated;
revoke all on public.crm_pipeline_stages from public, anon, authenticated;
revoke all on public.crm_loss_reasons from public, anon, authenticated;
revoke all on public.crm_interaction_results from public, anon, authenticated;
revoke all on public.crm_scoring_rules from public, anon, authenticated;
revoke all on public.crm_leads from public, anon, authenticated;
revoke all on public.crm_lead_assignments from public, anon, authenticated;
revoke all on public.crm_interactions from public, anon, authenticated;
revoke all on public.crm_followups from public, anon, authenticated;
revoke all on public.crm_opportunities from public, anon, authenticated;
revoke all on public.crm_activity_logs from public, anon, authenticated;

grant select, insert, update on public.crm_settings to authenticated;
grant select, insert, update, delete on public.crm_lead_sources to authenticated;
grant select, insert, update, delete on public.crm_pipeline_stages to authenticated;
grant select, insert, update, delete on public.crm_loss_reasons to authenticated;
grant select, insert, update, delete on public.crm_interaction_results to authenticated;
grant select, insert, update, delete on public.crm_scoring_rules to authenticated;
grant select on public.crm_leads to authenticated;
grant select on public.crm_lead_assignments to authenticated;
grant select on public.crm_interactions to authenticated;
grant select on public.crm_followups to authenticated;
grant select on public.crm_opportunities to authenticated;
grant select on public.crm_activity_logs to authenticated;

alter table public.crm_team_members enable row level security;

drop policy if exists crm_team_members_select on public.crm_team_members;
create policy crm_team_members_select on public.crm_team_members for select to authenticated
using (private.has_permission('crm.view', branch_id));

drop policy if exists crm_team_members_write on public.crm_team_members;
create policy crm_team_members_write on public.crm_team_members for all to authenticated
using (private.has_any_permission(array['crm.distribute','crm.settings.manage'], branch_id))
with check (private.has_any_permission(array['crm.distribute','crm.settings.manage'], branch_id));

revoke all on public.crm_team_members from public, anon, authenticated;
grant select, insert, update, delete on public.crm_team_members to authenticated;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create or replace function private.crm_norm_phone(p_phone text)
returns text
language sql
immutable
set search_path = ''
as $function$
  select nullif(right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 9), '');
$function$;

create or replace function private.crm_norm_name(p_name text)
returns text
language sql
immutable
set search_path = ''
as $function$
  select nullif(regexp_replace(lower(coalesce(p_name, '')), '[[:space:].,;:_/\\()&+-]+', '', 'g'), '');
$function$;

create or replace function private.crm_ensure_settings(p_organization_id uuid)
returns public.crm_settings
language plpgsql
security definer
set search_path = ''
as $function$
declare v_row public.crm_settings;
begin
  insert into public.crm_settings(organization_id)
  values (p_organization_id)
  on conflict (organization_id) do nothing;
  select * into v_row from public.crm_settings where organization_id = p_organization_id;
  return v_row;
end;
$function$;
revoke all on function private.crm_ensure_settings(uuid) from public, anon;

create or replace function private.crm_next_lead_number(p_organization_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare v_seq integer;
begin
  perform private.crm_ensure_settings(p_organization_id);
  update public.crm_settings
     set lead_sequence = lead_sequence + 1,
         updated_at = now()
   where organization_id = p_organization_id
  returning lead_sequence into v_seq;
  return 'CRM-' || lpad(v_seq::text, 5, '0');
end;
$function$;
revoke all on function private.crm_next_lead_number(uuid) from public, anon;

create or replace function private.crm_score_band(p_organization_id uuid, p_score numeric)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare v public.crm_settings;
begin
  v := private.crm_ensure_settings(p_organization_id);
  if coalesce(p_score, 0) >= v.hot_threshold then return 'hot'; end if;
  if coalesce(p_score, 0) >= v.warm_threshold then return 'warm'; end if;
  return 'cold';
end;
$function$;
revoke all on function private.crm_score_band(uuid, numeric) from public, anon;

create or replace function private.crm_user_receives_leads(p_user_id uuid, p_branch_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (select 1 from public.profiles p where p.id = p_user_id and p.is_active)
     and exists (select 1 from public.user_branch_access a where a.user_id = p_user_id and a.branch_id = p_branch_id)
     and exists (
       select 1
       from public.user_roles ur
       join public.role_permissions rp on rp.role_id = ur.role_id
       join public.permissions pe on pe.id = rp.permission_id
       where ur.user_id = p_user_id and pe.code = 'crm.view'
     );
$function$;
revoke all on function private.crm_user_receives_leads(uuid, uuid) from public, anon;
grant execute on function private.crm_user_receives_leads(uuid, uuid) to authenticated;

create or replace function private.crm_log_activity(
  p_organization_id uuid, p_branch_id uuid, p_lead_id uuid, p_action text, p_details jsonb default '{}'::jsonb)
returns void
language sql
security definer
set search_path = ''
as $function$
  insert into public.crm_activity_logs(organization_id, branch_id, lead_id, actor_id, action, details)
  values (p_organization_id, p_branch_id, p_lead_id, (select auth.uid()), p_action, coalesce(p_details, '{}'::jsonb));
$function$;
revoke all on function private.crm_log_activity(uuid, uuid, uuid, text, jsonb) from public, anon;

-- Automatic quality score: every active rule whose code matches a known signal
-- contributes its weight; the band comes from the organization thresholds.
create or replace function private.crm_recompute_score_impl(p_lead_id uuid)
returns numeric
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_lead public.crm_leads;
  v_score numeric := 0;
  v_band text;
  v_best_group text;
begin
  select * into v_lead from public.crm_leads where id = p_lead_id for update;
  if not found then raise exception 'Lead not found' using errcode = 'P0002'; end if;

  select i.outcome_group into v_best_group
    from public.crm_interactions i
   where i.lead_id = p_lead_id
     and i.outcome_group in ('interested','quotation','negotiation','won')
   order by case i.outcome_group when 'won' then 4 when 'negotiation' then 3 when 'quotation' then 2 else 1 end desc,
            i.occurred_at desc
   limit 1;

  select coalesce(sum(r.weight), 0) into v_score
    from public.crm_scoring_rules r
   where r.organization_id = v_lead.organization_id
     and r.is_active
     and case r.code
       when 'has_phone' then coalesce(v_lead.phone, v_lead.phone_alt) is not null
       when 'has_email' then v_lead.email is not null
       when 'has_company' then v_lead.company_name is not null
       when 'has_source' then v_lead.source_id is not null
       when 'has_interest' then v_lead.interested_products is not null
       when 'has_budget' then coalesce(v_lead.expected_value, 0) > 0
       when 'large_business' then v_lead.business_size in ('large','enterprise')
       when 'responded' then v_lead.contact_attempts > 0
       when 'interested' then v_best_group is not null
       when 'requested_quote' then v_best_group in ('quotation','negotiation','won')
       when 'negotiation' then v_best_group in ('negotiation','won')
       else false
     end;

  v_score := greatest(0, least(100, v_score));
  v_band := private.crm_score_band(v_lead.organization_id, v_score);

  update public.crm_leads
     set score = v_score,
         score_band = v_band,
         updated_at = now()
   where id = p_lead_id;

  return v_score;
end;
$function$;
revoke all on function private.crm_recompute_score_impl(uuid) from public, anon;

-- ---------------------------------------------------------------------------
-- Duplicate detection
-- ---------------------------------------------------------------------------

create or replace function private.crm_find_duplicates_impl(
  p_organization_id uuid, p_full_name text, p_company_name text, p_phone text, p_email text,
  p_exclude_lead_id uuid default null)
returns table (
  lead_id uuid, lead_number text, full_name text, company_name text, phone text, email text,
  status text, assigned_to_name text, created_at timestamptz, match_score integer, matched_fields text)
language sql
stable
security definer
set search_path = ''
as $function$
  with input as (
    select private.crm_norm_phone(p_phone) as phone_key,
           nullif(lower(trim(coalesce(p_email, ''))), '') as email_key,
           private.crm_norm_name(p_company_name) as company_key,
           private.crm_norm_name(p_full_name) as name_key
  )
  select l.id, l.lead_number, l.full_name, l.company_name, l.phone, l.email, l.status,
         pr.display_name,
         l.created_at,
         least(100, (case when i.phone_key is not null and private.crm_norm_phone(l.phone) = i.phone_key then 100 else 0 end
          + case when i.phone_key is not null and private.crm_norm_phone(l.phone_alt) = i.phone_key then 90 else 0 end
          + case when i.email_key is not null and lower(trim(coalesce(l.email, ''))) = i.email_key then 100 else 0 end
          + case when i.company_key is not null and private.crm_norm_name(l.company_name) = i.company_key then 60 else 0 end
          + case when i.name_key is not null and private.crm_norm_name(l.full_name) = i.name_key then 50 else 0 end
         ))::integer as score,
         concat_ws(' · ',
           case when i.phone_key is not null and (private.crm_norm_phone(l.phone) = i.phone_key or private.crm_norm_phone(l.phone_alt) = i.phone_key) then 'phone' end,
           case when i.email_key is not null and lower(trim(coalesce(l.email, ''))) = i.email_key then 'email' end,
           case when i.company_key is not null and private.crm_norm_name(l.company_name) = i.company_key then 'company' end,
           case when i.name_key is not null and private.crm_norm_name(l.full_name) = i.name_key then 'name' end
         ) as matched
    from public.crm_leads l
    cross join input i
    left join public.profiles pr on pr.id = l.assigned_to
   where l.organization_id = p_organization_id
     and (p_exclude_lead_id is null or l.id <> p_exclude_lead_id)
     and l.status <> 'archived'
     and (
       (i.phone_key is not null and (private.crm_norm_phone(l.phone) = i.phone_key or private.crm_norm_phone(l.phone_alt) = i.phone_key))
       or (i.email_key is not null and lower(trim(coalesce(l.email, ''))) = i.email_key)
       or (i.company_key is not null and private.crm_norm_name(l.company_name) = i.company_key)
       or (i.name_key is not null and private.crm_norm_name(l.full_name) = i.name_key)
     )
   order by score desc, l.created_at desc
   limit 20;
$function$;
revoke all on function private.crm_find_duplicates_impl(uuid, text, text, text, text, uuid) from public, anon;

create or replace function public.crm_check_lead_duplicate(
  p_organization_id uuid, p_full_name text, p_company_name text, p_phone text, p_email text,
  p_exclude_lead_id uuid default null)
returns table (
  lead_id uuid, lead_number text, full_name text, company_name text, phone text, email text,
  status text, assigned_to_name text, created_at timestamptz, match_score integer, matched_fields text)
language sql
stable
set search_path = 'public', 'private', 'pg_temp'
as $function$
  select * from private.crm_find_duplicates_impl($1, $2, $3, $4, $5, $6);
$function$;
revoke all on function public.crm_check_lead_duplicate(uuid, text, text, text, text, uuid) from public, anon;
grant execute on function public.crm_check_lead_duplicate(uuid, text, text, text, text, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Lead create / update
-- ---------------------------------------------------------------------------

create or replace function private.crm_create_lead_impl(
  p_organization_id uuid, p_branch_id uuid,
  p_full_name text, p_company_name text, p_phone text, p_phone_alt text, p_email text,
  p_governorate text, p_city text, p_address text, p_business_activity text, p_activity_type text,
  p_industry text, p_interested_products text, p_business_size text, p_contact_person text,
  p_contact_position text, p_social_url text, p_website text, p_source_id uuid, p_source_url text,
  p_collected_at date, p_notes text, p_priority text, p_expected_value numeric, p_force boolean default false)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_id uuid;
  v_number text;
  v_stage uuid;
  v_dupes text;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if not exists (select 1 from public.branches b where b.id = p_branch_id and b.organization_id = p_organization_id) then
    raise exception 'Branch does not belong to the organization' using errcode = '22023';
  end if;
  if not private.has_permission('crm.leads.create', p_branch_id) then
    raise exception 'Lead collection permission required' using errcode = '42501';
  end if;
  if nullif(trim(coalesce(p_full_name, '')), '') is null then
    raise exception 'Lead name is required' using errcode = '22023';
  end if;
  if nullif(trim(coalesce(p_phone, '')), '') is null and nullif(trim(coalesce(p_email, '')), '') is null then
    raise exception 'A phone number or an email address is required' using errcode = '22023';
  end if;
  if p_source_id is not null and not exists (
       select 1 from public.crm_lead_sources s where s.id = p_source_id and s.organization_id = p_organization_id) then
    raise exception 'Lead source does not belong to the organization' using errcode = '22023';
  end if;
  if coalesce(p_priority, 'normal') not in ('low','normal','high','urgent') then
    raise exception 'Invalid priority' using errcode = '22023';
  end if;

  if not coalesce(p_force, false) then
    select string_agg(d.lead_number, ', ') into v_dupes
      from private.crm_find_duplicates_impl(p_organization_id, p_full_name, p_company_name, p_phone, p_email, null) d
     where d.match_score >= 60;
    if v_dupes is not null then
      raise exception 'DUPLICATE:%', v_dupes using errcode = '23505';
    end if;
  end if;

  v_number := private.crm_next_lead_number(p_organization_id);
  select s.id into v_stage
    from public.crm_pipeline_stages s
   where s.organization_id = p_organization_id and s.is_active
   order by s.sort_order, s.created_at
   limit 1;

  insert into public.crm_leads(
    organization_id, branch_id, lead_number, full_name, company_name, phone, phone_alt, email,
    governorate, city, address, business_activity, activity_type, industry, interested_products,
    business_size, contact_person, contact_position, social_url, website, source_id, source_url,
    collected_by, collected_at, notes, status, stage_id, priority, expected_value, created_by)
  values (
    p_organization_id, p_branch_id, v_number, trim(p_full_name), nullif(trim(coalesce(p_company_name, '')), ''),
    nullif(trim(coalesce(p_phone, '')), ''), nullif(trim(coalesce(p_phone_alt, '')), ''),
    nullif(lower(trim(coalesce(p_email, ''))), ''), nullif(trim(coalesce(p_governorate, '')), ''),
    nullif(trim(coalesce(p_city, '')), ''), nullif(trim(coalesce(p_address, '')), ''),
    nullif(trim(coalesce(p_business_activity, '')), ''), nullif(trim(coalesce(p_activity_type, '')), ''),
    nullif(trim(coalesce(p_industry, '')), ''), nullif(trim(coalesce(p_interested_products, '')), ''),
    nullif(trim(coalesce(p_business_size, '')), ''), nullif(trim(coalesce(p_contact_person, '')), ''),
    nullif(trim(coalesce(p_contact_position, '')), ''), nullif(trim(coalesce(p_social_url, '')), ''),
    nullif(trim(coalesce(p_website, '')), ''), p_source_id, nullif(trim(coalesce(p_source_url, '')), ''),
    (select auth.uid()), coalesce(p_collected_at, current_date), nullif(trim(coalesce(p_notes, '')), ''),
    'new', v_stage, coalesce(p_priority, 'normal'), greatest(0, coalesce(p_expected_value, 0)), (select auth.uid()))
  returning id into v_id;

  perform private.crm_recompute_score_impl(v_id);
  perform private.crm_log_activity(p_organization_id, p_branch_id, v_id, 'crm.lead.created',
    jsonb_build_object('lead_number', v_number, 'source_id', p_source_id, 'forced', coalesce(p_force, false)));
  insert into public.audit_log(organization_id, branch_id, actor_id, action, entity_type, entity_id, after_data)
  values (p_organization_id, p_branch_id, (select auth.uid()), 'crm.lead.created', 'crm_leads', v_id,
          jsonb_build_object('lead_number', v_number, 'full_name', p_full_name, 'phone', p_phone));
  return v_id;
end;
$function$;
revoke all on function private.crm_create_lead_impl(uuid, uuid, text, text, text, text, text, text, text, text, text, text, text, text, text, text, text, text, text, uuid, text, date, text, text, numeric, boolean) from public, anon;

create or replace function public.crm_create_lead(
  p_organization_id uuid, p_branch_id uuid,
  p_full_name text, p_company_name text default null, p_phone text default null, p_phone_alt text default null,
  p_email text default null, p_governorate text default null, p_city text default null, p_address text default null,
  p_business_activity text default null, p_activity_type text default null, p_industry text default null,
  p_interested_products text default null, p_business_size text default null, p_contact_person text default null,
  p_contact_position text default null, p_social_url text default null, p_website text default null,
  p_source_id uuid default null, p_source_url text default null, p_collected_at date default null,
  p_notes text default null, p_priority text default 'normal', p_expected_value numeric default 0,
  p_force boolean default false)
returns uuid
language sql
set search_path = 'public', 'private', 'pg_temp'
as $function$
  select private.crm_create_lead_impl($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26);
$function$;
revoke all on function public.crm_create_lead(uuid, uuid, text, text, text, text, text, text, text, text, text, text, text, text, text, text, text, text, text, uuid, text, date, text, text, numeric, boolean) from public, anon;
grant execute on function public.crm_create_lead(uuid, uuid, text, text, text, text, text, text, text, text, text, text, text, text, text, text, text, text, text, uuid, text, date, text, text, numeric, boolean) to authenticated;

create or replace function private.crm_update_lead_impl(
  p_lead_id uuid,
  p_full_name text, p_company_name text, p_phone text, p_phone_alt text, p_email text,
  p_governorate text, p_city text, p_address text, p_business_activity text, p_activity_type text,
  p_industry text, p_interested_products text, p_business_size text, p_contact_person text,
  p_contact_position text, p_social_url text, p_website text, p_source_id uuid, p_source_url text,
  p_collected_at date, p_notes text, p_priority text, p_expected_value numeric, p_competitor text)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare v_lead public.crm_leads;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  select * into v_lead from public.crm_leads where id = p_lead_id for update;
  if not found then raise exception 'Lead not found' using errcode = 'P0002'; end if;
  if not private.crm_lead_visible(v_lead.branch_id, v_lead.collected_by, v_lead.assigned_to) then
    raise exception 'Lead is not visible to this user' using errcode = '42501';
  end if;
  if not private.has_any_permission(array['crm.leads.edit','crm.distribute'], v_lead.branch_id) then
    raise exception 'Lead edit permission required' using errcode = '42501';
  end if;
  if v_lead.converted_party_id is not null then
    raise exception 'A converted lead keeps its collected data as the customer record' using errcode = '22023';
  end if;
  if nullif(trim(coalesce(p_full_name, '')), '') is null then
    raise exception 'Lead name is required' using errcode = '22023';
  end if;
  if p_source_id is not null and not exists (
       select 1 from public.crm_lead_sources s where s.id = p_source_id and s.organization_id = v_lead.organization_id) then
    raise exception 'Lead source does not belong to the organization' using errcode = '22023';
  end if;

  update public.crm_leads set
    full_name = trim(p_full_name),
    company_name = nullif(trim(coalesce(p_company_name, '')), ''),
    phone = nullif(trim(coalesce(p_phone, '')), ''),
    phone_alt = nullif(trim(coalesce(p_phone_alt, '')), ''),
    email = nullif(lower(trim(coalesce(p_email, ''))), ''),
    governorate = nullif(trim(coalesce(p_governorate, '')), ''),
    city = nullif(trim(coalesce(p_city, '')), ''),
    address = nullif(trim(coalesce(p_address, '')), ''),
    business_activity = nullif(trim(coalesce(p_business_activity, '')), ''),
    activity_type = nullif(trim(coalesce(p_activity_type, '')), ''),
    industry = nullif(trim(coalesce(p_industry, '')), ''),
    interested_products = nullif(trim(coalesce(p_interested_products, '')), ''),
    business_size = nullif(trim(coalesce(p_business_size, '')), ''),
    contact_person = nullif(trim(coalesce(p_contact_person, '')), ''),
    contact_position = nullif(trim(coalesce(p_contact_position, '')), ''),
    social_url = nullif(trim(coalesce(p_social_url, '')), ''),
    website = nullif(trim(coalesce(p_website, '')), ''),
    source_id = p_source_id,
    source_url = nullif(trim(coalesce(p_source_url, '')), ''),
    collected_at = coalesce(p_collected_at, collected_at),
    notes = nullif(trim(coalesce(p_notes, '')), ''),
    priority = case when coalesce(p_priority, 'normal') in ('low','normal','high','urgent') then p_priority else priority end,
    expected_value = greatest(0, coalesce(p_expected_value, expected_value)),
    competitor = nullif(trim(coalesce(p_competitor, '')), ''),
    updated_at = now()
  where id = p_lead_id;

  perform private.crm_recompute_score_impl(p_lead_id);
  perform private.crm_log_activity(v_lead.organization_id, v_lead.branch_id, p_lead_id, 'crm.lead.updated',
    jsonb_build_object('full_name', p_full_name, 'phone', p_phone));
end;
$function$;
revoke all on function private.crm_update_lead_impl(uuid, text, text, text, text, text, text, text, text, text, text, text, text, text, text, text, text, text, uuid, text, date, text, text, numeric, text) from public, anon;

create or replace function public.crm_update_lead(
  p_lead_id uuid,
  p_full_name text, p_company_name text default null, p_phone text default null, p_phone_alt text default null,
  p_email text default null, p_governorate text default null, p_city text default null, p_address text default null,
  p_business_activity text default null, p_activity_type text default null, p_industry text default null,
  p_interested_products text default null, p_business_size text default null, p_contact_person text default null,
  p_contact_position text default null, p_social_url text default null, p_website text default null,
  p_source_id uuid default null, p_source_url text default null, p_collected_at date default null,
  p_notes text default null, p_priority text default 'normal', p_expected_value numeric default 0,
  p_competitor text default null)
returns void
language sql
set search_path = 'public', 'private', 'pg_temp'
as $function$
  select private.crm_update_lead_impl($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25);
$function$;
revoke all on function public.crm_update_lead(uuid, text, text, text, text, text, text, text, text, text, text, text, text, text, text, text, text, text, uuid, text, date, text, text, numeric, text) from public, anon;
grant execute on function public.crm_update_lead(uuid, text, text, text, text, text, text, text, text, text, text, text, text, text, text, text, text, text, uuid, text, date, text, text, numeric, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Distribution
-- ---------------------------------------------------------------------------

create or replace function private.crm_assign_lead_impl(
  p_lead_id uuid, p_user_id uuid, p_method text default 'manual', p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare v_lead public.crm_leads;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  select * into v_lead from public.crm_leads where id = p_lead_id for update;
  if not found then raise exception 'Lead not found' using errcode = 'P0002'; end if;
  if not private.has_permission('crm.distribute', v_lead.branch_id) then
    raise exception 'Lead distribution permission required' using errcode = '42501';
  end if;
  if v_lead.converted_party_id is not null or v_lead.status in ('won','lost','archived') then
    raise exception 'Closed or converted leads cannot be reassigned' using errcode = '22023';
  end if;
  if not private.crm_user_receives_leads(p_user_id, v_lead.branch_id) then
    raise exception 'The selected employee has no CRM access on this branch' using errcode = '22023';
  end if;
  if v_lead.assigned_to = p_user_id then
    raise exception 'The lead is already assigned to this employee' using errcode = '22023';
  end if;

  update public.crm_leads
     set assigned_to = p_user_id,
         assigned_at = now(),
         status = case when status = 'new' then 'assigned' else status end,
         updated_at = now()
   where id = p_lead_id;

  insert into public.crm_lead_assignments(lead_id, organization_id, branch_id, assigned_to, assigned_by, method, note)
  values (p_lead_id, v_lead.organization_id, v_lead.branch_id, p_user_id, (select auth.uid()),
          case when coalesce(p_method, 'manual') in ('manual','round_robin','region','specialty','workload','auto') then p_method else 'manual' end,
          nullif(trim(coalesce(p_note, '')), ''));

  perform private.crm_log_activity(v_lead.organization_id, v_lead.branch_id, p_lead_id, 'crm.lead.assigned',
    jsonb_build_object('assigned_to', p_user_id, 'previous_assignee', v_lead.assigned_to, 'method', p_method));
  insert into public.audit_log(organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data)
  values (v_lead.organization_id, v_lead.branch_id, (select auth.uid()), 'crm.lead.assigned', 'crm_leads', p_lead_id,
          jsonb_build_object('assigned_to', v_lead.assigned_to), jsonb_build_object('assigned_to', p_user_id, 'method', p_method));
end;
$function$;
revoke all on function private.crm_assign_lead_impl(uuid, uuid, text, text) from public, anon;

create or replace function public.crm_assign_lead(
  p_lead_id uuid, p_user_id uuid, p_method text default 'manual', p_note text default null)
returns void
language sql
set search_path = 'public', 'private', 'pg_temp'
as $function$
  select private.crm_assign_lead_impl($1, $2, $3, $4);
$function$;
revoke all on function public.crm_assign_lead(uuid, uuid, text, text) from public, anon;
grant execute on function public.crm_assign_lead(uuid, uuid, text, text) to authenticated;

create or replace function private.crm_pick_assignee(p_lead public.crm_leads, p_strategy text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare v_user uuid;
begin
  if coalesce(p_strategy, '') in ('region','specialty') then
    select m.user_id
      into v_user
      from public.crm_team_members m
      join public.profiles pr on pr.id = m.user_id and pr.is_active
      join lateral (
        select count(*) as open_count
          from public.crm_leads l
         where l.assigned_to = m.user_id
           and l.status not in ('won','lost','archived','duplicate')) c on true
     where m.branch_id = p_lead.branch_id
       and m.organization_id = p_lead.organization_id
       and m.is_available
       and c.open_count < m.max_open_leads
       and (
         (p_strategy = 'region'
           and coalesce(p_lead.governorate, '') <> ''
           and exists (select 1 from unnest(m.regions) r
                        where lower(trim(r)) = lower(trim(p_lead.governorate))))
         or (p_strategy = 'specialty'
           and exists (select 1 from unnest(m.specialties) sp
                        where lower(trim(sp)) in (
                          lower(trim(coalesce(p_lead.industry, ''))),
                          lower(trim(coalesce(p_lead.activity_type, ''))))))
       )
     order by c.open_count asc,
              (select max(a.created_at) from public.crm_lead_assignments a where a.assigned_to = m.user_id) asc nulls first,
              m.user_id
     limit 1;
    if v_user is not null then return v_user; end if;
  end if;

  select m.user_id
    into v_user
    from public.crm_team_members m
    join public.profiles pr on pr.id = m.user_id and pr.is_active
    join lateral (
      select count(*) as open_count
        from public.crm_leads l
       where l.assigned_to = m.user_id
         and l.status not in ('won','lost','archived','duplicate')) c on true
   where m.branch_id = p_lead.branch_id
     and m.organization_id = p_lead.organization_id
     and m.is_available
     and c.open_count < m.max_open_leads
   order by c.open_count asc,
            (select max(a.created_at) from public.crm_lead_assignments a where a.assigned_to = m.user_id) asc nulls first,
            m.user_id
   limit 1;
  return v_user;
end;
$function$;
revoke all on function private.crm_pick_assignee(public.crm_leads, text) from public, anon;

create or replace function private.crm_auto_assign_leads_impl(
  p_lead_ids uuid[], p_strategy text default 'round_robin', p_branch_id uuid default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_id uuid;
  v_lead public.crm_leads;
  v_user uuid;
  v_count integer := 0;
  v_strategy text := case when coalesce(p_strategy, 'round_robin') in ('round_robin','region','specialty','workload') then p_strategy else 'round_robin' end;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_lead_ids is null or array_length(p_lead_ids, 1) is null then return 0; end if;
  if p_branch_id is not null and not private.has_permission('crm.distribute', p_branch_id) then
    raise exception 'Lead distribution permission required' using errcode = '42501';
  end if;

  foreach v_id in array p_lead_ids loop
    select * into v_lead from public.crm_leads where id = v_id for update;
    continue when not found;
    if p_branch_id is not null and v_lead.branch_id <> p_branch_id then continue; end if;
    if not private.has_permission('crm.distribute', v_lead.branch_id) then
      raise exception 'Lead distribution permission required' using errcode = '42501';
    end if;
    if v_lead.converted_party_id is not null or v_lead.status in ('won','lost','archived','duplicate') then continue; end if;
    v_user := private.crm_pick_assignee(v_lead, v_strategy);
    continue when v_user is null;
    continue when v_lead.assigned_to = v_user;

    update public.crm_leads
       set assigned_to = v_user,
           assigned_at = now(),
           status = case when status = 'new' then 'assigned' else status end,
           updated_at = now()
     where id = v_id;
    insert into public.crm_lead_assignments(lead_id, organization_id, branch_id, assigned_to, assigned_by, method, note)
    values (v_id, v_lead.organization_id, v_lead.branch_id, v_user, (select auth.uid()), v_strategy,
            'Auto distribution');
    perform private.crm_log_activity(v_lead.organization_id, v_lead.branch_id, v_id, 'crm.lead.assigned',
      jsonb_build_object('assigned_to', v_user, 'previous_assignee', v_lead.assigned_to, 'method', v_strategy, 'auto', true));
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$function$;
revoke all on function private.crm_auto_assign_leads_impl(uuid[], text, uuid) from public, anon;

create or replace function public.crm_auto_assign_leads(
  p_lead_ids uuid[], p_strategy text default 'round_robin', p_branch_id uuid default null)
returns integer
language sql
set search_path = 'public', 'private', 'pg_temp'
as $function$
  select private.crm_auto_assign_leads_impl($1, $2, $3);
$function$;
revoke all on function public.crm_auto_assign_leads(uuid[], text, uuid) from public, anon;
grant execute on function public.crm_auto_assign_leads(uuid[], text, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Interactions (the immutable contact history) and follow-ups
-- ---------------------------------------------------------------------------

create or replace function private.crm_log_interaction_impl(
  p_lead_id uuid, p_interaction_type text, p_result_id uuid, p_occurred_at timestamptz,
  p_duration_minutes integer, p_feedback text, p_customer_response text, p_interested_products text,
  p_needs text, p_budget numeric, p_objections text, p_next_step text, p_next_follow_up_at timestamptz,
  p_loss_reason_id uuid, p_create_followup boolean default true)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_lead public.crm_leads;
  v_result public.crm_interaction_results;
  v_id uuid;
  v_type text := case when coalesce(p_interaction_type, 'call') in ('call','whatsapp','email','meeting','visit','other')
                      then p_interaction_type else 'call' end;
  v_next timestamptz := coalesce(p_next_follow_up_at, null);
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  select * into v_lead from public.crm_leads where id = p_lead_id for update;
  if not found then raise exception 'Lead not found' using errcode = 'P0002'; end if;
  if not private.crm_lead_visible(v_lead.branch_id, v_lead.collected_by, v_lead.assigned_to) then
    raise exception 'Lead is not visible to this user' using errcode = '42501';
  end if;
  if not private.has_any_permission(array['crm.interact','crm.distribute'], v_lead.branch_id) then
    raise exception 'Telesales permission required' using errcode = '42501';
  end if;
  if v_lead.converted_party_id is not null then
    raise exception 'This lead is already a customer; log follow-ups on the customer record' using errcode = '22023';
  end if;

  if p_result_id is not null then
    select * into v_result from public.crm_interaction_results
     where id = p_result_id and organization_id = v_lead.organization_id;
    if not found then raise exception 'Interaction result does not belong to the organization' using errcode = '22023'; end if;
  end if;
  if v_result.outcome_group = 'lost' and p_loss_reason_id is null then
    raise exception 'A loss reason is required when the lead is lost' using errcode = '22023';
  end if;

  insert into public.crm_interactions(
    lead_id, organization_id, branch_id, interaction_type, result_id, result_code, outcome_group,
    occurred_at, duration_minutes, feedback, customer_response, interested_products, needs, budget,
    objections, next_step, next_follow_up_at, loss_reason_id, created_by)
  values (
    p_lead_id, v_lead.organization_id, v_lead.branch_id, v_type, p_result_id, v_result.code, v_result.outcome_group,
    coalesce(p_occurred_at, now()), p_duration_minutes, nullif(trim(coalesce(p_feedback, '')), ''),
    nullif(trim(coalesce(p_customer_response, '')), ''), nullif(trim(coalesce(p_interested_products, '')), ''),
    nullif(trim(coalesce(p_needs, '')), ''), case when p_budget is null then null else greatest(0, p_budget) end,
    nullif(trim(coalesce(p_objections, '')), ''), nullif(trim(coalesce(p_next_step, '')), ''),
    v_next, p_loss_reason_id, (select auth.uid()))
  returning id into v_id;

  update public.crm_leads
     set last_contact_at = coalesce(p_occurred_at, now()),
         contact_attempts = contact_attempts + 1,
         next_follow_up_at = coalesce(v_next, next_follow_up_at),
         status = case
           when v_result.outcome_group = 'won' then 'won'
           when v_result.outcome_group = 'lost' then 'lost'
           when status in ('new','assigned') then 'contacted'
           else status end,
         won_at = case when v_result.outcome_group = 'won' then coalesce(won_at, now()) else won_at end,
         lost_at = case when v_result.outcome_group = 'lost' then coalesce(lost_at, now()) else lost_at end,
         loss_reason_id = coalesce(p_loss_reason_id, loss_reason_id),
         updated_at = now()
   where id = p_lead_id;

  if coalesce(p_create_followup, true) and v_next is not null and v_result.outcome_group not in ('won','lost') then
    insert into public.crm_followups(lead_id, organization_id, branch_id, assigned_to, title, notes, due_at,
                                     priority, interaction_id, created_by)
    values (p_lead_id, v_lead.organization_id, v_lead.branch_id,
            coalesce(v_lead.assigned_to, (select auth.uid())),
            coalesce(nullif(trim(coalesce(p_next_step, '')), ''), 'متابعة العميل المحتمل'),
            nullif(trim(coalesce(p_feedback, '')), ''), v_next,
            case when v_lead.priority in ('high','urgent') then v_lead.priority else 'normal' end,
            v_id, (select auth.uid()));
  end if;

  if v_result.outcome_group = 'won' then
    update public.crm_opportunities
       set status = 'won', closed_at = now(), updated_at = now()
     where lead_id = p_lead_id and status = 'open';
  elsif v_result.outcome_group = 'lost' then
    update public.crm_opportunities
       set status = 'lost', closed_at = now(), loss_reason_id = coalesce(p_loss_reason_id, loss_reason_id), updated_at = now()
     where lead_id = p_lead_id and status = 'open';
  end if;

  perform private.crm_recompute_score_impl(p_lead_id);
  perform private.crm_log_activity(v_lead.organization_id, v_lead.branch_id, p_lead_id, 'crm.interaction.logged',
    jsonb_build_object('interaction_id', v_id, 'type', v_type, 'result', v_result.code,
                       'outcome_group', v_result.outcome_group, 'next_follow_up_at', v_next));
  return v_id;
end;
$function$;
revoke all on function private.crm_log_interaction_impl(uuid, text, uuid, timestamptz, integer, text, text, text, text, numeric, text, text, timestamptz, uuid, boolean) from public, anon;

create or replace function public.crm_log_interaction(
  p_lead_id uuid, p_interaction_type text default 'call', p_result_id uuid default null,
  p_occurred_at timestamptz default null, p_duration_minutes integer default null,
  p_feedback text default null, p_customer_response text default null, p_interested_products text default null,
  p_needs text default null, p_budget numeric default null, p_objections text default null,
  p_next_step text default null, p_next_follow_up_at timestamptz default null,
  p_loss_reason_id uuid default null, p_create_followup boolean default true)
returns uuid
language sql
set search_path = 'public', 'private', 'pg_temp'
as $function$
  select private.crm_log_interaction_impl($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15);
$function$;
revoke all on function public.crm_log_interaction(uuid, text, uuid, timestamptz, integer, text, text, text, text, numeric, text, text, timestamptz, uuid, boolean) from public, anon;
grant execute on function public.crm_log_interaction(uuid, text, uuid, timestamptz, integer, text, text, text, text, numeric, text, text, timestamptz, uuid, boolean) to authenticated;

create or replace function private.crm_create_followup_impl(
  p_lead_id uuid, p_due_at timestamptz, p_title text, p_notes text, p_priority text default 'normal',
  p_assigned_to uuid default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare v_lead public.crm_leads; v_id uuid; v_owner uuid;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  select * into v_lead from public.crm_leads where id = p_lead_id for update;
  if not found then raise exception 'Lead not found' using errcode = 'P0002'; end if;
  if not private.crm_lead_visible(v_lead.branch_id, v_lead.collected_by, v_lead.assigned_to) then
    raise exception 'Lead is not visible to this user' using errcode = '42501';
  end if;
  if not private.has_any_permission(array['crm.interact','crm.distribute'], v_lead.branch_id) then
    raise exception 'Telesales permission required' using errcode = '42501';
  end if;
  if p_due_at is null then raise exception 'A due date is required' using errcode = '22023'; end if;
  v_owner := coalesce(p_assigned_to, v_lead.assigned_to, (select auth.uid()));
  if not private.crm_user_receives_leads(v_owner, v_lead.branch_id) then
    raise exception 'The selected employee has no CRM access on this branch' using errcode = '22023';
  end if;

  insert into public.crm_followups(lead_id, organization_id, branch_id, assigned_to, title, notes, due_at, priority, created_by)
  values (p_lead_id, v_lead.organization_id, v_lead.branch_id, v_owner,
          coalesce(nullif(trim(coalesce(p_title, '')), ''), 'متابعة العميل المحتمل'),
          nullif(trim(coalesce(p_notes, '')), ''), p_due_at,
          case when coalesce(p_priority, 'normal') in ('low','normal','high','urgent') then p_priority else 'normal' end,
          (select auth.uid()))
  returning id into v_id;

  update public.crm_leads
     set next_follow_up_at = least(coalesce(next_follow_up_at, p_due_at), p_due_at), updated_at = now()
   where id = p_lead_id;

  perform private.crm_log_activity(v_lead.organization_id, v_lead.branch_id, p_lead_id, 'crm.followup.created',
    jsonb_build_object('followup_id', v_id, 'due_at', p_due_at, 'assigned_to', v_owner));
  return v_id;
end;
$function$;
revoke all on function private.crm_create_followup_impl(uuid, timestamptz, text, text, text, uuid) from public, anon;

create or replace function public.crm_create_followup(
  p_lead_id uuid, p_due_at timestamptz, p_title text default null, p_notes text default null,
  p_priority text default 'normal', p_assigned_to uuid default null)
returns uuid
language sql
set search_path = 'public', 'private', 'pg_temp'
as $function$
  select private.crm_create_followup_impl($1,$2,$3,$4,$5,$6);
$function$;
revoke all on function public.crm_create_followup(uuid, timestamptz, text, text, text, uuid) from public, anon;
grant execute on function public.crm_create_followup(uuid, timestamptz, text, text, text, uuid) to authenticated;

create or replace function private.crm_complete_followup_impl(
  p_followup_id uuid, p_outcome text default null, p_cancel boolean default false)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare v_f public.crm_followups;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  select * into v_f from public.crm_followups where id = p_followup_id for update;
  if not found then raise exception 'Follow-up not found' using errcode = 'P0002'; end if;
  if not private.crm_lead_visible(v_f.branch_id, null, v_f.assigned_to) then
    raise exception 'Follow-up is not visible to this user' using errcode = '42501';
  end if;
  if v_f.status <> 'open' then
    raise exception 'Follow-up is already closed' using errcode = '22023';
  end if;
  update public.crm_followups
     set status = case when coalesce(p_cancel, false) then 'cancelled' else 'done' end,
         completed_at = now(),
         completed_by = (select auth.uid()),
         outcome = nullif(trim(coalesce(p_outcome, '')), '')
   where id = p_followup_id;

  update public.crm_leads l
     set next_follow_up_at = (
           select min(f.due_at) from public.crm_followups f
            where f.lead_id = l.id and f.status = 'open'),
         updated_at = now()
   where l.id = v_f.lead_id;

  perform private.crm_log_activity(v_f.organization_id, v_f.branch_id, v_f.lead_id, 'crm.followup.completed',
    jsonb_build_object('followup_id', p_followup_id, 'cancelled', coalesce(p_cancel, false), 'outcome', p_outcome));
end;
$function$;
revoke all on function private.crm_complete_followup_impl(uuid, text, boolean) from public, anon;

create or replace function public.crm_complete_followup(
  p_followup_id uuid, p_outcome text default null, p_cancel boolean default false)
returns void
language sql
set search_path = 'public', 'private', 'pg_temp'
as $function$
  select private.crm_complete_followup_impl($1, $2, $3);
$function$;
revoke all on function public.crm_complete_followup(uuid, text, boolean) from public, anon;
grant execute on function public.crm_complete_followup(uuid, text, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- Pipeline, scoring override, duplicates and conversion to a party
-- ---------------------------------------------------------------------------

create or replace function private.crm_move_lead_stage_impl(
  p_lead_id uuid, p_stage_id uuid, p_note text default null, p_loss_reason_id uuid default null,
  p_expected_value numeric default null)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_lead public.crm_leads;
  v_stage public.crm_pipeline_stages;
  v_status text;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  select * into v_lead from public.crm_leads where id = p_lead_id for update;
  if not found then raise exception 'Lead not found' using errcode = 'P0002'; end if;
  if not private.crm_lead_visible(v_lead.branch_id, v_lead.collected_by, v_lead.assigned_to) then
    raise exception 'Lead is not visible to this user' using errcode = '42501';
  end if;
  if not private.has_any_permission(array['crm.interact','crm.distribute'], v_lead.branch_id) then
    raise exception 'Pipeline permission required' using errcode = '42501';
  end if;
  if v_lead.converted_party_id is not null then
    raise exception 'This lead is already a customer' using errcode = '22023';
  end if;
  select * into v_stage from public.crm_pipeline_stages
   where id = p_stage_id and organization_id = v_lead.organization_id and is_active;
  if not found then raise exception 'Pipeline stage does not belong to the organization' using errcode = '22023'; end if;
  if v_stage.is_lost and p_loss_reason_id is null and v_lead.loss_reason_id is null then
    raise exception 'A loss reason is required when the lead is lost' using errcode = '22023';
  end if;
  if p_loss_reason_id is not null and not exists (
       select 1 from public.crm_loss_reasons r where r.id = p_loss_reason_id and r.organization_id = v_lead.organization_id) then
    raise exception 'Loss reason does not belong to the organization' using errcode = '22023';
  end if;

  v_status := case
    when v_stage.is_won then 'won'
    when v_stage.is_lost then 'lost'
    when v_stage.sort_order >= 7 then 'negotiation'
    when v_stage.sort_order >= 5 then 'qualified'
    when v_stage.sort_order >= 3 then 'contacted'
    when v_lead.assigned_to is not null then 'assigned'
    else 'new' end;

  update public.crm_leads
     set stage_id = p_stage_id,
         status = v_status,
         won_at = case when v_stage.is_won then coalesce(won_at, now()) else won_at end,
         lost_at = case when v_stage.is_lost then coalesce(lost_at, now()) else lost_at end,
         loss_reason_id = coalesce(p_loss_reason_id, loss_reason_id),
         expected_value = case when p_expected_value is null then expected_value else greatest(0, p_expected_value) end,
         updated_at = now()
   where id = p_lead_id;

  update public.crm_opportunities
     set stage_id = p_stage_id,
         expected_value = case when p_expected_value is null then expected_value else greatest(0, p_expected_value) end,
         status = case when v_stage.is_won then 'won' when v_stage.is_lost then 'lost' else 'open' end,
         closed_at = case when v_stage.is_won or v_stage.is_lost then now() else null end,
         loss_reason_id = coalesce(p_loss_reason_id, loss_reason_id),
         updated_at = now()
   where lead_id = p_lead_id and status = 'open';

  if v_stage.is_won or v_stage.is_lost then
    update public.crm_followups set status = 'cancelled', completed_at = now(), completed_by = (select auth.uid())
     where lead_id = p_lead_id and status = 'open';
    update public.crm_leads set next_follow_up_at = null where id = p_lead_id;
  end if;

  perform private.crm_log_activity(v_lead.organization_id, v_lead.branch_id, p_lead_id, 'crm.lead.stage_changed',
    jsonb_build_object('from_stage', v_lead.stage_id, 'to_stage', p_stage_id, 'status', v_status, 'note', p_note));
  insert into public.audit_log(organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data)
  values (v_lead.organization_id, v_lead.branch_id, (select auth.uid()), 'crm.lead.stage_changed', 'crm_leads', p_lead_id,
          jsonb_build_object('stage_id', v_lead.stage_id, 'status', v_lead.status),
          jsonb_build_object('stage_id', p_stage_id, 'status', v_status, 'note', p_note));
end;
$function$;
revoke all on function private.crm_move_lead_stage_impl(uuid, uuid, text, uuid, numeric) from public, anon;

create or replace function public.crm_move_lead_stage(
  p_lead_id uuid, p_stage_id uuid, p_note text default null, p_loss_reason_id uuid default null,
  p_expected_value numeric default null)
returns void
language sql
set search_path = 'public', 'private', 'pg_temp'
as $function$
  select private.crm_move_lead_stage_impl($1, $2, $3, $4, $5);
$function$;
revoke all on function public.crm_move_lead_stage(uuid, uuid, text, uuid, numeric) from public, anon;
grant execute on function public.crm_move_lead_stage(uuid, uuid, text, uuid, numeric) to authenticated;

create or replace function private.crm_set_lead_score_impl(p_lead_id uuid, p_band text, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare v_lead public.crm_leads;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  select * into v_lead from public.crm_leads where id = p_lead_id for update;
  if not found then raise exception 'Lead not found' using errcode = 'P0002'; end if;
  if not private.has_permission('crm.score.override', v_lead.branch_id) then
    raise exception 'Score override permission required' using errcode = '42501';
  end if;
  if coalesce(p_band, '') not in ('hot','warm','cold') then
    raise exception 'Invalid score band' using errcode = '22023';
  end if;
  if nullif(trim(coalesce(p_reason, '')), '') is null then
    raise exception 'A reason is required to override the score' using errcode = '22023';
  end if;
  update public.crm_leads
     set score_override_band = p_band,
         score_override_reason = trim(p_reason),
         score_override_by = (select auth.uid()),
         score_override_at = now(),
         updated_at = now()
   where id = p_lead_id;
  perform private.crm_log_activity(v_lead.organization_id, v_lead.branch_id, p_lead_id, 'crm.lead.score_overridden',
    jsonb_build_object('band', p_band, 'reason', p_reason, 'auto_band', v_lead.score_band));
end;
$function$;
revoke all on function private.crm_set_lead_score_impl(uuid, text, text) from public, anon;

create or replace function public.crm_set_lead_score(p_lead_id uuid, p_band text, p_reason text)
returns void
language sql
set search_path = 'public', 'private', 'pg_temp'
as $function$
  select private.crm_set_lead_score_impl($1, $2, $3);
$function$;
revoke all on function public.crm_set_lead_score(uuid, text, text) from public, anon;
grant execute on function public.crm_set_lead_score(uuid, text, text) to authenticated;

create or replace function private.crm_mark_duplicate_impl(p_lead_id uuid, p_duplicate_of uuid, p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare v_lead public.crm_leads; v_target public.crm_leads;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  select * into v_lead from public.crm_leads where id = p_lead_id for update;
  if not found then raise exception 'Lead not found' using errcode = 'P0002'; end if;
  if not private.has_any_permission(array['crm.distribute','crm.leads.edit'], v_lead.branch_id) then
    raise exception 'Lead edit permission required' using errcode = '42501';
  end if;
  select * into v_target from public.crm_leads
   where id = p_duplicate_of and organization_id = v_lead.organization_id;
  if not found then raise exception 'Duplicate target does not belong to the organization' using errcode = '22023'; end if;
  if p_lead_id = p_duplicate_of then raise exception 'A lead cannot duplicate itself' using errcode = '22023'; end if;

  update public.crm_leads
     set status = 'duplicate', duplicate_of = p_duplicate_of, updated_at = now()
   where id = p_lead_id;
  update public.crm_followups set status = 'cancelled', completed_at = now(), completed_by = (select auth.uid())
   where lead_id = p_lead_id and status = 'open';
  perform private.crm_log_activity(v_lead.organization_id, v_lead.branch_id, p_lead_id, 'crm.lead.marked_duplicate',
    jsonb_build_object('duplicate_of', p_duplicate_of, 'note', p_note));
end;
$function$;
revoke all on function private.crm_mark_duplicate_impl(uuid, uuid, text) from public, anon;

create or replace function public.crm_mark_lead_duplicate(p_lead_id uuid, p_duplicate_of uuid, p_note text default null)
returns void
language sql
set search_path = 'public', 'private', 'pg_temp'
as $function$
  select private.crm_mark_duplicate_impl($1, $2, $3);
$function$;
revoke all on function public.crm_mark_lead_duplicate(uuid, uuid, text) from public, anon;
grant execute on function public.crm_mark_lead_duplicate(uuid, uuid, text) to authenticated;

create or replace function private.crm_convert_lead_to_party_impl(p_lead_id uuid, p_party_kind text default 'customer')
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_lead public.crm_leads;
  v_party public.parties;
  v_existing uuid;
  v_kind text := case when coalesce(p_party_kind, 'customer') in ('customer','supplier','both','subcontractor')
                      then p_party_kind else 'customer' end;
  v_name text;
  v_phone_key text;
  v_created boolean := false;
  v_won_stage uuid;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  select * into v_lead from public.crm_leads where id = p_lead_id for update;
  if not found then raise exception 'Lead not found' using errcode = 'P0002'; end if;
  if not private.crm_lead_visible(v_lead.branch_id, v_lead.collected_by, v_lead.assigned_to) then
    raise exception 'Lead is not visible to this user' using errcode = '42501';
  end if;
  if not private.has_permission('crm.convert', v_lead.branch_id) then
    raise exception 'Lead conversion permission required' using errcode = '42501';
  end if;
  if v_lead.converted_party_id is not null then
    raise exception 'This lead was already converted' using errcode = '22023';
  end if;
  if nullif(trim(coalesce(v_lead.phone, v_lead.phone_alt, '')), '') is null and nullif(trim(coalesce(v_lead.email, '')), '') is null then
    raise exception 'A phone number or an email address is required to create a customer' using errcode = '22023';
  end if;

  v_phone_key := private.crm_norm_phone(coalesce(v_lead.phone, v_lead.phone_alt));

  select p.id into v_existing
    from public.parties p
   where p.organization_id = v_lead.organization_id
     and (
       (v_phone_key is not null and (
          private.crm_norm_phone(p.phone) = v_phone_key
          or exists (select 1 from unnest(coalesce(p.phones, array[]::text[])) ph where private.crm_norm_phone(ph) = v_phone_key)))
       or (v_lead.email is not null and lower(trim(coalesce(p.email, ''))) = lower(trim(v_lead.email)))
     )
   order by p.created_at
   limit 1;

  if v_existing is not null then
    select * into v_party from public.parties where id = v_existing;
  else
    v_name := nullif(trim(coalesce(v_lead.company_name, '')), '');
    if v_name is null then v_name := trim(v_lead.full_name); end if;
    insert into public.parties(organization_id, name_ar, name_en, party_kind, phone, phones, email, address, credit_limit)
    values (
      v_lead.organization_id,
      v_name,
      case when v_lead.company_name is not null and nullif(trim(v_lead.full_name), '') is not null
                and lower(trim(v_lead.full_name)) <> lower(trim(v_lead.company_name))
           then trim(v_lead.full_name) else null end,
      v_kind,
      nullif(trim(coalesce(v_lead.phone, v_lead.phone_alt, '')), ''),
      (select array_agg(distinct x) from unnest(array[
          nullif(trim(coalesce(v_lead.phone, '')), ''),
          nullif(trim(coalesce(v_lead.phone_alt, '')), '')]) x where x is not null),
      nullif(lower(trim(coalesce(v_lead.email, ''))), ''),
      nullif(trim(concat_ws(' - ',
        nullif(trim(coalesce(v_lead.governorate, '')), ''),
        nullif(trim(coalesce(v_lead.city, '')), ''),
        nullif(trim(coalesce(v_lead.address, '')), ''))), ''),
      0)
    returning * into v_party;
    v_created := true;
  end if;

  select s.id into v_won_stage from public.crm_pipeline_stages s
   where s.organization_id = v_lead.organization_id and s.is_won and s.is_active
   order by s.sort_order limit 1;

  update public.crm_leads
     set converted_party_id = v_party.id,
         converted_at = now(),
         converted_by = (select auth.uid()),
         status = 'won',
         won_at = coalesce(won_at, now()),
         stage_id = coalesce(v_won_stage, stage_id),
         updated_at = now()
   where id = p_lead_id;

  update public.crm_opportunities
     set status = 'won', closed_at = coalesce(closed_at, now()), stage_id = coalesce(v_won_stage, stage_id), updated_at = now()
   where lead_id = p_lead_id and status = 'open';

  update public.crm_followups set status = 'cancelled', completed_at = now(), completed_by = (select auth.uid())
   where lead_id = p_lead_id and status = 'open';
  update public.crm_leads set next_follow_up_at = null where id = p_lead_id;

  perform private.crm_log_activity(v_lead.organization_id, v_lead.branch_id, p_lead_id, 'crm.lead.converted',
    jsonb_build_object('party_id', v_party.id, 'party_code', v_party.party_code, 'created', v_created, 'kind', v_kind));
  insert into public.audit_log(organization_id, branch_id, actor_id, action, entity_type, entity_id, after_data)
  values (v_lead.organization_id, v_lead.branch_id, (select auth.uid()), 'crm.lead.converted', 'crm_leads', p_lead_id,
          jsonb_build_object('party_id', v_party.id, 'party_code', v_party.party_code, 'created', v_created));

  return jsonb_build_object('party_id', v_party.id, 'party_code', v_party.party_code,
                            'party_name', v_party.name_ar, 'created', v_created);
end;
$function$;
revoke all on function private.crm_convert_lead_to_party_impl(uuid, text) from public, anon;

create or replace function public.crm_convert_lead_to_party(p_lead_id uuid, p_party_kind text default 'customer')
returns jsonb
language sql
set search_path = 'public', 'private', 'pg_temp'
as $function$
  select private.crm_convert_lead_to_party_impl($1, $2);
$function$;
revoke all on function public.crm_convert_lead_to_party(uuid, text) from public, anon;
grant execute on function public.crm_convert_lead_to_party(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Opportunities
-- ---------------------------------------------------------------------------

create or replace function private.crm_upsert_opportunity_impl(
  p_lead_id uuid, p_expected_value numeric default null, p_probability numeric default null,
  p_stage_id uuid default null, p_expected_close_date date default null, p_title text default null,
  p_competitor text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare v_lead public.crm_leads; v_id uuid; v_stage uuid;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  select * into v_lead from public.crm_leads where id = p_lead_id for update;
  if not found then raise exception 'Lead not found' using errcode = 'P0002'; end if;
  if not private.crm_lead_visible(v_lead.branch_id, v_lead.collected_by, v_lead.assigned_to) then
    raise exception 'Lead is not visible to this user' using errcode = '42501';
  end if;
  if not private.has_any_permission(array['crm.interact','crm.distribute'], v_lead.branch_id) then
    raise exception 'Pipeline permission required' using errcode = '42501';
  end if;
  if v_lead.converted_party_id is not null then
    raise exception 'This lead is already a customer' using errcode = '22023';
  end if;
  v_stage := coalesce(p_stage_id, v_lead.stage_id);
  if v_stage is not null and not exists (
       select 1 from public.crm_pipeline_stages s where s.id = v_stage and s.organization_id = v_lead.organization_id) then
    raise exception 'Pipeline stage does not belong to the organization' using errcode = '22023';
  end if;

  select id into v_id from public.crm_opportunities where lead_id = p_lead_id and status = 'open';

  if v_id is null then
    insert into public.crm_opportunities(
      lead_id, organization_id, branch_id, title, stage_id, expected_value, probability,
      expected_close_date, owner_id, competitor, created_by)
    values (p_lead_id, v_lead.organization_id, v_lead.branch_id,
            coalesce(nullif(trim(coalesce(p_title, '')), ''), v_lead.company_name, v_lead.full_name),
            v_stage, greatest(0, coalesce(p_expected_value, v_lead.expected_value, 0)),
            least(100, greatest(0, coalesce(p_probability, v_lead.probability, 0))),
            p_expected_close_date, coalesce(v_lead.assigned_to, (select auth.uid())),
            nullif(trim(coalesce(p_competitor, '')), ''), (select auth.uid()))
    returning id into v_id;
  else
    update public.crm_opportunities
       set title = coalesce(nullif(trim(coalesce(p_title, '')), ''), title),
           stage_id = coalesce(v_stage, stage_id),
           expected_value = case when p_expected_value is null then expected_value else greatest(0, p_expected_value) end,
           probability = case when p_probability is null then probability else least(100, greatest(0, p_probability)) end,
           expected_close_date = coalesce(p_expected_close_date, expected_close_date),
           competitor = coalesce(nullif(trim(coalesce(p_competitor, '')), ''), competitor),
           owner_id = coalesce(owner_id, v_lead.assigned_to),
           updated_at = now()
     where id = v_id;
  end if;

  update public.crm_leads
     set expected_value = case when p_expected_value is null then expected_value else greatest(0, p_expected_value) end,
         probability = case when p_probability is null then probability else least(100, greatest(0, p_probability)) end,
         stage_id = coalesce(v_stage, stage_id),
         competitor = coalesce(nullif(trim(coalesce(p_competitor, '')), ''), competitor),
         status = case when status in ('new','assigned') then 'qualified' else status end,
         updated_at = now()
   where id = p_lead_id;

  perform private.crm_log_activity(v_lead.organization_id, v_lead.branch_id, p_lead_id, 'crm.opportunity.saved',
    jsonb_build_object('opportunity_id', v_id, 'expected_value', p_expected_value, 'probability', p_probability, 'stage_id', v_stage));
  return v_id;
end;
$function$;
revoke all on function private.crm_upsert_opportunity_impl(uuid, numeric, numeric, uuid, date, text, text) from public, anon;

create or replace function public.crm_upsert_opportunity(
  p_lead_id uuid, p_expected_value numeric default null, p_probability numeric default null,
  p_stage_id uuid default null, p_expected_close_date date default null, p_title text default null,
  p_competitor text default null)
returns uuid
language sql
set search_path = 'public', 'private', 'pg_temp'
as $function$
  select private.crm_upsert_opportunity_impl($1, $2, $3, $4, $5, $6, $7);
$function$;
revoke all on function public.crm_upsert_opportunity(uuid, numeric, numeric, uuid, date, text, text) from public, anon;
grant execute on function public.crm_upsert_opportunity(uuid, numeric, numeric, uuid, date, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Bulk import (the browser previews the sheet first, this commits the valid rows)
-- ---------------------------------------------------------------------------

create or replace function private.crm_import_leads_impl(
  p_organization_id uuid, p_branch_id uuid, p_rows jsonb, p_skip_duplicates boolean default true)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_row jsonb;
  v_index integer := 0;
  v_inserted integer := 0;
  v_skipped jsonb := '[]'::jsonb;
  v_source uuid;
  v_name text;
  v_phone text;
  v_email text;
  v_company text;
  v_dupes text;
  v_new_id uuid;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if not private.has_any_permission(array['crm.leads.import','crm.leads.create'], p_branch_id) then
    raise exception 'Lead import permission required' using errcode = '42501';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'Import rows must be an array' using errcode = '22023';
  end if;

  for v_row in select * from jsonb_array_elements(p_rows) loop
    v_index := v_index + 1;
    v_name := nullif(trim(coalesce(v_row ->> 'full_name', '')), '');
    v_phone := nullif(trim(coalesce(v_row ->> 'phone', '')), '');
    v_email := nullif(trim(coalesce(v_row ->> 'email', '')), '');
    v_company := nullif(trim(coalesce(v_row ->> 'company_name', '')), '');

    if v_name is null or (v_phone is null and v_email is null) then
      v_skipped := v_skipped || jsonb_build_array(jsonb_build_object('row', v_index, 'reason', 'missing_data',
        'full_name', v_name));
      continue;
    end if;

    if coalesce(p_skip_duplicates, true) then
      select string_agg(d.lead_number, ', ') into v_dupes
        from private.crm_find_duplicates_impl(p_organization_id, v_name, v_company, v_phone, v_email, null) d
       where d.match_score >= 60;
      if v_dupes is not null then
        v_skipped := v_skipped || jsonb_build_array(jsonb_build_object('row', v_index, 'reason', 'duplicate',
          'full_name', v_name, 'existing', v_dupes));
        continue;
      end if;
    end if;

    v_source := null;
    if nullif(trim(coalesce(v_row ->> 'source_code', '')), '') is not null then
      select s.id into v_source from public.crm_lead_sources s
       where s.organization_id = p_organization_id and lower(s.code) = lower(trim(v_row ->> 'source_code'))
       limit 1;
    end if;

    begin
      v_new_id := private.crm_create_lead_impl(
        p_organization_id, p_branch_id, v_name, v_company, v_phone, v_row ->> 'phone_alt', v_email,
        v_row ->> 'governorate', v_row ->> 'city', v_row ->> 'address', v_row ->> 'business_activity',
        v_row ->> 'activity_type', v_row ->> 'industry', v_row ->> 'interested_products', v_row ->> 'business_size',
        v_row ->> 'contact_person', v_row ->> 'contact_position', v_row ->> 'social_url', v_row ->> 'website',
        v_source, v_row ->> 'source_url', null, v_row ->> 'notes',
        case when v_row ->> 'priority' in ('low','normal','high','urgent') then v_row ->> 'priority' else 'normal' end,
        null, true);
      v_inserted := v_inserted + 1;
    exception when others then
      v_skipped := v_skipped || jsonb_build_array(jsonb_build_object('row', v_index, 'reason', 'error',
        'full_name', v_name, 'detail', sqlerrm));
    end;
  end loop;

  return jsonb_build_object('inserted', v_inserted, 'skipped', v_skipped, 'total', v_index);
end;
$function$;
revoke all on function private.crm_import_leads_impl(uuid, uuid, jsonb, boolean) from public, anon;

create or replace function public.crm_import_leads(
  p_organization_id uuid, p_branch_id uuid, p_rows jsonb, p_skip_duplicates boolean default true)
returns jsonb
language sql
set search_path = 'public', 'private', 'pg_temp'
as $function$
  select private.crm_import_leads_impl($1, $2, $3, $4);
$function$;
revoke all on function public.crm_import_leads(uuid, uuid, jsonb, boolean) from public, anon;
grant execute on function public.crm_import_leads(uuid, uuid, jsonb, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- Reports and KPIs
-- ---------------------------------------------------------------------------

create or replace function private.crm_report_guard(p_organization_id uuid, p_branch_id uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if not private.has_org_permission(array['crm.reports.view','crm.settings.manage','crm.distribute'], p_organization_id) then
    raise exception 'CRM reporting permission required' using errcode = '42501';
  end if;
  if p_branch_id is not null and not private.has_permission('crm.view', p_branch_id) then
    raise exception 'Branch access is not assigned' using errcode = '42501';
  end if;
end;
$function$;
revoke all on function private.crm_report_guard(uuid, uuid) from public, anon;

create or replace function private.crm_report_summary_impl(
  p_organization_id uuid, p_branch_id uuid, p_from date, p_to date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare v jsonb;
begin
  perform private.crm_report_guard(p_organization_id, p_branch_id);
  with base as (
    select l.*
      from public.crm_leads l
     where l.organization_id = p_organization_id
       and (p_branch_id is null or l.branch_id = p_branch_id)
       and l.status <> 'archived'
       and (p_from is null or l.created_at::date >= p_from)
       and (p_to is null or l.created_at::date <= p_to)
  ), follows as (
    select f.* from public.crm_followups f
     where f.organization_id = p_organization_id
       and (p_branch_id is null or f.branch_id = p_branch_id)
       and f.status = 'open'
  )
  select jsonb_build_object(
    'total', (select count(*) from base),
    'new_leads', (select count(*) from base where status = 'new'),
    'assigned', (select count(*) from base where status = 'assigned'),
    'contacted', (select count(*) from base where status = 'contacted'),
    'interested', (select count(*) from base where coalesce(score_override_band, score_band) in ('hot','warm')
                      or status in ('qualified','negotiation')),
    'negotiations', (select count(*) from base where status = 'negotiation'),
    'won', (select count(*) from base where status = 'won'),
    'lost', (select count(*) from base where status = 'lost'),
    'duplicates', (select count(*) from base where status = 'duplicate'),
    'converted', (select count(*) from base where converted_party_id is not null),
    'conversion_rate', (select case when count(*) = 0 then 0
                          else round(100.0 * count(*) filter (where status = 'won') / count(*), 2) end from base),
    'pipeline_value', (select coalesce(sum(expected_value), 0) from base
                        where status in ('new','assigned','contacted','qualified','negotiation')),
    'won_value', (select coalesce(sum(expected_value), 0) from base where status = 'won'),
    'avg_cycle_days', (select round(avg(extract(epoch from (won_at - created_at)) / 86400.0)::numeric, 1)
                         from base where won_at is not null),
    'followups_due', (select count(*) from follows where due_at <= now() + interval '24 hours'),
    'followups_overdue', (select count(*) from follows where due_at < now()),
    'hot_leads', (select count(*) from base where coalesce(score_override_band, score_band) = 'hot'),
    'warm_leads', (select count(*) from base where coalesce(score_override_band, score_band) = 'warm'),
    'cold_leads', (select count(*) from base where coalesce(score_override_band, score_band) = 'cold'),
    'unassigned', (select count(*) from base where assigned_to is null and status in ('new','assigned'))
  ) into v;
  return v;
end;
$function$;
revoke all on function private.crm_report_summary_impl(uuid, uuid, date, date) from public, anon;

create or replace function public.crm_report_summary(
  p_organization_id uuid, p_branch_id uuid default null, p_from date default null, p_to date default null)
returns jsonb
language sql
set search_path = 'public', 'private', 'pg_temp'
as $function$
  select private.crm_report_summary_impl($1, $2, $3, $4);
$function$;
revoke all on function public.crm_report_summary(uuid, uuid, date, date) from public, anon;
grant execute on function public.crm_report_summary(uuid, uuid, date, date) to authenticated;

create or replace function private.crm_report_collectors_impl(
  p_organization_id uuid, p_branch_id uuid, p_from date, p_to date)
returns table (
  user_id uuid, display_name text, leads_added bigint, with_phone bigint, with_email bigint,
  duplicates bigint, converted bigint, won bigint, quality_score numeric, top_source text)
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.crm_report_guard(p_organization_id, p_branch_id);
  return query
  with base as (
    select l.* from public.crm_leads l
     where l.organization_id = p_organization_id
       and (p_branch_id is null or l.branch_id = p_branch_id)
       and l.collected_by is not null
       and (p_from is null or l.created_at::date >= p_from)
       and (p_to is null or l.created_at::date <= p_to)
  ), per_user as (
    select b.collected_by as uid,
           count(*)::bigint as added,
           count(*) filter (where b.phone is not null)::bigint as with_phone,
           count(*) filter (where b.email is not null)::bigint as with_email,
           count(*) filter (where b.status = 'duplicate')::bigint as dupes,
           count(*) filter (where b.converted_party_id is not null)::bigint as converted,
           count(*) filter (where b.status = 'won')::bigint as won,
           round(100.0 * count(*) filter (
             where b.phone is not null and b.status <> 'duplicate' and b.full_name is not null
               and (b.source_id is not null or b.interested_products is not null)) / nullif(count(*), 0), 1) as quality,
           (select s.name_ar from public.crm_leads l2 join public.crm_lead_sources s on s.id = l2.source_id
             where l2.collected_by = b.collected_by and l2.organization_id = p_organization_id
               and (p_from is null or l2.created_at::date >= p_from)
               and (p_to is null or l2.created_at::date <= p_to)
             group by s.name_ar order by count(*) desc limit 1) as top_source
      from base b
     group by b.collected_by
  )
  select p.uid, pr.display_name, p.added, p.with_phone, p.with_email, p.dupes, p.converted, p.won,
         coalesce(p.quality, 0), p.top_source
    from per_user p
    join public.profiles pr on pr.id = p.uid
   order by p.added desc, pr.display_name;
end;
$function$;
revoke all on function private.crm_report_collectors_impl(uuid, uuid, date, date) from public, anon;

create or replace function public.crm_report_collectors(
  p_organization_id uuid, p_branch_id uuid default null, p_from date default null, p_to date default null)
returns table (
  user_id uuid, display_name text, leads_added bigint, with_phone bigint, with_email bigint,
  duplicates bigint, converted bigint, won bigint, quality_score numeric, top_source text)
language sql
set search_path = 'public', 'private', 'pg_temp'
as $function$
  select * from private.crm_report_collectors_impl($1, $2, $3, $4);
$function$;
revoke all on function public.crm_report_collectors(uuid, uuid, date, date) from public, anon;
grant execute on function public.crm_report_collectors(uuid, uuid, date, date) to authenticated;

create or replace function private.crm_report_telesales_impl(
  p_organization_id uuid, p_branch_id uuid, p_from date, p_to date)
returns table (
  user_id uuid, display_name text, assigned bigint, contacted bigint, attempts bigint, no_answer bigint,
  interested bigint, quotes bigint, negotiations bigint, won bigint, lost bigint,
  expected_value numeric, won_value numeric, avg_days_to_win numeric, conversion_rate numeric,
  followups_done bigint, followups_overdue bigint)
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.crm_report_guard(p_organization_id, p_branch_id);
  return query
  with base as (
    select l.* from public.crm_leads l
     where l.organization_id = p_organization_id
       and (p_branch_id is null or l.branch_id = p_branch_id)
       and l.assigned_to is not null
       and (p_from is null or l.created_at::date >= p_from)
       and (p_to is null or l.created_at::date <= p_to)
  ), per_user as (
    select b.assigned_to as uid,
           count(*)::bigint as assigned,
           count(*) filter (where b.contact_attempts > 0)::bigint as contacted,
           coalesce(sum(b.contact_attempts), 0)::bigint as attempts,
           count(*) filter (where coalesce(b.score_override_band, b.score_band) in ('hot','warm')
                              or b.status in ('qualified','negotiation'))::bigint as interested,
           (select count(*) from public.crm_interactions i where i.created_by = b.assigned_to
              and i.organization_id = p_organization_id and i.outcome_group = 'quotation')::bigint as quotes,
           count(*) filter (where b.status = 'negotiation')::bigint as negotiations,
           count(*) filter (where b.status = 'won')::bigint as won,
           count(*) filter (where b.status = 'lost')::bigint as lost,
           coalesce(sum(b.expected_value) filter (where b.status in ('new','assigned','contacted','qualified','negotiation')), 0) as expected,
           coalesce(sum(b.expected_value) filter (where b.status = 'won'), 0) as won_value,
           round(avg(extract(epoch from (b.won_at - b.created_at)) / 86400.0) filter (where b.won_at is not null)::numeric, 1) as avg_days,
           round(100.0 * count(*) filter (where b.status = 'won') / nullif(count(*), 0), 2) as rate
      from base b
     group by b.assigned_to
  )
  select p.uid, pr.display_name, p.assigned, p.contacted, p.attempts,
         (select count(*) from public.crm_interactions i where i.created_by = p.uid
            and i.organization_id = p_organization_id and i.outcome_group = 'no_answer')::bigint,
         p.interested, p.quotes, p.negotiations, p.won, p.lost,
         p.expected, p.won_value, coalesce(p.avg_days, 0), coalesce(p.rate, 0),
         (select count(*) from public.crm_followups f where f.assigned_to = p.uid
            and f.organization_id = p_organization_id and f.status = 'done'
            and (p_from is null or f.completed_at::date >= p_from)
            and (p_to is null or f.completed_at::date <= p_to))::bigint,
         (select count(*) from public.crm_followups f where f.assigned_to = p.uid
            and f.organization_id = p_organization_id and f.status = 'open' and f.due_at < now())::bigint
    from per_user p
    join public.profiles pr on pr.id = p.uid
   order by p.won desc, p.assigned desc, pr.display_name;
end;
$function$;
revoke all on function private.crm_report_telesales_impl(uuid, uuid, date, date) from public, anon;

create or replace function public.crm_report_telesales(
  p_organization_id uuid, p_branch_id uuid default null, p_from date default null, p_to date default null)
returns table (
  user_id uuid, display_name text, assigned bigint, contacted bigint, attempts bigint, no_answer bigint,
  interested bigint, quotes bigint, negotiations bigint, won bigint, lost bigint,
  expected_value numeric, won_value numeric, avg_days_to_win numeric, conversion_rate numeric,
  followups_done bigint, followups_overdue bigint)
language sql
set search_path = 'public', 'private', 'pg_temp'
as $function$
  select * from private.crm_report_telesales_impl($1, $2, $3, $4);
$function$;
revoke all on function public.crm_report_telesales(uuid, uuid, date, date) from public, anon;
grant execute on function public.crm_report_telesales(uuid, uuid, date, date) to authenticated;

create or replace function private.crm_report_sources_impl(
  p_organization_id uuid, p_branch_id uuid, p_from date, p_to date)
returns table (
  source_id uuid, source_name text, leads bigint, duplicates bigint, converted bigint, won bigint,
  conversion_rate numeric, won_value numeric, avg_score numeric)
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.crm_report_guard(p_organization_id, p_branch_id);
  return query
  select s.id, s.name_ar,
         count(l.id)::bigint,
         count(l.id) filter (where l.status = 'duplicate')::bigint,
         count(l.id) filter (where l.converted_party_id is not null)::bigint,
         count(l.id) filter (where l.status = 'won')::bigint,
         round(100.0 * count(l.id) filter (where l.status = 'won') / nullif(count(l.id), 0), 2),
         coalesce(sum(l.expected_value) filter (where l.status = 'won'), 0),
         round(avg(l.score), 1)
    from public.crm_lead_sources s
    left join public.crm_leads l
      on l.source_id = s.id
     and l.organization_id = p_organization_id
     and (p_branch_id is null or l.branch_id = p_branch_id)
     and l.status <> 'archived'
     and (p_from is null or l.created_at::date >= p_from)
     and (p_to is null or l.created_at::date <= p_to)
   where s.organization_id = p_organization_id
   group by s.id, s.name_ar, s.sort_order
   order by count(l.id) desc, s.sort_order;
end;
$function$;
revoke all on function private.crm_report_sources_impl(uuid, uuid, date, date) from public, anon;

create or replace function public.crm_report_sources(
  p_organization_id uuid, p_branch_id uuid default null, p_from date default null, p_to date default null)
returns table (
  source_id uuid, source_name text, leads bigint, duplicates bigint, converted bigint, won bigint,
  conversion_rate numeric, won_value numeric, avg_score numeric)
language sql
set search_path = 'public', 'private', 'pg_temp'
as $function$
  select * from private.crm_report_sources_impl($1, $2, $3, $4);
$function$;
revoke all on function public.crm_report_sources(uuid, uuid, date, date) from public, anon;
grant execute on function public.crm_report_sources(uuid, uuid, date, date) to authenticated;

create or replace function private.crm_report_loss_reasons_impl(
  p_organization_id uuid, p_branch_id uuid, p_from date, p_to date)
returns table (reason_id uuid, reason_name text, lost_count bigint, lost_value numeric)
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.crm_report_guard(p_organization_id, p_branch_id);
  return query
  select r.id, r.name_ar, count(l.id)::bigint, coalesce(sum(l.expected_value), 0)
    from public.crm_loss_reasons r
    left join public.crm_leads l
      on l.loss_reason_id = r.id
     and l.organization_id = p_organization_id
     and (p_branch_id is null or l.branch_id = p_branch_id)
     and (p_from is null or l.created_at::date >= p_from)
     and (p_to is null or l.created_at::date <= p_to)
   where r.organization_id = p_organization_id
   group by r.id, r.name_ar, r.sort_order
   order by count(l.id) desc, r.sort_order;
end;
$function$;
revoke all on function private.crm_report_loss_reasons_impl(uuid, uuid, date, date) from public, anon;

create or replace function public.crm_report_loss_reasons(
  p_organization_id uuid, p_branch_id uuid default null, p_from date default null, p_to date default null)
returns table (reason_id uuid, reason_name text, lost_count bigint, lost_value numeric)
language sql
set search_path = 'public', 'private', 'pg_temp'
as $function$
  select * from private.crm_report_loss_reasons_impl($1, $2, $3, $4);
$function$;
revoke all on function public.crm_report_loss_reasons(uuid, uuid, date, date) from public, anon;
grant execute on function public.crm_report_loss_reasons(uuid, uuid, date, date) to authenticated;

-- ---------------------------------------------------------------------------
-- Permissions, roles and module access
-- ---------------------------------------------------------------------------

insert into public.permissions(code, description_ar, description_en) values
 ('crm.view','عرض العملاء المحتملين وملفاتهم','View leads and their files'),
 ('crm.leads.create','إضافة عميل محتمل جديد','Create a new lead'),
 ('crm.leads.edit','تعديل بيانات العملاء المحتملين','Edit lead details'),
 ('crm.leads.import','استيراد العملاء المحتملين من Excel','Import leads from Excel'),
 ('crm.distribute','توزيع العملاء المحتملين وإعادة توزيعهم','Assign and reassign leads'),
 ('crm.interact','تسجيل محاولات التواصل والمتابعات','Log contact attempts and follow-ups'),
 ('crm.convert','تحويل العميل المحتمل إلى طرف','Convert a lead into a party'),
 ('crm.reports.view','عرض تقارير ومؤشرات CRM','View CRM reports and KPIs'),
 ('crm.settings.manage','إدارة إعدادات CRM ومصادره ومراحله','Manage CRM settings, sources and stages'),
 ('crm.score.override','تعديل تقييم جودة العميل المحتمل','Override the lead quality score')
on conflict (code) do update set description_ar = excluded.description_ar, description_en = excluded.description_en;

insert into public.roles(code, name_ar, name_en) values
 ('lead_collector','موظف تجميع بيانات العملاء','Lead Collector'),
 ('telesales','موظف مبيعات هاتفية','Telesales Employee'),
 ('sales_supervisor','مشرف مبيعات','Sales Supervisor'),
 ('crm_manager','مدير إدارة العملاء المحتملين','CRM Manager')
on conflict (code) do update set name_ar = excluded.name_ar, name_en = excluded.name_en;

insert into public.role_permissions(role_id, permission_id)
select r.id, p.id
from public.roles r
cross join public.permissions p
where p.code like 'crm.%'
  and (
    r.code in ('admin','super_admin','crm_manager')
    or (r.code = 'sales_supervisor' and p.code in
        ('crm.view','crm.leads.create','crm.leads.edit','crm.distribute','crm.interact','crm.convert','crm.reports.view','crm.score.override'))
    or (r.code = 'lead_collector' and p.code in
        ('crm.view','crm.leads.create','crm.leads.edit','crm.leads.import'))
    or (r.code = 'telesales' and p.code in
        ('crm.view','crm.leads.edit','crm.interact','crm.convert'))
    or (r.code = 'sales' and p.code in
        ('crm.view','crm.leads.create','crm.leads.edit','crm.interact','crm.convert'))
  )
on conflict do nothing;

-- Lead collectors and telesales still need to read the party list their leads
-- turn into; the conversion itself runs with definer rights.
insert into public.role_permissions(role_id, permission_id)
select r.id, p.id
from public.roles r
cross join public.permissions p
where r.code in ('lead_collector','telesales','sales_supervisor','crm_manager')
  and p.code in ('parties.view')
on conflict do nothing;

alter table public.user_module_access drop constraint if exists user_module_access_module_code_check;
alter table public.user_module_access add constraint user_module_access_module_code_check
 check (module_code in ('dashboard','sales','purchases','parties','products','warehouses','inventory','production','subcontracting','accounting','treasury','reports','users','settings','hr','quality','crm'));

CREATE OR REPLACE FUNCTION private.get_my_module_access_impl(p_branch_id uuid)
 RETURNS TABLE(module_code text, access_level text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_module text; v_level text; v_override text;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if not exists(select 1 from public.profiles p where p.id=auth.uid() and p.is_active) then raise exception 'User is inactive' using errcode='42501'; end if;
 if not exists(select 1 from public.user_branch_access a where a.user_id=auth.uid() and a.branch_id=p_branch_id) then raise exception 'Branch access is not assigned' using errcode='42501'; end if;
 foreach v_module in array array['dashboard','sales','purchases','parties','products','warehouses','inventory','production','subcontracting','accounting','treasury','reports','users','settings','hr','quality','crm'] loop
  v_override:=null;
  select a.access_level into v_override from public.user_module_access a
  where a.user_id=auth.uid() and a.module_code=v_module and (a.branch_id=p_branch_id or a.branch_id is null)
  order by (a.branch_id is not null) desc limit 1;
  if v_override is not null then v_level:=v_override;
  else
   select case when count(*)=0 then 'none'
    when bool_or(pe.code<>v_module||'.view') then 'write' else 'read' end
   into v_level
   from public.user_roles ur join public.role_permissions rp on rp.role_id=ur.role_id
   join public.permissions pe on pe.id=rp.permission_id
   where ur.user_id=auth.uid() and split_part(pe.code,'.',1)=v_module;
  end if;
  if v_level<>'none' then module_code:=v_module; access_level:=v_level; return next; end if;
 end loop;
end;
$function$;
grant execute on function private.get_my_module_access_impl(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Default catalogues for every organization
-- ---------------------------------------------------------------------------

insert into public.crm_settings(organization_id)
select o.id from public.organizations o
on conflict (organization_id) do nothing;

insert into public.crm_lead_sources(organization_id, code, name_ar, name_en, sort_order)
select o.id, v.code, v.name_ar, v.name_en, v.sort_order
from public.organizations o
cross join (values
  ('facebook','فيسبوك','Facebook',1),
  ('instagram','إنستجرام','Instagram',2),
  ('linkedin','لينكدإن','LinkedIn',3),
  ('google','جوجل','Google',4),
  ('whatsapp','واتساب','WhatsApp',5),
  ('websites','مواقع إلكترونية','Websites',6),
  ('referrals','توصيات عملاء','Referrals',7),
  ('exhibitions','معارض','Exhibitions',8),
  ('other','مصادر أخرى','Other Sources',9)
) as v(code, name_ar, name_en, sort_order)
on conflict (organization_id, code) do nothing;

insert into public.crm_pipeline_stages(organization_id, code, name_ar, name_en, sort_order, is_won, is_lost, color)
select o.id, v.code, v.name_ar, v.name_en, v.sort_order, v.is_won, v.is_lost, v.color
from public.organizations o
cross join (values
  ('new_lead','عميل محتمل جديد','New Lead',1,false,false,'#64748b'),
  ('assigned','تم الإسناد','Assigned',2,false,false,'#0ea5e9'),
  ('first_contact','أول تواصل','First Contact',3,false,false,'#38bdf8'),
  ('contacted','تم التواصل','Contacted',4,false,false,'#6366f1'),
  ('interested','مهتم','Interested',5,false,false,'#8b5cf6'),
  ('qualified','مؤهل','Qualified',6,false,false,'#a855f7'),
  ('negotiation','تفاوض','Negotiation',7,false,false,'#f59e0b'),
  ('quotation_sent','تم إرسال عرض سعر','Quotation Sent',8,false,false,'#eab308'),
  ('won','صفقة ناجحة','Won',9,true,false,'#16a34a'),
  ('lost','صفقة مفقودة','Lost',10,false,true,'#dc2626')
) as v(code, name_ar, name_en, sort_order, is_won, is_lost, color)
on conflict (organization_id, code) do nothing;

insert into public.crm_loss_reasons(organization_id, code, name_ar, name_en, sort_order)
select o.id, v.code, v.name_ar, v.name_en, v.sort_order
from public.organizations o
cross join (values
  ('price','السعر غير مناسب','Price too high',1),
  ('competitor','اختار منافساً','Chose a competitor',2),
  ('no_need','لا توجد حاجة حالياً','No current need',3),
  ('product_mismatch','المنتج غير مناسب','Product does not fit',4),
  ('unresponsive','لم يعد يستجيب','Unresponsive',5),
  ('bad_contact','بيانات الاتصال غير صحيحة','Invalid contact data',6),
  ('other','سبب آخر','Other reason',7)
) as v(code, name_ar, name_en, sort_order)
on conflict (organization_id, code) do nothing;

insert into public.crm_interaction_results(organization_id, code, name_ar, name_en, outcome_group, sort_order)
select o.id, v.code, v.name_ar, v.name_en, v.outcome_group, v.sort_order
from public.organizations o
cross join (values
  ('no_answer','لم يتم الرد','No answer','no_answer',1),
  ('phone_off','الهاتف مغلق','Phone switched off','no_answer',2),
  ('wrong_number','الرقم غير صحيح','Wrong number','no_answer',3),
  ('contacted','تم التواصل','Contacted','contacted',4),
  ('interested','مهتم','Interested','interested',5),
  ('not_interested','غير مهتم','Not interested','lost',6),
  ('needs_followup','يحتاج إلى متابعة','Needs follow-up','follow_up',7),
  ('requested_quote','طلب عرض سعر','Requested a quote','quotation',8),
  ('quote_sent','تم إرسال عرض سعر','Quote sent','quotation',9),
  ('negotiating','جاري التفاوض','Negotiating','negotiation',10),
  ('preliminary_agreement','تم الاتفاق المبدئي','Preliminary agreement','negotiation',11),
  ('won','تم إتمام الصفقة','Deal closed','won',12),
  ('lost','فقدنا العميل','Lead lost','lost',13)
) as v(code, name_ar, name_en, outcome_group, sort_order)
on conflict (organization_id, code) do nothing;

insert into public.crm_scoring_rules(organization_id, code, name_ar, name_en, weight, sort_order)
select o.id, v.code, v.name_ar, v.name_en, v.weight, v.sort_order
from public.organizations o
cross join (values
  ('has_phone','رقم هاتف صحيح','Valid phone number',20,1),
  ('has_email','بريد إلكتروني','Email address',10,2),
  ('has_company','اسم شركة أو مصنع','Company name',10,3),
  ('has_source','مصدر معروف','Known source',5,4),
  ('has_interest','منتجات محل اهتمام محددة','Specific interest',15,5),
  ('has_budget','ميزانية متوقعة','Expected budget',15,6),
  ('large_business','حجم نشاط كبير','Large business size',10,7),
  ('responded','استجاب للتواصل','Responded to contact',10,8),
  ('interested','أبدى اهتماماً','Showed interest',15,9),
  ('requested_quote','طلب عرض سعر','Requested a quote',15,10),
  ('negotiation','دخل التفاوض','In negotiation',20,11)
) as v(code, name_ar, name_en, weight, sort_order)
on conflict (organization_id, code) do nothing;
