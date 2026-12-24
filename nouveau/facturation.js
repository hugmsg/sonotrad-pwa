/* ═══════════════════════════════════════════════════════════════════════════
   LOXAM › Partis · Facturation (2026-12-08, demande de Hugo, maquette validée le 08/12)

   Tous les modules partis (Planning, colonne R cochée, depuis 2019) avec leur facture EBP.
   Statut d'un module :
     1. décision enregistrée (Supabase facturation_modules, actions fact_*) : facturé (EBP, matrice, saisie),
        non facturé (motif), ou « à facturer » forcé ;
     2. sinon règle « pas de facture attendue » (validées par Hugo le 08/12) : Pas d'OT / vente reconnue
        (_otSansOtDe), vente RBSA·BCBJ·DRCB·Ritchie, module acheté, « RETOUR 24H » sans OT (expédition seule),
        « VENTE » dans les travaux, Saint-Paterne (0102) sans OT ;
     3. sinon à facturer : orange à 7 jours, rouge à 15. Sous-état (09/12) : « Attente commande » (OT faite, pas de
        commande de reconditionnement : jours depuis l'OT), « À facturer » (commande reçue : jours depuis la commande),
        « OT à faire » (parti sans OT faite : jours depuis le départ = date de la LV, sinon fin des travaux).
   Depuis le 09/12, les modules encore SUR LE PARC dont l'OT est faite (fiche validée / envoyée, ou OT Excel) sont
   aussi listés (colonne « Parti / parc ») ; la colonne Commande montre la commande de reconditionnement, plus le
   n° du Planning (colonne U = ordre d'expédition, trompeur).
   Import (bouton unique) : l'export EBP (« exportebp.xlsx », en fait un CSV Windows-1252 « ; » ; un vrai .xlsx
   passe aussi) ou l'ancienne matrice (.xlsm, feuille PLANNING, colonne « n° ACS » = n° de facture).
   Le rattachement facture → module se fait ici : « Code Interne » = code Planning, sinon n° de module (sans le V)
   et date de facture entre 45 j avant et 150 j après le départ (le plus proche).
   Droits : admins (actions fact_* dans ADMIN_ACTIONS).
   ═══════════════════════════════════════════════════════════════════════════ */

const FA_ONGLETS = [['afacturer', 'À facturer'], ['anciens', 'Avant 2026 sans facture'], ['facture', 'Facturés'], ['nf', 'Non facturés'], ['tous', 'Tous']];
// « À facturer » = partis depuis le 1/1/2026 (même chiffre que le compteur) ; les plus anciens sans facture ont leur onglet (2026-12-08).
const FA_PERIODES = [['30', '30 derniers jours'], ['90', '3 derniers mois'], ['365', '12 derniers mois'], ['annee', 'Cette année'], ['tout', 'Tout (depuis 2019)']];
const FA_MOTIFS = ['Vente', 'Destruction (pas de MO)', 'Expédition seule', 'Stock CRM', 'Pas d’OT', 'Autre'];
const FA_ORANGE = 7, FA_ROUGE = 15, FA_PAGE = 200;

// Valeur de tri de chaque colonne (tri par clic sur l'en-tête)
const FA_TRI = {
  code: x => x.code,
  module: x => String(x.d.codeModule || ''),
  modele: x => String(x.d.module || ''),
  agence: x => String(x.d.chantier || ''),
  fin: x => x.fin || '',
  depart: x => x.parti ? (x.depart || x.fin || '') : '',
  lv: x => (x.d.lv ? Number(String(x.d.lv).replace(/\D/g, '')) || String(x.d.lv) : ''),
  ot: x => x.ot || '',
  cde: x => (x.m && x.m.statut === 'facture' && x.m.commande) || (x.cde[0] && x.cde[0].numero) || '',
  // n° EBP « 26/00508 » et anciens n° de la matrice « 167005 » : tri par date de facture, puis par n°
  facture: (x, A) => (x.m && x.m.statut === 'facture' && x.m.numero) ? (A._faIso(x.m.date) || '0000') + ' ' + x.m.numero : '',
  ht: x => (x.ht != null ? x.ht : ''),
  statut: x => ({ afacturer: 0, facture: 2, nf: 3 }[x.statut] ?? 4) * 100000 + (x.statut === 'afacturer' ? 99999 - (x.age ?? 0) : 0),
};

