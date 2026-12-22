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
   ═══════════════════════════════════════════════════════════════════════════ */

const ST_ETAPES = { 3: 'À contrôler', 4: 'Terminés, pas encore annoncés', 5: 'Annoncés, en attente de départ', 6: 'Partis, pas encore facturés' };
const ST_SOURCES = { ot: 'OT', devis: 'devis', moyenne: 'moyenne', pas_ot: 'pas d’OT' };

const _stEuros = n => (Math.round(Number(n) || 0)).toLocaleString('fr-FR') + ' €';
const _stNb = n => (Math.round(Number(n) || 0)).toLocaleString('fr-FR');
function _stEcart(n, p, opts = {}) {
  if (!p) return '<span style="color:var(--sx-gris);">–</span>';
  const e = (n - p) / p * 100, c = e > 0.5 ? 'var(--sx-vert)' : e < -0.5 ? 'var(--sx-rouge)' : 'var(--sx-gris)';
  return `<span style="color:${c};${opts.gras ? 'font-weight:700;' : ''}">${e > 0 ? '+' : ''}${e.toFixed(1).replace('.', ',')} %</span>`;
}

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
        <button type="button" class="sx-btn sx-btn-discret" style="margin-left:auto;" onclick="App._stCharger(true)">Actualiser</button></div>`;
    if (!d) {
      el.innerHTML = `<div class="sx-ecran">${entete}<main class="sx-contenu sx-large">${haut}
        <div class="sx-chargement">${T.chargement ? 'Calcul des statistiques…' : 'Aucune donnée'}</div></main></div>`;
      return;
    }
    const enCours = T.annee === anneeAuj;
    const compN1 = enCours ? `au ${dateFr(d.au_n1)}` : `${T.annee - 1}`;
    el.innerHTML = `<div class="sx-ecran">${entete}<main class="sx-contenu sx-large" style="gap:14px;">
      ${haut}
      ${this._stKpi(d, compN1)}
      ${this._stProduction(d, compN1)}
      ${enCours ? this._stEncours(d) : ''}
      ${this._stAnnees(d)}
    </main></div>`;
  },

  /* ─ 1. Chiffres clés ─ */
  _stKpi(d, compN1) {
    const k = d.kpi || {};
    const moyN = k.ot_n ? k.ca_n / k.ot_n : 0, moyP = k.ot_p ? k.ca_p / k.ot_p : 0;
    const carte = (titre, val, n, p, valP) => `<div class="sx-carte sx-carte-pad" style="flex:1 1 200px;display:flex;flex-direction:column;gap:4px;">
        <span class="sx-aide" style="text-transform:uppercase;letter-spacing:.04em;font-size:11px;">${titre}</span>
        <span style="font-size:26px;font-weight:800;color:var(--sx-bleu);">${val}</span>
        <span class="sx-aide">${_stEcart(n, p, { gras: true })} · ${compN1} : ${valP}</span></div>`;
    return `<div style="display:flex;gap:10px;flex-wrap:wrap;">
      ${carte('Montant des OT (HT)', _stEuros(k.ca_n), k.ca_n, k.ca_p, _stEuros(k.ca_p))}
      ${carte('Nombre d’OT', _stNb(k.ot_n), k.ot_n, k.ot_p, _stNb(k.ot_p))}
      ${carte('Moyenne par OT', _stEuros(moyN), moyN, moyP, _stEuros(moyP))}
      ${carte('Matériels terminés', _stNb(k.term_n), k.term_n, k.term_p, _stNb(k.term_p))}
    </div>`;
  },

  /* ─ 2. Production de l'année par famille / modèle ─ */
  _stProduction(d, compN1) {
    const fams = d.familles || [];
    const caTot = fams.reduce((s, f) => s + Number(f.ca_n || 0), 0);
    const tTot = fams.reduce((s, f) => s + Number(f.term_n || 0), 0), tTotP = fams.reduce((s, f) => s + Number(f.term_p || 0), 0);
    const oTot = fams.reduce((s, f) => s + Number(f.ot_n || 0), 0);
    let lignes = '';
    fams.forEach(f => {
      if (!f.term_n && !f.ot_n && !f.term_p) return;
      const cle = 'f:' + f.famille, ouvert = S.st.ouverts.has(cle);
      const part = caTot ? Math.round(f.ca_n / caTot * 100) : 0;
      lignes += `<tr style="cursor:pointer;" onclick="App.stBascule('${cle}')">
        <td style="font-weight:700;white-space:nowrap;">${ouvert ? '▾' : '▸'} ${_otEsc(f.famille)}</td>
        <td class="sx-centre"><b>${_stNb(f.term_n)}</b></td>
        <td class="sx-centre" style="color:var(--sx-gris);">${_stNb(f.term_p)}</td>
        <td class="sx-centre">${_stEcart(f.term_n, f.term_p)}</td>
        <td class="sx-centre">${_stNb(f.ot_n)}</td>
        <td style="text-align:right;font-weight:700;">${_stEuros(f.ca_n)}</td>
        <td style="text-align:right;">${f.ot_n ? _stEuros(f.ca_n / f.ot_n) : ''}</td>
        <td style="min-width:120px;"><div style="display:flex;align-items:center;gap:6px;">
          <div style="flex:1;height:8px;background:var(--sx-bleu-clair);border-radius:4px;overflow:hidden;">
            <div style="width:${part}%;height:100%;background:var(--sx-bleu);"></div></div>
          <span style="font-size:12px;width:34px;text-align:right;">${part} %</span></div></td></tr>`;
      if (ouvert) (f.modeles || []).forEach(m => {
        lignes += `<tr style="background:#FAFBFD;font-size:13px;">
          <td style="padding-left:34px;">${_otEsc(m.modele || '(sans modèle)')}</td>
          <td class="sx-centre">${_stNb(m.term_n) || ''}</td><td></td><td></td>
          <td class="sx-centre">${m.ot_n || ''}</td>
          <td style="text-align:right;">${m.ca_n ? _stEuros(m.ca_n) : ''}</td>
          <td style="text-align:right;">${m.ot_n ? _stEuros(m.ca_n / m.ot_n) : ''}</td><td></td></tr>`;
      });
    });
    return `<section style="display:flex;flex-direction:column;gap:6px;">
      <span class="sx-h2">Production ${S.st.annee} par type de matériel</span>
      <div class="sx-carte sx-table-boite"><table class="sx-table sx-serre" style="min-width:820px;">
        <tr><th style="text-align:left;">Famille</th><th class="sx-centre">Terminés</th><th class="sx-centre">${_otEsc(compN1)}</th>
          <th class="sx-centre">Écart</th><th class="sx-centre">OT</th><th style="text-align:right;">Montant HT</th>
          <th style="text-align:right;">Moyenne / OT</th><th>Part du montant</th></tr>
        ${lignes}
        <tr style="border-top:2px solid var(--sx-separateur);"><td style="font-weight:700;">Total</td>
          <td class="sx-centre"><b>${_stNb(tTot)}</b></td><td class="sx-centre" style="color:var(--sx-gris);">${_stNb(tTotP)}</td>
          <td class="sx-centre">${_stEcart(tTot, tTotP)}</td><td class="sx-centre"><b>${_stNb(oTot)}</b></td>
          <td style="text-align:right;font-weight:700;">${_stEuros(caTot)}</td>
          <td style="text-align:right;">${oTot ? _stEuros(caTot / oTot) : ''}</td><td></td></tr>
      </table></div>
      <span class="sx-aide">Terminés = matériels terminés (case Terminé cochée) ou partis, d'après la date de fin (colonne J du
        Planning) dans l'année, OT faits ou non — un matériel à contrôler n'y est pas encore —, hors matériels partis
        en vente ou en destruction${(d.kpi && d.kpi.vd_n) ? ` (${_stNb(d.kpi.vd_n)} cette année, ${_stNb(d.kpi.vd_p || 0)} à la même date l'an dernier)` : ''}
        : tout « Pas d'OT » (vente, ferraillage, stock CRM, départ sans travaux…), destination RBSA · BCBJ · DRCB · Ritchie, et sans OT « VENTE » dans
        les travaux ou Saint-Paterne. OT = date de l'OT.
        Cliquez une famille pour le détail par modèle.</span>
    </section>`;
  },

  /* ─ 3. En-cours estimé ─ */
  _stEncours(d) {
    const items = d.encours || [], pnf = d.partis_non_factures || [];
    const parEtape = {};
    items.forEach(x => { (parEtape[x.etape] = parEtape[x.etape] || []).push(x); });
    let total = 0, totalN = 0, lignes = '';
    const detail = (liste, avecEtat) => liste.map(x => `<tr style="background:#FAFBFD;font-size:13px;">
        <td style="padding-left:34px;"><span class="sx-ref">${_otEsc(x.code)}</span> · ${_otEsc(x.modele || '')}</td>
        <td colspan="3" style="color:var(--sx-gris);">${avecEtat ? _otEsc(x.chantier || '') + (x.fin ? ' · fin ' + _otEsc(String(x.fin).split('-').reverse().join('/')) : '')
          + (x.de_cote ? ' · de côté' : '') + (x.sans_agence ? ' · sans agence' : '') + (x.ot_fait === false ? ' · OT pas faite' : '')
          : 'OT du ' + _otEsc(String(x.date || '').split('-').reverse().join('/'))}</td>
        <td style="text-align:right;">${_stEuros(x.montant)}</td>
        <td style="font-size:12px;color:var(--sx-gris);">${avecEtat ? (ST_SOURCES[x.source] || '') : 'OT'}</td></tr>`).join('');
    Object.keys(ST_ETAPES).forEach(e => {
      const l = parEtape[e] || [];
      if (!l.length) return;
      const mt = l.reduce((s, x) => s + Number(x.montant || 0), 0);
      total += mt; totalN += l.length;
      const nb = src => l.filter(x => x.source === src).length;
      const sources = ['ot', 'devis', 'moyenne', 'pas_ot'].filter(s => nb(s)).map(s => `${nb(s)} ${ST_SOURCES[s]}`).join(' · ');
      const cle = 'e:' + e, ouvert = S.st.ouverts.has(cle);
      lignes += `<tr style="cursor:pointer;" onclick="App.stBascule('${cle}')">
        <td style="font-weight:700;">${ouvert ? '▾' : '▸'} ${ST_ETAPES[e]}</td>
        <td class="sx-centre"><b>${l.length}</b></td>
        <td class="sx-centre">${l.filter(x => x.de_cote).length || ''}</td>
        <td class="sx-centre">${l.filter(x => x.sans_agence).length || ''}</td>
        <td style="text-align:right;font-weight:700;">${_stEuros(mt)}</td>
        <td style="font-size:12px;color:var(--sx-gris);">${sources}</td></tr>`;
      if (ouvert) lignes += detail(l, true);
    });
    const mtP = pnf.reduce((s, x) => s + Number(x.montant || 0), 0);
    if (pnf.length) {
      const ouvert = S.st.ouverts.has('pnf');
      lignes += `<tr style="cursor:pointer;" onclick="App.stBascule('pnf')">
        <td style="font-weight:700;">${ouvert ? '▾' : '▸'} Partis, OT fait, pas encore facturés</td>
        <td class="sx-centre"><b>${pnf.length}</b></td><td></td><td></td>
        <td style="text-align:right;font-weight:700;">${_stEuros(mtP)}</td>
        <td style="font-size:12px;color:var(--sx-gris);">montant des OT</td></tr>`;
      if (ouvert) lignes += detail(pnf, false);
    }
    const moy = d.moyennes || {};
    return `<section style="display:flex;flex-direction:column;gap:6px;">
      <span class="sx-h2">En-cours estimé · ${_stEuros(total + mtP)}</span>
      <div class="sx-carte sx-table-boite"><table class="sx-table sx-serre" style="min-width:820px;">
        <tr><th style="text-align:left;">Étape</th><th class="sx-centre">Matériels</th><th class="sx-centre">dont de côté</th>
          <th class="sx-centre">dont sans agence</th><th style="text-align:right;">Montant estimé HT</th><th>Montant d'après</th></tr>
        ${lignes}
        <tr style="border-top:2px solid var(--sx-separateur);"><td style="font-weight:700;">Total</td>
          <td class="sx-centre"><b>${totalN + pnf.length}</b></td><td></td><td></td>
          <td style="text-align:right;font-weight:800;color:var(--sx-bleu);">${_stEuros(total + mtP)}</td><td></td></tr>
      </table></div>
      <span class="sx-aide">En-cours = matériels à contrôler, terminés et partis sans facture enregistrée dans Facturation, avec ou
        sans OT. Ne comptent pas : les matériels à démarrer / en atelier, et ceux qui ne seront pas facturés (« Pas d'OT » :
        vente, ferraillage, épave… ; « Non facturé » dans Facturation ; ventes RBSA / BCBJ / DRCB, module acheté… comme dans
        Facturation). Montant : OT (fiche ou Excel), sinon devis, sinon moyenne d'un OT de la famille sur 12 mois
        (${Object.entries(moy).map(([f, m]) => `${_otEsc(f)} ${_stEuros(m)}`).join(', ')}).</span>
    </section>`;
  },

  /* ─ 4. Toutes les années (comme l'Excel) ─ */
  _stAnnees(d) {
    const idx = {};
    (d.mois || []).forEach(m => { idx[m.annee + '-' + m.mois] = m; });
    const annees = [...new Set((d.mois || []).map(m => m.annee))].filter(a => a >= 2016).sort((a, b) => b - a);
    const tot = a => { let nb = 0, t = 0; for (let m = 1; m <= 12; m++) { const x = idx[a + '-' + m]; if (x) { nb += x.nb; t += Number(x.total); } } return { nb, t }; };
    const k = v => v ? Math.round(v / 1000).toLocaleString('fr-FR') : '';
    const lignes = annees.map(a => {
      const t = tot(a), p = tot(a - 1);
      const mois = [];
      for (let m = 1; m <= 12; m++) { const x = idx[a + '-' + m]; mois.push(`<td class="sx-centre">${x ? k(Number(x.total)) : ''}</td>`); }
      return `<tr${a === S.st.annee ? ' style="background:var(--sx-bleu-clair);"' : ''}><td style="font-weight:700;">${a}</td>${mois.join('')}
        <td style="text-align:right;font-weight:700;">${_stEuros(t.t)}</td><td class="sx-centre">${_stEcart(t.t, p.t)}</td>
        <td class="sx-centre">${_stNb(t.nb)}</td><td style="text-align:right;">${t.nb ? _stEuros(t.t / t.nb) : ''}</td></tr>`;
    }).join('');
    return `<section style="display:flex;flex-direction:column;gap:6px;">
      <span class="sx-h2">Montant des OT par année</span>
      <div class="sx-carte sx-table-boite"><table class="sx-table sx-serre" style="min-width:1050px;">
        <tr><th style="text-align:left;">Année</th>${OT_MOIS_COURTS.map(m => `<th class="sx-centre">${m}</th>`).join('')}
          <th style="text-align:right;">Total HT</th><th class="sx-centre">vs N-1</th><th class="sx-centre">OT</th><th style="text-align:right;">Moyenne</th></tr>
        ${lignes}
      </table></div>
      <span class="sx-aide">Mois en milliers d'euros HT. vs N-1 = année entière contre année entière (l'année en cours est partielle).</span>
    </section>`;
  },
});
