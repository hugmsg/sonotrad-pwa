/* ═══════════════════════════════════════════════════════════════════════════
   LOXAM › Commandes — écran unique (2026-12-04, demande de Hugo : « un seul endroit, ne pas louper d'étape »)

   Remplace l'ancien centre de tri (recues.js, vue cmd-recues) : TOUTES les commandes LOXAM, par ÉTAPE et non par type.
     À trier   : PDF relevés dans Outlook (« Commandes reçues »), Voir / Importer / Ne nous concerne pas / Imprimer.
                 L'import (lecture, OCR, contrôle, Vérifier / corriger, Enregistrer) est celui de commandes.js et
                 expeditions.js, affiché ICI (_cdeRendre / _expRendre redirigés quand cet écran est ouvert).
     En cours  : commandes enregistrées qui ont encore une étape — colonne « Reste à faire » :
                   reconditionnement → (fiche OT à valider) → exporter dans EBP ;
                   validation (comparée à un devis DEV-…) → ouvrir la fiche OT Établi → la valider → exporter dans EBP ;
                   expédition → créer la LV → départ.
     À revoir  : en cours avec un problème (écart de prix, sans OT, agence ou affaire manquante / anormale, matériel
                 introuvable) + trous des suites de n° d'affaire + devis commandés sans commande rattachée.
     Terminées : recond. exporté dans EBP ; établi exporté ET fiche validée ; expédition : tous les matériels partis.
     Annulées.
   Droits : admins (tout) ; activité LOXAM : expéditions seulement (cde_* et chf_* sont réservés aux admins).
   Imprimer : un seul PDF avec les bons d'origine des lignes cochées, dans l'ordre affiché (cmd_pdf / rec_pdf + pdf-lib).
   Validé par Hugo le 2026-12-07 : anciennes entrées retirées (onglets Reconditionnement › Commandes et
   Production › Expéditions, qui renvoient ici) et bouton manuel « Commandé » du Chiffrage retiré.
   ═══════════════════════════════════════════════════════════════════════════ */

const CMD_ONGLETS = [['trier', 'À trier'], ['cours', 'En cours'], ['revoir', 'À revoir'], ['terminees', 'Terminées'], ['annulees', 'Annulées']];
// Type de COMMANDE (2026-12-04, Hugo) : reconditionnement (OT), validation d'un chiffrage (devis DEV-…), expédition.
// Le type de MATÉRIEL (module, container, établi…) est une autre colonne : un établi peut aussi avoir un ordre d'expédition.
const CMD_GENRES = [['', 'Tous'], ['recond', 'Reconditionnement'], ['valid', 'Validation'], ['exp', 'Expédition']];
const CMD_GENRE_NOM = { recond: 'Recond.', valid: 'Validation', exp: 'Expédition' };
const CMD_GENRE_AIDE = { recond: 'Commande de reconditionnement (comparée à l’OT)', valid: 'Commande qui valide un chiffrage (devis DEV-…)', exp: 'Ordre d’expédition' };
const CMD_MATERIEL_NOM = { module: 'Module', container: 'Container', etabli: 'Établi' };

// Les écrans d'import existants se dessinent ici quand LOXAM › Commandes est ouvert
(function () {
  const cdeRendre = App._cdeRendre, expRendre = App._expRendre;
  App._cdeRendre = function () { return S.view === 'cmd-recues' ? this._cmdRendre() : cdeRendre.call(this); };
  App._expRendre = function () { return S.view === 'cmd-recues' ? this._cmdRendre() : expRendre.call(this); };
})();

