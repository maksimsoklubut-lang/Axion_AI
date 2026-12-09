-- Charge each attempted search, including errors. UTC calendar month.
begin;
create table if not exists public.axion_search_usage (
 request_id uuid primary key,
 user_id uuid not null references auth.users(id) on delete cascade,
 created_at timestamptz not null default now()
);
alter table public.axion_search_usage enable row level security;
revoke all on public.axion_search_usage from public,anon,authenticated;
create index if not exists axion_search_time on public.axion_search_usage(created_at);
create index if not exists axion_search_user_time on public.axion_search_usage(user_id,created_at);
create or replace function public.axion_search_reserve(p_user uuid,p_request uuid)
returns text language plpgsql security definer set search_path='' as $axion$
declare t timestamptz; month_start timestamptz;
begin
 if p_user is null or p_request is null then return 'invalid';end if;
 perform pg_catalog.pg_advisory_xact_lock(4276810534::bigint);
 t:=clock_timestamp();
 month_start:=date_trunc('month',t at time zone 'UTC') at time zone 'UTC';
 delete from public.axion_search_usage where created_at<month_start-interval '2 days';
 if (select count(*) from public.axion_search_usage where created_at>=month_start)>=900
 or (select count(*) from public.axion_search_usage where created_at>t-interval '1 minute')>=10
 or (select count(*) from public.axion_search_usage where user_id=p_user and created_at>t-interval '24 hours')>=20 then return 'quota';end if;
 insert into public.axion_search_usage(request_id,user_id,created_at) values(p_request,p_user,t);
 return 'ok';
end;
$axion$;
revoke all on function public.axion_search_reserve(uuid,uuid) from public,anon,authenticated;
grant execute on function public.axion_search_reserve(uuid,uuid) to service_role;
commit;
