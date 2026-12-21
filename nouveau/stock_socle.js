// ═══════════════════════════════════════════════════════════════════════════
// STOCK — refonte sur le socle commun (maquette validée le 2026-10-27, codée le 2026-10-29)
// Écrans de consultation : accueil (alertes, dernières opérations), catalogue, fiche réf., historique.
// Données : celles du module Stock actuel (stock.js : S.stockData, S.stockAnalytics, S.historyData…),
// mêmes actions serveur. Les saisies passent encore par la fenêtre de saisie actuelle ; annuler une
// opération, compter (inventaire), sortir avec motif et réceptionner un BL viendront après
// l'inventaire du 4/11 (aucune fonction serveur du stock ne change avant).
// ═══════════════════════════════════════════════════════════════════════════

S.stk = {
  chargement: false, charge: false,
  recherche: '', famille: '', filtre: '',        // filtre catalogue : '' | 'mes' | 'seuil'
  ref: null, retour: 'stk-catalogue', mvts: null, mvtsRef: null, mvtsErreur: '',
  hist: { type: '', q: '', ouvert: null, limite: 80 },
};

const STK_TYPES = {
  'entrée':     { nom: 'Entrée',     cls: 'sx-stk-entree' },
  'sortie':     { nom: 'Sortie',     cls: 'sx-stk-sortie' },
  'pose':       { nom: 'Pose',       cls: 'sx-stk-pose' },
  'inventaire': { nom: 'Inventaire', cls: 'sx-stk-inv' },
};

