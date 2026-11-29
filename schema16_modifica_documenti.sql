-- Tutti i membri dell'azienda possono modificare i dati dei documenti (tipo, importo, lavoro collegato)
drop policy if exists doc_update on public.documents;
create policy doc_update on public.documents for update
  using (company_id = my_company()) with check (company_id = my_company());
