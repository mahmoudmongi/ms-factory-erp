-- Records one applied migration in supabase_migrations.schema_migrations.
-- The *-migrate workflows apply SQL with psql, which does not touch the ledger;
-- without this row the ledger cannot answer "what is applied on this project?".
-- psql variables: version (14-digit stamp), name (file name without stamp/.sql).
insert into supabase_migrations.schema_migrations (version, name)
select :'version', :'name'
where not exists (
  select 1 from supabase_migrations.schema_migrations where version = :'version'
);

select version, name from supabase_migrations.schema_migrations where version = :'version';
