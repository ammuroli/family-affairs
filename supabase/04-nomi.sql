-- =====================================================================
-- Cassa Famiglia — 04 · nomi dei membri (2026-10-18)
-- Da incollare in Supabase > SQL Editor > New query > Run.
-- Serve a mostrare "Registrato da: Mario" al posto di "Un altro familiare".
--
-- Tabella separata da "membri": la policy di "membri" fa vedere a ognuno
-- solo la propria riga, e una policy che leggesse "membri" dentro "membri"
-- andrebbe in ricorsione. "profili" invece si appoggia a "membri".
-- =====================================================================

create table public.profili (
  user_id uuid primary key references public.membri(user_id) on delete cascade,
  nome    text not null check (length(trim(nome)) between 1 and 40)
);
alter table public.profili enable row level security;

-- Solo lettura dall'app; i nomi si cambiano da qui (SQL Editor).
revoke all on public.profili from anon;
grant select on public.profili to authenticated;

create policy "leggono i membri" on public.profili
  for select to authenticated
  using (exists (select 1 from public.membri where user_id = (select auth.uid())));

insert into public.profili (user_id, nome)
select u.id, v.nome
from auth.users u
join (values
  ('mario@example.com',   'Mario'),
  ('luca@example.com',  'Luca'),
  ('anna@example.com',  'Anna')
) as v(email, nome) on lower(u.email) = v.email
join public.membri m on m.user_id = u.id;

-- Controllo: devono uscire 3 righe.
select p.nome, u.email
from public.profili p
join auth.users u on u.id = p.user_id
order by p.nome;

-- Per un nuovo utente in futuro (dopo la riga in "membri"):
--   insert into public.profili (user_id, nome)
--   select id, 'Nome' from auth.users where email = 'nuova@email.it';
