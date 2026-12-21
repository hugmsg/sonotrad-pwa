/* ═══════════════════════════════════════════════════════════════════════════
   Chiffrage — devis AVANT travaux (activité LOXAM, 2026-12-02) — actions chf_* de masterfile

   Reprend l'outil autonome « Chiffrage établis » (a_integrer/) : deux cases indépendantes par opération
   (main d'œuvre / pièces), pas de quantité, TVA sur le total HT arrondie au centime, prix figés dans le devis.
   « À chiffrer » = établis reçus (feuille Arrivées, Planning ou non), sur parc, sans devis. La recherche trouve
   n'importe quel matériel reçu : un module / container se chiffre aussi, À TITRE INDICATIF (l'OT garde son montant).
   N° DEV-AAAA-NNN ; devis envoyé puis modifié → même n°, indice B, C… ; la fiche OT ne naît qu'à la commande.
   Accès : admins + activité « recond ». Montants, PDF, envoi et états commandé / refusé / annulé : admins.
   Vues : chf-liste, chf-devis (écrans du socle).
   ═══════════════════════════════════════════════════════════════════════════ */

const CHF_STATUTS = { brouillon: 'Brouillon', envoye: 'Envoyé', commande: 'Commandé', refuse: 'Refusé', annule: 'Annulé' };
const CHF_QUOI = { etabli: 'Établi', module: 'Module', container: 'Container' };
const CHF_SOCIETE = { nom: 'SONOTRAD', adr: '9 Z.A. des Renardières', ville: '53250 JAVRON-LES-CHAPELLES', tel: '02 49 66 10 42' };
const CHF_TVA = 20;

// Montants : « 1 035,00 € » avec des espaces ordinaires (les polices du PDF n'ont pas l'espace fine insécable)
function _chfEuros(n) {
  return (Number(n) || 0).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace(/[  ]/g, ' ') + ' €';
}
function _chfTtc(ht, taux = CHF_TVA) {
  const tva = Math.round(ht * taux) / 100;
  return { tva, ttc: Math.round((ht + tva) * 100) / 100 };
}
function _chfNumero(d) { return d.numero ? d.numero + (d.indice ? '-' + d.indice : '') : ''; }
function _chfDateCourte(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return isNaN(d) ? String(iso) : d.toLocaleDateString('fr-FR');
}

