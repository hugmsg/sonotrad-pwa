/* ═══════════════════════════════════════════════════════════════════════════
   Commandes LOXAM reçues par mail (2026-11-26) — actions rec_* de masterfile (recues.js)

   La relève Outlook du PC de Hugo (sonotrad-scripts/outlook/releve_commandes.py) dépose les PDF des mails
   « CDE … » de LOXAM dans le Drive « Commandes reçues », typés d'après l'objet du mail :
   EXP (ordre d'expédition), RECOND (reconditionnement), ENLEV (enlèvement), AUTRE.
   Bouton « Commandes reçues » : Production › Expéditions (EXP, ENLEV, AUTRE) et Reconditionnement › Commandes
   (RECOND). Les PDF choisis passent par l'import habituel (expImporter / cdeImporter) ; un fichier est rangé
   dans « Traités » dès que tous ses bons sont enregistrés (ou l'étaient déjà). « Classer sans importer » pour le reste.
   ═══════════════════════════════════════════════════════════════════════════ */

const REC_VUES = {
  exp: { types: ['EXP', 'AUTRE', 'ENLEV'], coches: ['EXP'], titre: 'Ordres d’expédition reçus' },
  cde: { types: ['RECOND'], coches: ['RECOND'], titre: 'Commandes de reconditionnement reçues' },
};
const REC_NOMS = { EXP: 'Expédition', RECOND: 'Reconditionnement', ENLEV: 'Enlèvement', AUTRE: 'Autre' };