Object.assign(App, {

  /* ─ Chargement (catalogue, favoris, analyse, historique) ─ */

  async _stkCharger(force = false) {
    if (S.stk.chargement || (S.stk.charge && !force)) return;
    S.stk.chargement = true;
    this._stkRendre();
    try {
      const lire = async (action, delai) => (await _fetchWithTimeout(S.apiUrl + '?action=' + action, {}, delai)).json();
      const [cat, prefs, ana] = await Promise.all([
        lire('stock_catalog', 40000), lire('stock_prefs', 10000).catch(() => ({})), lire('stock_analytics', 20000).catch(() => ({})),
      ]);
      if (cat.status !== 'ok') throw new Error(cat.error || 'catalogue indisponible');
      S.stockData = cat.data || []; S.stockFamilles = cat.familles || []; S.stockLoaded = true; S.catalogLoaded = true;
      if (prefs.status === 'ok') S.stockPrefs = new Set(prefs.prefs?.relevant || []);
      if (ana.status === 'ok') { S.stockAnalytics = ana.analytics || {}; S.analyticsLoaded = true; }
      S.stk.charge = true;
      if (force) S.historyLoaded = false;
    } catch (e) {
      this.toast('Stock indisponible : ' + e.message, 4000);
    } finally {
      S.stk.chargement = false;
    }
    this._stkRendre();
    if (!S.historyLoaded) { await this.loadStockHistory(true); this._stkRendre(); }
  },

  // Appelé par go() pour toute vue « stk-… »
  _stkAfficher(view) {
    if (!S.stk.charge) this._stkCharger();
    if (view === 'stk-fiche') this._stkChargerMvts(S.stk.ref);
    this._stkRendre();
  },

  _stkRendre() {
    if (!S.view || !S.view.startsWith('stk-')) return;
    const rendus = { 'stk-accueil': '_stkRendreAccueil', 'stk-catalogue': '_stkRendreCatalogue',
                     'stk-fiche': '_stkRendreFiche', 'stk-historique': '_stkRendreHistorique' };
    const f = rendus[S.view];
    if (f) this[f]();
  },

  /* ─ Utilitaires ─ */

  _stkArticle(ref) { return S.stockData.find(d => d.ref === ref); },
  _stkQte(d) { return d && d.qte !== null && d.qte !== undefined ? Number(d.qte) : null; },
  // À surveiller (2026-11-19) = sous le seuil, stock NÉGATIF (entrée manquante), ou ÉPUISÉE (à 0 avec des sorties
  // ces 30 derniers jours) — même sans seuil. Une réf. à 0 sans sortie récente (plus stockée) n'alerte pas.
  _stkEpuisee(d) { const a = d && S.stockAnalytics[d.ref]; return this._stkQte(d) === 0 && !!a && a.avgPerWeek > 0; },
  _stkSousSeuil(d) { const q = this._stkQte(d); return !!d && q !== null && (q < 0 || this._stkEpuisee(d) || (d.seuil > 0 && q <= d.seuil)); },
  _stkRatio(d) { const q = this._stkQte(d); return q < 0 ? q - 1e6 : d.seuil > 0 ? q / d.seuil : 0; },   // tri : négatifs, puis épuisées / plus bas
  _stkNombre(n) { return n === null || n === undefined ? '—' : Number(n).toLocaleString('fr-FR', { maximumFractionDigits: 2 }); },
  /* Prévisions (2026-11-19) : réf. ENCORE EN STOCK avec des sorties sur 30 jours. jours = jours avant rupture ;
     delai = délai d'appro (réf., sinon fournisseur) ; marge = jours avant de devoir commander (= jours − délai,
     ou jours si délai inconnu). Horizon : marge ≤ 6 semaines. Tri par marge (le plus urgent d'abord). */
  _STK_HORIZON: 42,
  _stkPrevision(d) {
    const q = this._stkQte(d), a = S.stockAnalytics[d.ref];
    if (q === null || q <= 0 || !a || !(a.avgPerWeek > 0)) return null;
    const jours = q / (a.avgPerWeek / 7), delai = d.delai ?? null;
    return { jours, delai, marge: delai === null ? jours : jours - delai };
  },
  _stkPrevisions(items) {
    return (items || S.stockData).map(d => ({ d, p: this._stkPrevision(d) }))
      .filter(x => x.p && x.p.marge <= this._STK_HORIZON).sort((a, b) => a.p.marge - b.p.marge);
  },
  _stkDateDans(j) { const t = new Date(); t.setDate(t.getDate() + Math.floor(j)); return t.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' }); },
  _stkTextePrevision(p) {
    if (p.delai === null) return p.jours < 1 ? 'rupture sous 24 h' : `rupture dans ~${Math.round(p.jours)} j`;
    return p.marge <= 0 ? 'commander aujourd\u2019hui' : `commander avant le ${this._stkDateDans(p.marge)}`;
  },
  _stkHtmlPrevision(x, origine) {
    const { d, p } = x, a = S.stockAnalytics[d.ref];
    const niv = p.marge <= 0 ? ' sx-stk-prev-urgent' : p.marge <= 7 ? ' sx-stk-prev-bientot' : '';
    const detail = `${this._stkNombre(this._stkQte(d))} en stock · ${this._stkNombre(a.avgPerWeek)}/sem. · `
      + (p.delai === null ? 'délai d\u2019appro inconnu' : `rupture ~${Math.round(p.jours)} j · délai ${p.delai} j`);
    return `<button type="button" class="sx-stk-prev${niv}" onclick="App.stkOuvrirFiche('${_otEsc(d.ref)}', '${origine}')">
      <span class="sx-ref">${_otEsc(d.ref)}</span>
      <span class="sx-stk-alerte-mil"><span class="sx-stk-nom">${_otEsc(d.description)}</span><span class="sx-aide">${detail}</span></span>
      <span class="sx-stk-prev-action">${this._stkTextePrevision(p)}</span></button>`;
  },

  /* Barre de niveau (2026-11-19) : avec seuil, échelle 0 → 2 × seuil, trait au seuil (rouge ≤ seuil, orange ≤ 1,5 ×,
     vert au-dessus) ; sans seuil mais avec des sorties, couverture 0 → 8 semaines (rouge ≤ 1, orange ≤ 3) ;
     sinon rien. */
  _stkHtmlNiveau(d) {
    const q = this._stkQte(d), a = S.stockAnalytics[d.ref];
    if (q === null) return '';
    let pct, niv, trait = '', texte = '';
    if (d.seuil > 0) {
      pct = q / (d.seuil * 2) * 100;
      niv = q <= d.seuil ? 'bas' : q <= d.seuil * 1.5 ? 'moyen' : 'ok';
      trait = '<i style="left:50%"></i>';
    } else if (a && a.avgPerWeek > 0) {
      const sem = q / a.avgPerWeek;
      pct = sem / 8 * 100;
      niv = sem <= 1 ? 'bas' : sem <= 3 ? 'moyen' : 'ok';
      texte = `<span class="sx-stk-niveau-txt">${q <= 0 ? '0 sem.' : sem < 1 ? '< 1 sem.' : '~' + Math.round(sem) + ' sem.'}</span>`;
    } else return '';
    return `<span class="sx-stk-niveau-l" aria-hidden="true"><span class="sx-stk-niveau sx-niv-${niv}"><span style="width:${Math.max(q > 0 ? 3 : 0, Math.min(100, pct))}%"></span>${trait}</span>${texte}</span>`;
  },

  _stkJours(d) {
    const q = this._stkQte(d), a = S.stockAnalytics[d.ref];
    if (q === null || !a || !(a.avgPerWeek > 0)) return null;
    return q <= 0 ? 0 : Math.round(q / (a.avgPerWeek / 7));
  },
  _stkHeure(iso) { return new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }); },
  _stkJour(iso) {
    const d = new Date(iso), auj = new Date();
    const cle = x => x.getFullYear() + '-' + x.getMonth() + '-' + x.getDate();
    const hier = new Date(auj); hier.setDate(auj.getDate() - 1);
    const long = d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
    if (cle(d) === cle(auj)) return 'Aujourd\'hui';
    if (cle(d) === cle(hier)) return 'Hier · ' + long;
    return long.charAt(0).toUpperCase() + long.slice(1);
  },
  // Opération = mouvements enregistrés ensemble (même logique que l'historique actuel : _groupMovements)
  _stkOps() { return S.historyOps || []; },
  _stkTypeOp(op) { return this._opDisplayType(op.type, op.note || ''); },
  _stkTitreOp(op) {
    const t = this._stkTypeOp(op);
    if (t === 'pose') {
      const code = this._poseCode(op.note), reste = (op.note || '').replace(/^\[Pose\s+\S+\]\s*/, '').trim();
      return 'Module ' + (reste || code) + (reste && code ? ' · ' + code : '');
    }
    return op.note || STK_TYPES[t]?.nom || t;
  },
  _stkDetailOp(op) {
    const u = op.items.reduce((s, m) => s + (Number(m.qty) || 0), 0);
    return [op.items.length + ' réf.', this._stkNombre(u) + ' u.', op.items[0]?.user].filter(Boolean).join(' · ');
  },
  _stkBadge(type) {
    const t = STK_TYPES[type] || { nom: type, cls: '' };
    return `<span class="sx-stk-badge ${t.cls}">${_otEsc(t.nom)}</span>`;
  },
  _stkOnglets(actif) {
    const o = [['stk-accueil', 'Accueil'], ['stk-catalogue', 'Catalogue'], ['stk-historique', 'Historique']];
    return `<div class="sx-onglets sx-onglets-toujours" role="tablist" aria-label="Stock">${o.map(([v, n]) =>
      `<button type="button" class="sx-onglet" role="tab" aria-selected="${v === actif}" onclick="App.go('${v}')">${n}</button>`).join('')}</div>`;
  },
  _stkChargementHtml() {
    return S.stk.chargement && !S.stk.charge ? '<div class="sx-chargement">Chargement du stock…</div>' : '';
  },

  /* ═══════════════════════════════ ACCUEIL ═══════════════════════════════ */

  _stkRendreAccueil() {
    const el = document.getElementById('stk-accueil-root');
    if (!el) return;
    const alertes = S.stockData.filter(d => this._stkSousSeuil(d))
      .sort((a, b) => this._stkRatio(a) - this._stkRatio(b));
    // Prochaines ruptures (réf. encore en stock, 6 semaines, tri « à commander avant ») — les réf. déjà à 0 ou
    // négatives sont dans « À surveiller ».
    const previsions = this._stkPrevisions();
    const ops = this._stkOps().slice(0, 5);

    el.innerHTML = `<div class="sx-ecran">
      ${this._otEntete({ retour: { texte: 'Accueil', action: 'App.goHome()' }, titre: 'Stock Pidem',
          sousTitre: S.stockData.length ? S.stockData.length + ' références' : '' })}
      ${this._stkOnglets('stk-accueil')}
      <main class="sx-contenu">
        <div class="sx-recherche">${_OT_SVG_LOUPE}
          <label for="stk-rech-accueil" class="sx-sr">Rechercher une pièce</label>
          <input id="stk-rech-accueil" type="search" placeholder="Réf., désignation, fournisseur…" autocomplete="off"
            oninput="App.stkChercherDepuisAccueil(this.value)">
        </div>
        <div class="sx-stk-tuiles">
          <button type="button" class="sx-stk-tuile sx-stk-tuile-principale" onclick="App.stkSaisir('sortie')">
            <span class="sx-stk-tuile-titre">Sortir des pièces</span><span class="sx-stk-tuile-aide">pose, agence, écart</span></button>
          <button type="button" class="sx-stk-tuile" onclick="App.stkSaisir('entrée')">
            <span class="sx-stk-tuile-titre">Réceptionner</span><span class="sx-stk-tuile-aide">une livraison (BL)</span></button>
        </div>
        ${this._stkChargementHtml()}
        ${S.stk.charge ? `<section class="sx-carte sx-carte-pad sx-stk-bloc" aria-labelledby="stk-t-alertes">
          <div class="sx-section-tete"><h2 class="sx-h2" id="stk-t-alertes">À surveiller</h2>
            ${alertes.length ? `<button type="button" class="sx-lien" onclick="App.stkCatalogueFiltre('seuil')">${alertes.length} à surveiller</button>` : ''}</div>
          ${alertes.length ? alertes.slice(0, 6).map(d => this._stkHtmlAlerte(d)).join('')
            : '<div class="sx-aide" style="padding:6px 0;">Rien à surveiller.</div>'}
        </section>
        <section class="sx-carte sx-carte-pad sx-stk-bloc" aria-labelledby="stk-t-prev">
          <div class="sx-section-tete"><h2 class="sx-h2" id="stk-t-prev">Prochaines ruptures <span class="sx-aide">· 6 semaines</span></h2>
            ${previsions.length ? `<button type="button" class="sx-lien" onclick="App.stkCatalogueFiltre('prev')">Tout voir (${previsions.length})</button>` : ''}</div>
          ${previsions.length ? previsions.slice(0, 5).map(x => this._stkHtmlPrevision(x, 'stk-accueil')).join('')
            : `<div class="sx-aide" style="padding:6px 0;">${S.analyticsLoaded ? 'Aucune rupture prévue d’ici 6 semaines.' : 'Calcul des consommations…'}</div>`}
        </section>
        <section class="sx-section" aria-labelledby="stk-t-ops">
          <div class="sx-section-tete"><h2 class="sx-h2" id="stk-t-ops">Dernières opérations</h2>
            <button type="button" class="sx-lien" onclick="App.go('stk-historique')">Tout l'historique</button></div>
          ${ops.length ? `<div class="sx-carte">${ops.map(op => this._stkHtmlOpLigne(op)).join('')}</div>`
            : `<div class="sx-carte"><div class="sx-vide">${S.historyLoaded ? 'Aucune opération.' : 'Chargement…'}</div></div>`}
        </section>` : ''}
        <button type="button" class="sx-btn sx-btn-discret" onclick="App.go('stock-dashboard')">Écran actuel du stock (tableau de bord, import du catalogue…)</button>
      </main></div>`;
  },

  _stkHtmlAlerte(d) {
    const q = this._stkQte(d), pct = d.seuil > 0 ? Math.max(4, Math.min(100, Math.round(q / d.seuil * 100))) : 4;
    return `<button type="button" class="sx-stk-alerte" onclick="App.stkOuvrirFiche('${_otEsc(d.ref)}', 'stk-accueil')">
      <span class="sx-ref">${_otEsc(d.ref)}</span>
      <span class="sx-stk-alerte-mil"><span class="sx-stk-nom">${_otEsc(d.description)}</span>
        <span class="sx-stk-barre"><span style="width:${pct}%"></span></span></span>
      <span class="sx-stk-alerte-q">${this._stkNombre(q)}${d.seuil > 0 ? ' / ' + this._stkNombre(d.seuil) : ''}${q < 0 ? ' · négatif' : q === 0 && this._stkEpuisee(d) ? ' · épuisée' : ''}</span></button>`;
  },

  _stkHtmlOpLigne(op) {
    const t = this._stkTypeOp(op);
    return `<button type="button" class="sx-item" onclick="App.stkOuvrirOp('${encodeURIComponent(op.key)}')">
      ${this._stkBadge(t)}
      <div class="sx-item-texte"><span class="sx-item-titre">${_otEsc(this._stkTitreOp(op))}</span>
        <span class="sx-item-detail">${_otEsc(this._stkDetailOp(op))} · ${_otEsc(this._stkJour(op.date).split(' · ')[0])} ${_otEsc(this._stkHeure(op.date))}</span></div>
    </button>`;
  },

  stkChercherDepuisAccueil(v) {
    S.stk.recherche = v; S.stk.filtre = ''; S.stk.famille = '';
    this.go('stk-catalogue');
    const champ = document.getElementById('stk-rech');
    if (champ) { champ.focus(); champ.setSelectionRange(v.length, v.length); }
  },
  stkCatalogueFiltre(f) { S.stk.filtre = f; S.stk.recherche = ''; S.stk.famille = ''; this.go('stk-catalogue'); },

  // Saisie : fenêtre actuelle (stock.js), en attendant les écrans Sortir / Réceptionner (après le 4/11).
  stkSaisir(type, ref) {
    this.openSaisieModal();
    this.setSaisieType(type);
    if (ref) this.addSaisieRef(ref);
  },

  /* ═══════════════════════════════ CATALOGUE ═══════════════════════════════ */

  _stkRendreCatalogue() {
    const el = document.getElementById('stk-catalogue-root');
    if (!el) return;
    const filtres = [['', 'Toutes'], ['mes', '★ Mes réf.'], ['seuil', 'À surveiller'], ['prev', 'Prévisions']];
    el.innerHTML = `<div class="sx-ecran">
      ${this._otEntete({ retour: { texte: 'Accueil', action: 'App.goHome()' }, titre: 'Stock Pidem', sousTitre: 'Catalogue' })}
      ${this._stkOnglets('stk-catalogue')}
      <main class="sx-contenu">
        <div class="sx-recherche">${_OT_SVG_LOUPE}
          <label for="stk-rech" class="sx-sr">Rechercher une pièce</label>
          <input id="stk-rech" type="search" placeholder="Réf., désignation, fournisseur…" autocomplete="off"
            value="${_otEsc(S.stk.recherche)}" oninput="S.stk.recherche=this.value;App._stkListe()">
        </div>
        <div class="sx-ligne-champs">
          ${filtres.map(([k, n]) => `<button type="button" class="sx-bascule sx-filtre" aria-pressed="${S.stk.filtre === k}"
              onclick="S.stk.filtre='${k}';App._stkRendreCatalogue()">${n}</button>`).join('')}
          <label for="stk-famille" class="sx-sr">Famille</label>
          <select id="stk-famille" class="sx-select" style="flex:1 1 160px;" onchange="S.stk.famille=this.value;App._stkListe()">
            <option value="">Toutes les familles</option>
            ${(S.stockFamilles || []).map(f => `<option value="${_otEsc(f)}" ${S.stk.famille === f ? 'selected' : ''}>${_otEsc(f)}</option>`).join('')}
          </select>
        </div>
        ${this._stkChargementHtml()}
        <span class="sx-aide" id="stk-compte"></span>
        <div class="sx-carte" id="stk-liste"></div>
      </main></div>`;
    this._stkListe();
  },

  _stkListe() {
    const el = document.getElementById('stk-liste');
    if (!el) return;
    const q = S.stk.recherche.trim().toLowerCase();
    let items = S.stockData;
    if (S.stk.filtre === 'mes') items = items.filter(d => S.stockPrefs.has(d.ref));
    if (S.stk.filtre === 'seuil') items = items.filter(d => this._stkSousSeuil(d));
    if (S.stk.famille) items = items.filter(d => d.famille === S.stk.famille);
    if (q) items = items.filter(d => d.ref.toLowerCase().startsWith(q) || (d.description || '').toLowerCase().includes(q)
      || (d.fournisseur || '').toLowerCase().includes(q) || (d.refFourn || '').toLowerCase().includes(q));
    const compte = document.getElementById('stk-compte');
    if (compte) compte.textContent = S.stk.charge ? `${items.length} réf. sur ${S.stockData.length}` : '';
    if (!S.stk.charge) { el.innerHTML = ''; return; }
    if (S.stk.filtre === 'prev') {             // Prévisions : ordre « à commander avant »
      const prev = this._stkPrevisions(items);
      if (compte) compte.textContent = `${prev.length} réf. en rupture d’ici 6 semaines`;
      el.innerHTML = prev.length ? `<div class="sx-stk-prev-liste">${prev.map(x => this._stkHtmlPrevision(x, 'stk-catalogue')).join('')}</div>`
        : '<div class="sx-vide">Aucune rupture prévue d’ici 6 semaines.</div>';
      return;
    }
    if (!items.length) { el.innerHTML = '<div class="sx-vide">Aucune référence ne correspond.</div>'; return; }
    el.innerHTML = items.map(d => {
      const qte = this._stkQte(d), bas = this._stkSousSeuil(d), fav = S.stockPrefs.has(d.ref);
      return `<div class="sx-stk-ligne">
        <button type="button" class="sx-stk-etoile" aria-pressed="${fav}" aria-label="${fav ? 'Retirer de' : 'Ajouter à'} mes références"
          onclick="App.stkFavori('${_otEsc(d.ref)}')">${fav ? '★' : '☆'}</button>
        <button type="button" class="sx-stk-ligne-corps" onclick="App.stkOuvrirFiche('${_otEsc(d.ref)}', 'stk-catalogue')">
          <span class="sx-ref">${_otEsc(d.ref)}</span>
          <span class="sx-stk-ligne-texte"><span class="sx-stk-nom">${_otEsc(d.description)}</span>
            <span class="sx-aide">${_otEsc([d.famille, d.fournisseur].filter(Boolean).join(' · '))}${d.retiree ? ' · retirée du catalogue client' : ''}</span>
            ${this._stkHtmlNiveau(d)}</span>
          <span class="sx-stk-qte${bas ? ' sx-stk-bas' : ''}">${this._stkNombre(qte)}${d.seuil > 0 ? `<small> / ${this._stkNombre(d.seuil)}</small>` : ''}</span>
        </button></div>`;
    }).join('');
  },

  async stkFavori(ref) {
    await this.toggleStockPref(ref);       // stock.js : enregistre « Mes références »
    if (S.view === 'stk-catalogue') this._stkListe(); else this._stkRendre();
  },

  /* ═══════════════════════════════ FICHE RÉF. ═══════════════════════════════ */

  stkOuvrirFiche(ref, retour) {
    S.stk.ref = ref;
    S.stk.retour = retour || S.view || 'stk-catalogue';
    this.go('stk-fiche');
  },

  async _stkChargerMvts(ref) {
    if (!ref || S.stk.mvtsRef === ref) return;
    S.stk.mvtsRef = ref; S.stk.mvts = null; S.stk.mvtsErreur = '';
    try {
      const d = await (await _fetchWithTimeout(S.apiUrl + '?action=stock_mouvements&ref=' + encodeURIComponent(ref), {}, 20000)).json();
      if (d.status !== 'ok') throw new Error(d.error || 'erreur');
      if (S.stk.mvtsRef === ref) S.stk.mvts = (d.mouvements || []).slice().reverse();
    } catch (e) {
      if (S.stk.mvtsRef === ref) S.stk.mvtsErreur = e.message;
    }
    if (S.view === 'stk-fiche' && S.stk.ref === ref) this._stkRendreFiche();
  },

  _stkRendreFiche() {
    const el = document.getElementById('stk-fiche-root');
    if (!el) return;
    const d = this._stkArticle(S.stk.ref);
    const retours = { 'stk-accueil': 'Accueil', 'stk-catalogue': 'Catalogue', 'stk-historique': 'Historique' };
    const entete = this._otEntete({ retour: { texte: retours[S.stk.retour] || 'Catalogue', action: `App.go('${S.stk.retour}')` },
      titre: d ? d.ref + ' · ' + d.description : S.stk.ref || '', sousTitre: d ? [d.famille, d.fournisseur, d.refFourn].filter(Boolean).join(' · ') : '' });
    if (!d) {
      el.innerHTML = `<div class="sx-ecran">${entete}<main class="sx-contenu">${this._stkChargementHtml()
        || '<div class="sx-carte"><div class="sx-vide">Référence introuvable dans le catalogue.</div></div>'}</main></div>`;
      return;
    }
    const q = this._stkQte(d), a = S.stockAnalytics[d.ref] || {}, fav = S.stockPrefs.has(d.ref);
    const bas = this._stkSousSeuil(d);
    const max = Math.max(q || 0, (d.seuil || 0) * 2, 1);
    const sem = a.avgPerWeek > 0 && q !== null ? q / a.avgPerWeek : null;
    const prev = this._stkPrevision(d);
    const statut = q === null ? ['Stock inconnu', ''] : q < 0 ? ['Stock négatif — entrée manquante ?', 'sx-stk-chip-bas'] : this._stkEpuisee(d) ? ['Épuisée — sorties récentes', 'sx-stk-chip-bas'] : bas ? ['Sous le seuil', 'sx-stk-chip-bas'] : d.seuil > 0 ? ['OK · au-dessus du seuil', 'sx-stk-chip-ok'] : ['Pas de seuil', ''];

    el.innerHTML = `<div class="sx-ecran">${entete}
      <main class="sx-contenu">
        ${d.retiree ? '<div class="sx-bandeau sx-bandeau-info">Retirée du dernier catalogue du client, encore en stock.</div>' : ''}
        <section class="sx-carte sx-carte-pad sx-stk-bloc" aria-label="Stock">
          <div class="sx-stk-stock">
            <div><span class="sx-aide">En stock</span><span class="sx-stk-gros">${this._stkNombre(q)}</span></div>
            <span class="sx-stk-chip ${statut[1]}">${statut[0]}</span>
          </div>
          <div class="sx-stk-jauge" aria-hidden="true"><span style="width:${Math.max(2, Math.min(100, (q || 0) / max * 100))}%"></span>
            ${d.seuil > 0 ? `<i style="left:${Math.min(100, d.seuil / max * 100)}%"></i>` : ''}</div>
          <div class="sx-stk-chiffres">
            <div><span>Seuil</span><b>${d.seuil > 0 ? this._stkNombre(d.seuil) : '—'}</b></div>
            <div><span>Sorties / sem.</span><b>${a.avgPerWeek > 0 ? this._stkNombre(a.avgPerWeek) : '—'}</b></div>
            <div><span>Couverture</span><b>${sem === null ? '—' : sem < 1 ? '< 1 sem.' : '~' + Math.round(sem) + ' sem.'}</b></div>
            <div><span>Délai d’appro</span><b>${d.delai != null ? d.delai + ' j' : '—'}</b>${d.delai != null ? `<span>${d.delaiRef != null ? 'propre à la réf.' : 'du fournisseur'}</span>` : ''}</div>
            <div><span>Prévision</span><b>${prev ? this._stkTextePrevision(prev) : '—'}</b></div>
          </div>
          <div class="sx-ligne-champs">
            <button type="button" class="sx-lien" onclick="App.openSeuilModal('${_otEsc(d.ref)}')">Seuil et délai d’appro</button>
            <button type="button" class="sx-lien" aria-pressed="${fav}" onclick="App.stkFavori('${_otEsc(d.ref)}')">${fav ? '★ Dans mes références' : '☆ Ajouter à mes références'}</button>
          </div>
        </section>
        <div class="sx-stk-tuiles">
          <button type="button" class="sx-btn sx-btn-second" onclick="App.stkSaisir('entrée', '${_otEsc(d.ref)}')">Entrée</button>
          <button type="button" class="sx-btn sx-btn-principal" onclick="App.stkSaisir('sortie', '${_otEsc(d.ref)}')">Sortie</button>
        </div>
        <section class="sx-carte sx-carte-pad sx-stk-prix">
          <span class="sx-aide">Prix client HT</span><b>${d.prixHT ? _otEuros(d.prixHT) : '—'}</b>
        </section>
        <section class="sx-section" aria-labelledby="stk-t-mvts">
          <div class="sx-section-tete"><h2 class="sx-h2" id="stk-t-mvts">Derniers mouvements</h2>
            <span class="sx-aide">${a.exits30d ? this._stkNombre(a.exits30d) + ' sorties sur 30 jours' : ''}</span></div>
          <div class="sx-carte">${this._stkHtmlMvts()}</div>
        </section>
      </main></div>`;
  },

  _stkHtmlMvts() {
    if (S.stk.mvtsErreur) return `<div class="sx-vide">Mouvements indisponibles : ${_otEsc(S.stk.mvtsErreur)}</div>`;
    if (!S.stk.mvts) return '<div class="sx-vide">Chargement des mouvements…</div>';
    if (!S.stk.mvts.length) return '<div class="sx-vide">Aucun mouvement.</div>';
    return S.stk.mvts.slice(0, 15).map(m => {
      const t = this._opDisplayType(m.type, m.note || '');
      const signe = m.type === 'entrée' ? '+' : m.type === 'sortie' ? '−' : '= ';
      const op = t === 'pose' ? this._stkTitreOp({ type: m.type, note: m.note }) : (m.note || STK_TYPES[t]?.nom || t);
      return `<div class="sx-stk-mvt">
        <span class="sx-stk-mvt-q ${STK_TYPES[t]?.cls || ''}">${signe}${this._stkNombre(m.qty)}</span>
        <span class="sx-stk-ligne-texte"><span class="sx-stk-nom">${_otEsc((STK_TYPES[t]?.nom || t) + (op && t !== 'pose' && op !== STK_TYPES[t]?.nom ? ' · ' + op : t === 'pose' ? ' · ' + op : ''))}</span>
          <span class="sx-aide">${_otEsc([m.user, this._stkJour(m.date).split(' · ')[0] + ' ' + this._stkHeure(m.date)].filter(Boolean).join(' · '))}</span></span>
      </div>`;
    }).join('');
  },

  /* ═══════════════════════════════ HISTORIQUE ═══════════════════════════════ */

  stkOuvrirOp(cle) {
    S.stk.hist = { ...S.stk.hist, type: '', q: '', ouvert: decodeURIComponent(cle), defiler: true };
    this.go('stk-historique');
  },

  _stkRendreHistorique() {
    const el = document.getElementById('stk-historique-root');
    if (!el) return;
    const filtres = [['', 'Tout'], ['entrée', 'Entrées'], ['sortie', 'Sorties'], ['pose', 'Poses'], ['inventaire', 'Inventaires']];
    el.innerHTML = `<div class="sx-ecran">
      ${this._otEntete({ retour: { texte: 'Accueil', action: 'App.goHome()' }, titre: 'Stock Pidem', sousTitre: 'Historique' })}
      ${this._stkOnglets('stk-historique')}
      <main class="sx-contenu">
        <div class="sx-recherche">${_OT_SVG_LOUPE}
          <label for="stk-rech-hist" class="sx-sr">Rechercher dans l'historique</label>
          <input id="stk-rech-hist" type="search" placeholder="Réf., n° de BL, module, personne…" autocomplete="off"
            value="${_otEsc(S.stk.hist.q)}" oninput="S.stk.hist.q=this.value;S.stk.hist.limite=80;App._stkHistListe()">
        </div>
        <div class="sx-ligne-champs" role="group" aria-label="Filtrer par type">
          ${filtres.map(([k, n]) => `<button type="button" class="sx-bascule sx-filtre" aria-pressed="${S.stk.hist.type === k}"
              onclick="S.stk.hist.type='${k}';S.stk.hist.limite=80;App._stkRendreHistorique()">${n}</button>`).join('')}
        </div>
        <div id="stk-hist-liste" class="sx-stk-hist"></div>
      </main></div>`;
    this._stkHistListe();
  },

  _stkHistListe() {
    const el = document.getElementById('stk-hist-liste');
    if (!el) return;
    if (!S.historyLoaded) { el.innerHTML = '<div class="sx-chargement">Chargement de l\'historique…</div>'; return; }
    const { type, q } = S.stk.hist;
    const rq = q.trim().toLowerCase();
    let ops = this._stkOps();
    if (type) ops = ops.filter(op => this._stkTypeOp(op) === type);
    if (rq) ops = ops.filter(op => (op.note || '').toLowerCase().includes(rq)
      || (op.items[0]?.user || '').toLowerCase().includes(rq)
      || op.items.some(m => m.ref.toLowerCase().startsWith(rq) || (this._stkArticle(m.ref)?.description || '').toLowerCase().includes(rq)));
    if (!ops.length) { el.innerHTML = '<div class="sx-carte"><div class="sx-vide">Aucune opération trouvée.</div></div>'; return; }
    // L'opération ouverte depuis l'accueil reste visible même au-delà de la limite
    const io = ops.findIndex(op => op.key === S.stk.hist.ouvert);
    const limite = Math.max(S.stk.hist.limite, io + 1);
    let h = '', jour = '';
    ops.slice(0, limite).forEach(op => {
      const j = this._stkJour(op.date);
      if (j !== jour) { h += `<h2 class="sx-stk-jour">${_otEsc(j)}</h2>`; jour = j; }
      h += this._stkHtmlOp(op);
    });
    if (ops.length > limite) h += `<button type="button" class="sx-btn sx-btn-discret" onclick="S.stk.hist.limite+=120;App._stkHistListe()">
      Afficher plus (${ops.length - limite} opérations de plus)</button>`;
    el.innerHTML = h;
    // Ouverte depuis l'accueil : on l'amène à l'écran (une seule fois, pas à chaque clic)
    if (io >= 0 && S.stk.hist.defiler) document.getElementById('stk-op-ouverte')?.scrollIntoView({ block: 'center' });
    S.stk.hist.defiler = false;
  },

  _stkHtmlOp(op) {
    const t = this._stkTypeOp(op), ouvert = op.key === S.stk.hist.ouvert;
    return `<article class="sx-carte sx-stk-op${ouvert ? ' sx-stk-op-ouverte' : ''}" ${ouvert ? 'id="stk-op-ouverte"' : ''}>
      <button type="button" class="sx-stk-op-tete" aria-expanded="${ouvert}" onclick="App.stkBasculerOp('${encodeURIComponent(op.key)}')">
        ${this._stkBadge(t)}
        <span class="sx-stk-ligne-texte"><span class="sx-stk-nom" style="font-weight:600;">${_otEsc(this._stkTitreOp(op))}</span>
          <span class="sx-aide">${_otEsc(this._stkDetailOp(op))}</span></span>
        <span class="sx-aide">${_otEsc(this._stkHeure(op.date))}</span>
      </button>
      ${ouvert ? `<div class="sx-stk-op-corps">${op.items.map(m => `<div class="sx-stk-op-ligne">
          <button type="button" class="sx-lien sx-ref" onclick="App.stkOuvrirFiche('${_otEsc(m.ref)}', 'stk-historique')">${_otEsc(m.ref)}</button>
          <span class="sx-stk-nom">${_otEsc(this._stkArticle(m.ref)?.description || '')}</span>
          <b>${t === 'entrée' ? '+' : t === 'inventaire' ? '= ' : '−'}${this._stkNombre(m.qty)}</b></div>`).join('')}
        ${op.note && t !== 'pose' ? `<span class="sx-aide">Note : ${_otEsc(op.note)}</span>` : ''}
        ${t !== 'pose' && !op._consolidated && op.items.length && op.items.every(m => m.id) ? `<div class="sx-stk-op-actions">
          <button type="button" class="sx-btn sx-btn-second" onclick="App.stkModifierOp('${encodeURIComponent(op.key)}')">Modifier…</button>
          <button type="button" class="sx-btn sx-btn-discret sx-stk-annuler" onclick="App.annulerOperation('${encodeURIComponent(op.key)}')">Annuler l’opération</button>
        </div>` : ''}
      </div>` : ''}
    </article>`;
  },

  /* ─ Modifier une opération enregistrée (2026-12-21) : note (n° de BL…), quantités, lignes retirées ─ */
  async stkModifierOp(cle) {
    const key = decodeURIComponent(cle);
    const op = this._groupMovements(S.historyData || []).find(o => o.key === key);
    if (!op) { this.toast('Opération introuvable — rechargez l’historique'); return; }
    const t = op.type, inv = t === 'inventaire';
    const choix = await new Promise(resolve => {
      const voile = document.createElement('div');
      voile.className = 'sx-voile';
      voile.innerHTML = `<div class="sx-fenetre sx-stk-modif" role="dialog" aria-modal="true" aria-labelledby="stk-mod-titre">
        <h3 id="stk-mod-titre">Modifier ${_otEsc(STK_TYPES[t]?.nom?.toLowerCase() || t)} du ${_otEsc(this._stkJour(op.date))} à ${_otEsc(this._stkHeure(op.date))}</h3>
        <label for="stk-mod-note" class="sx-label">Note (n° de BL, destination…)</label>
        <input id="stk-mod-note" class="sx-champ" type="text" autocomplete="off" value="${_otEsc(op.note || '')}">
        <table class="sx-stk-modif-table"><thead><tr><th scope="col">Réf.</th><th scope="col">Quantité</th><th scope="col">Retirer</th></tr></thead><tbody>
        ${op.items.map(m => `<tr data-id="${Number(m.id)}" data-ref="${_otEsc(m.ref)}">
          <td><b>${_otEsc(m.ref)}</b><span class="sx-aide">${_otEsc(this._stkArticle(m.ref)?.description || '')}</span></td>
          <td><label class="sx-sr" for="stk-mod-q-${Number(m.id)}">Quantité ${_otEsc(m.ref)}</label>
            <input id="stk-mod-q-${Number(m.id)}" class="sx-champ sx-stk-modif-q" type="text" inputmode="decimal" autocomplete="off" value="${_otEsc(String(m.qty).replace('.', ','))}"></td>
          <td><input type="checkbox" class="sx-stk-modif-ret" aria-label="Retirer la ligne ${_otEsc(m.ref)}"></td></tr>`).join('')}
        </tbody></table>
        <span class="sx-aide">Le stock est recalculé. L’ancienne version est gardée (qui, quand).</span>
        <p class="sx-stk-modif-erreur" role="alert"></p>
        <div class="sx-fenetre-boutons">
          <button type="button" class="sx-btn sx-btn-discret" data-r="0">Annuler</button>
          <button type="button" class="sx-btn sx-btn-principal" data-r="1">Enregistrer</button>
        </div></div>`;
      const err = voile.querySelector('.sx-stk-modif-erreur');
      const lire = () => {
        const lignes = [];
        for (const tr of voile.querySelectorAll('tbody tr')) {
          const id = Number(tr.dataset.id), ret = tr.querySelector('.sx-stk-modif-ret').checked;
          if (ret) { lignes.push({ id, retirer: true }); continue; }
          const brut = tr.querySelector('.sx-stk-modif-q').value.replace(/\s/g, '').replace(',', '.');
          const q = Number(brut);
          if (brut === '' || isNaN(q) || q < 0 || (!inv && q === 0)) return { erreur: 'Quantité invalide pour ' + tr.dataset.ref + (inv ? '' : ' (plus de 0, ou cocher « Retirer »)') };
          lignes.push({ id, qty: q });
        }
        if (lignes.every(l => l.retirer)) return { erreur: 'Toutes les lignes sont retirées : utilisez « Annuler l’opération ».' };
        return { lignes, note: voile.querySelector('#stk-mod-note').value.trim() };
      };
      const fin = r => { voile.remove(); resolve(r); };
      voile.addEventListener('click', e => {
        if (e.target === voile) return fin(null);
        const b = e.target.closest('[data-r]');
        if (!b) return;
        if (b.dataset.r === '0') return fin(null);
        const r = lire();
        if (r.erreur) { err.textContent = r.erreur; return; }
        fin(r);
      });
      document.body.appendChild(voile);
      voile.querySelector('#stk-mod-note').focus();
    });
    if (!choix) return;
    const avant = new Map(op.items.map(m => [m.id, m]));
    const change = choix.note !== (op.note || '') || choix.lignes.some(l => l.retirer || Number(l.qty) !== Number(avant.get(l.id).qty));
    if (!change) { this.toast('Rien n’a changé'); return; }
    const ts = Math.floor(new Date(op.date).getTime() / 2000), cleApres = ts + '|' + t + '|' + choix.note;
    let data;
    try {
      const fd = new FormData();
      fd.append('payload', JSON.stringify({ action: 'stock_modifier_operation', ids: op.items.map(m => m.id),
        note: choix.note, lignes: choix.lignes, cleAvant: key, cleApres }));
      const r = await _fetchWithTimeout(S.apiUrl, { method: 'POST', body: fd }, 30000);
      data = await r.json();
    } catch (e) { this.toast('Erreur réseau : ' + e.message, 5000); return; }
    if (data.status !== 'ok') { this.toast('Modification impossible : ' + (data.error || 'erreur'), 6000); return; }
    // Historique : mouvements remplacés par ceux du serveur
    const neufs = new Map((data.mouvements || []).map(m => [m.id, m]));
    S.historyData = S.historyData.map(m => avant.has(m.id) ? neufs.get(m.id) : m).filter(Boolean);
    if (Array.isArray(S.stockRecentMvs)) S.stockRecentMvs = S.stockRecentMvs.map(m => avant.has(m.id) ? neufs.get(m.id) : m).filter(Boolean);
    S.historyOps = this._groupMovements(S.historyData);
    if (this._buildPoseHistory) this._buildPoseHistory();
    if (S.lvLinks && S.lvLinks[key] && cleApres !== key) { S.lvLinks[cleApres] = S.lvLinks[key]; delete S.lvLinks[key]; }
    S.stk.hist.ouvert = cleApres;
    // Quantités en stock
    if (inv) {
      try {
        const rc = await _fetchWithTimeout(S.apiUrl + '?action=stock_catalog', {}, 40000);
        const dc = await rc.json();
        if (dc.status === 'ok') S.stockData = dc.data || [];
      } catch (e) { /* relu au prochain chargement */ }
    } else {
      const sens = t === 'entrée' ? 1 : -1;
      avant.forEach((m, id) => {
        const item = (S.stockData || []).find(i => i.ref === m.ref);
        if (!item || item.qte === null) return;
        const apres = neufs.get(id);
        item.qte += sens * ((apres ? Number(apres.qty) : 0) - Number(m.qty));
        item.stockStatus = item.seuil !== null ? (item.qte >= item.seuil ? 'ok' : 'low') : 'ok';
      });
    }
    S.analyticsLoaded = false;
    S.dashboardLoaded = false;
    this.toast('✓ Opération modifiée', 3000);
    this._stockRafraichirVues();
  },

  stkBasculerOp(cle) {
    const k = decodeURIComponent(cle);
    S.stk.hist.ouvert = S.stk.hist.ouvert === k ? null : k;
    this._stkHistListe();
  },
});
