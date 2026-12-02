/* ═══════════════════════════════════════════════════════════════════════════
   Fiche d'opérations ÉTABLI (2026-12-02, circuit décidé par Hugo le 01/12)
   Fiche ot_fiches.modele = 'etabli', rattachée à son devis (chiffrages, ot_fiches.chiffrage_id) : ses lignes SONT
   celles du devis, figées. L'atelier confirme chacune « Fait » ou « Non réalisé » (une ligne non réalisée reste comptée),
   ajoute au besoin des lignes « pour information » (libellé ; montant fixé par un administrateur, hors total).
   Montant de l'OT = montant chiffré (total du devis). Pas de sortie de stock. Documents : format OT actuel (masterfile).
   Enregistrement : action ot_etabli (S.ot.etabli = {faits: {lettre: bool}, ajouts: [{libelle, montant}]}).
   La fiche s'ouvre à l'enregistrement de la commande LOXAM (masterfile), depuis Chiffrage (« Fiche OT ») ou par la 🔧.
   ═══════════════════════════════════════════════════════════════════════════ */

Object.assign(App, {

  _otEtabliCharger(fiche) {
    const e = fiche.etabli || {};
    S.ot.etabli = { faits: Object.assign({}, e.faits || {}), ajouts: (e.ajouts || []).map(a => ({ libelle: a.libelle || '', montant: a.montant ?? null })) };
  },

  _otEtabliLignes() { return ((S.ot.fiche && S.ot.fiche.devis) || {}).lignes || []; },
  _otEtabliReste() { return this._otEtabliLignes().filter(l => typeof S.ot.etabli.faits[l.lettre] !== 'boolean').length; },

  _otRendreEtabli() {
    const el = document.getElementById('ot-fiche-root');
    const f = S.ot.fiche;
    if (!el || !f) return;
    if (!S.ot.etabli) this._otEtabliCharger(f);
    const E = S.ot.etabli, dv = f.devis;
    const modif = this._otModifiable(), admin = this._otAdmin();
    const dis = modif ? '' : 'disabled';
    const lignes = this._otEtabliLignes();
    const reste = this._otEtabliReste();
    const nonFaits = lignes.filter(l => E.faits[l.lettre] === false).length;
    const quoi = l => l.mo && l.pc ? 'main d’œuvre + pièces' : l.mo ? (Number(l.prix_piece) > 0 || l.prix_piece === undefined ? 'main d’œuvre seule' : 'main d’œuvre') : 'pièces seules';

    el.innerHTML = `<div class="sx-ecran sx-ot sx-ot-${_otEsc(f.statut)}">
      ${this._otEntete({ retour: { texte: 'Fiches', action: 'App.otQuitterFiche()' }, titre: 'Fiche établi', large: true,
          sousTitre: ['Établi', f.numero_module, this._otDestination(f), f.code_planning].filter(Boolean).join(' · '), etat: S.ot.etat,
          bandeau: this._otBandeauStatut(f) })}
      <main class="sx-contenu sx-large sx-ct-page">
        <div class="sx-ct-col">
          ${!dv ? `<div class="sx-bandeau sx-bandeau-attention">Aucun devis pour cet établi : la fiche reprend les lignes du chiffrage.
              Faites d’abord le devis dans <b>LOXAM › Chiffrage</b>, puis rouvrez cette fiche.
              <div style="margin-top:8px;"><button type="button" class="sx-btn sx-btn-second" onclick="App.otEtabliVersChiffrage()">Ouvrir le Chiffrage</button></div></div>` : `
          <div class="et-devis">
            <span>Devis <b>${_otEsc(dv.numero)}</b>${dv.commande_ref ? ` · commande LOXAM <b>${_otEsc(dv.commande_ref)}</b>` : ` · <span class="et-attente">${_otEsc({ envoye: 'envoyé, pas encore commandé', brouillon: 'brouillon, pas encore envoyé', commande: 'commandé' }[dv.statut] || dv.statut)}</span>`}</span>
            ${dv.remarque ? `<span class="sx-aide">${_otEsc(dv.remarque)}</span>` : ''}
          </div>
          ${modif ? '' : `<div class="sx-bandeau sx-bandeau-info">Fiche ${_otEsc((OT_STATUTS[f.statut] || '').toLowerCase())} : consultation seulement.</div>`}
          <section class="sx-section" aria-labelledby="et-titre-lignes">
            <div class="sx-section-tete"><h2 class="sx-h2" id="et-titre-lignes">Travaux chiffrés</h2>
              ${modif && reste ? `<button type="button" class="ch-lien" onclick="App.otEtabliToutFait()">Tout marquer fait</button>` : `<span class="sx-aide">${reste ? reste + ' à confirmer' : 'tout est confirmé'}</span>`}</div>
            <span class="sx-aide">Pour chaque ligne du devis : fait, ou non réalisé (la ligne reste dans l’OT et au montant chiffré).</span>
            <div class="sx-carte">${lignes.map(l => {
              const v = E.faits[l.lettre];
              const lt = _otEsc(l.lettre);
              return `<div class="et-ligne${v === undefined ? ' et-a-confirmer' : v === false ? ' et-non' : ''}">
                <div class="et-ligne-txt"><b>${_otEsc(l.intitule)}</b><span class="sx-aide">${_otEsc(quoi(l))}${admin ? ' · ' + _otEuros(l.montant) : ''}</span></div>
                <div class="sx-ct-segs" role="group" aria-label="${_otEsc(l.intitule)}">
                  <button type="button" class="sx-ct-seg et-fait" aria-pressed="${v === true}" ${dis} onclick="App.otEtabliFait('${lt}', true)">Fait</button>
                  <button type="button" class="sx-ct-seg et-nonfait" aria-pressed="${v === false}" ${dis} onclick="App.otEtabliFait('${lt}', false)">Non réalisé</button>
                </div>
              </div>`;
            }).join('')}</div>
          </section>
          <section class="sx-section" aria-labelledby="et-titre-ajouts">
            <div class="sx-section-tete"><h2 class="sx-h2" id="et-titre-ajouts">Ajouts</h2><span class="sx-aide">travail fait en plus du devis : pour information, hors total</span></div>
            <div class="sx-carte">${E.ajouts.length ? E.ajouts.map((a, i) => `<div class="et-ligne">
                <div class="et-ligne-txt"><label class="sx-sr" for="et-aj-${i}">Ajout ${i + 1}</label>
                  <input id="et-aj-${i}" class="sx-champ et-aj-champ" type="text" maxlength="200" ${dis} value="${_otEsc(a.libelle)}" placeholder="ex. roulette changée" onchange="App.otEtabliAjout(${i}, 'libelle', this.value)"></div>
                ${admin ? `<label class="et-aj-montant"><span class="sx-sr">Montant pour information</span>
                  <input type="text" inputmode="decimal" class="sx-champ" ${dis} value="${a.montant != null ? _otEsc(_otQte(a.montant)) : ''}" placeholder="montant" onchange="App.otEtabliAjout(${i}, 'montant', this.value)"> €</label>` : ''}
                ${modif ? `<button type="button" class="sx-retirer" aria-label="Retirer l’ajout" onclick="App.otEtabliRetirerAjout(${i})">✕</button>` : ''}
              </div>`).join('') : '<div class="sx-vide">Aucun ajout.</div>'}</div>
            ${modif ? `<button type="button" class="sx-btn sx-btn-discret" style="align-self:flex-start;" onclick="App.otEtabliNouvelAjout()">+ Ajouter une ligne</button>` : ''}
          </section>`}
          <div class="sx-section">
            <label for="ot-notes" class="sx-h2">Notes</label>
            <textarea id="ot-notes" class="sx-textarea" rows="3" ${modif ? '' : 'disabled'}
              oninput="S.ot.notes=this.value;App._otModifie(false)">${_otEsc(S.ot.notes)}</textarea>
            <span class="sx-aide">Pour le bureau, pas pour LOXAM.</span>
          </div>
        </div>
        <aside class="sx-ct-cote">
          ${admin && dv ? `<section class="sx-carte sx-carte-pad" style="display:flex;flex-direction:column;gap:4px;">
            <span class="sx-aide" style="font-weight:700;text-transform:uppercase;letter-spacing:.4px;">Montant de l'OT</span>
            <span class="sx-gros-montant">${_otEuros(f.totaux && f.totaux.total != null ? f.totaux.total : dv.total_ht)}</span>
            <span class="sx-aide">= montant chiffré (devis ${_otEsc(dv.numero)})${nonFaits ? ' · ' + nonFaits + ' ligne' + (nonFaits > 1 ? 's' : '') + ' non réalisée' + (nonFaits > 1 ? 's' : '') + ', comptée' + (nonFaits > 1 ? 's' : '') + ' quand même' : ''}</span>
            ${E.ajouts.some(a => a.montant != null) ? `<span class="sx-aide">Ajouts pour information : ${_otEuros(E.ajouts.reduce((s, a) => s + (Number(a.montant) || 0), 0))} (hors total)</span>` : ''}
          </section>` : ''}
          ${admin && f.statut === 'a_valider' ? `<section class="sx-bandeau sx-bandeau-info" style="display:flex;flex-direction:column;gap:4px;">
            <strong>En validant, la PWA va :</strong>
            <span>1. attribuer le numéro d'OT suivant ;</span>
            <span>2. garder le montant chiffré (${dv ? _otEuros(dv.total_ht) : '—'}) ;</span>
            <span>3. créer les documents : Excel LOXAM et PDF (lignes du devis, non réalisées marquées, ajouts pour information).</span>
            <span>Rien n'est sorti du stock.</span>
          </section>` : ''}
          ${admin && ['validee', 'envoyee'].includes(f.statut) ? this._otHtmlDocuments(f) : ''}
        </aside>
      </main>
      <footer class="sx-pied"><div class="sx-pied-in" id="ot-pied">${this._otHtmlPied()}</div></footer>
    </div>`;
  },

  otEtabliFait(lettre, v) {
    if (!this._otModifiable()) return;
    if (S.ot.etabli.faits[lettre] === v) delete S.ot.etabli.faits[lettre]; else S.ot.etabli.faits[lettre] = v;
    this._otModifie();
  },
  otEtabliToutFait() {
    if (!this._otModifiable()) return;
    this._otEtabliLignes().forEach(l => { if (typeof S.ot.etabli.faits[l.lettre] !== 'boolean') S.ot.etabli.faits[l.lettre] = true; });
    this._otModifie();
  },
  otEtabliNouvelAjout() {
    if (!this._otModifiable()) return;
    S.ot.etabli.ajouts.push({ libelle: '', montant: null });
    this._otRendreEtabli();
    const champ = document.getElementById('et-aj-' + (S.ot.etabli.ajouts.length - 1));
    if (champ) champ.focus();
  },
  otEtabliAjout(i, cle, v) {
    const a = S.ot.etabli.ajouts[i];
    if (!a || !this._otModifiable()) return;
    if (cle === 'montant') {
      const n = parseFloat(String(v).replace(/\s/g, '').replace(',', '.'));
      a.montant = String(v).trim() === '' || isNaN(n) ? null : Math.max(0, n);
    } else a.libelle = String(v || '').trim();
    this._otModifie();
  },
  otEtabliRetirerAjout(i) {
    if (!this._otModifiable()) return;
    S.ot.etabli.ajouts.splice(i, 1);
    this._otModifie();
  },
  otEtabliVersChiffrage() {
    S.ot.retourFiche = null;
    S.ot.fiche = null;
    this.chfOuvrir();
  },

  // Depuis le Chiffrage : ouvre (ou crée) la fiche OT Établi du devis
  async chfFicheOt(id) {
    const d = (this._chfEtat().devis || []).find(x => Number(x.id) === Number(id));
    if (!d) return;
    this.toast('⏳ Ouverture de la fiche OT…');
    try {
      const [r] = await Promise.all([
        this._otPost({ action: 'ot_ouvrir', code: d.code_planning, module: { modele: 'etabli', numero_module: d.numero_parc || '',
          agence: d.agence || '', type_module: d.type_materiel || 'ETABLI', commentaire: d.remarque || '' } }),
        this._otChargerTarifs()]);
      if (r.fiche && r.fiche.modele !== 'etabli') this.toast('Ce matériel a déjà une fiche ' + (r.fiche.modele || 'module') + ' en cours : elle est ouverte', 6000);
      S.ot.retourFiche = 'chf-liste';
      this._otAfficherFiche(r.fiche);
    } catch (e) { this.toast('Fiche indisponible : ' + e.message, 5000); }
  },
});
