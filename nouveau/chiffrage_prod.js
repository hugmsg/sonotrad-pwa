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

  // Colonne OT : boutons du chiffrage pour l'étape « À chiffrer » ; ailleurs, l'OT habituel (+ alerte si besoin)
  _cpHtmlOt(l, otHabituel) {
    const ch = l.chiffrage;
    if (!ch || !ch.attente) return otHabituel;
    const code = _otEsc(l.code), dv = ch.devis, peut = this._chfAutorise(), admin = this._otAdmin();
    const b = (txt, action, classe, titre) => `<button type="button" class="pb-ot ${classe}" onclick="${action}" title="${_otEsc(titre)}">${txt}</button>`;
    const ignorer = peut ? b('Ignorer…', `App.otPasDOt('${code}')`, 'cp-btn cp-btn-discret', 'Pas de travaux : ferraillage, vente, départ sans travaux…') : '';
    let html;
    if (dv && dv.statut === 'envoye') {
      html = `<span class="cp-etat">Devis envoyé${dv.envoye_le ? ' le ' + this._cpDate(dv.envoye_le) : ''}</span>`
        + (admin ? b('Accepté', `App.cpStatut('${code}', 'commande')`, 'cp-btn cp-btn-ok', 'LOXAM accepte le devis : le matériel passe en « À démarrer »')
                 + b('Refusé', `App.cpStatut('${code}', 'refuse')`, 'cp-btn cp-btn-non', 'LOXAM refuse le devis') : '')
        + (peut && !admin ? b('Voir le devis', `App.cpChiffrer('${code}')`, 'cp-btn cp-btn-discret', 'Ouvrir le devis') : '');
    } else if (dv && dv.statut === 'brouillon') {
      html = (peut ? b('Reprendre le devis', `App.cpChiffrer('${code}')`, 'cp-btn cp-btn-principal', 'Continuer le devis en cours') : '')
        + ignorer + '<span class="cp-note">brouillon</span>';
    } else if (dv && dv.statut === 'refuse') {
      html = `<span class="cp-etat cp-etat-non">Refusé${dv.statut_le ? ' le ' + this._cpDate(dv.statut_le) : ''}</span>`
        + (peut ? b('Nouveau devis', `App.cpChiffrer('${code}')`, 'cp-btn cp-btn-principal', 'Refaire un devis pour ce matériel') : '') + ignorer;
    } else {
      html = peut ? b('Chiffrer', `App.cpChiffrer('${code}')`, 'cp-btn cp-btn-principal', 'Faire le devis du matériel') + ignorer
                  : '<span class="cp-etat">À chiffrer</span>';
    }
    // Travaux commencés au Planning sans devis accepté : on signale, on ne bloque pas
    if (l.sansDevisAccepte) html = '<span class="cp-alerte" title="Les travaux ont commencé au Planning alors que le devis n’est pas accepté">sans devis accepté</span>' + html + (l.fiche ? otHabituel : '');
    return `<span class="cp-ot">${html}</span>`;
  },

  // Colonne Documents : le dernier devis (PDF pour les admins)
  _cpHtmlDoc(l, admin) {
    const dv = l.chiffrage && l.chiffrage.devis;
    if (!dv) return '';
    const num = dv.numero + (dv.indice ? '-' + dv.indice : '');
    const etat = { brouillon: ' · brouillon', envoye: '', commande: ' · accepté', refuse: ' · refusé' }[dv.statut] || '';
    const classe = 'pb-doc cp-doc cp-doc-' + _otEsc(dv.statut);
    const titre = 'Devis ' + num + etat + (dv.motif && dv.statut === 'refuse' ? ' (' + dv.motif + ')' : '');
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

  // Barre de sélection : « Mettre à chiffrer » (ou « Retirer du chiffrage » si toute la sélection est à chiffrer)
  _cpHtmlActionSel() {
    if (!this._pbPeutEtape() || !Array.isArray(S.pb.fiches)) return '';
    const lignes = this._pbLignes().filter(l => S.pb.sel.has(l.code) && !l.parti);
    if (!lignes.length) return '';
    const tous = lignes.every(l => l.chiffrage && l.chiffrage.marque);
    return tous
      ? '<button type="button" class="pb-action" onclick="App.cpSelRetirer()">Retirer du chiffrage</button>'
      : '<button type="button" class="pb-action cp-action" onclick="App.cpSelMarquer()">Mettre à chiffrer</button>';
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
