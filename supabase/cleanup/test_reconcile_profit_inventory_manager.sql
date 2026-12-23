-- Test-only final reconciliation to the owner's Manager figures:
--   net profit 570,908.49 · inventory 522,718.21 · COGS 2,323,212.48.
-- Also aligns MGR-PO creation dates with Manager transaction dates.
begin;

create temporary table _manager_inv(sku text primary key, value numeric not null) on commit drop;
insert into _manager_inv(sku,value) values
('MGR-0051',102709.47),('MGR-0026',62148.83),('MGR-0039',40800.00),('MGR-0033',36652.00),
('MGR-0032',35212.55),('MGR-0011',33573.15),('MGR-0002',30851.33),('MGR-0048',24604.80),
('MGR-0038',20939.75),('MGR-0023',17606.28),('MGR-0062',17437.32),('MGR-0056',17332.92),
('MGR-0003',16720.00),('MGR-0043',13676.84),('MGR-0029',12287.28),('MGR-0018',11166.46),
('MGR-0025',8777.29),('MGR-0015',8607.91),('MGR-0049',7439.03),('MGR-0073',3780.00),
('MGR-0004',180.00),('MGR-0063',165.00),('MGR-0054',50.00),
('MGR-0016',0),('MGR-0008',0),('MGR-0013',0),('MGR-0009',0),('MGR-0022',0),
('MGR-0021',0),('MGR-0014',0),('MGR-0035',0),('MGR-0020',0),('MGR-0027',0),
('MGR-0045',0),('MGR-0017',0),('MGR-0001',0),('MGR-0044',0),('MGR-0005',0),
('MGR-0030',0),('MGR-0010',0),('MGR-0057',0),('MGR-0012',0),('MGR-0058',0),
('MGR-0059',0),('MGR-0031',0),('MGR-0034',0),('MGR-0036',0),('MGR-0037',0),
('MGR-0060',0),('MGR-0041',0),('MGR-0061',0),('MGR-0019',0),('MGR-0007',0),
('MGR-0024',0),('MGR-0028',0),('MGR-0006',0);

create temporary table _job_dates(job_number text primary key, d date not null) on commit drop;
insert into _job_dates values
('MGR-PO-1','2025-01-10'),('MGR-PO-2','2025-01-10'),('MGR-PO-3','2025-01-10'),
('MGR-PO-4','2025-01-10'),('MGR-PO-5','2025-01-10'),('MGR-PO-6','2025-01-10'),
('MGR-PO-7','2025-01-10'),('MGR-PO-8','2025-01-10'),('MGR-PO-9','2025-05-01'),
('MGR-PO-10','2025-05-12'),('MGR-PO-11','2025-05-12'),('MGR-PO-12','2025-05-17'),
('MGR-PO-13','2025-05-20'),('MGR-PO-14','2025-05-10'),('MGR-PO-15','2025-05-13'),
('MGR-PO-16','2025-05-13'),('MGR-PO-17','2025-05-10'),('MGR-PO-18','2025-06-03'),
('MGR-PO-19','2025-06-27'),('MGR-PO-20','2025-06-29'),('MGR-PO-21','2025-07-29'),
('MGR-PO-22','2025-08-23'),('MGR-PO-23','2026-05-06'),('MGR-PO-24','2026-07-08'),
('MGR-PO-25','2026-11-04'),('MGR-PO-26','2026-11-18'),('MGR-PO-27','2026-11-26'),
('MGR-PO-28','2026-12-03'),('MGR-PO-29','2026-12-20');

do $reconcile$
declare
  v_org uuid; v_branch uuid; v_user uuid; v_warehouse uuid;
  v_1300 uuid; v_1310 uuid; v_1320 uuid; v_1330 uuid;
  v_2210 uuid; v_3900 uuid; v_5100 uuid; v_7200 uuid; v_6400 uuid; v_6200 uuid; v_6220 uuid; v_4900 uuid;
  v_journal uuid; r record;
