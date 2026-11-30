-- Tipo documento "schema" (schemi unifilari associati a un lavoro)
alter table public.documents drop constraint if exists documents_kind_check;
alter table public.documents add constraint documents_kind_check
  check (kind in ('foto','bolla','fattura','preventivo','scontrino','conformita','contratto','firma','rapporto','schema','altro'));