Object.assign(App, {

  _cmdPeutCde() { return this._otAdmin(); },
  _cmdPeut() { return this._otAdmin() || this._expPeut(); },

  _cmdEtat() {
    S.cmd = S.cmd || {};
    const C = S.cmd;
    if (!C.onglet) C.onglet = 'trier';
    if (C.genre === undefined) C.genre = '';
    if (C.q === undefined) C.q = '';
    if (!(C.sel instanceof Set)) C.sel = new Set();     // À trier : id des PDF reçus
    if (!(C.selL instanceof Set)) C.selL = new Set();   // listes : clés « cde-12 », « exp-4 »
    C.pdfs = C.pdfs || {};
    return C;
  },

  cmdOuvrir() {
    if (!this._cmdPeut()) { this.toast('⛔ Réservé aux administrateurs et à l’activité LOXAM'); return; }
    this._cmdEtat();
    this.go('cmd-recues');
  },

  /* ─ Données ─ */

  async _cmdCharger(force = false) {
    const C = this._cmdEtat();
    if (C.chargement) return;
    C.chargement = true;
    this._cmdRendre();
    const att = [this._recCharger(true), this._bcbEnsureAgencies()];
    const E = this._expEtat();
    if (force || !E.liste) att.push(this._otGet({ action: 'exp_liste' }, 60000).then(d => { E.liste = d.expeditions || []; })
      .catch(e => { E.liste = E.liste || []; this.toast('Expéditions indisponibles : ' + e.message, 5000); }));
    if (this._cmdPeutCde()) {
      S.cde = S.cde || { liste: null, chargement: false, filtre: 'aexporter', q: '', sel: new Set(), imp: null };
      if (force || !S.cde.liste) att.push(this._otGet({ action: 'cde_liste' }, 60000).then(d => { S.cde.liste = d.commandes || []; })
        .catch(e => { S.cde.liste = S.cde.liste || []; this.toast('Commandes indisponibles : ' + e.message, 5000); }));
      S.pb = S.pb || { etapes: [], filtre: '', type: '', q: '', replies: {}, fiches: null, fichesChargement: false };
      if ((force || !S.pb.fiches) && !S.pb.fichesChargement) att.push(this._pbChargerFiches());
      const CH = this._chfEtat();
      if (force || !CH.devis) att.push(this._otGet({ action: 'chf_liste' }, 60000).then(d => { CH.devis = d.devis || []; }).catch(() => {}));
    }
    if (force || (!S.depsLoaded && !S.depsLoading)) att.push(this._pbChargerProduction());
    if (!S.archiveLoaded) att.push(this._pbChargerArchive());
    await Promise.allSettled(att);
    C.chargement = false;
    this._cmdRendre();
    const l = this._cmdRecues();
    if (l.length) this._recPrecharger(l.slice(0, 12));
  },

  // PDF reçus visibles : tous pour les admins, sinon ceux du circuit expédition
  _cmdRecues() {
    const l = (S.rec && S.rec.liste) || [];
    return this._cmdPeutCde() ? l : l.filter(r => (CMD_CIRCUIT[r.type] || 'exp') === 'exp');
  },

  /* ─ Une ligne par commande enregistrée : étape suivante et problèmes ─ */

  _cmdLignes() {
    const suites = this._cmdPeutCde() && S.cde && S.cde.liste ? this._cdeSuites() : { anomalies: [], doublons: [] };
    const pbAffaire = {};
    suites.anomalies.forEach(a => { pbAffaire[a.cde] = 'N° d’affaire « ' + a.texte + ' » : ' + a.pourquoi; });
    suites.doublons.forEach(d => d.cdes.forEach(n => { pbAffaire[n] = 'N° d’affaire ' + d.affaire + ' en double (cdes ' + d.cdes.join(', ') + ')'; }));
    const l = [];
    if (this._cmdPeutCde()) ((S.cde && S.cde.liste) || []).forEach(c => l.push(this._cmdLigneCde(c, pbAffaire)));
    ((S.exp && S.exp.liste) || []).forEach(x => l.push(this._cmdLigneExp(x)));
    return l;
  },

  _cmdFiche(code, etabli) {
    const c = _cdeNorm(code);
    if (!c) return null;
    return ((S.pb && S.pb.fiches) || []).filter(f => _cdeNorm(f.code_planning) === c && f.statut !== 'annulee'
      && (etabli ? f.modele === 'etabli' : f.modele !== 'etabli'))
      .sort((a, b) => b.id - a.id)[0] || null;
  },

  _cmdLigneCde(c, pbAffaire) {
    const etabli = /^DEV-/i.test(String(c.ot_numero || ''));
    const r = { cle: 'cde-' + c.id, genre: etabli ? 'valid' : 'recond', o: c, id: c.id, numero: c.numero, recu: c.cree_le,
      annulee: c.statut === 'annulee', revoir: [], reste: '', acts: [] };
    if (r.annulee) return r;
    const v = String(c.verif_prix || '');
    if (v && v !== 'OK') r.revoir.push(v === 'SANS OT' ? 'Aucun OT trouvé pour comparer le prix'
      : v === 'CODE NON TROUVE' ? 'Matériel introuvable au Planning' : 'Écart de prix : ' + v.replace(/^ECART\s*/, ''));
    if (!c.client) r.revoir.push('Agence manquante');
    else if (this._cdeAgences().length && !this._cdeAgAnnuaire(c.client)) r.revoir.push('Agence ' + c.client + ' inconnue de l’annuaire');
    // N° d'affaire : reconditionnement seulement (les commandes de validation n'en ont pas, 2026-12-04)
    if (!etabli) {
      if (!c.affaire) r.revoir.push('N° d’affaire manquant');
      else if (pbAffaire[c.numero]) r.revoir.push(pbAffaire[c.numero]);
    }
    const f = this._cmdFiche(c.code_planning, etabli);
    const ficheOk = f && (f.statut === 'validee' || f.statut === 'envoyee');
    if (etabli && !f) {
      r.reste = 'Ouvrir la fiche OT Établi';
      const dv = this._cmdDevis(c.ot_numero);
      if (dv) r.acts.push(`<button type="button" class="ch-act ch-act-bleu" onclick="App.cmdFicheEtabli(${Number(dv.id)})">Fiche OT</button>`);
    } else if (f && !ficheOk) {
      r.reste = 'Valider la fiche OT' + (f.numero_ot ? ' ' + f.numero_ot : '');
      r.acts.push(`<button type="button" class="ch-act ch-act-bleu" onclick="App.cmdOuvrirFiche(${Number(f.id)})">Fiche OT</button>`);
    }
    if (!c.ebp_le) r.reste = r.reste ? r.reste + ', puis exporter dans EBP' : 'Exporter dans EBP';
    r.terminee = !!c.ebp_le && (!etabli || ficheOk);
    return r;
  },

  // Type de matériel d'un code Planning : fiche OT (le plus sûr), sinon devis de chiffrage, sinon modèle du Planning
  _cmdMateriel(code) {
    const c = _cdeNorm(code);
    if (!c) return '';
    const f = ((S.pb && S.pb.fiches) || []).filter(x => _cdeNorm(x.code_planning) === c && x.statut !== 'annulee').sort((a, b) => b.id - a.id)[0];
    if (f && f.modele) return f.modele;
    if (((S.chf && S.chf.devis) || []).some(d => _cdeNorm(d.code_planning) === c && d.statut !== 'annule')) return 'etabli';
    const m = this._cdeModuleParCode(code);
    return m && m.d.module ? this._otTypeDuModele(m.d.module) : '';
  },

  _cmdHtmlMateriels(codes) {
    const t = [...new Set(codes.map(c => this._cmdMateriel(c)).filter(Boolean))];
    return t.length ? t.map(x => `<span class="ch-statut cmd-mat-${x}">${CMD_MATERIEL_NOM[x] || _otEsc(x)}</span>`).join(' ') : '<span class="sx-aide">?</span>';
  },

  _cmdDevis(numero) {
    const n = String(numero || '').replace(/-[A-Z]$/, '');   // DEV-2026-004-B → DEV-2026-004
    return ((S.chf && S.chf.devis) || []).find(d => d.numero === n) || null;
  },

  _cmdLigneExp(x) {
    const r = { cle: 'exp-' + x.id, genre: 'exp', o: x, id: x.id, numero: x.numero, recu: x.cree_le,
      annulee: x.statut === 'annulee', revoir: [], reste: '', acts: [] };
    const mods = (x.modules || []).map(mo => ({ mo, m: this._expModule(mo) }));
    r.mods = mods;
    if (r.annulee) return r;
    if (!x.agence) r.revoir.push('Agence manquante');
    else if (this._cdeAgences().length && !this._cdeAgAnnuaire(x.agence)) r.revoir.push('Agence ' + x.agence + ' inconnue de l’annuaire');
    const absents = mods.filter(z => !z.m).map(z => z.mo.ref);
    if (absents.length) r.revoir.push('Introuvable au Planning : ' + absents.join(', '));
    const sansLv = this._expLvAFaire(x).length;
    const enAttente = mods.filter(z => z.m && !z.m.parti);
    if (sansLv) {
      r.reste = 'Créer la LV' + (mods.length > 1 ? ' (' + sansLv + ' matériel' + (sansLv > 1 ? 's' : '') + ')' : '');
      r.acts.push(`<button type="button" class="ch-act ch-act-bleu" onclick="App.expCreerLv(${Number(x.id)})">Créer la LV</button>`);
    } else if (enAttente.length) {
      const lvs = [...new Set(enAttente.map(z => z.m.d.lv).filter(Boolean))];
      r.reste = 'Départ à marquer' + (lvs.length ? ' (LV ' + lvs.join(', ') + ')' : '');
    }
    r.terminee = mods.length > 0 && mods.every(z => z.m && z.m.parti);
    return r;
  },

  _cmdFiltrer(l) {
    const C = this._cmdEtat();
    const o = C.onglet;
    l = l.filter(r => o === 'annulees' ? r.annulee : !r.annulee && (o === 'terminees' ? r.terminee
      : o === 'revoir' ? !r.terminee && r.revoir.length : !r.terminee));
    if (C.genre) l = l.filter(r => r.genre === C.genre);
    const q = C.q.trim().toLowerCase();
    if (q) l = l.filter(r => {
      const o2 = r.o;
      const v = [o2.numero, o2.affaire, o2.bt, o2.code_planning, o2.ref_module, o2.client, o2.agence, o2.destination, o2.ot_numero]
        .concat((o2.modules || []).flatMap(m => [m.ref, m.code]));
      return v.some(x => String(x || '').toLowerCase().includes(q));
    });
    return l.sort((a, b) => String(b.recu || '').localeCompare(String(a.recu || '')) || b.id - a.id);
  },

  /* ─ Écran ─ */

  _cmdRendre() {
    const el = document.getElementById('cmd-recues-root');
    if (!el || S.view !== 'cmd-recues') return;
    const C = this._cmdEtat();
    // Fiches OT à relire (un import vient d'ouvrir une fiche établi, retour d'une fiche…)
    if (this._cmdPeutCde() && S.pb && !S.pb.fiches && !S.pb.fichesChargement && !C.chargement) {
      this._pbChargerFiches().then(() => { if (S.view === 'cmd-recues') this._cmdRendre(); });
    }
    const cdeImp = this._cmdPeutCde() && S.cde && S.cde.imp, expImp = S.exp && S.exp.imp;
    const recues = this._cmdRecues();
    C.sel = new Set([...C.sel].filter(id => recues.some(r => r.id === id)));
    const lignes = this._cmdLignes();
    const charge = S.rec && S.rec.liste && S.exp && S.exp.liste && (!this._cmdPeutCde() || (S.cde && S.cde.liste));
    const n = {
      trier: recues.length,
      cours: lignes.filter(r => !r.annulee && !r.terminee).length,
      revoir: lignes.filter(r => !r.annulee && !r.terminee && r.revoir.length).length,
      terminees: lignes.filter(r => !r.annulee && r.terminee).length,
      annulees: lignes.filter(r => r.annulee).length,
    };
    const importEnCours = cdeImp || expImp;
    const sous = importEnCours ? 'import en cours' : !charge ? 'chargement…'
      : n.trier + ' à trier · ' + n.cours + ' en cours' + (n.revoir ? ' · ' + n.revoir + ' à revoir' : '');
    _sxGarderDefilement(el);
    el.innerHTML = `<div class="sx-ecran pb-ecran">
      ${this._otEntete({ retour: { texte: 'LOXAM', action: "App.go('loxam-menu')" }, titre: 'Commandes', sousTitre: sous, large: true })}
      <div class="pb-barre"><div class="pb-barre-in">${importEnCours ? this._cmdHtmlBarreImport() : this._cmdHtmlBarre(n)}</div></div>
      <main class="pb-contenu" id="cmd-corps">${importEnCours ? this._cmdHtmlImport() : C.onglet === 'trier' ? this._cmdHtmlTrier() : this._cmdHtmlListe(lignes)}</main>
      <div class="pb-actions" id="cmd-actions" hidden></div>
    </div>`;
    this._cmdMajActions();
  },

  _cmdHtmlBarre(n) {
    const C = this._cmdEtat();
    const onglet = ([cle, nom]) => `<button type="button" class="pb-onglet${cle === 'revoir' && n.revoir ? ' cmd-onglet-revoir' : ''}" aria-pressed="${C.onglet === cle}" onclick="App.cmdOnglet('${cle}')">${nom}${n[cle] != null ? ' <b>' + n[cle] + '</b>' : ''}</button>`;
    const genres = this._cmdPeutCde() ? CMD_GENRES : CMD_GENRES.filter(([g]) => !g || g === 'exp');
    const cde = this._cmdPeutCde();
    return `<div class="pb-ligne">
        <div class="pb-defile cmd-onglets" role="group" aria-label="Étape">${CMD_ONGLETS.map(onglet).join('')}</div>
        <span class="cd-espace"></span>
        <button type="button" class="pb-bouton" onclick="App.cmdRelever()" title="Lance la relève Outlook sur le PC de Hugo (lien sonotrad-releve://)">Relever les mails</button>
        <button type="button" class="pb-bouton" onclick="App._cmdCharger(true)">Actualiser</button>
      </div>
      <div class="pb-ligne">
        ${C.onglet === 'trier' ? `
          ${cde ? `<label class="pb-bouton cd-importer" title="Bons de commande de reconditionnement ou d’établi, hors relève Outlook">Importer des bons (PDF)…
            <input type="file" accept="application/pdf,.pdf" multiple hidden onchange="App.cmdImporterFichiers(this.files,'cde');this.value=''"></label>` : ''}
          <label class="pb-bouton cd-importer" title="Ordres d’expédition, hors relève Outlook">Importer des ordres d’expédition (PDF)…
            <input type="file" accept="application/pdf,.pdf" multiple hidden onchange="App.cmdImporterFichiers(this.files,'exp');this.value=''"></label>`
        : `<div class="pb-defile" role="group" aria-label="Type">${genres.map(([g, nom]) =>
            `<button type="button" class="pb-onglet" aria-pressed="${C.genre === g}" onclick="App.cmdGenre('${g}')">${nom}</button>`).join('')}</div>
          <div class="sx-recherche pb-recherche">${_OT_SVG_LOUPE}
            <label for="cmd-q" class="sx-sr">Rechercher</label>
            <input id="cmd-q" type="search" placeholder="N° de commande, affaire, BT, code, n° de parc, agence…" value="${_otEsc(C.q)}" oninput="App.cmdRecherche(this.value)">
          </div>`}
      </div>`;
  },

  // Import (lecture + contrôle) : celui de commandes.js / expeditions.js, ici
  _cmdHtmlBarreImport() {
    const cdeImp = this._cmdPeutCde() && S.cde && S.cde.imp;
    return cdeImp ? this._cdeHtmlBarreImport() : this._expHtmlBarreImport();
  },
  _cmdHtmlImport() {
    const cdeImp = this._cmdPeutCde() && S.cde && S.cde.imp, expImp = S.exp && S.exp.imp;
    if (cdeImp) {
      const exps = (cdeImp.items || []).filter(it => it.d && it.d.expedition);
      return (exps.length && cdeImp.etat !== 'lecture' ? `<div class="sx-bandeau sx-bandeau-attention cmd-bascule">
          ${exps.length} bon${exps.length > 1 ? 's' : ''} lu${exps.length > 1 ? 's' : ''} ${exps.length > 1 ? 'sont des ordres' : 'est un ordre'} d’expédition (fournisseur MESNAGER TRANSPORTS).
          <button type="button" class="sx-btn sx-btn-second" onclick="App.cmdVersExpedition()">Les importer comme ordres d’expédition</button></div>` : '')
        + this._cdeHtmlImport()
        + (expImp ? '<p class="sx-aide">Un import d’ordres d’expédition attend la fin de celui-ci.</p>' : '');
    }
    return this._expHtmlImport();
  },

  // Bons reconnus comme ordres d'expédition pendant un import de commandes : relus par le circuit expédition
  async cmdVersExpedition() {
    const imp = S.cde && S.cde.imp;
    if (!imp) return;
    const exps = imp.items.filter(it => it.d && it.d.expedition);
    const fichiers = [...new Set(exps.map(it => it.fichier))];
    // Un PDF qui contient aussi des bons de reconditionnement reste dans les deux imports
    const recues = (imp.recues || []).filter(r => fichiers.includes(r.nom));
    const octets = [];
    for (const nom of fichiers) {
      const r = recues.find(x => x.nom === nom);
      try {
        const o = r ? await this._recPdfOctets(r.id) : null;
        if (o) octets.push(new File([o], nom, { type: 'application/pdf' }));
      } catch (e) { this.toast(nom + ' : ' + e.message, 6000); }
    }
    if (!octets.length) return this.toast('PDF d’origine introuvable : importez-le avec « Importer des ordres d’expédition »', 6000);
    imp.items = imp.items.filter(it => !exps.includes(it));
    imp.recues = (imp.recues || []).filter(r => !recues.includes(r) || imp.items.some(it => it.fichier === r.nom));
    if (!imp.items.length) S.cde.imp = null;
    await this.expImporter(octets, recues);
  },

  _cmdHtmlTrier() {
    const R = this._recEtat(), C = this._cmdEtat();
    if (!R.liste) return '<div class="sx-chargement">Lecture du dossier « Commandes reçues »…</div>';
    const l = this._cmdRecues().slice().sort((a, b) => String(b.recu || '').localeCompare(String(a.recu || '')));
    if (!l.length) return '<div class="sx-carte"><div class="sx-vide">Rien à trier : aucune commande reçue en attente. « Relever les mails » pour aller voir dans Outlook.</div></div>';
    const cde = this._cmdPeutCde();
    return `<p class="sx-aide cmd-aide">PDF des mails « CDE » de LOXAM relevés dans Outlook. « Importer » lit le bon et le contrôle (OT, devis, Planning) avant de l’enregistrer ; « Ne nous concerne pas » le range dans « Traités » sans rien enregistrer.</p>
      <div class="sx-carte cd-tableau-cadre"><table class="cd-tableau">
      <thead><tr><th class="cd-case"><input type="checkbox" aria-label="Tout sélectionner" ${l.every(r => C.sel.has(r.id)) ? 'checked' : ''} onclick="App.cmdSelTout(this.checked)"></th>
        <th>Reçu</th><th>Objet du mail</th><th>Type</th><th class="cd-fin"></th></tr></thead><tbody>
      ${l.map(r => {
        const id = _otEsc(r.id);
        const circuit = CMD_CIRCUIT[r.type] || 'exp';
        const imp = r.type === 'AUTRE' && cde
          ? `<button type="button" class="ch-act ch-act-bleu" onclick="App.cmdImporter(['${id}'],'cde')">Importer en recond.</button><button type="button" class="ch-act ch-act-bleu" onclick="App.cmdImporter(['${id}'],'exp')">en expédition</button>`
          : circuit === 'cde' && !cde ? '' : `<button type="button" class="ch-act ch-act-bleu" onclick="App.cmdImporter(['${id}'])">Importer</button>`;
        return `<tr>
          <td class="cd-case"><input type="checkbox" ${C.sel.has(r.id) ? 'checked' : ''} aria-label="${_otEsc(r.objet)}" onclick="App.cmdSel('${id}', this.checked)"></td>
          <td class="rec-date">${_otEsc(_recDate(r.recu))}</td>
          <td>${_otEsc(r.objet)}<div class="sx-aide">${_otEsc(r.piece)}</div>
            ${r.type === 'ENLEV' ? '<div class="cd-al-info">Enlèvement : pas un ordre d’expédition</div>' : ''}
            ${/ANNUL/i.test(r.objet) ? '<div class="cd-al-attention">Annule et remplace : à l’import, la commande déjà enregistrée est signalée</div>' : ''}</td>
          <td><span class="ch-statut cmd-type-${_otEsc(r.type)}">${_otEsc(REC_NOMS[r.type] || r.type)}</span></td>
          <td class="cd-fin"><div class="ch-acts">
            <button type="button" class="ch-act" onclick="App.cmdVoir('${id}')">Voir</button>${imp}
            <button type="button" class="ch-act ch-act-discret" onclick="App.cmdEcarter(['${id}'])" title="Ranger dans « Traités » sans rien enregistrer">Ne nous concerne pas</button>
          </div></td>
        </tr>`;
      }).join('')}</tbody></table></div>`;
  },

  _cmdHtmlListe(toutes) {
    const C = this._cmdEtat();
    const charge = S.exp && S.exp.liste && (!this._cmdPeutCde() || (S.cde && S.cde.liste));
    if (!charge) return '<div class="sx-chargement">Chargement des commandes…</div>';
    const l = this._cmdFiltrer(toutes);
    C.selL = new Set([...C.selL].filter(k => l.some(r => r.cle === k)));
    let entete = '';
    if (C.onglet === 'revoir') {
      const sansCde = ((S.chf && S.chf.devis) || []).filter(d => d.statut === 'commande' && !d.commande_ref);
      entete = (this._cmdPeutCde() && S.cde && S.cde.liste ? this._cdeHtmlTrous() : '')
        + (sansCde.length ? `<div class="cd-trous"><p><b>Devis commandé${sansCde.length > 1 ? 's' : ''} sans commande rattachée :</b> ${sansCde.map(d =>
          _otEsc(d.numero + ' (' + (d.code_planning || '?') + ')')).join(', ')} — importer la commande LOXAM correspondante.</p></div>` : '');
    }
    const vide = { cours: 'Rien en cours : toutes les commandes enregistrées sont terminées.', revoir: 'Rien à revoir.',
      terminees: 'Aucune commande terminée.', annulees: 'Aucune commande annulée.' }[C.onglet];
    if (!l.length) return entete + `<div class="sx-carte"><div class="sx-vide">${vide}</div></div>`;
    const tout = l.every(r => C.selL.has(r.cle));
    return entete + `<div class="sx-carte cd-tableau-cadre"><table class="cd-tableau cmd-tableau">
      <thead><tr><th class="cd-case"><input type="checkbox" aria-label="Tout sélectionner" ${tout ? 'checked' : ''} onclick="App.cmdSelToutL(this.checked)"></th>
        <th>Type</th><th>Matériel</th><th>N° commande</th><th>Code</th><th>Agence</th><th class="cd-num">Montant HT</th><th>Comparé à</th><th>${C.onglet === 'terminees' ? 'Fait' : C.onglet === 'annulees' ? 'Motif' : 'Reste à faire'}</th><th class="cd-fin"></th></tr></thead><tbody>
      ${l.map(r => this._cmdHtmlLigne(r)).join('')}</tbody></table></div>`;
  },

  // Code agence en gras, nom de l'agence d'après l'annuaire (sinon la destination lue sur le bon)
  _cmdHtmlAgence(code, destination) {
    const ag = code ? this._cdeAgAnnuaire(code) : null;
    const sous = ag ? ag.nom : destination;
    return `<b>${_otEsc(code || '?')}</b>${sous ? `<div class="sx-aide">${_otEsc(sous)}</div>` : ''}`;
  },

  _cmdHtmlLigne(r) {
    const C = this._cmdEtat(), o = r.o;
    const pdf = o.pdf && o.pdf.url ? `<a class="pb-doc" href="${_otEsc(o.pdf.url)}" target="_blank" rel="noopener">PDF</a>` : '';
    let materiel, agence, montant, compare, sousNum, gerer;
    if (r.genre === 'exp') {
      materiel = (r.mods || []).map(({ mo, m }) => `<div><b>${_otEsc((m && m.d.code) || mo.code || '?')}</b> <span class="sx-aide">${_otEsc(mo.ref)} · ${_otEsc(this._expEtapeTexte(m))}</span></div>`).join('') || '—';
      agence = this._cmdHtmlAgence(o.agence, o.destination);
      montant = '—';
      compare = o.a_partir_du ? `<span class="sx-aide">à partir du ${_otEsc(_cdeEbpDate(o.a_partir_du))}</span>` : '—';
      sousNum = [_cdeEbpDate(o.date_commande), o.bt ? 'BT ' + o.bt : ''].filter(Boolean).join(' · ');
      gerer = `<button type="button" class="cd-lien" onclick="App.expModifier(${Number(o.id)})">Modifier…</button> <button type="button" class="cd-lien" onclick="App.expAnnuler(${Number(o.id)})">Annuler…</button>`;
    } else {
      const m = this._cdeModuleParCode(o.code_planning);
      materiel = `<b>${_otEsc(o.code_planning || '—')}</b> <span class="sx-aide">${_otEsc(o.ref_module || '')}${m ? ' · ' + (m.parti ? 'parti' : 'sur parc') : ''}</span>`;
      agence = this._cmdHtmlAgence(o.client, o.destination);
      montant = _cdeEuros(o.total_ht);
      compare = `${this._cdeHtmlVerif(o.verif_prix)}${o.ot_numero ? `<div class="sx-aide">${/^DEV-/.test(o.ot_numero) ? 'Devis' : 'OT'} ${_otEsc(o.ot_numero)}</div>` : ''}`;
      sousNum = [_cdeEbpDate(o.date_commande), o.affaire].filter(Boolean).join(' · ');
      gerer = `<button type="button" class="cd-lien" onclick="App.cdeModifier(${Number(o.id)})">Modifier…</button> <button type="button" class="cd-lien" onclick="App.cdeAnnuler(${Number(o.id)})">Annuler…</button>`;
    }
    let etat;
    if (r.annulee) etat = `<span class="sx-aide">${_otEsc(o.motif_annulation || 'annulée')}</span>`;
    else if (r.terminee) etat = r.genre === 'exp' ? '<span class="cd-ok">✓ Parti</span>'
      : `<span class="cd-ok">✓ Exportée dans EBP</span><div class="sx-aide">le ${new Date(o.ebp_le).toLocaleDateString('fr-FR')}</div>`;
    else etat = (r.reste ? `<div class="cmd-reste">${_otEsc(r.reste)}</div>` : '')
      + r.revoir.map(t => `<div class="cd-al-attention">${_otEsc(t)}</div>`).join('')
      + (r.acts.length ? `<div class="ch-acts">${r.acts.join('')}</div>` : '');
    return `<tr class="${r.annulee ? 'cd-annulee' : ''}">
      <td class="cd-case"><input type="checkbox" ${C.selL.has(r.cle) ? 'checked' : ''} aria-label="Sélectionner ${_otEsc(r.numero)}" onclick="App.cmdSelL('${r.cle}', this.checked)"></td>
      <td><span class="ch-statut cmd-genre-${r.genre}" title="${CMD_GENRE_AIDE[r.genre]}">${CMD_GENRE_NOM[r.genre]}</span></td>
      <td>${this._cmdHtmlMateriels(r.genre === 'exp' ? (r.mods || []).map(({ mo, m }) => (m && m.d.code) || mo.code) : [o.code_planning])}</td>
      <td><b>${_otEsc(r.numero)}</b>${o.source === 'ocr' ? ' <span class="cd-badge">OCR</span>' : ''}${sousNum ? `<div class="sx-aide">${_otEsc(sousNum)}</div>` : ''}</td>
      <td>${materiel}</td>
      <td>${agence}</td>
      <td class="cd-num">${montant}</td>
      <td>${compare}</td>
      <td class="cmd-etat">${etat}</td>
      <td class="cd-fin">${pdf}${r.annulee ? '' : ' ' + gerer}</td>
    </tr>`;
  },

  /* ─ Navigation, filtres, sélection ─ */

  cmdOnglet(o) { const C = this._cmdEtat(); C.onglet = o; C.selL = new Set(); this._cmdRendre(); },
  cmdGenre(g) { const C = this._cmdEtat(); C.genre = g; C.selL = new Set(); this._cmdRendre(); },
  cmdType(t) { this.cmdGenre(t); },
  cmdRecherche(v) {
    this._cmdEtat().q = v;
    const corps = document.getElementById('cmd-corps');
    if (corps) corps.innerHTML = this._cmdHtmlListe(this._cmdLignes());
    this._cmdMajActions();
  },
  cmdSel(id, on) {
    const C = this._cmdEtat();
    if (on) C.sel.add(id); else C.sel.delete(id);
    this._cmdMajActions();
  },
  cmdSelTout(on) { const C = this._cmdEtat(); C.sel = new Set(on ? this._cmdRecues().map(r => r.id) : []); this._cmdRendre(); },
  cmdSelL(cle, on) {
    const C = this._cmdEtat();
    if (on) C.selL.add(cle); else C.selL.delete(cle);
    this._cmdMajActions();
  },
  cmdSelToutL(on) {
    const C = this._cmdEtat();
    C.selL = new Set(on ? this._cmdFiltrer(this._cmdLignes()).map(r => r.cle) : []);
    this._cmdRendre();
  },

  _cmdMajActions() {
    const bar = document.getElementById('cmd-actions');
    if (!bar) return;
    const C = this._cmdEtat();
    const imp = (this._cmdPeutCde() && S.cde && S.cde.imp) || (S.exp && S.exp.imp);
    if (imp) { bar.hidden = true; return; }
    let html = '';
    if (C.onglet === 'trier' && C.sel.size) {
      const sel = this._cmdRecues().filter(r => C.sel.has(r.id));
      const circuits = new Set(sel.map(r => CMD_CIRCUIT[r.type] || 'exp'));
      const n = sel.length;
      html = `<div class="pb-actions-in">
        <b>${n} PDF sélectionné${n > 1 ? 's' : ''}</b>
        <button type="button" class="pb-action pb-action-etape" ${circuits.size > 1 ? 'disabled title="Reconditionnement et expéditions mélangés : importer par type"' : ''} onclick="App.cmdImporter([...S.cmd.sel])">Importer</button>
        <button type="button" class="pb-action" onclick="App.cmdImprimer()">Imprimer</button>
        <button type="button" class="pb-action" onclick="App.cmdEcarter([...S.cmd.sel])">Ne nous concerne pas</button>
        <button type="button" class="pb-action pb-action-discret" onclick="App.cmdSelTout(false)">Tout désélectionner</button>
      </div>`;
    } else if (C.onglet !== 'trier' && C.selL.size) {
      const n = C.selL.size;
      const nCde = [...C.selL].filter(k => k.startsWith('cde-')).length;
      html = `<div class="pb-actions-in">
        <b>${n} commande${n > 1 ? 's' : ''} sélectionnée${n > 1 ? 's' : ''}</b>
        <button type="button" class="pb-action pb-action-etape" onclick="App.cmdImprimer()">Imprimer</button>
        ${nCde && this._cmdPeutCde() ? `<button type="button" class="pb-action" onclick="App.cmdEbp()">Fichier d’import EBP${nCde < n ? ' (' + nCde + ')' : ''}…</button>` : ''}
        <button type="button" class="pb-action pb-action-discret" onclick="App.cmdSelToutL(false)">Tout désélectionner</button>
      </div>`;
    }
    bar.hidden = !html;
    bar.innerHTML = html;
  },

  /* ─ Actions ─ */

  // Import d'un PDF reçu : on reste ici, l'écran d'import s'affiche à la place de la liste
  async cmdImporter(ids, circuit = null) {
    const sel = this._cmdRecues().filter(r => ids.includes(r.id));
    if (!sel.length) return;
    const c = circuit || CMD_CIRCUIT[sel[0].type] || 'exp';
    if (!circuit && sel.some(r => (CMD_CIRCUIT[r.type] || 'exp') !== c)) return this.toast('Reconditionnement et expéditions mélangés : importer par type');
    if (c === 'cde' && !this._cmdPeutCde()) return this.toast('⛔ Commandes de reconditionnement : réservé aux administrateurs');
    this._cmdEtat().sel = new Set();
    this._cmdEtat().onglet = 'trier';
    if (c === 'cde') S.cde = S.cde || { liste: null, chargement: false, filtre: 'aexporter', q: '', sel: new Set(), imp: null };
    await this._recImporter(c === 'cde' ? 'cde' : 'exp', sel);
  },
  async cmdImporterFichiers(fichiers, circuit) {
    this._cmdEtat().onglet = 'trier';
    if (circuit === 'cde') {
      if (!this._cmdPeutCde()) return;
      S.cde = S.cde || { liste: null, chargement: false, filtre: 'aexporter', q: '', sel: new Set(), imp: null };
      await this.cdeImporter(fichiers);
    } else await this.expImporter(fichiers);
  },

  async cmdEcarter(ids) {
    const sel = this._cmdRecues().filter(r => ids.includes(r.id));
    if (!sel.length) return;
    const ok = await this._otConfirmer({ titre: 'Ne nous concerne pas ?',
      texte: sel.length + ' PDF ' + (sel.length > 1 ? 'seront rangés' : 'sera rangé') + ' dans « Traités » sans rien enregistrer (ils restent sur le Drive).', ok: 'Ranger' });
    if (!ok) return;
    const n = await this._recClasser(sel.map(r => r.id));
    if (n) this.toast('✓ ' + n + ' PDF rangé' + (n > 1 ? 's' : '') + ' dans « Traités »', 3000);
    this._cmdEtat().sel = new Set();
    this._cmdRendre();
  },

  // Fichier EBP des commandes cochées (même fenêtre que Reconditionnement › Commandes)
  async cmdEbp() {
    const C = this._cmdEtat();
    const ids = [...C.selL].filter(k => k.startsWith('cde-')).map(k => Number(k.slice(4)));
    if (!ids.length) return;
    S.cde.sel = new Set(ids);
    await this.cdeExporter();
  },

  async cmdOuvrirFiche(id) {
    if (S.pb) S.pb.fiches = null;   // statut relu au retour
    await this.otOuvrirFiche(id);
    if (S.ot) S.ot.retourFiche = 'cmd-recues';
  },
  async cmdFicheEtabli(devisId) {
    await this.chfFicheOt(devisId);
    if (S.ot) S.ot.retourFiche = 'cmd-recues';
    if (S.pb) S.pb.fiches = null;   // fiche ouverte : statut relu au retour
  },

  /* ─ Imprimer : les bons d'origine des lignes cochées, en un seul PDF, dans l'ordre affiché ─ */

  async cmdImprimer() {
    const C = this._cmdEtat();
    let morceaux;   // [{ nom, charger: () => base64 }]
    if (C.onglet === 'trier') {
      morceaux = this._cmdRecues().slice().sort((a, b) => String(b.recu || '').localeCompare(String(a.recu || '')))
        .filter(r => C.sel.has(r.id)).map(r => ({ nom: r.objet, charger: () => this._recPdfB64(r.id) }));
    } else {
      morceaux = this._cmdFiltrer(this._cmdLignes()).filter(r => C.selL.has(r.cle)).map(r => ({
        nom: CMD_GENRE_NOM[r.genre] + ' ' + r.numero,
        charger: () => C.pdfs[r.cle] || (C.pdfs[r.cle] = this._otPost({ action: 'cmd_pdf', type: r.genre === 'exp' ? 'exp' : 'cde', id: r.id }, 90000)
          .then(x => x.pdf).catch(e => { delete C.pdfs[r.cle]; throw e; })),
      }));
    }
    if (!morceaux.length) return;
    // Onglet ouvert tout de suite (sinon bloqué comme fenêtre surgissante après l'attente)
    const fen = window.open('', '_blank');
    if (fen) fen.document.write('<p style="font:16px sans-serif;padding:24px">Préparation du PDF à imprimer…</p>');
    const manquants = [];
    try {
      await this._cdeLibs();
      const doc = await window.PDFLib.PDFDocument.create();
      // Téléchargements en parallèle (6 à la fois : un appel Apps Script prend plusieurs secondes),
      // assemblage ensuite dans l'ordre affiché.
      const res = new Array(morceaux.length);
      let suivant = 0, finis = 0;
      const ouvrier = async () => {
        while (suivant < morceaux.length) {
          const i = suivant++;
          try { res[i] = { ok: await morceaux[i].charger() }; } catch (e) { res[i] = { err: e }; }
          this.toast('⏳ PDF ' + (++finis) + ' / ' + morceaux.length + '…', 60000);
        }
      };
      await Promise.all(Array.from({ length: Math.min(6, morceaux.length) }, ouvrier));
      for (let i = 0; i < morceaux.length; i++) {
        try {
          if (res[i].err) throw res[i].err;
          const src = await window.PDFLib.PDFDocument.load(_cdeOctets(res[i].ok), { ignoreEncryption: true });
          (await doc.copyPages(src, src.getPageIndices())).forEach(p => doc.addPage(p));
        } catch (e) { manquants.push(morceaux[i].nom + ' (' + e.message + ')'); }
      }
      if (!doc.getPageCount()) throw new Error('aucun PDF disponible');
      const url = URL.createObjectURL(new Blob([await doc.save()], { type: 'application/pdf' }));
      if (fen && !fen.closed) fen.location.href = url; else window.open(url, '_blank');
      setTimeout(() => URL.revokeObjectURL(url), 300000);
      this.toast('✓ ' + (morceaux.length - manquants.length) + ' bon' + (morceaux.length - manquants.length > 1 ? 's' : '') + ' dans l’onglet ouvert : Ctrl+P pour imprimer'
        + (manquants.length ? ' — sans : ' + manquants.join(' ; ') : ''), manquants.length ? 10000 : 5000);
    } catch (e) {
      if (fen && !fen.closed) fen.close();
      this.toast('Impression impossible : ' + e.message, 7000);
    }
  },
});
