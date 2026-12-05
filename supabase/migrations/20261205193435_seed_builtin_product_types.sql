insert into public.product_types(organization_id,code,name_ar,name_en,is_system)
select o.id,v.code,v.name_ar,v.name_en,true
from public.organizations o
cross join (values
 ('raw_material','خامة','Raw Material'),
 ('accessory','إكسسوار','Accessory'),
 ('finished_good','منتج مصنع','Finished Good'),
 ('purchased_good','بضاعة مشتراة','Purchased Good'),
 ('service','خدمة','Service')
) as v(code,name_ar,name_en)
on conflict(organization_id,code) do update
set name_ar=excluded.name_ar,name_en=excluded.name_en,is_system=true;
