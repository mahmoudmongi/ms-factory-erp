-- Forward-only Production parity repair.
-- Install the Test-verified private quality receipt linker and keep the public
-- receipt RPCs SECURITY INVOKER with an empty search_path. No existing receipt
-- or quality data is modified by this migration.
begin;

CREATE OR REPLACE FUNCTION private.link_quality_receipt_impl(
  p_inspection_id uuid,
  p_source_type text,
  p_source_id uuid,
  p_receipt_id uuid,
  p_received_quantity numeric,
  p_accepted_quantity numeric,
  p_rejected_quantity numeric
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_org_id uuid;
  v_branch_id uuid;
  v_actor_id uuid;
  v_received numeric;
  v_accepted numeric;
  v_rejected numeric;
  v_inspection public.quality_inspections%rowtype;
  v_disposition_accepted numeric;
  v_disposition_scrapped numeric;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING errcode='42501';
  END IF;
  IF p_received_quantity IS NULL OR p_received_quantity<=0
     OR p_accepted_quantity IS NULL OR p_rejected_quantity IS NULL
     OR p_accepted_quantity<0 OR p_rejected_quantity<0
     OR p_accepted_quantity+p_rejected_quantity<>p_received_quantity THEN
    RAISE EXCEPTION 'Receipt quantities do not reconcile' USING errcode='23514';
  END IF;

  IF p_source_type='production_order' THEN
    SELECT organization_id,branch_id INTO v_org_id,v_branch_id
    FROM public.production_orders WHERE id=p_source_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Production order not found' USING errcode='P0002';
    END IF;
    SELECT received_quantity,accepted_quantity,rejected_quantity,created_by
      INTO v_received,v_accepted,v_rejected,v_actor_id
    FROM public.production_receipts
    WHERE id=p_receipt_id AND production_order_id=p_source_id
    FOR UPDATE;
  ELSIF p_source_type='subcontract_job' THEN
    SELECT organization_id,branch_id INTO v_org_id,v_branch_id
    FROM public.subcontract_jobs WHERE id=p_source_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Subcontract job not found' USING errcode='P0002';
    END IF;
    SELECT received_quantity,accepted_quantity,rejected_quantity,received_by
      INTO v_received,v_accepted,v_rejected,v_actor_id
    FROM public.subcontract_job_receipts
    WHERE id=p_receipt_id AND subcontract_job_id=p_source_id
    FOR UPDATE;
  ELSE
    RAISE EXCEPTION 'Unsupported quality receipt source' USING errcode='22023';
  END IF;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Receipt does not belong to the supplied source document' USING errcode='23503';
  END IF;
  IF v_actor_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Only the receipt creator can link its quality inspection' USING errcode='42501';
  END IF;
  IF v_received<>p_received_quantity OR v_accepted<>p_accepted_quantity OR v_rejected<>p_rejected_quantity THEN
    RAISE EXCEPTION 'Quality link quantities do not match the persisted receipt' USING errcode='23514';
  END IF;
  IF NOT private.has_permission('quality.view',v_branch_id) THEN
    RAISE EXCEPTION 'Quality view permission is required for the receipt branch' USING errcode='42501';
  END IF;

  SELECT * INTO v_inspection
  FROM public.quality_inspections
  WHERE id=p_inspection_id
  FOR UPDATE;
  IF NOT FOUND OR v_inspection.status<>'finalized'
     OR v_inspection.source_type<>p_source_type
     OR v_inspection.source_id<>p_source_id
     OR v_inspection.organization_id<>v_org_id
     OR v_inspection.branch_id<>v_branch_id THEN
    RAISE EXCEPTION 'Finalized quality inspection does not match the receipt source' USING errcode='23514';
  END IF;

  SELECT
    COALESCE(SUM(quantity) FILTER (WHERE decision='accepted'),0),
    COALESCE(SUM(quantity) FILTER (WHERE decision='scrapped'),0)
  INTO v_disposition_accepted,v_disposition_scrapped
  FROM public.quality_dispositions
  WHERE inspection_id=p_inspection_id;
  IF v_disposition_accepted<>p_accepted_quantity OR v_disposition_scrapped<>p_rejected_quantity THEN
    RAISE EXCEPTION 'Quality dispositions do not match receipt accepted/rejected quantities' USING errcode='23514';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.quality_receipt_links
    WHERE inspection_id=p_inspection_id OR receipt_id=p_receipt_id
  ) THEN
    RAISE EXCEPTION 'Quality inspection or receipt is already linked' USING errcode='23505';
  END IF;

  INSERT INTO public.quality_receipt_links(
    inspection_id,source_type,source_id,receipt_id,accepted_quantity,scrapped_quantity
  ) VALUES (
    p_inspection_id,p_source_type,p_source_id,p_receipt_id,p_accepted_quantity,p_rejected_quantity
  );
