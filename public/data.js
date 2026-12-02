/* Family Affairs — collegamento a Supabase (accesso e dati).
   Nel client ci sono solo l'indirizzo del progetto e la chiave PUBBLICA:
   i dati sono protetti dalle regole RLS (solo i membri autenticati).
   La chiave service_role non deve MAI comparire qui. */
'use strict';
const FamilyData = (() => {
  const PROJECT_URL = 'https://YOUR-PROJECT-REF.supabase.co';
  const PUBLIC_KEY = 'sb_publishable_YOUR_PUBLISHABLE_KEY';
  const STORAGE_KEY = 'family-affairs-auth';
  const PAGE = 1000; // righe massime per richiesta (limite predefinito di Supabase)

  const client = window.supabase.createClient(PROJECT_URL, PUBLIC_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: STORAGE_KEY }
  });

  let userId = null;
  let myName = 'Tu';
  const walletId = new Map();
  const walletName = new Map();
  const categoryId = new Map();
  const categoryName = new Map();

  function offline(error) {
    return !navigator.onLine || error instanceof TypeError || /fetch|network|load failed/i.test(String(error?.message || ''));
  }
  // Traduce gli errori tecnici in frasi semplici; conserva i dati utili all'interfaccia.
  function friendly(error) {
    if (error?.friendly) return error;
    const result = new Error('Qualcosa non ha funzionato. Riprova tra poco.');
    result.friendly = true;
    if (offline(error)) {
      result.message = 'Nessuna connessione a internet. Riprova quando torna la rete.';
      result.offline = true;
    } else if (error?.hint === 'saldo_insufficiente') {
      let detail = {};
      try { detail = JSON.parse(error.details || '{}'); } catch { /* messaggio generico */ }
      result.wallet = detail.cassa;
      result.missing = Number(detail.mancano_centesimi) || 0;
      result.message = `L’operazione porterebbe ${detail.cassa || 'una cassa'} sotto zero.`;
    } else if (['PGRST301', 'PGRST303', '42501'].includes(error?.code) || error?.status === 401) {
      result.message = 'L’accesso è scaduto. Entra di nuovo con email e password.';
      result.auth = true;
    } else if (error?.code === '23505') {
      result.message = 'Esiste già una voce con questo nome.';
      result.duplicate = true;
    }
    return result;
  }
  const check = ({ data, error }) => { if (error) throw friendly(error); return data; };

  async function session() {
    const { data } = await client.auth.getSession();
    userId = data.session?.user.id || null;
    return data.session;
  }
  // Senza rete il rinnovo della sessione può fallire: se una sessione è salvata
  // sul telefono l'app resta aperta e mostra gli ultimi dati conosciuti.
  function hasStoredSession() {
    try { return Boolean(localStorage.getItem(STORAGE_KEY)); } catch { return false; }
  }

  async function signIn(email, password) {
    let response;
    try { response = await client.auth.signInWithPassword({ email: email.trim(), password }); }
    catch (error) { throw friendly(error); }
    const { data, error } = response;
    if (error) {
      const result = friendly(error);
      if (error.code === 'invalid_credentials' || error.status === 400) result.message = 'Email o password non corretti. Controlla e riprova.';
      if (error.status === 429) result.message = 'Troppi tentativi. Aspetta qualche minuto e riprova.';
      throw result;
    }
    userId = data.user.id;
    const member = check(await client.from('membri').select('user_id').eq('user_id', userId).maybeSingle());
    if (!member) {
      await client.auth.signOut({ scope: 'local' });
      const result = new Error('Questo account non è abilitato a Family Affairs.');
      result.friendly = true;
      throw result;
    }
  }

  async function signOut() {
    await client.auth.signOut({ scope: 'local' }).catch(() => {});
    userId = null;
    loadedSpace = null;
  }

  function onSignedOut(callback) {
    client.auth.onAuthStateChange(event => { if (event === 'SIGNED_OUT') callback(); });
  }

  async function allMovements(spaceId) {
    const rows = [];
    for (let from = 0; ; from += PAGE) {
      const page = check(await client.from('movimenti')
        .select('id, tipo, importo, data, cassa_id, categoria_id, cassa_destinazione_id, autore, nota, annullato, creato_il')
        .eq('spazio_id', spaceId)
        .order('creato_il', { ascending: true }).order('id', { ascending: true })
        .range(from, from + PAGE - 1));
      rows.push(...page);
      if (page.length < PAGE) return rows;
    }
  }

  // Spazio dei dati caricati per ultimo: casse e categorie qui sopra sono le sue.
  let loadedSpace = null;

  // Carica gli spazi visibili e i dati di uno spazio (se manca o non è più
  // visibile: Famiglia), già nel formato usato dall'interfaccia.
  async function load(spaceId) {
    try {
      const spazi = check(await client.from('spazi').select('id, nome, proprietario').order('id'));
      const chosen = spazi.find(s => s.id === spaceId) || spazi.find(s => s.proprietario === null);
      if (!chosen) {
        const result = new Error('Nessuno spazio disponibile per questo account.');
        result.friendly = true;
        throw result;
      }
      const [casse, categorie, movimenti, profili] = await Promise.all([
        client.from('casse').select('id, nome, sottotitolo, prep_da, prep_in, prep_a, icona, ordine').eq('spazio_id', chosen.id).order('ordine').then(check),
        client.from('categorie').select('id, nome, nascosta').eq('spazio_id', chosen.id).order('id').then(check),
        allMovements(chosen.id),
        // Nomi dei membri (tabella "profili", 04-nomi.sql): se mancano si usano "Tu" e "Un altro familiare".
        client.from('profili').select('user_id, nome').then(({ data, error }) => error ? [] : data)
      ]);
      const names = new Map(profili.map(p => [p.user_id, p.nome]));
      myName = names.get(userId) || 'Tu';
      walletId.clear(); walletName.clear(); categoryId.clear(); categoryName.clear();
      for (const c of casse) { walletId.set(c.nome, c.id); walletName.set(c.id, c.nome); }
      for (const k of categorie) { categoryId.set(k.nome, k.id); categoryName.set(k.id, k.nome); }
      loadedSpace = chosen.id;
      return {
        spaces: spazi.map(s => ({ id: s.id, name: s.nome, personal: s.proprietario !== null })),
        space: chosen.id,
        wallets: casse.map(c => ({ name: c.nome, subtitle: c.sottotitolo || '', prep: { da: c.prep_da, in: c.prep_in, a: c.prep_a }, icon: c.icona })),
        categories: categorie.filter(k => !k.nascosta).map(k => k.nome),
        movements: movimenti.map(m => ({
          id: m.id, type: m.tipo, amount: Number(m.importo), date: m.data,
          wallet: walletName.get(m.cassa_id) || '',
          to: m.cassa_destinazione_id ? walletName.get(m.cassa_destinazione_id) || '' : '',
          category: m.categoria_id ? categoryName.get(m.categoria_id) || '' : '',
          author: names.get(m.autore) || (m.autore === userId ? 'Tu' : 'Un altro familiare'),
          note: m.nota || '', cancelled: m.annullato
        }))
      };
    } catch (error) { throw friendly(error); }
  }

  function stale() {
    const result = new Error('Dati non aggiornati: chiudi e riapri l’app, poi riprova.');
    result.friendly = true;
    return result;
  }
  function toRow(m) {
    if (!walletId.has(m.wallet) || (m.to && !walletId.has(m.to)) || (m.category && !categoryId.has(m.category))) throw stale();
    return {
      importo: m.amount, data: m.date, cassa_id: walletId.get(m.wallet),
      categoria_id: m.type === 'spesa' ? categoryId.get(m.category) : null,
      cassa_destinazione_id: m.type === 'trasferimento' ? walletId.get(m.to) : null,
      nota: m.note ? m.note.slice(0, 200) : null, annullato: Boolean(m.cancelled)
    };
  }

  // Nuovo movimento (id generato dal telefono) oppure correzione/annullamento.
  // Se il nuovo movimento esiste già (23505: il primo invio era arrivato ma la
  // risposta si è persa), lo si aggiorna con i valori attuali invece di duplicarlo.
  // Lo spazio si manda solo in inserimento: dopo non è modificabile.
  async function save(m, isNew, spaceId) {
    if (spaceId !== loadedSpace) throw stale();
    const row = toRow(m);
    try {
      if (isNew) {
        const { error } = await client.from('movimenti').insert({ id: m.id, tipo: m.type, spazio_id: spaceId, ...row });
        if (error?.code === '23505') check(await client.from('movimenti').update(row).eq('id', m.id));
        else check({ error });
      } else check(await client.from('movimenti').update(row).eq('id', m.id));
    } catch (error) { throw friendly(error); }
  }

  async function addCategory(name, spaceId) {
    if (spaceId !== loadedSpace) throw stale();
    try {
      const created = check(await client.from('categorie').insert({ nome: name, spazio_id: spaceId }).select('id, nome').single());
      // Se nel frattempo sono stati caricati i dati di un altro spazio, la categoria
      // non va nelle sue mappe: arriverà con il prossimo caricamento del suo spazio.
      if (loadedSpace === spaceId) {
        categoryId.set(created.nome, created.id);
        categoryName.set(created.id, created.nome);
      }
      return created.nome;
    } catch (error) {
      const result = friendly(error);
      if (result.duplicate) result.message = 'Questa categoria esiste già. Scegli un altro nome.';
      throw result;
    }
  }

  // Tempo reale: avvisa quando un familiare aggiunge o modifica un movimento
  // dello spazio aperto. Cambiando spazio il canale si chiude e si riapre.
  let channel = null;
  let channelSpace = null;
  function subscribe(spaceId, onChange) {
    if (channel && channelSpace === spaceId) return;
    unsubscribe();
    channelSpace = spaceId;
    channel = client.channel(`movimenti-spazio-${spaceId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'movimenti', filter: `spazio_id=eq.${spaceId}` }, () => onChange())
      .subscribe();
  }
  function unsubscribe() {
    if (channel) client.removeChannel(channel);
    channel = null;
    channelSpace = null;
  }

  return Object.freeze({ myName: () => myName, session, hasStoredSession, signIn, signOut, onSignedOut, load, save, addCategory, subscribe, unsubscribe });
})();
