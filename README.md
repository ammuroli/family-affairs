# Family Affairs

PWA per tenere traccia delle spese della cassa comune di una famiglia: due casse (**Cassetto** per i giorni normali e **Riserva** per emergenze e risparmio), versamenti, trasferimenti, riepilogo per mese e anno e backup in CSV.

> Questo repository contiene il codice dell'app con **dati e credenziali di esempio**. Per usarla serve il tuo progetto Supabase (vedi sotto).

## Caratteristiche
- Installabile su iPhone e Android, si riapre anche senza rete grazie al service worker.
- Accesso con email e password, registrazioni chiuse: gli utenti li crei tu dal pannello Supabase.
- Dati sincronizzati in tempo reale tra i telefoni (Supabase Realtime).
- Sicurezza nel database: **Row Level Security** su ogni tabella, solo i membri autenticati leggono e scrivono, saldo mai negativo controllato dal database.
- Importi salvati in centesimi, saldi calcolati dai movimenti (nessun saldo salvato che possa andare fuori sincronia).
- Spazi: uno condiviso (Famiglia) e uno personale visibile solo al proprietario.

## Architettura
![Architettura di Family Affairs: accesso riservato ai membri approvati, spazio Famiglia e Personale, dati su Supabase con RLS e tempo reale](docs/architettura.png)

Il file `docs/architettura.html` contiene la stessa mappa in versione interattiva.

## Stack
HTML, CSS e JavaScript senza framework né CDN. Supabase per accesso e database (`@supabase/supabase-js` incluso in `public/vendor/`, licenza MIT). Hosting statico (qui Netlify, vedi `netlify.toml` e `public/_headers`).

## Come provarla
1. Crea un progetto su [Supabase](https://supabase.com). Alla creazione lascia **spento** *Automatically expose new tables* e **acceso** *Enable automatic RLS*.
2. In *Authentication* chiudi le registrazioni e crea gli utenti a mano.
3. In *SQL Editor* esegui, in quest'ordine, gli script di `supabase/`: `schema.sql`, `02-sicurezza.sql`, `03-cassetto.sql`, `04-nomi.sql`, `05-spazi.sql`, poi `06-spazio-personale.sql` se vuoi lo spazio personale. Negli script ci sono email e nomi di esempio (`mario@example.com`, …): sostituiscili con quelli reali.
4. In `public/data.js` inserisci l'URL del progetto e la chiave **pubblica** (`sb_publishable_…`). La chiave `service_role` (o `sb_secret_…`) non va mai messa nel codice.
5. Servi la cartella `public/` con un qualsiasi server statico (per esempio `npx serve public`).

## Test
`node test/verifica.cjs` (nessuna dipendenza). Controlla tra l'altro che nel client non ci siano chiavi segrete, che la versione mostrata coincida con quella del service worker e la logica di saldi e trasferimenti.

## Licenza
MIT, vedi `LICENSE`. La libreria Supabase in `public/vendor/` ha la sua licenza (`supabase-LICENSE.txt`).