END;
$function$;

REVOKE ALL ON FUNCTION private.link_quality_receipt_impl(uuid,text,uuid,uuid,numeric,numeric,numeric) FROM PUBLIC, ANON;
GRANT EXECUTE ON FUNCTION private.link_quality_receipt_impl(uuid,text,uuid,uuid,numeric,numeric,numeric) TO AUTHENTICATED, SERVICE_ROLE;

CREATE OR REPLACE FUNCTION public.receive_production_output(
  p_order_id uuid,p_warehouse_id uuid,p_received_quantity numeric,p_accepted_quantity numeric,
  p_rejected_quantity numeric,p_receipt_date date,p_notes text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $function$
DECLARE qid uuid; rid uuid;
BEGIN
  qid:=private.quality_inspection_for_receipt('production_order',p_order_id,p_received_quantity,p_accepted_quantity,p_rejected_quantity);
  rid:=private.receive_production_output_impl(p_order_id,p_warehouse_id,p_received_quantity,p_accepted_quantity,p_rejected_quantity,p_receipt_date,p_notes);
  PERFORM private.link_quality_receipt_impl(qid,'production_order',p_order_id,rid,p_received_quantity,p_accepted_quantity,p_rejected_quantity);
  RETURN rid;
END;
$function$;

CREATE OR REPLACE FUNCTION public.receive_subcontract_output(
  p_job_id uuid,p_warehouse_id uuid,p_received_quantity numeric,p_accepted_quantity numeric,
  p_rejected_quantity numeric,p_receipt_date date,p_notes text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $function$
DECLARE qid uuid; rid uuid;
BEGIN
  qid:=private.quality_inspection_for_receipt('subcontract_job',p_job_id,p_received_quantity,p_accepted_quantity,p_rejected_quantity);
  rid:=private.receive_subcontract_output_impl(p_job_id,p_warehouse_id,p_received_quantity,p_accepted_quantity,p_rejected_quantity,p_receipt_date,p_notes);
  PERFORM private.link_quality_receipt_impl(qid,'subcontract_job',p_job_id,rid,p_received_quantity,p_accepted_quantity,p_rejected_quantity);
  RETURN rid;
END;
$function$;

ALTER FUNCTION public.receive_production_output(uuid,uuid,numeric,numeric,numeric,date,text) SECURITY INVOKER;
ALTER FUNCTION public.receive_production_output(uuid,uuid,numeric,numeric,numeric,date,text) SET search_path TO '';
ALTER FUNCTION public.receive_subcontract_output(uuid,uuid,numeric,numeric,numeric,date,text) SECURITY INVOKER;
ALTER FUNCTION public.receive_subcontract_output(uuid,uuid,numeric,numeric,numeric,date,text) SET search_path TO '';
GRANT EXECUTE ON FUNCTION public.receive_production_output(uuid,uuid,numeric,numeric,numeric,date,text) TO AUTHENTICATED, SERVICE_ROLE;
GRANT EXECUTE ON FUNCTION public.receive_subcontract_output(uuid,uuid,numeric,numeric,numeric,date,text) TO AUTHENTICATED, SERVICE_ROLE;


commit;
