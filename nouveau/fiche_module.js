/* ═══════════════════════════════════════════════════════════════════════════
   FICHE DU MODULE (refonte du 2026-12-10, demande de Hugo) — écran du socle « prod-fiche »
   Remplace l'ancienne vue dep-detail (loxam.js, gardée mais plus ouverte) : lecture simple, infos essentielles,
   aucun appel au serveur à l'ouverture (dossier Drive et liste des fichiers seulement à la demande).
   Photos de départ : acceptées jusqu'à FM_JOURS_APRES_DEPART jours après le départ, envoyées par paquets de
   FM_PAQUET (limite de taille du proxy), noms datés (action departure_photo : lot + debut, masterfile @188).

   PHOTOS DE DÉPART PAR LOT — écran « prod-lot » (tablette d'Anaïs) : toutes les photos de la série prises avec
   l'appli photo, dans l'ordre de prise de vue ; la photo de la PLAQUE ouvre un module, les suivantes lui vont
   jusqu'à la plaque suivante. Modules proposés : sur le parc (en cours, terminés, avec LV), et partis depuis FM_JOURS_LOT jours.
   ═══════════════════════════════════════════════════════════════════════════ */

const FM_JOURS_APRES_DEPART = 7;
const FM_JOURS_LOT = 92;          // 3 mois (rattrapage des séries restées sur la tablette)
const FM_PAQUET = 4;              // photos par envoi (~1,5 Mo)

