-- ACC-R03: private.post_sales_return_impl already reverses cost of sales and
-- re-enters the returned goods, but it derives the reversal amount from
-- sales_return_lines.unit_cost and silently treats a missing cost as zero.
-- The eleven returns imported from Manager therefore posted revenue-only
-- journals while the flow looked successful. Refuse to post a return whose
-- accepted quantity has no saved cost; the draft must be recreated from a
-- posted invoice allocation instead of being posted without its cost leg.

do $migration$
declare
  v_definition text;
  v_anchor text;
  v_insert text;
begin
  select pg_catalog.pg_get_functiondef('private.post_sales_return_impl(uuid)'::regprocedure)
  into v_definition;

  v_anchor := ' select coalesce(sum(base_quantity*unit_cost),0)
 into v_accepted_cost from public.sales_return_lines where sales_return_id=p_return_id;';
  if strpos(v_definition,v_anchor)=0 then
    raise exception 'Could not locate the accepted-cost statement in private.post_sales_return_impl';
  end if;
  if strpos(v_definition,'has no saved cost')>0 then
    return; -- already hardened
  end if;

  v_insert := $snippet$ if exists(
  select 1 from public.sales_return_lines
  where sales_return_id=p_return_id and accepted_quantity>0
    and (unit_cost is null or unit_cost<=0)
 ) then
  raise exception 'A returned line has no saved cost, so the cost-of-sales reversal cannot be computed; recreate the return from a posted invoice allocation'
   using errcode='23514';
 end if;
$snippet$ || v_anchor;

  execute pg_catalog.replace(v_definition, v_anchor, v_insert);
end;
$migration$;
