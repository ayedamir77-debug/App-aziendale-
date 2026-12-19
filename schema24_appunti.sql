alter table public.floor_plans add column if not exists kind text not null default 'pianta';
alter table public.floor_plans add column if not exists body text;
