-- Idee: cosa è stato fatto e dove si trova, quando una idea viene segnata fatta.
alter table public.app_ideas add column if not exists done_note text;
alter table public.app_ideas add column if not exists done_at timestamptz;
