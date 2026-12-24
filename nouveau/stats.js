/* ═══════════════════════════════════════════════════════════════════════════
   LOXAM › Statistiques du reconditionnement (2026-12-21, demande de Hugo : carte pour lui seul)

   Données : action `stats_recond` (masterfile, réservée aux comptes de _statsAutorise, `moi` renvoie `stats`),
   RPC Supabase stats_recond(p_annee) — OT = historique de la matrice Excel + fiches PWA validées hors Excel ;
   matériels terminés = date de fin (colonne J) du Planning, lue dans le miroir planning_lignes ; familles d'après
   le modèle (colonne F, _stats_famille : 6020 / 6021 = modules sanitaires).
   En-cours estimé (règle de Hugo, 22/12) : matériels à contrôler, terminés et partis SANS FACTURE enregistrée dans
   Facturation, avec ou sans OT, hors « pas de facture attendue » (mêmes règles que la carte Facturation : Pas d'OT —
   vente, ferraillage… —, ventes RBSA…, module acheté…) ; montant = OT (fiche ou Excel), sinon devis, sinon moyenne
   d'un OT de la famille sur 12 mois. Les matériels à démarrer / en atelier ne comptent plus.
   Tableau de l'en-cours (24/12) : à faire par nous / en attente de LOXAM, un matériel = une ligne (ce qui bloque sa facture).

   Deux parties depuis le 23/12 (maquette validée par Hugo) : 1. Production (OT) = ce qui a été fait, sans regarder
   les factures ; 2. Facturation = facturé (date de facture, clé `facture` de la RPC, _stats_facture), en-cours à
   facturer et rapprochement. Rapprochement revu le 24/12 (demande de Hugo) : on suit seulement les OT de l'année (déjà
   facturés, facturés une autre année, en attente de commande, reste à expliquer) ; le facturé sans OT de l'année et
   l'en-cours dont l'OT n'est pas validé sont donnés pour information, hors calcul (_stRapproCalc).
   Dates de facture connues depuis 2025 (export ACS 2025, puis EBP) ; `a_dater` = dossiers ACS de janvier à avril 2026
   encore sans date : les mois concernés sont marqués « * » tant qu'il en reste.
   ═══════════════════════════════════════════════════════════════════════════ */

// En-cours (24/12, demande de Hugo) : chaque matériel sur UNE seule ligne, celle de ce qui bloque sa facture (_stBlocage)
const ST_BLOCAGES = {
  nous: { titre: 'À faire par nous', lignes: {
    controle:  'À contrôler',
    otfaire:   'OT à faire ou à finir',
    otvalider: 'OT à valider',
    otenvoyer: 'OT à envoyer',
    facturer:  'Commande reçue, à facturer',
    libre:     'De côté, sans agence' } },
  loxam: { titre: 'En attente de LOXAM', lignes: {
    agence:    'Affectation d’une agence',
    feuvert:   'Feu vert (de côté, agence affectée)',
    commande:  'Commande (OT envoyé)' } },
};
const ST_SOURCES = { ot: 'OT', devis: 'devis', moyenne: 'moyenne', pas_ot: 'pas d’OT' };

const _stEuros = n => (Math.round(Number(n) || 0)).toLocaleString('fr-FR') + ' €';
const _stNb = n => (Math.round(Number(n) || 0)).toLocaleString('fr-FR');
const ST_MOIS = ['Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin', 'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre'];
const ST_FACT_DEPUIS = 2025;                                    // première année dont les dates de facture sont connues
const _stAdaterMois = (a, m) => a === 2026 && m <= 4;           // mois des factures ACS 2026 (export demandé le 22/12)
const _stDate = x => x ? String(x).slice(0, 10).split('-').reverse().join('/') : '';
const _stEurosC = n => (Math.round((Number(n) || 0) * 100) / 100 || 0).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + '\u00A0€';
// Rapprochement : pourquoi un OT de l'année reste à expliquer
const ST_ECARTS = {
  sansfact: 'OT sans facture ni en-cours',
  sansdate: 'Facture enregistrée sans date',
  montant:  'Montant de l’OT différent de la facture',
};

