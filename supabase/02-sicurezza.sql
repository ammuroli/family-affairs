-- =====================================================================
-- Cassa Famiglia — 02 · correzioni Security Advisor (2026-10-18)
-- Da incollare in Supabase > SQL Editor > New query > Run.
-- Va eseguito DOPO aver creato i 3 utenti (li copia nella lista membri).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. LISTA MEMBRI: solo questi utenti vedono e toccano i dati.
--    Protegge anche se un giorno le registrazioni venissero riaperte
--    per errore o si attivassero i login anonimi.
-- ---------------------------------------------------------------------
create table public.membri (
  user_id uuid primary key references auth.users(id) on delete cascade
);
alter table public.membri enable row level security;
grant select on public.membri to authenticated;          -- ognuno vede solo la propria riga
create policy "vedo solo me stesso" on public.membri
  for select to authenticated using (user_id = (select auth.uid()));

insert into public.membri (user_id) select id from auth.users;
-- Per aggiungere in futuro un utente:
--   insert into public.membri (user_id) select id from auth.users where email = 'nuova@email.it';

-- ---------------------------------------------------------------------
-- 2. POLICY: "true" sostituito da "è un membro"
-- ---------------------------------------------------------------------
drop policy "leggono gli utenti"              on public.casse;
drop policy "leggono gli utenti"              on public.categorie;
drop policy "aggiungono gli utenti"           on public.categorie;
drop policy "modificano gli utenti"           on public.categorie;
drop policy "leggono gli utenti"              on public.movimenti;
drop policy "inserisce solo a proprio nome"   on public.movimenti;
drop policy "correggono/annullano gli utenti" on public.movimenti;

create policy "leggono i membri" on public.casse
  for select to authenticated
  using (exists (select 1 from public.membri where user_id = (select auth.uid())));

create policy "leggono i membri" on public.categorie
  for select to authenticated
  using (exists (select 1 from public.membri where user_id = (select auth.uid())));
create policy "aggiungono i membri" on public.categorie
  for insert to authenticated
  with check (exists (select 1 from public.membri where user_id = (select auth.uid())));
create policy "modificano i membri" on public.categorie
  for update to authenticated
  using      (exists (select 1 from public.membri where user_id = (select auth.uid())))
  with check (exists (select 1 from public.membri where user_id = (select auth.uid())));

create policy "leggono i membri" on public.movimenti
  for select to authenticated
  using (exists (select 1 from public.membri where user_id = (select auth.uid())));
create policy "inserisce un membro a proprio nome" on public.movimenti
  for insert to authenticated
  with check (autore = (select auth.uid())
              and exists (select 1 from public.membri where user_id = (select auth.uid())));
create policy "correggono/annullano i membri" on public.movimenti
  for update to authenticated
  using      (exists (select 1 from public.membri where user_id = (select auth.uid())))
  with check (exists (select 1 from public.membri where user_id = (select auth.uid())));

-- ---------------------------------------------------------------------
-- 3. Funzione creata da "Enable automatic RLS": nessuno deve poterla
--    chiamare dall'API. L'RLS automatica continua a funzionare.
-- ---------------------------------------------------------------------
revoke execute on function public.rls_auto_enable() from public, anon, authenticated;
