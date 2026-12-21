/* ═══════════════════════════════════════════════════════════════════════════
   Chiffrage dans Production (2026-12-18, demande de Hugo) — étape « À chiffrer » avant « À démarrer ».

   Un matériel « estampillé » (table chiffrage_a_faire : case de l'arrivée, ou « Mettre à chiffrer » dans la
   sélection) est à l'étape « À chiffrer » tant que son devis n'est pas commandé (Accepté) et qu'il n'est pas
   « Pas d'OT » (Ignorer). Le Planning n'est pas touché : production.js remplace seulement « À démarrer ».
   Colonne OT : Chiffrer / Reprendre le devis / Accepté · Refusé / Nouveau devis, + Ignorer… ; le devis va dans
   la colonne Documents et son montant dans Montant (admins). L'éditeur est celui de chiffrage.js (retour ici).
   Données : ot_liste renvoie a_chiffrer et devis (dernier devis non annulé par matériel), voir _cpMaj.
   À charger après production.js et chiffrage.js.
   ═══════════════════════════════════════════════════════════════════════════ */

Object.assign(App, {

  _cpMaj(d) {
    S.pb.aChiffrer = new Map((d.a_chiffrer || []).map(x => [String(x.code_planning || '').toUpperCase(), x]));
    S.pb.devisChf = new Map((d.devis || []).map(x => [String(x.code_planning || '').toUpperCase(), x]));
  },

  // Devis enregistré / changé dans l'éditeur (chiffrage.js, _chfMaj) : même résumé que le serveur
  _cpDevisMaj(d) {
    if (!S.pb || !S.pb.devisChf || !d) return;
    const c = String(d.code_planning || '').toUpperCase();
    if (d.statut === 'annule') { S.pb.devisChf.delete(c); return; }
    const x = S.pb.devisChf.get(c);
    if (x && Number(x.id) > Number(d.id)) return;
    S.pb.devisChf.set(c, { id: d.id, numero: d.numero, indice: d.indice || '', code_planning: c, modele: d.modele, statut: d.statut,
      envoye_le: d.envoye_le, statut_le: d.statut_le, motif: d.motif || '', total_ht: d.total_ht, pdf: d.pdf && d.pdf.url ? { url: d.pdf.url } : null });
  },

  // État du chiffrage d'un matériel, ou null s'il n'est ni estampillé ni chiffré
  _cpEtat(code, d) {
    const c = String(code || '').toUpperCase();
    const marque = (S.pb.aChiffrer && S.pb.aChiffrer.get(c)) || null;
    const devis = (S.pb.devisChf && S.pb.devisChf.get(c)) || null;
    if (!marque && !devis) return null;
    const ignore = this._otSansOtDe ? this._otSansOtDe(c, d) : null;
    const accepte = !!devis && devis.statut === 'commande';
    return { marque, devis, ignore, accepte, attente: !!marque && !ignore && !accepte };
  },

  _cpDate(iso) {
    const d = iso ? new Date(iso) : null;
    return d && !isNaN(d) ? d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' }) : '';
  },

  // Colonne OT : boutons du chiffrage pour l'étape « À chiffrer », sur une seule ligne (dates et état : au survol
  // du devis dans la colonne Documents) ; ailleurs, l'OT habituel (+ alerte si besoin)
  _cpHtmlOt(l, otHabituel) {
    const ch = l.chiffrage;
    if (!ch || !ch.attente) return otHabituel;
    const code = _otEsc(l.code), dv = ch.devis, peut = this._chfAutorise(), admin = this._otAdmin();
    const b = (txt, action, classe, titre) => `<button type="button" class="pb-ot cp-btn ${classe}" onclick="${action}" title="${_otEsc(titre)}">${txt}</button>`;
    // Ignorer = la petite croix « Pas d'OT » habituelle (ferraillage, vente, départ sans travaux…)
    const ignorer = peut ? `<button type="button" class="pb-sans-btn" onclick="App.otPasDOt('${code}')" title="Ignorer : pas de travaux (ferraillage, vente, départ sans travaux…)" aria-label="Ignorer ${code}"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>` : '';
    let html;
    if (dv && dv.statut === 'envoye') {
      html = admin ? b('Accepté', `App.cpStatut('${code}', 'commande')`, 'cp-btn-ok', 'Devis ' + this._cpNum(dv) + ' accepté par LOXAM : le matériel passe en « À démarrer »')
                   + b('Refusé', `App.cpStatut('${code}', 'refuse')`, 'cp-btn-non', 'Devis ' + this._cpNum(dv) + ' refusé par LOXAM')
                   : '<span class="cp-etat">Devis envoyé</span>';
    } else if (dv && dv.statut === 'brouillon' && admin && dv.pdf) {
      // PDF fait : envoi direct à LOXAM (aperçu, destinataires modifiables), sans repasser par l'éditeur (2026-12-21)
      html = b('Envoyer', `App.cpEnvoyer('${code}')`, 'cp-btn-principal', 'Envoyer le devis ' + this._cpNum(dv) + ' à LOXAM (aperçu du mail avant l’envoi)')
           + b('Reprendre', `App.cpChiffrer('${code}')`, 'cp-btn-discret', 'Modifier le devis en brouillon ' + this._cpNum(dv)) + ignorer;
    } else if (dv && dv.statut === 'brouillon') {
      html = (peut ? b('Reprendre', `App.cpChiffrer('${code}')`, 'cp-btn-principal', 'Continuer le devis en brouillon ' + this._cpNum(dv)) : '<span class="cp-etat">Devis en cours</span>') + ignorer;
    } else if (dv && dv.statut === 'refuse') {
      html = (peut ? b('Nouveau devis', `App.cpChiffrer('${code}')`, 'cp-btn-principal', 'Le devis ' + this._cpNum(dv) + ' a été refusé : en refaire un') : '<span class="cp-etat cp-etat-non">Refusé</span>') + ignorer;
    } else {
      html = peut ? b('Chiffrer', `App.cpChiffrer('${code}')`, 'cp-btn-principal', 'Faire le devis du matériel') + ignorer
                  : '<span class="cp-etat">À chiffrer</span>';
    }
    // Travaux commencés au Planning sans devis accepté : on signale, on ne bloque pas
    if (l.sansDevisAccepte) html = '<span class="cp-alerte" title="Les travaux ont commencé au Planning alors que le devis n’est pas accepté">sans accord</span>' + html + (l.fiche ? otHabituel : '');
    return `<span class="cp-ot">${html}</span>`;
  },

  _cpNum(dv) { return dv.numero + (dv.indice ? '-' + dv.indice : ''); },

  // Colonne Documents : le dernier devis (PDF pour les admins) ; dates d'envoi / de réponse au survol
  _cpHtmlDoc(l, admin) {
    const dv = l.chiffrage && l.chiffrage.devis;
    if (!dv) return '';
    const num = this._cpNum(dv);
    const etat = { brouillon: ' · brouillon', envoye: '', commande: ' · accepté', refuse: ' · refusé' }[dv.statut] || '';
    const jour = iso => { const d = iso ? new Date(iso) : null; return d && !isNaN(d) ? d.toLocaleDateString('fr-FR') : ''; };
    const titre = 'Devis ' + num + ' · ' + ({ brouillon: 'brouillon, pas encore envoyé', envoye: 'envoyé', commande: 'accepté', refuse: 'refusé' }[dv.statut] || dv.statut)
      + (dv.envoye_le ? ' — envoyé le ' + jour(dv.envoye_le) : '')
      + ((dv.statut === 'commande' || dv.statut === 'refuse') && dv.statut_le ? ' — ' + (dv.statut === 'commande' ? 'accepté' : 'refusé') + ' le ' + jour(dv.statut_le) : '')
      + (dv.motif && dv.statut === 'refuse' ? ' (' + dv.motif.trim() + ')' : '');
    const classe = 'pb-doc cp-doc cp-doc-' + _otEsc(dv.statut);
    return admin && dv.pdf && dv.pdf.url
      ? `<a class="${classe}" href="${_otEsc(dv.pdf.url)}" target="_blank" rel="noopener" title="${_otEsc(titre)}">${_otEsc(num + etat)}</a>`
      : `<span class="${classe}" title="${_otEsc(titre)}">${_otEsc(num + etat)}</span>`;
  },

  // Colonne Montant (admins, sans fiche OT) : montant du devis, barré s'il est refusé
  _cpHtmlMontant(l, admin) {
    const dv = l.chiffrage && l.chiffrage.devis;
    if (!admin || !dv || dv.total_ht === undefined || dv.total_ht === null) return '';
    if (!l.chiffrage.attente && !l.chiffrage.accepte) return '';
    return `<span class="${dv.statut === 'refuse' ? 'cp-barre' : dv.statut === 'brouillon' ? 'pb-gris2' : ''}" title="Montant du devis ${_otEsc(dv.numero)}">${_otEuros(dv.total_ht)}</span>`;
  },

  // Colonne Montant, fiche OT d'un module / container accepté sur devis (2026-12-21) : vert = montant du devis,
  // orange = montant modifié (devis, raison, qui, quand au survol)
  _cpHtmlMontantFiche(f) {
    const md = f.montant_devis, fo = md && md.force;
    if (!md) return '';
    const jour = iso => { const d = iso ? new Date(iso) : null; return d && !isNaN(d) ? d.toLocaleDateString('fr-FR') : ''; };
    const titre = fo ? 'Montant modifié : devis ' + md.numero + ' accepté à ' + _otEuros(md.total_ht) + ' → ' + _otEuros(fo.montant)
                       + ' par ' + (fo.par || '?') + ' le ' + jour(fo.le) + ' : « ' + (fo.raison || '') + ' »'
                     : 'Montant du devis ' + md.numero + ' accepté par LOXAM';
    return `<span class="cp-mt ${fo ? 'cp-mt-modifie' : 'cp-mt-devis'}" title="${_otEsc(titre)}">${_otEuros(f.total_ht)}</span>`;
  },

  /* ─ Actions ─ */

  // Ouvre l'éditeur de chiffrage.js (devis en cours, sinon nouveau) ; « Retour » ramène ici
  async cpChiffrer(code) {
    if (!this._chfAutorise()) return;
    const C = this._chfEtat();
    if (!C.devis || !C.materiels || !C.tarifs) { this.toast('⏳ Chargement du chiffrage…', 20000); await this._chfCharger(true); }
    if (!(C.materiels || []).some(x => x.code === code)) return this.toast('Matériel introuvable dans les Arrivées : ' + code, 6000);
    C.retour = 'prod-bureau';
    this.chfChiffrer(code);
  },

  // Accepté / Refusé : dialogues de chiffrage.js (chfStatut) ; le devis doit être dans sa liste
  async cpStatut(code, statut) {
    if (!this._otAdmin()) return;
    const C = this._chfEtat();
    if (!C.devis) { this.toast('⏳ Chargement des devis…', 20000); await this._chfCharger(true); }
    const dv = this._chfDevisDe(code);
    if (!dv || dv.statut !== 'envoye') return this.toast('Devis envoyé introuvable pour ' + code + ' — Actualiser', 6000);
    await this.chfStatut(dv.id, statut);
    if (S.view === 'prod-bureau') this._pbRendre();
  },

  // Envoi du devis (brouillon avec PDF) depuis la colonne OT : même aperçu / envoi que l'éditeur (chfEnvoyer)
  async cpEnvoyer(code) {
    if (!this._otAdmin()) return;
    const C = this._chfEtat();
    if (!C.devis) { this.toast('⏳ Chargement des devis…', 20000); await this._chfCharger(true); }
    const dv = this._chfDevisDe(code);
    if (!dv || dv.statut !== 'brouillon' || !dv.pdf) return this.toast('Devis avec PDF introuvable pour ' + code + ' — Actualiser', 6000);
    await this.chfEnvoyer([Number(dv.id)]);
    if (S.view === 'prod-bureau') this._pbRendre();
  },

  // Barre de sélection : « Mettre à chiffrer » et / ou « Retirer du chiffrage », selon les lignes cochées
  // (même règles que cpSelMarquer / cpSelRetirer) ; rendu par _pbBoutonSel de production.js (2026-12-21)
  _cpHtmlActionSel(lignes, bouton) {
    if (!this._pbPeutEtape() || !Array.isArray(S.pb.fiches)) return '';
    const marques = lignes.filter(l => l.chiffrage && l.chiffrage.marque);
    const aMarquer = lignes.filter(l => !l.parti && !(l.chiffrage && l.chiffrage.marque) && !l.fiche && !l.sansOt);
    return (marques.length ? bouton(marques.length, 'App.cpSelRetirer()', '', 'Retirer du chiffrage', '') : '')
      + bouton(aMarquer.length, 'App.cpSelMarquer()', 'cp-action', 'Mettre à chiffrer',
               'partis, déjà à chiffrer, avec fiche OT ou Pas d’OT');
  },

  async cpSelMarquer() {
    const lignes = this._pbLignes().filter(l => S.pb.sel.has(l.code) && !l.parti);
    const ok = lignes.filter(l => !(l.chiffrage && l.chiffrage.marque) && !l.fiche && !l.sansOt);
    const ecartes = lignes.length - ok.length;
    if (!ok.length) return this.toast('Rien à mettre à chiffrer : déjà à chiffrer, fiche OT ou Pas d’OT', 5000);
    const conf = await this._otConfirmer({ titre: 'Mettre ' + ok.length + ' matériel' + (ok.length > 1 ? 's' : '') + ' à chiffrer ?',
      texte: ok.map(l => l.code).join(', ') + (ecartes ? ' — ' + ecartes + ' écarté' + (ecartes > 1 ? 's' : '') + ' (déjà à chiffrer, fiche OT ou Pas d’OT)' : '')
        + '. Ils passent à l’étape « À chiffrer » tant que le devis n’est pas accepté.', ok: 'Mettre à chiffrer' });
    if (!conf) return;
    try {
      const r = await this._otPost({ action: 'chf_a_chiffrer', lignes: ok.map(l => ({ code: l.code, modele: this._otTypeDuModele(l.d.module || '') })) }, 60000);
      this._cpMaj({ a_chiffrer: r.a_chiffrer, devis: [...(S.pb.devisChf || new Map()).values()] });
      ok.forEach(l => S.pb.sel.delete(l.code));
      this.toast('✓ ' + ok.length + ' matériel' + (ok.length > 1 ? 's' : '') + ' à chiffrer', 3500);
    } catch (e) { this.toast('Impossible : ' + e.message, 6000); }
    this._pbRendre();
  },

  async cpSelRetirer() {
    const lignes = this._pbLignes().filter(l => S.pb.sel.has(l.code) && l.chiffrage && l.chiffrage.marque);
    if (!lignes.length) return;
    const conf = await this._otConfirmer({ titre: 'Retirer ' + lignes.length + ' matériel' + (lignes.length > 1 ? 's' : '') + ' du chiffrage ?',
      texte: lignes.map(l => l.code).join(', ') + '. Ils reviennent à leur étape du Planning ; un devis déjà fait reste dans la colonne Documents.', ok: 'Retirer' });
    if (!conf) return;
    try {
      const r = await this._otPost({ action: 'chf_a_chiffrer', retirer: lignes.map(l => l.code) }, 60000);
      this._cpMaj({ a_chiffrer: r.a_chiffrer, devis: [...(S.pb.devisChf || new Map()).values()] });
      lignes.forEach(l => S.pb.sel.delete(l.code));
      this.toast('✓ Retiré du chiffrage', 3000);
    } catch (e) { this.toast('Impossible : ' + e.message, 6000); }
    this._pbRendre();
  },
});
