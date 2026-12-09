-- Independent Z.ai guard; does not replace existing Google quota RPC.
begin;
create table if not exists public.axion_zai_usage (
  request_id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  lease_until timestamptz
);
alter table public.axion_zai_usage enable row level security;
revoke all on public.axion_zai_usage from public, anon, authenticated;
create index if not exists axion_zai_user_time on public.axion_zai_usage(user_id, created_at);
create or replace function public.axion_zai_reserve(p_user uuid, p_request uuid, p_input integer)
returns text language plpgsql security definer set search_path = '' as $$
declare t timestamptz;
begin
  if p_user is null or p_request is null or p_input is null or p_input < 1 then return 'invalid'; end if;
  if p_input > 100000 then return 'context_limit'; end if;
  perform pg_catalog.pg_advisory_xact_lock(4276810532::bigint);
  t := clock_timestamp();
  delete from public.axion_zai_usage where created_at < t - interval '2 days';
  if exists (select 1 from public.axion_zai_usage where lease_until > t) then return 'concurrency_limit'; end if;
  if (select count(*) from public.axion_zai_usage where user_id=p_user and created_at > t - interval '24 hours') >= 100
    or (select count(*) from public.axion_zai_usage where user_id=p_user and created_at > t - interval '1 minute') >= 10
    then return 'user_quota'; end if;
  insert into public.axion_zai_usage(request_id,user_id,created_at,lease_until)
    values(p_request,p_user,t,t+interval '120 seconds');
  return 'ok';
end;
$$;
create or replace function public.axion_zai_release(p_request uuid)
returns void language sql security definer set search_path = '' as $$
  update public.axion_zai_usage set lease_until=null where request_id=p_request;
$$;
revoke all on function public.axion_zai_reserve(uuid,uuid,integer) from public, anon, authenticated;
revoke all on function public.axion_zai_release(uuid) from public, anon, authenticated;
grant execute on function public.axion_zai_reserve(uuid,uuid,integer) to service_role;
grant execute on function public.axion_zai_release(uuid) to service_role;
commit;
