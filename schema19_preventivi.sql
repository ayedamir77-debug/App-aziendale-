-- preventivi: sconto, prezzo manodopera orario, condizioni di pagamento
alter table public.quotes add column if not exists discount numeric not null default 0,
  add column if not exists hourly numeric,
  add column if not exists payment text,
  add column if not exists show_sections boolean not null default true;
