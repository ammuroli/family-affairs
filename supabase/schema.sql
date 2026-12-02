-- =====================================================================
-- Family Affairs — schema Supabase
-- Da incollare in Supabase > SQL Editor > New query > Run (tutto insieme).
-- Importi sempre in CENTESIMI (2500 = 25,00 €). Il saldo non si salva:
-- si calcola dai movimenti (vista "saldi").
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. TABELLE
-- ---------------------------------------------------------------------
create table public.casse (
  id   bigint generated always as identity primary key,
  nome text not null unique
);

create table public.categorie (
  id        bigint generated always as identity primary key,
  nome      text not null check (length(trim(nome)) between 1 and 40),
  nascosta  boolean not null default false
);
-- niente doppioni tipo "Bollette" e "bollette"
create unique index categorie_nome_unico on public.categorie (lower(trim(nome)));

create table public.movimenti (
  id                    uuid primary key default gen_random_uuid(), -- di norma lo genera il telefono (coda offline)
  tipo                  text not null check (tipo in ('spesa', 'versamento', 'trasferimento')),
  importo               bigint not null check (importo > 0),        -- centesimi
  data                  date not null default current_date,
  cassa_id              bigint not null references public.casse(id),
  categoria_id          bigint references public.categorie(id),
  cassa_destinazione_id bigint references public.casse(id),
  autore                uuid not null default auth.uid() references auth.users(id),
  nota                  text check (length(nota) <= 200),
  annullato             boolean not null default false,
  creato_il             timestamptz not null default now(),
  -- ogni tipo ha i suoi campi obbligatori
  constraint movimento_coerente check (
       (tipo = 'spesa'         and categoria_id is not null and cassa_destinazione_id is null)
    or (tipo = 'versamento'    and categoria_id is null     and cassa_destinazione_id is null)
    or (tipo = 'trasferimento' and categoria_id is null     and cassa_destinazione_id is not null
                               and cassa_destinazione_id <> cassa_id)
  )
);

create index movimenti_data_idx  on public.movimenti (data desc);
create index movimenti_cassa_idx on public.movimenti (cassa_id);

-- ---------------------------------------------------------------------
-- 2. SALDI (calcolati, mai salvati)
-- ---------------------------------------------------------------------
create view public.saldi with (security_invoker = true) as
select c.id, c.nome,
       coalesce(sum(case
         when m.tipo = 'versamento'    and m.cassa_id = c.id              then  m.importo
         when m.tipo = 'trasferimento' and m.cassa_destinazione_id = c.id then  m.importo
         when m.tipo in ('spesa', 'trasferimento') and m.cassa_id = c.id  then -m.importo
       end), 0)::bigint as saldo
from public.casse c
left join public.movimenti m
       on not m.annullato
      and (m.cassa_id = c.id or m.cassa_destinazione_id = c.id)
group by c.id, c.nome;

-- ---------------------------------------------------------------------
-- 3. SALDO MAI NEGATIVO (controllato dal database)
--    Blocca le casse coinvolte, così due spese inviate nello stesso
--    istante da due telefoni non possono "passare" entrambe.
-- ---------------------------------------------------------------------
create or replace function public.controlla_saldo()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  ids bigint[] := array[new.cassa_id, new.cassa_destinazione_id];
  r   record;
begin
  if tg_op = 'UPDATE' then
    ids := ids || array[old.cassa_id, old.cassa_destinazione_id];
  end if;

  perform 1 from public.casse where id = any(ids) order by id for update;

  for r in select s.nome, s.saldo from public.saldi s where s.id = any(ids) loop
    if r.saldo < 0 then
      raise exception 'Saldo insufficiente nella cassa %', r.nome
        using errcode = 'P0001',
              hint    = 'saldo_insufficiente',
              detail  = json_build_object('cassa', r.nome, 'mancano_centesimi', -r.saldo)::text;
    end if;
  end loop;

  return null;
end;
$$;

create trigger movimenti_controlla_saldo
after insert or update on public.movimenti
for each row execute function public.controlla_saldo();

-- ---------------------------------------------------------------------
-- 4. TOTALI PER CATEGORIA (Tracker: mese, anno, storico, filtro cassa)
--    Esempio mese di ottobre 2026, tutte le casse:
--    select * from totali_per_categoria('2026-10-01', '2026-11-01');
--    Storico solo cassa 2:  select * from totali_per_categoria(null, null, 2);
-- ---------------------------------------------------------------------
create or replace function public.totali_per_categoria(
  p_da    date   default null,   -- incluso
  p_a     date   default null,   -- escluso
  p_cassa bigint default null    -- null = tutte le casse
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
    and (p_da    is null or m.data >= p_da)
    and (p_a     is null or m.data <  p_a)
    and (p_cassa is null or m.cassa_id = p_cassa)
  group by k.id, k.nome
  order by 3 desc;
$$;

-- ---------------------------------------------------------------------
-- 5. SICUREZZA: solo utenti con login, niente accesso anonimo
-- ---------------------------------------------------------------------
alter table public.casse     enable row level security;
alter table public.categorie enable row level security;
alter table public.movimenti enable row level security;

-- Permessi espliciti (dal 2026 Supabase non li dà più in automatico)
revoke all on public.casse, public.categorie, public.movimenti, public.saldi from anon;
grant usage on schema public to authenticated;
grant select                 on public.casse     to authenticated;
grant select, insert         on public.categorie to authenticated;
grant update (nome, nascosta) on public.categorie to authenticated;
grant select, insert         on public.movimenti to authenticated;
-- si può correggere/annullare, ma non cambiare autore o tipo; nessuno può cancellare
grant update (importo, data, cassa_id, categoria_id, cassa_destinazione_id, nota, annullato)
                             on public.movimenti to authenticated;
grant select                 on public.saldi     to authenticated;

revoke execute on function public.controlla_saldo() from public, anon, authenticated;
revoke execute on function public.totali_per_categoria(date, date, bigint) from public, anon;
grant  execute on function public.totali_per_categoria(date, date, bigint) to authenticated;

create policy "leggono gli utenti" on public.casse
  for select to authenticated using (true);

create policy "leggono gli utenti" on public.categorie
  for select to authenticated using (true);
create policy "aggiungono gli utenti" on public.categorie
  for insert to authenticated with check (true);
create policy "modificano gli utenti" on public.categorie
  for update to authenticated using (true) with check (true);

create policy "leggono gli utenti" on public.movimenti
  for select to authenticated using (true);
create policy "inserisce solo a proprio nome" on public.movimenti
  for insert to authenticated with check (autore = (select auth.uid()));
create policy "correggono/annullano gli utenti" on public.movimenti
  for update to authenticated using (true) with check (true);

-- ---------------------------------------------------------------------
-- 6. TEMPO REALE: i telefoni vedono subito le spese degli altri
-- ---------------------------------------------------------------------
alter publication supabase_realtime add table public.movimenti;

-- ---------------------------------------------------------------------
-- 7. DATI INIZIALI
--    (2026-10-18: la cassa "Spesa" è stata rinominata "Cassetto" per non
--     confonderla con la categoria "Spesa"; sul progetto già creato vedi
--     03-cassetto.sql)
-- ---------------------------------------------------------------------
insert into public.casse (nome) values ('Cassetto'), ('Riserva');
insert into public.categorie (nome) values ('Spesa'), ('Schiavi'), ('Bollette'), ('Acqua');
