-- TEST ONLY (approved by owner): remove the ad-hoc opening_balance stock movement
-- (50 m P-0043 @ 10 = 500.00) created on 2027-01-02 with no source document and
-- no journal, together with the cost layer it created. No other row is touched.
begin;

do $$
declare
  v_movement uuid;
  v_n integer;
  v_layers integer;
begin
  select count(*), (array_agg(sm.id))[1] into v_n, v_movement
  from public.stock_movements sm
  join public.products p on p.id = sm.product_id
  where sm.movement_type = 'opening_balance'
    and p.sku = 'P-0043'
    and sm.movement_date::date = '2027-01-02'
    and sm.journal_id is null
    and sm.source_document_id is null
    and sm.quantity_in = 50
    and sm.quantity_out = 0
    and sm.unit_cost = 10;

  if v_n <> 1 then
    raise exception 'Expected exactly 1 ad-hoc opening_balance movement, found %', v_n;
  end if;

  delete from public.stock_cost_layers where source_movement_id = v_movement;
  get diagnostics v_layers = row_count;

  delete from public.stock_movements where id = v_movement;
  get diagnostics v_n = row_count;
  if v_n <> 1 then
    raise exception 'Expected to delete exactly 1 stock movement, deleted %', v_n;
  end if;

  raise notice 'Deleted opening_balance movement % and % cost layer row(s)', v_movement, v_layers;
end $$;

commit;
