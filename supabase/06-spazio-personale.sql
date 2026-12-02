-- =====================================================================
-- Family Affairs — 06 · spazio Personale di Anna (2026-10-19)
-- Da incollare in Supabase > SQL Editor > New query > Run.
--
-- ORDINE: solo DOPO 05-spazi.sql e DOPO aver pubblicato la nuova app.
-- Con l'app vecchia ancora sul telefono, Anna vedrebbe casse e
-- categorie personali mescolate a quelle di famiglia.
--
-- Crea lo spazio "Personale" visibile solo a lei, con le casse Contanti e
-- Carta (saldo 0: il primo versamento si fa dall'app) e le sue categorie.
-- Gli altri membri non lo vedono né dall'app né dall'API; l'amministratore
-- del progetto Supabase può comunque leggerlo dal pannello.
--
-- PER IL PERSONALE DI UN ALTRO MEMBRO: esegui di nuovo questo script
-- cambiando solo l'email qui sotto in 'mario@example.com'.
-- =====================================================================
begin;

do $$
declare
  v_email      constant text := 'anna@example.com';   -- ← l'unica riga da cambiare
  v_utente     uuid;
  v_spazio     bigint;
begin
  select m.user_id into v_utente
  from auth.users u
  join public.membri m on m.user_id = u.id
  where lower(u.email) = v_email;
  if v_utente is null then
    raise exception 'Nessun membro con email %: controlla l''email e la riga in "membri".', v_email;
  end if;

  insert into public.spazi (nome, proprietario) values ('Personale', v_utente)
  returning id into v_spazio;

  insert into public.casse (spazio_id, nome, sottotitolo, prep_da, prep_in, prep_a, icona, ordine) values
    (v_spazio, 'Contanti', 'Nel portafoglio',         'dai',   'nei',   'ai',   'banconote', 1),
    (v_spazio, 'Carta',    'Bancomat e carta',        'dalla', 'nella', 'alla', 'carta',     2);

  -- In quest'ordine compaiono nell'app.
  insert into public.categorie (spazio_id, nome)
  select v_spazio, t.nome
  from unnest(array['Farmacia', 'Sport', 'Abbigliamento', 'Uscite e svago', 'Auto', 'Varie'])
       with ordinality as t(nome, posizione)
  order by t.posizione;
end;
$$;

commit;

-- ---------------------------------------------------------------------
-- CONTROLLI
-- ---------------------------------------------------------------------
-- 2 righe: Famiglia (senza proprietario) e Personale di Anna
select s.id, s.nome, u.email as proprietario
from public.spazi s left join auth.users u on u.id = s.proprietario
order by s.id;
-- 4 casse: Cassetto e Riserva in Famiglia, Contanti e Carta nel Personale (saldo 0)
select sp.nome as spazio, c.ordine, c.nome, c.prep_da, c.icona, sa.saldo
from public.casse c
join public.spazi sp on sp.id = c.spazio_id
join public.saldi sa on sa.id = c.id
order by c.spazio_id, c.ordine;
-- 6 categorie del Personale, nell'ordine dell'app
select k.id, k.nome
from public.categorie k join public.spazi sp on sp.id = k.spazio_id
where sp.proprietario is not null
order by k.id;
