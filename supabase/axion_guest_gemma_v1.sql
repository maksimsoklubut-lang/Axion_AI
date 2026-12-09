-- Separate guest trial budget: no identities, no prompts, no public table permissions.
begin;
create table if not exists public.axion_guest_gemma_usage (
 request_id uuid primary key default gen_random_uuid(),
 created_at timestamptz not null default now(),
 input_estimate integer not null check(input_estimate between 1 and 12000)
);
alter table public.axion_guest_gemma_usage enable row level security;
revoke all on public.axion_guest_gemma_usage from public,anon,authenticated;
create index if not exists axion_guest_gemma_usage_time on public.axion_guest_gemma_usage(created_at);
create or replace function public.axion_guest_gemma_reserve(p_input integer)
returns text language plpgsql security definer set search_path='' as $axion$
declare t timestamptz;
begin
 if p_input is null or p_input<1 or p_input>12000 then return 'invalid'; end if;
 perform pg_catalog.pg_advisory_xact_lock(4276810534::bigint);
 t:=clock_timestamp();
 delete from public.axion_guest_gemma_usage where created_at<t-interval '2 days';
 if (select count(*) from public.axion_guest_gemma_usage where created_at>t-interval '24 hours')>=100
 or (select count(*) from public.axion_guest_gemma_usage where created_at>t-interval '1 minute')>=5
 or (select coalesce(sum(input_estimate),0) from public.axion_guest_gemma_usage where created_at>t-interval '1 minute')+p_input>12000
 then return 'global_quota'; end if;
 insert into public.axion_guest_gemma_usage(created_at,input_estimate) values(t,p_input);
 return 'ok';
end;
$axion$;
revoke all on function public.axion_guest_gemma_reserve(integer) from public,anon,authenticated;
grant execute on function public.axion_guest_gemma_reserve(integer) to service_role;
commit;
