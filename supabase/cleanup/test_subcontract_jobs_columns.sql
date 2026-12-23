\pset pager off
\pset format aligned
select column_name,data_type from information_schema.columns where table_schema='public' and table_name='subcontract_jobs' order by ordinal_position;
