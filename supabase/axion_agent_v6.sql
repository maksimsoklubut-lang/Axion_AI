-- Apply once to the existing Supabase project. All browser calls use the end-user JWT.
begin;
create table if not exists public.axion_agent_tasks (
  id uuid primary key,
  owner uuid not null default auth.uid() references auth.users(id) on delete cascade,
  chat_id uuid not null,
  rev integer not null default 0 check (rev >= 0),
  title text not null check (length(title) between 1 and 150),
  state jsonb not null check (jsonb_typeof(state) = 'object' and octet_length(state::text) <= 786432),
  updated_at timestamptz not null default now()
);
create index if not exists axion_agent_owner_chat on public.axion_agent_tasks(owner,chat_id,updated_at desc);
create table if not exists public.axion_agent_memory (
  owner uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  note text not null check (length(note) <= 1200)
);
alter table public.axion_agent_tasks enable row level security;
alter table public.axion_agent_memory enable row level security;
revoke all on public.axion_agent_tasks, public.axion_agent_memory from public, anon, authenticated;
grant select, delete on public.axion_agent_tasks to authenticated;
grant insert(id,owner,chat_id,title,state), update(state,rev) on public.axion_agent_tasks to authenticated;
grant select, insert, delete on public.axion_agent_memory to authenticated;
grant update(note,owner) on public.axion_agent_memory to authenticated;
drop policy if exists agent_own_tasks on public.axion_agent_tasks;
create policy agent_own_tasks on public.axion_agent_tasks for all to authenticated
  using (owner=(select auth.uid())) with check (owner=(select auth.uid()));
drop policy if exists agent_own_memory on public.axion_agent_memory;
create policy agent_own_memory on public.axion_agent_memory for all to authenticated
  using (owner=(select auth.uid())) with check (owner=(select auth.uid()));

create or replace function public.axion_agent_checkpoint_guard() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op='INSERT' then
    perform pg_advisory_xact_lock(hashtextextended(new.owner::text, 617));
    if (select count(*) from public.axion_agent_tasks where owner=new.owner)>=100 then
      raise exception 'agent_task_limit';
    end if;
  elsif new.rev <> old.rev+1 then
    raise exception 'agent_revision';
  end if;
  new.updated_at=clock_timestamp();
  return new;
end $$;
drop trigger if exists agent_checkpoint_guard on public.axion_agent_tasks;
create trigger agent_checkpoint_guard before insert or update on public.axion_agent_tasks
for each row execute function public.axion_agent_checkpoint_guard();
commit;
