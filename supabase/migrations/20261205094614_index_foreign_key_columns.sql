-- Add a B-tree index for each public foreign-key column set that is not
-- already covered by the leading columns of a valid index.
-- This is idempotent and preserves all rows and constraints.
DO $$
DECLARE
  r record;
  idx_name text;
  col_list text;
BEGIN
  FOR r IN
    SELECT c.oid,
           n.nspname AS schema_name,
           t.relname AS table_name,
           array_agg(a.attname ORDER BY k.ord) AS col_names,
           array_agg(k.attnum ORDER BY k.ord) AS col_nums
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    JOIN LATERAL unnest(c.conkey) WITH ORDINALITY k(attnum, ord) ON true
    JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = k.attnum
    WHERE c.contype = 'f'
      AND n.nspname = 'public'
    GROUP BY c.oid, n.nspname, t.relname
  LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM pg_index i
      WHERE i.indrelid = (SELECT conrelid FROM pg_constraint WHERE oid = r.oid)
        AND i.indisvalid
        AND i.indisready
        AND i.indnkeyatts >= cardinality(r.col_nums)
        AND (
          SELECT array_agg(x ORDER BY ord)
          FROM unnest(i.indkey::smallint[]) WITH ORDINALITY z(x, ord)
          WHERE ord <= cardinality(r.col_nums)
        ) = r.col_nums
    ) THEN
      idx_name := 'idx_fk_' || substr(
        md5(r.schema_name || '.' || r.table_name || '.' || array_to_string(r.col_names, ',')),
        1, 18
      );
      SELECT string_agg(format('%I', v), ', ' ORDER BY ord)
      INTO col_list
      FROM unnest(r.col_names) WITH ORDINALITY u(v, ord);

      EXECUTE format(
        'CREATE INDEX IF NOT EXISTS %I ON %I.%I (%s)',
        idx_name, r.schema_name, r.table_name, col_list
      );
    END IF;
  END LOOP;
END
$$;
