-- Independent conservative test budget; not NVIDIA's published quota.
begin;
create table if not exists public.axion_nvidia_usage (
 request_id uuid primary key,
 user_id uuid not null references auth.users(id) on delete cascade,
 created_at timestamptz not null default now()
);
alter table public.axion_nvidia_usage enable row level security;
revoke all on public.axion_nvidia_usage from public, anon, authenticated;
create index if not exists axion_nvidia_usage_time on public.axion_nvidia_usage(created_at);
create index if not exists axion_nvidia_user_time on public.axion_nvidia_usage(user_id,created_at);
create or replace function public.axion_nvidia_reserve(p_user uuid,p_request uuid,p_input integer)
returns text language plpgsql security definer set search_path='' as $axion$
declare t timestamptz;
begin
 if p_user is null or p_request is null or p_input is null or p_input<1 then return 'invalid'; end if;
 if p_input>32000 then return 'context_limit'; end if;
 perform pg_catalog.pg_advisory_xact_lock(4276810533::bigint);
 t:=clock_timestamp();
 delete from public.axion_nvidia_usage where created_at<t-interval '2 days';
 if (select count(*) from public.axion_nvidia_usage where created_at>t-interval '24 hours')>=100
 or (select count(*) from public.axion_nvidia_usage where created_at>t-interval '1 minute')>=5 then return 'global_quota'; end if;
 if (select count(*) from public.axion_nvidia_usage where user_id=p_user and created_at>t-interval '24 hours')>=50
 or (select count(*) from public.axion_nvidia_usage where user_id=p_user and created_at>t-interval '1 minute')>=3 then return 'user_quota'; end if;
 insert into public.axion_nvidia_usage(request_id,user_id,created_at) values(p_request,p_user,t);
 return 'ok';
end;
$axion$;
revoke all on function public.axion_nvidia_reserve(uuid,uuid,integer) from public,anon,authenticated;
grant execute on function public.axion_nvidia_reserve(uuid,uuid,integer) to service_role;
commit;
