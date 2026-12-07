with raw as (
 select value v from jsonb_array_elements('[[2,"01a1416b-5e55-7d5c-800f-2edbf6c14bb0",907,907,27.31,24768.07],[3,"01a1416b-13f0-7fec-b0ee-3984d7bea5f9",398,398,46.38,18458.5],[5,"01a1869d-37e7-7aef-94f4-e64a033e3ccc",374,374,136.52,51056.94],[6,"01a1ebbe-f189-7e61-b3b5-6f2f0930de91",320,320,63.72,20390],[7,"01a1ebbc-9d55-78ff-9592-c7da905dba88",481,481,64.48,31015],[8,"01a17c8a-e76c-771b-9c04-76aca7733eab",62.53,62.53,200,12505.7],[9,"01a17c8c-65fb-75d4-b8a9-d499ad5b5a99",1,1,670,670],[10,"8492b3a6-95dd-4148-8b77-4c48e9a9a4c8",-920,-920,null,0],[12,"881e0280-b561-4d2b-a7cc-3cba82e4379c",0.5,0.5,100,50],[13,"019e3519-b3c8-7e3b-818b-c0aab51e3b2f",272,272,150,40800],[14,"01a14165-d7cd-79a1-9230-a86867735eae",100,100,53.87,5387.49],[38,"019da216-6595-7c5e-884c-54780076c4c1",1,1,180,180],[56,"d33aa514-f0f3-4b5b-9c7d-cfc472343b29",44,44,199.48,8777.29],[57,"d4b0cddb-2265-4e53-bf78-6a3d899c8612",48,48,232.63,11166.46],[60,"2d921730-a733-49bb-8a48-d8a75257aa30",112,112,219.69,24604.8],[61,"92cd25d8-2e3e-4943-80d4-aa8e5410c3e8",72,72,170.66,12287.28],[62,"410d9d07-a888-423f-967c-cc986cc33a50",280,280,221.96,62148.83],[65,"8fd1ab64-392d-4231-9b76-886c6272898d",135,135,248.69,33573.15],[66,"96f73b56-ff17-42ea-ba4f-4158d279ba7b",44,44,380,16720],[67,"19004264-fc7b-48a3-a461-2c1482627276",98,98,374,36652],[68,"afbf5a05-3d27-44e8-8c5b-5d89caf2878b",12,12,315,3780],[70,"c05dff30-7189-434b-927f-fa4df56c700a",108,108,161.46,17437.32]]'::jsonb)
),
src as (
 select (v->>0)::int source_row,v->>1 source_item_key,(v->>2)::numeric qty,(v->>3)::numeric owned,
        nullif(v->>4,'null')::numeric avg_cost,(v->>5)::numeric total_cost from raw
),
mapped as (
 select s.*,coalesce(m.target_id,p_direct.id) product_id
 from src s
 left join private.manager_import_entity_map m on m.entity_type='inventory_item' and m.source_key=s.source_item_key
 left join public.products p_direct on p_direct.sku='MGR-D33AA514F0F34B5B' and s.source_item_key='d33aa514-f0f3-4b5b-9c7d-cfc472343b29'
)
insert into private.manager_inventory_snapshot_staging
(import_batch,source_file,source_sheet,source_row,source_item_key,product_id,organization_id,item_name,quantity_on_hand,quantity_owned,average_cost,total_cost,status,review_note)
select 'manager-inventory-snapshot-20261207','Book5.xlsx','Sheet1',m.source_row,m.source_item_key,m.product_id,p.organization_id,p.name_ar,m.qty,m.owned,m.avg_cost,m.total_cost,'pending_snapshot_date',
case when m.qty<0 then 'رصيد سالب في المصدر؛ يحتاج مراجعة قبل أي اعتماد'
     when m.source_item_key='d33aa514-f0f3-4b5b-9c7d-cfc472343b29' then 'لقطة رصيد فقط؛ تمت مطابقة الصنف بالـSKU لأن خريطة الاستيراد القديمة غير موجودة؛ التاريخ والمخزن غير محددين'
     else 'لقطة رصيد فقط؛ تاريخ اللقطة والمخزن غير محددين؛ لا تنشئ حركة مخزون' end
from mapped m join public.products p on p.id=m.product_id
on conflict(import_batch,source_item_key) do nothing;
