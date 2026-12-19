-- Blocco appunti: disegni di case (muri, punti luce, prese, interruttori).
-- NON ancora applicato: va eseguito solo dopo l'ok di Amir.
create table if not exists public.floor_plans (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null,
  client_id uuid references public.clients(id) on delete set null,
  title text not null,
  data jsonb not null default '{"walls":[],"items":[]}'::jsonb,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists floor_plans_company_idx on public.floor_plans (company_id, updated_at desc);
alter table public.floor_plans enable row level security;
drop policy if exists "floor_plans_company_all" on public.floor_plans;
create policy "floor_plans_company_all" on public.floor_plans for all
  using (company_id = public.my_company())
  with check (company_id = public.my_company());
