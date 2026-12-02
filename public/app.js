'use strict';
(() => {
  const M = CassaModel;
  const D = FamilyData;
  // Ultimi dati scaricati: una copia per spazio, più l'elenco degli spazi.
  const CACHE_PREFIX = 'family-affairs-ultimi-dati';
  const SPACES_KEY = 'family-affairs-spazi';
  const $ = selector => document.querySelector(selector);
  const $$ = selector => [...document.querySelectorAll(selector)];
  const escape = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const formatDate = date => new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(`${date}T12:00:00`));
  const now = new Date();
  const state = {
    spaces: [], space: null, wallets: [], movements: [], categories: [], signedIn: false, offline: false, syncedAt: null,
    period: 'month', year: now.getFullYear(), month: now.getMonth() + 1, wallet: 'Tutte',
    transferSource: '', editId: null, detailId: null, last: null, errorBack: 'spesa', route: ''
  };
  const titles = { home: 'Home', login: 'Accesso', spesa: 'Nuova spesa', categoria: 'Nuova categoria', conferma: 'Conferma', errore: 'Saldo insufficiente', tracker: 'Tracker', versamento: 'Versamento', trasferimento: 'Trasferimento', dettaglio: 'Dettaglio movimento' };
  const forms = { spesa: 'expense', versamento: 'deposit', trasferimento: 'transfer' };
  let dialogAction = null;
  // Id della nuova operazione in compilazione: resta lo stesso se il salvataggio
  // va ripetuto (rete instabile), così la stessa spesa non viene registrata due volte.
  const draftIds = {};
  // Casse dello spazio attivo: nomi e preposizioni arrivano dal database.
  const walletNames = () => M.names(state.wallets);
  const balances = () => M.balances(state.movements, state.wallets);
  const prep = (kind, wallet) => M.prep(state.wallets, kind, wallet);
  const activeSpace = () => state.spaces.find(s => s.id === state.space);
  // Spazio senza casse sul telefono: primo caricamento in corso (nessuna copia salvata).
  const loading = () => state.wallets.length === 0;
  // Scritture in corso (movimento, correzione, annullamento, categoria): finché ce n'è
  // una, lo spazio non si cambia. Così la risposta torna nello spazio che l'ha chiesta.
  let writing = 0;
  async function write(task) {
    writing++;
    renderSpace();
    try { return await task(); }
    finally { writing--; renderSpace(); }
  }
  // Icone locali delle casse (chiave «icona» nel database).
  const icons = {
    carrello: 'M2 3h3l3 13h11l3-10H6M9 20h.01M18 20h.01',
    salvadanaio: 'M18 7l2-4-5 2H9a6 6 0 0 0-6 6v4l3 2v4h3v-3h7v3h3v-5l3-2v-4h-3M9 8h5M17 10h.01M3 10H1',
    banconote: 'M2 6h20v12H2zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6M6 9v.01M18 15v.01',
    carta: 'M2 5h20v14H2zM2 10h20M6 15h4',
    portafoglio: 'M3 7h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h12v4M16 13h.01'
  };
  const capital = text => text.charAt(0).toUpperCase() + text.slice(1);

  function announce(message) { $('#live-status').textContent = message; }
  // Identificativo generato dal telefono (servirà anche alla coda offline).
  function newId() {
    if (crypto.randomUUID) return crypto.randomUUID();
    const b = crypto.getRandomValues(new Uint8Array(16));
    b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
    const h = [...b].map(x => x.toString(16).padStart(2, '0')).join('');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  }
  // Ultimi dati scaricati, salvati sul telefono: senza rete l'app mostra questi.
  function storeCache() {
    if (state.space === null) return;
    try {
      localStorage.setItem(`${CACHE_PREFIX}-${state.space}`, JSON.stringify({ wallets: state.wallets, movements: state.movements, categories: state.categories, syncedAt: state.syncedAt }));
      localStorage.setItem(SPACES_KEY, JSON.stringify(state.spaces));
    } catch { /* spazio non disponibile */ }
  }
  function restoreCache(spaceId) {
    try {
      const cached = JSON.parse(localStorage.getItem(`${CACHE_PREFIX}-${spaceId}`) || 'null');
      Object.assign(state, { wallets: cached?.wallets || [], movements: cached?.movements || [], categories: cached?.categories || [], syncedAt: cached?.syncedAt || null });
      return Boolean(cached);
    } catch { return false; }
  }
  // Avvio senza rete: elenco degli spazi salvato, si parte sempre da Famiglia.
  function restoreSpaces() {
    try {
      const spaces = JSON.parse(localStorage.getItem(SPACES_KEY) || '[]');
      const family = spaces.find(s => !s.personal);
      if (!family) return;
      Object.assign(state, { spaces, space: family.id });
      restoreCache(family.id);
    } catch { /* si aspetta la rete */ }
  }
  // Cancella le copie di tutti gli spazi (e quella delle versioni precedenti, senza spazio).
  // Copia di uno spazio non più affidabile: si riscarica alla prossima apertura.
  function dropCache(spaceId) { try { localStorage.removeItem(`${CACHE_PREFIX}-${spaceId}`); } catch { /* niente da fare */ } }
  function clearCache() {
    try {
      for (const key of Object.keys(localStorage)) if (key.startsWith(CACHE_PREFIX) || key === SPACES_KEY) localStorage.removeItem(key);
    } catch { /* niente da fare */ }
  }
  function renderSync() {
    const box = $('#sync-status');
    if (!state.signedIn || !state.offline) { box.hidden = true; return; }
    const when = state.syncedAt ? new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).format(new Date(state.syncedAt)) : null;
    box.textContent = when ? `Senza connessione: vedi i dati aggiornati al ${when}. Per salvare serve internet.` : 'Senza connessione: per vedere e salvare i dati serve internet.';
    box.hidden = false;
  }
  // Scarica i dati veri da Supabase e aggiorna la schermata aperta.
  // Se nel frattempo l'utente ha cambiato spazio, si riscarica quello nuovo.
  async function loadCurrent() {
    for (;;) {
      const asked = state.space;
      const data = await D.load(asked);
      if (state.space === asked) return data;
    }
  }
  let refreshing = null;
  function refresh() {
    if (!state.signedIn) return Promise.resolve();
    refreshing ??= loadCurrent().then(data => {
      Object.assign(state, data, { offline: false, syncedAt: new Date().toISOString() });
      if (!state.wallets.some(w => w.name === state.wallet)) state.wallet = 'Tutte';
      storeCache();
      D.subscribe(state.space, refreshSoon);
    }).catch(error => {
      if (error.auth) { signedOut('L’accesso è scaduto. Entra di nuovo con email e password.'); return; }
      state.offline = true;
    }).finally(() => { refreshing = null; refreshView(); });
    return refreshing;
  }
  let refreshTimer = null;
  function refreshSoon() { clearTimeout(refreshTimer); refreshTimer = setTimeout(refresh, 400); }
  // Aggiorna i numeri senza spostare l'utente né toccare i moduli in compilazione.
  function refreshView() {
    renderSync();
    renderSpace();
    renderBalances();
    if (state.route === 'tracker') renderTracker();
    if (state.route === 'dettaglio') renderDetail();
    if (state.route === 'conferma') renderSuccess();
    renderOpenForm();
  }
  // Scelte di cassa e categoria del modulo aperto: si ridisegnano quando arrivano
  // i dati, lasciando importo, data, nota e la scelta già fatta (se esiste ancora).
  function renderOpenForm() {
    if (state.route === 'spesa') { renderWallets('expense'); renderCategories(); }
    if (state.route === 'versamento') renderWallets('deposit');
    if (state.route === 'trasferimento') renderTransfer();
  }
  function signedOut(message = '') {
    D.unsubscribe();
    Object.assign(state, { signedIn: false, offline: false, spaces: [], space: null, wallets: [], movements: [], categories: [], syncedAt: null, last: null, editId: null, wallet: 'Tutte' });
    clearCache();
    renderSpace();
    const error = $('#login-error');
    error.textContent = message;
    error.hidden = !message;
    go('login');
  }
  function signedIn() {
    state.signedIn = true;
  }
  // Spazio attivo: colore, nome nell'intestazione e selettore Famiglia | Personale
  // (il selettore e il nome compaiono solo a chi ha più di uno spazio).
  function renderSpace() {
    const space = activeSpace();
    document.body.dataset.spazio = space?.personal ? 'personale' : 'famiglia';
    $('meta[name="theme-color"]').content = space?.personal ? '#285a43' : '#00507d';
    const view = M.spaceSwitch(state.spaces, state.space);
    document.body.classList.toggle('con-spazi', view.visible);
    $('#space-label').textContent = space?.name || '';
    $('#space-label').hidden = !view.visible;
    $$('[data-space-switch]').forEach(box => {
      box.hidden = !view.visible;
      box.innerHTML = view.visible ? view.buttons.map(b => `<button type="button" data-space="${escape(b.id)}" aria-pressed="${b.pressed}"${writing ? ' disabled' : ''}>${escape(b.name)}</button>`).join('') : '';
    });
    $$('[data-space-busy]').forEach(note => { note.hidden = !view.visible || !writing; });
  }
  function switchSpace(id) {
    if (writing) return;
    enterSpace(id);
  }
  function enterSpace(id) {
    if (id === state.space || !state.spaces.some(s => s.id === id)) return;
    Object.assign(state, { space: id, wallet: 'Tutte', editId: null, last: null });
    // Le bozze appartengono allo spazio lasciato: il prossimo movimento avrà un id nuovo.
    for (const type of Object.keys(draftIds)) delete draftIds[type];
    restoreCache(id);
    refreshView();
    announce(`Ora sei nello spazio ${activeSpace().name}.`);
    refresh();
  }
  function go(route) {
    if (location.hash.slice(1) === route) renderRoute();
    else location.hash = route;
  }
  function summary(target, entries) {
    $(target).innerHTML = entries.map(([key, value]) => `<div><dt>${escape(key)}</dt><dd>${escape(value)}</dd></div>`).join('');
  }
  function choices(target, name, options, selected, withBalances = false) {
    const totals = balances();
    const html = loading()
      ? '<p class="notice" role="status">Caricamento dei dati di questo spazio…</p>'
      : options.map((value, i) => `<label class="choice ${withBalances ? '' : `category-${i % 4}`}"><input type="radio" name="${name}" value="${escape(value)}" ${value === selected ? 'checked' : ''} required><span>${escape(value)}${withBalances ? `<small>Saldo: ${escape(M.money(totals[value]))}</small>` : ''}</span></label>`).join('');
    // Uguale a quello già mostrato: niente da ridisegnare (il fuoco resta dov'è).
    const parsed = document.createElement('template');
    parsed.innerHTML = html;
    if ($(target).innerHTML !== parsed.innerHTML) $(target).innerHTML = html;
  }
  function renderWallets(prefix) {
    const names = walletNames();
    const checked = $(`#${prefix}-wallets input:checked`)?.value;
    choices(`#${prefix}-wallets`, 'wallet', names, names.includes(checked) ? checked : names[0], true);
  }
  function renderCategories(selected = $('#expense-categories input:checked')?.value) {
    // Una scelta che non esiste più nello spazio (dopo un cambio) torna alla prima; in modifica si lascia com'è.
    choices('#expense-categories', 'category', state.categories, state.categories.includes(selected) || state.editId ? selected : state.categories[0]);
  }
  // Home: una scheda per cassa dello spazio, nell'ordine del database.
  function renderBalances() {
    // Senza casse (primo caricamento dello spazio) i pulsanti che aprono un modulo aspettano.
    $$('[data-needs-wallets]').forEach(link => {
      link.dataset.label ??= link.innerHTML;
      if (loading()) { link.setAttribute('aria-disabled', 'true'); link.textContent = 'Caricamento…'; }
      else if (link.hasAttribute('aria-disabled')) { link.removeAttribute('aria-disabled'); link.innerHTML = link.dataset.label; }
    });
    const totals = balances();
    $('#balance-cards').innerHTML = state.wallets.map((w, i) => `<article class="card balance-card"><h2><span class="icon-tile ${i ? 'lavender' : 'blue'}" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="${icons[w.icon] || icons.portafoglio}"/></svg></span><span>${escape(w.name)}${w.subtitle ? `<span class="subtitle">${escape(w.subtitle)}</span>` : ''}</span></h2><p class="balance${i ? '' : ' primary'}">${escape(M.money(totals[w.name]))}</p><p class="available"><span aria-hidden="true">✓</span> Saldo disponibile</p></article>`).join('');
  }
  function renderFilters() {
    $('#wallet-filters').innerHTML = ['Tutte', ...walletNames()].map(name => `<button type="button" data-wallet="${escape(name)}" aria-pressed="${name === state.wallet}">${escape(name)}</button>`).join('');
  }
  function renderTransfer() {
    const names = walletNames();
    if (!names.includes(state.transferSource)) state.transferSource = names[1] ?? names[0] ?? '';
    const source = state.transferSource;
    const destination = names.find(w => w !== source) || '';
    const totals = balances();
    $('#transfer-source').textContent = loading() ? 'Caricamento…' : source;
    $('#transfer-destination').textContent = loading() ? 'Caricamento…' : destination;
    $('#transfer-source-balance').textContent = loading() ? '' : `Saldo: ${M.money(totals[source] || 0)}`;
    $('#transfer-destination-balance').textContent = loading() ? '' : `Saldo: ${M.money(totals[destination] || 0)}`;
  }
  function resetForm(type) {
    const prefix = forms[type];
    delete draftIds[type];
    $(`#${prefix}-form`).reset();
    $(`#${prefix}-date`).value = M.today();
    $(`#${prefix}-error`).hidden = true;
    $(`#${prefix}-save`).disabled = false;
    $(`#${prefix}-save`).textContent = type === 'spesa' ? '✓ Salva spesa' : type === 'versamento' ? '✓ Salva versamento' : '⇄ Sposta soldi';
    if (type === 'spesa') { $('#expense-title').textContent = 'Nuova spesa'; renderCategories(); }
    // Il trasferimento parte dalla seconda cassa verso la prima, come prima degli spazi.
    if (type === 'trasferimento') { state.transferSource = walletNames()[1] ?? ''; renderTransfer(); }
    else renderWallets(prefix);
  }
  function renderTracker() {
    const selected = M.filtered(state.movements, state.period, state.year, state.month, state.wallet);
    const expenses = selected.filter(m => m.type === 'spesa');
    const total = expenses.reduce((sum, m) => sum + m.amount, 0);
    const label = state.period === 'all' ? 'Tutti gli anni' : state.period === 'year' ? String(state.year) : new Intl.DateTimeFormat('it-IT', { month: 'long', year: 'numeric' }).format(new Date(state.year, state.month - 1, 1));
    $('#period-label').textContent = label;
    $('.period-buttons').hidden = state.period === 'all';
    $('#period-prev').disabled = state.year <= 1900 && (state.period !== 'month' || state.month === 1);
    $('#period-next').disabled = state.year >= 9999 && (state.period !== 'month' || state.month === 12);
    $('#total-label').textContent = `Totale uscite ${state.period === 'month' ? 'del mese' : state.period === 'year' ? 'dell’anno' : 'dello storico'}`;
    $('#expense-total').textContent = M.money(total);
    $('#breakdown-title').textContent = state.period === 'month' ? 'Ripartizione spese' : state.period === 'year' ? 'Spese mese per mese' : 'Confronto tra anni';
    $$('[data-period]').forEach(el => el.setAttribute('aria-pressed', String(el.dataset.period === state.period)));
    renderFilters();
    let groups;
    if (state.period === 'month') groups = state.categories.map(category => [category, expenses.filter(m => m.category === category).reduce((sum, m) => sum + m.amount, 0)]);
    else if (state.period === 'year') groups = Array.from({ length: 12 }, (_, i) => [new Intl.DateTimeFormat('it-IT', { month: 'long' }).format(new Date(state.year, i, 1)), expenses.filter(m => Number(m.date.slice(5, 7)) === i + 1).reduce((sum, m) => sum + m.amount, 0)]);
    else groups = [...new Set(selected.map(m => m.date.slice(0, 4)))].sort().map(year => [year, expenses.filter(m => m.date.startsWith(year)).reduce((sum, m) => sum + m.amount, 0)]);
    $('#breakdown').innerHTML = total ? groups.map(([label, amount], i) => {
      const percent = Math.round(amount / total * 100);
      return `<div class="bar-row category-${i % 4}"><div class="bar-label"><strong>${escape(label)}</strong><span>${escape(M.money(amount))} (${percent}%)</span></div><div class="bar-track" aria-hidden="true"><div class="bar-fill" style="width:${amount / total * 100}%"></div></div></div>`;
    }).join('') : '<p class="hint">Nessuna spesa in questo periodo per la cassa selezionata.</p>';
    const movements = [...selected].reverse().sort((a, b) => b.date.localeCompare(a.date));
    $('#movements').innerHTML = movements.length ? movements.map(m => {
      const title = m.note || (m.type === 'spesa' ? m.category : m.type === 'versamento' ? 'Versamento' : 'Trasferimento');
      return `<a class="movement" href="#dettaglio/${encodeURIComponent(m.id)}"><span><strong>${escape(title)}</strong><small>${escape(formatDate(m.date))} · ${escape(m.wallet)}${m.to ? ` → ${escape(m.to)}` : ''}</small></span><span class="movement-amount ${m.type === 'versamento' ? 'income' : ''}">${m.type === 'spesa' ? '−' : m.type === 'versamento' ? '+' : '⇄'}${escape(M.money(m.amount))}</span></a>`;
    }).join('') : '<p class="notice">Nessun movimento per questo periodo e questa cassa.</p>';
  }
  function renderDetail() {
    const movement = state.movements.find(m => m.id === state.detailId);
    if (!movement) { go('tracker'); return; }
    $('#detail-category').textContent = movement.type === 'spesa' ? movement.category : movement.type === 'versamento' ? 'Versamento' : 'Trasferimento';
    $('#detail-amount').textContent = `${movement.type === 'spesa' ? '−' : movement.type === 'versamento' ? '+' : ''}${M.money(movement.amount)}`;
    summary('#detail-summary', [
      ['Cassa', movement.wallet], ...(movement.to ? [['Destinazione', movement.to]] : []),
      ['Data', formatDate(movement.date)], ['Registrato da', movement.author], ['Nota', movement.note || 'Nessuna nota'], ['Stato', movement.cancelled ? 'Annullato' : 'Registrato']
    ]);
    $('#edit-movement').hidden = movement.cancelled;
    $('#cancel-movement').hidden = movement.cancelled;
  }
  function renderSuccess() {
    const m = state.last;
    if (!m) { go('home'); return; }
    // Testi dal contesto dell'operazione (state.last), mai dallo spazio aperto ora.
    const verb = m.type === 'spesa' ? 'Spesa salvata' : m.type === 'versamento' ? 'Versamento salvato' : 'Trasferimento salvato';
    const at = (kind, wallet) => M.prep(m.wallets, kind, wallet);
    const context = m.type === 'spesa' ? at('da', m.wallet) : m.type === 'versamento' ? at('in', m.wallet) : `${at('da', m.wallet)} ${at('a', m.to)}`;
    // Con due spazi la conferma dice dove è finito il movimento: «nel tuo Personale», «in Famiglia».
    const where = m.showSpace ? ` ${m.spacePersonal ? `nel tuo ${m.spaceName}` : `in ${m.spaceName}`}` : '';
    $('#success-title').textContent = `${verb}!`;
    $('#success-message').textContent = `${verb}${where}: ${M.money(m.amount)} ${context}.`;
    $('#success-amount').textContent = `${m.type === 'spesa' ? '−' : m.type === 'versamento' ? '+' : ''}${M.money(m.amount)}`;
    $('#success-wallet').textContent = context;
    // Saldi: se si è ancora nello spazio dell'operazione, quelli aggiornati (anche con le modifiche
    // degli altri familiari); altrimenti quelli calcolati al momento del salvataggio.
    const saldi = state.space === m.spaceId ? balances() : m.balances;
    summary('#success-summary', [...(m.category ? [['Categoria', m.category]] : []), ['Data', formatDate(m.date)], [`Saldo ${m.wallet}`, M.money(saldi[m.wallet] || 0)], ...(m.to ? [[`Saldo ${m.to}`, M.money(saldi[m.to] || 0)]] : [])]);
  }
  function renderRoute() {
    const [rawRoute, rawId] = location.hash.slice(1).split('/');
    let route = Object.hasOwn(titles, rawRoute) ? rawRoute : 'home';
    if (!state.signedIn) route = 'login';
    else if (route === 'login') route = 'home';
    const previous = state.route;
    state.route = route;
    if (route === 'dettaglio' && rawId) state.detailId = rawId;
    // La bozza resta intatta passando per categoria/errore; una nuova operazione parte pulita.
    if (forms[route] && !state.editId && !['categoria', 'errore', route].includes(previous)) resetForm(route);
    if (!forms[route] && !['categoria', 'errore', 'dettaglio'].includes(route)) state.editId = null;
    $$('[data-screen]').forEach(section => { section.hidden = section.dataset.screen !== route; });
    $('.bottom-nav').hidden = !['home', 'tracker'].includes(route);
    renderSync();
    renderSpace();
    $$('[data-nav]').forEach(link => {
      if (link.dataset.nav === route) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });
    const screenTitle = state.editId && forms[route] ? 'Modifica movimento' : titles[route];
    $('#screen-label').textContent = screenTitle;
    document.title = `${screenTitle} · Family Affairs`;
    renderBalances();
    if (route === 'tracker') renderTracker();
    if (route === 'dettaglio') renderDetail();
    if (route === 'conferma') renderSuccess();
    if (route === 'spesa') { renderWallets('expense'); renderCategories(); }
    if (route === 'versamento') renderWallets('deposit');
    if (route === 'trasferimento') renderTransfer();
    $('#main').focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }
  function formError(prefix, message) {
    const error = $(`#${prefix}-error`);
    error.textContent = message;
    error.hidden = false;
    error.scrollIntoView({ block: 'center' });
  }
  function showBalanceError(error, candidate) {
    if (!walletNames().includes(error.wallet)) { formError(forms[candidate.type], error.message); return; }
    state.errorBack = candidate.type;
    const balance = balances()[error.wallet];
    $('#balance-error-message').textContent = !state.editId && candidate.type !== 'versamento'
      ? `${capital(prep('in', error.wallet))} ci sono solo ${M.money(balance)}. Hai indicato ${M.money(candidate.amount)}. Scegli l’altra cassa o riduci l’importo.`
      : error.message;
    go('errore');
  }
  function ask(title, message, action, destructive = false) {
    dialogAction = action;
    $('#dialog-title').textContent = title;
    $('#dialog-message').textContent = message;
    $('#dialog-confirm').className = `button ${destructive ? 'button-danger' : 'button-primary'}`;
    $('#confirmation-dialog').returnValue = '';
    $('#confirmation-dialog').showModal();
  }
  async function saveCandidate(candidate) {
    const button = $(`#${forms[candidate.type]}-save`);
    const label = button.textContent;
    button.disabled = true;
    button.textContent = 'Salvataggio…';
    // Contesto della richiesta: dopo l'attesa si usa questo, non lo spazio aperto in quel momento.
    const space = activeSpace();
    const ctx = { spaceId: state.space, wallets: state.wallets, movements: state.movements, showSpace: state.spaces.length > 1 };
    try {
      const isNew = !ctx.movements.some(m => m.id === candidate.id);
      await write(() => D.save(candidate, isNew, ctx.spaceId));
      // Stesso spazio: si parte dai movimenti ATTUALI, che possono contenere modifiche di altri
      // familiari arrivate durante l'attesa. La fotografia (ctx) serve solo se lo spazio è cambiato.
      const same = state.space === ctx.spaceId;
      const base = same ? state.movements : ctx.movements;
      let after = base;
      try { after = M.replace(base, candidate, ctx.wallets); } catch { /* i dati arrivano comunque con l'aggiornamento */ }
      if (same) { state.movements = after; storeCache(); }
      else dropCache(ctx.spaceId);
      state.last = {
        ...candidate, spaceId: ctx.spaceId, spaceName: space?.name || '', spacePersonal: Boolean(space?.personal),
        showSpace: ctx.showSpace, wallets: ctx.wallets, balances: M.balances(after, ctx.wallets)
      };
      state.editId = null;
      delete draftIds[candidate.type];
      go('conferma');
      announce('Movimento salvato.');
      refresh();
    } catch (error) {
      button.disabled = false;
      button.textContent = label;
      if (state.space !== ctx.spaceId) ask('Movimento non salvato', error.message, () => {});
      else if (error.wallet) { await refresh(); showBalanceError(error, candidate); }
      else formError(forms[candidate.type], error.message);
    }
  }
  function handleMovement(event, type) {
    event.preventDefault();
    const prefix = forms[type];
    if ($(`#${prefix}-save`).disabled) return;
    $(`#${prefix}-error`).hidden = true;
    if (loading()) { formError(prefix, 'Sto ancora caricando i dati di questo spazio. Riprova tra un attimo.'); return; }
    const data = new FormData(event.currentTarget);
    let amount;
    try { amount = M.parseAmount(data.get('amount')); }
    catch (error) { formError(prefix, error.message); return; }
    const original = state.movements.find(m => m.id === state.editId);
    const candidate = {
      id: original?.id || (draftIds[type] ??= newId()), type, amount, date: String(data.get('date')),
      wallet: type === 'trasferimento' ? state.transferSource : String(data.get('wallet')),
      to: type === 'trasferimento' ? walletNames().find(w => w !== state.transferSource) : '',
      category: type === 'spesa' ? String(data.get('category')) : '',
      note: type === 'spesa' ? String(data.get('note')).trim() : original?.note || '',
      author: original?.author || D.myName(), cancelled: false
    };
    // Controlla anche correzioni/annullamenti di entrate e trasferimenti.
    try { M.replace(state.movements, candidate, state.wallets); }
    catch (error) {
      if (error.wallet) showBalanceError(error, candidate);
      else formError(prefix, error.message);
      return;
    }
    if (original) ask('Confermi la modifica?', `Il movimento diventerà di ${M.money(candidate.amount)} in data ${formatDate(candidate.date)}.`, () => saveCandidate(candidate));
    else saveCandidate(candidate);
  }

  ['spesa', 'versamento', 'trasferimento'].forEach(type => {
    resetForm(type);
    $(`#${forms[type]}-form`).addEventListener('submit', event => handleMovement(event, type));
  });
  $('#category-form').addEventListener('submit', async event => {
    event.preventDefault();
    const submit = event.currentTarget.querySelector('[type="submit"]');
    if (submit.disabled) return;
    const name = $('#category-name').value.trim().replace(/\s+/g, ' ');
    if (!name) { formError('category', 'Scrivi il nome della categoria.'); return; }
    if (state.categories.some(c => c.toLocaleLowerCase('it') === name.toLocaleLowerCase('it'))) { formError('category', 'Questa categoria esiste già. Scegli un altro nome.'); return; }
    submit.disabled = true;
    const spaceId = state.space;
    const spaceName = activeSpace()?.name || '';
    let saved;
    try { saved = await write(() => D.addCategory(name, spaceId)); }
    catch (error) { formError('category', error.message); return; }
    finally { submit.disabled = false; }
    // Spazio cambiato durante l'attesa: la categoria resta nel suo spazio, qui non si tocca nulla.
    if (state.space !== spaceId) {
      dropCache(spaceId);
      $('#category-form').reset();
      announce(`Categoria ${name} aggiunta in ${spaceName}.`);
      return;
    }
    state.categories.push(saved);
    storeCache();
    renderCategories(saved);
    $('#category-form').reset();
    $('#category-error').hidden = true;
    go('spesa');
    announce(`Categoria ${name} aggiunta e selezionata.`);
  });
  $('#swap-wallets').addEventListener('click', () => { state.transferSource = walletNames().find(w => w !== state.transferSource); renderTransfer(); announce(`Trasferimento ${prep('da', state.transferSource)}.`); });
  $$('[data-amount]').forEach(button => button.addEventListener('click', () => { button.closest('form').querySelector('[name="amount"]').value = `${button.dataset.amount},00`; }));
  $$('[data-period]').forEach(button => button.addEventListener('click', () => { state.period = button.dataset.period; renderTracker(); announce(`Riepilogo ${button.textContent}: ${$('#expense-total').textContent}.`); }));
  // Filtri cassa e selettore spazio sono generati dai dati: un solo ascoltatore per gruppo.
  $('#wallet-filters').addEventListener('click', event => {
    const button = event.target.closest('[data-wallet]');
    if (!button) return;
    state.wallet = button.dataset.wallet;
    renderTracker();
    $(`#wallet-filters [data-wallet="${CSS.escape(state.wallet)}"]`)?.focus();
    announce(`Filtro ${state.wallet}: ${$('#expense-total').textContent}.`);
  });
  $$('[data-space-switch]').forEach(box => box.addEventListener('click', event => {
    const button = event.target.closest('[data-space]');
    if (!button) return;
    switchSpace(Number(button.dataset.space));
    box.querySelector(`[data-space="${CSS.escape(button.dataset.space)}"]`)?.focus();
  }));
  function shiftPeriod(delta) {
    if (state.period === 'month') {
      state.month += delta;
      if (state.month < 1) { state.month = 12; state.year--; }
      if (state.month > 12) { state.month = 1; state.year++; }
    } else state.year += delta;
    renderTracker();
    announce(`${$('#period-label').textContent}: ${$('#expense-total').textContent}.`);
  }
  $('#period-prev').addEventListener('click', () => shiftPeriod(-1));
  $('#period-next').addEventListener('click', () => shiftPeriod(1));
  $('#balance-error-back').addEventListener('click', () => go(state.errorBack));
  $('#edit-movement').addEventListener('click', () => {
    const m = state.movements.find(m => m.id === state.detailId && !m.cancelled);
    if (!m) return;
    resetForm(m.type);
    state.editId = m.id;
    const prefix = forms[m.type];
    $(`#${prefix}-amount`).value = (m.amount / 100).toFixed(2).replace('.', ',');
    $(`#${prefix}-date`).value = m.date;
    if (m.type === 'spesa') { $('#expense-note').value = m.note; $('#expense-title').textContent = 'Modifica spesa'; renderCategories(m.category); }
    if (m.type === 'trasferimento') state.transferSource = m.wallet;
    else choices(`#${prefix}-wallets`, 'wallet', walletNames(), m.wallet, true);
    $(`#${prefix}-save`).textContent = 'Salva modifiche';
    go(m.type);
  });
  $('#cancel-movement').addEventListener('click', () => {
    const m = state.movements.find(m => m.id === state.detailId && !m.cancelled);
    if (!m) return;
    ask('Sei sicuro?', `Il movimento di ${M.money(m.amount)} verrà annullato. Resterà nel backup, ma non conterà più nei saldi.`, async () => {
      const ctx = { spaceId: state.space, wallets: state.wallets, movements: state.movements };
      try {
        const cancelled = { ...m, cancelled: true };
        M.replace(ctx.movements, cancelled, ctx.wallets);
        await write(() => D.save(cancelled, false, ctx.spaceId));
        if (state.space !== ctx.spaceId) { dropCache(ctx.spaceId); announce('Movimento annullato.'); return; }
        // Movimenti attuali (con le eventuali modifiche di altri familiari), non la fotografia.
        try { state.movements = M.replace(state.movements, cancelled, ctx.wallets); } catch { /* i dati arrivano con l'aggiornamento */ }
        storeCache();
        renderDetail();
        renderBalances();
        refresh();
        $('#main').focus({ preventScroll: true });
        announce('Movimento annullato.');
      } catch (error) {
        ask('Impossibile annullare', error.message, () => {});
      }
    }, true);
  });
  $('#confirmation-dialog').addEventListener('close', event => {
    const action = dialogAction;
    dialogAction = null;
    if (event.target.returnValue === 'confirm') action?.();
  });
  $('#download-csv').addEventListener('click', () => {
    const url = URL.createObjectURL(new Blob([M.csv(state.movements)], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `family-affairs-${M.slug(activeSpace()?.name || 'famiglia')}-backup-${M.today()}.csv`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    announce(`Backup dei movimenti di ${activeSpace()?.name || 'Famiglia'} scaricato.`);
  });
  $('#login-form').addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = $('#login-submit');
    if (button.disabled) return;
    const error = $('#login-error');
    error.hidden = true;
    button.disabled = true;
    button.textContent = 'Accesso in corso…';
    try {
      await D.signIn($('#email').value, $('#password').value);
      form.reset();
      $('#password').type = 'password';
      $('#toggle-password').textContent = 'Mostra';
      $('#toggle-password').setAttribute('aria-pressed', 'false');
      // Dopo l'accesso si parte sempre da Famiglia.
      state.space = null;
      signedIn();
      await refresh();
      go('home');
      announce('Accesso effettuato.');
    } catch (failure) {
      error.textContent = failure.friendly ? failure.message : 'Accesso non riuscito. Riprova tra poco.';
      error.hidden = false;
    } finally {
      button.disabled = false;
      button.textContent = 'Entra';
    }
  });
  $('#toggle-password').addEventListener('click', event => {
    const show = $('#password').type === 'password';
    $('#password').type = show ? 'text' : 'password';
    event.currentTarget.textContent = show ? 'Nascondi' : 'Mostra';
    event.currentTarget.setAttribute('aria-pressed', String(show));
  });
  $('#sign-out').addEventListener('click', () => ask('Vuoi uscire?', 'Per rientrare su questo telefono serviranno di nuovo email e password.', async () => {
    await D.signOut();
    signedOut();
  }, true));
  D.onSignedOut(() => { if (state.signedIn) signedOut(); });
  window.addEventListener('online', refresh);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh(); });
  window.addEventListener('hashchange', renderRoute);
  $('.skip-link').addEventListener('click', event => { event.preventDefault(); $('#main').focus(); });
  // «Caricamento…»: il link non apre il modulo finché lo spazio non ha le sue casse.
  document.addEventListener('click', event => {
    if (event.target.closest('[data-needs-wallets][aria-disabled="true"]')) event.preventDefault();
  });
  // Solo in locale, per le prove automatiche: cambia spazio scavalcando il blocco
  // durante le scritture (verifica la seconda difesa). Online non esiste.
  if (['localhost', '127.0.0.1'].includes(location.hostname)) window.__provaSpazi = Object.freeze({ forzaSpazio: id => enterSpace(id) });
  // Avvio: se il telefono ha già una sessione si entra direttamente.
  (async () => {
    let session = null;
    try { session = await D.session(); } catch { /* senza rete si usa la sessione salvata */ }
    // All'avvio si apre sempre Famiglia, anche se l'ultima volta era aperto il Personale:
    // prima gli ultimi dati salvati (senza rete restano questi), poi quelli veri.
    if (session || D.hasStoredSession()) {
      signedIn();
      restoreSpaces();
      await refresh();
    }
    document.body.classList.remove('is-loading');
    renderRoute();
  })();
  // Guscio PWA: il service worker rende l'app installabile e apribile anche senza rete.
  // Funziona solo in https (o su localhost); aprendo il file dal disco viene saltato.
  if ('serviceWorker' in navigator && window.isSecureContext) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('service-worker.js', { scope: './', updateViaCache: 'none' })
        .catch(error => console.warn('Service worker non registrato:', error));
    });
  }
})();
