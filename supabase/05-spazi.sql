-- =====================================================================
-- Family Affairs — 05 · spazi Famiglia e Personale (2026-10-19)
-- Da incollare in Supabase > SQL Editor > New query > Run (tutto insieme).
-- PRIMA fai il backup CSV dall'app (Tracker > Scarica backup).
--
-- Cosa fa: crea lo spazio "Famiglia" e ci mette dentro casse, categorie e
-- movimenti di oggi. Ogni cassa, categoria e movimento appartiene a uno
-- spazio; lo spazio Personale (script 06) lo vede solo il suo proprietario.
--
-- È compatibile con l'app di oggi: se un movimento o una categoria arriva
-- senza spazio, il database lo mette da solo nello spazio giusto.
-- Lo spazio Personale di Anna NON si crea qui: si crea con
-- 06-spazio-personale.sql DOPO aver pubblicato la nuova app.
-- Tutto o niente: se un passaggio fallisce non cambia nulla.
-- =====================================================================
begin;

-- ---------------------------------------------------------------------
-- 1. SPAZI: uno solo condiviso (Famiglia, senza proprietario) e al
--    massimo uno personale per ogni membro.
-- ---------------------------------------------------------------------
create table public.spazi (
  id           bigint generated always as identity primary key,
  nome         text not null check (length(trim(nome)) between 1 and 40),
  proprietario uuid null unique references public.membri(user_id)
);
-- un solo spazio senza proprietario: Famiglia
create unique index spazi_una_sola_famiglia on public.spazi ((true)) where proprietario is null;

insert into public.spazi (nome) values ('Famiglia');

-- Vero se chi chiama è un membro e lo spazio è Famiglia oppure il suo
-- Personale. Usata da tutte le regole RLS qui sotto.
create function public.posso_usare_spazio(p_spazio bigint)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.membri m where m.user_id = (select auth.uid()))
     and exists (select 1 from public.spazi s
                 where s.id = p_spazio
                   and (s.proprietario is null or s.proprietario = (select auth.uid())));
$$;
revoke execute on function public.posso_usare_spazio(bigint) from public, anon;
grant  execute on function public.posso_usare_spazio(bigint) to authenticated;

-- ---------------------------------------------------------------------
-- 2. CASSE: spazio e dati che oggi sono scritti nell'app
--    (sottotitolo, preposizioni per frasi come «dal Cassetto», icona, ordine)
-- ---------------------------------------------------------------------
alter table public.casse
  add column spazio_id   bigint references public.spazi(id),
  add column sottotitolo text check (length(sottotitolo) <= 60),
  add column prep_da     text check (length(prep_da) between 1 and 10),
  add column prep_in     text check (length(prep_in) between 1 and 10),
  add column prep_a      text check (length(prep_a)  between 1 and 10),
  add column icona       text check (icona ~ '^[a-z-]{1,30}$'),
  add column ordine      smallint check (ordine in (1, 2));

update public.casse set spazio_id = (select id from public.spazi where proprietario is null);
update public.casse set sottotitolo = 'Per tutti i giorni',    prep_da = 'dal',   prep_in = 'nel',   prep_a = 'al',
                        icona = 'carrello',    ordine = 1 where nome = 'Cassetto';
update public.casse set sottotitolo = 'Emergenze e risparmio', prep_da = 'dalla', prep_in = 'nella', prep_a = 'alla',
                        icona = 'salvadanaio', ordine = 2 where nome = 'Riserva';

-- Se una cassa non avesse ricevuto i valori, qui lo script si ferma (e non cambia nulla).
alter table public.casse
  alter column spazio_id set not null,
  alter column prep_da   set not null,
  alter column prep_in   set not null,
  alter column prep_a    set not null,
  alter column icona     set not null,
  alter column ordine    set not null;

-- Il nome è unico dentro lo spazio (Contanti e Carta possono esistere in
-- più spazi personali). Al massimo due casse per spazio: ordine 1 e 2.
alter table public.casse drop constraint casse_nome_key;
alter table public.casse
  add constraint casse_nome_per_spazio   unique (spazio_id, nome),
  add constraint casse_ordine_per_spazio unique (spazio_id, ordine),
  add constraint casse_id_spazio         unique (id, spazio_id);

