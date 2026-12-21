// ═══════════════════════════════════════════════════════════════════════════
// SONOTRAD — Service Worker de la version en évolution (nouveau/, portée /nouveau/)
// Stratégie : Cache-first pour les assets statiques,
//             Network-first pour les appels API AppScript
// ═══════════════════════════════════════════════════════════════════════════

const CACHE_NAME  = 'sonotrad-nouveau-v173';
const ASSETS = [
  './',
  './index.html',
  './app.js',
  './admin.js',
  './stock.js',
  './loxam.js',
  './bcb.js',
  './lv.js',
  './livraison.js',
  './lv_form.js',
  './annuaire.js',
  './recond.js',
  './container.js',
  './etabli.js',
  './production.js',
  './commandes.js',
  './expeditions.js',
  './recues.js',
  './apercu.js',
  './lv_prod.js',
  './stock_socle.js',
  './chiffrage.js',
  './chiffrage_prod.js',
  './cmd_hub.js',
  './qr.js',
  './facturation.js',
  './stats.js',
  './fiche_module.js',
  './chiffrage_ressources.js',
  './style.css',
  './socle.css',
  './icon-192.png',
  './icon-512.png',
  './marque/sonotrad_S_horizontal_blanc.svg',
  './marque/sonotrad_S_horizontal_couleur.svg',
  './marque/sonotrad_grand_S_degrade.svg',
  './marque/sonotrad_grand_S_couleur.svg',
  './marque/icone-180.png',
  './marque/icone-32.png',
  './supabase.js',
  'https://cdn.tailwindcss.com',
];

// ── Install : mise en cache des assets statiques ────────────────────────────
self.addEventListener('install', evt => {
  evt.waitUntil(
    caches.open(CACHE_NAME).then(cache => cache.addAll(ASSETS))
  );
  self.skipWaiting();
});

// ── Activate : nettoyage des anciens caches ─────────────────────────────────
self.addEventListener('activate', evt => {
  evt.waitUntil(
    caches.keys().then(keys =>
      // Seulement nos anciens caches : celui de la version de base (sonotrad-vNN) n'est pas à nous.
      Promise.all(keys.filter(k => k.startsWith('sonotrad-nouveau-') && k !== CACHE_NAME).map(k => caches.delete(k)))
    )
  );
  self.clients.claim();
});

// ── Fetch : stratégie hybride ───────────────────────────────────────────────
self.addEventListener('fetch', evt => {
  const { request } = evt;
  const url = new URL(request.url);

  // Appels API → réseau uniquement (jamais mis en cache).
  // La PWA passe par /api/proxy (même domaine) : sans ce test, ses GET tombaient dans
  // le cache-first ci-dessous et affichaient d'abord les données du chargement précédent.
  // Supabase (lectures REST de la carte LV, etc.) : jamais en cache non plus.
  if (url.hostname === 'script.google.com' || url.hostname.endsWith('.supabase.co') ||
      (url.origin === self.location.origin && url.pathname.startsWith('/api/'))) {
    evt.respondWith(
      fetch(request).catch(() =>
        new Response(JSON.stringify({ status: 'error', error: 'Hors ligne' }), {
          headers: { 'Content-Type': 'application/json' }
        })
      )
    );
    return;
  }

  // Assets statiques → Cache-first, fallback réseau
  if (request.method === 'GET') {
    evt.respondWith(
      caches.match(request).then(cached => {
        const networkFetch = fetch(request).then(response => {
          if (response && response.status === 200 && response.type !== 'opaque') {
            const clone = response.clone();
            caches.open(CACHE_NAME).then(cache => cache.put(request, clone));
          }
          return response;
        });
        return cached || networkFetch;
      })
    );
  }
});
