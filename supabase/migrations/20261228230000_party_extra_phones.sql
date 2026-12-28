-- A party often has more than one working number (owner, workshop, WhatsApp).
-- phones[] holds every number; phone keeps the primary one so existing screens,
-- statements and exports keep working unchanged.
alter table public.parties add column if not exists phones text[] not null default '{}';

update public.parties
   set phones = array[phone]
 where phones = '{}'
   and phone is not null
   and btrim(phone) <> '';

comment on column public.parties.phones is 'كل أرقام الطرف؛ phone يبقى الرقم الأساسي (أول رقم)';
