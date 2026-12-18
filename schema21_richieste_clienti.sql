-- Richieste dei clienti dalla pagina pubblica (richiesta.html).
-- NON ancora applicato: va eseguito solo dopo l'ok di Amir.
-- I clienti non toccano mai questa tabella: scrivono solo tramite la funzione "richiesta-cliente" (che usa la chiave di servizio).
create table if not exists public.client_requests (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null,
  kind text not null check (kind in ('preventivo','intervento','informazione')),
  name text not null,
  phone text not null,
  message text not null,
  status text not null default 'new' check (status in ('new','done')),
  ip_hash text,
  created_at timestamptz not null default now()
);
create index if not exists client_requests_company_idx on public.client_requests (company_id, created_at desc);
create index if not exists client_requests_ip_idx on public.client_requests (ip_hash, created_at desc);

alter table public.client_requests enable row level security;

-- Le vede e le gestisce solo il titolare della sua azienda.
drop policy if exists "client_requests_owner_sel" on public.client_requests;
create policy "client_requests_owner_sel" on public.client_requests for select
  using (company_id = public.my_company() and exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'owner'));
drop policy if exists "client_requests_owner_upd" on public.client_requests;
create policy "client_requests_owner_upd" on public.client_requests for update
  using (company_id = public.my_company() and exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'owner'))
  with check (company_id = public.my_company());
drop policy if exists "client_requests_owner_del" on public.client_requests;
create policy "client_requests_owner_del" on public.client_requests for delete
  using (company_id = public.my_company() and exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'owner'));
-- Nessuna policy di insert: dal browser nessuno può scrivere direttamente.
