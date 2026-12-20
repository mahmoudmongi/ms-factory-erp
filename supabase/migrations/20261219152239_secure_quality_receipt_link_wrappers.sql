-- Receipt wrappers must link finalized quality inspections after the
-- protected production/subcontract receipt implementations succeed.
-- Keep direct INSERT on quality_receipt_links unavailable to clients; the
-- wrappers run as the trusted owner and both nested helpers enforce auth and
-- branch-scoped business permissions.
ALTER FUNCTION public.receive_production_output(uuid,uuid,numeric,numeric,numeric,date,text)
  SECURITY DEFINER;
ALTER FUNCTION public.receive_production_output(uuid,uuid,numeric,numeric,numeric,date,text)
  SET search_path TO '';

ALTER FUNCTION public.receive_subcontract_output(uuid,uuid,numeric,numeric,numeric,date,text)
  SECURITY DEFINER;
ALTER FUNCTION public.receive_subcontract_output(uuid,uuid,numeric,numeric,numeric,date,text)
  SET search_path TO '';
