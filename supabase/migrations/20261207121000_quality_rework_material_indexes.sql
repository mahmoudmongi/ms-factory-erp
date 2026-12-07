create index if not exists quality_rework_material_product_idx
 on public.quality_rework_material_transactions(product_id);
create index if not exists quality_rework_material_variant_idx
 on public.quality_rework_material_transactions(variant_id) where variant_id is not null;
create index if not exists quality_rework_material_warehouse_idx
 on public.quality_rework_material_transactions(warehouse_id) where warehouse_id is not null;
create index if not exists quality_rework_material_unit_idx
 on public.quality_rework_material_transactions(unit_code);
create index if not exists quality_rework_material_created_by_idx
 on public.quality_rework_material_transactions(created_by);
