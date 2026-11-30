-- Sigle imparate dall'IA negli schemi unifilari (per azienda)
create table if not exists public.sigle (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  sigla text not null,
  meaning text not null,
  created_at timestamptz not null default now(),
  unique (company_id, sigla)
);
alter table public.sigle enable row level security;
drop policy if exists sigle_member on public.sigle;
create policy sigle_member on public.sigle for all using (company_id = my_company()) with check (company_id = my_company());
