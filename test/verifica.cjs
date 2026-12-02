// Eseguire dalla radice del repository con: node test/verifica.cjs — nessuna dipendenza da installare.
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const root = join(__dirname, '..', 'public');
const context = vm.createContext({ Intl, Date });
vm.runInContext(readFileSync(join(root, 'model.js'), 'utf8') + '\nthis.model = CassaModel;', context);
const M = context.model;
// Casse come arrivano dal database (05-spazi.sql e 06-spazio-personale.sql).
const FAMIGLIA = [
  { name: 'Cassetto', subtitle: 'Per tutti i giorni', prep: { da: 'dal', in: 'nel', a: 'al' }, icon: 'carrello' },
  { name: 'Riserva', subtitle: 'Emergenze e risparmio', prep: { da: 'dalla', in: 'nella', a: 'alla' }, icon: 'salvadanaio' }
];
const PERSONALE = [
  { name: 'Contanti', subtitle: 'Nel portafoglio', prep: { da: 'dai', in: 'nei', a: 'ai' }, icon: 'banconote' },
  { name: 'Carta', subtitle: 'Bancomat e carta', prep: { da: 'dalla', in: 'nella', a: 'alla' }, icon: 'carta' }
];
// Movimenti di esempio del mockup (prima stavano in model.js).
function seed() {
  const now = M.today();
  const date = day => `${now.slice(0, 8)}${String(Math.min(day, Number(now.slice(8)))).padStart(2, '0')}`;
  const common = { author: 'Maria (demo)', cancelled: false, note: '', to: '', category: '' };
  return [
    { id: 'demo-1', type: 'versamento', amount: 68550, wallet: 'Cassetto', date: date(1), note: 'Saldo iniziale di esempio' },
    { id: 'demo-2', type: 'versamento', amount: 197000, wallet: 'Riserva', date: date(1), note: 'Saldo iniziale di esempio' },
    { id: 'demo-3', type: 'spesa', amount: 21250, wallet: 'Cassetto', category: 'Spesa', date: date(3), note: 'Spesa di famiglia' },
    { id: 'demo-4', type: 'spesa', amount: 5500, wallet: 'Cassetto', category: 'Schiavi', date: date(5), note: 'Pulizie di casa' },
    { id: 'demo-5', type: 'spesa', amount: 3000, wallet: 'Cassetto', category: 'Acqua', date: date(7), note: 'Acqua' },
    { id: 'demo-6', type: 'spesa', amount: 4250, wallet: 'Cassetto', category: 'Spesa', date: date(12), note: 'Macelleria' },
    { id: 'demo-7', type: 'spesa', amount: 12000, wallet: 'Riserva', category: 'Bollette', date: date(15), note: 'Bolletta luce' },
    { id: 'demo-8', type: 'spesa', amount: 2500, wallet: 'Cassetto', category: 'Spesa', date: date(18), note: 'Spesa supermercato' }
  ].map(m => ({ ...common, ...m }));
}
const base = { id: 'test', type: 'spesa', amount: 2500, date: M.today(), wallet: 'Cassetto', category: 'Spesa', note: '', author: 'Demo', cancelled: false, to: '' };
const read = file => readFileSync(join(root, file), 'utf8');
// Gli oggetti creati dentro vm hanno altri prototipi: si confrontano come JSON.
const plain = value => JSON.parse(JSON.stringify(value));

