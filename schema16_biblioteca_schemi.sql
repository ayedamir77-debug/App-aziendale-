-- Schemi di collegamento nelle schede della biblioteca (immagini in docs/<azienda>/lib/)
alter table public.library add column if not exists schemas jsonb not null default '[]'::jsonb;
