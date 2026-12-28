-- A sales invoice posted with a zero (or negative) line price records revenue that
-- never reaches 1200 or the income statement, and silently wrecks every margin and
-- cost-of-sales figure afterwards. Drafts stay free (a zero price is a valid
-- placeholder while the price is being negotiated); the guard fires only when the
-- invoice becomes posted, whichever writer performs the transition.
create or replace function private.assert_sales_invoice_prices(p_document_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_doc public.documents;
  v_bad text;
begin
  select * into v_doc from public.documents where id = p_document_id;
  if not found or v_doc.document_type <> 'sales_invoice' or v_doc.status <> 'posted' then
    return;
  end if;
  if not exists (select 1 from public.document_lines where document_id = p_document_id) then
    return;
  end if;
  select string_agg(format('%s × %s @ %s', coalesce(nullif(l.legacy_source_item_name, ''), 'line'), l.quantity, l.unit_price), ' | ')
    into v_bad
  from public.document_lines l
  where l.document_id = p_document_id
    and (coalesce(l.unit_price, 0) <= 0 or coalesce(l.line_total, 0) < 0);
  if v_bad is not null then
    raise exception 'لا يمكن ترحيل فاتورة بيع % بسعر صفر أو سالب (%). صحّح سعر البنود أولاً. / cannot post sales invoice % with a zero or negative line price (%).',
      v_doc.document_number, v_bad, v_doc.document_number, v_bad
      using errcode = '23514';
  end if;
end;
$$;

create or replace function private.trg_assert_sales_invoice_prices()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.assert_sales_invoice_prices(new.id);
  return null;
end;
$$;

drop trigger if exists documents_assert_sales_prices on public.documents;
create constraint trigger documents_assert_sales_prices
after insert or update on public.documents
deferrable initially deferred
for each row execute function private.trg_assert_sales_invoice_prices();

comment on function private.assert_sales_invoice_prices(uuid) is
'يمنع ترحيل فاتورة بيع فيها سطر بسعر صفر أو سالب؛ المسودات لا تُفحص';

revoke all on function private.assert_sales_invoice_prices(uuid) from public, anon;
revoke all on function private.trg_assert_sales_invoice_prices() from public, anon;