test('centesimi e importi ambigui/non validi', () => {
  assert.equal(M.parseAmount('25,01'), 2501);
  assert.equal(M.parseAmount('0.01'), 1);
  for (const value of ['0', '-3', '1e3', '1.234,56', '3,456', '', 'Infinity']) assert.throws(() => M.parseAmount(value));
});
test('saldi e spese iniziali coerenti con il mockup', () => {
  const initial = seed();
  assert.equal(M.balances(initial, FAMIGLIA).Cassetto, 32050);
  assert.equal(M.balances(initial, FAMIGLIA).Riserva, 185000);
  assert.equal(initial.filter(m => m.type === 'spesa').reduce((n, m) => n + m.amount, 0), 48500);
  assert.match(M.money(185000), /1\.850,00/);
});
test('saldo insufficiente non modifica i movimenti', () => {
  const initial = seed();
  assert.throws(() => M.replace(initial, { ...base, amount: 32051 }, FAMIGLIA), /nel Cassetto un saldo sotto zero di 0,01/);
  assert.equal(M.balances(initial, FAMIGLIA).Cassetto, 32050);
  assert.equal(M.balances(M.replace(initial, { ...base, amount: 32050 }, FAMIGLIA), FAMIGLIA).Cassetto, 0);
});
test('trasferimento conserva il totale e non è una spesa', () => {
  const initial = seed();
  const moved = M.replace(initial, { ...base, type: 'trasferimento', wallet: 'Riserva', to: 'Cassetto', category: '', amount: 10000 }, FAMIGLIA);
  assert.equal(M.balances(moved, FAMIGLIA).Cassetto, 42050);
  assert.equal(M.balances(moved, FAMIGLIA).Riserva, 175000);
  assert.equal(moved.filter(m => m.type === 'spesa').length, initial.filter(m => m.type === 'spesa').length);
  assert.throws(() => M.replace(initial, { ...base, type: 'trasferimento', to: 'Cassetto' }, FAMIGLIA));
});
test('correzione sostituisce, annullamento conserva il record', () => {
  const initial = seed();
  const original = initial.find(m => m.id === 'demo-8');
  const corrected = M.replace(initial, { ...original, amount: 3000 }, FAMIGLIA);
  assert.equal(corrected.length, initial.length);
  assert.equal(M.balances(corrected, FAMIGLIA).Cassetto, 31550);
  const cancelled = M.replace(corrected, { ...original, amount: 3000, cancelled: true }, FAMIGLIA);
  assert.equal(cancelled.length, initial.length);
  assert.equal(M.balances(cancelled, FAMIGLIA).Cassetto, 34550);
});
test('annullare o ridurre un versamento non può rendere negativo il saldo', () => {
  const initial = seed();
  const deposit = initial.find(m => m.id === 'demo-1');
  assert.throws(() => M.replace(initial, { ...deposit, cancelled: true }, FAMIGLIA));
  assert.throws(() => M.replace(initial, { ...deposit, amount: 1 }, FAMIGLIA));
});
test('data e filtro per cassa/periodo', () => {
  assert.throws(() => M.replace(seed(), { ...base, date: '2026-02-30' }, FAMIGLIA));
  const date = M.today();
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const filtered = M.filtered(seed(), 'month', year, month, 'Riserva');
  assert.equal(filtered.filter(m => m.type === 'spesa').reduce((n, m) => n + m.amount, 0), 12000);
  assert.equal(M.filtered(seed(), 'year', year - 1, month, 'Tutte').length, 0);
});
test('CSV: record annullati, virgolette, formule disinnescate', () => {
  const csv = M.csv([{ ...base, cancelled: true, note: '=HYPERLINK("prova")' }]);
  assert.ok(csv.startsWith('﻿'));
  assert.ok(csv.includes('"sì"'));
  assert.ok(csv.includes('"\'=HYPERLINK(""prova"")"'));
  assert.equal(M.slug('Personale'), 'personale');
  assert.equal(M.slug('Famiglia'), 'famiglia');
});
test('dieci schermate, riferimenti locali e niente CDN/framework', () => {
  const html = read('index.html');
  assert.equal([...html.matchAll(/<section data-screen=/g)].length, 10);
  assert.ok(!/https?:\/\/|user-scalable=no|maximum-scale=1|onclick=|tailwind/i.test(html));
  for (const match of html.matchAll(/(?:src|href)="([^"#]+)"/g)) readFileSync(join(root, match[1]));
  const css = read('styles.css');
  assert.ok(!/@import|https?:\/\//.test(css));
});
test('guscio PWA: manifest, icone e service worker coerenti', () => {
  const html = read('index.html');
  assert.match(html, /<link rel="manifest" href="manifest\.webmanifest">/);
  assert.match(html, /<link rel="apple-touch-icon" href="icons\/apple-touch-icon-180\.png">/);
  const manifest = JSON.parse(read('manifest.webmanifest'));
  assert.equal(manifest.name, 'Family Affairs');
  assert.equal(manifest.short_name, 'Family Affairs');
  assert.equal(manifest.display, 'standalone');
  assert.ok(manifest.icons.some(i => i.purpose === 'maskable'));
  for (const icon of manifest.icons) {
    const png = readFileSync(join(root, icon.src));
    const [w, h] = icon.sizes.split('x').map(Number);
    assert.equal(png.readUInt32BE(16), w, icon.src);
    assert.equal(png.readUInt32BE(20), h, icon.src);
  }
  assert.ok(!/Cassa Comune|Cassa Spesa/.test(html + read('app.js')));
});
test('service worker: SHELL uguale ai file usati da index.html e dal manifest', () => {
  const html = read('index.html');
  const sw = read('service-worker.js');
  const shell = JSON.parse(sw.match(/const SHELL = (\[[\s\S]*?\]);/)[1].replace(/'/g, '"'));
  for (const path of shell) if (path !== './') readFileSync(join(root, path));
  const used = new Set([...html.matchAll(/(?:src|href)="([^"#]+)"/g)].map(m => m[1]));
  for (const icon of JSON.parse(read('manifest.webmanifest')).icons) used.add(icon.src);
  for (const path of used) assert.ok(shell.includes(path), `${path} manca dal service worker`);
  for (const path of shell) assert.ok(path === './' || used.has(path), `${path} è nel service worker ma non è usato`);
  assert.equal(new Set(shell).size, shell.length, 'nessun doppione in SHELL');
  assert.match(sw, /const VERSION = 'family-affairs-[\w-]+';/);
});
test('collegamento Supabase: solo chiave pubblica, libreria locale', () => {
  const data = read('data.js');
  assert.match(data, /sb_publishable_/);
  assert.ok(!/sb_secret_|eyJ[A-Za-z0-9_-]{10,}/.test(data), 'nessuna chiave segreta nel client');
  const html = read('index.html');
  const order = ['vendor/supabase-2.117.2.js', 'model.js', 'data.js', 'app.js'].map(f => html.indexOf(`src="${f}"`));
  assert.ok(order.every(i => i > 0) && order.every((v, i) => i === 0 || v > order[i - 1]), 'ordine degli script');
  assert.ok(!/demo|Esplora senza accedere|recover-password/i.test(html), 'niente residui della demo');
});

// Client Supabase finto: applica i filtri .eq() e registra cosa viene chiesto e inviato.
function fakeClient(rows, log, insertError = () => null, gate = () => null) {
  const query = (table, op, payload) => {
    const filters = [];
    const result = () => {
      if (op === 'insert') {
        log.push(['insert', table, payload]);
        const error = insertError(table);
        return error ? { data: null, error } : { data: { id: 99, ...payload }, error: null };
      }
      if (op === 'update') { log.push(['update', table, payload, filters]); return { data: null, error: null }; }
      return { data: filters.reduce((list, [col, val]) => list.filter(r => r[col] === val), rows[table]), error: null };
    };
    // gate: promessa che ritarda la risposta (rete lenta) per una tabella e un'operazione.
    const q = { then: (ok, ko) => Promise.resolve(gate(table, op)).then(result).then(ok, ko) };
    for (const k of ['select', 'order', 'range', 'single', 'maybeSingle']) q[k] = () => q;
    q.eq = (col, val) => { filters.push([col, val]); if (op === 'select') log.push(['filtro', table, col, val]); return q; };
    return q;
  };
  return {
    from: table => ({ select: () => query(table, 'select'), insert: p => query(table, 'insert', p), update: p => query(table, 'update', p) }),
    channel: name => { const ch = { name, on: (_, f) => { log.push(['canale', name, f.filter]); return ch; }, subscribe: () => ch }; return ch; },
    removeChannel: ch => log.push(['chiuso', ch.name])
  };
}
const ROWS = () => ({
  spazi: [{ id: 1, nome: 'Famiglia', proprietario: null }, { id: 2, nome: 'Personale', proprietario: 'u-lina' }],
  casse: [
    { id: 1, spazio_id: 1, nome: 'Cassetto', sottotitolo: 'Per tutti i giorni', prep_da: 'dal', prep_in: 'nel', prep_a: 'al', icona: 'carrello', ordine: 1 },
    { id: 2, spazio_id: 1, nome: 'Riserva', sottotitolo: 'Emergenze e risparmio', prep_da: 'dalla', prep_in: 'nella', prep_a: 'alla', icona: 'salvadanaio', ordine: 2 },
    { id: 3, spazio_id: 2, nome: 'Contanti', sottotitolo: 'Nel portafoglio', prep_da: 'dai', prep_in: 'nei', prep_a: 'ai', icona: 'banconote', ordine: 1 },
    { id: 4, spazio_id: 2, nome: 'Carta', sottotitolo: 'Bancomat e carta', prep_da: 'dalla', prep_in: 'nella', prep_a: 'alla', icona: 'carta', ordine: 2 }
  ],
  categorie: [{ id: 1, spazio_id: 1, nome: 'Spesa', nascosta: false }, { id: 2, spazio_id: 2, nome: 'Farmacia', nascosta: false }],
  movimenti: [
    { id: 'f1', spazio_id: 1, tipo: 'versamento', importo: 5000, data: '2026-10-01', cassa_id: 1, categoria_id: null, cassa_destinazione_id: null, autore: 'u-art', nota: null, annullato: false },
    { id: 'p1', spazio_id: 2, tipo: 'versamento', importo: 3000, data: '2026-10-02', cassa_id: 3, categoria_id: null, cassa_destinazione_id: null, autore: 'u-lina', nota: null, annullato: false }
  ],
  profili: []
});
function loadData(client) {
  const ctx = vm.createContext({ window: { supabase: { createClient: () => client } }, navigator: { onLine: true } });
  vm.runInContext(read('data.js') + '\nthis.data = FamilyData;', ctx);
  return ctx.data;
}

test('salvataggio ripetuto: stesso id aggiornato, mai duplicato', async () => {
  const log = [];
  // Il primo invio era già arrivato: il database risponde "id già presente".
  const D = loadData(fakeClient(ROWS(), log, table => table === 'movimenti' ? { code: '23505' } : null));
  await D.load(1);
  await D.save({ ...base, id: 'stesso-id', amount: 2600 }, true, 1);
  const writes = log.filter(([kind]) => kind === 'insert' || kind === 'update');
  assert.equal(writes.length, 2);
  assert.equal(writes[0][2].id, 'stesso-id');
  assert.equal(writes[1][2].importo, 2600);
  assert.ok(!('spazio_id' in writes[1][2]), 'l’aggiornamento non tocca lo spazio');
  assert.deepEqual(plain(writes[1][3]), [['id', 'stesso-id']]);
  const app = read('app.js');
  assert.match(app, /draftIds\[type\] \?\?= newId\(\)/, 'il nuovo movimento riusa lo stesso id ai tentativi successivi');
});
test('data.js: letture filtrate per spazio, inserimenti con lo spazio, tempo reale per spazio', async () => {
  const log = [];
  const D = loadData(fakeClient(ROWS(), log));
  const personal = await D.load(2);
  assert.equal(personal.space, 2);
  assert.deepEqual(plain(personal.spaces.map(s => [s.name, s.personal])), [['Famiglia', false], ['Personale', true]]);
  assert.deepEqual(plain(personal.wallets.map(w => [w.name, w.prep.da, w.icon])), [['Contanti', 'dai', 'banconote'], ['Carta', 'dalla', 'carta']]);
  assert.deepEqual(plain(personal.categories), ['Farmacia']);
  assert.deepEqual(plain(personal.movements.map(m => [m.id, m.wallet])), [['p1', 'Contanti']]);
  for (const table of ['casse', 'categorie', 'movimenti']) assert.ok(log.some(e => e[0] === 'filtro' && e[1] === table && e[2] === 'spazio_id' && e[3] === 2), `${table} filtrate per spazio`);
  await D.save({ ...base, id: 'nuovo', wallet: 'Contanti', category: 'Farmacia' }, true, 2);
  const insert = log.find(e => e[0] === 'insert' && e[1] === 'movimenti');
  assert.equal(insert[2].spazio_id, 2);
  assert.equal(insert[2].cassa_id, 3);
  assert.equal(insert[2].categoria_id, 2);
  await D.addCategory('Sport', 2);
  assert.equal(log.find(e => e[0] === 'insert' && e[1] === 'categorie')[2].spazio_id, 2);
  // Dati di uno spazio, salvataggio in un altro: rifiutato senza inviare nulla.
  await assert.rejects(D.save({ ...base, id: 'altro', wallet: 'Contanti', category: 'Farmacia' }, true, 1), /Dati non aggiornati/);
  // Spazio sconosciuto o assente: Famiglia.
  assert.equal((await D.load(999)).space, 1);
  assert.equal((await D.load(null)).space, 1);
  D.subscribe(2, () => {});
  D.subscribe(2, () => {});
  D.subscribe(1, () => {});
  assert.deepEqual(log.filter(e => e[0] === 'canale' || e[0] === 'chiuso'), [
    ['canale', 'movimenti-spazio-2', 'spazio_id=eq.2'], ['chiuso', 'movimenti-spazio-2'], ['canale', 'movimenti-spazio-1', 'spazio_id=eq.1']
  ]);
});
test('Personale: saldi e saldo insufficiente con Contanti e Carta', () => {
  const p = { ...base, wallet: 'Contanti', category: 'Farmacia' };
  let list = M.replace([], { ...p, id: 'v1', type: 'versamento', category: '', amount: 5000 }, PERSONALE);
  list = M.replace(list, { ...p, id: 'v2', type: 'versamento', category: '', wallet: 'Carta', amount: 20000 }, PERSONALE);
  list = M.replace(list, { ...p, id: 's1', amount: 1890 }, PERSONALE);
  list = M.replace(list, { ...p, id: 't1', type: 'trasferimento', category: '', wallet: 'Carta', to: 'Contanti', amount: 2000 }, PERSONALE);
  assert.deepEqual(plain(M.balances(list, PERSONALE)), { Contanti: 5110, Carta: 18000 });
  assert.throws(() => M.replace(list, { ...p, id: 's2', amount: 5111 }, PERSONALE), /nei Contanti un saldo sotto zero di 0,01/);
  assert.throws(() => M.replace(list, { ...p, id: 's3', wallet: 'Carta', amount: 18001 }, PERSONALE), /nella Carta un saldo sotto zero/);
  // Una cassa di Famiglia non è valida nel Personale.
  assert.throws(() => M.replace(list, { ...p, id: 's4', wallet: 'Cassetto' }, PERSONALE), /cassa validi/);
  assert.equal(M.prep(PERSONALE, 'da', 'Contanti'), 'dai Contanti');
  assert.equal(M.prep(PERSONALE, 'a', 'Carta'), 'alla Carta');
  assert.equal(M.prep(FAMIGLIA, 'da', 'Cassetto'), 'dal Cassetto');
});
test('nessun nome di cassa scritto in model.js e app.js', () => {
  for (const file of ['model.js', 'app.js']) assert.ok(!/Cassetto|Riserva|Contanti|Carta/.test(read(file)), `${file} contiene un nome di cassa`);
  const html = read('index.html');
  assert.ok(!/data-balance=|data-wallet="(Cassetto|Riserva)"/.test(html), 'schede saldo e filtri generati dai dati');
});
test('selettore Famiglia | Personale nascosto con uno spazio solo', () => {
  const famiglia = { id: 1, name: 'Famiglia', personal: false };
  const personale = { id: 2, name: 'Personale', personal: true };
  assert.equal(M.spaceSwitch([famiglia], 1).visible, false);
  const two = M.spaceSwitch([famiglia, personale], 2);
  assert.equal(two.visible, true);
  assert.deepEqual(plain(two.buttons.map(b => [b.name, b.pressed])), [['Famiglia', false], ['Personale', true]]);
  const html = read('index.html');
  // Nascosti finché i dati non dicono che gli spazi sono due: chi ha solo Famiglia non li vede mai.
  assert.equal([...html.matchAll(/<div class="space-switch"[^>]*data-space-switch hidden>/g)].length, 2);
  assert.match(html, /<span id="space-label" class="space-label" hidden>/);
  assert.match(read('styles.css'), /body\[data-spazio="personale"\]/);
});
test('data.js: categoria aggiunta mentre si carica un altro spazio non entra nelle sue mappe', async () => {
  const log = [];
  let release;
  const slow = new Promise(r => { release = r; });
  const D = loadData(fakeClient(ROWS(), log, () => null, (table, op) => table === 'categorie' && op === 'insert' ? slow : null));
  await D.load(1);
  const adding = D.addCategory('Dentista', 1);   // richiesta partita in Famiglia…
  await D.load(2);                                 // …intanto si apre il Personale
  release();
  assert.equal(await adding, 'Dentista');
  // Se la categoria fosse finita nelle mappe del Personale, questa spesa verrebbe inviata con l'id di Famiglia.
  await assert.rejects(D.save({ ...base, id: 'p-nuova', wallet: 'Contanti', category: 'Dentista' }, true, 2), /Dati non aggiornati/);
  assert.ok(!log.some(e => e[0] === 'insert' && e[1] === 'movimenti'), 'nessun movimento inviato');
  // Nello stesso spazio invece la categoria è subito usabile.
  await D.addCategory('Sport', 2);
  await D.save({ ...base, id: 'p-sport', wallet: 'Contanti', category: 'Sport' }, true, 2);
  assert.equal(log.find(e => e[0] === 'insert' && e[1] === 'movimenti')[2].categoria_id, 99);
});
test('versione mostrata in fondo al Tracker uguale a VERSION del service worker', () => {
  const version = read('service-worker.js').match(/const VERSION = '([^']+)';/)[1];
  const shown = read('index.html').match(/<p class="hint app-version" id="app-version">\s*Versione ([^\s<]+)\s*<\/p>/);
  assert.ok(shown, 'riga della versione presente nel Tracker');
  assert.equal(shown[1], version);
  const tracker = read('index.html').split('data-screen="tracker"')[1].split('</section>')[0];
  assert.ok(tracker.indexOf('id="app-version"') > tracker.indexOf('id="sign-out"'), 'sotto «Esci da questo telefono»');
});
