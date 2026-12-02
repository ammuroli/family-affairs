/* Calcoli dell'app (saldi, controlli, filtri, CSV). Importi interi in centesimi; nessuna rete.
   Il database ripete gli stessi controlli: questi servono a rispondere subito all'utente.
   Le casse arrivano dai dati dello spazio attivo: { name, subtitle, prep: { da, in, a }, icon }. */
'use strict';
const CassaModel = (() => {
  const money = cents => new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR', useGrouping: true }).format(cents / 100);
  function today() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  function parseAmount(raw) {
    const value = String(raw).trim();
    if (!/^\d{1,7}([,.]\d{1,2})?$/.test(value)) throw new Error('Scrivi un importo positivo, senza separatori delle migliaia, con al massimo due decimali.');
    const [whole, decimal = ''] = value.replace(',', '.').split('.');
    const cents = Number(whole) * 100 + Number(decimal.padEnd(2, '0'));
    if (!Number.isSafeInteger(cents) || cents <= 0) throw new Error('L’importo deve essere maggiore di zero.');
    return cents;
  }
  const names = wallets => wallets.map(w => w.name);
  // Preposizione articolata letta dai dati della cassa (prep_da, prep_in, prep_a): «dal …», «nei …».
  function prep(wallets, kind, name) {
    const wallet = wallets.find(w => w.name === name);
    return `${wallet?.prep?.[kind] || kind} ${name}`;
  }
  function balances(movements, wallets) {
    const result = Object.fromEntries(names(wallets).map(name => [name, 0]));
    for (const m of movements) {
      if (m.cancelled) continue;
      result[m.wallet] = (result[m.wallet] || 0) + (m.type === 'versamento' ? m.amount : -m.amount);
      if (m.type === 'trasferimento') result[m.to] = (result[m.to] || 0) + m.amount;
    }
    return result;
  }
  function validate(m, wallets) {
    const known = names(wallets);
    if (!['spesa', 'versamento', 'trasferimento'].includes(m.type) || !known.includes(m.wallet)) throw new Error('Scegli un tipo di movimento e una cassa validi.');
    if (!Number.isSafeInteger(m.amount) || m.amount <= 0) throw new Error('L’importo deve essere maggiore di zero.');
    if (m.type === 'spesa' && !String(m.category || '').trim()) throw new Error('Scegli una categoria.');
    if (m.type === 'trasferimento' && (!known.includes(m.to) || m.to === m.wallet)) throw new Error('Scegli due casse diverse.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(m.date) || !Number.isFinite(Date.parse(`${m.date}T12:00:00Z`)) || new Date(`${m.date}T12:00:00Z`).toISOString().slice(0, 10) !== m.date) throw new Error('Scegli una data valida.');
  }
  function replace(movements, candidate, wallets) {
    validate(candidate, wallets);
    const exists = movements.some(m => m.id === candidate.id);
    const next = exists ? movements.map(m => m.id === candidate.id ? candidate : m) : [...movements, candidate];
    const result = balances(next, wallets);
    const negative = names(wallets).find(w => result[w] < 0);
    if (negative) {
      const where = prep(wallets, 'in', negative);
      const error = new Error(`L’operazione lascerebbe ${where} un saldo sotto zero di ${money(-result[negative])}. Riduci l’importo o scegli un’altra cassa.`);
      error.wallet = negative;
      throw error;
    }
    return next;
  }
  function filtered(movements, period, year, month, wallet) {
    return movements.filter(m => !m.cancelled &&
      (wallet === 'Tutte' || m.wallet === wallet || (m.type === 'trasferimento' && m.to === wallet)) &&
      (period === 'all' || (Number(m.date.slice(0, 4)) === year && (period === 'year' || Number(m.date.slice(5, 7)) === month))));
  }
  // Selettore Famiglia | Personale: compare solo a chi ha più di uno spazio.
  function spaceSwitch(spaces, activeId) {
    return {
      visible: spaces.length > 1,
      buttons: spaces.map(s => ({ id: s.id, name: s.name, pressed: s.id === activeId }))
    };
  }
  // Nome dello spazio nei file: «Personale» → «personale».
  const slug = text => String(text).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'spazio';
  function csv(movements) {
    // Disinnesca formule nei campi testuali quando il CSV viene aperto in Excel.
    const cell = value => {
      let s = String(value ?? '');
      if (/^[\s]*[=+@-]/.test(s)) s = `'${s}`;
      return `"${s.replaceAll('"', '""')}"`;
    };
    const header = ['id', 'tipo', 'importo_euro', 'data', 'cassa', 'destinazione', 'categoria', 'autore', 'nota', 'annullato'];
    const rows = movements.map(m => [m.id, m.type, (m.amount / 100).toFixed(2).replace('.', ','), m.date, m.wallet, m.to, m.category, m.author, m.note, m.cancelled ? 'sì' : 'no']);
    return '﻿' + [header, ...rows].map(row => row.map(cell).join(';')).join('\r\n');
  }
  return Object.freeze({ money, today, parseAmount, names, prep, balances, replace, filtered, spaceSwitch, slug, csv });
})();
