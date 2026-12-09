-- Replace only YOUR_AXION_EMAIL below with your own confirmed Supabase Auth email.
-- Run after axion_cloud_router_v4.sql. No API key is needed.
begin;
create table if not exists public.axion_cloud_owners (
  user_id uuid primary key references auth.users(id) on delete cascade
);
alter table public.axion_cloud_owners enable row level security;
revoke all on table public.axion_cloud_owners from public, anon, authenticated;
do $$
declare owner_id uuid;
begin
  select id into strict owner_id from auth.users
    where lower(email) = lower('YOUR_AXION_EMAIL') and email_confirmed_at is not null;
  insert into public.axion_cloud_owners(user_id) values(owner_id) on conflict do nothing;
exception when no_data_found then
  raise exception 'Enter your confirmed Axion account email in YOUR_AXION_EMAIL';
end;
$$;
create or replace function public.axion_cloud_reserve(p_user uuid, p_model text, p_input integer)
returns text language plpgsql security definer set search_path = '' as $$
declare t timestamptz; day_start timestamptz; rpm integer; tpm integer; rpd integer;
begin
  if p_user is null or p_input is null or p_input < 1 then return 'invalid'; end if;
  -- 90% of the limits reported by the developer, with additional development-wide caps.
  case p_model
    when 'gemini-3.5-flash-lite' then rpm:=13; tpm:=225000; rpd:=450;
    when 'gemini-3.1-flash-lite' then rpm:=13; tpm:=225000; rpd:=450;
    when 'gemma-4-26b-a4b-it' then rpm:=27; tpm:=14400; rpd:=12960;
    when 'gemma-4-31b-it' then rpm:=27; tpm:=14400; rpd:=12960;
    else return 'invalid';
  end case;
  if p_input > tpm then return 'context_limit'; end if;
  perform pg_catalog.pg_advisory_xact_lock(4276810531::bigint);
  t := clock_timestamp();
  day_start := date_trunc('day', t at time zone 'America/Los_Angeles') at time zone 'America/Los_Angeles';
  if not exists (select 1 from public.axion_cloud_owners where user_id=p_user) then
    if (select count(*) from public.axion_gemini_usage where user_id=p_user and created_at > t - interval '24 hours') >= 5
      or (select count(*) from public.axion_gemini_usage where user_id=p_user and created_at > t - interval '1 minute') >= 2
      then return 'user_quota'; end if;
  end if;
  if (select count(*) from public.axion_gemini_usage where created_at > t - interval '24 hours') >= 100
    or (select count(*) from public.axion_gemini_usage where created_at > t - interval '1 minute') >= 5
    then return 'global_quota'; end if;
  if (select count(*) from public.axion_gemini_usage where model_id=p_model and created_at >= day_start) >= rpd
    or (select count(*) from public.axion_gemini_usage where model_id=p_model and created_at > t - interval '1 minute') >= rpm
    or (select coalesce(sum(input_estimate),0) from public.axion_gemini_usage where model_id=p_model and created_at > t - interval '1 minute') + p_input > tpm
    then return 'model_quota'; end if;
  delete from public.axion_gemini_usage where created_at < t - interval '2 days';
  insert into public.axion_gemini_usage(user_id,created_at,model_id,input_estimate) values (p_user,t,p_model,p_input);
  return 'ok';
end;
$$;
revoke all on function public.axion_cloud_reserve(uuid,text,integer) from public, anon, authenticated;
grant execute on function public.axion_cloud_reserve(uuid,text,integer) to service_role;
commit;
