create table if not exists private.manager_import_entity_map (
  batch_id uuid not null references private.manager_import_batches(id) on delete cascade,
  entity_type text not null,
  source_key text not null,
  target_table text not null,
  target_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (batch_id, entity_type, source_key),
  unique (batch_id, entity_type, target_id)
);
create index if not exists manager_import_entity_map_target_idx
  on private.manager_import_entity_map (target_table, target_id);
alter table private.manager_import_entity_map enable row level security;
