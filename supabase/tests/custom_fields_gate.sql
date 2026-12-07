-- Custom fields scope, validation, settings permissions and value RLS. Entire test rolls back.
begin;
do $qa$
declare
 v_user uuid;v_org uuid;v_product uuid;v_party uuid;v_order uuid;v_branch uuid;
 v_text uuid;v_select uuid;v_number uuid;v_date uuid;v_bool uuid;v_party_field uuid;v_order_field uuid;
 v_options jsonb;v_values jsonb;v_result jsonb;v_role uuid;v_permission uuid;v_count integer;
begin
 select ur.user_id into v_user from public.user_roles ur join public.roles r on r.id=ur.role_id where r.code='super_admin' limit 1;
 if v_user is null then raise exception 'QA super_admin user is required'; end if;
 perform set_config('request.jwt.claim.sub',v_user::text,true);
 select id into v_org from public.organizations limit 1;
 select id into v_product from public.products where organization_id=v_org and is_active and product_kind='finished_good' order by sku limit 1;
 select id into v_party from public.parties where organization_id=v_org limit 1;
 select branch_id into v_branch from public.user_branch_access where user_id=v_user order by branch_id limit 1;
 if v_product is null or v_party is null or v_branch is null then raise exception 'QA product, party and branch records are required'; end if;
 -- The production order is a test fixture inside this rollback-only transaction.
 insert into public.production_orders(organization_id,branch_id,order_number,product_id,planned_quantity,status)
 values(v_org,v_branch,'QA-CUSTOM-FIELDS-'||substr(replace(gen_random_uuid()::text,'-',''),1,12),v_product,1,'draft')
 returning id into v_order;

 v_options:='[{"value":"A","label_ar":"درجة أ","label_en":"Grade A"},{"value":"B","label_ar":"درجة ب","label_en":"Grade B"}]'::jsonb;
 v_text:=public.create_custom_field_definition(v_org,'product','qa_notes','ملاحظات QA','QA notes','text',true,'[]'::jsonb,10);
 v_select:=public.create_custom_field_definition(v_org,'product','qa_grade','درجة الخامة','Material grade','select',false,v_options,20);
 v_number:=public.create_custom_field_definition(v_org,'product','qa_score','نسبة QA','QA score','number',false,'[]'::jsonb,30);
 v_date:=public.create_custom_field_definition(v_org,'product','qa_date','تاريخ QA','QA date','date',false,'[]'::jsonb,40);
 v_bool:=public.create_custom_field_definition(v_org,'product','qa_approved','مراجعة QA','QA reviewed','boolean',false,'[]'::jsonb,50);
 v_party_field:=public.create_custom_field_definition(v_org,'party','qa_vendor_ref','مرجع المورد','Supplier reference','text',false,'[]'::jsonb,10);
 v_order_field:=public.create_custom_field_definition(v_org,'production_order','qa_batch_note','ملاحظة الدفعة','Batch note','text',false,'[]'::jsonb,10);

 v_result:=public.get_custom_fields('product',v_product);
 if not coalesce((v_result->>'can_manage')::boolean,false) or jsonb_array_length(v_result->'fields')<>5 then
  raise exception 'Product custom fields were not returned with manager access: %',v_result;
 end if;
 v_values:=jsonb_build_array(
  jsonb_build_object('field_id',v_text,'value','Cotton lot inspected'),
  jsonb_build_object('field_id',v_select,'value','A'),
  jsonb_build_object('field_id',v_number,'value',12.5),
  jsonb_build_object('field_id',v_date,'value','2026-12-15'),
  jsonb_build_object('field_id',v_bool,'value',true)
 );
 perform public.save_custom_field_values('product',v_product,v_values);
 if (select count(*) from public.custom_field_values where entity_type='product' and entity_id=v_product)<>5
  or exists(select 1 from public.custom_field_values where entity_type='product' and entity_id=v_product and branch_id is not null) then
  raise exception 'Product custom field values were not saved with organization scope';
 end if;

 begin
  perform public.save_custom_field_values('product',v_product,jsonb_build_array(
   jsonb_build_object('field_id',v_text,'value',null),
   jsonb_build_object('field_id',v_select,'value','A'),
   jsonb_build_object('field_id',v_number,'value',12.5),
   jsonb_build_object('field_id',v_date,'value','2026-12-15'),
   jsonb_build_object('field_id',v_bool,'value',true)
  ));
  raise exception 'Required custom field unexpectedly accepted an empty value';
 exception when check_violation then null;
 end;
 begin
  perform public.save_custom_field_values('product',v_product,jsonb_build_array(
   jsonb_build_object('field_id',v_text,'value','ok'),
   jsonb_build_object('field_id',v_select,'value','C'),
   jsonb_build_object('field_id',v_number,'value',12.5),
   jsonb_build_object('field_id',v_date,'value','2026-12-15'),
   jsonb_build_object('field_id',v_bool,'value',true)
  ));
  raise exception 'Invalid select option was accepted';
 exception when check_violation then null;
 end;
 begin
  perform public.save_custom_field_values('product',v_product,jsonb_build_array(
   jsonb_build_object('field_id',v_text,'value','ok'),
   jsonb_build_object('field_id',v_select,'value','A'),
   jsonb_build_object('field_id',v_number,'value','not-a-number'),
   jsonb_build_object('field_id',v_date,'value','2026-12-15'),
   jsonb_build_object('field_id',v_bool,'value',true)
  ));
  raise exception 'Invalid number type was accepted';
 exception when check_violation then null;
 end;
 begin
  perform public.update_custom_field_definition(v_select,'درجة الخامة','Material grade',false,
   '[{"value":"B","label_ar":"درجة ب","label_en":"Grade B"}]'::jsonb,20);
  raise exception 'Existing select value option was unexpectedly removed';
 exception when check_violation then null;
 end;

 v_result:=public.get_custom_fields('party',v_party);
 if not coalesce((v_result->>'can_manage')::boolean,false) then raise exception 'Party custom fields did not resolve organization permissions'; end if;
 perform public.save_custom_field_values('party',v_party,jsonb_build_array(jsonb_build_object('field_id',v_party_field,'value','SUP-QA-01')));
 if not exists(select 1 from public.custom_field_values where field_id=v_party_field and entity_id=v_party and branch_id is null) then
  raise exception 'Party custom field value was not saved with organization scope';
 end if;

 v_result:=public.get_custom_fields('production_order',v_order);
 if not coalesce((v_result->>'can_manage')::boolean,false) then raise exception 'Production order custom fields did not resolve branch permissions'; end if;
 perform public.save_custom_field_values('production_order',v_order,jsonb_build_array(jsonb_build_object('field_id',v_order_field,'value','Batch QA note')));
 if not exists(select 1 from public.custom_field_values where field_id=v_order_field and entity_id=v_order and branch_id=v_branch) then
  raise exception 'Production order custom field value was not saved with branch scope';
 end if;

 perform public.deactivate_custom_field_definition(v_select);
 v_result:=public.get_custom_fields('product',v_product);
 if jsonb_array_length(v_result->'fields')<>4 then raise exception 'Deactivated custom field remained in active form fields'; end if;
 if not exists(select 1 from public.custom_field_values where field_id=v_select and entity_id=v_product) then
  raise exception 'Deactivating a field unexpectedly deleted historical values';
 end if;
 perform public.set_custom_field_definition_active(v_select,true);
 v_result:=public.get_custom_fields('product',v_product);
 if jsonb_array_length(v_result->'fields')<>5 then raise exception 'Reactivated custom field did not return to active forms'; end if;
 select count(*) into v_count from public.list_custom_field_definitions(v_org,'product');
 if v_count<>5 then raise exception 'Settings field list did not preserve inactive definitions'; end if;

 insert into public.roles(code,name_ar,name_en) values('qa_custom_fields_product_viewer','قارئ أصناف QA','QA Product Viewer')
 on conflict(code) do nothing;
 select id into v_role from public.roles where code='qa_custom_fields_product_viewer';
 select id into v_permission from public.permissions where code='products.view';
 insert into public.role_permissions(role_id,permission_id) values(v_role,v_permission) on conflict do nothing;
 delete from public.user_roles where user_id=v_user;
 insert into public.user_roles(user_id,role_id) values(v_user,v_role);
 delete from public.user_module_access where user_id=v_user;

 perform set_config('qa.custom_field_product_id',v_product::text,true);
 perform set_config('qa.custom_field_org_id',v_org::text,true);
 perform set_config('qa.custom_field_user_id',v_user::text,true);
