-- Keep the additional-cost helper off the anonymous surface.
--
-- The MVP default grant (`execute ... to public`) left this read-only helper
-- callable by `anon` on Test while Production had already revoked it, so the
-- two environments disagreed on a security property. Revoking from both
-- `public` and `anon` and granting `authenticated` explicitly makes the
-- privilege explicit in the migration history instead of relying on the
-- project default. Matches public-wrapper policy: anon never reads cost data.

revoke execute on function public.purchase_invoice_additional_cost_for_document(uuid, uuid) from anon;
revoke execute on function public.purchase_invoice_additional_cost_for_document(uuid, uuid) from public;
grant execute on function public.purchase_invoice_additional_cost_for_document(uuid, uuid) to authenticated;
