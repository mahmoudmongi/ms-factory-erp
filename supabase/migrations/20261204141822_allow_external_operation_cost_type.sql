
alter table public.production_cost_entries drop constraint if exists production_cost_entries_cost_type_check;
alter table public.production_cost_entries add constraint production_cost_entries_cost_type_check
 check(cost_type in ('labor','overhead','other','outsourced_operation'));
