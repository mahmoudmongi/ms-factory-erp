-- Single-word party names must still produce a Latin two-letter prefix;
-- the original fallback used LEFT() on Arabic text and could leak Arabic
-- letters into the code.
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
    v_prefix := private.party_code_letter(v_name) || private.party_code_letter(substr(v_name, 2));
  end if;
  v_prefix := upper(coalesce(nullif(v_prefix, ''), 'PT'));
  return v_prefix;
end;
$$;

revoke all on function private.party_code_prefix(text, text) from public, anon;
grant execute on function private.party_code_prefix(text, text) to authenticated, service_role;
