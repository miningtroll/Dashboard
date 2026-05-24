create table if not exists public.app_state (
  user_id text not null,
  namespace text not null,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (user_id, namespace)
);

alter table public.app_state enable row level security;

create policy "service role can manage app state"
on public.app_state
for all
using (auth.role() = 'service_role')
with check (auth.role() = 'service_role');
