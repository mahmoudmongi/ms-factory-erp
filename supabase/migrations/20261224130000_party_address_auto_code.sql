-- Party address plus server-generated party codes.
-- Codes use the first letters of the first two name words (Arabic letters are
-- transliterated) and a per-prefix sequence: MK-001, MK-002, ...
alter table public.parties add column if not exists address text;

create or replace function private.party_code_letter(p_word text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_char text;
  v_letter text;
begin
  if p_word is null then return ''; end if;
  for i in 1..char_length(p_word) loop
    v_char := substr(p_word, i, 1);
    v_letter := upper(translate(v_char, 'اأإآةبتثجحخدذرزسشصضطظعغفقكلمنهويىءئؤ', 'AAAAHBTTJHKDDRZSSSDTZAGFQKLMNHWYYAYW'));
    if v_letter ~ '^[A-Z]$' then return v_letter; end if;
  end loop;
  return '';
end;
$$;

create or replace function private.party_code_prefix(p_name_ar text, p_name_en text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_name text := btrim(coalesce(nullif(btrim(p_name_ar), ''), nullif(btrim(p_name_en), ''), ''));
  v_words text[];
  v_prefix text;
begin
  if v_name = '' then return 'PT'; end if;
  v_words := regexp_split_to_array(regexp_replace(v_name, '\s+', ' ', 'g'), ' ');
  if array_length(v_words, 1) >= 2 then
    v_prefix := private.party_code_letter(v_words[1]) || private.party_code_letter(v_words[2]);
  else
    v_prefix := left(regexp_replace(v_name, '[^[:alpha:]]', '', 'g'), 2);
  end if;
  v_prefix := upper(coalesce(nullif(v_prefix, ''), 'PT'));
  return v_prefix;
end;
$$;

create or replace function private.generate_party_code(p_organization_id uuid, p_name_ar text, p_name_en text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_prefix text;
  v_seq integer;
  v_code text;
begin
  v_prefix := private.party_code_prefix(p_name_ar, p_name_en);
  perform pg_advisory_xact_lock(hashtext(p_organization_id::text || ':' || v_prefix));
  select coalesce(max(split_part(upper(party_code), '-', 2)::int), 0) + 1
    into v_seq
    from public.parties
   where organization_id = p_organization_id
     and upper(party_code) ~ ('^' || v_prefix || '-[0-9]+$');
  if v_seq is null or v_seq < 1 then v_seq := 1; end if;
  v_code := v_prefix || '-' || lpad(v_seq::text, 3, '0');
  return v_code;
end;
$$;

create or replace function private.set_party_code()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.party_code is null or btrim(new.party_code) = '' then
    new.party_code := private.generate_party_code(new.organization_id, new.name_ar, new.name_en);
  end if;
  new.party_code := upper(btrim(new.party_code));
  return new;
end;
$$;

drop trigger if exists parties_set_code on public.parties;
create trigger parties_set_code
before insert on public.parties
for each row execute function private.set_party_code();

revoke all on function private.party_code_letter(text) from public, anon;
revoke all on function private.party_code_prefix(text, text) from public, anon;
revoke all on function private.generate_party_code(uuid, text, text) from public, anon;
revoke all on function private.set_party_code() from public, anon;
grant execute on function private.party_code_letter(text) to authenticated, service_role;
grant execute on function private.party_code_prefix(text, text) to authenticated, service_role;
grant execute on function private.generate_party_code(uuid, text, text) to authenticated, service_role;
grant execute on function private.set_party_code() to authenticated, service_role;