Object.assign(App, {

  /* ─ Ouverture (remplace openDep / openArchiveDep de loxam.js : Production, liste des départs) ─ */
  openDep(idx) { this.ficheModule(false, idx); },
  openArchiveDep(idx) { this.ficheModule(true, idx); },

  ficheModule(parti, idx) {
    const d = (parti ? S.archive : S.deps)[idx];
    if (!d) return;
    S.selDep = d; S.depFromArchive = parti;                 // compatibilité (fenêtres de production.js)
    S.fm = { code: String(d.code || '').toUpperCase(), parti, photos: [], envoi: null, fichiers: null, retour: S.view };
    this.go('prod-fiche');
    this._fmChargerLog().then(() => { if (S.view === 'prod-fiche') this._fmRendre(); });
    // Partis : date de départ réelle (liste des LV) pour la fenêtre des 7 jours — lue en arrière-plan si besoin
    if (parti && d.lv && !(S.lvp && S.lvp.liste) && this._lvpChargerListe) {
      this._lvpChargerListe().then(() => { if (S.view === 'prod-fiche') this._fmRendre(); });
    }
  },

  // Journal des photos de départ (nombre par module) : lu une fois, mis à jour par chaque envoi
  async _fmChargerLog() {
    if (S.depPhotosLog && S.fmLogLu) return;
    try {
      const r = await _fetchWithTimeout(S.apiUrl + '?action=dep_photos_log', {}, 15000);
      const d = await r.json();
      if (d.status === 'ok' && d.log) { S.depPhotosLog = Object.assign({}, d.log, S.depPhotosLog || {}); S.fmLogLu = true; }
    } catch (e) { /* compteurs absents */ }
  },

  _fmModule() {
    const F = S.fm; if (!F) return null;
    const cherche = l => (l || []).find(x => String(x.code || '').toUpperCase() === F.code);
    const d = F.parti ? cherche(S.archive) : (cherche(S.deps) || cherche(S.archive));
    if (d && !F.parti && !cherche(S.deps)) F.parti = true;   // parti entre-temps
    return d || S.selDep;
  },

  // Date de départ (ISO) : LV partie (liste des LV), sinon fin des travaux
  _fmDepart(d) {
    const lv = this._faDepartsLv ? this._faDepartsLv() : new Map();
    const iso = d.lv && this._lvpNum ? lv.get(this._lvpNum(d.lv)) : '';
    return iso || this._fmIso(d.fin);
  },
  _fmIso(v) {
    if (!v) return '';
    if (this._faIso) return this._faIso(v);
    const x = new Date(v); return isNaN(x) ? '' : x.toISOString().slice(0, 10);
  },
  _fmJours(iso) {
    if (!iso) return null;
    const a = new Date(iso + 'T00:00:00'), b = new Date(); b.setHours(0, 0, 0, 0);
    return Math.round((b - a) / 864e5);
  },
  _fmFr(iso) { return iso ? iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4) : ''; },

  /* ─ Rendu ─ */
  _fmRendre() {
    const el = document.getElementById('prod-fiche-root');
    if (!el || S.view !== 'prod-fiche') return;
    const F = S.fm, d = this._fmModule();
    if (!F || !d) { el.innerHTML = '<div class="sx-chargement">Module introuvable : revenez en arrière et actualisez.</div>'; return; }
    const code = F.code, peut = this._pbPeutEtape && this._pbPeutEtape();
    const retour = { 'prod-bureau': 'Production', departures: 'Départs', 'prod-lot': 'Photos par lot' }[F.retour] || 'Retour';
    const depart = F.parti ? this._fmDepart(d) : '';
    _sxGarderDefilement(el);
    el.innerHTML = `<div class="sx-ecran fm-ecran">
      ${this._otEntete({ retour: { texte: retour, action: 'App.fmRetour()' }, titre: code,
        sousTitre: 'Fiche du module' })}
      <main class="sx-contenu fm-contenu">
        ${this._fmHtmlIdentite(d, depart, peut)}
        ${!F.parti && peut ? this._fmHtmlEtape(d) : ''}
        ${this._fmHtmlDepart(d, depart, peut)}
        ${this._fmHtmlDocuments(d)}
        ${this._fmHtmlPhotos(d, depart)}
        ${!F.parti && this.prodHtmlRetrait ? this._fmHtmlRetrait(d) : ''}
      </main>
    </div>`;
  },

  fmRetour() {
    const r = S.fm && S.fm.retour;
    if (r && r !== 'prod-fiche') this.go(r); else this.goBack();
  },

  _fmEtat(d, depart) {
    if (S.fm.parti) return { cls: 'fm-e-parti', txt: depart ? 'Parti le ' + this._fmFr(depart) : 'Parti' };
    const cle = this._pbEtapePlanning ? this._pbEtapePlanning(d) : '';
    if (d.status && d.status.deCote) return { cls: 'fm-e-cote', txt: 'De côté' };
    if (cle === 'termine') return (d.lv || d.commande) ? { cls: 'fm-e-pret', txt: 'Prêt à partir' } : { cls: 'fm-e-fini', txt: 'Terminé' };
    return { atelier: { cls: 'fm-e-cours', txt: 'En atelier' }, controle: { cls: 'fm-e-cours', txt: 'Au contrôle' } }[cle]
      || { cls: 'fm-e-attente', txt: 'À démarrer' };
  },

  _fmHtmlIdentite(d, depart, peut) {
    const e = this._fmEtat(d, depart);
    const deb = this._fmIso(d.debut), fin = this._fmIso(d.fin);
    const duree = deb ? Math.max(0, Math.round(((fin ? new Date(fin) : new Date()) - new Date(deb)) / 864e5)) : null;
    const ligne = (t, v) => v ? `<div class="fm-ligne"><dt>${t}</dt><dd>${v}</dd></div>` : '';
    const dest = _otEsc(d.chantier || 'LIBRE') + (!d.ag ? ' <span class="sx-aide">pas encore d’agence</span>' : '');
    const modifDest = peut && !S.fm.parti ? ` <button type="button" class="fm-lien" onclick="App.prodAgence('${_otEsc(d.code)}')">${d.ag ? 'Modifier' : 'Choisir'}</button>` : '';
    return `<section class="sx-carte sx-carte-pad fm-ident">
      <div class="fm-ident-haut">
        <div><div class="fm-num">${_otEsc(d.codeModule || '—')}</div><div class="fm-modele">${_otEsc(d.module || '')}</div></div>
        <span class="fm-etat ${e.cls}">${_otEsc(e.txt)}</span>
      </div>
      <dl class="fm-infos">
        ${ligne('Destination', dest + modifDest)}
        ${ligne('Atelier', deb ? 'du ' + this._fmFr(deb) + (fin ? ' au ' + this._fmFr(fin) : ' → en cours') + (duree != null ? ` <span class="sx-aide">· ${duree} j</span>` : '') : '')}
        ${ligne('Travaux', d.description ? _otEsc(d.description) : '')}
      </dl>
    </section>`;
  },

  _fmHtmlEtape(d) {
    const cle = this._pbEtapePlanning(d);
    const prete = cle === 'termine' && (d.lv || d.commande);
    const frise = ['Arrivé', 'Atelier', 'Contrôle', 'Terminé', 'LV', 'Parti'];
    const rang = { demarrer: 0, atelier: 1, controle: 2, termine: 3 }[cle] + (prete ? 1 : 0);
    return `<section class="sx-section">
      <div class="sx-section-tete"><h2 class="sx-h2">Étape</h2>
        <button type="button" class="sx-btn sx-btn-second fm-btn-petit" onclick="App.prodEtape('${_otEsc(d.code)}')">Changer d’étape</button></div>
      <div class="sx-carte sx-carte-pad"><ol class="pb-frise">${frise.map((t, i) => `<li class="${i < rang ? 'pb-frise-fait' : i === rang ? 'pb-frise-ici' : ''}">${t}</li>`).join('')}</ol></div>
    </section>`;
  },

  _fmHtmlDepart(d, depart, peut) {
    const liv = typeof _livNorm === 'function' ? _livNorm(d.livraisonConsigne, d.livraisonPrevue) : null;
    const livTxt = liv && typeof _livTexte === 'function' ? _livTexte(liv) : (d.livraisonPrevue ? 'Livraison le ' + _fmtDateFR(d.livraisonPrevue) : '');
    const idx = (S.deps || []).indexOf(d);
    const lignes = [];
    if (d.lv) lignes.push(`<div class="fm-ligne"><dt>LV</dt><dd><b>n° ${_otEsc(d.lv)}</b>${this.lvpOuvrir ? ` <button type="button" class="fm-lien" onclick="App.lvpOuvrir('${_otEsc(d.lv)}')">Voir la LV</button>` : ''}</dd></div>`);
    if (d.commande) lignes.push(`<div class="fm-ligne"><dt>Ordre d’exp.</dt><dd>${_otEsc(d.commande)}</dd></div>`);
    if (depart) lignes.push(`<div class="fm-ligne"><dt>Parti le</dt><dd>${this._fmFr(depart)}</dd></div>`);
    if (livTxt || (!S.fm.parti && !d.lv && peut)) lignes.push(`<div class="fm-ligne"><dt>Livraison</dt><dd>${_otEsc(livTxt || 'pas de consigne')}${!S.fm.parti && !d.lv && peut && idx >= 0 && this.prodLivraison ? ` <button type="button" class="fm-lien" onclick="App.prodLivraison(false, ${idx})">${livTxt ? 'Modifier' : 'Indiquer'}</button>` : ''}</dd></div>`);
    if (!lignes.length) return '';
    return `<section class="sx-section"><h2 class="sx-h2">Départ</h2><div class="sx-carte sx-carte-pad"><dl class="fm-infos">${lignes.join('')}</dl></div></section>`;
  },

  _fmHtmlDocuments(d) {
    const lignes = [];
    // Fiche OT (si l'état des OT est en mémoire : Production l'a chargé)
    const f = this._pbFichesParCode && S.pb && S.pb.fiches ? this._pbFichesParCode()[S.fm.code] : null;
    const otExcel = !f && this._otExcelDe ? this._otExcelDe(S.fm.code) : '';
    const nomStatut = { brouillon: 'brouillon', a_valider: 'à valider', validee: 'validée', envoyee: 'envoyée à LOXAM' };
    if (f) lignes.push(`<div class="fm-ligne"><dt>OT</dt><dd><b>${_otEsc(f.numero_ot || 'sans n°')}</b> <span class="sx-aide">${_otEsc(nomStatut[f.statut] || f.statut || '')}</span>${this._otAutorise && this._otAutorise() ? ` <button type="button" class="fm-lien" onclick="App.prodOuvrirFiche(${Number(f.id)})">Ouvrir la fiche</button>` : ''}</dd></div>`);
    else if (otExcel) lignes.push(`<div class="fm-ligne"><dt>OT</dt><dd><b>${_otEsc(otExcel)}</b> <span class="sx-aide">matrice Excel</span></dd></div>`);
    // Commande de reconditionnement reçue (index des commandes, si chargé)
    const e = this._pbCdesIndex ? this._pbCdesIndex().parCode.get(S.fm.code) : null;
    ((e && e.cde) || []).forEach(c => lignes.push(`<div class="fm-ligne"><dt>Commande</dt><dd><b>${_otEsc(c.numero)}</b>${c.affaire ? ` <span class="sx-aide">aff. ${_otEsc(c.affaire)}</span>` : ''}${c.pdf && c.pdf.url ? ` <a class="fm-lien" href="${_otEsc(c.pdf.url)}" target="_blank" rel="noopener">PDF</a>` : ''}</dd></div>`));
    const F = S.fm;
    const fichiers = F.fichiers === 'chargement' ? '<p class="sx-aide">Lecture du dossier…</p>'
      : Array.isArray(F.fichiers) ? (F.fichiers.length ? `<ul class="fm-fichiers">${F.fichiers.map(x => `<li><a href="${_otEsc(x.url)}" target="_blank" rel="noopener">${_otEsc(x.name)}</a></li>`).join('')}</ul>` : '<p class="sx-aide">Dossier vide.</p>')
      : typeof F.fichiers === 'string' ? `<p class="sx-aide">${_otEsc(F.fichiers)}</p>` : '';
    return `<section class="sx-section"><h2 class="sx-h2">Documents</h2><div class="sx-carte sx-carte-pad">
      ${lignes.length ? `<dl class="fm-infos">${lignes.join('')}</dl>` : ''}
      <div class="fm-boutons">
        <button type="button" class="sx-btn sx-btn-second" onclick="App.prodDossier('${_otEsc(F.code)}', ${F.parti})">Ouvrir le dossier Drive</button>
        <button type="button" class="sx-btn sx-btn-discret" onclick="App.fmFichiers()">${Array.isArray(F.fichiers) ? 'Actualiser la liste' : 'Voir les fichiers'}</button>
      </div>${fichiers}
    </div></section>`;
  },

  // Liste du dossier à la demande (drive_link puis drive_files) : seuls appels au serveur de la fiche
  async fmFichiers() {
    const F = S.fm; if (!F) return;
    F.fichiers = 'chargement'; this._fmRendre();
    try {
      const r = await _fetchWithTimeout(`${S.apiUrl}?action=drive_link&code=${encodeURIComponent(F.code)}&source=${F.parti ? 'archive' : 'production'}`, {}, 30000);
      const l = await r.json();
      const id = l.status === 'ok' && (String(l.lienDrive || '').match(/\/folders\/([\w-]+)/) || [])[1];
      if (!id) throw new Error('aucun dossier Drive trouvé pour ce module');
      const r2 = await _fetchWithTimeout(`${S.apiUrl}?action=drive_files&folderId=${encodeURIComponent(id)}`, {}, 30000);
      const x = await r2.json();
      if (x.status !== 'ok') throw new Error(x.error || 'dossier illisible');
      F.fichiers = (x.files || []).sort((a, b) => (b.mimeType || '').includes('folder') - (a.mimeType || '').includes('folder') || String(a.name).localeCompare(String(b.name)));
    } catch (e) { F.fichiers = 'Dossier indisponible : ' + e.message; }
    if (S.fm === F) this._fmRendre();
  },

  _fmHtmlPhotos(d, depart) {
    const F = S.fm, log = (S.depPhotosLog || {})[F.code];
    const age = F.parti ? this._fmJours(depart) : null;
    const ouvert = !F.parti || (age != null && age <= FM_JOURS_APRES_DEPART);
    const n = F.photos.length, E = F.envoi, P = F.prep;
    const deja = log && log.count ? `${log.count} photo${log.count > 1 ? 's' : ''} enregistrée${log.count > 1 ? 's' : ''}${log.date ? ' · dernier envoi le ' + _fmtDateFR(log.date) : ''}` : 'Aucune photo de départ enregistrée';
    let corps;
    if (!ouvert) {
      corps = `<p class="sx-aide">Module parti ${age != null ? 'depuis ' + age + ' jours' : ''} : l’ajout se fait depuis l’écran « Photos de départ par lot » (3 mois).</p>
        <button type="button" class="sx-btn sx-btn-second sx-btn-plein" onclick="App.lotOuvrir()">Photos de départ par lot</button>`;
    } else {
      corps = `${n ? `<div class="fm-vignettes">${F.photos.map((p, i) => `<div class="fm-vignette"><img src="${p.url}" alt="">${P || (E && !E.erreur) ? '' : `<button type="button" aria-label="Retirer" onclick="App.fmRetirerPhoto(${i})">✕</button>`}</div>`).join('')}</div>` : ''}
        ${E ? `<div class="fm-progres"><div style="width:${Math.round(100 * E.faites / E.total)}%"></div></div><p class="sx-aide">${E.erreur ? '⚠ ' + _otEsc(E.erreur) : 'Envoi ' + E.faites + ' / ' + E.total + '…'}</p>` : ''}
        ${_fmHtmlPrep(P, F.refus)}
        <input type="file" id="fm-photo-input" accept="image/*" multiple hidden onchange="App.fmAjouterPhotos(this.files)">
        <div class="fm-boutons">
          <button type="button" class="sx-btn sx-btn-second" ${P || (E && !E.erreur) ? 'disabled' : ''} onclick="document.getElementById('fm-photo-input').click()">📷 Prendre ou choisir des photos</button>
          ${n ? `<button type="button" class="sx-btn sx-btn-principal" ${P || (E && !E.erreur) ? 'disabled' : ''} onclick="App.fmEnvoyer()">${E && E.erreur ? 'Réessayer' : 'Envoyer ' + n + ' photo' + (n > 1 ? 's' : '')}</button>` : ''}
        </div>
        ${F.parti ? `<p class="sx-aide">Module parti : ${FM_JOURS_APRES_DEPART - age > 0 ? 'encore ' + (FM_JOURS_APRES_DEPART - age) + ' jour' + (FM_JOURS_APRES_DEPART - age > 1 ? 's' : '') : 'dernier jour'} pour ajouter des photos ici.</p>` : ''}
        <p class="sx-aide">Beaucoup de photos pour plusieurs modules ? <button type="button" class="fm-lien" onclick="App.lotOuvrir()">Photos de départ par lot</button></p>`;
    }
    return `<section class="sx-section"><h2 class="sx-h2">Photos de départ</h2><div class="sx-carte sx-carte-pad">
      <p class="fm-deja ${log && log.count ? 'fm-deja-ok' : ''}">${deja}</p>${corps}</div></section>`;
  },

  // Photos réduites dès le choix, une à la fois : l'écran ne garde et n'affiche jamais les originaux (la tablette saturait
  // et l'envoi de plusieurs photos ne passait plus, v156 à v158 ; l'ancienne fiche faisait déjà ainsi).
  async fmAjouterPhotos(files) {
    const F = S.fm; if (!F || F.prep) return;
    const l = _fmImages(files);
    if (!l.length) return;
    F.envoi = null; F.refus = [];
    const P = F.prep = { n: 0, total: l.length };
    const rendre = () => { if (S.fm === F && S.view === 'prod-fiche') this._fmRendre(); };
    rendre();
    try {
      for (const f of l) {
        try { F.photos.push(await _fmPreparer(f)); } catch (e) { F.refus.push(e.message); }
        P.n++; rendre();
      }
    } finally { F.prep = null; rendre(); }
  },
  fmRetirerPhoto(i) {
    const F = S.fm; if (!F || F.prep || (F.envoi && !F.envoi.erreur)) return;
    const p = F.photos.splice(i, 1)[0];
    if (p) URL.revokeObjectURL(p.url);
    this._fmRendre();
  },

  async fmEnvoyer() {
    const F = S.fm; if (!F || F.prep || !F.photos.length) return;
    // E.base = photos déjà envoyées dans ce lot (reprise après coupure : la numérotation continue)
    const E = F.envoi = F.envoi && F.envoi.erreur ? Object.assign(F.envoi, { erreur: '', total: F.photos.length, faites: 0 }) : { total: F.photos.length, faites: 0, base: 0, lot: _fmLot() };
    this._fmRendre();
    try {
      await this._fmEnvoyerPhotos(F.code, F.photos.map(p => p.data), E.lot, E.base, k => { E.faites = k - E.base; if (S.fm === F) this._fmRendre(); });
      F.photos.forEach(p => URL.revokeObjectURL(p.url));
      const n = E.base + E.total;
      F.photos = []; F.envoi = null;
      this.toast('✓ ' + n + ' photo' + (n > 1 ? 's' : '') + ' de départ enregistrée' + (n > 1 ? 's' : '') + ' pour ' + F.code, 4000);
    } catch (e) {
      E.erreur = e.message + ' — ' + E.faites + ' / ' + E.total + ' envoyées, « Réessayer » continue';
      F.photos.splice(0, E.faites).forEach(p => URL.revokeObjectURL(p.url));
      E.base += E.faites;
    }
    if (S.fm === F) this._fmRendre();
  },

  // Envoi par paquets de FM_PAQUET photos déjà réduites (data URL), noms suivis côté serveur
  async _fmEnvoyerPhotos(code, datas, lot, rang0, progres) {
    const par = S.currentUser ? `${S.currentUser.prenom || ''} ${S.currentUser.nom || ''}`.trim() : '';
    for (let i = 0; i < datas.length; i += FM_PAQUET) {
      const photos = datas.slice(i, i + FM_PAQUET);
      const r = await _post(S.apiUrl, { action: 'departure_photo', code, photos, lot, debut: rang0 + i, saisie_par: par }, 120000);
      if (!r || r.status !== 'ok') throw new Error((r && r.error) || 'envoi refusé');
      if (r.photosCount < photos.length) throw new Error(r.photosCount + ' photo(s) enregistrée(s) sur ' + photos.length);
      S.depPhotosLog = S.depPhotosLog || {};
      if (r.logEntry) S.depPhotosLog[code] = r.logEntry;
      progres(rang0 + i + photos.length);
    }
  },

  _fmHtmlRetrait(d) {
    const h = this.prodHtmlRetrait(d);
    return h ? `<details class="fm-retrait"><summary>Retirer du Planning…</summary>${h}</details>` : '';
  },

  /* ═════════════ PHOTOS DE DÉPART PAR LOT ═════════════ */

  lotOuvrir() {
    S.lot = S.lot && (S.lot.photos.length || S.lot.prep) ? S.lot : { photos: [], debuts: {}, exclues: {}, envoi: null, retour: S.view === 'prod-lot' ? 'prod-bureau' : S.view };
    this.go('prod-lot');
    const attentes = [];
    if (!S.depsLoaded && !S.depsLoading && this._pbChargerProduction) attentes.push(this._pbChargerProduction());
    if (!S.archiveLoaded && this._pbChargerArchive) attentes.push(this._pbChargerArchive());
    if (!(S.lvp && S.lvp.liste) && this._lvpChargerListe) attentes.push(this._lvpChargerListe());
    attentes.push(this._fmChargerLog());
    if (attentes.length) Promise.allSettled(attentes).then(() => { if (S.view === 'prod-lot') this._lotRendre(); });
  },

  lotRetour() {
    const r = S.lot && S.lot.retour;
    this.go(r && r !== 'prod-lot' ? r : 'prod-bureau');
  },

  // Modules proposés : sur le parc avec LV / commande, terminés, au contrôle ou en atelier, partis depuis FM_JOURS_LOT jours (date de départ réelle si connue)
  _lotCandidats() {
    const vus = new Set(), l = [];
    (S.deps || []).forEach(d => {
      const c = String(d.code || '').toUpperCase();
      if (!c || vus.has(c)) return;
      const s = d.status || {};          // en cours ou terminés : le statut n'est pas toujours à jour au départ (Hugo, 10/12)
      if (!(d.lv || d.commande || s.termine || s.aControler || s.enCours)) return;
      vus.add(c); l.push({ d, code: c, parti: false, date: '' });
    });
    (S.archive || []).forEach(d => {
      const c = String(d.code || '').toUpperCase();
      if (!c || vus.has(c)) return;
      const dep = this._fmDepart(d), age = this._fmJours(dep);
      if (age == null || age > FM_JOURS_LOT) return;
      vus.add(c); l.push({ d, code: c, parti: true, date: dep });
    });
    return l.sort((a, b) => (a.parti - b.parti) || String(b.date).localeCompare(String(a.date)) || a.code.localeCompare(b.code));
  },

  // Groupes : chaque « début » (photo de plaque) ouvre un module jusqu'au début suivant ; photos avant le 1er début = non attribuées
  _lotGroupes() {
    const L = S.lot, g = [];
    let cour = null;
    L.photos.forEach((p, i) => {
      if (L.debuts[i]) { cour = { code: L.debuts[i], idx: [] }; g.push(cour); }
      if (cour && !L.exclues[i]) cour.idx.push(i);
    });
    return g;
  },

  _lotRendre() {
    const el = document.getElementById('prod-lot-root');
    if (!el || S.view !== 'prod-lot') return;
    const L = S.lot, E = L.envoi, P = L.prep;
    const groupes = this._lotGroupes(), nb = groupes.reduce((s, x) => s + x.idx.length, 0);
    const charge = S.depsLoaded && S.archiveLoaded;
    // couleur de groupe et code par photo
    const grp = {}; let k = -1;
    L.photos.forEach((p, i) => { if (L.debuts[i]) k++; grp[i] = k; });
    const libre = L.photos.length && !Object.keys(L.debuts).length;
    _sxGarderDefilement(el);
    el.innerHTML = `<div class="sx-ecran fm-ecran">
      ${this._otEntete({ retour: { texte: 'Retour', action: 'App.lotRetour()' }, titre: 'Photos de départ par lot',
        sousTitre: L.photos.length ? L.photos.length + ' photos · ' + groupes.length + ' module' + (groupes.length > 1 ? 's' : '') : 'tablette : photos prises à la suite' })}
      <main class="sx-contenu fm-contenu">
        <input type="file" id="lot-input" accept="image/*" multiple hidden onchange="App.lotAjouter(this.files)">
        ${_fmHtmlPrep(P, L.refus)}
        ${!L.photos.length ? `<div class="sx-carte sx-carte-pad lot-aide">
            <p><b>1.</b> Choisissez toutes les photos de la série dans la galerie.</p>
            <p><b>2.</b> Touchez la photo de la <b>plaque</b> de chaque module et choisissez son code : les photos suivantes lui sont attribuées jusqu’à la plaque suivante.</p>
            <p><b>3.</b> « Envoyer tout » : chaque photo va dans le dossier Départ de son module.</p>
            <button type="button" class="sx-btn sx-btn-principal sx-btn-plein" ${P ? 'disabled' : ''} onclick="document.getElementById('lot-input').click()">Choisir les photos</button>
            ${!charge ? '<p class="sx-aide">Chargement de la liste des modules…</p>' : ''}
          </div>` : `
          ${libre ? '<p class="lot-consigne">Touchez la photo de la première plaque.</p>' : ''}
          <div class="lot-grille">${L.photos.map((p, i) => {
            const g = grp[i], debut = L.debuts[i], ex = L.exclues[i], fait = E && E.faits && E.faits[i];
            return `<button type="button" class="lot-photo${g < 0 ? ' lot-libre' : ' lot-g' + (g % 6)}${debut ? ' lot-debut' : ''}${ex ? ' lot-exclue' : ''}${fait ? ' lot-fait' : ''}" ${P || (E && !E.erreur) ? 'disabled' : ''} onclick="App.lotPhoto(${i})">
              <img src="${p.url}" alt="" loading="lazy">${debut ? `<span class="lot-code">${_otEsc(debut)}</span>` : ''}${ex ? '<span class="lot-x">non envoyée</span>' : ''}${fait ? '<span class="lot-ok">✓</span>' : ''}</button>`;
          }).join('')}</div>
          ${groupes.length ? `<div class="sx-carte sx-carte-pad"><ul class="lot-resume">${groupes.map(x => {
            const ok = E && E.faits && x.idx.length && x.idx.every(i => E.faits[i]);
            return `<li><b>${_otEsc(x.code)}</b> · ${x.idx.length} photo${x.idx.length > 1 ? 's' : ''}${ok ? ' <span class="fm-deja-ok">✓ envoyé</span>' : ''}</li>`;
          }).join('')}</ul></div>` : ''}
          ${E ? `<div class="fm-progres"><div style="width:${Math.round(100 * E.n / Math.max(1, E.total))}%"></div></div><p class="sx-aide">${E.erreur ? '⚠ ' + _otEsc(E.erreur) : E.fini ? '✓ Terminé' : 'Envoi ' + E.n + ' / ' + E.total + '…'}</p>` : ''}
          <div class="fm-boutons lot-barre">
            <button type="button" class="sx-btn sx-btn-discret" ${P || (E && !E.erreur && !E.fini) ? 'disabled' : ''} onclick="App.lotVider()">${E && E.fini ? 'Nouvelle série' : 'Tout effacer'}</button>
            <button type="button" class="sx-btn sx-btn-second" ${P || E ? 'disabled' : ''} onclick="document.getElementById('lot-input').click()">+ Photos</button>
            ${!E || E.erreur ? `<button type="button" class="sx-btn sx-btn-principal" ${nb && !P ? '' : 'disabled'} onclick="App.lotEnvoyer()">${E && E.erreur ? 'Reprendre l’envoi' : 'Envoyer tout (' + nb + ')'}</button>` : ''}
          </div>`}
      </main>
    </div>`;
  },

  async lotAjouter(files) {
    const L = S.lot; if (!L || L.prep) return;
    const l = _fmImages(files);
    if (!l.length) return;
    L.refus = [];
    const P = L.prep = { n: 0, total: l.length }, nv = [];
    const rendre = () => { if (S.lot === L) this._lotRendre(); };
    rendre();
    for (const f of l) {                                   // réduites une à une (voir fmAjouterPhotos)
      try { nv.push(await _fmPreparer(f)); } catch (e) { L.refus.push(e.message); }
      P.n++; rendre();
    }
    L.prep = null;
    // Ordre de prise de vue : date du fichier (appareil photo), puis nom (IMG_…_0001)
    const toutes = L.photos.concat(nv);
    const ordre = toutes.map((p, i) => ({ p, i })).sort((a, b) => (a.p.t - b.p.t) || String(a.p.nom).localeCompare(String(b.p.nom), 'fr', { numeric: true }));
    const nouvelIdx = {}; ordre.forEach((x, j) => { nouvelIdx[x.i] = j; });
    const debuts = {}, exclues = {};
    Object.keys(L.debuts).forEach(i => { debuts[nouvelIdx[i]] = L.debuts[i]; });
    Object.keys(L.exclues).forEach(i => { if (L.exclues[i]) exclues[nouvelIdx[i]] = true; });
    L.photos = ordre.map(x => x.p); L.debuts = debuts; L.exclues = exclues;
    rendre();
  },

  lotVider() {
    const L = S.lot;
    if (L.photos.length && !(L.envoi && L.envoi.fini) && !confirm('Effacer les ' + L.photos.length + ' photos de cet écran ? (rien n’est supprimé de la tablette)')) return;
    L.photos.forEach(p => URL.revokeObjectURL(p.url));
    S.lot = { photos: [], debuts: {}, exclues: {}, envoi: null, retour: L.retour };
    this._lotRendre();
  },

  // Photo touchée : début d'un module (code), retirer le début, ou exclure / reprendre la photo
  lotPhoto(i) {
    const L = S.lot, p = L.photos[i];
    const cands = this._lotCandidats();
    const voile = document.createElement('div');
    voile.className = 'sx-voile';
    voile.innerHTML = `<div class="sx-fenetre lot-fen" role="dialog" aria-modal="true" aria-labelledby="lot-f-t">
      <img class="lot-fen-img" src="${p.data}" alt="">
      <h3 id="lot-f-t">${L.debuts[i] ? 'Plaque de ' + _otEsc(L.debuts[i]) : 'Cette photo est la plaque de…'}</h3>
      <input id="lot-q" class="sx-champ" type="search" autocomplete="off" placeholder="Code, n° de module, agence…">
      <div id="lot-liste" class="lot-liste" role="listbox"></div>
      <div class="sx-fenetre-boutons">
        ${L.debuts[i] ? '<button type="button" class="sx-btn sx-btn-discret" data-a="sans">Pas une plaque</button>' : ''}
        <button type="button" class="sx-btn sx-btn-discret" data-a="exclure">${L.exclues[i] ? 'Envoyer cette photo' : 'Ne pas envoyer'}</button>
        <button type="button" class="sx-btn sx-btn-second" data-a="fermer">Fermer</button>
      </div></div>`;
    document.body.appendChild(voile);
    const log = S.depPhotosLog || {};
    const liste = voile.querySelector('#lot-liste');
    const dessiner = q => {
      const t = String(q || '').trim().toUpperCase();
      const l = cands.filter(c => !t || [c.code, c.d.codeModule, c.d.chantier, c.d.module, c.d.lv].join(' ').toUpperCase().includes(t)).slice(0, 60);
      liste.innerHTML = l.length ? l.map(c => `<button type="button" class="lot-cand" data-code="${_otEsc(c.code)}">
          <b>${_otEsc(c.code)}</b> <span>${_otEsc([c.d.codeModule, c.d.module].filter(Boolean).join(' · '))}</span>
          <small>${c.parti ? 'parti ' + this._fmFr(c.date) : c.d.lv ? 'LV ' + _otEsc(c.d.lv) : 'sur le parc'}${c.d.chantier ? ' · ' + _otEsc(c.d.chantier) : ''}${log[c.code] && log[c.code].count ? ' · déjà ' + log[c.code].count + ' photo' + (log[c.code].count > 1 ? 's' : '') : ''}</small></button>`).join('')
        : `<p class="sx-aide">${S.depsLoaded && S.archiveLoaded ? 'Aucun module ne correspond.' : 'Chargement de la liste des modules…'}</p>`;
    };
    dessiner('');
    const champ = voile.querySelector('#lot-q');
    champ.addEventListener('input', () => dessiner(champ.value));
    const fermer = () => { voile.remove(); this._lotRendre(); };
    voile.addEventListener('click', e => {
      if (e.target === voile) return fermer();
      const c = e.target.closest('[data-code]');
      if (c) { L.debuts[i] = c.dataset.code; delete L.exclues[i]; return fermer(); }
      const a = e.target.closest('[data-a]');
      if (!a) return;
      if (a.dataset.a === 'sans') delete L.debuts[i];
      if (a.dataset.a === 'exclure') { if (L.exclues[i]) delete L.exclues[i]; else L.exclues[i] = true; }
      fermer();
    });
  },

  async lotEnvoyer() {
    const L = S.lot;
    const groupes = this._lotGroupes().filter(g => g.idx.length);
    if (!groupes.length) return;
    const E = L.envoi = L.envoi && L.envoi.erreur ? Object.assign(L.envoi, { erreur: '' }) : { faits: {}, n: 0, total: 0, lot: _fmLot(), rangs: {} };
    E.total = groupes.reduce((s, g) => s + g.idx.length, 0);
    E.n = groupes.reduce((s, g) => s + g.idx.filter(i => E.faits[i]).length, 0);
    this._lotRendre();
    try {
      for (const g of groupes) {
        const reste = g.idx.filter(i => !E.faits[i]);
        if (!reste.length) continue;
        const rang0 = E.rangs[g.code] || 0;
        await this._fmEnvoyerPhotos(g.code, reste.map(i => L.photos[i].data), E.lot, rang0, k => {
          const faites = k - rang0;
          reste.slice(0, faites).forEach(i => { E.faits[i] = true; });
          E.rangs[g.code] = k;
          E.n = groupes.reduce((s, x) => s + x.idx.filter(i => E.faits[i]).length, 0);
          if (S.lot === L) this._lotRendre();
        });
      }
      E.fini = true;
      this.toast('✓ ' + E.total + ' photos de départ enregistrées pour ' + groupes.length + ' module' + (groupes.length > 1 ? 's' : ''), 5000);
    } catch (e) {
      E.erreur = e.message + ' — ' + E.n + ' / ' + E.total + ' envoyées, « Reprendre l’envoi » continue où ça s’est arrêté';
    }
    if (S.lot === L) this._lotRendre();
  },
});

