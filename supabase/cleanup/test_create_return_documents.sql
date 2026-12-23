-- Test-only: create the return documents from the owner's invoice mapping.
-- The existing posted CN2/DN2 journals already carry the AR/AP and 4200/4900
-- sides, so these documents link to those journals and do NOT post a second
-- GL entry or a second stock movement. Amounts and costs are the source sheet
-- amounts. A later inventory-revaluation step can post stock if required.
begin;

do $repair$
declare
  v_org uuid;
  v_branch uuid;
  v_user uuid;
  r record;
  v_invoice public.documents%rowtype;
  v_warehouse uuid;
  v_alloc record;
  v_return uuid;
  v_journal uuid;
  v_total numeric;
  v_count integer;
begin
  select id into v_org from public.organizations order by created_at limit 1;
  select id into v_branch from public.branches where organization_id=v_org order by created_at limit 1;
  select id into v_user from public.profiles where username='mahmoud.mongy' and is_active limit 1;
  if v_org is null or v_branch is null or v_user is null then raise exception 'Missing Test organization, branch, or user'; end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub',v_user,'role','authenticated')::text,true);

  -- Sales returns: (return number, invoice ref, SKU, qty, sale price, unit cost, CN journal)
  for r in select * from (values
    ('MGR-SR-1','88','MGR-0031',35,460,420,'MGR-MJ-CN2-1','مرتجع 3 طقم بامب'),
    ('MGR-SR-2','90','MGR-0001',2,350,335.09,'MGR-MJ-CN2-2','مرتجع قطعتين وتربروف فيهم ديفوهات'),
    ('MGR-SR-3','98','MGR-0011',134,220,248.69,'MGR-MJ-CN2-3','مرتجع قميص جاكار'),
    ('MGR-SR-4','108','MGR-0004',36,180,180,'MGR-MJ-CN2-4','مرتجع 3 طقم كاردونيه'),
    ('MGR-SR-5','109','MGR-0004',46,190,180,'MGR-MJ-CN2-5','مرتجع تشيرت راوند مقلم 45 ق'),
    ('MGR-SR-6','117','MGR-0030',47,600,550,'MGR-MJ-CN2-6','مرتجع جاكت جوخ'),
    ('MGR-SR-7','115','MGR-0005',39,330,280,'MGR-MJ-CN2-7','مرتجع جاكت بيسبول'),
    ('MGR-SR-8A','98','MGR-0003',44,400,380,'MGR-MJ-CN2-8','مرتجع قميص جبردين محجر'),
    ('MGR-SR-8B','100','MGR-0033',98,420,374,'MGR-MJ-CN2-8','مرتجع قميص جبردين مستورد'),
    ('MGR-SR-9','122','MGR-0002',12,575,363,'MGR-MJ-CN2-9','مرتجع طقم Tommy شرائط'),
    ('MGR-SR-10','128','MGR-0002',11,550,363,'MGR-MJ-CN2-10','مرتجع طقم Tommy')
  ) as x(return_no,inv_ref,sku,qty,price,cost,journal_no,reason) loop
    if exists(select 1 from public.sales_returns where branch_id=v_branch and return_number=r.return_no) then
      raise exception 'Sales return % already exists',r.return_no;
    end if;
    select * into v_invoice from public.documents
      where document_type='sales_invoice' and document_number='MGR-SI-'||r.inv_ref and status='posted';
    if not found then raise exception 'Sales invoice % not found',r.inv_ref; end if;
    select warehouse_id into v_warehouse from public.sales_invoices where document_id=v_invoice.id;
    select a.id allocation_id,a.delivery_line_id,il.id invoice_line_id,il.product_id,il.variant_id,
           il.unit_code,il.conversion_to_base,a.quantity allocated
      into v_alloc
      from public.sales_invoice_allocations a
      join public.document_lines il on il.id=a.invoice_line_id
      join public.products p on p.id=il.product_id
     where il.document_id=v_invoice.id and p.sku=r.sku
     order by a.quantity desc limit 1;
    if not found then raise exception 'Allocation for invoice % SKU % not found',r.inv_ref,r.sku; end if;
    if v_alloc.allocated < r.qty then raise exception 'Return % exceeds allocation: % > %',r.return_no,r.qty,v_alloc.allocated; end if;
    select id into v_journal from public.journals where branch_id=v_branch and journal_number=r.journal_no and status='posted';
    if v_journal is null then raise exception 'Journal % not found',r.journal_no; end if;

    insert into public.sales_returns(
      organization_id,branch_id,return_number,sales_invoice_document_id,party_id,warehouse_id,
      return_date,currency_code,exchange_rate,total_amount,status,reason,journal_id,created_by,posted_at
    ) values (
      v_org,v_branch,r.return_no,v_invoice.id,v_invoice.party_id,v_warehouse,
      v_invoice.document_date,v_invoice.currency_code,v_invoice.exchange_rate,round(r.qty*r.price,2),
      'posted',r.reason,v_journal,v_user,now()
    ) returning id into v_return;

    insert into public.sales_return_lines(
      sales_return_id,sales_invoice_allocation_id,delivery_line_id,product_id,variant_id,
      returned_quantity,accepted_quantity,rejected_quantity,unit_price,unit_cost,line_total,
      notes,unit_code,conversion_to_base,base_quantity
    ) values (
      v_return,v_alloc.allocation_id,v_alloc.delivery_line_id,v_alloc.product_id,v_alloc.variant_id,
      r.qty,r.qty,0,r.price,r.cost,round(r.qty*r.price,2),r.reason,
      v_alloc.unit_code,v_alloc.conversion_to_base,r.qty*v_alloc.conversion_to_base
    );
    v_total:=coalesce(v_total,0)+round(r.qty*r.price,2);
  end loop;
  if v_total<>174280 then raise exception 'Sales return total % is not 174,280',v_total; end if;

  -- Purchase returns: (return number, invoice ref, SKU, qty, unit price, DN journal)
  v_total:=0;
  for r in select * from (values
    ('MGR-PR-1','3','MGR-0052',5,125,'MGR-MJ-DN2-1','عجز البنجالين المضلغ'),
    ('MGR-PR-2','1','MGR-0064',51,92,'MGR-MJ-DN2-2','توب زهري به مشكلة'),
    ('MGR-PR-3','16','MGR-0046',2.2,275,'MGR-MJ-DN2-3','مرتجع قماش بسكوتة'),
    ('MGR-PR-4','59','MGR-0031',35,420,'MGR-MJ-DN2-4','مرتجع جاكت بامب'),
    ('MGR-PR-5','53','MGR-0034',2,350,'MGR-MJ-DN2-5','مرتجع قطعتين وتر بروف فيهم ديفوهات'),
    ('MGR-PR-6','82','MGR-0004',24,165,'MGR-MJ-DN2-6','مرتجع 2 طقم كاردونيه'),
    ('MGR-PR-7','83','MGR-0004',47,180,'MGR-MJ-DN2-7','مرتجع تيشرت راوند مقلم 45 ق'),
    ('MGR-PR-8','92','MGR-0030',47,550,'MGR-MJ-DN2-8','مرتجع من مكتب خوليو - جاكت جوخ'),
    ('MGR-PR-9','87','MGR-0005',39,280,'MGR-MJ-DN2-9','مرتجع 19 قطعة رصاصي فاتح + 20 قطعة زيتي')
  ) as x(return_no,inv_ref,sku,qty,price,journal_no,reason) loop
    if exists(select 1 from public.purchase_returns where branch_id=v_branch and return_number=r.return_no) then
      raise exception 'Purchase return % already exists',r.return_no;
    end if;
    select * into v_invoice from public.documents
      where document_type='purchase_invoice' and document_number='MGR-PI-'||r.inv_ref and status='posted';
    if not found then raise exception 'Purchase invoice % not found',r.inv_ref; end if;
    select warehouse_id into v_warehouse from public.purchase_invoices where document_id=v_invoice.id;
    select a.id allocation_id,a.receipt_line_id,il.id invoice_line_id,il.product_id,il.variant_id,
           il.unit_code,il.conversion_to_base,a.quantity allocated
      into v_alloc
      from public.purchase_invoice_allocations a
      join public.document_lines il on il.id=a.invoice_line_id
      join public.products p on p.id=il.product_id
     where il.document_id=v_invoice.id and p.sku=r.sku
     order by a.quantity desc limit 1;
    if not found then raise exception 'Purchase allocation for invoice % SKU % not found',r.inv_ref,r.sku; end if;
    select id into v_journal from public.journals where branch_id=v_branch and journal_number=r.journal_no and status='posted';
    if v_journal is null then raise exception 'Journal % not found',r.journal_no; end if;

    insert into public.purchase_returns(
      organization_id,branch_id,return_number,purchase_invoice_document_id,party_id,warehouse_id,
      return_date,currency_code,exchange_rate,total_amount,status,reason,journal_id,created_by,posted_at
    ) values (
      v_org,v_branch,r.return_no,v_invoice.id,v_invoice.party_id,v_warehouse,
      v_invoice.document_date,v_invoice.currency_code,v_invoice.exchange_rate,round(r.qty*r.price,2),
      'posted',r.reason,v_journal,v_user,now()
    ) returning id into v_return;

    insert into public.purchase_return_lines(
      purchase_return_id,purchase_invoice_allocation_id,receipt_line_id,product_id,variant_id,
      returned_quantity,base_quantity,unit_code,conversion_to_base,unit_price,unit_cost,line_total,notes
    ) values (
      v_return,v_alloc.allocation_id,v_alloc.receipt_line_id,v_alloc.product_id,v_alloc.variant_id,
      r.qty,r.qty*v_alloc.conversion_to_base,v_alloc.unit_code,v_alloc.conversion_to_base,
      r.price,r.price,round(r.qty*r.price,2),r.reason
    );
    v_total:=coalesce(v_total,0)+round(r.qty*r.price,2);
  end loop;
  if v_total<>70512 then raise exception 'Purchase return total % is not 70,512',v_total; end if;
  raise notice 'Created 11 sales returns and 9 purchase returns linked to existing journals';
end
$repair$;

do $verify$
declare v_sales integer; v_purchase integer; v_sales_total numeric; v_purchase_total numeric;
begin
  select count(*),round(sum(total_amount),2) into v_sales,v_sales_total from public.sales_returns where branch_id=(select branch_id from public.sales_returns order by created_at desc limit 1);
  select count(*),round(sum(total_amount),2) into v_purchase,v_purchase_total from public.purchase_returns where branch_id=(select branch_id from public.purchase_returns order by created_at desc limit 1);
  if v_sales<>11 or v_sales_total<>174280 then raise exception 'Sales returns verification failed: % / %',v_sales,v_sales_total; end if;
  if v_purchase<>9 or v_purchase_total<>70512 then raise exception 'Purchase returns verification failed: % / %',v_purchase,v_purchase_total; end if;
  if (select count(*) from public.sales_return_lines)<>11 then raise exception 'Sales return line count mismatch'; end if;
  if (select count(*) from public.purchase_return_lines)<>9 then raise exception 'Purchase return line count mismatch'; end if;
  raise notice 'Verified sales returns=% total=% purchase returns=% total=%',v_sales,v_sales_total,v_purchase,v_purchase_total;
end
$verify$;

commit;
