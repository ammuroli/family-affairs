-- =====================================================================
-- Family Affairs — rinomina della cassa "Spesa" in "Cassetto"
-- Decisione del 2026-10-18: la cassa si chiamava come la categoria
-- "Spesa". Solo il nome cambia: id, movimenti e saldi restano identici.
-- Da eseguire una volta in Supabase > SQL Editor (ruolo postgres):
-- gli utenti dell'app possono solo leggere le casse.
-- =====================================================================
update public.casse set nome = 'Cassetto' where nome = 'Spesa';

-- Controllo: devono comparire Cassetto e Riserva.
select id, nome from public.casse order by id;
