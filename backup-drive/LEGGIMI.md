# Backup notturno su Google Drive

Ogni notte (03:30) GitHub Actions salva su Drive, nella cartella scelta, tutto in ordine come nell'app:

- `Lavori/<Privati|Aziende|Comuni|Condomini|Altri>/<Cliente>/`
  - `Dati cliente e fatturazione.txt`, cartella `Impianti/` (un file per impianto; la password non è nel testo)
  - `<Lavoro>/` con: `Scheda lavoro.txt` (stato, date, squadra, ore totali), `Materiali.csv`, `Rapportini/`, `Bolle/`, `Fatture/`, `Preventivi/`, `Foto/`, `Schemi/`, `Altro/`
- `Magazzino/<Categoria>/Articoli ….csv` e `Magazzino/Ore di lavoro/` (rapportini e riepilogo ore del magazzino)
- `Biblioteca/<Categoria>/<Marca>/` (file) e `Biblioteca/Elenco schede.csv`
- `Magazzino/Bolle/<Negozio>/` (bolle senza lavoro o sul lavoro Magazzino), `Documenti senza lavoro/` (il resto e `Bolle divise tra più lavori/`)
- `Altri dati/` un file CSV per sezione: Mezzi, Spese, Ferie, Garanzie, Chat, Ore e presenze, Fatture emesse…
- `Altri file/` (file dell'archivio non collegati a nulla)
- `_Sicurezza/sistema-completo-AAAA-MM-GG.sql.gz`: TUTTO il database in un file (struttura, regole, funzioni, accessi, tutte le tabelle). Non serve la password del database: usa la funzione `backup_sistema` (schema25_backup_sistema.sql). `_Sicurezza/programma-app-….zip`: il programma dell'app.
- `Altri file/Originali/`: le foto prima della scansione
- `_Sicurezza/`: copia completa per il ripristino (`backup-light-project-AAAA-MM-GG.json.gz`, `db-public-….sql.gz`, `db-sistema-utenti-….sql.gz`), ultimi 30

Regole: i file (foto, bolle, PDF) si copiano una sola volta; se nell'app li sposti di lavoro, al backup successivo vengono SPOSTATI nella cartella giusta (mai duplicati). I testi e i CSV si aggiornano solo se cambiano. Niente viene cancellato da Drive, tranne la sostituzione di un testo/CSV con la sua versione nuova e le copie di sicurezza più vecchie di 30.

Il codice dell'app e delle funzioni è già in questo repository GitHub.
Non salvabili (si rifanno a mano): i segreti di Supabase (GEMINI_API_KEY, GEMINI_MODEL).

## Segreti GitHub necessari (Settings → Secrets and variables → Actions)
SUPABASE_URL, SUPABASE_SERVICE_KEY, SUPABASE_DB_URL, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN, DRIVE_FOLDER_ID

## Ripristino
Un nuovo progetto Supabase vuoto: `gunzip` di `sistema-completo-*.sql.gz`, poi `psql "indirizzo" -v ON_ERROR_STOP=1 -f file.sql` (rimette tutto, anche gli accessi), poi i file nel bucket `docs`. In alternativa importare `db-public-*.sql.gz` (gunzip, poi psql), rimettere i file di `files/` nel bucket `docs` (il nome usa `__` al posto di `/`).

## Secondo e terzo account Google (facoltativi)
Aggiungere i segreti `GOOGLE_REFRESH_TOKEN_2` e `DRIVE_FOLDER_ID_2` (e per il terzo `_3`). Se presenti, il backup viene caricato anche lì.
Client ID/secret possono essere gli stessi; per usarne di diversi aggiungere `GOOGLE_CLIENT_ID_2` e `GOOGLE_CLIENT_SECRET_2`.
Il workflow li legge: vedi `.github/workflows/backup.yml`.

## Tasto "Backup su Drive adesso" nell'app
Funzione Supabase `backup-now` (cartella supabase/functions/backup-now). Serve un segreto su Supabase: `GITHUB_TOKEN`, un token GitHub "fine-grained" solo per questo repository con permesso Actions: Read and write. Solo il titolare può usarla. Il tasto è in Menu → Backup.

## Lavori: In corso / Completati
Dentro ogni cliente i lavori sono divisi in `Da fare`, `In corso`, `Completati`. In ogni lavoro il backup crea `Riepilogo lavoro.xlsx` e `Riepilogo lavoro.pdf`.
- Lavoro in corso: i due file si rifanno a ogni backup se qualcosa è cambiato.
- Lavoro completato: la versione finale si crea una volta sola e poi non viene più toccata (puoi modificarla a PC).