// Fichiers image choisis (copie : la liste du navigateur se vide avec le champ)
function _fmImages(files) {
  return [...(files || [])].filter(f => /^image\//.test(f.type) || /\.(jpe?g|png|heic|webp)$/i.test(f.name));
}

// Photo prête à envoyer : image réduite (data) + petite vignette (url), l'original n'est pas gardé
async function _fmPreparer(f) {
  const data = await _compress(f, 1200, 0.82);
  let vignette = null;
  try { vignette = await (await fetch(await _compress(await (await fetch(data)).blob(), 320, 0.7))).blob(); } catch (e) { /* format non affichable */ }
  return { data, url: vignette ? URL.createObjectURL(vignette) : data, t: f.lastModified || 0, nom: f.name || '' };
}

function _fmHtmlPrep(P, refus) {
  return (P ? `<div class="fm-progres"><div style="width:${Math.round(100 * P.n / P.total)}%"></div></div><p class="sx-aide">Préparation des photos ${P.n} / ${P.total}…</p>` : '')
    + (refus && refus.length ? `<p class="sx-aide">⚠ ${refus.length} photo${refus.length > 1 ? 's' : ''} non ajoutée${refus.length > 1 ? 's' : ''} : ${_otEsc(refus.join(' ; '))}</p>` : '');
}

// Identifiant d'envoi « AAAAMMJJ_HHmmss » (noms des photos côté serveur)
function _fmLot() {
  const d = new Date(), p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}
