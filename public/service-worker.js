'use strict';
// Family Affairs — service worker del guscio PWA.
// Conserva sul telefono i file dell'app, così si apre anche senza rete.
// Non tocca mai i dati: le richieste verso Supabase (altro dominio) e quelle
// che non sono GET passano direttamente in rete.
//
// A OGNI PUBBLICAZIONE cambia VERSION: è il segnale che fa scaricare ai
// telefoni la nuova versione dell'app e cancellare quella vecchia.
const VERSION = 'family-affairs-2026-10-19-spazi-3';
const PREFIX = 'family-affairs-';
const SHELL = [
  './',
  'styles.css',
  'vendor/supabase-2.117.2.js',
  'model.js',
  'data.js',
  'app.js',
  'manifest.webmanifest',
  'icons/favicon-32.png',
  'icons/apple-touch-icon-180.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-512-maskable.png'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(VERSION)
      // cache: 'reload' evita di salvare copie vecchie dalla cache HTTP.
      .then(cache => cache.addAll(SHELL.map(path => new Request(path, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => key.startsWith(PREFIX) && key !== VERSION).map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    // Ogni apertura dell'app riceve la pagina salvata: le schermate sono
    // tutte in index.html e si scelgono con il frammento (#home, #tracker…).
    const shell = new URL('./', self.registration.scope).href;
    event.respondWith(
      caches.open(VERSION)
        .then(cache => cache.match(shell))
        .then(cached => cached || fetch(request))
    );
    return;
  }

  event.respondWith(
    caches.open(VERSION)
      .then(cache => cache.match(request))
      .then(cached => cached || fetch(request))
  );
});