Object.assign(App, {

  _chfEtat() {
    S.chf = S.chf || { devis: null, materiels: null, tarifs: null, chargement: false, filtre: 'achiffrer', q: '', sel: new Set(), edit: null };
    return S.chf;
  },
  _chfAutorise() { return this._otAutorise(); },

  /* ─ Entrée (carte du menu LOXAM) ─ */
  chfOuvrir() {
    if (!this._chfAutorise()) { this.toast('⛔ Réservé aux administrateurs et à l’activité Reconditionnement'); return; }
    this._chfEtat();
    this.go('chf-liste');
  },

  /* ─ Données : devis, matériels reçus (Arrivées), grille des forfaits ─ */
  async _chfCharger(force = false) {
    const C = this._chfEtat();
    if (C.chargement) return;
    const attentes = [];
    if (force || !C.devis) attentes.push(this._otGet({ action: 'chf_liste' }, 60000).then(d => { C.devis = d.devis || []; }));
    if (force || !C.materiels) attentes.push(_fetchWithTimeout(S.apiUrl + '?action=arrivals', {}, 60000)
      .then(r => r.json()).then(d => { C.materiels = Array.isArray(d) ? d : (d.data || []); }));
    if (!C.tarifs) attentes.push(this._otGet({ action: 'ot_tarifs' }).then(d => { C.tarifs = d.tarifs || {}; }));
    if (!attentes.length) { this._chfRendreListe(); return; }
    C.chargement = true;
    this._chfRendreListe();
    const r = await Promise.allSettled(attentes);
    C.chargement = false;
    const err = r.find(x => x.status === 'rejected');
    if (err) this.toast('Chargement incomplet : ' + err.reason.message, 6000);
    C.devis = C.devis || []; C.materiels = C.materiels || [];
    if (S.view === 'chf-liste') this._chfRendreListe();
    else if (S.view === 'chf-devis') this._chfRendreDevis();
  },

  // Devis « vivant » d'un matériel (brouillon / envoyé / commandé / refusé) : le plus récent
  _chfDevisDe(code) {
    const c = String(code || '').toUpperCase();
    return (this._chfEtat().devis || []).filter(d => String(d.code_planning).toUpperCase() === c && d.statut !== 'annule')
      .sort((a, b) => b.id - a.id)[0] || null;
  },
  _chfModele(type) { return this._otTypeDuModele(type); },

  _chfAChiffrer() {
    return (this._chfEtat().materiels || [])
      .filter(m => !m.isParti && this._chfModele(m.type) === 'etabli' && !this._chfDevisDe(m.code))
      .sort((a, b) => String(a.numModule || a.code).localeCompare(String(b.numModule || b.code), 'fr', { numeric: true }));
  },

  /* ═══════════════════════════ LISTE ═══════════════════════════ */

  _chfRendreListe() {
    const el = document.getElementById('chf-liste-root');
    if (!el) return;
    const C = this._chfEtat();
    const pret = C.devis && C.materiels;
    const aChiffrer = pret ? this._chfAChiffrer() : [];
    const enCours = (C.devis || []).filter(d => d.statut === 'brouillon' || d.statut === 'envoye');
    const commandes = (C.devis || []).filter(d => d.statut === 'commande');
    const f = (cle, nom, n) => `<button type="button" class="pb-onglet" aria-pressed="${C.filtre === cle}" onclick="App.chfFiltre('${cle}')">${nom}${n != null ? ' <b>' + n + '</b>' : ''}</button>`;
    _sxGarderDefilement(el);
    el.innerHTML = `<div class="sx-ecran">
      ${this._otEntete({ retour: { texte: 'LOXAM', action: "App.go('loxam-menu')" }, titre: 'Chiffrage',
        sousTitre: 'Devis avant travaux · ' + (pret ? aChiffrer.length + ' établi' + (aChiffrer.length > 1 ? 's' : '') + ' à chiffrer' : 'chargement…'), large: true })}
      <main class="sx-contenu ch-liste">
        <div class="ch-barre">
          <div class="sx-recherche ch-recherche">${_OT_SVG_LOUPE}
            <label for="ch-q" class="sx-sr">Rechercher</label>
            <input id="ch-q" type="search" placeholder="N° de parc, code, agence, n° de devis…" value="${_otEsc(C.q)}" oninput="App.chfRecherche(this.value)">
          </div>
          <button type="button" class="sx-btn sx-btn-discret ch-actualiser" onclick="App._chfCharger(true)">Actualiser</button>
        </div>
        <div class="ch-onglets" role="group" aria-label="Filtre">
          ${f('achiffrer', 'À chiffrer', pret ? aChiffrer.length : null)}${f('encours', 'En cours', pret ? enCours.length : null)}${f('commandes', 'Commandés', pret ? commandes.length : null)}${f('tous', 'Tous')}
        </div>
        <div id="ch-corps">${this._chfHtmlCorps()}</div>
      </main>
      <div class="sx-pied ch-pied" id="ch-actions" ${C.sel.size ? '' : 'hidden'}>${this._chfHtmlActions()}</div>
    </div>`;
  },

  chfFiltre(f) { this._chfEtat().filtre = f; this._chfRendreListe(); },
  chfRecherche(v) {
    this._chfEtat().q = v;
    const corps = document.getElementById('ch-corps');
    if (corps) corps.innerHTML = this._chfHtmlCorps();
  },

  _chfQ(champs) {
    const q = this._chfEtat().q.trim().toLowerCase();
    return !q || champs.some(v => String(v || '').toLowerCase().includes(q));
  },

  _chfHtmlCorps() {
    const C = this._chfEtat();
    if (!C.devis || !C.materiels) return '<div class="sx-chargement">Chargement des devis et des matériels reçus…</div>';
    let html = '';
    if (C.filtre === 'achiffrer') {
      const l = this._chfAChiffrer().filter(m => this._chfQ([m.numModule, m.code, m.agence, m.type]));
      html += l.length ? `<div class="sx-carte">${l.map(m => this._chfHtmlMateriel(m)).join('')}</div>`
        : `<div class="sx-carte"><div class="sx-vide">${C.q ? 'Aucun établi à chiffrer pour cette recherche.' : 'Aucun établi à chiffrer : tous les établis sur parc ont un devis.'}</div></div>`;
      if (C.q.trim().length >= 3) html += this._chfHtmlAutres();
      return html;
    }
    let l = C.devis.slice();
    if (C.filtre === 'encours') l = l.filter(d => d.statut === 'brouillon' || d.statut === 'envoye');
    else if (C.filtre === 'commandes') l = l.filter(d => d.statut === 'commande');
    l = l.filter(d => this._chfQ([_chfNumero(d), d.numero_parc, d.code_planning, d.agence, d.remarque]));
    html += l.length ? this._chfHtmlTableau(l) : '<div class="sx-carte"><div class="sx-vide">Aucun devis.</div></div>';
    if (C.q.trim().length >= 3) html += this._chfHtmlAutres();
    return html;
  },

  _chfHtmlMateriel(m, indicatif = false) {
    const quoi = CHF_QUOI[this._chfModele(m.type)];
    const d = this._chfDevisDe(m.code);
    const action = d
      ? `<button type="button" class="sx-btn sx-btn-discret ch-btn" onclick="App.chfOuvrirDevis(${Number(d.id)})">${_otEsc(_chfNumero(d))}</button>`
      : `<button type="button" class="sx-btn ${indicatif ? 'sx-btn-discret' : 'sx-btn-principal'} ch-btn" onclick="App.chfChiffrer('${_otEsc(m.code)}')">Chiffrer${indicatif && quoi !== 'Établi' ? ' (indicatif)' : ''}</button>`;
    return `<div class="ch-ligne">
      <div class="ch-ligne-txt">
        <div class="ch-ligne-titre"><b>${_otEsc(quoi)} ${_otEsc(m.numModule || '—')}</b><span class="ch-code">${_otEsc(m.code)}</span></div>
        <span class="sx-aide">${_otEsc([m.type, m.agence, m.dateArrivee ? 'reçu le ' + _chfDateCourte(m.dateArrivee) : '', m.isParti ? 'parti' : ''].filter(Boolean).join(' · '))}</span>
      </div>
      <button type="button" class="sx-btn sx-btn-discret ch-btn ch-btn-dossier" onclick="App.chfDossier('${_otEsc(m.code)}')" title="Dossier de réception : photos, papiers d'arrivée">${typeof _PB_SVG_DOSSIER !== 'undefined' ? _PB_SVG_DOSSIER : ''}Dossier</button>
      ${action}</div>`;
  },

  // Dossier Drive du matériel (Réception : photos d'arrivée), lien porté par le code de l'onglet Arrivées
  chfDossier(code) { this.prodDossierArrivee(code); },

  // Recherche : autres matériels reçus (tous types, partis compris), pour un chiffrage exceptionnel
  _chfHtmlAutres() {
    const C = this._chfEtat();
    const deja = new Set(C.filtre === 'achiffrer' ? this._chfAChiffrer().map(m => m.code) : []);
    const l = (C.materiels || []).filter(m => !deja.has(m.code) && this._chfQ([m.numModule, m.code, m.agence])).slice(0, 15);
    if (!l.length) return '';
    return `<h2 class="sx-h2 ch-h2">Autres matériels reçus</h2>
      <p class="sx-aide">Un module ou un container se chiffre à titre indicatif, à la demande de LOXAM : son OT gardera son montant normal.</p>
      <div class="sx-carte">${l.map(m => this._chfHtmlMateriel(m, true)).join('')}</div>`;
  },

  _chfHtmlTableau(l) {
    const C = this._chfEtat();
    const admin = this._otAdmin();
    const envoyables = l.filter(d => d.statut === 'brouillon' && d.pdf);
    const tout = admin && envoyables.length && envoyables.every(d => C.sel.has(d.id));
    return `<div class="sx-carte cd-tableau-cadre"><table class="cd-tableau ch-tableau">
      <thead><tr>
        <th class="cd-case">${admin && envoyables.length ? `<input type="checkbox" aria-label="Tout sélectionner" ${tout ? 'checked' : ''} onclick="App.chfSelTout(this.checked)">` : ''}</th>
        <th>Devis</th><th>Matériel</th><th>Agence</th><th>État</th>${admin ? '<th class="cd-num">Total HT</th>' : ''}<th>Modifié</th><th class="cd-fin">${admin ? 'Actions' : ''}</th>
      </tr></thead><tbody>
      ${l.map(d => {
        const coche = admin && d.statut === 'brouillon' && d.pdf;
        return `<tr class="${d.statut === 'annule' ? 'cd-annulee' : ''}">
          <td class="cd-case">${coche ? `<input type="checkbox" ${C.sel.has(d.id) ? 'checked' : ''} aria-label="Sélectionner ${_otEsc(_chfNumero(d))}" onclick="App.chfSel(${Number(d.id)}, this.checked)">` : ''}</td>
          <td><a href="#" class="ch-num" onclick="App.chfOuvrirDevis(${Number(d.id)});return false;">${_otEsc(_chfNumero(d))}</a></td>
          <td><b>${_otEsc(CHF_QUOI[d.modele] || '')} ${_otEsc(d.numero_parc || '')}</b> <span class="ch-code">${_otEsc(d.code_planning)}</span>${d.modele !== 'etabli' ? ' <span class="sx-aide">indicatif</span>' : ''}</td>
          <td>${_otEsc(d.agence || '')}</td>
          <td><span class="ch-statut ch-statut-${_otEsc(d.statut)}">${_otEsc(CHF_STATUTS[d.statut] || d.statut)}</span>${d.statut === 'brouillon' && !d.pdf && admin ? ' <span class="sx-aide">sans PDF</span>' : ''}${d.commande_ref ? '<div class="sx-aide">cde ' + _otEsc(d.commande_ref) + '</div>' : ''}</td>
          ${admin ? `<td class="cd-num">${_chfEuros(d.total_ht)}</td>` : ''}
          <td><span class="sx-aide">${_otEsc(_chfDateCourte(d.modifie_le))}${d.modifie_par ? ' · ' + _otEsc(d.modifie_par) : ''}</span></td>
          <td class="cd-fin">${this._chfHtmlActionsLigne(d, admin)}</td>
        </tr>`;
      }).join('')}</tbody></table></div>`;
  },

  // Boutons d'une ligne de devis (sans ouvrir le devis) : PDF, dossier, envoyer, commandé, refusé, annuler
  _chfHtmlActionsLigne(d, admin) {
    const id = Number(d.id);
    const b = [];
    if (d.pdf && d.pdf.url) b.push(`<a class="pb-doc" href="${_otEsc(d.pdf.url)}" target="_blank" rel="noopener" title="${_otEsc(d.pdf.nom || 'PDF du devis')}">PDF</a>`);
    b.push(`<button type="button" class="ch-act" onclick="App.chfDossier('${_otEsc(d.code_planning)}')" title="Dossier de réception (photos)">Dossier</button>`);
    if (d.statut === 'commande' && d.modele === 'etabli') b.push(`<button type="button" class="ch-act ch-act-bleu" onclick="App.chfFicheOt(${id})" title="Fiche d’opérations de l’établi (lignes du devis à confirmer)">Fiche OT</button>`);
    if (admin) {
      if (d.statut === 'brouillon' && d.pdf) b.push(`<button type="button" class="ch-act ch-act-bleu" onclick="App.chfEnvoyer([${id}])">Envoyer…</button>`);
      if (d.statut === 'brouillon' && !d.pdf) b.push(`<button type="button" class="ch-act" onclick="App.chfOuvrirDevis(${id})" title="Ouvrir puis Enregistrer pour faire le PDF">Faire le PDF</button>`);
      // « Commandé » à la main retiré le 2026-12-07 : un devis passe « commandé » à l'import de la commande LOXAM
      // (LOXAM › Commandes, type Validation), sinon la commande n'y est pas rattachée (raté 197756/7 du 04/12)
      if (d.statut === 'envoye') b.push(`<button type="button" class="ch-act" onclick="App.chfStatut(${id},'refuse')">Refusé</button>`);
      if (d.statut === 'envoye' || d.statut === 'brouillon') b.push(`<button type="button" class="ch-act ch-act-discret" onclick="App.chfStatut(${id},'annule')" title="Annuler le devis">Annuler…</button>`);
    }
    return `<div class="ch-acts">${b.join('')}</div>`;
  },

  chfSel(id, on) {
    const C = this._chfEtat();
    if (on) C.sel.add(id); else C.sel.delete(id);
    this._chfMajActions();
  },
  chfSelTout(on) {
    const C = this._chfEtat();
    C.sel = new Set(on ? (C.devis || []).filter(d => d.statut === 'brouillon' && d.pdf && this._chfQ([_chfNumero(d), d.numero_parc, d.code_planning, d.agence, d.remarque])).map(d => d.id) : []);
    this._chfRendreListe();
  },
  _chfMajActions() {
    const b = document.getElementById('ch-actions');
    if (!b) return;
    b.hidden = !this._chfEtat().sel.size;
    b.innerHTML = this._chfHtmlActions();
  },
  _chfHtmlActions() {
    const n = this._chfEtat().sel.size;
    if (!n) return '';
    return `<div class="sx-pied-in">
      <div class="sx-pied-texte"><span class="sx-pied-titre">${n} devis sélectionné${n > 1 ? 's' : ''}</span></div>
      <button type="button" class="sx-btn sx-btn-discret" onclick="App.chfSelTout(false)">Désélectionner</button>
      <button type="button" class="sx-btn sx-btn-principal" onclick="App.chfEnvoyer([...S.chf.sel])">Envoyer à LOXAM…</button>
    </div>`;
  },

  /* ═══════════════════════════ DEVIS ═══════════════════════════ */

  _chfForfaits(modele) {
    return ((this._chfEtat().tarifs || {}).forfaits || []).filter(f => (f.type || 'module') === modele)
      .sort((a, b) => (Number(a.ordre) || 0) - (Number(b.ordre) || 0) || String(a.lettre).localeCompare(String(b.lettre)));
  },

  // Nouveau devis pour un matériel reçu ; s'il en a déjà un en cours, on l'ouvre
  async chfChiffrer(code) {
    const C = this._chfEtat();
    const d = this._chfDevisDe(code);
    if (d && (d.statut === 'brouillon' || d.statut === 'envoye')) return this.chfOuvrirDevis(d.id);
    const m = (C.materiels || []).find(x => x.code === code);
    if (!m) return this.toast('Matériel introuvable');
    // Type choisi au premier chiffrage (2026-12-21) : repris ensuite par un nouveau devis et par la fiche OT (+ Fiche)
    let modele = d && d.modele;
    if (!modele) {
      const marque = S.pb && S.pb.aChiffrer && S.pb.aChiffrer.get(String(code).toUpperCase());
      modele = await this._otDemanderType({ code: m.code, numero_module: m.numModule, type_module: m.type }, {
        titre: 'Type de matériel à chiffrer', propose: (marque && marque.modele) || this._chfModele(m.type),
        note: 'Proposé d’après ' + (marque && marque.modele ? 'l’arrivée' : 'le modèle du Planning') + (m.type ? ' (' + m.type + ')' : '')
          + '. Ce type sera repris pour la fiche OT : il ne se redemande plus ensuite.' });
      if (!modele) return;
    }
    C.edit = { id: null, code_planning: m.code, numero_parc: m.numModule || '', type_materiel: m.type || '', modele,
               agence: m.agence || '', remarque: '', sel: {}, prix: {}, statut: 'brouillon', modifie: false };
    this.go('chf-devis');
  },

  chfOuvrirDevis(id) {
    const C = this._chfEtat();
    const d = (C.devis || []).find(x => Number(x.id) === Number(id));
    if (!d) return this.toast('Devis introuvable');
    const sel = {};
    const prix = {};   // prix forcés pour ce devis (2026-12-03)
    (d.lignes || []).forEach(l => {
      sel[l.lettre] = { mo: !!l.mo, pc: !!l.pc };
      if (l.force_mo || l.force_pc) prix[l.lettre] = { mo: l.force_mo ? Number(l.prix_mo) : null, pc: l.force_pc ? Number(l.prix_piece) : null };
    });
    C.edit = { id: d.id, code_planning: d.code_planning, numero_parc: d.numero_parc || '', type_materiel: d.type_materiel || '',
               modele: d.modele, agence: d.agence || '', remarque: d.remarque || '', sel, prix, statut: d.statut, modifie: false };
    this.go('chf-devis');
  },

  _chfDevisCourant() {
    const C = this._chfEtat();
    return C.edit && C.edit.id ? (C.devis || []).find(x => Number(x.id) === Number(C.edit.id)) || null : null;
  },

  // Prix appliqués d'une opération : prix forcé pour ce devis (2026-12-03), sinon tarif actuel
  _chfPrix(e, f) {
    const x = (e.prix || {})[f.lettre] || {};
    const gm = Number(f.mo) || 0, gp = Number(f.prix_piece) || 0;
    const pm = x.mo != null ? Number(x.mo) : gm, pp = x.pc != null ? Number(x.pc) : gp;
    return { pm, pp, gm, gp, fm: pm !== gm, fp: pp !== gp };
  },

  // Calcul aux prix appliqués (le serveur refait le même calcul à l'enregistrement)
  _chfCalcul(e) {
    let mo = 0, pc = 0;
    const lignes = [];
    this._chfForfaits(e.modele).forEach(f => {
      const s = e.sel[f.lettre] || {};
      const { pm, pp } = this._chfPrix(e, f);
      const m = s.mo && pm > 0 ? pm : 0, p = s.pc && pp > 0 ? pp : 0;
      mo += m; pc += p;
      if (m || p) lignes.push({ lettre: f.lettre, intitule: f.intitule, prix_mo: pm, prix_piece: pp, mo: !!m, pc: !!p, montant: m + p });
    });
    mo = Math.round(mo * 100) / 100; pc = Math.round(pc * 100) / 100;
    return { mo, pc, ht: Math.round((mo + pc) * 100) / 100, lignes };
  },

  _chfModifiable(e) { return e.statut === 'brouillon' || e.statut === 'envoye'; },

  _chfRendreDevis() {
    const el = document.getElementById('chf-devis-root');
    if (!el) return;
    const C = this._chfEtat();
    const e = C.edit;
    if (!e) { this.go(C.retour || 'chf-liste'); return; }
    if (!C.tarifs) { el.innerHTML = '<div class="sx-ecran"><div class="sx-chargement">Chargement de la grille…</div></div>'; this._chfCharger(); return; }
    const admin = this._otAdmin();
    const d = this._chfDevisCourant();
    const modif = this._chfModifiable(e);
    const forfaits = this._chfForfaits(e.modele);
    const quoi = CHF_QUOI[e.modele];
    const calc = this._chfCalcul(e);
    const t = _chfTtc(calc.ht, d ? Number(d.taux_tva) || CHF_TVA : CHF_TVA);
    const taux = Number(((C.tarifs || {}).parametres || {}).taux_horaire) || 0;
    const temps = taux && calc.mo ? Math.round(calc.mo / taux * 60) : 0;
    // Devis enregistré dont le montant ne suit plus la grille (tarifs changés depuis)
    const ecart = admin && d && !e.modifie && modif && Math.abs((Number(d.total_ht) || 0) - calc.ht) > 0.004;
    const titre = d ? 'Devis ' + _chfNumero(d) : 'Nouveau devis';
    const sous = [quoi + ' ' + (e.numero_parc || '—'), e.code_planning, e.agence].filter(Boolean).join(' · ');

    const btn = (f, k) => {
      const on = !!(e.sel[f.lettre] || {})[k];
      const P = this._chfPrix(e, f), prix = k === 'mo' ? P.pm : P.pp, force = k === 'mo' ? P.fm : P.fp;
      if (admin && !(Number(prix) > 0)) return '<span class="ch-case-vide"></span>';
      return `<button type="button" class="ch-case${force ? ' ch-case-force' : ''}" aria-pressed="${on}" ${modif ? '' : 'disabled'} aria-label="${k === 'mo' ? 'Main d’œuvre' : 'Pièces'} ${_otEsc(f.intitule)}"
        ${force ? `title="Prix pour ce devis — tarif : ${_otEsc(_chfEuros(k === 'mo' ? P.gm : P.gp))}"` : ''}
        onclick="App.chfCoche('${_otEsc(f.lettre)}','${k}')">${admin ? (force ? '✎ ' : '') + _chfEuros(prix) : (k === 'mo' ? 'MO' : 'Pièces')}</button>`;
    };

    const suivant = d && !e.modifie ? this._chfSuivant() : null;
    const bandeaux = [
      e.modele !== 'etabli' ? `<div class="sx-bandeau sx-bandeau-attention">Chiffrage <b>à titre indicatif</b> (${_otEsc(quoi.toLowerCase())}) : l’OT de ce ${_otEsc(quoi.toLowerCase())} gardera son montant normal.</div>` : '',
      d && d.statut === 'envoye' && modif ? '<div class="sx-bandeau sx-bandeau-info">Devis déjà envoyé : une modification le fait repartir en brouillon avec l’indice suivant (' + _otEsc(d.indice ? String.fromCharCode(d.indice.charCodeAt(0) + 1) : 'B') + ').</div>' : '',
      d && !modif ? `<div class="sx-bandeau sx-bandeau-info">Devis ${_otEsc(CHF_STATUTS[d.statut].toLowerCase())}${d.statut_le ? ' le ' + _otEsc(_chfDateCourte(d.statut_le)) : ''}${d.statut_par ? ' par ' + _otEsc(d.statut_par) : ''}${d.motif ? ' — ' + _otEsc(d.motif) : ''} : il ne se modifie plus.</div>` : '',
      ecart ? `<div class="sx-bandeau sx-bandeau-attention">Aux tarifs actuels, ce devis fait ${_chfEuros(calc.ht)} HT (enregistré à ${_chfEuros(d.total_ht)}). L’enregistrer applique les nouveaux tarifs.</div>` : '',
      !forfaits.length ? `<div class="sx-bandeau sx-bandeau-attention">Aucun forfait « ${_otEsc(quoi)} » dans la grille (Reconditionnement › Tarifs).</div>` : '',
    ].join('');

    _sxGarderDefilement(el);
    el.innerHTML = `<div class="sx-ecran">
      ${this._otEntete({ retour: { texte: C.retour === 'prod-bureau' ? 'Production' : 'Chiffrage', action: 'App.chfRetour()' }, titre, sousTitre: sous, large: true,
        etat: d ? CHF_STATUTS[d.statut] + (e.modifie ? ' · modifié' : '') : (e.modifie ? 'non enregistré' : '') })}
      <main class="ch-devis">
        <section class="ch-saisie">
          <div class="ch-tete">
            <div class="ch-tete-code">
              <span class="ch-lbl">${_otEsc(quoi)} n°</span>
              <div class="ch-parc">${_otEsc(e.numero_parc || '—')}</div>
              <div class="ch-tete-info"><span class="ch-code">${_otEsc(e.code_planning)}</span>${e.agence ? '<span class="sx-aide">' + _otEsc(e.agence) + '</span>' : ''}
                <button type="button" class="ch-lien" onclick="App.chfDossier('${_otEsc(e.code_planning)}')">Dossier (photos)</button></div>
            </div>
            <div class="ch-tete-rem">
              <label class="ch-lbl" for="ch-rem">Remarque <span class="sx-aide">(facultatif, imprimée sur le devis)</span></label>
              <textarea id="ch-rem" class="sx-textarea ch-rem" rows="2" ${modif ? '' : 'disabled'} placeholder="ex. plan de travail fendu"
                oninput="App.chfRemarque(this.value)">${_otEsc(e.remarque)}</textarea>
            </div>
          </div>
          ${bandeaux}
          <div class="ch-ops">
            <div class="ch-op ch-op-hd"><span>Opération</span><span>Main d’œuvre</span><span>Pièces</span>${admin ? '<span>Ligne</span>' : ''}</div>
            ${forfaits.map(f => {
              const s = e.sel[f.lettre] || {};
              const P = this._chfPrix(e, f);
              const montant = (s.mo ? P.pm : 0) + (s.pc ? P.pp : 0);
              return `<div class="ch-op${s.mo || s.pc ? '' : ' ch-op-off'}">
                <button type="button" class="ch-op-nom" ${modif ? '' : 'disabled'} onclick="App.chfCocheNom('${_otEsc(f.lettre)}')" title="Cocher / décocher MO et pièces ensemble">${_otEsc(f.intitule)}</button>
                ${btn(f, 'mo')}${btn(f, 'pc')}
                ${admin ? (modif
                  ? `<button type="button" class="ch-op-montant ch-op-prix${P.fm || P.fp ? ' ch-force' : ''}" ondblclick="App.chfPrixLigne('${_otEsc(f.lettre)}')" onclick="if(event.detail===0)App.chfPrixLigne('${_otEsc(f.lettre)}')"
                      title="Double-clic : changer le prix pour ce devis seulement (les Tarifs ne changent pas)">${montant ? _chfEuros(montant) : '—'}<span class="ch-crayon" aria-hidden="true">✎</span></button>`
                  : `<span class="ch-op-montant${P.fm || P.fp ? ' ch-force' : ''}">${montant ? _chfEuros(montant) : '—'}</span>`) : ''}
              </div>`;
            }).join('')}
          </div>
          ${modif ? `<div class="ch-raccourcis">
            <button type="button" class="ch-petit" onclick="App.chfTout('tout')">Tout cocher</button>
            <button type="button" class="ch-petit" onclick="App.chfTout('mo')">MO seule partout</button>
            <button type="button" class="ch-petit" onclick="App.chfTout('rien')">Tout décocher</button></div>
            <p class="sx-aide">Cliquer sur le nom d’une opération coche ou décoche MO et pièces ensemble.</p>` : ''}
        </section>

        <aside class="ch-cote">
          ${admin ? `<div class="ch-htbox"><span>Total HT${d ? ' · ' + _otEsc(_chfNumero(d)) : ''}</span><b>${_chfEuros(calc.ht)}</b></div>
          <div class="ch-ttcl">TVA ${CHF_TVA} % ${_chfEuros(t.tva)} · Total TTC : <b>${_chfEuros(t.ttc)}</b></div>
          <div class="ch-split">
            <div><b>${_chfEuros(calc.mo)}</b><span>MO</span></div>
            <div><b>${_chfEuros(calc.pc)}</b><span>Pièces</span></div>
            <div><b>${temps ? Math.floor(temps / 60) + ' h ' + String(temps % 60).padStart(2, '0') : '—'}</b><span title="MO ÷ ${_otEsc(taux)} €/h, indicatif, pas sur le devis">Temps</span></div>
          </div>` : `<div class="ch-htbox"><span>${d ? _otEsc(_chfNumero(d)) : 'Nouveau devis'}</span><b class="ch-htbox-petit">${Object.values(e.sel).filter(s => s.mo || s.pc).length} opération(s)</b></div>
          <p class="sx-aide">Les montants et le PDF sont faits par un administrateur.</p>`}
          <div class="ch-boutons">
            ${modif ? `<button type="button" class="sx-btn sx-btn-principal ch-btn-grand" id="ch-enr" ${calc.ht || !admin ? '' : 'disabled'} onclick="App.chfEnregistrer()">${d ? (e.modifie || (admin && !d.pdf) ? 'Enregistrer' + (admin ? ' + PDF' : '') : 'Enregistré ✓') : 'Enregistrer le devis' + (admin ? ' + PDF' : '')}</button>` : ''}
            ${admin && d && d.pdf && !e.modifie && modif ? `<button type="button" class="sx-btn sx-btn-second" onclick="App.chfEnvoyer([${Number(d.id)}])">${d.statut === 'envoye' ? 'Renvoyer à LOXAM…' : 'Envoyer à LOXAM…'}</button>` : ''}
            <div class="ch-deux">
              ${admin && (d || calc.ht) ? `<button type="button" class="sx-btn sx-btn-discret" onclick="App.chfApercu()">Aperçu PDF</button>` : ''}
              ${d && d.pdf && d.pdf.url && admin ? `<a class="sx-btn sx-btn-discret" href="${_otEsc(d.pdf.url)}" target="_blank" rel="noopener">PDF enregistré</a>` : ''}
            </div>
            ${suivant ? `<button type="button" class="sx-btn sx-btn-discret" onclick="App.chfChiffrer('${_otEsc(suivant.code)}')">Établi suivant : ${_otEsc(suivant.numModule || suivant.code)} →</button>` : ''}
          </div>
          ${admin && d ? this._chfHtmlEtats(d) : ''}
        </aside>
      </main>
    </div>`;
  },

  // Prochain établi « à chiffrer » (enchaîner les devis comme le bouton « Établi suivant » de l'outil)
  _chfSuivant() {
    const e = this._chfEtat().edit;
    return this._chfAChiffrer().find(m => !e || m.code !== e.code_planning) || null;
  },

  _chfHtmlEtats(d) {
    const b = [];
    if (d.statut === 'envoye') b.push(`<button type="button" class="sx-btn sx-btn-discret" onclick="App.chfStatut(${Number(d.id)},'refuse')">Refusé</button>`);
    if (d.statut === 'envoye' || d.statut === 'brouillon') b.push(`<button type="button" class="sx-btn sx-btn-discret" onclick="App.chfStatut(${Number(d.id)},'annule')">Annuler le devis…</button>`);
    const hist = [
      d.cree_le ? 'créé le ' + _chfDateCourte(d.cree_le) + (d.cree_par ? ' par ' + d.cree_par : '') : '',
      d.envoye_le ? 'envoyé le ' + _chfDateCourte(d.envoye_le) + (d.envoye_par ? ' par ' + d.envoye_par : '') : '',
      d.pdf && d.pdf.url ? '' : 'pas encore de PDF',
    ].filter(Boolean).join(' · ');
    if (d.statut === 'commande' && !d.pdf && this._otAdmin()) b.push(`<button type="button" class="sx-btn sx-btn-second" onclick="App.chfPdfCommande(${Number(d.id)})" title="Devis repris de l’ancien outil : PDF créé avec les prix du devis, sans rien changer">Créer le PDF</button>`);
    if (d.statut === 'commande' && d.modele === 'etabli') b.unshift(`<button type="button" class="sx-btn sx-btn-principal" onclick="App.chfFicheOt(${Number(d.id)})">Fiche OT</button>`);
    return `<section class="ch-suivi">
      <span class="ch-lbl">Suivi</span>
      <p class="sx-aide">${_otEsc(hist)}${d.pdf && d.pdf.url ? ` · <a href="${_otEsc(d.pdf.url)}" target="_blank" rel="noopener">${_otEsc(d.pdf.nom || 'PDF')}</a>` : ''}</p>
      ${b.length ? `<div class="ch-etats">${b.join('')}</div>` : ''}
    </section>`;
  },

  chfCoche(lettre, k) {
    const e = this._chfEtat().edit;
    if (!e || !this._chfModifiable(e)) return;
    const s = e.sel[lettre] = Object.assign({ mo: false, pc: false }, e.sel[lettre]);
    s[k] = !s[k];
    e.modifie = true;
    this._chfRendreDevis();
  },
  chfCocheNom(lettre) {
    const e = this._chfEtat().edit;
    if (!e || !this._chfModifiable(e)) return;
    const f = this._chfForfaits(e.modele).find(x => x.lettre === lettre);
    const s = e.sel[lettre] || {};
    const on = !(s.mo || s.pc);
    const P = f ? this._chfPrix(e, f) : { pm: 0, pp: 0 };
    // Non-admins : prix inconnus → les deux cases ; le serveur ignore une case sans prix
    const admin = this._otAdmin();
    e.sel[lettre] = { mo: on && (!admin || P.pm > 0), pc: on && (!admin || P.pp > 0) };
    e.modifie = true;
    this._chfRendreDevis();
  },
  chfTout(mode) {
    const e = this._chfEtat().edit;
    if (!e || !this._chfModifiable(e)) return;
    const admin = this._otAdmin();
    e.sel = {};
    if (mode !== 'rien') this._chfForfaits(e.modele).forEach(f => {
      const P = this._chfPrix(e, f);
      e.sel[f.lettre] = { mo: !admin || P.pm > 0, pc: mode === 'tout' && (!admin || P.pp > 0) };
    });
    e.modifie = true;
    this._chfRendreDevis();
  },
  // Prix d'une opération POUR CE DEVIS SEULEMENT (2026-12-03, demande de Hugo) : double-clic sur le montant de la ligne
  async chfPrixLigne(lettre) {
    const e = this._chfEtat().edit;
    if (!e || !this._chfModifiable(e) || !this._otAdmin()) return;
    const f = this._chfForfaits(e.modele).find(x => x.lettre === lettre);
    if (!f) return;
    const P = this._chfPrix(e, f);
    const nb = v => String(v).replace('.', ',');
    const res = await new Promise(resolve => {
      const voile = document.createElement('div');
      voile.className = 'sx-voile';
      voile.innerHTML = `<div class="sx-fenetre pb-fenetre" role="dialog" aria-modal="true" aria-labelledby="ch-px-titre">
        <h3 id="ch-px-titre">${_otEsc(f.intitule)}</h3>
        <p class="sx-aide">Prix pour <b>ce devis seulement</b> : les Tarifs ne changent pas.</p>
        <label class="cd-champ"><span>Main d’œuvre (€ HT) <span class="sx-aide">— tarif ${_otEsc(_chfEuros(P.gm))}</span></span>
          <input class="sx-champ" id="ch-px-mo" inputmode="decimal" value="${_otEsc(nb(P.pm))}"></label>
        <label class="cd-champ"><span>Pièces (€ HT) <span class="sx-aide">— tarif ${_otEsc(_chfEuros(P.gp))}</span></span>
          <input class="sx-champ" id="ch-px-pc" inputmode="decimal" value="${_otEsc(nb(P.pp))}"></label>
        <div class="sx-fenetre-boutons">
          <button type="button" class="sx-btn sx-btn-discret" data-r="0">Annuler</button>
          ${P.fm || P.fp ? '<button type="button" class="sx-btn sx-btn-discret" data-r="tarif">Remettre le tarif</button>' : ''}
          <button type="button" class="sx-btn sx-btn-principal" data-r="1">Appliquer</button>
        </div></div>`;
      const fin = v => { voile.remove(); resolve(v); };
      const lire = id => { const v = parseFloat(String(voile.querySelector(id).value).replace(/\s/g, '').replace(',', '.')); return isNaN(v) || v < 0 ? null : Math.round(v * 100) / 100; };
      voile.addEventListener('click', ev => {
        if (ev.target === voile) return fin(null);
        const b = ev.target.closest('[data-r]');
        if (!b) return;
        if (b.dataset.r === '0') return fin(null);
        if (b.dataset.r === 'tarif') return fin({ tarif: true });
        const mo = lire('#ch-px-mo'), pc = lire('#ch-px-pc');
        if (mo === null || pc === null) return this.toast('Montant illisible', 2500);
        fin({ mo, pc });
      });
      voile.addEventListener('keydown', ev => { if (ev.key === 'Enter') voile.querySelector('[data-r="1"]').click(); if (ev.key === 'Escape') fin(null); });
      document.body.appendChild(voile);
      const champ = voile.querySelector(P.gp > 0 || P.pp > 0 ? '#ch-px-pc' : '#ch-px-mo');
      champ.focus(); champ.select();
    });
    if (!res) return;
    e.prix = e.prix || {};
    if (res.tarif) delete e.prix[lettre];
    else {
      const x = { mo: res.mo !== P.gm ? res.mo : null, pc: res.pc !== P.gp ? res.pc : null };
      if (x.mo == null && x.pc == null) delete e.prix[lettre]; else e.prix[lettre] = x;
      // Un prix donné à une case jusque-là sans prix : elle est cochée
      const s = e.sel[lettre] = Object.assign({ mo: false, pc: false }, e.sel[lettre]);
      if (x.mo != null && res.mo > 0 && P.gm === 0) s.mo = true;
      if (x.pc != null && res.pc > 0 && P.gp === 0) s.pc = true;
    }
    e.modifie = true;
    this._chfRendreDevis();
  },

  chfRemarque(v) {
    const e = this._chfEtat().edit;
    if (!e) return;
    e.remarque = v;
    if (!e.modifie) { e.modifie = true; const b = document.getElementById('ch-enr'); if (b) b.textContent = 'Enregistrer'; }
  },

  async chfRetour() {
    const e = this._chfEtat().edit;
    if (e && e.modifie && this._chfModifiable(e)) {
      const ok = await this._otConfirmer({ titre: 'Quitter sans enregistrer ?', texte: 'Les cases cochées et la remarque depuis le dernier enregistrement seront perdues.', ok: 'Quitter', annuler: 'Revenir' });
      if (!ok) return;
    }
    const C = this._chfEtat();
    C.edit = null;
    // Ouvert depuis Production (2026-12-18) : on y retourne
    const retour = C.retour || 'chf-liste';
    C.retour = null;
    this.go(retour);
  },

  // Remplace / ajoute un devis dans la liste en mémoire
  _chfMaj(d) {
    const C = this._chfEtat();
    if (!d || !d.id) return;
    C.devis = (C.devis || []).filter(x => Number(x.id) !== Number(d.id));
    C.devis.unshift(d);
    C.devis.sort((a, b) => b.id - a.id);
    if (this._cpDevisMaj) this._cpDevisMaj(d);   // étape « À chiffrer » de Production (chiffrage_prod.js)
  },

  async chfEnregistrer() {
    const C = this._chfEtat();
    const e = C.edit;
    if (!e || !this._chfModifiable(e)) return;
    const admin = this._otAdmin();
    const sel = Object.entries(e.sel).filter(([, s]) => s.mo || s.pc).map(([lettre, s]) => {
      const x = (e.prix || {})[lettre] || {};
      return Object.assign({ lettre, mo: !!s.mo, pc: !!s.pc }, x.mo != null ? { prix_mo: Number(x.mo) } : {}, x.pc != null ? { prix_piece: Number(x.pc) } : {});
    });
    if (!sel.length) return this.toast('Aucune opération cochée');
    const d0 = this._chfDevisCourant();
    const b = document.getElementById('ch-enr');
    if (b) { b.disabled = true; b.textContent = 'Enregistrement…'; }
    let d;
    try {
      if (e.modifie || !d0) {
        const r = await this._otPost({ action: 'chf_enregistrer', devis: {
          id: e.id, code_planning: e.code_planning, numero_parc: e.numero_parc, type_materiel: e.type_materiel,
          modele: e.modele, agence: e.agence, remarque: e.remarque, lignes: sel } }, 60000);
        d = r.devis;
        this._chfMaj(d);
        e.id = d.id; e.statut = d.statut; e.modifie = false;
      } else d = d0;
      // PDF : admins, s'il manque (le serveur l'efface dès que le chiffrage ou la remarque change)
      if (admin && !d.pdf) {
        if (b) b.textContent = 'PDF…';
        const blob = await this._chfPdf(d);
        const b64 = await new Promise((ok, ko) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(',')[1]); fr.onerror = ko; fr.readAsDataURL(blob); });
        const r2 = await this._otPost({ action: 'chf_pdf', id: d.id, pdf: b64 }, 90000);
        d = r2.devis; this._chfMaj(d);
      }
      this.toast('✓ Devis ' + _chfNumero(d) + ' enregistré' + (admin ? ' (PDF dans le dossier du ' + (CHF_QUOI[d.modele] || '').toLowerCase() + ')' : ''), 4000);
    } catch (err) {
      if (err.conflit) this.toast('Un devis est déjà en cours pour ce matériel : Actualiser puis l’ouvrir', 7000);
      else this.toast('Enregistrement impossible : ' + err.message, 7000);
    }
    if (S.view === 'chf-devis') this._chfRendreDevis();
  },

  // Devis commandé sans PDF (repris de l'ancien outil) : PDF créé une fois, contenu du devis inchangé (2026-12-04)
  async chfPdfCommande(id) {
    let d = (this._chfEtat().devis || []).find(x => Number(x.id) === Number(id));
    if (!d || d.statut !== 'commande' || d.pdf) return;
    try {
      const blob = await this._chfPdf(d);
      const b64 = await new Promise((ok, ko) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(',')[1]); fr.onerror = ko; fr.readAsDataURL(blob); });
      const r = await this._otPost({ action: 'chf_pdf', id: d.id, pdf: b64 }, 90000);
      d = r.devis; this._chfMaj(d);
      this.toast('✓ PDF du devis ' + _chfNumero(d) + ' créé', 4000);
    } catch (err) { this.toast('PDF impossible : ' + err.message, 7000); }
    if (S.view === 'chf-devis') this._chfRendreDevis(); else if (S.view === 'chf-liste') this.go('chf-liste');
  },

  async chfApercu() {
    const C = this._chfEtat();
    const e = C.edit;
    const d0 = this._chfDevisCourant();
    // Aperçu de ce qui est à l'écran (avec ou sans enregistrement)
    const calc = this._chfCalcul(e);
    const d = (d0 && !e.modifie) ? d0 : Object.assign({}, d0 || {}, {
      code_planning: e.code_planning, numero_parc: e.numero_parc, modele: e.modele, agence: e.agence, remarque: e.remarque,
      lignes: calc.lignes, total_mo: calc.mo, total_pieces: calc.pc, total_ht: calc.ht, taux_tva: CHF_TVA,
      modifie_le: new Date().toISOString(), apercu: true });
    const w = window.open('', '_blank');
    try {
      const blob = await this._chfPdf(d);
      const url = URL.createObjectURL(blob);
      if (w) w.location.href = url; else this.toast('Fenêtre bloquée par le navigateur', 4000);
      setTimeout(() => URL.revokeObjectURL(url), 120000);
    } catch (err) { if (w) w.close(); this.toast('Aperçu impossible : ' + err.message, 6000); }
  },

  async chfStatut(id, statut) {
    const d = (this._chfEtat().devis || []).find(x => Number(x.id) === Number(id));
    if (!d) return;
    let motif = '';
    if (statut === 'annule' || statut === 'refuse') {
      motif = await new Promise(resolve => {
        const voile = document.createElement('div');
        voile.className = 'sx-voile';
        voile.innerHTML = `<div class="sx-fenetre pb-fenetre" role="dialog" aria-modal="true" aria-labelledby="ch-st-titre">
          <h3 id="ch-st-titre">${statut === 'annule' ? 'Annuler' : 'Refus du'} devis ${_otEsc(_chfNumero(d))}</h3>
          <p class="sx-aide">${statut === 'annule' ? 'Le devis reste visible (« Tous ») ; le matériel redevient « à chiffrer ».' : 'LOXAM ne commande pas ces travaux. Le devis reste visible.'}</p>
          <label class="cd-champ"><span>Motif${statut === 'refuse' ? ' (facultatif)' : ''}</span><input class="sx-champ" id="ch-st-motif" placeholder="${statut === 'annule' ? 'ex. erreur de matériel, refait…' : 'ex. établi mis au rebut…'}"></label>
          <div class="sx-fenetre-boutons">
            <button type="button" class="sx-btn sx-btn-discret" data-r="0">Retour</button>
            <button type="button" class="sx-btn sx-btn-principal" data-r="1">${statut === 'annule' ? 'Annuler le devis' : 'Marquer refusé'}</button>
          </div></div>`;
        const fin = v => { voile.remove(); resolve(v); };
        voile.addEventListener('click', ev => {
          if (ev.target === voile) return fin(null);
          const r = ev.target.closest('[data-r]');
          if (!r) return;
          if (r.dataset.r === '0') return fin(null);
          const m = voile.querySelector('#ch-st-motif').value.trim();
          if (!m && statut === 'annule') { voile.querySelector('#ch-st-motif').focus(); return; }
          fin(m || ' ');
        });
        document.body.appendChild(voile);
        voile.querySelector('#ch-st-motif').focus();
      });
      if (motif === null) return;
    } else if (!(await this._otConfirmer({ titre: 'Devis ' + _chfNumero(d) + ' commandé ?',
        texte: 'LOXAM accepte ces travaux (' + _chfEuros(d.total_ht) + ' HT). Le matériel passe en « À démarrer » et le devis ne se modifiera plus. Le bon de commande s’importe ensuite dans LOXAM › Commandes.',
        ok: 'Oui, accepté', annuler: 'Revenir' }))) return;
    try {
      const r = await this._otPost({ action: 'chf_statut', id: d.id, statut, motif: motif.trim() }, 60000);
      this._chfMaj(r.devis);
      const e = this._chfEtat().edit;
      if (e && Number(e.id) === Number(d.id)) { e.statut = r.devis.statut; e.modifie = false; }
      this.toast('✓ Devis ' + _chfNumero(r.devis) + ' : ' + CHF_STATUTS[r.devis.statut].toLowerCase(), 3000);
    } catch (err) { this.toast('Impossible : ' + err.message, 6000); }
    if (S.view === 'chf-devis') this._chfRendreDevis(); else this._chfRendreListe();
  },

  // Mail à LOXAM (même circuit que le mail des OT : aperçu, destinataires modifiables, envoi direct)
  async chfEnvoyer(ids) {
    this.toast('⏳ Préparation de l’aperçu…', 30000);
    let ap;
    try { ap = await this._otPost({ action: 'chf_mail', etape: 'apercu', ids }, 60000); }
    catch (e) { this.toast('Aperçu impossible : ' + e.message, 6000); return; }
    this.toast('', 1);
    const n = (ap.ids || []).length;
    const envoyer = await new Promise(resolve => {
      const voile = document.createElement('div');
      voile.className = 'sx-voile';
      voile.innerHTML = `<div class="sx-fenetre pb-fenetre pb-md-apercu" role="dialog" aria-modal="true" aria-labelledby="ch-mail-titre">
        <h3 id="ch-mail-titre">Envoyer ${n > 1 ? 'les ' + n + ' devis' : 'le devis'} à LOXAM ?</h3>
        <div class="pb-md-entetes">
          <label for="ch-mail-a">À</label><input id="ch-mail-a" class="sx-champ" type="text" value="${_otEsc((ap.a || []).join(', '))}">
          <label for="ch-mail-cc">Cc</label><input id="ch-mail-cc" class="sx-champ" type="text" value="${_otEsc((ap.cc || []).join(', '))}">
          <label for="ch-mail-cci">Cci</label><input id="ch-mail-cci" class="sx-champ" type="text" value="${_otEsc((ap.cci || []).join(', '))}">
          <span>Objet</span><b>${_otEsc(ap.sujet || '')}</b>
          <span title="Pièces jointes">PJ</span><div>${(ap.pieces || []).map(x => _otEsc(x)).join('<br>')}</div>
        </div>
        <span class="sx-aide">Mêmes destinataires par défaut que le mail des OT ; modifiés pour ce mail seulement (virgules entre les adresses).<br>
          Envoyé au nom de <b>${_otEsc(ap.expediteur || '')}</b>${ap.reponse ? ' · réponses à ' + _otEsc(ap.reponse) : ' · réponses au compte SONOTRAD'} (signature : Réglages › Ma signature).</span>
        <iframe class="pb-md-cadre" sandbox="" title="Aperçu du mail"></iframe>
        ${(ap.deja_envoyes || []).length ? `<p class="sx-aide" style="color:var(--sx-attention);">Déjà envoyé : ${_otEsc(ap.deja_envoyes.join(', '))} (renvoi).</p>` : ''}
        ${(ap.sans_pdf || []).length ? `<p class="sx-aide" style="color:var(--sx-attention);">Pas dans ce mail (sans PDF) : ${_otEsc(ap.sans_pdf.join(', '))}</p>` : ''}
        <p class="sx-aide">Le mail part tout de suite depuis le compte Google de SONOTRAD, puis ${n > 1 ? 'les devis passent' : 'le devis passe'} « Envoyé ».</p>
        <div class="sx-fenetre-boutons">
          <button type="button" class="sx-btn sx-btn-discret" data-r="0">Annuler</button>
          <button type="button" class="sx-btn sx-btn-principal" data-r="1">Envoyer le mail</button>
        </div></div>`;
      voile.querySelector('.pb-md-cadre').srcdoc = ap.html || '';
      const fin = r => { voile.remove(); resolve(r); };
      voile.addEventListener('click', e => {
        if (e.target === voile) return fin(false);
        const bt = e.target.closest('[data-r]');
        if (!bt) return;
        if (bt.dataset.r !== '1') return fin(false);
        fin({ a: voile.querySelector('#ch-mail-a').value, cc: voile.querySelector('#ch-mail-cc').value, cci: voile.querySelector('#ch-mail-cci').value });
      });
      document.body.appendChild(voile);
    });
    if (!envoyer) return;
    this.toast('⏳ Envoi du mail…', 60000);
    try {
      const r = await this._otPost({ action: 'chf_mail', etape: 'envoyer', ids: ap.ids, a: envoyer.a, cc: envoyer.cc, cci: envoyer.cci }, 120000);
      (r.devis || []).forEach(d => this._chfMaj(d));
      const e = this._chfEtat().edit;
      if (e) { const d = this._chfDevisCourant(); if (d) e.statut = d.statut; }
      this._chfEtat().sel = new Set();
      this.toast('✓ Mail envoyé — ' + (r.devis || []).length + ' devis envoyé' + ((r.devis || []).length > 1 ? 's' : '')
        + (r.erreurs?.length ? ' — état non changé : ' + r.erreurs.join(' ; ') : ''), r.erreurs?.length ? 8000 : 4000);
    } catch (err) { this.toast('Envoi impossible : ' + err.message, 8000); }
    if (S.view === 'chf-devis') this._chfRendreDevis(); else this._chfRendreListe();
  },

  /* ═══════════════════════════ PDF (style de l'outil « Chiffrage établis ») ═══════════════════════════ */

  // Logo et polices Archivo : fichier à part (≈ 150 Ko), chargé une fois, au premier PDF
  _chfRessources() {
    if (window.CHF_RES) return Promise.resolve(window.CHF_RES);
    if (this._chfResPromesse) return this._chfResPromesse;
    this._chfResPromesse = new Promise((ok, ko) => {
      const s = document.createElement('script');
      s.src = 'chiffrage_ressources.js';
      s.onload = () => window.CHF_RES ? ok(window.CHF_RES) : ko(new Error('ressources du PDF illisibles'));
      s.onerror = () => { this._chfResPromesse = null; ko(new Error('ressources du PDF indisponibles (hors ligne ?)')); };
      document.head.appendChild(s);
    });
    return this._chfResPromesse;
  },

  async _chfPdf(d) {
    const R = await this._chfRessources();
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ unit: 'mm', format: 'a4' });
    doc.addFileToVFS('Ar.ttf', R.archivo); doc.addFont('Ar.ttf', 'Archivo', 'normal');
    doc.addFileToVFS('As.ttf', R.archivoGras); doc.addFont('As.ttf', 'Archivo', 'bold');
    doc.addFileToVFS('Ab.ttf', R.archivoBlack); doc.addFont('Ab.ttf', 'ArchivoBlack', 'normal');
    const BLEU = [12, 78, 162], NAVY = [10, 47, 102], JAUNE = [245, 168, 0], GRIS = [107, 116, 128], PALE = [238, 243, 250];
    const W = 210, M = 16, CO = CHF_SOCIETE;
    const quoi = CHF_QUOI[d.modele] || 'Établi';
    const indicatif = d.modele !== 'etabli';
    const lignes = (d.lignes || []).filter(l => (l.mo || l.pc));
    const mo = Number(d.total_mo) || 0, pc = Number(d.total_pieces) || 0, ht = Number(d.total_ht) || 0;
    const taux = Number(d.taux_tva) || CHF_TVA;
    const t = _chfTtc(ht, taux);

    // En-tête : logo S horizontal + coordonnées, filet jaune
    const lw = 52, lh = lw * 289 / 1000;
    doc.addImage('data:image/png;base64,' + R.logo, 'PNG', M, 12, lw, lh);
    doc.setFont('Archivo', 'bold'); doc.setFontSize(9); doc.setTextColor(...NAVY); doc.text(CO.nom, W - M, 15.5, { align: 'right' });
    doc.setFont('Archivo', 'normal'); doc.setTextColor(...GRIS);
    doc.text([CO.adr, CO.ville, 'Tél. ' + CO.tel], W - M, 20, { align: 'right', lineHeightFactor: 1.35 });
    doc.setDrawColor(...JAUNE); doc.setLineWidth(1.2); doc.line(M, 33, W - M, 33);

    // Titre
    doc.setFont('Archivo', 'bold'); doc.setFontSize(9); doc.setTextColor(...BLEU);
    doc.text((indicatif ? 'DEVIS INDICATIF' : 'DEVIS') + ' — RECONDITIONNEMENT ' + (d.modele === 'etabli' ? 'D\'ÉTABLI' : 'DE ' + quoi.toUpperCase()), M, 44);
    doc.setFont('ArchivoBlack', 'normal'); doc.setFontSize(24); doc.setTextColor(...NAVY);
    doc.text(quoi + ' ' + (d.numero_parc || d.code_planning), M, 54);
    doc.setFont('Archivo', 'normal'); doc.setFontSize(9); doc.setTextColor(...GRIS);
    doc.text(['Client : LOXAM' + (d.agence ? ' · agence ' + d.agence : ''), 'Code SONOTRAD : ' + d.code_planning], M, 60.5, { lineHeightFactor: 1.35 });

    // Cartouche : n° de devis, date, total TTC, puis Total HT en bandeau
    const cx = W - M - 62;
    doc.setFillColor(...PALE); doc.roundedRect(cx, 37, 62, 32.5, 1.5, 1.5, 'F');
    doc.setFont('Archivo', 'normal'); doc.setFontSize(8.5); doc.setTextColor(...GRIS);
    doc.text('Devis n°', cx + 4, 43); doc.text('Date', cx + 4, 49.5); doc.text('Total TTC', cx + 4, 56);
    doc.setFont('Archivo', 'bold'); doc.setFontSize(10); doc.setTextColor(...NAVY);
    doc.text(_chfNumero(d) || '(non enregistré)', W - M - 4, 43, { align: 'right' });
    doc.text(_chfDateCourte(d.modifie_le || new Date().toISOString()), W - M - 4, 49.5, { align: 'right' });
    doc.setFont('Archivo', 'normal'); doc.setTextColor(...GRIS); doc.text(_chfEuros(t.ttc), W - M - 4, 56, { align: 'right' });
    doc.setFillColor(...NAVY); doc.roundedRect(cx, 59, 62, 10.5, 1.5, 1.5, 'F'); doc.setFillColor(...PALE); doc.rect(cx, 59, 62, 2, 'F');
    doc.setFont('Archivo', 'bold'); doc.setFontSize(8.5); doc.setTextColor(255); doc.text('Total HT', cx + 4, 66);
    doc.setFont('ArchivoBlack', 'normal'); doc.setFontSize(14); doc.text(_chfEuros(ht), W - M - 4, 66.5, { align: 'right' });

    let y = 78;
    if (d.remarque) {
      doc.setFont('Archivo', 'bold'); doc.setFontSize(10); doc.setTextColor(...NAVY); doc.text('Remarque :', M, y);
      doc.setFont('Archivo', 'normal'); doc.setTextColor(40);
      const tx = doc.splitTextToSize(d.remarque, W - 2 * M - 20); doc.text(tx, M + 20, y); y += tx.length * 4.6 + 3;
    }

    // Tableau : Opération | Main d'œuvre | Pièces | Total (dessiné à la main : pas de plugin dans la PWA)
    const cols = [W - 2 * M - 90, 32, 28, 30];
    const xs = [M]; cols.forEach((w, i) => xs.push(xs[i] + w));
    const cell = (txt, i, yy) => {
      if (i === 0) doc.text(txt, xs[0] + 3, yy);
      else doc.text(txt, xs[i + 1] - 3, yy, { align: 'right' });
    };
    const ligne = (vals, yy, h, style) => {
      if (style.fond) { doc.setFillColor(...style.fond); doc.rect(M, yy, W - 2 * M, h, 'F'); }
      doc.setFont('Archivo', style.gras ? 'bold' : 'normal'); doc.setFontSize(style.taille || 10); doc.setTextColor(...(style.couleur || [30, 36, 48]));
      const nomL = Array.isArray(vals[0]) ? vals[0] : [vals[0]];
      doc.text(nomL, xs[0] + 3, yy + 5.6, { lineHeightFactor: 1.25 });
      for (let i = 1; i < 4; i++) {
        if (i === 3 && style.totalGras) doc.setFont('Archivo', 'bold');
        cell(vals[i], i, yy + 5.6);
      }
      if (style.trait) { doc.setDrawColor(225, 229, 236); doc.setLineWidth(.2); doc.line(M, yy + h, W - M, yy + h); }
    };
    ligne(['Opération', 'Main d\'œuvre', 'Pièces', 'Total'], y, 9, { fond: BLEU, couleur: [255, 255, 255], gras: true });
    y += 9;
    doc.setFontSize(10);
    lignes.forEach((l, i) => {
      const m = l.mo ? Number(l.prix_mo) || 0 : 0, p = l.pc ? Number(l.prix_piece) || 0 : 0;
      doc.setFont('Archivo', 'normal'); doc.setFontSize(10);
      const nom = doc.splitTextToSize(l.intitule, cols[0] - 6);
      const h = 8.2 + (nom.length - 1) * 4.4;
      if (y + h > 250) { doc.addPage(); y = 20; }
      ligne([nom, m ? _chfEuros(m) : '—', p ? _chfEuros(p) : '—', _chfEuros(m + p)], y, h, { fond: i % 2 ? [247, 249, 252] : null, trait: true, totalGras: true });
      y += h;
    });
    ligne(['Total HT', _chfEuros(mo), _chfEuros(pc), _chfEuros(ht)], y, 9.5, { fond: NAVY, couleur: [255, 255, 255], gras: true, taille: 11 });
    y += 9.5;

    // Bloc totaux : HT en vedette, puis TVA et TTC
    const bw = 96, bx = W - M - bw;
    let by = y + 7;
    if (by + 30 > 278) { doc.addPage(); by = 20; }
    doc.setFillColor(...NAVY); doc.rect(bx, by, bw, 11, 'F'); doc.setFillColor(...JAUNE); doc.rect(bx, by + 11, bw, .9, 'F');
    doc.setFont('Archivo', 'bold'); doc.setFontSize(10); doc.setTextColor(255); doc.text('Total HT', bx + 5, by + 7.2);
    doc.setFont('ArchivoBlack', 'normal'); doc.setFontSize(13); doc.text(_chfEuros(ht), bx + bw - 5, by + 7.5, { align: 'right' });
    by += 11.9; doc.setFillColor(...PALE); doc.rect(bx, by, bw, 15, 'F');
    doc.setFont('Archivo', 'normal'); doc.setFontSize(9.5); doc.setTextColor(...GRIS);
    doc.text('TVA ' + String(taux).replace('.', ',') + ' %', bx + 5, by + 5.8); doc.text(_chfEuros(t.tva), bx + bw - 5, by + 5.8, { align: 'right' });
    doc.text('Total TTC', bx + 5, by + 11.6); doc.text(_chfEuros(t.ttc), bx + bw - 5, by + 11.6, { align: 'right' });
    by += 15;
    doc.setFontSize(9);
    doc.text(doc.splitTextToSize(indicatif
      ? 'Chiffrage à titre indicatif, établi à la demande de LOXAM. Les travaux réalisés seront facturés selon l\'ordre de travail.'
      : 'Devis établi d\'après la grille tarifaire convenue avec LOXAM. Travaux réalisés à réception de votre commande.', W - 2 * M), M, by + 8);

    // Pied de page (chaque page)
    const nb = doc.getNumberOfPages();
    for (let p = 1; p <= nb; p++) {
      doc.setPage(p);
      doc.setDrawColor(225, 229, 236); doc.setLineWidth(.3); doc.line(M, 282, W - M, 282);
      doc.setFont('Archivo', 'normal'); doc.setFontSize(8); doc.setTextColor(...GRIS);
      doc.text(`${CO.nom} · ${CO.adr} · ${CO.ville} · Tél. ${CO.tel}`, W / 2, 287, { align: 'center' });
      if (d.apercu) { doc.setTextColor(200, 40, 40); doc.text('APERÇU — non enregistré', M, 287); }
    }
    return doc.output('blob');
  },
});