-- ---------------------------------------------------------------------
-- 3. CATEGORIE: ogni spazio ha le sue
-- ---------------------------------------------------------------------
alter table public.categorie add column spazio_id bigint references public.spazi(id);
update public.categorie set spazio_id = (select id from public.spazi where proprietario is null);
alter table public.categorie alter column spazio_id set not null;

drop index public.categorie_nome_unico;
-- niente doppioni tipo "Bollette" e "bollette" nello stesso spazio
create unique index categorie_nome_unico on public.categorie (spazio_id, lower(trim(nome)));
alter table public.categorie add constraint categorie_id_spazio unique (id, spazio_id);

-- L'app di oggi aggiunge categorie senza spazio: vanno in Famiglia.
create function public.categoria_spazio_predefinito()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.spazio_id is null then
    select id into new.spazio_id from public.spazi where proprietario is null;
  end if;
  return new;
end;
$$;
revoke execute on function public.categoria_spazio_predefinito() from public, anon, authenticated;

create trigger categorie_spazio_predefinito
before insert on public.categorie
for each row execute function public.categoria_spazio_predefinito();

-- ---------------------------------------------------------------------
-- 4. MOVIMENTI: lo spazio è quello della cassa; un movimento non può
--    mischiare casse o categorie di spazi diversi.
-- ---------------------------------------------------------------------
alter table public.movimenti add column spazio_id bigint references public.spazi(id);

-- I movimenti esistenti vanno tutti in Famiglia. I saldi non cambiano,
-- quindi il controllo del saldo si sospende solo per questo passaggio.
alter table public.movimenti disable trigger movimenti_controlla_saldo;
update public.movimenti set spazio_id = (select id from public.spazi where proprietario is null);
alter table public.movimenti enable trigger movimenti_controlla_saldo;

alter table public.movimenti alter column spazio_id set not null;
create index movimenti_spazio_idx on public.movimenti (spazio_id, data desc);

alter table public.movimenti
  add constraint movimenti_cassa_stesso_spazio
      foreign key (cassa_id, spazio_id) references public.casse (id, spazio_id),
  add constraint movimenti_destinazione_stesso_spazio
      foreign key (cassa_destinazione_id, spazio_id) references public.casse (id, spazio_id),
  add constraint movimenti_categoria_stesso_spazio
      foreign key (categoria_id, spazio_id) references public.categorie (id, spazio_id);

-- L'app di oggi non manda lo spazio: lo si ricava dalla cassa.
create function public.movimento_spazio_da_cassa()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.spazio_id is null then
    select c.spazio_id into new.spazio_id from public.casse c where c.id = new.cassa_id;
  end if;
  return new;
end;
$$;
revoke execute on function public.movimento_spazio_da_cassa() from public, anon, authenticated;

create trigger movimenti_spazio_da_cassa
before insert on public.movimenti
for each row execute function public.movimento_spazio_da_cassa();

-- ---------------------------------------------------------------------
-- 5. SALDI: stessa vista, con lo spazio della cassa
--    Il trigger controlla_saldo non cambia: lavora per cassa, blocca le
--    casse coinvolte (for update) e legge questa vista; le chiavi qui
--    sopra garantiscono che le due casse di un trasferimento siano dello
--    stesso spazio.
-- ---------------------------------------------------------------------
create or replace view public.saldi with (security_invoker = true) as
select c.id, c.nome,
       coalesce(sum(case
         when m.tipo = 'versamento'    and m.cassa_id = c.id              then  m.importo
         when m.tipo = 'trasferimento' and m.cassa_destinazione_id = c.id then  m.importo
         when m.tipo in ('spesa', 'trasferimento') and m.cassa_id = c.id  then -m.importo
       end), 0)::bigint as saldo,
       c.spazio_id
from public.casse c
left join public.movimenti m
       on not m.annullato
      and (m.cassa_id = c.id or m.cassa_destinazione_id = c.id)
group by c.id, c.nome, c.spazio_id;

