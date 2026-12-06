-- Enable row-level security on private Manager import metadata.
-- No client-facing policies are created: these tables remain service-role/owner
-- controlled until a reviewed administrative access model is implemented.
ALTER TABLE private.manager_import_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.manager_import_control_totals ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.manager_import_source_rows ENABLE ROW LEVEL SECURITY;
