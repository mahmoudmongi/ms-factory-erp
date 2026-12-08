-- Restrict anonymous Data API access in the public schema.
-- Existing table/view grants are revoked from anon.
-- Future objects created by the postgres migration role no longer receive
-- automatic anonymous table privileges.
--
-- ALTER DEFAULT PRIVILEGES for supabase_admin is intentionally not included:
-- the QA migration role does not have permission to alter that role's defaults.
-- Authenticated and service_role grants are left unchanged.

REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM anon;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON TABLES FROM anon;
