do $diag$
declare
  msg text := '';
  r record;
begin
  for r in
    select 'sales' as kind, d.document_number, d.status, si.posted_at, si.journal_id
    from public.sales_invoices si join public.documents d on d.id = si.document_id
    where si.journal_id in (select id from public.journals where journal_number in ('SI-JV-SI-QA-T08-1', 'PI-JV-PI-QA-T07-1'))
    union all
    select 'purchase', d.document_number, d.status, pi.posted_at, pi.journal_id
    from public.purchase_invoices pi join public.documents d on d.id = pi.document_id
    where pi.journal_id in (select id from public.journals where journal_number in ('SI-JV-SI-QA-T08-1', 'PI-JV-PI-QA-T07-1'))
  loop
    msg := msg || r.kind || ':' || r.document_number || ':status=' || r.status || ':posted=' || coalesce(r.posted_at::text, 'null') || '; ';
  end loop;
  raise exception 'Linked invoices: %', coalesce(nullif(msg, ''), 'none');
end
$diag$;
