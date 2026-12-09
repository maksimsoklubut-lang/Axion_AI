-- Run once in Supabase SQL Editor. No chat contents or API keys are stored here.
begin;
create table if not exists public.axion_gemini_usage (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  created_at timestamptz not null default now()
);
alter table public.axion_gemini_usage enable row level security;
revoke all on public.axion_gemini_usage from public, anon, authenticated;
create index if not exists axion_gemini_usage_time on public.axion_gemini_usage(created_at);
create index if not exists axion_gemini_usage_user_time on public.axion_gemini_usage(user_id,created_at);
create or replace function public.axion_gemini_reserve(p_user uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare t timestamptz;
begin
  if p_user is null then return false; end if;
  perform pg_catalog.pg_advisory_xact_lock(4276810531::bigint);
  t := clock_timestamp();
  -- Global caps: 5 requests/rolling minute, 100/rolling 24h.
  -- Per-account caps: 2/minute, 20/24h. All attempts count, including errors.
  if (select count(*) from public.axion_gemini_usage where created_at > t - interval '1 minute') >= 5
    or (select count(*) from public.axion_gemini_usage where created_at > t - interval '24 hours') >= 100
    or (select count(*) from public.axion_gemini_usage where user_id=p_user and created_at > t - interval '1 minute') >= 2
    or (select count(*) from public.axion_gemini_usage where user_id=p_user and created_at > t - interval '24 hours') >= 20
  then return false; end if;
  delete from public.axion_gemini_usage where created_at < t - interval '2 days';
  insert into public.axion_gemini_usage(user_id,created_at) values (p_user,t);
  return true;
end;
$$;
revoke all on function public.axion_gemini_reserve(uuid) from public, anon, authenticated;
grant execute on function public.axion_gemini_reserve(uuid) to service_role;
commit;
