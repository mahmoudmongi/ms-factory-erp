-- Harden public wrappers while retaining their existing guarded private implementations.
ALTER FUNCTION public.create_journal_draft(uuid, uuid, text, date, text, jsonb)
  SECURITY INVOKER;
ALTER FUNCTION public.create_journal_draft(uuid, uuid, text, date, text, jsonb)
  SET search_path = '';

ALTER FUNCTION public.edit_draft_purchase_return(uuid, date, text, text, jsonb)
  SECURITY INVOKER;
ALTER FUNCTION public.edit_draft_purchase_return(uuid, date, text, text, jsonb)
  SET search_path = '';

ALTER FUNCTION public.edit_draft_sales_return(uuid, date, text, text, jsonb)
  SECURITY INVOKER;
ALTER FUNCTION public.edit_draft_sales_return(uuid, date, text, text, jsonb)
  SET search_path = '';

ALTER FUNCTION private.create_journal_draft_impl(uuid, uuid, text, date, text, jsonb)
  SET search_path = '';
ALTER FUNCTION private.edit_draft_purchase_return_impl(uuid, date, text, text, jsonb)
  SET search_path = '';
ALTER FUNCTION private.edit_draft_sales_return_impl(uuid, date, text, text, jsonb)
  SET search_path = '';

REVOKE ALL ON FUNCTION public.create_journal_draft(uuid, uuid, text, date, text, jsonb) FROM PUBLIC, anon, service_role;
REVOKE ALL ON FUNCTION public.edit_draft_purchase_return(uuid, date, text, text, jsonb) FROM PUBLIC, anon, service_role;
REVOKE ALL ON FUNCTION public.edit_draft_sales_return(uuid, date, text, text, jsonb) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.create_journal_draft(uuid, uuid, text, date, text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.edit_draft_purchase_return(uuid, date, text, text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.edit_draft_sales_return(uuid, date, text, text, jsonb) TO authenticated;

REVOKE ALL ON FUNCTION private.create_journal_draft_impl(uuid, uuid, text, date, text, jsonb) FROM PUBLIC, anon, service_role;
REVOKE ALL ON FUNCTION private.edit_draft_purchase_return_impl(uuid, date, text, text, jsonb) FROM PUBLIC, anon, service_role;
REVOKE ALL ON FUNCTION private.edit_draft_sales_return_impl(uuid, date, text, text, jsonb) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION private.create_journal_draft_impl(uuid, uuid, text, date, text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION private.edit_draft_purchase_return_impl(uuid, date, text, text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION private.edit_draft_sales_return_impl(uuid, date, text, text, jsonb) TO authenticated;