function _recDate(iso) {
  const m = String(iso || '').match(/^\d{4}-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  return m ? m[2] + '/' + m[1] + ' ' + m[3] + 'h' + m[4] : '';
}

Object.assign(App, {

  _recEtat() {
    S.rec = S.rec || { liste: null, chargement: false, pdfs: {} };
    return S.rec;
  },

  // PDF d'un fichier reçu (base64), gardé en mémoire : « Voir » et « Importer » ne le téléchargent qu'une fois.
  // Contenu vérifié (2026-12-02 : un PDF mal reçu restait en mémoire → « atob … not correctly encoded » à chaque essai) :
  // une réponse vide ou qui n'est pas du base64 est rejetée et oubliée, le prochain appel retélécharge.
  _recPdfB64(id) {
    const P = this._recEtat().pdfs;
    if (!P[id]) {
      P[id] = this._otPost({ action: 'rec_pdf', id }, 90000).then(r => {
        const b64 = String(r.pdf || '').replace(/\s+/g, '');
        if (!b64 || b64.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) throw new Error('PDF mal reçu (' + b64.length + ' caractères)');
        return b64;
      });
      P[id].catch(() => { delete P[id]; });
    }
    return P[id];
  },
  // PDF reçu en octets : un essai de plus si le premier téléchargement est abîmé
  async _recPdfOctets(id) {
    try { return _cdeOctets(await this._recPdfB64(id)); }
    catch (e) {
      delete this._recEtat().pdfs[id];
      return _cdeOctets(await this._recPdfB64(id));
    }
  },

  // Téléchargement en arrière-plan, deux à la fois, dès que la liste s'ouvre.
  async _recPrecharger(l) {
    const file = l.map(r => r.id);
    const ouvrier = async () => { while (file.length) { try { await this._recPdfB64(file.shift()); } catch (e) { /* réessayé au besoin */ } } };
    await Promise.all([ouvrier(), ouvrier()]);
  },

  // Liste du dossier « Commandes reçues » (silencieuse : sans elle, l'import manuel reste là).
  async _recCharger(force = false) {
    const R = this._recEtat();
    if (R.chargement || (R.liste && !force)) return;
    R.chargement = true;
    try { R.liste = (await this._otPost({ action: 'rec_liste' }, 60000)).recues || []; }
    catch (e) { R.liste = R.liste || []; }
    finally { R.chargement = false; }
    this._recRafraichir();
  },

  _recRafraichir() {
    const b = document.getElementById('rec-bouton');
    if (b) b.outerHTML = this._recBouton(b.dataset.vue);
  },

  _recPour(vue) {
    return ((S.rec && S.rec.liste) || []).filter(r => REC_VUES[vue].types.includes(r.type));
  },

  _recBouton(vue) {
    const R = this._recEtat();
    if (!R.liste) return `<span id="rec-bouton" data-vue="${vue}" hidden></span>`;
    const n = this._recPour(vue).length;
    return `<button type="button" id="rec-bouton" data-vue="${vue}" class="pb-bouton" ${n ? '' : 'disabled'} onclick="App.recOuvrir('${vue}')"
      title="PDF relevés dans Outlook, en attente d’import">Commandes reçues${n ? ' <b>' + n + '</b>' : ' : aucune'}</button>`;
  },

  async recOuvrir(vue) {
    await this._recCharger(true);
    const V = REC_VUES[vue], l = this._recPour(vue);
    if (!l.length) return this.toast('Aucune commande reçue en attente');
    const voile = document.createElement('div');
    voile.className = 'sx-voile';
    voile.innerHTML = `<div class="sx-fenetre pb-fenetre rec-fenetre" role="dialog" aria-modal="true" aria-labelledby="rec-titre">
      <h3 id="rec-titre">${V.titre}</h3>
      <p class="sx-aide">Relevés automatiquement dans Outlook (mails « CDE » de LOXAM). Cochez ceux à importer ; une fois enregistrés, ils sont rangés dans « Traités ».</p>
      <div class="cd-tableau-cadre rec-cadre"><table class="cd-tableau">
        <thead><tr><th class="cd-case"></th><th>Reçu</th><th>Objet du mail</th><th>Type</th><th></th></tr></thead><tbody>
        ${l.map(r => `<tr>
          <td class="cd-case"><input type="checkbox" data-id="${_otEsc(r.id)}" ${V.coches.includes(r.type) ? 'checked' : ''} aria-label="${_otEsc(r.objet)}"></td>
          <td class="rec-date">${_otEsc(_recDate(r.recu))}</td>
          <td>${_otEsc(r.objet)}<div class="sx-aide">${_otEsc(r.piece)}</div>
            ${r.type === 'ENLEV' ? '<div class="cd-al-info">Enlèvement : pas un ordre d’expédition, à classer</div>' : ''}
            ${/ANNUL/i.test(r.objet) ? '<div class="cd-al-attention">Annule et remplace : comparer avec l’ordre déjà enregistré</div>' : ''}</td>
          <td>${_otEsc(REC_NOMS[r.type] || r.type)}</td>
          <td class="cd-fin"><button type="button" class="cd-lien" data-voir="${_otEsc(r.id)}">Voir</button></td>
        </tr>`).join('')}</tbody></table></div>
      <div class="sx-fenetre-boutons">
        <button type="button" class="sx-btn sx-btn-discret" data-r="fermer">Fermer</button>
        <button type="button" class="sx-btn sx-btn-discret" data-r="classer">Classer sans importer</button>
        <button type="button" class="sx-btn sx-btn-principal" data-r="importer">Importer</button>
      </div></div>`;
    this._recPrecharger(l);
    const choix = await new Promise(resolve => {
      const fin = x => { voile.remove(); resolve(x); };
      voile.addEventListener('click', e => {
        if (e.target === voile) return fin(null);
        const voir = e.target.closest('[data-voir]');
        if (voir) return this._recVoir(l.find(r => r.id === voir.dataset.voir));
        const r = e.target.closest('[data-r]');
        if (!r) return;
        if (r.dataset.r === 'fermer') return fin(null);
        const ids = [...voile.querySelectorAll('input[data-id]:checked')].map(c => c.dataset.id);
        if (!ids.length) return this.toast('Cochez au moins une commande');
        fin({ action: r.dataset.r, ids });
      });
      document.body.appendChild(voile);
    });
    if (!choix) return;
    const sel = l.filter(r => choix.ids.includes(r.id));
    if (choix.action === 'classer') {
      const ok = await this._otConfirmer({ titre: 'Classer sans importer ?',
        texte: sel.length + ' PDF ' + (sel.length > 1 ? 'seront rangés' : 'sera rangé') + ' dans « Traités » sans rien enregistrer (ils restent sur le Drive).', ok: 'Classer' });
      if (ok) await this._recClasser(sel.map(r => r.id));
      return;
    }
    await this._recImporter(vue, sel);
  },

  // Aperçu dans la PWA (pages dessinées par pdf.js, comme « Vérifier / corriger »), par-dessus la liste.
  async _recVoir(r) {
    if (!r) return;
    const voile = document.createElement('div');
    voile.className = 'sx-voile';
    voile.innerHTML = `<div class="sx-fenetre pb-fenetre rec-voir" role="dialog" aria-modal="true" aria-labelledby="rec-voir-titre">
      <h3 id="rec-voir-titre">${_otEsc(r.objet)}</h3>
      <div class="sx-aide">${_otEsc(_recDate(r.recu))} · ${_otEsc(r.piece)}</div>
      <div class="cd-apercu rec-apercu"><div class="sx-chargement">Chargement du PDF…</div></div>
      <div class="sx-fenetre-boutons">
        <button type="button" class="sx-btn sx-btn-discret" data-onglet="1">Ouvrir dans un onglet</button>
        <button type="button" class="sx-btn sx-btn-principal" data-fermer="1">Fermer</button>
      </div></div>`;
    let b64 = null;
    voile.addEventListener('click', e => {
      if (e.target === voile || e.target.closest('[data-fermer]')) return voile.remove();
      if (e.target.closest('[data-onglet]') && b64) {
        const url = URL.createObjectURL(new Blob([_cdeOctets(b64)], { type: 'application/pdf' }));
        window.open(url, '_blank', 'noopener');
        setTimeout(() => URL.revokeObjectURL(url), 120000);
      }
    });
    document.body.appendChild(voile);
    const cadre = voile.querySelector('.rec-apercu');
    try {
      b64 = await this._recPdfB64(r.id);
      if (cadre.isConnected) await this._cdeApercu({ b64 }, cadre);
    } catch (e) { cadre.innerHTML = `<div class="sx-vide">PDF indisponible : ${_otEsc(e.message)}</div>`; }
  },

  async _recImporter(vue, sel) {
    const fichiers = [];
    for (let i = 0; i < sel.length; i++) {
      this.toast('⏳ Téléchargement ' + (i + 1) + ' / ' + sel.length + '…', 60000);
      try {
        fichiers.push(new File([await this._recPdfOctets(sel[i].id)], sel[i].nom, { type: 'application/pdf' }));
      } catch (e) { this.toast(sel[i].objet + ' : ' + e.message, 6000); }
    }
    if (!fichiers.length) return;
    const recues = sel.filter(r => fichiers.some(f => f.name === r.nom));
    if (vue === 'exp') await this.expImporter(fichiers, recues);
    else await this.cdeImporter(fichiers, recues);
  },

  async _recClasser(ids) {
    if (!ids.length) return;
    try {
      const r = await this._otPost({ action: 'rec_classer', ids }, 60000);
      const faits = new Set(r.classes || []);
      const R = this._recEtat();
      R.liste = (R.liste || []).filter(x => !faits.has(x.id));
      this._recRafraichir();
      return faits.size;
    } catch (e) { this.toast('Rangement dans « Traités » impossible : ' + e.message, 6000); return 0; }
  },

  // Après un enregistrement : range les PDF reçus dont tous les bons sont enregistrés (ou l'étaient déjà).
  // items = liste complète AVANT le retrait des enregistrés ; un fichier sans bon lu n'est jamais rangé seul.
  async _recApresEnregistrement(imp, items) {
    if (!imp || !imp.recues || !imp.recues.length) return;
    imp.recFaits = imp.recFaits || new Set();
    items.filter(it => it.enregistre).forEach(it => imp.recFaits.add(it.fichier));
    const restent = new Set(items.filter(it => !it.enregistre && !(it.ver && it.ver.deja)).map(it => it.fichier));
    const aRanger = imp.recues.filter(r => imp.recFaits.has(r.nom) && !restent.has(r.nom));
    if (!aRanger.length) return;
    await this._recClasser(aRanger.map(r => r.id));
    imp.recues = imp.recues.filter(r => !aRanger.includes(r));
  },

  // Objet du mail d'où vient un bon (import depuis « Commandes reçues »), sinon ''.
  _recObjet(imp, fichier) {
    const r = ((imp && imp.recues) || []).find(x => x.nom === fichier);
    return r ? r.objet : '';
  },
});

/* ═══════════════════════════════════════════════════════════════════════════
   Activité « Commandes » de LOXAM (2026-12-02, admins) — centre de tri de TOUTES les commandes reçues
   Vue cmd-recues : tous les PDF relevés dans Outlook (tous types), Voir / Importer / « Ne nous concerne pas »
   (= rangé dans « Traités » sans rien enregistrer, comme « Classer sans importer »). Onglets vers les écrans existants :
   Reconditionnement › Commandes (import, contrôle OT ou DEVIS pour un matériel chiffré, EBP) et Production › Expéditions.
   Les anciennes entrées restent (décision du 02/12).
   ═══════════════════════════════════════════════════════════════════════════ */

// Circuit d'import d'un type de PDF reçu : reconditionnement (cde) ou ordres d'expédition (exp)
const CMD_CIRCUIT = { RECOND: 'cde', EXP: 'exp', ENLEV: 'exp', AUTRE: 'exp' };
const CMD_TYPES = [['', 'Tous'], ['RECOND', 'Reconditionnement'], ['EXP', 'Expédition'], ['ENLEV', 'Enlèvement'], ['AUTRE', 'Autre']];

Object.assign(App, {

  cmdOuvrir() {
    if (!this._otAdmin()) { this.toast('⛔ Réservé aux administrateurs'); return; }
    S.cmd = S.cmd || { type: '', sel: new Set() };
    this.go('cmd-recues');
  },

  // Onglets en haut à droite : Reçues · Reconditionnement · Expéditions (écrans existants)
  _cmdNav(actif) {
    const b = (cle, texte, action) => `<button type="button" class="pb-nav-btn" aria-pressed="${actif === cle}" onclick="${actif === cle ? '' : action}">${texte}</button>`;
    return `<nav class="pb-nav" aria-label="Vues">${b('recues', 'Reçues', 'App.cmdOuvrir()')}${b('cde', 'Reconditionnement', 'App.cmdVersRecond()')}${b('exp', 'Expéditions', 'App.cmdVersExp()')}</nav>`;
  },
  cmdVersRecond() { S.ot.retour = 'loxam'; this.go('ot-commandes'); },
  cmdVersExp() {
    S.pb = S.pb || { etapes: [], filtre: '', type: '', q: '', replies: {}, fiches: null, fichesChargement: false };
    S.pb.vue = 'exp';
    this.go('prod-bureau');
    this._expCharger();
  },

  async _cmdCharger(force = false) {
    S.cmd = S.cmd || { type: '', sel: new Set() };
    this._cmdRendre();
    await this._recCharger(true);
    if (S.view === 'cmd-recues') this._cmdRendre();
    const l = (S.rec && S.rec.liste) || [];
    if (l.length) this._recPrecharger(l.slice(0, 12));
  },

  _cmdListe() {
    const t = S.cmd.type;
    return ((S.rec && S.rec.liste) || []).filter(r => !t || r.type === t).slice().sort((a, b) => String(b.recu || '').localeCompare(String(a.recu || '')));
  },

  _cmdRendre() {
    const el = document.getElementById('cmd-recues-root');
    if (!el) return;
    const R = this._recEtat(), C = S.cmd;
    const tous = R.liste || [];
    C.sel = new Set([...C.sel].filter(id => tous.some(r => r.id === id)));
    const n = t => tous.filter(r => !t || r.type === t).length;
    const l = this._cmdListe();
    _sxGarderDefilement(el);
    el.innerHTML = `<div class="sx-ecran">
      ${this._otEntete({ retour: { texte: 'LOXAM', action: "App.go('loxam-menu')" }, titre: 'Commandes',
        sousTitre: R.liste ? tous.length + ' PDF reçu' + (tous.length > 1 ? 's' : '') + ' à traiter' : 'chargement…', large: true, bandeau: this._cmdNav('recues') })}
      <main class="sx-contenu ch-liste">
        <div class="ch-barre">
          <div class="ch-onglets" role="group" aria-label="Type">${CMD_TYPES.map(([t, nom]) =>
            `<button type="button" class="pb-onglet" aria-pressed="${C.type === t}" onclick="App.cmdType('${t}')">${nom}${R.liste ? ' <b>' + n(t) + '</b>' : ''}</button>`).join('')}</div>
          <span style="flex:1"></span>
          <button type="button" class="sx-btn sx-btn-second ch-actualiser" onclick="App.cmdRelever()" title="Lance la relève Outlook sur le PC de Hugo (lien sonotrad-releve://, installé par outlook/installer_lien_releve.ps1)">Relever les mails</button>
          <button type="button" class="sx-btn sx-btn-discret ch-actualiser" onclick="App._cmdCharger(true)">Actualiser</button>
        </div>
        <p class="sx-aide">PDF des mails « CDE » de LOXAM relevés dans Outlook. « Importer » les envoie dans le bon circuit (reconditionnement : contrôle par rapport à l’OT, ou au devis pour un matériel chiffré ; expédition : ordre et LV). « Ne nous concerne pas » les range dans « Traités » sans rien enregistrer.</p>
        ${!R.liste ? '<div class="sx-chargement">Lecture du dossier « Commandes reçues »…</div>'
          : !l.length ? '<div class="sx-carte"><div class="sx-vide">Aucune commande reçue en attente.</div></div>'
          : `<div class="sx-carte cd-tableau-cadre"><table class="cd-tableau ch-tableau">
            <thead><tr><th class="cd-case"><input type="checkbox" aria-label="Tout sélectionner" ${l.every(r => C.sel.has(r.id)) ? 'checked' : ''} onclick="App.cmdSelTout(this.checked)"></th>
              <th>Reçu</th><th>Objet du mail</th><th>Type</th><th class="cd-fin">Actions</th></tr></thead><tbody>
            ${l.map(r => {
              const id = _otEsc(r.id);
              const imp = r.type === 'AUTRE'
                ? `<button type="button" class="ch-act ch-act-bleu" onclick="App.cmdImporter(['${id}'],'cde')">Importer en recond.</button><button type="button" class="ch-act ch-act-bleu" onclick="App.cmdImporter(['${id}'],'exp')">en expédition</button>`
                : `<button type="button" class="ch-act ch-act-bleu" onclick="App.cmdImporter(['${id}'])">Importer</button>`;
              return `<tr>
                <td class="cd-case"><input type="checkbox" ${C.sel.has(r.id) ? 'checked' : ''} aria-label="${_otEsc(r.objet)}" onclick="App.cmdSel('${id}', this.checked)"></td>
                <td class="rec-date">${_otEsc(_recDate(r.recu))}</td>
                <td>${_otEsc(r.objet)}<div class="sx-aide">${_otEsc(r.piece)}</div>
                  ${r.type === 'ENLEV' ? '<div class="cd-al-info">Enlèvement : pas un ordre d’expédition</div>' : ''}
                  ${/ANNUL/i.test(r.objet) ? '<div class="cd-al-attention">Annule et remplace : comparer avec la commande déjà enregistrée</div>' : ''}</td>
                <td><span class="ch-statut cmd-type-${_otEsc(r.type)}">${_otEsc(REC_NOMS[r.type] || r.type)}</span></td>
                <td class="cd-fin"><div class="ch-acts">
                  <button type="button" class="ch-act" onclick="App.cmdVoir('${id}')">Voir</button>${imp}
                  <button type="button" class="ch-act ch-act-discret" onclick="App.cmdEcarter(['${id}'])" title="Ranger dans « Traités » sans rien enregistrer">Ne nous concerne pas</button>
                </div></td>
              </tr>`;
            }).join('')}</tbody></table></div>`}
      </main>
      <div class="sx-pied" id="cmd-actions" ${C.sel.size ? '' : 'hidden'}>${this._cmdHtmlActions()}</div>
    </div>`;
  },

  _cmdHtmlActions() {
    const C = S.cmd, n = C.sel.size;
    if (!n) return '';
    const sel = ((S.rec && S.rec.liste) || []).filter(r => C.sel.has(r.id));
    const circuits = new Set(sel.map(r => CMD_CIRCUIT[r.type] || 'exp'));
    return `<div class="sx-pied-in">
      <div class="sx-pied-texte"><span class="sx-pied-titre">${n} PDF sélectionné${n > 1 ? 's' : ''}</span>
        ${circuits.size > 1 ? '<span class="sx-aide">Reconditionnement et expéditions mélangés : importer par type</span>' : ''}</div>
      <button type="button" class="sx-btn sx-btn-discret" onclick="App.cmdEcarter([...S.cmd.sel])">Ne nous concerne pas</button>
      <button type="button" class="sx-btn sx-btn-principal" ${circuits.size > 1 ? 'disabled' : ''} onclick="App.cmdImporter([...S.cmd.sel])">Importer</button>
    </div>`;
  },

  cmdType(t) { S.cmd.type = t; this._cmdRendre(); },

  // Relève Outlook à la demande (2026-12-02) : le lien sonotrad-releve:// lance releve_commandes.py --manuel sur le PC
  // où il est installé (fenêtre de résultat) ; les PDF déposés arrivent ensuite par la synchro Google Drive : la liste
  // est relue plusieurs fois pendant 2 minutes.
  cmdRelever() {
    const a = document.createElement('a');
    a.href = 'sonotrad-releve://lancer';
    a.style.display = 'none';
    document.body.appendChild(a); a.click(); a.remove();
    this.toast('⏳ Relève lancée sur ce PC (Outlook) — la liste se met à jour toute seule pendant 2 minutes', 6000);
    const avant = new Set(((S.rec && S.rec.liste) || []).map(r => r.id));
    clearTimeout(this._cmdReleveMinuteur);
    let n = 0;
    const tour = async () => {
      n++;
      await this._recCharger(true);
      const nouveaux = ((S.rec && S.rec.liste) || []).filter(r => !avant.has(r.id)).length;
      if (S.view === 'cmd-recues') this._cmdRendre();
      if (nouveaux) return this.toast('✓ ' + nouveaux + ' nouveau' + (nouveaux > 1 ? 'x' : '') + ' PDF reçu' + (nouveaux > 1 ? 's' : ''), 4000);
      if (n < 8) this._cmdReleveMinuteur = setTimeout(tour, 15000);
    };
    this._cmdReleveMinuteur = setTimeout(tour, 15000);
  },
  cmdSel(id, on) {
    if (on) S.cmd.sel.add(id); else S.cmd.sel.delete(id);
    const b = document.getElementById('cmd-actions');
    if (b) { b.hidden = !S.cmd.sel.size; b.innerHTML = this._cmdHtmlActions(); }
  },
  cmdSelTout(on) { S.cmd.sel = new Set(on ? this._cmdListe().map(r => r.id) : []); this._cmdRendre(); },
  cmdVoir(id) { this._recVoir(((S.rec && S.rec.liste) || []).find(r => r.id === id)); },

  async cmdEcarter(ids) {
    const sel = ((S.rec && S.rec.liste) || []).filter(r => ids.includes(r.id));
    if (!sel.length) return;
    const ok = await this._otConfirmer({ titre: 'Ne nous concerne pas ?',
      texte: sel.length + ' PDF ' + (sel.length > 1 ? 'seront rangés' : 'sera rangé') + ' dans « Traités » sans rien enregistrer (ils restent sur le Drive).', ok: 'Ranger' });
    if (!ok) return;
    const n = await this._recClasser(sel.map(r => r.id));
    if (n) this.toast('✓ ' + n + ' PDF rangé' + (n > 1 ? 's' : '') + ' dans « Traités »', 3000);
    S.cmd.sel = new Set();
    this._cmdRendre();
  },

  // Import : on ouvre l'écran du circuit (Reconditionnement › Commandes ou Production › Expéditions) puis l'import habituel
  async cmdImporter(ids, circuit = null) {
    const sel = ((S.rec && S.rec.liste) || []).filter(r => ids.includes(r.id));
    if (!sel.length) return;
    const c = circuit || CMD_CIRCUIT[sel[0].type] || 'exp';
    if (!circuit && sel.some(r => (CMD_CIRCUIT[r.type] || 'exp') !== c)) return this.toast('Reconditionnement et expéditions mélangés : importer par type');
    S.cmd.sel = new Set();
    if (c === 'cde') this.cmdVersRecond(); else this.cmdVersExp();
    await this._recImporter(c === 'cde' ? 'cde' : 'exp', sel);
  },
});