Object.assign(App, {

  statsOuvrir() {
    if (!S.currentUser?.stats) { this.toast('⛔ Réservé'); return; }
    S.st = S.st || { annee: new Date().getFullYear(), donnees: {}, ouverts: new Set() };
    this.go('stats-recond');
  },

  async _stCharger(force = false) {
    const T = S.st;
    if (!T) return;
    if (T.donnees[T.annee] && !force) { this._stRendre(); return; }
    T.chargement = true;
    this._stRendre();
    try {
      const r = await this._otGet({ action: 'stats_recond', annee: T.annee }, 60000);
      T.donnees[T.annee] = r.stats || {};
    } catch (e) {
      this.toast('Statistiques indisponibles : ' + e.message, 4000);
    }
    T.chargement = false;
    this._stRendre();
  },

  stAnnee(a) { S.st.annee = a; this._stCharger(); },
  stBascule(cle) { const o = S.st.ouverts; o.has(cle) ? o.delete(cle) : o.add(cle); this._stRendre(); },

  _stRendre() {
    const el = document.getElementById('stats-recond-root');
    if (!el) return;
    const T = S.st, d = T.donnees[T.annee];
    const dateFr = x => x ? String(x).split('-').reverse().join('/') : '';
    const entete = this._otEntete({ retour: { texte: 'LOXAM', action: "App.go('loxam-menu')" }, titre: 'Statistiques',
      sousTitre: 'Reconditionnement' + (d?.au ? ' · au ' + dateFr(d.au) : ''), large: true });
    const anneeAuj = new Date().getFullYear();
    const choix = [];
    for (let a = anneeAuj; a >= 2017; a--) choix.push(`<button type="button" class="sx-btn ${a === T.annee ? 'sx-btn-principal' : 'sx-btn-discret'}"
        style="min-width:60px;" onclick="App.stAnnee(${a})">${a}</button>`);
    const haut = `<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">${choix.join('')}
        <span style="margin-left:auto;display:flex;gap:6px;flex-wrap:wrap;">
          <button type="button" class="sx-btn sx-btn-second" onclick="App.stAller('st-prod')">1. Production (OT)</button>
          <button type="button" class="sx-btn sx-btn-second" onclick="App.stAller('st-fact')">2. Facturation</button></span>
        <button type="button" class="sx-btn sx-btn-discret" onclick="App._stCharger(true)">Actualiser</button></div>`;
    if (!d) {
      el.innerHTML = `<div class="sx-ecran">${entete}<main class="sx-contenu sx-large">${haut}
        <div class="sx-chargement">${T.chargement ? 'Calcul des statistiques…' : 'Aucune donnée'}</div></main></div>`;
      return;
    }
    const enCours = T.annee === anneeAuj;
    const compN1 = enCours ? 'l’an dernier à la même date' : 'en ' + (T.annee - 1);
    el.innerHTML = `<div class="sx-ecran">${entete}<main class="sx-contenu sx-large" style="gap:14px;">
      ${haut}
      ${this._stPartie('st-prod', '1. Production (OT)', 'Ce qui a été fait à l’atelier, sans regarder les factures', 'var(--sx-bleu)')}
      ${this._stKpi(d, compN1)}
      ${this._stProduction(d)}
      ${this._stAnnees(d)}
      ${this._stPartie('st-fact', '2. Facturation', 'Ce qui a été facturé (date de facture) et ce qui reste à facturer', 'var(--sx-jaune)')}
      ${this._stFacturation(d, enCours)}
    </main></div>`;
  },

  _stPartie(id, titre, aide, couleur) {
    return `<div id="${id}" style="display:flex;align-items:baseline;gap:12px;flex-wrap:wrap;border-bottom:3px solid ${couleur};padding-bottom:6px;margin-top:10px;">
      <h2 style="margin:0;font-size:22px;font-weight:800;color:var(--sx-bleu);">${titre}</h2><span class="sx-aide" style="font-size:13px;">${aide}</span></div>`;
  },
  stAller(id) { document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); },
  _stCarte(titre, val, aide, fond = '') {
    return `<div class="sx-carte sx-carte-pad" style="flex:1 1 220px;display:flex;flex-direction:column;gap:4px;${fond}">
        <span class="sx-aide" style="font-weight:600;font-size:13px;">${titre}</span>
        <span style="font-size:26px;font-weight:800;color:var(--sx-bleu);">${val}</span>
        <span class="sx-aide">${aide}</span></div>`;
  },

  /* ─ 1. Production : chiffres clés ─ */
  _stKpi(d, compN1) {
    const k = d.kpi || {};
    return `<div style="display:flex;gap:10px;flex-wrap:wrap;">
      ${this._stCarte('OT faits', _stNb(k.ot_n), `${_stNb(k.ot_p)} ${compN1}`)}
      ${this._stCarte('Montant des OT (HT)', _stEuros(k.ca_n), `${_stEuros(k.ca_p)} ${compN1}`)}
      ${this._stCarte('Matériels terminés', _stNb(k.term_n), `${_stNb(k.term_p)} ${compN1} · hors vente / destruction`)}
    </div>`;
  },

  /* ─ 1. Production par famille / modèle ─ */
  _stProduction(d) {
    const fams = d.familles || [], a = S.st.annee, G = 'color:var(--sx-gris);';
    const som = c => fams.reduce((s, f) => s + Number(f[c] || 0), 0);
    const nb = (v, st = '') => `<td style="text-align:right;${st}">${_stNb(v)}</td>`, eu = (v, st = '') => `<td style="text-align:right;${st}">${_stEuros(v)}</td>`;
    let lignes = '';
    fams.forEach(f => {
      if (!f.term_n && !f.ot_n && !f.term_p && !f.ot_p) return;
      const cle = 'f:' + f.famille, ouvert = S.st.ouverts.has(cle);
      lignes += `<tr style="cursor:pointer;" onclick="App.stBascule('${cle}')">
        <td style="font-weight:700;white-space:nowrap;">${ouvert ? '▾' : '▸'} ${_otEsc(f.famille)}</td>
        ${nb(f.term_n, 'font-weight:700;')}${nb(f.term_p, G)}${nb(f.ot_n, 'font-weight:700;')}${nb(f.ot_p, G)}${eu(f.ca_n, 'font-weight:700;')}${eu(f.ca_p, G)}</tr>`;
      if (ouvert) (f.modeles || []).forEach(m => {
        lignes += `<tr style="background:#FAFBFD;font-size:13px;">
          <td style="padding-left:34px;">${_otEsc(m.modele || '(sans modèle)')}</td>
          ${nb(m.term_n)}<td></td>${nb(m.ot_n)}<td></td>${eu(m.ca_n)}<td></td></tr>`;
      });
    });
    const th = t => `<th style="text-align:right;">${t}</th>`, k = d.kpi || {};
    return `<section style="display:flex;flex-direction:column;gap:6px;">
      <span class="sx-h2">Par type de matériel</span>
      <div class="sx-carte sx-table-boite"><table class="sx-table sx-serre" style="min-width:760px;">
        <tr><th style="text-align:left;">Type</th>${th('Terminés ' + a)}${th('Terminés ' + (a - 1))}${th('OT ' + a)}${th('OT ' + (a - 1))}${th('Montant ' + a)}${th('Montant ' + (a - 1))}</tr>
        ${lignes}
        <tr style="border-top:2px solid var(--sx-separateur);font-weight:700;"><td>Total</td>
          ${nb(som('term_n'))}${nb(som('term_p'))}${nb(som('ot_n'))}${nb(som('ot_p'))}${eu(som('ca_n'))}${eu(som('ca_p'))}</tr>
      </table></div>
      <span class="sx-aide">Cliquez un type pour le détail par modèle.${d.au_n1 && !String(d.au_n1).endsWith('-12-31') ? ` ${a - 1} = au ${_stDate(d.au_n1)}.` : ''} Terminés = date de fin
        (colonne J du Planning) dans l'année, à contrôler compris, OT faits ou non, hors vente et destruction${k.vd_n ? ` (${_stNb(k.vd_n)} en ${a},
        ${_stNb(k.vd_p || 0)} en ${a - 1})` : ''} : tout « Pas d'OT », destination RBSA · BCBJ · DRCB · Ritchie, et sans OT « VENTE » dans les travaux ou
        Saint-Paterne. OT = date de l'OT, montant HT.</span>
    </section>`;
  },

  /* ─ 1. OT par année, 12 mois au clic ─ */
  _stAnnees(d) {
    const idx = {}, auj = new Date().getFullYear();
    (d.mois || []).forEach(m => { idx[m.annee + '-' + m.mois] = m; });
    const annees = [...new Set((d.mois || []).map(m => m.annee))].filter(a => a >= 2016).sort((a, b) => b - a);
    let lignes = '';
    annees.forEach(a => {
      let nb = 0, t = 0, mois = '';
      for (let m = 1; m <= 12; m++) {
        const x = idx[a + '-' + m];
        if (!x) continue;
        nb += Number(x.nb); t += Number(x.total);
        mois += `<tr style="background:#FAFBFD;font-size:13px;"><td style="padding-left:34px;">${ST_MOIS[m - 1]}</td><td style="text-align:right;">${_stNb(x.nb)}</td>
          <td style="text-align:right;">${_stEuros(x.total)}</td><td style="text-align:right;">${x.nb ? _stEuros(x.total / x.nb) : ''}</td></tr>`;
      }
      const cle = 'a:' + a, ouvert = S.st.ouverts.has(cle);
      lignes += `<tr style="cursor:pointer;${a === S.st.annee ? 'background:var(--sx-bleu-clair);' : ''}" onclick="App.stBascule('${cle}')">
        <td style="font-weight:700;">${ouvert ? '▾' : '▸'} ${a}${a === auj ? ' <span style="font-weight:500;color:var(--sx-gris);">(en cours)</span>' : ''}</td>
        <td style="text-align:right;">${_stNb(nb)}</td><td style="text-align:right;font-weight:700;">${_stEuros(t)}</td>
        <td style="text-align:right;">${nb ? _stEuros(t / nb) : ''}</td></tr>${ouvert ? mois : ''}`;
    });
    return `<section style="display:flex;flex-direction:column;gap:6px;">
      <span class="sx-h2">OT par année</span>
      <div class="sx-carte sx-table-boite"><table class="sx-table sx-serre" style="min-width:480px;">
        <tr><th style="text-align:left;">Année</th><th style="text-align:right;">OT</th><th style="text-align:right;">Montant HT</th><th style="text-align:right;">Moyenne par OT</th></tr>
        ${lignes}
      </table></div>
      <span class="sx-aide">Cliquez une année pour ses 12 mois.</span>
    </section>`;
  },

  /* ─ 2. Facturation ─ */
  _stFacturation(d, enCours) {
    const F = d.facture, a = S.st.annee;
    const items = enCours ? (d.encours || []) : [];
    const mtEc = items.reduce((s, x) => s + Number(x.montant || 0), 0);
    if (!F) return `<div class="sx-aide">Chiffres de facturation indisponibles.</div>${enCours ? this._stEncours(d) : ''}`;
    if (a < ST_FACT_DEPUIS) return `<div class="sx-carte sx-carte-pad">Les dates de facture ne sont connues que depuis ${ST_FACT_DEPUIS} : pas de facturation par mois pour ${a}.</div>`;
    const tot = y => (F.mois || []).filter(m => m.annee === y).reduce((s, m) => ({ nb: s.nb + Number(m.nb), ht: s.ht + Number(m.ht) }), { nb: 0, ht: 0 });
    const n = tot(a), p = tot(a - 1), avecP = a - 1 >= ST_FACT_DEPUIS, ot = Number((d.kpi || {}).ca_n || 0);
    const R = this._stRapproCalc(d, items, ot, n.ht);
    return `<div style="display:flex;gap:10px;flex-wrap:wrap;">
        ${this._stCarte(`Facturé ${a} (HT)`, _stEuros(n.ht), `${_stNb(n.nb)} matériels${avecP ? ` · ${_stEuros(p.ht)} sur toute l’année ${a - 1}` : ''}`)}
        ${enCours ? this._stCarte('En-cours à facturer', _stEuros(mtEc), (([nous, loxam]) => `${items.length} matériels · ${nous} à faire par nous · ${loxam} en attente de LOXAM`)(
            ['nous', 'loxam'].map(b => items.filter(x => this._stBlocage(x) in ST_BLOCAGES[b].lignes).length)))
          : ''}
        ${this._stCarte('Reste à expliquer', _stEurosC(R.reste), `sur ${_stEuros(ot)} d’OT ${a} : ni facturé, ni en attente de commande`, 'background:var(--sx-jaune-clair);')}
      </div>
      <div style="display:flex;flex-wrap:wrap;gap:16px;align-items:flex-start;">
        <div style="flex:1 1 400px;min-width:0;">${this._stFactMois(F, a, n, p, avecP)}</div>
        <div style="flex:1 1 400px;min-width:0;">${this._stFactTypes(F, a, n, p, avecP)}</div>
      </div>
      ${enCours ? this._stEncours(d) : ''}
      ${this._stRappro(R, ot, n.ht)}`;
  },

  _stFactMois(F, a, n, p, avecP) {
    const idx = {}, auj = new Date(), reste = Number((F.a_dater || {}).nb || 0);
    (F.mois || []).forEach(m => { idx[m.annee + '-' + m.mois] = m; });
    let marque = false;
    const cel = (y, m, gris) => {
      const x = idx[y + '-' + m], etoile = reste > 0 && _stAdaterMois(y, m);
      if (etoile) marque = true;
      const futur = y === auj.getFullYear() && m > auj.getMonth() + 1;
      return `<td style="text-align:right;${etoile ? 'color:var(--sx-attention);' : gris ? 'color:var(--sx-gris);' : ''}">${x ? _stEuros(x.ht) : etoile ? 'à compléter' : futur ? '' : '–'}${etoile ? ' *' : ''}</td>`;
    };
    const lignes = ST_MOIS.map((nom, i) => `<tr><td>${nom}</td>${cel(a, i + 1, false)}${avecP ? cel(a - 1, i + 1, true) : ''}</tr>`).join('');
    return `<section style="display:flex;flex-direction:column;gap:6px;">
      <span class="sx-h2">Facturé par mois</span>
      <div class="sx-carte sx-table-boite"><table class="sx-table sx-serre" style="min-width:320px;">
        <tr><th style="text-align:left;">Mois</th><th style="text-align:right;">${a}</th>${avecP ? `<th style="text-align:right;">${a - 1}</th>` : ''}</tr>
        ${lignes}
        <tr style="border-top:2px solid var(--sx-separateur);font-weight:700;"><td>Total</td><td style="text-align:right;">${_stEuros(n.ht)}</td>${avecP ? `<td style="text-align:right;">${_stEuros(p.ht)}</td>` : ''}</tr>
      </table></div>
      ${marque ? `<span class="sx-aide" style="color:var(--sx-attention);">* ${_stNb(reste)} factures ACS de janvier à avril 2026 pas encore datées
        (${_stEuros(F.a_dater.ht)} d'après la matrice), non comptées ici : à compléter avec l'export ACS 2026.</span>` : ''}
    </section>`;
  },

  _stFactTypes(F, a, n, p, avecP) {
    const td = (v, gris) => `<td style="text-align:right;${gris ? 'color:var(--sx-gris);' : ''}">${v}</td>`;
    const lignes = (F.familles || []).filter(f => f.nb_n || (avecP && f.nb_p)).map(f => `<tr><td style="font-weight:700;">${_otEsc(f.famille)}</td>
      ${td(_stNb(f.nb_n))}${td(_stEuros(f.ht_n))}${avecP ? td(_stNb(f.nb_p), 1) + td(_stEuros(f.ht_p), 1) : ''}</tr>`).join('');
    const th = t => `<th style="text-align:right;">${t}</th>`;
    return `<section style="display:flex;flex-direction:column;gap:6px;">
      <span class="sx-h2">Facturé par type de matériel</span>
      <div class="sx-carte sx-table-boite"><table class="sx-table sx-serre" style="min-width:320px;">
        <tr><th style="text-align:left;">Type</th>${th('Nb ' + a)}${th(a)}${avecP ? th('Nb ' + (a - 1)) + th(a - 1) : ''}</tr>
        ${lignes}
        <tr style="border-top:2px solid var(--sx-separateur);font-weight:700;"><td>Total</td>${td(_stNb(n.nb))}${td(_stEuros(n.ht))}${avecP ? td(_stNb(p.nb)) + td(_stEuros(p.ht)) : ''}</tr>
      </table></div>
    </section>`;
  },

  /* ─ 2. En-cours à facturer ─ */
  // Ce qui bloque la facture : d'abord notre travail (contrôle, OT), puis LOXAM. ot_fait = OT validé pour ce passage
  // (fiche validée / envoyée, ou matrice Excel : dans ce cas considéré comme envoyé).
  _stBlocage(x) {
    if (Number(x.etape) === 3) return 'controle';
    if (x.pas_ot) return 'facturer';                            // « à facturer » forcé dans Facturation, sans OT attendu
    if (x.ot_fait) return x.fiche === 'validee' ? 'otenvoyer' : x.cde ? 'facturer' : 'commande';
    if (x.fiche !== 'a_valider') return 'otfaire';
    if (x.de_cote) return x.sans_agence ? 'libre' : 'feuvert';  // règle de Hugo (24/12)
    return x.sans_agence ? 'agence' : 'otvalider';
  },
  // Attente comptée depuis l'envoi de l'OT ou la réception de la commande, sinon la fin des travaux
  _stAttente(x, b) {
    const d = (b === 'commande' && x.envoye_le) || (b === 'facturer' && x.cde_le) || x.fin;
    if (!d) return null;
    const [a, m, j] = String(d).slice(0, 10).split('-').map(Number), n = new Date();
    return Math.max(0, Math.round((Date.UTC(n.getFullYear(), n.getMonth(), n.getDate()) - Date.UTC(a, m - 1, j)) / 864e5));
  },

  _stEncours(d) {
    const items = (d.encours || []).map(x => { const b = this._stBlocage(x); return { ...x, b, age: this._stAttente(x, b) }; });
    const somme = l => l.reduce((s, x) => s + Number(x.montant || 0), 0);
    const partis = l => l.filter(x => Number(x.etape) === 6).length || '';
    const age = l => { const j = l.map(x => x.age).filter(v => v !== null); return j.length ? Math.max(...j) + ' j' : ''; };
    const detail = l => l.slice().sort((x, y) => (y.age ?? -1) - (x.age ?? -1)).map(x => `<tr style="background:#FAFBFD;font-size:13px;">
        <td style="padding-left:34px;"><span class="sx-ref">${_otEsc(x.code)}</span> · ${_otEsc(x.modele || '')}
          <span style="color:var(--sx-gris);"> · ${[_otEsc(x.chantier || ''), x.fin && 'fin ' + _stDate(x.fin), x.b === 'commande' && x.envoye_le && 'OT envoyé le ' + _stDate(x.envoye_le),
            x.cde && 'commande ' + _otEsc(x.cde), x.b === 'otfaire' && (x.fiche === 'brouillon' ? 'fiche en brouillon' : 'pas de fiche'),
            x.de_cote && !['libre', 'feuvert'].includes(x.b) && 'de côté'].filter(Boolean).join(' · ')}</span></td>
        <td></td><td class="sx-centre">${Number(x.etape) === 6 ? 'parti' : ''}</td>
        <td class="sx-centre">${x.age === null ? '' : x.age + ' j'}</td>
        <td style="text-align:right;">${_stEuros(x.montant)}${x.source === 'ot' ? '' : `<div style="font-size:11px;color:var(--sx-gris);">${ST_SOURCES[x.source] || ''}</div>`}</td></tr>`).join('');
    let lignes = '';
    Object.entries(ST_BLOCAGES).forEach(([cb, bloc]) => {
      const tous = items.filter(x => x.b in bloc.lignes), nous = cb === 'nous';
      const oubli = tous.some(x => x.b !== 'libre');            // « de côté, sans agence » = choix de notre part, pas un oubli
      const teinte = !nous ? 'orange' : oubli ? 'rouge' : tous.length ? 'orange' : 'vert';
      const st = `background:var(--sx-${teinte}-fond);color:var(--sx-${teinte});font-weight:800;`;
      lignes += `<tr><td style="${st}">${bloc.titre}</td><td class="sx-centre" style="${st}">${tous.length || '✓ 0'}</td>
        <td class="sx-centre" style="${st}">${partis(tous)}</td><td style="${st}"></td><td style="text-align:right;${st}">${tous.length ? _stEuros(somme(tous)) : ''}</td></tr>`;
      Object.entries(bloc.lignes).forEach(([b, nom]) => {
        const l = tous.filter(x => x.b === b);
        if (!l.length) {
          lignes += `<tr style="color:var(--sx-gris);"><td style="padding-left:18px;">${nom}</td>
            <td class="sx-centre" style="${nous ? 'color:var(--sx-vert);font-weight:700;' : ''}">${nous ? '✓ 0' : '0'}</td><td></td><td></td><td></td></tr>`;
          return;
        }
        const cle = 'e:' + b, ouvert = S.st.ouverts.has(cle), rouge = nous && b !== 'libre' ? 'color:var(--sx-rouge);' : '';
        lignes += `<tr style="cursor:pointer;" onclick="App.stBascule('${cle}')">
          <td style="padding-left:18px;font-weight:700;${rouge}">${ouvert ? '▾' : '▸'} ${nom}</td>
          <td class="sx-centre" style="${rouge}"><b>${l.length}</b></td><td class="sx-centre">${partis(l)}</td>
          <td class="sx-centre">${age(l)}</td><td style="text-align:right;font-weight:700;">${_stEuros(somme(l))}</td></tr>`;
        if (ouvert) lignes += detail(l);
      });
    });
    const moy = d.moyennes || {};
    return `<section style="display:flex;flex-direction:column;gap:6px;">
      <span class="sx-h2">En-cours à facturer · ${_stEuros(somme(items))}</span>
      <div class="sx-carte sx-table-boite"><table class="sx-table sx-serre" style="min-width:640px;">
        <tr><th style="text-align:left;">Ce qui bloque la facture</th><th class="sx-centre">Matériels</th><th class="sx-centre">dont partis</th>
          <th class="sx-centre">Le plus ancien</th><th style="text-align:right;">Montant HT</th></tr>
        ${lignes}
        <tr style="border-top:2px solid var(--sx-separateur);"><td style="font-weight:700;">Total</td>
          <td class="sx-centre"><b>${items.length}</b></td><td class="sx-centre">${partis(items)}</td><td></td>
          <td style="text-align:right;font-weight:800;color:var(--sx-bleu);">${_stEuros(somme(items))}</td></tr>
      </table></div>
      <span class="sx-aide">Cliquez une ligne pour ses matériels, du plus ancien au plus récent. L'attente est comptée depuis l'envoi de l'OT ou la
        réception de la commande, sinon depuis la fin des travaux. En-cours = matériels à contrôler, terminés et partis sans facture
        enregistrée dans Facturation. Ne comptent pas : les matériels à démarrer / en atelier, et ceux qui ne seront pas facturés
        (« Pas d'OT », « Non facturé », ventes RBSA / BCBJ / DRCB, module acheté…). Montant : OT (fiche ou Excel), sinon devis, sinon
        moyenne d'un OT de la famille sur 12 mois (${Object.entries(moy).map(([f, m]) => `${_otEsc(f)} ${_stEuros(m)}`).join(', ')}).</span>
    </section>`;
  },

  /* ─ 2. Rapprochement : où en sont les OT de l'année ? ─ */
  // `rappro` (_stats_facture) = matériels dont l'OT de l'année et le facturé de l'année diffèrent ; `items` = en-cours
  _stRapproCalc(d, items, ot, facture) {
    const annee = S.st.annee, m = new Map(), c = x => Math.round(x * 100) / 100, som = (l, k) => c(l.reduce((s, r) => s + r[k], 0));
    ((d.facture || {}).rappro || []).forEach(r => m.set(r.code, { ...r, ot: Number(r.ot), fac: Number(r.fac_n), ec: 0 }));
    items.forEach(x => {
      const r = m.get(x.code) || { code: x.code, modele: x.modele, ot: 0, fac: 0 };
      m.set(x.code, { ...r, ec: Number(x.montant || 0), enCours: true, chantier: x.chantier });
    });
    const L = [...m.values()], avecOt = L.filter(r => r.ot);
    const autre = avecOt.filter(r => r.facture && r.date && Number(String(r.date).slice(0, 4)) !== annee).map(r => ({ ...r, mt: Number(r.ht || 0) }));
    const codesAutre = new Set(autre.map(r => r.code));
    const attente = avecOt.filter(r => r.enCours).map(r => ({ ...r, mt: r.ec }));
    const hors = L.filter(r => !r.ot && r.fac).map(r => ({ ...r, mt: r.fac }));
    const nonValide = L.filter(r => !r.ot && r.enCours).map(r => ({ ...r, mt: r.ec }));
    const ecarts = avecOt.map(r => ({ ...r, mt: c(r.ot - r.fac - r.ec - (codesAutre.has(r.code) ? Number(r.ht || 0) : 0)),
      cat: r.enCours || (r.facture && r.date) ? 'montant' : r.facture ? 'sansdate' : 'sansfact' })).filter(r => r.mt);
    const deja = c(facture - som(hors, 'mt'));
    return { autre, attente, hors, nonValide, ecarts, deja, reste: c(ot - deja - som(autre, 'mt') - som(attente, 'mt')), somme: l => som(l, 'mt') };
  },

  _stRappro(R, ot, facture) {
    const a = S.st.annee, o = S.st.ouverts, tri = l => l.slice().sort((x, y) => Math.abs(y.mt) - Math.abs(x.mt));
    const fac = r => r.facture ? ` · facture ${_otEsc(r.num || '')}${r.date ? ' du ' + _stDate(r.date) : ' sans date'}` : '';
    const detail = (l, note) => tri(l).map(r => `<tr style="background:#FAFBFD;font-size:13px;">
        <td style="padding-left:34px;"><span class="sx-ref">${_otEsc(r.code || '(sans code)')}</span> · ${_otEsc(r.modele || '')}<span style="color:var(--sx-gris);">${note(r)}</span></td>
        <td></td><td style="text-align:right;">${_stEurosC(r.mt)}</td></tr>`).join('');
    const ligne = (cle, titre, l, mt, note, st = '') => !l.length ? `<tr><td style="padding-left:18px;${st}">${titre}</td><td class="sx-centre">0</td><td style="text-align:right;${st}">${_stEurosC(mt)}</td></tr>`
      : `<tr style="cursor:pointer;" onclick="App.stBascule('${cle}')"><td style="${st}">${o.has(cle) ? '▾' : '▸'} ${titre}</td>
        <td class="sx-centre">${l.length}</td><td style="text-align:right;font-weight:700;${st}">${_stEurosC(mt)}</td></tr>${o.has(cle) ? detail(l, note) : ''}`;
    const couleur = R.reste || R.ecarts.length ? 'var(--sx-attention)' : 'var(--sx-vert)';
    let reste = ligne('rap', 'Reste à expliquer', R.ecarts, R.reste, () => '', `font-weight:800;color:${couleur};`);
    if (o.has('rap') && R.ecarts.length) reste = reste.slice(0, reste.indexOf('</tr>') + 5) + Object.keys(ST_ECARTS).map(k => {
      const l = R.ecarts.filter(r => r.cat === k);
      return l.length ? `<tr style="background:#FAFBFD;"><td style="padding-left:24px;font-weight:700;font-size:13px;">${ST_ECARTS[k]}</td><td class="sx-centre" style="font-size:13px;">${l.length}</td>
        <td style="text-align:right;font-size:13px;font-weight:700;">${_stEurosC(R.somme(l))}</td></tr>`
        + detail(l, r => ` · OT ${_stEurosC(r.ot)}${r.facture && r.date ? ` · facturé ${_stEurosC(r.ht)}` : ''}${r.enCours ? ` · en-cours ${_stEurosC(r.ec)}` : ''}${fac(r)}`) : '';
    }).join('');
    return `<section style="display:flex;flex-direction:column;gap:6px;">
      <span class="sx-h2">Rapprochement : où en sont les OT ${a} ?</span>
      <div class="sx-carte sx-table-boite" style="max-width:820px;"><table class="sx-table sx-serre" style="min-width:330px;">
        <tr><th style="text-align:left;"></th><th class="sx-centre">Matériels</th><th style="text-align:right;">Montant HT</th></tr>
        <tr><td style="font-weight:800;">OT validés en ${a}</td><td></td><td style="text-align:right;font-weight:800;">${_stEurosC(ot)}</td></tr>
        <tr><td style="padding-left:18px;">− Déjà facturés en ${a}</td><td></td><td style="text-align:right;font-weight:700;">${_stEurosC(R.deja)}</td></tr>
        ${R.autre.length ? ligne('r:autre', '− Facturés une autre année', R.autre, R.somme(R.autre), fac) : ''}
        ${R.attente.length ? ligne('r:attente', '− En attente de commande ou de facture', R.attente, R.somme(R.attente), r => ` · ${_otEsc(r.chantier || '')}`) : ''}
        ${reste}
        <tr><td colspan="3" style="background:var(--sx-fond);color:var(--sx-gris);font-size:12px;font-weight:700;">Pour information, hors calcul</td></tr>
        ${ligne('r:hors', `Facturé en ${a} sans OT de ${a}`, R.hors, R.somme(R.hors), fac)}
        ${R.nonValide.length ? ligne('r:nonvalide', 'En-cours dont l’OT n’est pas encore validé', R.nonValide, R.somme(R.nonValide), r => ` · ${_otEsc(r.chantier || '')}`) : ''}
      </table></div>
      <span class="sx-aide">Cliquez une ligne pour ses matériels. Déjà facturés + facturé sans OT de ${a} = facturé total ${a} (${_stEurosC(facture)}). Un OT reste à expliquer
        s'il n'a ni facture ni en-cours, si sa facture n'a pas de date, ou si le montant facturé est différent.</span>
    </section>`;
  },
});
