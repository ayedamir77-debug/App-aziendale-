create table if not exists public.plan_types (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null,
  label text not null,
  cat text not null,
  color text,
  created_at timestamptz not null default now(),
  unique (company_id, label)
);
alter table public.plan_types enable row level security;
drop policy if exists "plan_types_company_all" on public.plan_types;
create policy "plan_types_company_all" on public.plan_types for all
  using (company_id = public.my_company())
  with check (company_id = public.my_company());
grant select, insert, update, delete on public.plan_types to authenticated;