end
$qa$;

set local role authenticated;
do $qa$
declare v_product uuid;v_org uuid;v_user uuid;v_result jsonb;v_count integer;
begin
 v_product:=current_setting('qa.custom_field_product_id')::uuid;
 v_org:=current_setting('qa.custom_field_org_id')::uuid;
 v_user:=current_setting('qa.custom_field_user_id')::uuid;

 v_result:=public.get_custom_fields('product',v_product);
 if coalesce((v_result->>'can_manage')::boolean,true) then raise exception 'Read-only product role unexpectedly received custom field edit rights'; end if;
 if jsonb_array_length(v_result->'fields')<>5 then raise exception 'Read-only product role could not view custom fields'; end if;

 begin
  perform public.save_custom_field_values('product',v_product,'[]'::jsonb);
  raise exception 'Read-only product role unexpectedly saved custom field values';
 exception when insufficient_privilege then null;
 end;
 begin
  perform * from public.list_custom_field_definitions(v_org,'product');
  raise exception 'Read-only product role unexpectedly managed custom field definitions';
 exception when insufficient_privilege then null;
 end;

 select count(*) into v_count from public.custom_field_values where entity_type='product' and entity_id=v_product;
 if v_count<>5 then raise exception 'Product-view role could not read scoped custom field values'; end if;
 select count(*) into v_count from public.custom_field_definitions where organization_id=v_org and entity_type='product';
 if v_count<>0 then raise exception 'Product-view role unexpectedly read settings-only field definitions'; end if;

 begin
  insert into public.custom_field_values(organization_id,entity_type,entity_id,field_id,value)
  values(v_org,'product',v_product,gen_random_uuid(),'"bypass"'::jsonb);
  raise exception 'Direct custom field value insert unexpectedly succeeded';
 exception when insufficient_privilege then null;
 end;
 raise notice 'Custom fields QA passed: product/party/branch scopes, CRUD, typed validation, required values, deactivation history and role separation.';
end
$qa$;
reset role;
rollback;