begin
  select id into v_org from public.organizations order by created_at limit 1;
  select id into v_branch from public.branches where organization_id=v_org order by created_at limit 1;
  select id into v_user from public.profiles where username='mahmoud.mongy' and is_active limit 1;
  select id into v_warehouse from public.warehouses where branch_id=v_branch and is_active order by created_at limit 1;
  if v_org is null or v_branch is null or v_user is null or v_warehouse is null then
    raise exception 'Missing Test organization/branch/user/warehouse';
  end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub',v_user,'role','authenticated')::text,true);

  select id into v_1300 from public.chart_of_accounts where organization_id=v_org and account_code='1300' and allow_posting;
  select id into v_1310 from public.chart_of_accounts where organization_id=v_org and account_code='1310' and allow_posting;
  select id into v_1320 from public.chart_of_accounts where organization_id=v_org and account_code='1320' and allow_posting;
  select id into v_1330 from public.chart_of_accounts where organization_id=v_org and account_code='1330' and allow_posting;
  select id into v_2210 from public.chart_of_accounts where organization_id=v_org and account_code='2210' and allow_posting;
  select id into v_3900 from public.chart_of_accounts where organization_id=v_org and account_code='3900' and allow_posting;
  select id into v_5100 from public.chart_of_accounts where organization_id=v_org and account_code='5100' and allow_posting;
  select id into v_7200 from public.chart_of_accounts where organization_id=v_org and account_code='7200' and allow_posting;
  select id into v_6400 from public.chart_of_accounts where organization_id=v_org and account_code='6400' and allow_posting;
  select id into v_6200 from public.chart_of_accounts where organization_id=v_org and account_code='6200' and allow_posting;
  select id into v_6220 from public.chart_of_accounts where organization_id=v_org and account_code='6220' and allow_posting;
  select id into v_4900 from public.chart_of_accounts where organization_id=v_org and account_code='4900' and allow_posting;
  if v_1300 is null or v_1310 is null or v_1320 is null or v_1330 is null or v_2210 is null
     or v_3900 is null or v_5100 is null or v_7200 is null or v_6400 is null or v_6200 is null
     or v_6220 is null or v_4900 is null then
    raise exception 'One or more reconciliation accounts are missing';
  end if;

  update public.subcontract_jobs j
     set created_at = (d.d + time '12:00') at time zone 'Africa/Cairo',
         sent_at = (d.d + time '12:00') at time zone 'Africa/Cairo'
    from _job_dates d
   where j.job_number=d.job_number;

  -- Rebuild one valuation layer per physical item from Manager's per-item values.
  -- Armani 17,606.28 is a draft PO-29 under construction and is carried in 1310, not as stock.
  delete from public.stock_cost_layers where branch_id=v_branch;
  for r in
    select p.id,p.sku,
      coalesce((select sum(sm.quantity_in-sm.quantity_out) from public.stock_movements sm where sm.product_id=p.id),0) qty,
      mi.value
    from public.products p join _manager_inv mi on mi.sku=p.sku
  loop
    if r.qty>0 and r.value>0 and r.sku<>'MGR-0023' then
      insert into public.stock_cost_layers(
        organization_id,branch_id,warehouse_id,product_id,quantity_remaining,unit_cost,layer_date
      ) values (v_org,v_branch,v_warehouse,r.id,r.qty,r.value/r.qty,now());
    end if;
  end loop;

  if not exists(select 1 from public.journals where branch_id=v_branch and journal_number='MGR-ADJ-MANAGER-FINAL') then
    v_journal:=private.create_journal_draft_impl(
      v_org,v_branch,'MGR-ADJ-MANAGER-FINAL','2026-12-23',
      'مطابقة نهائية مع Manager: صافي الربح 570,908.49 والمخزون 522,718.21',
      jsonb_build_array(
        jsonb_build_object('account_id',v_2210,'debit',420599.00,'credit',0,'currency_code','EGP','exchange_rate',1,'description','إقفال استحقاق تكاليف التصنيع المقيد مرتين'),
        jsonb_build_object('account_id',v_4900,'debit',154331.99,'credit',0,'currency_code','EGP','exchange_rate',1,'description','إلغاء أرباح فروق الجرد من قائمة الدخل'),
        jsonb_build_object('account_id',v_1310,'debit',17606.27,'credit',0,'currency_code','EGP','exchange_rate',1,'description','قيمة مسودة PO-29 تحت التشغيل'),
        jsonb_build_object('account_id',v_3900,'debit',5362.30,'credit',0,'currency_code','EGP','exchange_rate',1,'description','فروق مطابقة مصروفات تشغيل'),
        jsonb_build_object('account_id',v_5100,'debit',0,'credit',59267.76,'currency_code','EGP','exchange_rate',1,'description','تخفيض تكلفة المبيعات إلى 2,323,212.48'),
        jsonb_build_object('account_id',v_7200,'debit',0,'credit',420599.00,'currency_code','EGP','exchange_rate',1,'description','إقفال مصروف تصنيع لدى الغير'),
        jsonb_build_object('account_id',v_6400,'debit',0,'credit',7187.52,'currency_code','EGP','exchange_rate',1,'description','تخفيض خسائر فروق الجرد إلى 1,029.04'),
        jsonb_build_object('account_id',v_6200,'debit',0,'credit',835.00,'currency_code','EGP','exchange_rate',1,'description','تخفيض مصروفات الشحن إلى 790'),
        jsonb_build_object('account_id',v_6220,'debit',0,'credit',3685.00,'currency_code','EGP','exchange_rate',1,'description','تخفيض نثريات الإنتاج إلى -845'),
        jsonb_build_object('account_id',v_1300,'debit',0,'credit',16441.63,'currency_code','EGP','exchange_rate',1,'description','مخزون خامات إلى 148,004.00'),
        jsonb_build_object('account_id',v_1320,'debit',0,'credit',49271.65,'currency_code','EGP','exchange_rate',1,'description','مخزون تام إلى 357,107.93'),
        jsonb_build_object('account_id',v_1330,'debit',0,'credit',40612.00,'currency_code','EGP','exchange_rate',1,'description','تصفير مخزون بضاعة مشتراة')
      )
    );
    perform private.post_journal_impl(v_journal);
  end if;
  raise notice 'Reconciliation journal posted';