-- ---------------------------------------------------------------------
-- 6. TOTALI PER CATEGORIA: nuovo parametro facoltativo p_spazio
--    select * from totali_per_categoria('2026-10-01', '2026-11-01', null, 1);
-- ---------------------------------------------------------------------
drop function public.totali_per_categoria(date, date, bigint);
create function public.totali_per_categoria(
  p_da     date   default null,   -- incluso
  p_a      date   default null,   -- escluso
  p_cassa  bigint default null,   -- null = tutte le casse
  p_spazio bigint default null    -- null = tutti gli spazi che puoi vedere
)
returns table (categoria_id bigint, categoria text, totale bigint, numero bigint)
language sql
stable
set search_path = ''
as $$
  select k.id, k.nome, sum(m.importo)::bigint, count(*)
  from public.movimenti m
  join public.categorie k on k.id = m.categoria_id
  where m.tipo = 'spesa'
    and not m.annullato
    and (p_da     is null or m.data >= p_da)
    and (p_a      is null or m.data <  p_a)
    and (p_cassa  is null or m.cassa_id = p_cassa)
    and (p_spazio is null or m.spazio_id = p_spazio)
  group by k.id, k.nome
  order by 3 desc;
$$;
revoke execute on function public.totali_per_categoria(date, date, bigint, bigint) from public, anon;
grant  execute on function public.totali_per_categoria(date, date, bigint, bigint) to authenticated;

-- ---------------------------------------------------------------------
-- 7. SICUREZZA: ognuno vede Famiglia e il proprio Personale, niente altro
-- ---------------------------------------------------------------------
alter table public.spazi enable row level security;

-- Permessi espliciti, come in schema.sql. spazio_id non è modificabile.
revoke all on public.spazi, public.casse, public.categorie, public.movimenti, public.saldi from anon;
grant select                  on public.spazi     to authenticated;
grant select                  on public.casse     to authenticated;
grant select, insert          on public.categorie to authenticated;
grant update (nome, nascosta) on public.categorie to authenticated;
grant select, insert          on public.movimenti to authenticated;
grant update (importo, data, cassa_id, categoria_id, cassa_destinazione_id, nota, annullato)
                              on public.movimenti to authenticated;
grant select                  on public.saldi     to authenticated;

drop policy "leggono i membri"                   on public.casse;
drop policy "leggono i membri"                   on public.categorie;
drop policy "aggiungono i membri"                on public.categorie;
drop policy "modificano i membri"                on public.categorie;
drop policy "leggono i membri"                   on public.movimenti;
drop policy "inserisce un membro a proprio nome" on public.movimenti;
drop policy "correggono/annullano i membri"      on public.movimenti;

create policy "vede i propri spazi" on public.spazi
  for select to authenticated using (public.posso_usare_spazio(id));

create policy "leggono nel proprio spazio" on public.casse
  for select to authenticated using (public.posso_usare_spazio(spazio_id));

create policy "leggono nel proprio spazio" on public.categorie
  for select to authenticated using (public.posso_usare_spazio(spazio_id));
create policy "aggiungono nel proprio spazio" on public.categorie
  for insert to authenticated with check (public.posso_usare_spazio(spazio_id));
create policy "modificano nel proprio spazio" on public.categorie
  for update to authenticated
  using (public.posso_usare_spazio(spazio_id)) with check (public.posso_usare_spazio(spazio_id));

create policy "leggono nel proprio spazio" on public.movimenti
  for select to authenticated using (public.posso_usare_spazio(spazio_id));
create policy "inserisce a proprio nome nel proprio spazio" on public.movimenti
  for insert to authenticated
  with check (autore = (select auth.uid()) and public.posso_usare_spazio(spazio_id));
create policy "correggono/annullano nel proprio spazio" on public.movimenti
  for update to authenticated
  using (public.posso_usare_spazio(spazio_id)) with check (public.posso_usare_spazio(spazio_id));

commit;

-- ---------------------------------------------------------------------
-- CONTROLLI (devono dare i risultati scritti accanto)
-- ---------------------------------------------------------------------
-- 1 riga: Famiglia, senza proprietario
select id, nome, proprietario from public.spazi order by id;
-- Cassetto e Riserva in Famiglia, con preposizioni e icone; saldi come prima
select c.ordine, c.nome, c.sottotitolo, c.prep_da, c.prep_in, c.prep_a, c.icona, s.saldo
from public.casse c join public.saldi s on s.id = c.id order by c.spazio_id, c.ordine;
-- 0: nessuna categoria o movimento fuori da uno spazio
select (select count(*) from public.categorie where spazio_id is null) as categorie_senza_spazio,
       (select count(*) from public.movimenti where spazio_id is null) as movimenti_senza_spazio;