Object.assign(App, {

  _faEtat() {
    S.fa = S.fa || {};
    const F = S.fa;
    if (!F.onglet) F.onglet = 'afacturer';
    if (!F.periode) F.periode = '365';
    if (!Array.isArray(F.types)) F.types = F.type ? [F.type] : [];   // Modèle : cases à cocher (08/12), avant liste simple F.type
    if (F.q === undefined) F.q = '';
    if (!F.page) F.page = FA_PAGE;
    if (!(F.sel instanceof Set)) F.sel = new Set();   // codes cochés pour l'impression des commandes
    return F;
  },

  factOuvrir() {
    if (!this._otAdmin()) { this.toast('⛔ Réservé aux administrateurs'); return; }
    const F = this._faEtat();
    try { const m = JSON.parse(localStorage.getItem('snt_fa') || '{}'); ['onglet', 'periode', 'types', 'tri'].forEach(k => { if (m[k] !== undefined) F[k] = m[k]; });
      if (!Array.isArray(m.types) && m.type) F.types = [m.type]; } catch (e) {}
    this.go('fact-partis');
  },

  /* ─ Données ─ */

  async _faCharger(force = false) {
    const F = this._faEtat();
    if (F.chargement) return;
    F.chargement = true;
    this._faRendre();
    S.pb = S.pb || { etapes: [], filtre: '', type: '', q: '', replies: {}, fiches: null, fichesChargement: false };
    const att = [
      this._otGet({ action: 'fact_liste' }, 90000).then(d => { F.donnees = d; }).catch(e => { this.toast('Facturation indisponible : ' + e.message, 6000); }),
    ];
    if (force || !S.archiveLoaded) att.push(this._pbChargerArchive());
    if (force || (!S.depsLoaded && !S.depsLoading)) att.push(this._pbChargerProduction());
    if ((force || !S.pb.fiches) && !S.pb.fichesChargement) att.push(this._pbChargerFiches());
    // Commandes de reconditionnement reçues (colonne Commande, « attente commande »)
    S.cde = S.cde || { liste: null, chargement: false, filtre: 'aexporter', q: '', sel: new Set(), imp: null };
    if ((force || !S.cde.liste) && !S.cde.chargement) {
      S.cde.chargement = true;
      att.push(this._otGet({ action: 'cde_liste' }, 60000).then(d => { S.cde.liste = d.commandes || []; })
        .catch(() => { S.cde.liste = S.cde.liste || []; }).finally(() => { S.cde.chargement = false; }));
    }
    const L = this._lvpEtat ? this._lvpEtat() : null;
    if (L && (force || !L.liste) && !L.chargement) att.push(this._lvpChargerListe());
    await Promise.allSettled(att);
    F.chargement = false;
    F.lignes = null;                                  // recalculées au prochain rendu
    this._faRendre();
  },

  // Date de départ par n° de LV (liste Supabase des LV, 400 dernières)
  _faDepartsLv() {
    const m = new Map();
    (((S.lvp && S.lvp.liste) || [])).forEach(v => {
      if (!v.parti_le || v.annulee) return;
      const iso = this._faIso(v.parti_le);              // lv_history_supabase renvoie « 29/10/2026 » (corrigé le 08/12 : affiché « 26//2//1 »)
      if (iso) m.set(this._lvpNum(v.numero), iso);
    });
    return m;
  },

  _faIso(v) {
    if (!v) return '';
    if (/^\d{4}-\d{2}-\d{2}/.test(String(v))) return String(v).slice(0, 10);
    const fr = String(v).trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})(?!\d)/);
    if (fr) return `${fr[3].length === 2 ? '20' + fr[3] : fr[3]}-${fr[2].padStart(2, '0')}-${fr[1].padStart(2, '0')}`;
    const d = new Date(v);
    if (isNaN(d)) return '';
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  },
  _faJour(iso) { if (!iso) return null; const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); },
  _faFr(iso) { return iso ? iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(2, 4) : ''; },
  _faModNorm(v) { return String(v || '').toUpperCase().replace(/\s/g, '').replace(/^V(?=[0-9A-Z])/, ''); },

  // Règle « pas de facture attendue » (validées par Hugo le 08/12) → motif, sinon ''
  _faRegle(d, ot) {
    const so = this._otSansOtDe ? this._otSansOtDe(d.code, d) : null;
    if (so) return so.motif === 'vente' ? 'Vente' : so.motif === 'epave' ? 'Épave / pièces' : (so.detail || 'Pas d’OT');
    const ch = String(d.chantier || '').toUpperCase(), mod = String(d.module || '').toUpperCase(), tr = String(d.description || '').toUpperCase();
    if (/RITCHIE|\bRBSA\b|\bBCBJ\b|\bDRCB\b/.test(ch)) return 'Vente';
    if (/ACHETE/.test(mod)) return 'Module acheté';
    if (/^SNTD\b/.test(ch)) return 'Site SONOTRAD (Javron)';   // modules partis vers SONOTRAD : pas de facture (Hugo, 08/12)
    if (!ot && /RETOUR 24H/.test(tr)) return 'Expédition seule';
    if (/VENTE/.test(tr)) return 'Vente';
    if (!ot && /^0?102\b/.test(ch)) return 'Saint-Paterne sans OT';
    return '';
  },

  // Une ligne par module parti + les modules encore sur le parc dont l'OT est faite (09/12, demande de Hugo :
  // ils attendent la commande de reconditionnement). Le n° du Planning (colonne U = ordre d'expédition) n'est
  // plus affiché : la colonne Commande montre la commande de reconditionnement reçue (commandes_loxam).
  _faLignes() {
    const F = this._faEtat();
    if (F.lignes) return F.lignes;
    const auj = new Date(); auj.setHours(0, 0, 0, 0);
    const jours = iso => { const j = this._faJour(iso); return j ? Math.round((auj - j) / 864e5) : null; };
    const dec = new Map(((F.donnees && F.donnees.modules) || []).map(m => [String(m.code).toUpperCase(), m]));
    const lv = this._faDepartsLv();
    const fiches = this._pbFichesParCode ? this._pbFichesParCode() : {};
    const cdes = this._pbCdesIndex ? this._pbCdesIndex().parCode : new Map();
    const ligne = (d, i, parti) => {
      const code = String(d.code || '').toUpperCase();
      const fin = this._faIso(d.fin);
      const depart = parti && d.lv ? (lv.get(this._lvpNum(d.lv)) || '') : '';
      const f = fiches[code];
      const excel = this._otExcelDe ? this._otExcelDe(code) : '';
      const ot = (f && f.numero_ot) || excel || '';
      // OT faite = fiche validée ou envoyée, sinon OT de l'ancienne matrice Excel
      const otFait = f ? (f.statut === 'validee' || f.statut === 'envoyee') : !!excel;
      const otLe = f && otFait ? this._faIso(f.envoye_le || f.valide_le) : '';
      const cde = ((cdes.get(code) || {}).cde || []);
      const ref = parti ? (depart || fin) : (otLe || fin);
      const m = dec.get(code) || null;
      let statut, motif = '', regle = false;
      if (m && m.statut === 'facture') statut = 'facture';
      else if (m && m.statut === 'non_facture') { statut = 'nf'; motif = m.motif || ''; }
      else if (m && m.statut === 'a_facturer') statut = 'afacturer';
      else {
        motif = this._faRegle(d, ot);
        if (motif) { statut = 'nf'; regle = true; } else statut = 'afacturer';
      }
      // Délai affiché : depuis la commande reçue (à facturer), sinon depuis l'OT faite (attente de commande),
      // sinon depuis le départ / la fin des travaux (parti sans OT faite)
      const cdeLe = cde.length ? this._faIso(cde[0].cree_le || cde[0].date_commande) : '';
      const base = cde.length ? (cdeLe || otLe || ref) : (otLe || ref);
      const age = jours(base);
      const attente = statut === 'afacturer' ? (cde.length ? 'cde' : otFait ? 'commande' : 'ot') : '';
      const ancien = statut === 'afacturer' && ref && ref < '2026-01-01';
      // Montant HT (16/12, demande de Hugo) : facture ; à facturer = commande(s) reçue(s), sinon total de l'OT
      const nb = v => (v === null || v === undefined || v === '' || isNaN(v) ? null : Number(v));
      let ht = m ? nb(m.ht) : null, htDe = ht != null ? 'facture' : '';
      if (statut === 'afacturer' && ht == null) {
        const c = cde.map(x => nb(x.total_ht));
        if (c.length && c.every(v => v != null)) { ht = c.reduce((s, v) => s + v, 0); htDe = 'commande'; }
        else if (f && nb(f.total_ht)) { ht = nb(f.total_ht); htDe = otFait ? 'ot' : 'provisoire'; }
      }
      return { ht, htDe, i, d, code, parti, fin, depart, ref, age, ot, otFait, otLe, cde, m, statut, motif, regle, ancien, attente,
        txt: [code, d.codeModule, d.module, d.chantier, d.lv, ot, ...cde.map(c => c.numero), m && m.numero, m && m.commande, d.description,
          parti ? 'parti' : 'parc'].join(' ').toLowerCase() };
    };
    const partis = (S.archive || []).map((d, i) => ligne(d, i, true));
    const dejaPartis = new Set(partis.map(l => l.code));
    const n0 = partis.length;
    const parc = (S.deps || []).map((d, j) => ({ d, i: n0 + j }))
      .filter(({ d }) => !dejaPartis.has(String(d.code || '').toUpperCase()))
      .map(({ d, i }) => ligne(d, i, false))
      .filter(l => l.otFait || l.cde.length || l.m);       // sur le parc : seulement OT faite, commande reçue ou décision
    F.lignes = partis.concat(parc);
    return F.lignes;
  },

  _faEtapeParc(d) {
    const s = d.status || {};
    return s.termine ? 'terminé' : s.aControler ? 'au contrôle' : s.enCours ? 'à l’atelier' : 'à démarrer';
  },

  _faNiveau(l) {
    if (l.statut !== 'afacturer') return '';
    if (l.ancien) return 'ancien';
    if (l.age == null) return 'orange';
    return l.age >= FA_ROUGE ? 'rouge' : l.age >= FA_ORANGE ? 'orange' : 'recent';
  },

  _faDansPeriode(l) {
    const F = this._faEtat();
    if (F.periode === 'tout') return true;
    if (!l.ref) return false;
    if (F.periode === 'annee') return l.ref >= new Date().getFullYear() + '-01-01';
    return l.age != null && l.age <= Number(F.periode);
  },

  // À facturer : sans limite de période (un oubli ancien doit rester visible) ; les autres onglets suivent la période.
  _faFiltrer(toutes) {
    const F = this._faEtat();
    const q = F.q.trim().toLowerCase();
    const l = toutes.filter(x => {
      if (F.onglet === 'anciens') { if (x.statut !== 'afacturer' || !x.ancien) return false; }
      else if (F.onglet === 'afacturer') { if (x.statut !== 'afacturer' || x.ancien) return false; }
      else if (F.onglet !== 'tous' && x.statut !== F.onglet) return false;
      if (F.types.length && !F.types.includes(String(x.d.module || ''))) return false;
      if (q) return x.txt.includes(q);
      return F.onglet === 'afacturer' || F.onglet === 'anciens' || this._faDansPeriode(x);
    });
    if (F.onglet === 'afacturer' || F.onglet === 'anciens') l.sort((a, b) => (b.age ?? -1) - (a.age ?? -1));
    else l.sort((a, b) => (b.ref || '').localeCompare(a.ref || ''));
    // Tri choisi en cliquant sur un en-tête (10/12, demande de Hugo) ; les cases vides restent en bas
    const col = F.tri && FA_TRI[F.tri.col];
    if (col) {
      const s = F.tri.sens === 'desc' ? -1 : 1;
      const v = l.map(x => [x, col(x, this)]);
      v.sort((a, b) => {
        const va = a[1], vb = b[1], na = va === '' || va == null, nb = vb === '' || vb == null;
        if (na || nb) return na === nb ? 0 : na ? 1 : -1;
        return s * (typeof va === 'number' && typeof vb === 'number' ? va - vb : String(va).localeCompare(String(vb), 'fr', { numeric: true }));
      });
      return v.map(e => e[0]);
    }
    return l;
  },

  // Clic sur un en-tête : croissant, puis décroissant, puis tri d'origine
  factTri(col) {
    const F = this._faEtat();
    F.tri = !F.tri || F.tri.col !== col ? { col, sens: 'asc' } : F.tri.sens === 'asc' ? { col, sens: 'desc' } : null;
    this._faMemo();
    const c = document.getElementById('fa-corps');
    if (c) { c.innerHTML = this._faHtmlListe(this._faLignes()); this._faMajActions(); }
  },

  _faTh(col, texte, cls = '') {
    const t = this._faEtat().tri, ici = t && t.col === col;
    const fl = ici ? (t.sens === 'asc' ? '▲' : '▼') : '↕';
    return `<th class="fa-th-tri${ici ? ' fa-th-actif' : ''}${cls ? ' ' + cls : ''}" aria-sort="${ici ? (t.sens === 'asc' ? 'ascending' : 'descending') : 'none'}"><button type="button" onclick="App.factTri('${col}')" title="Trier">${texte}<span class="fa-fleche">${fl}</span></button></th>`;
  },

  /* ─ Écran ─ */

  _faRendre() {
    const el = document.getElementById('fact-partis-root');
    if (!el || S.view !== 'fact-partis') return;
    const F = this._faEtat();
    const pret = F.donnees && S.archiveLoaded;
    const toutes = pret ? this._faLignes() : [];
    const af = toutes.filter(l => l.statut === 'afacturer' && !l.ancien);
    const rouge = af.filter(l => this._faNiveau(l) === 'rouge').length;
    const orange = af.filter(l => this._faNiveau(l) === 'orange').length;
    const sous = !pret ? 'chargement…' : `${af.length} à facturer` + (rouge ? ` · ${rouge} en retard` : '');
    _sxGarderDefilement(el);
    el.innerHTML = `<div class="sx-ecran pb-ecran">
      ${this._otEntete({ retour: { texte: 'LOXAM', action: "App.go('loxam-menu')" }, titre: 'Facturation', sousTitre: sous, large: true })}
      <div class="pb-barre"><div class="pb-barre-in">${pret ? this._faHtmlBarre(toutes, af, rouge, orange) : ''}</div></div>
      <main class="pb-contenu" id="fa-corps">${pret ? this._faHtmlListe(toutes) : '<div class="sx-chargement">Chargement des modules partis et des factures…</div>'}</main>
      <div class="pb-actions" id="fa-actions" hidden></div>
    </div>`;
    this._faMajActions();
  },

  _faHtmlBarre(toutes, af, rouge, orange) {
    const F = this._faEtat();
    const n = k => k === 'afacturer' ? af.length : k === 'anciens' ? toutes.filter(l => l.statut === 'afacturer' && l.ancien).length
      : toutes.filter(l => (k === 'tous' || l.statut === k) && this._faDansPeriode(l)).length;
    const debutMois = new Date(); debutMois.setDate(1);
    const moisIso = this._faIso(debutMois);
    const facMois = toutes.filter(l => l.statut === 'facture' && l.m && l.m.date && l.m.date >= moisIso);
    const htAf = af.reduce((s, l) => s + (l.ht || 0), 0), sansHt = af.filter(l => l.ht == null).length;
    const htMois = facMois.reduce((s, l) => s + (Number(l.m.ht) || 0), 0);
    const imp = ((F.donnees && F.donnees.imports) || []).find(i => i.genre === 'ebp');
    const sansMod = ((F.donnees && F.donnees.sans_module) || []).length;
    const anciens = toutes.filter(l => l.statut === 'afacturer' && l.ancien).length;
    const types = [...new Set(toutes.map(l => String(l.d.module || '')).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'fr'));
    return `<div class="fa-kpis">
        <button type="button" class="fa-kpi" onclick="App.factOnglet('afacturer')"><span>À facturer</span><b>${af.length}</b>
          <span>${_cdeEuros(htAf)} HT${sansHt ? ` · ${sansHt} sans montant` : ''}</span>
          <span class="fa-kpi-l">${rouge ? `<i class="fa-p fa-p-rouge">${rouge} à ${FA_ROUGE} j et +</i>` : ''}${orange ? `<i class="fa-p fa-p-orange">${orange} de ${FA_ORANGE} à ${FA_ROUGE} j</i>` : ''}${anciens ? `<i class="fa-p fa-p-gris">+ ${anciens} avant 2026</i>` : ''}</span></button>
        <div class="fa-kpi"><span>Facturés ce mois-ci</span><b>${facMois.length}</b><span>${_cdeEuros(htMois)} HT</span></div>
        <div class="fa-kpi"><span>Dernier import EBP</span><b class="fa-kpi-date">${imp ? new Date(imp.le).toLocaleDateString('fr-FR') : 'aucun'}</b>
          <span>${imp ? `${imp.nb_lues} factures · ${imp.nb_nouveaux} modules facturés` : 'Importez l’export EBP'}${sansMod ? ` · <button type="button" class="cd-lien" onclick="App.factSansModule()">${sansMod} sans module</button>` : ''}</span></div>
      </div>
      <div class="pb-ligne">
        <div class="pb-defile" role="group" aria-label="Statut">${FA_ONGLETS.map(([k, nom]) =>
          `<button type="button" class="pb-onglet" aria-pressed="${F.onglet === k}" onclick="App.factOnglet('${k}')">${nom} <b>${n(k)}</b></button>`).join('')}</div>
        <span class="cd-espace"></span>
        <label class="pb-bouton cd-importer" title="Export EBP (exportebp.xlsx) ou ancienne matrice (.xlsm)">Importer l’export EBP…
          <input type="file" accept=".xlsx,.xls,.xlsm,.csv,.txt" hidden onchange="App.factImporter(this.files[0]);this.value=''"></label>
        <button type="button" class="pb-bouton" onclick="App._faCharger(true)">Actualiser</button>
      </div>
      <div class="pb-ligne">
        <label class="sx-sr" for="fa-periode">Période de départ</label>
        <select id="fa-periode" class="fa-select" onchange="App.factPeriode(this.value)" ${F.onglet === 'afacturer' || F.onglet === 'anciens' ? 'disabled title="Toujours sans limite de période"' : ''}>
          ${FA_PERIODES.map(([k, t]) => `<option value="${k}" ${F.periode === k ? 'selected' : ''}>${t}</option>`).join('')}</select>
        ${this._faHtmlTypes(toutes, types)}
        <div class="sx-recherche pb-recherche">${_OT_SVG_LOUPE}
          <label for="fa-q" class="sx-sr">Rechercher</label>
          <input id="fa-q" type="search" placeholder="Code, n° module, agence, LV, OT, commande, facture…" value="${_otEsc(F.q)}" oninput="App.factRecherche(this.value)">
        </div>
      </div>`;
  },

  // Filtre Modèle à cases à cocher (comme le filtre Type de Production) ; totaux selon l'onglet et la période affichés
  _faHtmlTypes(toutes, types) {
    const F = this._faEtat(), sel = F.types, n = {};
    const types0 = F.types; F.types = [];
    const q0 = F.q; F.q = '';
    this._faFiltrer(toutes).forEach(l => { const t = String(l.d.module || ''); if (t) n[t] = (n[t] || 0) + 1; });
    F.types = types0; F.q = q0;
    const libelle = !sel.length ? 'Tous les modèles' : sel.length === 1 ? sel[0] : sel.length + ' modèles';
    return `<span class="sx-sr" id="fa-type-lib">Modèle</span>
      <details class="pb-multi" id="fa-types" ${F.typesOuvert ? 'open' : ''} ontoggle="App.factTypesOuvert(this.open)">
        <summary class="pb-select fa-select" aria-labelledby="fa-type-lib">${_otEsc(libelle)}</summary>
        <div class="pb-multi-liste" role="group" aria-label="Modèles">
          <label class="pb-multi-tous"><input type="checkbox" ${!sel.length ? 'checked' : ''} onchange="App.factTypesTous()"> Tous</label>
          ${types.map(t => `<label><input type="checkbox" value="${_otEsc(t)}" ${sel.includes(t) ? 'checked' : ''} onchange="App.factTypeCoche(this.value, this.checked)"> <span>${_otEsc(t)}</span> <span class="pb-gris">${n[t] || 0}</span></label>`).join('')}
        </div>
      </details>`;
  },

  _faHtmlListe(toutes) {
    const F = this._faEtat();
    const l = this._faFiltrer(toutes);
    if (!l.length) return `<div class="sx-carte"><div class="sx-vide">${F.q ? 'Aucun module pour cette recherche.' : F.onglet === 'afacturer' || F.onglet === 'anciens' ? 'Rien à facturer.' : 'Aucun module pour ces filtres.'}</div></div>`;
    const part = l.slice(0, F.page);
    const imprimables = l.filter(x => this._faBons(x).length);
    const tout = imprimables.length && imprimables.every(x => F.sel.has(x.code));
    return `<p class="sx-aide fa-info">${l.length.toLocaleString('fr-FR')} module${l.length > 1 ? 's' : ''}${F.q ? ' · recherche sur tout l’historique' : ''}${F.tri ? ' · trié par colonne (cliquer à nouveau sur l’en-tête pour revenir au tri d’origine)' : F.onglet === 'afacturer' || F.onglet === 'anciens' ? ' · les plus anciens d’abord' : ''}</p>
      <div class="sx-carte cd-tableau-cadre"><table class="cd-tableau fa-tableau">
      <thead><tr><th class="cd-case">${imprimables.length ? `<input type="checkbox" aria-label="Tout sélectionner" title="Sélectionner les ${imprimables.length} modules qui ont un bon de commande" ${tout ? 'checked' : ''} onclick="event.stopPropagation(); App.factSelTout(this.checked)">` : ''}</th>${this._faTh('code', 'Code')}${this._faTh('module', 'N° module')}${this._faTh('modele', 'Modèle')}${this._faTh('agence', 'Agence')}${this._faTh('fin', 'Fin travaux')}${this._faTh('depart', 'Parti / parc')}${this._faTh('lv', 'LV')}${this._faTh('ot', 'N° OT')}${this._faTh('cde', 'Commande')}${this._faTh('facture', 'Facture')}${this._faTh('ht', 'Montant HT', 'cd-num')}${this._faTh('statut', 'Statut')}</tr></thead>
      <tbody>${part.map(x => this._faHtmlLigne(x)).join('')}</tbody></table>
      ${l.length > part.length ? `<div class="fa-plus"><button type="button" class="sx-btn sx-btn-second" onclick="App.factPlus()">Afficher ${Math.min(FA_PAGE, l.length - part.length)} de plus (${l.length - part.length} restants)</button></div>` : ''}
      </div>`;
  },

  _faHtmlStatut(x) {
    if (x.statut === 'facture') return `<span class="fa-p fa-p-vert">Facturé</span>`;
    if (x.statut === 'nf') return `<span class="fa-p fa-p-gris" title="${x.regle ? 'Règle automatique — ouvrir pour la changer' : 'Décision enregistrée'}">Non facturé · ${_otEsc(x.motif)}${x.regle ? ' <i>(règle)</i>' : ''}</span>`;
    const niv = this._faNiveau(x);
    if (niv === 'ancien') return `<span class="fa-p fa-p-gris">Ancien, à vérifier</span>`;
    const cls = niv === 'rouge' ? 'fa-p-rouge' : niv === 'orange' ? 'fa-p-orange' : 'fa-p-bleu';
    const texte = x.attente === 'commande' ? 'Attente commande' : x.attente === 'ot' ? 'OT à faire' : 'À facturer';
    const titre = x.attente === 'commande' ? 'OT faite, commande de reconditionnement pas encore reçue — jours depuis l’OT'
      : x.attente === 'ot' ? 'Parti sans OT faite — jours depuis le départ' : 'Commande reçue — jours depuis la commande';
    return `<span class="fa-p ${cls}" title="${titre}">${texte}${x.age != null ? ' · ' + x.age + ' j' : ''}</span>`;
  },

  // Montant pas encore facturé : l'origine est dans l'infobulle ; fiche pas encore validée = en gris, précédé de ≈
  _faHtmlHt(x) {
    if (x.ht == null) return '';
    const t = { commande: 'Montant de la commande reçue', ot: 'Total de l’OT (pas encore facturé)', provisoire: 'Fiche d’opérations pas encore validée : montant provisoire' }[x.htDe];
    if (!t) return _cdeEuros(x.ht);
    return `<span title="${t}"${x.htDe === 'provisoire' ? ' class="sx-aide"' : ''}>${x.htDe === 'provisoire' ? '≈ ' : ''}${_cdeEuros(x.ht)}</span>`;
  },

  // « Parti le … » ou « Sur le parc » (+ étape)
  _faHtmlOu(x) {
    if (!x.parti) return `<span class="fa-p fa-p-parc" title="Pas encore parti">Sur le parc</span> <span class="sx-aide">${_otEsc(this._faEtapeParc(x.d))}</span>`;
    return x.depart ? `Parti ${this._faFr(x.depart)}`
      : `Parti <span class="sx-aide" title="Date de départ inconnue : fin des travaux">≈ ${this._faFr(x.fin)}</span>`;
  },

  // Commande de reconditionnement : celle de la facture, sinon celle(s) reçue(s), sinon « en attente »
  _faHtmlCde(x) {
    if (x.m && x.m.statut === 'facture' && x.m.commande) return _otEsc(x.m.commande);
    if (x.cde.length) return x.cde.map(c => _otEsc(c.numero)).join(', ');
    return x.attente === 'commande' ? '<span class="sx-aide">en attente</span>' : '';
  },

  _faHtmlLigne(x) {
    const d = x.d, m = x.m;
    const fac = m && m.statut === 'facture'
      ? (m.numero ? `<b class="fa-num">${_otEsc(m.numero)}</b>${m.date ? ` <span class="sx-aide">${this._faFr(this._faIso(m.date))}</span>` : ''}${m.source !== 'ebp' ? ` <span class="sx-aide">· ${m.source === 'matrice' ? 'matrice' : 'saisie'}</span>` : ''}`
        : '<span class="sx-aide">cochée dans la matrice, sans n°</span>')
      : '';
    const bons = this._faBons(x);
    return `<tr class="fa-ligne" onclick="App.factModule(${x.i})">
      <td class="cd-case" onclick="event.stopPropagation()">${bons.length ? `<input type="checkbox" data-id="${_otEsc(x.code)}" aria-label="Sélectionner ${_otEsc(x.code)}" title="Bon de commande ${_otEsc(bons.map(c => c.numero).join(', '))}" ${this._faEtat().sel.has(x.code) ? 'checked' : ''} onclick="App.factSel('${_otEsc(x.code)}', this.checked)">` : ''}</td>
      <td><b>${_otEsc(x.code)}</b></td><td>${_otEsc(d.codeModule)}</td><td>${_otEsc(d.module)}</td>
      <td class="fa-ag" title="${_otEsc(d.chantier)}">${_otEsc(d.chantier)}</td>
      <td>${this._faFr(x.fin)}</td><td>${this._faHtmlOu(x)}</td><td>${_otEsc(d.lv)}</td><td>${_otEsc(x.ot)}</td>
      <td>${this._faHtmlCde(x)}</td><td>${fac}</td>
      <td class="cd-num">${this._faHtmlHt(x)}</td><td>${this._faHtmlStatut(x)}</td></tr>`;
  },

  /* ─ Impression des bons de commande (09/12, déplacée depuis LOXAM › Commandes) ─
     Les bons d'origine des modules cochés, en un seul PDF, dans l'ordre affiché ; chaque page reçoit en haut
     un bandeau SONOTRAD avec le n° de facture, le n° d'OT, la commande et le module (page agrandie : rien n'est caché). */

  // Commandes de reconditionnement du module qui ont un PDF : celle de la facture si elle est connue, sinon toutes
  _faBons(x) {
    const avec = (x.cde || []).filter(c => c.pdf && c.pdf.id);
    const num = x.m && x.m.statut === 'facture' && x.m.commande ? String(x.m.commande).trim() : '';
    const la = num ? avec.filter(c => String(c.numero).trim() === num) : [];
    return la.length ? la : avec;
  },
  factSel(code, on) { const F = this._faEtat(); if (on) F.sel.add(code); else F.sel.delete(code); this._faMajActions(); },
  factSelTout(on) {
    const F = this._faEtat();
    const l = this._faFiltrer(this._faLignes()).filter(x => this._faBons(x).length);
    l.forEach(x => on ? F.sel.add(x.code) : F.sel.delete(x.code));
    if (!on) F.sel.clear();
    this._faRendre();
  },
  _faMajActions() {
    const bar = document.getElementById('fa-actions');
    if (!bar) return;
    const n = this._faEtat().sel.size;
    bar.hidden = !n;
    bar.innerHTML = n ? `<div class="pb-actions-in">
        <b>${n} module${n > 1 ? 's' : ''} sélectionné${n > 1 ? 's' : ''}</b>
        <button type="button" class="pb-action pb-action-etape" onclick="App.factImprimer()">Imprimer les bons de commande</button>
        <button type="button" class="pb-action pb-action-discret" onclick="App.factSelTout(false)">Tout désélectionner</button>
      </div>` : '';
  },

  async factImprimer() {
    const F = this._faEtat();
    const C = S.cmd = S.cmd || {}; C.pdfs = C.pdfs || {};   // mémoire partagée avec l'écran Commandes
    // Ordre affiché ; modules cochés hors du filtre courant ajoutés à la fin
    const vus = this._faFiltrer(this._faLignes());
    const reste = this._faLignes().filter(x => F.sel.has(x.code) && !vus.includes(x));
    const morceaux = [];
    vus.filter(x => F.sel.has(x.code)).concat(reste).forEach(x => this._faBons(x).forEach(c => {
      const cle = 'cde-' + c.id, m = x.m && x.m.statut === 'facture' ? x.m : null;
      morceaux.push({
        nom: x.code + ' (cde ' + c.numero + ')',
        facture: m && m.numero ? 'Facture ' + m.numero + (m.date ? ' du ' + this._faFr(this._faIso(m.date)) : '') : 'Facture : —',
        ot: 'OT ' + (x.ot || c.ot_numero || '—'), cde: 'Cde ' + c.numero,
        module: (x.d.codeModule ? 'Module ' + x.d.codeModule + ' - ' : '') + x.code,
        code: x.code, parti: x.parti,
        charger: () => C.pdfs[cle] || (C.pdfs[cle] = this._otPost({ action: 'cmd_pdf', type: 'cde', id: c.id }, 90000)
          .then(r => r.pdf).catch(e => { delete C.pdfs[cle]; throw e; })),
      });
    }));
    if (!morceaux.length) return this.toast('Aucun bon de commande pour cette sélection');
    // Onglet ouvert tout de suite (sinon bloqué comme fenêtre surgissante après l'attente)
    const fen = window.open('', '_blank');
    if (fen) fen.document.write('<p style="font:16px sans-serif;padding:24px">Préparation du PDF à imprimer…</p>');
    const manquants = [];
    try {
      await this._cdeLibs();
      const { PDFDocument, StandardFonts, rgb, degrees } = window.PDFLib;
      // Téléchargements 6 à la fois (un appel Apps Script prend plusieurs secondes), assemblage dans l'ordre
      const res = new Array(morceaux.length);
      let suivant = 0, finis = 0;
      const ouvrier = async () => {
        while (suivant < morceaux.length) {
          const i = suivant++;
          try { res[i] = { ok: await morceaux[i].charger() }; } catch (e) { res[i] = { err: e }; }
          this.toast('⏳ Bon ' + (++finis) + ' / ' + morceaux.length + '…', 60000);
        }
      };
      // QR code : lien du dossier Drive de chaque module (action drive_link, comme le bouton du code dans Production)
      const dossiers = C.dossiers = C.dossiers || {};
      const lienDe = mc => dossiers[mc.code] || (dossiers[mc.code] = _fetchWithTimeout(`${S.apiUrl}?action=drive_link&code=${encodeURIComponent(mc.code)}&source=${mc.parti ? 'archive' : 'production'}`, {}, 30000)
        .then(r => r.json()).then(d => (d.status === 'ok' && d.lienDrive) || '').catch(() => { delete dossiers[mc.code]; return ''; }));
      const liens = Promise.all(morceaux.map(lienDe));
      await Promise.all(Array.from({ length: Math.min(6, morceaux.length) }, ouvrier));
      const qrs = (await liens).map(u => { try { return u ? _qrMatrice(u) : null; } catch (e) { return null; } });
      const doc = await PDFDocument.create();
      const gras = await doc.embedFont(StandardFonts.HelveticaBold), normal = await doc.embedFont(StandardFonts.Helvetica);
      const bleu = rgb(12 / 255, 78 / 255, 162 / 255), jaune = rgb(245 / 255, 168 / 255, 0), noir = rgb(0.08, 0.14, 0.2);
      // Helvetica standard = WinAnsi : tout caractère hors Latin-1 est remplacé (sinon pdf-lib refuse le texte)
      const net = t => String(t).replace(/[’‘]/g, "'").replace(/[–—]/g, '-').replace(/[^\x20-\x7E\xA0-\xFF]/g, '?');
      // Bandeau de 72 pt : textes et QR code à 18 pt du bord au moins (marge que l'imprimante n'imprime pas)
      const B = 72, Q = 44;
      for (let i = 0; i < morceaux.length; i++) {
        try {
          if (res[i].err) throw res[i].err;
          const mc = morceaux[i], qr = qrs[i];
          const src = await PDFDocument.load(_cdeOctets(res[i].ok), { ignoreEncryption: true });
          const pages = src.getPages();
          const emb = await doc.embedPages(pages);
          pages.forEach((pg, k) => {
            const e = emb[k], r = ((pg.getRotation().angle % 360) + 360) % 360;
            const W = r % 180 ? e.height : e.width, H = r % 180 ? e.width : e.height;   // taille affichée
            const p = doc.addPage([W, H + B]);
            // page d'origine sous le bandeau, rotation d'affichage reprise
            const pos = { 0: [0, 0], 90: [0, H], 180: [W, H], 270: [W, 0] }[r] || [0, 0];
            p.drawPage(e, { x: pos[0], y: pos[1], rotate: degrees(-r) });
            p.drawRectangle({ x: 0, y: H, width: W, height: B, color: rgb(1, 1, 1) });
            p.drawRectangle({ x: 24, y: H + 4, width: W - 48, height: 1.5, color: bleu });
            // QR code à droite (vecteurs : net à l'impression)
            let droite = W - 28;
            if (qr) {
              const u = Q / qr.taille, x0 = W - 28 - Q, y0 = H + 12;
              for (let a = 0; a < qr.taille; a++) for (let b = 0; b < qr.taille; b++)
                if (qr.m[a][b]) p.drawRectangle({ x: x0 + b * u, y: y0 + Q - (a + 1) * u, width: u + 0.05, height: u + 0.05, color: rgb(0, 0, 0) });
              p.drawText('Dossier', { x: x0 - normal.widthOfTextAtSize('Dossier', 7) - 4, y: y0 + 2, size: 7, font: normal, color: rgb(0.4, 0.45, 0.5) });
              droite = x0 - 44;
            }
            // Ligne 1 : SONOTRAD + facture ; ligne 2 : OT (gras), commande, module - code planning
            const ecrire = (morceauxTxt, y) => {
              let x = 34;
              morceauxTxt.forEach(([t, f, size, couleur]) => {
                const txt = net(t);
                if (x + f.widthOfTextAtSize(txt, size) > droite) return;
                p.drawText(txt, { x, y, size, font: f, color: couleur });
                x += f.widthOfTextAtSize(txt, size) + 16;
              });
            };
            p.drawRectangle({ x: 24, y: H + 14, width: 3, height: 38, color: jaune });
            ecrire([['SONOTRAD', gras, 12, bleu], [mc.facture, gras, 11, noir]], H + 38);
            ecrire([[mc.ot, gras, 10.5, noir], [mc.cde, normal, 10.5, noir], [mc.module, normal, 10.5, noir]], H + 18);
          });
        } catch (e) { manquants.push(morceaux[i].nom + ' (' + e.message + ')'); }
      }
      if (!doc.getPageCount()) throw new Error('aucun bon disponible');
      const url = URL.createObjectURL(new Blob([await doc.save()], { type: 'application/pdf' }));
      if (fen && !fen.closed) fen.location.href = url; else this._lienSecours(url, 'Bons de commande à imprimer');
      setTimeout(() => URL.revokeObjectURL(url), 300000);
      const ok = morceaux.length - manquants.length;
      this.toast('✓ ' + ok + ' bon' + (ok > 1 ? 's' : '') + ' dans l’onglet ouvert : Ctrl+P pour imprimer'
        + (manquants.length ? ' — sans : ' + manquants.join(' ; ') : ''), manquants.length ? 10000 : 5000);
    } catch (e) {
      if (fen && !fen.closed) fen.close();
      this.toast('Impression impossible : ' + e.message, 7000);
    }
  },

  factOnglet(k) { const F = this._faEtat(); F.onglet = k; F.page = FA_PAGE; this._faMemo(); this._faRendre(); },
  factPeriode(v) { const F = this._faEtat(); F.periode = v; F.page = FA_PAGE; this._faMemo(); this._faRendre(); },
  factTypeCoche(t, on) {
    const F = this._faEtat(), s = new Set(F.types);
    if (on) s.add(t); else s.delete(t);
    F.types = [...s]; F.typesOuvert = true; F.page = FA_PAGE; this._faMemo(); this._faRendre();
  },
  factTypesTous() { const F = this._faEtat(); F.types = []; F.typesOuvert = true; F.page = FA_PAGE; this._faMemo(); this._faRendre(); },
  factTypesOuvert(ouvert) {
    this._faEtat().typesOuvert = ouvert;
    if (!ouvert || this._faTypesFermer) return;
    // Clic en dehors ou Échap : la liste se referme (installé une seule fois)
    this._faTypesFermer = e => {
      const d = document.getElementById('fa-types');
      if (!d || !d.open) return;
      if (e.type === 'keydown' ? e.key === 'Escape' : !d.contains(e.target)) d.open = false;
    };
    document.addEventListener('click', this._faTypesFermer);
    document.addEventListener('keydown', this._faTypesFermer);
  },
  factPlus() { this._faEtat().page += FA_PAGE; this._faRendre(); },
  factRecherche(v) {
    const F = this._faEtat(); F.q = v; F.page = FA_PAGE;
    clearTimeout(F.tq);
    F.tq = setTimeout(() => {
      const c = document.getElementById('fa-corps');
      if (c && S.view === 'fact-partis') c.innerHTML = this._faHtmlListe(this._faLignes());
    }, 200);
  },
  _faMemo() { try { const F = this._faEtat(); localStorage.setItem('snt_fa', JSON.stringify({ onglet: F.onglet, periode: F.periode, types: F.types, tri: F.tri || null })); } catch (e) {} },

  /* ─ Fiche d'un module ─ */

  factModule(i) {
    const x = this._faLignes().find(l => l.i === i);
    if (!x) return;
    const d = x.d, m = x.m;
    const ligne = (t, v) => v ? `<div class="fa-dl"><span>${t}</span><b>${v}</b></div>` : '';
    const voile = document.createElement('div');
    voile.className = 'sx-voile';
    voile.innerHTML = `<div class="sx-fenetre fa-fenetre" role="dialog" aria-modal="true" aria-labelledby="fa-m-titre">
      <h3 id="fa-m-titre">${_otEsc(x.code)} · ${_otEsc(d.codeModule || '')} ${_otEsc(d.module || '')}</h3>
      <div>${this._faHtmlStatut(x)}</div>
      <div class="fa-dls">
        ${ligne('Agence', _otEsc(d.chantier))}${ligne('Travaux', _otEsc(d.description))}
        ${ligne('Fin travaux', this._faFr(x.fin))}${x.parti ? ligne('Départ', x.depart ? this._faFr(x.depart) + (d.lv ? ' · LV ' + _otEsc(d.lv) : '') : d.lv ? 'LV ' + _otEsc(d.lv) + ' (date inconnue)' : 'date inconnue')
          : ligne('Où', 'Sur le parc · ' + _otEsc(this._faEtapeParc(d)) + (d.lv ? ' · LV ' + _otEsc(d.lv) : ''))}
        ${ligne('N° OT', _otEsc(x.ot) + (x.otLe ? ' · faite le ' + this._faFr(x.otLe) : ''))}${ligne('Commande', this._faHtmlCde(x))}
        ${m && m.statut === 'facture' ? ligne('Facture', (m.numero ? _otEsc(m.numero) : 'cochée dans la matrice, sans n°') + (m.date ? ' du ' + this._faFr(this._faIso(m.date)) : '') + (m.ht != null ? ' · ' + _cdeEuros(m.ht) + ' HT' : '')) : ''}
        ${m ? ligne('Enregistré', `${m.source === 'ebp' ? 'import EBP' : m.source === 'matrice' ? 'reprise de la matrice' : 'à la main'}${m.par ? ' par ' + _otEsc(m.par) : ''}${m.le ? ' le ' + new Date(m.le).toLocaleDateString('fr-FR') : ''}`) : ''}
      </div>
      ${x.statut !== 'facture' || (m && m.source === 'saisie') ? `<fieldset class="fa-bloc"><legend>Facturé (saisie à la main)</legend>
        <div class="fa-champs">
          <label>N° de facture<input id="fa-num" class="sx-champ" type="text" placeholder="26/00xxx" value="${_otEsc(m && m.statut === 'facture' ? m.numero || '' : '')}"></label>
          <label>Date<input id="fa-date" class="sx-champ" type="date" value="${_otEsc(m && m.date ? this._faIso(m.date) : '')}"></label>
          <label>Montant HT<input id="fa-ht" class="sx-champ" type="number" step="0.01" inputmode="decimal" value="${m && m.ht != null && m.statut === 'facture' ? m.ht : ''}"></label>
        </div>
        <p class="sx-aide">D’habitude inutile : l’import de l’export EBP le remplit tout seul.</p>
        <button type="button" class="sx-btn sx-btn-principal" data-fa="facture">Enregistrer la facture</button></fieldset>` : ''}
      ${x.statut !== 'nf' || x.regle ? `<fieldset class="fa-bloc"><legend>${x.regle ? 'Confirmer ou changer le motif' : 'Ne sera pas facturé'}</legend>
        <label class="sx-sr" for="fa-motif">Motif</label>
        <select id="fa-motif" class="sx-champ">${FA_MOTIFS.map(t => `<option ${x.motif === t ? 'selected' : ''}>${_otEsc(t)}</option>`).join('')}${x.regle && !FA_MOTIFS.includes(x.motif) ? `<option selected>${_otEsc(x.motif)}</option>` : ''}</select>
        <input id="fa-motif-autre" class="sx-champ" type="text" placeholder="Précision (facultatif)">
        <button type="button" class="sx-btn sx-btn-second" data-fa="non_facture">Enregistrer « ne sera pas facturé »</button></fieldset>` : ''}
      <div class="sx-fenetre-boutons">
        ${x.statut === 'nf' && x.regle ? `<button type="button" class="sx-btn sx-btn-discret" data-fa="a_facturer" title="La règle se trompe : le module doit être facturé">Il doit être facturé</button>` : ''}
        ${m ? `<button type="button" class="sx-btn sx-btn-discret" data-fa="auto" title="Retire la décision enregistrée : le module reprend son statut calculé">Retirer la décision</button>` : ''}
        <button type="button" class="sx-btn sx-btn-discret" data-fa="fermer">Fermer</button>
      </div></div>`;
    const fin = () => { voile.remove(); document.removeEventListener('keydown', esc); };
    const esc = e => { if (e.key === 'Escape') fin(); };
    document.addEventListener('keydown', esc);
    voile.addEventListener('click', async e => {
      if (e.target === voile) return fin();
      const b = e.target.closest('[data-fa]');
      if (!b || b.disabled) return;
      const a = b.dataset.fa;
      if (a === 'fermer') return fin();
      const p = { action: 'fact_maj', code: x.code, statut: a };
      if (a === 'facture') {
        p.numero = voile.querySelector('#fa-num').value.trim();
        p.date = voile.querySelector('#fa-date').value;
        p.ht = voile.querySelector('#fa-ht').value;
        if (!p.numero) { this.toast('N° de facture manquant'); return; }
      }
      if (a === 'non_facture') {
        const pr = voile.querySelector('#fa-motif-autre').value.trim();
        p.motif = voile.querySelector('#fa-motif').value + (pr ? ' — ' + pr : '');
      }
      b.disabled = true;
      try {
        const r = await this._otPost(p, 30000);
        this._faMajModule(x.code, r.module);
        fin();
        this.toast('✓ Enregistré', 2500);
      } catch (err) { b.disabled = false; this.toast('Impossible : ' + err.message, 6000); }
    });
    document.body.appendChild(voile);
  },

  _faMajModule(code, mod) {
    const F = this._faEtat();
    if (!F.donnees) return;
    const l = (F.donnees.modules || []).filter(m => String(m.code).toUpperCase() !== code);
    if (mod) l.push(mod);
    F.donnees.modules = l;
    F.lignes = null;
    this._faRendre();
  },

  factSansModule() {
    const F = this._faEtat();
    const l = (F.donnees && F.donnees.sans_module) || [];
    const voile = document.createElement('div');
    voile.className = 'sx-voile';
    voile.innerHTML = `<div class="sx-fenetre fa-fenetre" role="dialog" aria-modal="true" aria-labelledby="fa-s-titre">
      <h3 id="fa-s-titre">Factures EBP sans module (${l.length})</h3>
      <p class="sx-aide">Aucun module parti ne correspond : n° de module absent ou mal saisi dans EBP, ou facture hors LOXAM. Corrigez le n° de module dans EBP puis réimportez l’export.</p>
      <div class="cd-tableau-cadre fa-liste-courte"><table class="cd-tableau"><thead><tr><th>Facture</th><th>Date</th><th>N° module</th><th>Commande</th><th class="cd-num">HT</th></tr></thead>
      <tbody>${l.map(f => `<tr><td><b>${_otEsc(f.numero)}</b></td><td>${this._faFr(this._faIso(f.date))}</td><td>${_otEsc(f.module || '—')}</td><td>${_otEsc(f.commande || '—')}</td><td class="cd-num">${f.ht != null ? _cdeEuros(f.ht) : ''}</td></tr>`).join('')}</tbody></table></div>
      <div class="sx-fenetre-boutons"><button type="button" class="sx-btn sx-btn-discret" data-r="1">Fermer</button></div></div>`;
    voile.addEventListener('click', e => { if (e.target === voile || e.target.closest('[data-r]')) voile.remove(); });
    document.body.appendChild(voile);
  },

  /* ─ Import : export EBP ou ancienne matrice ─ */

  async factImporter(fichier) {
    if (!fichier) return;
    if (!S.archiveLoaded) { this.toast('Attendez la fin du chargement des partis'); return; }
    try {
      const buf = new Uint8Array(await fichier.arrayBuffer());
      const zip = buf[0] === 0x50 && buf[1] === 0x4B;          // .xlsx / .xlsm (archive) ; sinon texte CSV
      if (zip && typeof XLSX === 'undefined') throw new Error('Lecteur Excel non chargé : rechargez la page');
      if (zip) {
        const wb = XLSX.read(buf, { type: 'array', bookSheets: true });
        if (wb.SheetNames.includes('PLANNING') && wb.SheetNames.includes('Historique OT')) return this._faImporterMatrice(buf, fichier.name);
        const wb2 = XLSX.read(buf, { type: 'array' });
        const rows = XLSX.utils.sheet_to_json(wb2.Sheets[wb2.SheetNames[0]], { header: 1, raw: false, defval: '' });
        return this._faImporterEbp(rows, fichier.name);
      }
      const texte = new TextDecoder('windows-1252').decode(buf);
      return this._faImporterEbp(_faCsv(texte), fichier.name);
    } catch (e) { this.toast('Import impossible : ' + e.message, 7000); }
  },

  // Lignes EBP → [{numero, date, ht, module, interne, commande, affaire, code}] rattachées
  _faImporterEbp(rows, nom) {
    if (!rows.length) throw new Error('Fichier vide');
    const h = rows[0].map(v => String(v || '').trim().toLowerCase());
    const col = (re, defaut) => { const i = h.findIndex(t => re.test(t)); return i >= 0 ? i : defaut; };
    const iNum = col(/n° document|n°document/, 0), iDate = col(/document - date$/, 1), iHt = col(/total brut ht/, 50),
      iCde = col(/commande du client/, 69), iMod = col(/code module/, 102), iAff = col(/affaire loxam/, 123), iInt = col(/code interne/, 124);
    if (!/document/.test(h[iNum] || '')) throw new Error('Ce fichier ne ressemble pas à un export EBP (en-tête « Document - N° document » attendu)');
    const nombre = v => { const n = parseFloat(String(v || '').replace(/\s| /g, '').replace(',', '.')); return isNaN(n) ? null : n; };
    const date = v => { const s = String(v || '').trim(); let m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/); if (m) return `${m[3].length === 2 ? '20' + m[3] : m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`; m = s.match(/^\d{4}-\d{2}-\d{2}/); return m ? m[0] : ''; };
    const fac = new Map();
    rows.slice(1).forEach(r => {
      const numero = String(r[iNum] || '').trim();
      if (!numero) return;
      const module = String(r[iMod] || '').trim(), interne = String(r[iInt] || '').trim().toUpperCase();
      const k = numero + '|' + module;
      const f = fac.get(k) || { numero, date: date(r[iDate]), ht: null, module, interne: '', commande: '', affaire: '' };
      const ht = nombre(r[iHt]);
      if (ht != null) f.ht = f.ht == null ? ht : Math.max(f.ht, ht);   // total du document, répété sur chaque ligne
      if (interne) f.interne = interne;
      if (String(r[iCde] || '').trim()) f.commande = String(r[iCde]).trim();
      if (String(r[iAff] || '').trim()) f.affaire = String(r[iAff]).trim();
      fac.set(k, f);
    });
    const factures = [...fac.values()].filter(f => f.module || f.interne);   // sans module ni code : hors LOXAM, ignorée
    const ignorees = fac.size - factures.length;
    // Modules connus (partis + sur parc) : par code et par n° de module normalisé
    const lv = this._faDepartsLv();
    const tous = [...(S.archive || []).map(d => ({ d, parti: true })), ...(S.deps || []).map(d => ({ d, parti: false }))];
    const parCode = new Map(), parMod = new Map();
    tous.forEach(t => {
      const code = String(t.d.code || '').toUpperCase();
      const ref = (t.d.lv && lv.get(this._lvpNum(t.d.lv))) || this._faIso(t.d.fin) || '';
      const o = { code, ref, parti: t.parti };
      parCode.set(code, o);
      const k = this._faModNorm(t.d.codeModule);
      if (k) { if (!parMod.has(k)) parMod.set(k, []); parMod.get(k).push(o); }
    });
    const dec = new Map(((this._faEtat().donnees && this._faEtat().donnees.modules) || []).map(m => [String(m.code).toUpperCase(), m]));
    let parInterne = 0, parNumero = 0;
    factures.forEach(f => {
      f.code = '';
      if (f.interne && parCode.has(f.interne)) { f.code = f.interne; parInterne++; return; }
      const cands = (parMod.get(this._faModNorm(f.module)) || []).filter(o => o.ref && f.date)
        .map(o => ({ o, ecart: (this._faJour(f.date) - this._faJour(o.ref)) / 864e5 }))
        .filter(c => c.ecart > -45 && c.ecart < 150)
        .sort((a, b) => Math.abs(a.ecart) - Math.abs(b.ecart));
      if (cands.length) { f.code = cands[0].o.code; parNumero++; }
    });
    const rattachees = factures.filter(f => f.code);
    const nouvelles = rattachees.filter(f => { const m = dec.get(f.code); return !m || m.statut !== 'facture' || m.source !== 'ebp'; });
    const sans = factures.filter(f => !f.code);
    const voile = document.createElement('div');
    voile.className = 'sx-voile';
    voile.innerHTML = `<div class="sx-fenetre fa-fenetre" role="dialog" aria-modal="true" aria-labelledby="fa-i-titre">
      <h3 id="fa-i-titre">Import de l’export EBP</h3>
      <p class="sx-aide">${_otEsc(nom)}</p>
      <div class="fa-res">
        <div><b>${factures.length}</b>factures LOXAM lues</div>
        <div><b>${rattachees.length}</b>rattachées à un module <span class="sx-aide">(${parInterne} par code, ${parNumero} par n° de module)</span></div>
        <div><b>${nouvelles.length}</b>nouveaux modules facturés</div>
        <div><b>${sans.length}</b>sans module trouvé</div>
      </div>
      ${ignorees ? `<p class="sx-aide">${ignorees} facture${ignorees > 1 ? 's' : ''} sans n° de module ni code (hors LOXAM) ignorée${ignorees > 1 ? 's' : ''}.</p>` : ''}
      ${sans.length ? `<p><b>Sans module :</b> elles restent listées dans l’écran (« sans module ») jusqu’à ce qu’un réimport les rattache.</p>
        <div class="cd-tableau-cadre fa-liste-courte"><table class="cd-tableau"><tbody>${sans.slice(0, 60).map(f => `<tr><td><b>${_otEsc(f.numero)}</b></td><td>${this._faFr(f.date)}</td><td>module ${_otEsc(f.module || '—')}</td><td>cde ${_otEsc(f.commande || '—')}</td><td class="cd-num">${f.ht != null ? _cdeEuros(f.ht) : ''}</td></tr>`).join('')}</tbody></table></div>` : ''}
      <div class="sx-fenetre-boutons">
        <button type="button" class="sx-btn sx-btn-discret" data-r="0">Annuler</button>
        <button type="button" class="sx-btn sx-btn-principal" data-r="1">Valider l’import</button>
      </div></div>`;
    voile.addEventListener('click', async e => {
      if (e.target === voile) return voile.remove();
      const b = e.target.closest('[data-r]');
      if (!b || b.disabled) return;
      if (b.dataset.r !== '1') return voile.remove();
      b.disabled = true; b.textContent = 'Envoi…';
      try {
        let lues = 0, nouv = 0;
        for (let i = 0; i < factures.length; i += 800) {
          const lot = factures.slice(i, i + 800).map(f => ({ numero: f.numero, date: f.date, ht: f.ht == null ? '' : String(f.ht),
            module: f.module, interne: f.interne, commande: f.commande, affaire: f.affaire, code: f.code }));
          const r = await this._otPost({ action: 'fact_importer_ebp', lignes: lot, fichier: nom }, 120000);
          lues += r.lues; nouv += r.nouveaux;
        }
        voile.remove();
        this.toast(`✓ ${lues} factures importées — ${nouv} module${nouv > 1 ? 's' : ''} passé${nouv > 1 ? 's' : ''} « facturé »`, 6000);
        this._faCharger(false);
      } catch (err) { b.disabled = false; b.textContent = 'Valider l’import'; this.toast('Import impossible : ' + err.message, 7000); }
    });
    document.body.appendChild(voile);
  },

  // Ancienne matrice : feuille PLANNING, en-têtes en ligne 12 (A « Planning » = code, « n° ACS » = n° de facture, « Fact. » = ok)
  async _faImporterMatrice(buf, nom) {
    const wb = XLSX.read(buf, { type: 'array', sheets: ['PLANNING'] });
    const rows = XLSX.utils.sheet_to_json(wb.Sheets.PLANNING, { header: 1, raw: true, defval: null, blankrows: true });
    const iEnt = rows.findIndex(r => r && String(r[0] || '').trim() === 'Planning' && r.some(v => /ACS/i.test(String(v || ''))));
    if (iEnt < 0) throw new Error('Feuille PLANNING : ligne d’en-têtes (« Planning », « n° ACS ») introuvable');
    const ent = rows[iEnt].map(v => String(v || '').trim());
    const iAcs = ent.findIndex(t => /ACS/i.test(t)), iFact = ent.findIndex(t => /^fact/i.test(t));
    const iJours = ent.findIndex(t => /^jours$/i.test(t));
    const iHt = iJours > 0 ? iJours - 1 : -1;                  // montant de l'OT : colonne sans titre avant « Jours »
    const lignes = [];
    for (let i = iEnt + 1; i < rows.length; i++) {
      const r = rows[i] || [];
      const code = String(r[0] || '').trim().toUpperCase();
      if (!/^[A-Z0-9]{4,6}$/.test(code)) continue;
      const numero = r[iAcs] == null ? '' : String(r[iAcs]).trim();
      const ok = iFact >= 0 && String(r[iFact] || '').trim().toLowerCase() === 'ok';
      if (!numero && !ok) continue;
      lignes.push({ code, numero, ht: iHt >= 0 && typeof r[iHt] === 'number' ? String(r[iHt]) : '' });
    }
    if (!lignes.length) throw new Error('Aucun n° de facture trouvé dans la colonne « n° ACS »');
    const avecNum = lignes.filter(l => l.numero).length;
    const ok = await this._otConfirmer({ titre: 'Reprendre la matrice ?',
      texte: `${avecNum} modules avec un n° de facture et ${lignes.length - avecNum} cochés « Fact. » sans n°. Ils passent « facturés » ; un module déjà renseigné (EBP, saisie) n’est jamais modifié.`,
      ok: 'Reprendre' });
    if (!ok) return;
    let nouv = 0;
    for (let i = 0; i < lignes.length; i += 2000) {
      const r = await this._otPost({ action: 'fact_importer_matrice', lignes: lignes.slice(i, i + 2000), fichier: nom }, 120000);
      nouv += r.nouveaux;
    }
    this.toast(`✓ Matrice reprise : ${nouv} module${nouv > 1 ? 's' : ''} passé${nouv > 1 ? 's' : ''} « facturé »`, 6000);
    this._faCharger(false);
  },
});

// CSV EBP : « ; », guillemets possibles. Une valeur entre guillemets peut contenir des retours à la ligne (adresses de
// certaines agences, notes) : lecture caractère par caractère, sans découper d'abord par ligne (24/12 : 26/00261 perdue)
function _faCsv(texte) {
  const lignes = [];
  let o = [], c = '', q = false;
  const finir = () => { o.push(c); c = ''; if (o.some(v => v.trim())) lignes.push(o); o = []; };
  for (let i = 0; i < texte.length; i++) {
    const ch = texte[i];
    if (q) {
      if (ch !== '"') c += ch;
      else if (texte[i + 1] === '"') { c += '"'; i++; }
      else q = false;
    } else if (ch === '"') q = true;
    else if (ch === ';') { o.push(c); c = ''; }
    else if (ch === '\n') finir();
    else if (ch !== '\r') c += ch;
  }
  if (c || o.length) finir();
  return lignes;
}