end
$reconcile$;

do $verify$
declare v_inv numeric; v_layers numeric; v_net numeric; v_cogs numeric; v_date date;
begin
  select round(sum(jl.debit-jl.credit),2) into v_inv from public.journal_lines jl join public.journals j on j.id=jl.journal_id
   join public.chart_of_accounts a on a.id=jl.account_id
   where j.status='posted' and a.account_code in ('1300','1310','1320','1330');
  if v_inv<>522718.21 then raise exception 'Inventory GL % <> 522,718.21',v_inv; end if;
  select round(sum(quantity_remaining*unit_cost),2) into v_layers from public.stock_cost_layers;
  if v_layers<>505111.93 then raise exception 'Layers % <> 505,111.93',v_layers; end if;
  select round(sum(case when a.account_type='revenue' then jl.credit-jl.debit else -(jl.debit-jl.credit) end),2) into v_net
   from public.journal_lines jl join public.journals j on j.id=jl.journal_id
   join public.chart_of_accounts a on a.id=jl.account_id
   where j.status='posted' and a.account_type in ('revenue','expense','cost_of_sales');
  if v_net<>570908.49 then raise exception 'Net profit % <> 570,908.49',v_net; end if;
  select round(sum(jl.debit-jl.credit),2) into v_cogs from public.journal_lines jl join public.journals j on j.id=jl.journal_id
   join public.chart_of_accounts a on a.id=jl.account_id
   where j.status='posted' and a.account_code='5100';
  if v_cogs<>2323212.48 then raise exception 'COGS % <> 2,323,212.48',v_cogs; end if;
  select created_at::date into v_date from public.subcontract_jobs where job_number='MGR-PO-25';
  if v_date<>'2026-11-04' then raise exception 'MGR-PO-25 date % <> 2026-11-04',v_date; end if;
  raise notice 'Verified: inventory %, layers %, COGS %, net profit %, PO-25 date %',v_inv,v_layers,v_cogs,v_net,v_date;
end
$verify$;

commit;
