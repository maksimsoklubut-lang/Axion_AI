-- Service-only Google key store; AES-GCM AAD includes the google provider prefix. Run once in Supabase SQL Editor.
begin;
create table if not exists public.axion_google_keys (
  owner uuid primary key references auth.users(id) on delete cascade,
  ciphertext text not null check(length(ciphertext) between 20 and 2048),
  mode text not null default 'personal' check(mode in ('personal','shared','paused')),
  updated_at timestamptz not null default now(),
  personal_attempts bigint not null default 0,
  community_attempts bigint not null default 0
);
alter table public.axion_google_keys add column if not exists advanced_allowed boolean not null default false;
alter table public.axion_google_keys enable row level security;
revoke all on table public.axion_google_keys from public, anon, authenticated;
grant select,insert,update,delete on table public.axion_google_keys to service_role;
-- Single atomic allocation: UPDATE locks the row, so a committed revoke prevents new allocations.
-- No quota retry, no automatic key rotation. Counter counts allocated attempts, not successful replies.
create or replace function public.axion_take_google_key(p_owner uuid,p_requester uuid,p_shared boolean)
returns table(ciphertext text) language sql security invoker set search_path='' as $axion$
  update public.axion_google_keys k set
    personal_attempts=k.personal_attempts+case when p_shared then 0 else 1 end,
    community_attempts=k.community_attempts+case when p_shared then 1 else 0 end
  where k.owner=p_owner and (
    (p_shared is true and p_requester<>p_owner and k.mode='shared') or
    (p_shared is false and p_requester=p_owner and k.mode in ('personal','shared'))
  )
  returning k.ciphertext;
$axion$;
revoke all on function public.axion_take_google_key(uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function public.axion_take_google_key(uuid,uuid,boolean) to service_role;

-- Separate atomic gate for advanced model requests; revocation blocks new allocations.
create or replace function public.axion_take_google_advanced_key(p_owner uuid,p_requester uuid,p_shared boolean)
returns table(ciphertext text) language sql security invoker set search_path='' as $axion$
  update public.axion_google_keys k set
    personal_attempts=k.personal_attempts+case when p_shared then 0 else 1 end,
    community_attempts=k.community_attempts+case when p_shared then 1 else 0 end
  where k.owner=p_owner and k.advanced_allowed is true and (
    (p_shared is true and p_requester<>p_owner and k.mode='shared') or
    (p_shared is false and p_requester=p_owner and k.mode in ('personal','shared'))
  )
  returning k.ciphertext;
$axion$;
revoke all on function public.axion_take_google_advanced_key(uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function public.axion_take_google_advanced_key(uuid,uuid,boolean) to service_role;
commit;
