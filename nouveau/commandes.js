/* ═══════════════════════════════════════════════════════════════════════════
   Bons de commande LOXAM de RECONDITIONNEMENT (2026-11-20) — vue « ot-commandes » de Reconditionnement
   (admins, bouton « Commandes » sous la liste des fiches ; d'abord dans Production, déménagée en v74).
   Les ordres d'expédition (commandes de transport, n° de la LV) se géreront dans Production, à part.
   1. Import : un ou plusieurs PDF (une commande, ou un fichier fusionné par l'outil Outlook → PDF). Lecture
      dans le navigateur par pdf.js (texte exact) ; une page sans texte (scan) part à l'OCR de Google Drive
      (action cde_ocr). Chaque commande est découpée en son propre PDF (pdf-lib) pour être rangée sur Drive.
   2. Contrôle : module retrouvé au Planning par son n° (Commentaires), agence, montant comparé à l'OT
      (fiche validée, sinon historique des OT), doublon, commande déjà au Planning. Rien n'est deviné : un champ
      illisible bloque la ligne, « Vérifier / corriger » (PDF à côté des champs) permet de le saisir.
   3. Enregistrement (cde_enregistrer) : Supabase commandes_loxam + PDF sur Drive. Rien n'est écrit au Planning :
      ses colonnes U (et N de Demandes) portent le n° de l'ORDRE D'EXPÉDITION (celui de la LV), pas celui-ci.
      Un ordre d'expédition (même mise en page, fournisseur MESNAGER TRANSPORTS) est reconnu et bloqué ici.
   4. Export EBP : même fichier que le lecteur de commandes (format v6 : CSV Windows-1252 « ; », plus un .xlsx).
   Bibliothèques chargées à la demande (cdnjs, versions figées) : pdf.js 3.11.174, pdf-lib 1.17.1.
   ═══════════════════════════════════════════════════════════════════════════ */

const CDE_LIB = {
  pdfjs:  'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js',
  worker: 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js',
  pdflib: 'https://cdnjs.cloudflare.com/ajax/libs/pdf-lib/1.17.1/pdf-lib.min.js',
};

// En-tête du fichier d'import EBP : à l'identique du fichier v6 du lecteur (paramétré dans EBP, ordre des colonnes compris).
// 2026-12-03 : « Réf. Module » (le v6 avait « Réf, Module », qu'EBP ne reconnaissait pas à l'import).
const CDE_EBP_ENTETE = ['Code Interne', 'Code article', 'Vérif Prix', 'N° Commande', 'Date Commande', 'Quantité', 'Total HT',
  'N° Affaire', 'Réf. Module', 'Destination', 'A facturer', 'Client', 'Adresse Livraison'];
const CDE_EBP_ARTICLE = 'RECOND';
const CDE_EBP_A_FACTURER = '0101';

/* ─ Lecture du texte ─────────────────────────────────────────────────────── */

// Lignes d'une page pdf.js : morceaux regroupés par hauteur, puis triés de gauche à droite.
function _cdeLignesPage(items) {
  const its = items.filter(i => i.str && i.str.trim()).map(i => ({ s: i.str, x: i.transform[4], y: i.transform[5], w: i.width }));
  its.sort((a, b) => b.y - a.y || a.x - b.x);
  const lignes = [];
  for (const it of its) {
    const l = lignes.find(x => Math.abs(x.y - it.y) < 3);
    if (l) l.items.push(it); else lignes.push({ y: it.y, items: [it] });
  }
  lignes.sort((a, b) => b.y - a.y);
  return lignes.map(l => {
    l.items.sort((a, b) => a.x - b.x);
    let t = '', fin = null;
    for (const it of l.items) {
      if (fin !== null && it.x - fin > 1.5 && !t.endsWith(' ')) t += ' ';
      t += it.s; fin = it.x + it.w;
    }
    return t.replace(/\s+/g, ' ').trim();
  }).join('\n');
}

// N° imprimé en gras par superposition : « 53274395327439 » (pdf.js) ou « 55332277443399 » (autres lecteurs).
function _cdeDedouble(s) {
  s = String(s || '').replace(/\s+/g, '');
  if (s.length >= 2 && s.length % 2 === 0) {
    const m = s.length / 2;
    if (s.slice(0, m) === s.slice(m)) return s.slice(0, m);
    let paire = true;
    for (let i = 0; i < s.length; i += 2) if (s[i] !== s[i + 1]) { paire = false; break; }
    if (paire) return s.replace(/(.)./g, '$1');
  }
  return s;
}

// « 1,654.00 » → 1654 ; « 1 058,00 » → 1058 ; « 1.058,50 » → 1058.5
function _cdeNombre(s) {
  s = String(s || '').replace(/[\s ]/g, '');
  if (!s) return null;
  if (/,\d{2}$/.test(s) && !/\.\d{2}$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
  else s = s.replace(/,/g, '');
  const n = Number(s);
  return isFinite(n) && s !== '' ? Math.round(n * 100) / 100 : null;
}

function _cdeDate(s) {          // jj/mm/aa → AAAA-MM-JJ
  // Jour / mois sur 1 ou 2 chiffres (2026-12-03 : LOXAM imprime « 3/12/26 » → 75 commandes sans date)
  const m = String(s || '').match(/(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
  if (!m) return '';
  return (m[3].length === 2 ? '20' + m[3] : m[3]) + '-' + m[2].padStart(2, '0') + '-' + m[1].padStart(2, '0');
}

// Champs d'un bon de commande LOXAM. Un champ introuvable reste vide et figure dans « manquants ».
function _cdeAnalyser(texte) {
  const t = String(texte || '').replace(/\r/g, '');
  const lignes = t.split('\n').map(l => l.trim()).filter(Boolean);
  const g = re => { const m = t.match(re); return m ? m[1].trim() : ''; };
  const idx = re => lignes.findIndex(l => re.test(l));
  const d = {};
  d.numero = _cdeDedouble(g(/\bNo\s*[:.]?\s*([0-9][0-9 ]{4,})/i));
  d.date_commande = _cdeDate(g(/Date\s+Commande\s*:?\s*(\d{1,2}\/\d{1,2}\/\d{2,4})/i));
  // Nombres : chiffres, points, virgules et espaces d'une même ligne (jamais un retour à la ligne)
  const art = t.match(/^[ \t]*(\d+(?:[.,]\d+)?)[ \t]+(.+?)[ \t]+([\d., \u00a0]+[.,]\d{2})[ \t]+([\d., \u00a0]+[.,]\d{2})[ \t]*$/m);
  const qte = art ? art[1] : g(/^[ \t]*(\d+[.,]00)[ \t]*$/m);       // OCR : « 1.00 » seul sur sa ligne
  d.quantite = qte ? Math.round(_cdeNombre(qte.replace(',', '.'))) : null;
  d.libelle = art ? art[2].trim() : (g(/^[ \t]*(SOUS ENSEMBLE[^\n]*)$/im) || '');
  d.total_ht = _cdeNombre(g(/Total\s+HT\s*:?\s*(\d[\d., \u00a0]*\d)/i));
  d.affaire = g(/AF+AIRE\s*N\s*[°ºo]?\s*:?\s*(\S+)/i);
  // N° du module : 1re ligne des Commentaires (lignes d'étoiles sautées) ; commandes d'établis (2026-12-02) :
  // « CODE ÉTABLI : 422914 » (l'OCR peut perdre l'accent ou lire « ETABL1 »)
  const ic = idx(/^Commentaires\s*:?$/i);
  const apres = ic >= 0 ? lignes.slice(ic + 1).find(l => !/^[*\s]+$/.test(l)) || '' : '';
  d.ref_module = (apres.match(/^([A-Za-z0-9]+)$/) || [])[1]
    || g(/CODE\s+[ÉE]TABL[I1l]\s*[:.]?\s*([A-Za-z0-9]{4,})/i)
    || g(/CODE\s+MODULE\s*[:.]?\s*([A-Za-z0-9]{4,})/i);
  if (!d.libelle) d.libelle = g(/^[ \t]*(SOUS ENS[^\n]*?)(?:[ \t]+[\d., ]+[.,]\d{2}.*)?$/im) || '';
  // « POUR ARNAGE 1043 » : doit finir par le code agence — sinon la lecture prenait le « pour LOXAM: » de la signature
  // (bons d'établis, sans ligne POUR : destination vide, agence prise au Planning — 2026-12-04)
  d.destination = g(/^[ \t]*POUR[ \t]+(.+?[ \t]\d{4})[ \t]*$/im);
  d.client = (d.destination.match(/(\d{4})\s*$/) || [])[1] || '';
  const ie = idx(/^Exp[ée]dier\s+l.article/i), id = idx(/^Date\s+souhait/i);
  d.adresse = ie >= 0 && id > ie
    ? lignes.slice(ie + 1, id).filter(l => l !== '.').map(l => l.replace(/\s+/g, ' ').trim()).join(' | ') : '';
  d.date_souhaitee = _cdeDate(g(/Date\s+souhait[ée]e\s+de\s+livraison\s*:?\s*(\d{1,2}\/\d{1,2}\/\d{2,4})/i));
  // Même mise en page pour les ordres d'expédition : seul le fournisseur les distingue (MESNAGER TRANSPORTS)
  d.expedition = /MESNAGER\s+TRANSPORTS|Fourn\s*:?\s*130519023/i.test(t);
  return d;
}

/* ─ Fichier d'import EBP ─────────────────────────────────────────────────── */

// Texte d'une cellule comme dans le fichier v6 : ni « ; » ni retour à la ligne, virgules retirées, points → virgules.
function _cdeEbpTexte(s) {
  return String(s == null ? '' : s).replace(/[;\r\n]+/g, ' ').replace(/,/g, '').replace(/\./g, ',').replace(/\s+/g, ' ').trim();
}
// Code agence pour EBP (colonnes K « A facturer » et L « Client ») : toujours 4 chiffres (101 → 0101), 2026-12-03
function _cdeEbpAgence(v) {
  const s = _cdeEbpTexte(v);
  return /^\d{1,4}$/.test(s) ? s.padStart(4, '0') : s;
}
function _cdeEbpDate(iso) {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? m[3] + '/' + m[2] + '/' + m[1].slice(2) : '';
}
// Une ligne par commande, dans l'ordre des colonnes de CDE_EBP_ENTETE (nombres gardés en nombres pour le .xlsx).
function _cdeEbpLignes(commandes) {
  return commandes.map(c => [
    _cdeEbpTexte(c.code_planning), CDE_EBP_ARTICLE, _cdeEbpTexte(c.verif_prix), _cdeEbpTexte(c.numero),
    _cdeEbpDate(c.date_commande), c.quantite == null ? '' : Math.round(Number(c.quantite)),
    c.total_ht == null ? '' : Number(c.total_ht), _cdeEbpTexte(c.affaire), _cdeEbpTexte(c.ref_module),
    _cdeEbpTexte(c.destination), _cdeEbpAgence(CDE_EBP_A_FACTURER), _cdeEbpAgence(c.client), _cdeEbpTexte(c.adresse)]);
}
const _CDE_CP1252 = { 0x20AC: 0x80, 0x201A: 0x82, 0x0192: 0x83, 0x201E: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87,
  0x02C6: 0x88, 0x2030: 0x89, 0x0160: 0x8A, 0x2039: 0x8B, 0x0152: 0x8C, 0x017D: 0x8E, 0x2018: 0x91, 0x2019: 0x92,
  0x201C: 0x93, 0x201D: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97, 0x02DC: 0x98, 0x2122: 0x99, 0x0161: 0x9A,
  0x203A: 0x9B, 0x0153: 0x9C, 0x017E: 0x9E, 0x0178: 0x9F };
function _cdeCp1252(texte) {
  const s = String(texte).normalize('NFC'), out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    out[i] = c < 0x80 || (c >= 0xA0 && c <= 0xFF) ? c : (_CDE_CP1252[c] || 0x3F);
  }
  return out;
}
// CSV EBP : Windows-1252, « ; », fins de ligne CRLF (y compris après la dernière), décimales à virgule.
function _cdeEbpCsv(commandes) {
  const cell = v => typeof v === 'number' ? String(v).replace('.', ',') : String(v);
  const lignes = [CDE_EBP_ENTETE.join(';')].concat(_cdeEbpLignes(commandes).map(r => r.map(cell).join(';')));
  return _cdeCp1252(lignes.join('\r\n') + '\r\n');
}

function _cdeBase64(octets) {
  let s = '';
  for (let i = 0; i < octets.length; i += 0x8000) s += String.fromCharCode.apply(null, octets.subarray(i, i + 0x8000));
  return btoa(s);
}
function _cdeOctets(b64) {
  const s = atob(b64), out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
function _cdeEuros(n) {
  return n == null || n === '' ? '—' : Number(n).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
}
function _cdeNorm(s) { return String(s || '').replace(/\s+/g, '').toUpperCase(); }
function _cdeAgence(s) { return String(s || '').replace(/\D/g, '').replace(/^0+/, ''); }
// Agence d'un passage au Planning ({d, parti}) : colonne D, sinon le code en tête du libellé
function _cdeAgPlan(m) { return m ? (m.d.ag || ((m.d.chantier || '').match(/^(\d{3,6})/) || [])[1] || '') : ''; }

const _cdeScripts = {};
function _cdeScript(src) {
  if (!_cdeScripts[src]) _cdeScripts[src] = new Promise((ok, ko) => {
    const s = document.createElement('script');
    s.src = src; s.onload = ok;
    s.onerror = () => { delete _cdeScripts[src]; ko(new Error('Bibliothèque PDF non chargée (réseau ?)')); };
    document.head.appendChild(s);
  });
  return _cdeScripts[src];
}

Object.assign(App, {

  _cdePeut() { return this._otAdmin(); },

  otOuvrirCommandes() {
    // Ancienne entrée Reconditionnement › Commandes : renvoie à LOXAM › Commandes depuis le 2026-12-07
    return this.cmdOuvrir();
  },

  /* ─ Données ─ */

  async _cdeCharger(force = false) {
    S.cde = S.cde || { liste: null, chargement: false, filtre: 'aexporter', q: '', sel: new Set(), imp: null };
    const attentes = [];
    if ((force || !S.cde.liste) && !S.cde.chargement) {
      S.cde.chargement = true;
      attentes.push(this._otGet({ action: 'cde_liste' }, 60000)
        .then(d => { S.cde.liste = d.commandes || []; })
        .catch(e => { S.cde.liste = S.cde.liste || []; this.toast('Commandes indisponibles : ' + e.message, 5000); })
        .finally(() => { S.cde.chargement = false; }));
    }
    this._recCharger(force);   // « Commandes reçues » (relève Outlook), en arrière-plan
    if (!S.depsLoaded && !S.depsLoading) attentes.push(this._pbChargerProduction());
    if (!S.archiveLoaded) attentes.push(this._pbChargerArchive());
    if (!attentes.length) return;
    this._cdeRendre();
    await Promise.allSettled(attentes);
    this._cdeRendre();
  },

  // Modules du Planning portant ce n° (Commentaires du bon) : sur parc d'abord, puis partis du plus récent au plus ancien.
  _cdeModules(ref) {
    const n = _cdeNorm(ref);
    if (!n) return [];
    const actifs = (S.deps || []).filter(d => _cdeNorm(d.codeModule) === n).map(d => ({ d, parti: false }));
    const partis = (S.archive || []).filter(d => _cdeNorm(d.codeModule) === n).map(d => ({ d, parti: true }))
      .sort((a, b) => String(b.d.fin || '').localeCompare(String(a.d.fin || '')));
    return actifs.concat(partis);
  },
  _cdeModuleParCode(code) {
    const c = _cdeNorm(code);
    if (!c) return null;
    const a = (S.deps || []).find(d => _cdeNorm(d.code) === c);
    if (a) return { d: a, parti: false };
    const p = (S.archive || []).find(d => _cdeNorm(d.code) === c);
    return p ? { d: p, parti: true } : null;
  },

  /* ─ Écran ─ */

  _cdeRendre() {
    const el = document.getElementById('ot-commandes-root');
    if (!el) return;
    S.cde = S.cde || { liste: null, chargement: false, filtre: 'aexporter', q: '', sel: new Set(), imp: null };
    const C = S.cde;
    const imp = C.imp;
    const liste = C.liste || [];
    const nbAExporter = liste.filter(c => c.statut !== 'annulee' && !c.ebp_le).length;
    const sous = imp ? (imp.etat === 'lecture' ? 'lecture des PDF…' : imp.items.length + ' bon' + (imp.items.length > 1 ? 's' : '') + ' lu' + (imp.items.length > 1 ? 's' : ''))
      : (C.liste ? nbAExporter + ' à exporter dans EBP' : 'chargement…');
    _sxGarderDefilement(el);
    el.innerHTML = `<div class="sx-ecran pb-ecran">
      ${this._otEntete({ retour: this._otRetourListe(), titre: 'Commandes',
        sousTitre: 'Reconditionnement · ' + sous, large: true, bandeau: this._otNav('cde') })}
      <div class="pb-barre"><div class="pb-barre-in">${imp ? this._cdeHtmlBarreImport() : this._cdeHtmlBarreListe(nbAExporter)}</div></div>
      <main class="pb-contenu" id="cde-corps">${imp ? this._cdeHtmlImport() : this._cdeHtmlListe()}</main>
      <div class="pb-actions" id="cde-actions" ${!imp && C.sel.size ? '' : 'hidden'}>${!imp ? this._cdeHtmlActions() : ''}</div>
    </div>`;
  },

  _cdeHtmlBarreListe(nbAExporter) {
    const C = S.cde;
    const f = (cle, nom) => `<button type="button" class="pb-onglet" aria-pressed="${C.filtre === cle}" onclick="App.cdeFiltre('${cle}')">${nom}</button>`;
    return `<div class="pb-ligne">
        <label class="sx-btn sx-btn-principal cd-importer">Importer des bons de commande (PDF)…
          <input type="file" accept="application/pdf,.pdf" multiple hidden onchange="App.cdeImporter(this.files);this.value=''"></label>
        <div class="sx-recherche pb-recherche">${_OT_SVG_LOUPE}
          <label for="cd-q" class="sx-sr">Rechercher</label>
          <input id="cd-q" type="search" placeholder="N° de commande, code, n° module, agence, affaire…" value="${_otEsc(C.q)}" oninput="App.cdeRecherche(this.value)">
        </div>
        ${this._recBouton('cde')}
        <button type="button" class="pb-bouton" onclick="App._cdeCharger(true)">Actualiser</button>
      </div>
      <div class="pb-ligne pb-defile" role="group" aria-label="Filtre">
        ${f('aexporter', 'À exporter dans EBP <b>' + nbAExporter + '</b>')}${f('toutes', 'Toutes')}${f('annulees', 'Annulées')}
      </div>${this._cdeHtmlTrous()}`;
  },

  // Suites de n° d'affaire LOXAM (demande de Hugo, 26/11 puis 03/12) : « 2026-098 » (reconditionnement), « 2026-CONTA071 »,
  // « 2026-EXLM134 », « 2026-SAN045 »… — une suite par année et par préfixe. Pour chaque suite, entre le plus petit et le
  // plus grand n° connus (commandes enregistrées, hors annulées) : trous (commande oubliée ?), doublons, écritures anormales
  // (tiret manquant, année future = faute de frappe comptée dans l'année en cours, n° absent).
  _cdeSuites() {
    const an0 = String(new Date().getFullYear());
    const suites = new Map(), vus = new Map(), anomalies = [];
    (S.cde.liste || []).filter(c => c.statut !== 'annulee').forEach(c => {
      const a = String(c.affaire || '').trim();
      if (!a) return;
      // « 2026-CONTA071 » ; tolérés et signalés : « 2026CONTA071 », « 2026CONTA-071 », « 2029-CONTA078 », « 2026-CONTA »
      const m = a.toUpperCase().match(/^(\d{4})\s*(-?)\s*([A-Z]*)\s*(-?)\s*(\d*)$/);
      if (!m || !m[5]) { anomalies.push({ texte: a, pourquoi: m ? 'sans numéro' : 'illisible', cde: c.numero }); return; }
      let an = m[1];
      const pre = m[3], num = m[5], pourquoi = [];
      if (!m[2] && m[4] && pre) pourquoi.push('tiret mal placé');
      else if (!m[2]) pourquoi.push('tiret manquant');
      else if (m[4]) pourquoi.push('tiret en trop');
      if (an > an0) { pourquoi.push('année ' + an + ' ?'); an = an0; }
      if (pourquoi.length) anomalies.push({ texte: a, pourquoi: pourquoi.join(', '), cde: c.numero });
      const cle = an + '-' + pre;
      if (!suites.has(cle)) suites.set(cle, { nums: new Set(), larg: num.length });
      const s = suites.get(cle);
      s.nums.add(Number(num)); s.larg = Math.max(s.larg, num.length);
      const canon = cle + String(Number(num)).padStart(s.larg, '0');
      if (!vus.has(canon)) vus.set(canon, []);
      vus.get(canon).push(c.numero);
    });
    const trous = [];
    [...suites.keys()].sort().forEach(cle => {
      const { nums, larg } = suites.get(cle), l = [...nums].sort((a, b) => a - b);
      for (let n = l[0] + 1; n < l[l.length - 1]; n++) if (!nums.has(n)) trous.push(cle + String(n).padStart(larg, '0'));
    });
    const doublons = [...vus.entries()].filter(([, l]) => l.length > 1).map(([a, l]) => ({ affaire: a, cdes: l }));
    return { trous, doublons, anomalies, suites: [...suites.keys()].sort() };
  },
  _cdeTrous() { return this._cdeSuites().trous; },

  _cdeHtmlTrous() {
    if (!S.cde.liste) return '';
    const R = this._cdeSuites();
    if (!R.trous.length && !R.doublons.length && !R.anomalies.length) return '';
    const liste = (l, f) => l.slice(0, 30).map(f).join(', ') + (l.length > 30 ? ' … (' + l.length + ' en tout)' : '');
    return `<div class="cd-trous">
      ${R.trous.length ? `<p><b>N° d’affaire manquant${R.trous.length > 1 ? 's' : ''} :</b> ${liste(R.trous, x => _otEsc(x))}</p>` : ''}
      ${R.doublons.length ? `<p><b>N° d’affaire en double :</b> ${liste(R.doublons, d => _otEsc(d.affaire) + ' (cdes ' + _otEsc(d.cdes.join(', ')) + ')')}</p>` : ''}
      ${R.anomalies.length ? `<p><b>N° d’affaire à corriger :</b> ${liste(R.anomalies, a => '« ' + _otEsc(a.texte) + ' » ' + _otEsc(a.pourquoi) + ' (cde ' + _otEsc(a.cde) + ')')}</p>` : ''}
      <p class="cd-trous-aide">Suites surveillées : ${_otEsc(R.suites.map(s => s.endsWith('-') ? s + 'NNN' : s + '…').join(' · '))}</p>
    </div>`;
  },

  _cdeListeFiltree() {
    const C = S.cde;
    let l = C.liste || [];
    if (C.filtre === 'aexporter') l = l.filter(c => c.statut !== 'annulee' && !c.ebp_le);
    else if (C.filtre === 'annulees') l = l.filter(c => c.statut === 'annulee');
    else l = l.filter(c => c.statut !== 'annulee');
    const q = C.q.trim().toLowerCase();
    if (q) l = l.filter(c => [c.numero, c.code_planning, c.ref_module, c.client, c.destination, c.affaire]
      .some(v => String(v || '').toLowerCase().includes(q)));
    return l.slice().sort((a, b) => a.id - b.id);   // ordre d'import (= ordre des PDF), comme dans le fichier EBP
  },

  _cdeHtmlListe() {
    const C = S.cde;
    if (!C.liste) return '<div class="sx-chargement">Chargement des commandes…</div>';
    const l = this._cdeListeFiltree();
    if (!l.length) return `<div class="sx-carte"><div class="sx-vide">${C.filtre === 'aexporter' ? 'Aucune commande à exporter. « Importer des bons de commande » pour en ajouter.' : 'Aucune commande.'}</div></div>`;
    const selectionnables = l.filter(c => c.statut !== 'annulee');
    const tout = selectionnables.length && selectionnables.every(c => C.sel.has(c.id));
    return `<div class="sx-carte cd-tableau-cadre"><table class="cd-tableau">
      <thead><tr>
        <th class="cd-case">${selectionnables.length ? `<input type="checkbox" aria-label="Tout sélectionner" ${tout ? 'checked' : ''} onclick="App.cdeSelTout(this.checked)">` : ''}</th>
        <th>N° commande</th><th>Affaire</th><th>Date</th><th>Module</th><th>Agence</th><th class="cd-num">Montant HT</th><th>Prix / OT</th><th>EBP</th><th></th>
      </tr></thead><tbody>
      ${l.map(c => {
        const m = this._cdeModuleParCode(c.code_planning);
        const annulee = c.statut === 'annulee';
        const pdf = c.pdf && c.pdf.url ? `<a class="pb-doc" href="${_otEsc(c.pdf.url)}" target="_blank" rel="noopener">PDF</a>` : '';
        return `<tr class="${annulee ? 'cd-annulee' : ''}">
          <td class="cd-case">${annulee ? '' : `<input type="checkbox" ${C.sel.has(c.id) ? 'checked' : ''} aria-label="Sélectionner ${_otEsc(c.numero)}" onclick="App.cdeSel(${Number(c.id)}, this.checked)">`}</td>
          <td><b>${_otEsc(c.numero)}</b>${c.source === 'ocr' ? ' <span class="cd-badge">OCR</span>' : ''}</td>
          <td>${c.affaire ? (c.pdf && c.pdf.url ? `<a class="cd-affaire" href="${_otEsc(c.pdf.url)}" target="_blank" rel="noopener" title="PDF de la commande ${_otEsc(c.numero)}">${_otEsc(c.affaire)}</a>` : `<b>${_otEsc(c.affaire)}</b>`) : '<span class="sx-aide">—</span>'}</td>
          <td>${_otEsc(_cdeEbpDate(c.date_commande))}</td>
          <td><b>${_otEsc(c.code_planning || '—')}</b> <span class="sx-aide">${_otEsc(c.ref_module || '')}${m ? ' · ' + (m.parti ? 'parti' : 'sur parc') : ''}</span></td>
          <td><b>${_otEsc(c.client || '?')}</b>${c.destination ? `<div class="sx-aide">${_otEsc(c.destination)}</div>` : ''}</td>
          <td class="cd-num">${_cdeEuros(c.total_ht)}</td>
          <td>${this._cdeHtmlVerif(c.verif_prix)}${c.ot_numero ? `<div class="sx-aide">${/^DEV-/.test(c.ot_numero) ? 'Devis' : 'OT'} ${_otEsc(c.ot_numero)}</div>` : ''}</td>
          <td>${annulee ? `<span class="sx-aide" title="${_otEsc(c.motif_annulation || '')}">annulée</span>` : c.ebp_le ? `<span class="sx-aide">exportée le ${new Date(c.ebp_le).toLocaleDateString('fr-FR')}</span>` : '<span class="cd-aexporter">à exporter</span>'}</td>
          <td class="cd-fin">${pdf}${annulee ? '' : ` <button type="button" class="cd-lien" onclick="App.cdeModifier(${Number(c.id)})">Modifier…</button> <button type="button" class="cd-lien" onclick="App.cdeAnnuler(${Number(c.id)})">Annuler…</button>`}</td>
        </tr>`;
      }).join('')}</tbody></table></div>`;
  },

  _cdeHtmlVerif(v) {
    v = String(v || '');
    if (v === 'OK') return '<span class="cd-ok">✓ OK</span>';
    if (!v) return '<span class="sx-aide">—</span>';
    return `<span class="cd-ecart">${_otEsc(v)}</span>`;
  },

  _cdeHtmlActions() {
    const n = S.cde.sel.size;
    if (!n) return '';
    return `<div class="pb-actions-in">
      <b>${n} commande${n > 1 ? 's' : ''} sélectionnée${n > 1 ? 's' : ''}</b>
      <button type="button" class="pb-action pb-action-etape" onclick="App.cdeExporter()">Fichier d'import EBP…</button>
      <button type="button" class="pb-action pb-action-discret" onclick="App.cdeSelTout(false)">Tout désélectionner</button>
    </div>`;
  },

  cdeFiltre(f) { S.cde.filtre = f; S.cde.sel = new Set(); this._cdeRendre(); },
  cdeRecherche(v) {
    S.cde.q = v;
    const corps = document.getElementById('cde-corps');
    if (corps) corps.innerHTML = this._cdeHtmlListe();
  },
  cdeSel(id, on) {
    if (on) S.cde.sel.add(id); else S.cde.sel.delete(id);
    this._cdeMajActions();
  },
  cdeSelTout(on) {
    S.cde.sel = new Set(on ? this._cdeListeFiltree().filter(c => c.statut !== 'annulee').map(c => c.id) : []);
    const corps = document.getElementById('cde-corps');
    if (corps) corps.innerHTML = this._cdeHtmlListe();
    this._cdeMajActions();
  },
  _cdeMajActions() {
    const bar = document.getElementById('cde-actions');
    if (!bar) return;
    bar.hidden = !S.cde.sel.size;
    bar.innerHTML = this._cdeHtmlActions();
  },

  /* ─ Import : lecture des PDF ─ */

  async _cdeLibs() {
    await Promise.all([_cdeScript(CDE_LIB.pdfjs), _cdeScript(CDE_LIB.pdflib)]);
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = CDE_LIB.worker;
  },

  // recues : PDF venus de « Commandes reçues » (recues.js), rangés dans « Traités » une fois enregistrés.
  async cdeImporter(fichiers, recues = null) {
    fichiers = [...(fichiers || [])].filter(f => /\.pdf$/i.test(f.name) || f.type === 'application/pdf');
    if (!fichiers.length) return this.toast('Choisissez un ou plusieurs fichiers PDF');
    // Mails reçus avant la mise en service de la relève (26/11/2026) = reprise de l'historique, déjà saisie dans EBP
    const dejaEbp = !!(recues && recues.length && recues.every(r => r.recu && r.recu < '2026-11-26'));
    S.cde.imp = { etat: 'lecture', items: [], ignorees: [], progression: 'Chargement de la lecture des PDF…', recues, dejaEbp };
    this._cdeRendre();
    try { await this._cdeLibs(); }
    catch (e) { S.cde.imp = null; this._cdeRendre(); return this.toast(e.message, 6000); }
    const imp = S.cde.imp;
    let n = 0;
    for (const f of fichiers) {
      try { await this._cdeLireFichier(f, imp, () => { this._cdeProgression('Lecture de ' + f.name + '…'); }); }
      catch (e) { imp.ignorees.push({ fichier: f.name, page: '', raison: 'illisible : ' + e.message }); }
      n++;
    }
    // Scans : OCR de Google Drive, une commande à la fois
    const scans = imp.items.filter(it => it.source === 'ocr' && !it.texte);
    for (let i = 0; i < scans.length; i++) {
      const it = scans[i];
      this._cdeProgression('OCR des scans : ' + (i + 1) + ' / ' + scans.length + '…');
      try {
        const r = await this._otPost({ action: 'cde_ocr', pdf: it.b64, nom: it.fichier + ' p' + it.pages[0] }, 120000);
        it.texte = r.texte || '';
        if (!/commande/i.test(it.texte) && !/Total\s+HT/i.test(it.texte)) {
          imp.ignorees.push({ fichier: it.fichier, page: it.pages.join(', '), raison: 'scan sans bon de commande reconnu' });
          it.ignorer = true;
        } else it.d = _cdeAnalyser(it.texte);
      } catch (e) { it.d = _cdeAnalyser(''); it.erreurOcr = e.message; }
    }
    imp.items = imp.items.filter(it => !it.ignorer);
    imp.items.forEach(it => { it.lu = Object.assign({}, it.d); });   // valeurs lues, avant corrections
    imp.etat = 'controle';
    this._cdeProgression('Contrôle des commandes…');
    await this._cdeControler(imp.items);
    this._cdeRendre();
  },

  _cdeProgression(texte) {
    if (!S.cde.imp) return;
    S.cde.imp.progression = texte;
    const el = document.getElementById('cd-progression');
    if (el) el.textContent = texte; else this._cdeRendre();
  },

  // Une commande commence à chaque page « Bon de commande » ; une page « 2 / 2 » s'ajoute à la précédente ;
  // une page sans texte (scan) est une commande à passer à l'OCR ; une page de texte sans bon (corps de mail) est ignorée.
  async _cdeLireFichier(f, imp, tic) {
    tic();
    const octets = new Uint8Array(await f.arrayBuffer());
    const doc = await window.pdfjsLib.getDocument({ data: octets.slice(), verbosity: 0 }).promise;
    const source = await window.PDFLib.PDFDocument.load(octets, { ignoreEncryption: true });
    const groupes = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const texte = _cdeLignesPage((await (await doc.getPage(p)).getTextContent()).items);
      const suite = texte.match(/^\s*(\d+)\s*\/\s*(\d+)\s*$/m);
      if (texte.replace(/\s/g, '').length < 20) groupes.push({ pages: [p], texte: '', source: 'ocr' });
      else if (/Bon\s+de\s+commande/i.test(texte) && /Total\s+HT|Commentaires/i.test(texte)) {
        const prec = groupes[groupes.length - 1];
        if (prec && prec.source === 'texte' && suite && Number(suite[1]) > 1 && !/\bNo\s*:/i.test(texte)) { prec.pages.push(p); prec.texte += '\n' + texte; }
        else groupes.push({ pages: [p], texte, source: 'texte' });
      } else if (suite && Number(suite[1]) > 1 && groupes.length && groupes[groupes.length - 1].source === 'texte') {
        const prec = groupes[groupes.length - 1]; prec.pages.push(p); prec.texte += '\n' + texte;
      } else imp.ignorees.push({ fichier: f.name, page: String(p), raison: (texte.split('\n')[0] || '').slice(0, 70) });
    }
    for (const g of groupes) {
      const neuf = await window.PDFLib.PDFDocument.create();
      (await neuf.copyPages(source, g.pages.map(p => p - 1))).forEach(pg => neuf.addPage(pg));
      const b64 = _cdeBase64(await neuf.save());
      imp.items.push({ id: imp.items.length + 1, fichier: f.name, pages: g.pages, source: g.source, texte: g.texte, b64,
        d: g.source === 'texte' ? _cdeAnalyser(g.texte) : null, coche: false });
    }
  },

  /* ─ Import : contrôle ─ */

  async _cdeControler(items) {
    items.forEach(it => {
      it.d = it.d || _cdeAnalyser('');
      const cands = this._cdeModules(it.d.ref_module);
      it.candidats = cands;
      if (!it.codeChoisi) it.code = cands.length ? String(cands[0].d.code || '').toUpperCase() : '';
    });
    // Plusieurs passages du module au Planning : chaque passage est contrôlé (son OT, ses autres commandes),
    // puis on retient celui dont l'OT est le plus récent (n° AAMMJJ-NNNN : ordre alphabétique = ordre chronologique) ;
    // aucun OT → le passage le plus récent (actifs d'abord, puis partis du plus récent au plus ancien).
    const lignes = [];
    items.forEach(it => {
      it.debutVer = lignes.length;
      const codesCands = it.candidats.map(c => String(c.d.code || '').toUpperCase());
      it.parPassages = codesCands.length > 1 && (!it.codeChoisi || codesCands.includes(it.code));   // code tapé hors Planning : contrôlé seul
      const codes = it.parPassages ? codesCands : [it.code];
      codes.forEach(code => lignes.push({ numero: it.d.numero, ref_module: it.d.ref_module, code }));
    });
    let ver = [];
    try {
      for (let i = 0; i < lignes.length; i += 150) {
        const r = await this._otPost({ action: 'cde_verifier', lignes: lignes.slice(i, i + 150) }, 60000);
        ver = ver.concat(r.lignes || []);
      }
    } catch (e) { ver = []; this.toast('Contrôle impossible : ' + e.message, 6000); }
    items.forEach(it => {
      it.passages = null; it.passageAuto = '';
      if (it.parPassages) {
        it.passages = it.candidats.map((c, k) => {
          const v = ver[it.debutVer + k] || null, ot = v && v.ot;
          const ag = _cdeAgPlan(c);
          const cle = ot ? ((String(ot.numero || '').match(/\d{6}-\d{4}/) || [])[0] || '') : '';
          return { code: String(c.d.code || '').toUpperCase(), c, v, ot, ag, cle };
        });
        let p = it.passages.find(x => x.code === it.code) || it.passages[0];
        if (!it.codeChoisi) {
          const avecOt = it.passages.filter(x => x.cle);
          p = avecOt.length ? avecOt.reduce((a, b) => (b.cle > a.cle ? b : a)) : it.passages[0];
          it.code = p.code;
          it.passageAuto = avecOt.length ? 'ot_recent' : '';
        }
        it.ver = p.v;
      } else it.ver = ver[it.debutVer] || null;
      // Module absent du Planning : code trouvé par l'historique des OT (même n° de module)
      if (!it.code && it.ver && it.ver.ot && it.ver.ot.code) { it.code = it.ver.ot.code; it.codeParOt = true; }
      // … ou par le devis (validation de chiffrage, 2026-12-02 : établi hors Planning)
      if (!it.code && it.ver && it.ver.devis && it.ver.devis.code) { it.code = it.ver.devis.code; it.codeParDevis = true; }
      this._cdeAlertes(it);
    });
    // Le même n° deux fois dans l'import
    const vus = {};
    items.forEach(it => { if (it.d.numero) (vus[it.d.numero] = vus[it.d.numero] || []).push(it); });
    Object.values(vus).filter(l => l.length > 1).forEach(l => l.slice(1).forEach(it => {
      it.alertes.unshift({ niv: 'bloque', texte: 'En double dans cet import (même n° de commande)' }); it.coche = false; }));
  },

  _cdeAlertes(it) {
    const d = it.d, a = [];
    const bloque = t => a.push({ niv: 'bloque', texte: t }), attention = t => a.push({ niv: 'attention', texte: t }), info = t => a.push({ niv: 'info', texte: t });
    if (it.erreurOcr) bloque('OCR impossible : ' + it.erreurOcr);
    if (d.expedition) bloque('Ordre d’expédition (fournisseur MESNAGER TRANSPORTS), pas une commande de reconditionnement');
    if (!d.numero || !/^[0-9A-Za-z-]{4,20}$/.test(d.numero)) bloque('N° de commande illisible');
    if (d.total_ht == null) bloque('Montant HT illisible');
    if (!d.ref_module) attention('N° du module illisible (Commentaires)');
    if (it.ver && it.ver.deja) bloque('Déjà enregistrée' + (it.ver.deja.code ? ' (' + it.ver.deja.code + ')' : '') + ' le ' + new Date(it.ver.deja.le).toLocaleDateString('fr-FR'));
    const m = it.code ? this._cdeModuleParCode(it.code) : null;
    it.module = m;
    if (!it.code) bloque('Module introuvable au Planning, dans les OT et les devis : choisir le code (Vérifier / corriger)');
    else if (it.codeParOt) attention('Module absent du Planning — code trouvé par l’historique des OT');
    else if (it.codeParDevis) info('Matériel absent du Planning — code trouvé par le devis');
    if (it.candidats && it.candidats.length > 1 && !it.codeChoisi) {
      if (it.passageAuto === 'ot_recent') info(it.candidats.length + ' passages au Planning : ' + it.code + ' retenu (OT le plus récent)');
      else attention(it.candidats.length + ' passages de ce module au Planning : vérifier le passage (Vérifier / corriger)');
    }
    // Agence : celle de la commande, sinon celle du Planning
    const agPlan = _cdeAgPlan(m);
    if (!d.client && agPlan) { d.client = String(agPlan).padStart(4, '0'); it.clientParPlanning = true; info('Agence absente du bon : ' + d.client + ' prise au Planning'); }
    else if (!d.client) attention('Code agence absent du bon');
    else if (agPlan && _cdeAgence(agPlan) !== _cdeAgence(d.client)) attention('Agence ' + d.client + ' sur le bon, ' + agPlan + ' au Planning');
    // Prix : un matériel chiffré (devis) est comparé au DEVIS ; sinon à l'OT
    const ot = it.ver && it.ver.ot;
    const devis = it.ver && it.ver.devis;
    it.devis = devis || null;
    if (devis) {
      info('Validation de chiffrage : devis ' + devis.numero + ' (' + ({ brouillon: 'brouillon', envoye: 'envoyé', commande: 'déjà commandé' }[devis.statut] || devis.statut) + ')'
        + (devis.modele && devis.modele !== 'etabli' ? ', chiffrage indicatif' : ''));
      if (d.total_ht != null && Math.abs(Number(devis.total) - Number(d.total_ht)) > 0.01) attention('Montant ' + _cdeEuros(d.total_ht) + ' ≠ devis ' + _cdeEuros(devis.total));
      if (devis.statut === 'commande' && devis.commande_ref && devis.commande_ref !== d.numero) attention('Devis déjà commandé par la commande ' + devis.commande_ref);
      if (devis.statut === 'brouillon') attention('Devis encore en brouillon (pas envoyé à LOXAM)');
    } else if (ot && ot.total != null && d.total_ht != null) {
      if (Math.abs(Number(ot.total) - Number(d.total_ht)) > 0.01) attention('Montant ' + _cdeEuros(d.total_ht) + ' ≠ OT ' + _cdeEuros(ot.total));
      if (ot.statut === 'a_valider') info('OT comparé : fiche pas encore validée');
    } else if (it.code && !devis) attention('Aucun OT trouvé pour ce module');
    if (it.ver && it.ver.autres && it.ver.autres.length) attention('Autre commande sur ce module : ' + it.ver.autres.join(', '));
    if (m && m.parti) info('Module parti');
    else if (m && !(m.d.status && m.d.status.termine)) info('Module pas encore terminé');
    if (it.source === 'ocr') attention('Lu par OCR : vérifier les valeurs');
    it.alertes = a;
    it.bloque = a.some(x => x.niv === 'bloque');
    it.coche = !it.bloque && (it.corrige || !a.some(x => x.niv === 'attention'));
    it.verif = !it.code ? 'CODE NON TROUVE'
      : devis ? (d.total_ht != null && Math.abs(Number(devis.total) - Number(d.total_ht)) > 0.01 ? 'ECART PDF=' + d.total_ht + ' DEVIS=' + Number(devis.total) : 'OK')
      : !(ot && ot.total != null) ? 'SANS OT'
      : Math.abs(Number(ot.total) - Number(d.total_ht)) > 0.01 ? 'ECART PDF=' + d.total_ht + ' OT=' + Number(ot.total) : 'OK';
  },

  _cdeHtmlBarreImport() {
    const imp = S.cde.imp;
    if (imp.etat === 'lecture') return `<div class="pb-ligne"><span id="cd-progression" class="cd-progression">${_otEsc(imp.progression || '')}</span></div>`;
    const prets = imp.items.filter(it => it.coche && !it.bloque).length;
    const bloques = imp.items.filter(it => it.bloque).length;
    return `<div class="pb-ligne">
      <span class="cd-resume"><b>${imp.items.length}</b> bon${imp.items.length > 1 ? 's' : ''} lu${imp.items.length > 1 ? 's' : ''} ·
        <span class="cd-ok">${prets} à enregistrer</span>${bloques ? ` · <span class="cd-bloque">${bloques} bloqué${bloques > 1 ? 's' : ''}</span>` : ''}
        ${imp.ignorees.length ? ` · ${imp.ignorees.length} page${imp.ignorees.length > 1 ? 's' : ''} ignorée${imp.ignorees.length > 1 ? 's' : ''}` : ''}</span>
      <span class="cd-espace"></span>
      <label class="cd-dejaebp" title="Reprise de l’historique : commandes déjà saisies à la main dans EBP — elles n’iront pas dans « À exporter dans EBP »">
        <input type="checkbox" ${imp.dejaEbp ? 'checked' : ''} ${imp.enCours ? 'disabled' : ''} onchange="S.cde.imp.dejaEbp = this.checked"> Déjà saisies dans EBP</label>
      <button type="button" class="pb-bouton" onclick="App.cdeAbandonner()">Abandonner</button>
      <button type="button" class="sx-btn sx-btn-principal" ${prets && !imp.enCours ? '' : 'disabled'} onclick="App.cdeEnregistrer()">${imp.enCours ? 'Enregistrement…' : 'Enregistrer ' + prets + ' commande' + (prets > 1 ? 's' : '')}</button>
    </div>
    <p class="sx-aide cd-aide">Cochée d’office : lue sans alerte. Une ligne avec un point d’attention se coche à la main après vérification ; une ligne bloquée se corrige d’abord.</p>`;
  },

  _cdeHtmlImport() {
    const imp = S.cde.imp;
    if (imp.etat === 'lecture') return '<div class="sx-chargement">Lecture en cours… (les scans passent par l’OCR de Google Drive, quelques secondes chacun)</div>';
    if (!imp.items.length) return `<div class="sx-carte"><div class="sx-vide">Aucun bon de commande trouvé dans ce PDF.</div></div>${this._cdeHtmlIgnorees()}`;
    const niv = { bloque: 'cd-al-bloque', attention: 'cd-al-attention', info: 'cd-al-info' };
    return `<div class="sx-carte cd-tableau-cadre"><table class="cd-tableau">
      <thead><tr><th class="cd-case"></th><th>N° commande</th><th>Module</th><th>Agence</th><th class="cd-num">Montant HT</th><th class="cd-num">OT / devis</th><th>Contrôle</th><th></th></tr></thead><tbody>
      ${imp.items.map(it => {
        const d = it.d, ot = it.devis || (it.ver && it.ver.ot), m = it.module;
        return `<tr class="${it.bloque ? 'cd-ligne-bloquee' : ''}">
          <td class="cd-case"><input type="checkbox" ${it.coche ? 'checked' : ''} ${it.bloque || imp.enCours ? 'disabled' : ''} aria-label="Enregistrer ${_otEsc(d.numero)}" onclick="App.cdeCocher(${it.id}, this.checked)"></td>
          <td><b>${_otEsc(d.numero || '?')}</b>${it.source === 'ocr' ? ' <span class="cd-badge">OCR</span>' : ''}
            <div class="sx-aide">${_otEsc(_cdeEbpDate(d.date_commande))}${d.affaire ? ' · ' + _otEsc(d.affaire) : ''}</div></td>
          <td><b>${_otEsc(it.code || '—')}</b> <span class="sx-aide">n° ${_otEsc(d.ref_module || '?')}</span>
            ${m ? `<div class="sx-aide">${_otEsc([m.d.module, m.parti ? 'parti' : ((PB_ETAPES.find(e => e.cle === this._pbEtape(m.d, false)) || {}).nom || '')].filter(Boolean).join(' · '))}</div>` : ''}</td>
          <td>${_otEsc(d.client || '?')} <div class="sx-aide">${_otEsc(d.destination || '')}</div></td>
          <td class="cd-num">${_cdeEuros(d.total_ht)}</td>
          <td class="cd-num">${ot ? _cdeEuros(ot.total) + `<div class="sx-aide">${_otEsc(ot.numero || '')}</div>` : '—'}</td>
          <td class="cd-alertes">${it.alertes.length ? it.alertes.map(x => `<div class="${niv[x.niv]}">${_otEsc(x.texte)}</div>`).join('') : '<span class="cd-ok">✓ Conforme</span>'}
            ${it.erreurEnr ? `<div class="cd-al-bloque">Enregistrement : ${_otEsc(it.erreurEnr)}</div>` : ''}</td>
          <td class="cd-fin"><button type="button" class="cd-lien" ${imp.enCours ? 'disabled' : ''} onclick="App.cdeCorriger(${it.id})">Vérifier / corriger…</button></td>
        </tr>`;
      }).join('')}</tbody></table></div>${this._cdeHtmlIgnorees()}`;
  },

  _cdeHtmlIgnorees() {
    const ig = S.cde.imp.ignorees;
    if (!ig.length) return '';
    return `<details class="sx-carte cd-ignorees"><summary>${ig.length} page${ig.length > 1 ? 's' : ''} ignorée${ig.length > 1 ? 's' : ''} (pas un bon de commande)</summary>
      <ul>${ig.map(x => `<li>${_otEsc(x.fichier)}${x.page ? ' · page ' + _otEsc(x.page) : ''} — <span class="sx-aide">${_otEsc(x.raison)}</span></li>`).join('')}</ul></details>`;
  },

  cdeCocher(id, on) {
    const it = S.cde.imp.items.find(x => x.id === id);
    if (it && !it.bloque) it.coche = on;
    this._cdeRendre();
  },

  cdeVoirPdf(id) {
    const it = S.cde.imp.items.find(x => x.id === id);
    if (!it) return;
    const url = URL.createObjectURL(new Blob([_cdeOctets(it.b64)], { type: 'application/pdf' }));
    this._ouvrirOnglet(url, 'Bon de commande');
    setTimeout(() => URL.revokeObjectURL(url), 120000);
  },

  async cdeAbandonner() {
    const imp = S.cde.imp;
    if (imp && imp.items.some(it => !it.enregistre) && imp.etat !== 'lecture') {
      const ok = await this._otConfirmer({ titre: 'Abandonner l’import ?', texte: 'Les commandes lues et non enregistrées seront oubliées (le PDF reste sur votre appareil).', ok: 'Abandonner' });
      if (!ok) return;
    }
    S.cde.imp = null;
    this._cdeRendre();
  },

  // Aperçu du bon dans la fenêtre de correction : pages dessinées par pdf.js (déjà chargé pour la lecture),
  // ce qui marche aussi sur téléphone, où un PDF dans un cadre ne s'affiche pas toujours.
  // Aperçu d'un PDF déjà enregistré (commande ou ordre d'expédition) : lu par cmd_pdf puis dessiné comme à l'import
  // (2026-12-04 : l'aperçu Google Drive restait blanc hors session Google)
  async _cdeApercuEnregistre(type, id, cadre) {
    S.cmdPdfCache = S.cmdPdfCache || {};
    const cle = type + '-' + id;
    try {
      const b64 = S.cmdPdfCache[cle] || (S.cmdPdfCache[cle] = (await this._otPost({ action: 'cmd_pdf', type, id }, 90000)).pdf);
      if (cadre.isConnected) await this._cdeApercu({ b64 }, cadre);
    } catch (e) {
      delete S.cmdPdfCache[cle];
      if (cadre.isConnected) cadre.innerHTML = '<div class="sx-vide">Aperçu impossible (' + _otEsc(e.message) + ')</div>';
    }
  },

  /* ─ Agence LOXAM vérifiée dans l'annuaire (feuille Adresses du fichier LV/CMR, 2026-12-04) ─
     Seul le code agence se saisit ; le nom et l'adresse viennent de l'annuaire. */
  _cdeAgences() { return ((S.lvu && S.lvu.agencies) || []).filter(a => /^\d{3,4}$/.test(String(a.code || '').trim())); },
  _cdeAgAnnuaire(code) {
    const c = String(code || '').trim();
    if (!/^\d{1,4}$/.test(c)) return null;
    return this._cdeAgences().find(a => String(a.code).trim().padStart(4, '0') === c.padStart(4, '0')) || null;
  },
  _cdeCp(adresse) { const m = String(adresse || '').match(/\b(\d{5})\b/g); return m ? m[m.length - 1] : ''; },
  _cdeAgencesParCp(adresse) {
    const cp = this._cdeCp(adresse);
    return cp ? this._cdeAgences().filter(a => String(a.cp || '').trim() === cp) : [];
  },
  _cdeDestination(ag) { return ag ? (String(ag.ville || ag.nom || '').trim() + ' ' + String(ag.code).trim().padStart(4, '0')).toUpperCase() : ''; },
  // Ligne sous le champ « Code agence » : agence trouvée, ou propositions d'après le code postal de l'adresse
  _cdeHtmlAgenceVerif(code, adresse) {
    if (!this._cdeAgences().length) return '<span class="sx-aide">Annuaire des agences indisponible : code non vérifié.</span>';
    const c = String(code || '').trim();
    const ag = this._cdeAgAnnuaire(c);
    if (ag) {
      const cp = this._cdeCp(adresse);
      return `<span class="cd-ok">✓ ${_otEsc(ag.nom)}</span><span class="sx-aide"> — ${_otEsc([ag.adresse, (ag.cp + ' ' + ag.ville).trim()].filter(Boolean).join(', '))}</span>`
        + (cp && String(ag.cp || '').trim() && cp !== String(ag.cp).trim() ? `<div class="cd-al-attention">Code postal de l’adresse du bon (${_otEsc(cp)}) différent de l’agence (${_otEsc(ag.cp)}) : livraison ailleurs qu’à l’agence ?</div>` : '');
    }
    const props = this._cdeAgencesParCp(adresse);
    return (c ? `<div class="cd-al-attention">Code ${_otEsc(c)} inconnu de l’annuaire des agences</div>` : '<div class="cd-al-attention">Code agence à saisir</div>')
      + (props.length ? `<div class="sx-aide">D’après le code postal de l’adresse : ${props.map(a =>
        `<button type="button" class="cd-lien" data-ag="${_otEsc(String(a.code).trim())}">${_otEsc(String(a.code).trim() + ' ' + a.nom)}</button>`).join(' · ')}</div>` : '');
  },
  // Branche la vérification sur un champ agence (et, s'il y en a un, le champ adresse) d'une fenêtre
  _cdeBrancherAgence(voile, champAgence, champAdresse) {
    const zone = voile.querySelector('.cd-agence-verif');
    if (!zone || !champAgence) return;
    const maj = () => { zone.innerHTML = this._cdeHtmlAgenceVerif(champAgence.value, champAdresse ? champAdresse.value : ''); };
    champAgence.addEventListener('input', maj);
    if (champAdresse) champAdresse.addEventListener('input', maj);
    zone.addEventListener('click', e => {
      const b = e.target.closest('[data-ag]');
      if (!b) return;
      champAgence.value = b.dataset.ag;
      maj();
    });
    maj();
  },

  async _cdeApercu(it, cadre) {
    try {
      await this._cdeLibs();
      const doc = await window.pdfjsLib.getDocument({ data: _cdeOctets(it.b64), verbosity: 0 }).promise;
      cadre.innerHTML = '';
      const largeur = Math.max(320, cadre.clientWidth - 2);
      for (let p = 1; p <= doc.numPages; p++) {
        if (!cadre.isConnected) return;
        const page = await doc.getPage(p);
        const base = page.getViewport({ scale: 1 });
        const ech = largeur / base.width * Math.min(2, window.devicePixelRatio || 1);
        const vue = page.getViewport({ scale: ech });
        const toile = document.createElement('canvas');
        toile.width = Math.round(vue.width); toile.height = Math.round(vue.height);
        toile.className = 'cd-apercu-page';
        cadre.appendChild(toile);
        await page.render({ canvasContext: toile.getContext('2d'), viewport: vue }).promise;
      }
    } catch (e) {
      cadre.innerHTML = '<div class="sx-vide">Aperçu impossible — « Ouvrir le PDF » pour le voir dans un onglet.</div>';
    }
  },

  // Fenêtre de vérification / correction : le PDF à gauche (au-dessus sur téléphone), les champs à droite.
  async cdeCorriger(id) {
    const it = S.cde.imp.items.find(x => x.id === id);
    if (!it) return;
    const d = it.d, lu = it.lu || {};
    const cands = it.candidats || [];
    const champ = (cle, libelle, val, aide = '') => `<label class="cd-champ"><span>${libelle}</span>
      <input class="sx-champ" data-c="${cle}" value="${_otEsc(val == null ? '' : val)}" autocomplete="off">
      ${aide ? `<span class="sx-aide">${_otEsc(aide)}</span>` : ''}</label>`;
    const voile = document.createElement('div');
    voile.className = 'sx-voile';
    voile.innerHTML = `<div class="sx-fenetre pb-fenetre cd-fenetre" role="dialog" aria-modal="true" aria-labelledby="cd-cor-titre">
      <div class="cd-fenetre-pdf"><div class="cd-apercu" aria-label="Aperçu du bon de commande"><div class="sx-chargement">Aperçu du PDF…</div></div>
        <button type="button" class="cd-lien" data-pdf="1">Ouvrir le PDF dans un onglet</button></div>
      <div class="cd-fenetre-champs">
      <h3 id="cd-cor-titre">Vérifier la commande ${_otEsc(d.numero || '')}</h3>
      <p class="sx-aide">${_otEsc(it.fichier)} · page ${_otEsc(it.pages.join(', '))} · lu ${it.source === 'ocr' ? 'par OCR' : 'dans le texte du PDF'}</p>
      ${champ('numero', 'N° de commande', d.numero, lu.numero && lu.numero !== d.numero ? 'lu : ' + lu.numero : '')}
      ${champ('ref_module', 'N° du module (Commentaires)', d.ref_module, lu.ref_module && lu.ref_module !== d.ref_module ? 'lu : ' + lu.ref_module : '')}
      ${cands.length > 1 ? `<label class="cd-champ"><span>Passage au Planning</span><select class="sx-select" data-c="choix">
          ${(it.passages || cands.map(c => ({ code: String(c.d.code || '').toUpperCase(), c, ag: _cdeAgPlan(c) }))).map(p => `<option value="${_otEsc(p.code)}" ${p.code === it.code ? 'selected' : ''}>${_otEsc(p.code)} — ${p.c.parti ? 'parti le ' + _otEsc(_fmtDateShort(p.c.d.fin)) : 'sur parc'}${p.ag ? ' · ag. ' + _otEsc(p.ag) : ''} · ${p.ot ? 'OT ' + _otEsc(p.ot.numero || '') + ' ' + _otEsc(_cdeEuros(p.ot.total)) : 'sans OT'}</option>`).join('')}
        </select><span class="sx-aide">L’OT comparé est celui du passage choisi.</span></label>` : ''}
      ${champ('code', 'Code SONOTRAD du module', it.code, 'Colonne B du Planning — laisser vide pour le retrouver par le n° du module')}
      ${champ('total_ht', 'Montant HT (€)', d.total_ht == null ? '' : String(d.total_ht).replace('.', ','), lu.total_ht != null && lu.total_ht !== d.total_ht ? 'lu : ' + _cdeEuros(lu.total_ht) : '')}
      ${champ('client', 'Code agence', d.client)}
      ${champ('date_commande', 'Date de commande (jj/mm/aa)', _cdeEbpDate(d.date_commande))}
      ${champ('affaire', 'N° d’affaire', d.affaire)}
      <div class="sx-fenetre-boutons">
        <button type="button" class="sx-btn sx-btn-discret" data-r="0">Annuler</button>
        <button type="button" class="sx-btn sx-btn-principal" data-r="1">Appliquer et recontrôler</button>
      </div></div></div>`;
    const choix = await new Promise(resolve => {
      const fin = v => { voile.remove(); resolve(v); };
      voile.addEventListener('click', e => {
        if (e.target === voile) return fin(null);
        if (e.target.closest('[data-pdf]')) return this.cdeVoirPdf(id);
        const r = e.target.closest('[data-r]');
        if (!r) return;
        if (r.dataset.r === '0') return fin(null);
        const v = {};
        voile.querySelectorAll('[data-c]').forEach(x => { v[x.dataset.c] = x.value.trim(); });
        fin(v);
      });
      voile.addEventListener('change', e => {
        if (e.target.dataset.c === 'choix') voile.querySelector('[data-c="code"]').value = e.target.value;
      });
      document.body.appendChild(voile);
      voile.querySelector('[data-c="numero"]').focus({ preventScroll: true });
      this._cdeApercu(it, voile.querySelector('.cd-apercu'));
    });
    if (!choix) return;
    d.numero = choix.numero.replace(/\s+/g, '');
    d.ref_module = choix.ref_module.replace(/\s+/g, '');
    d.total_ht = _cdeNombre(choix.total_ht);
    d.client = choix.client;
    d.date_commande = _cdeDate(choix.date_commande) || d.date_commande;
    d.affaire = choix.affaire;
    it.code = choix.code.toUpperCase();
    it.codeChoisi = !!it.code;
    it.codeParOt = false;
    it.clientParPlanning = false;
    it.corrige = true;
    it.erreurEnr = '';
    await this._cdeControler([it]);
    this._cdeRendre();
  },

  /* ─ Enregistrement ─ */

  async cdeEnregistrer() {
    const imp = S.cde.imp;
    const aFaire = imp.items.filter(it => it.coche && !it.bloque && !it.enregistre);
    if (!aFaire.length || imp.enCours) return;
    imp.enCours = true;
    this._cdeRendre();
    let faits = 0; const notes = [], nouveaux = [];
    for (const it of aFaire) {
      this.toast('⏳ ' + (faits + 1) + ' / ' + aFaire.length + ' — commande ' + it.d.numero + '…', 60000);
      const d = it.d, ot = it.devis || (it.ver && it.ver.ot);   // devis : son n° (DEV-…) prend la place de l'OT comparé
      const commande = {
        numero: d.numero, date_commande: d.date_commande, quantite: d.quantite, libelle: d.libelle, total_ht: d.total_ht,
        affaire: d.affaire, ref_module: d.ref_module, destination: d.destination, client: d.client, adresse: d.adresse,
        date_souhaitee: d.date_souhaitee, code_planning: it.code, ot_numero: ot ? ot.numero : '', ot_total: ot ? ot.total : '',
        verif_prix: it.verif, source: it.corrige && it.source === 'texte' ? 'manuel' : it.source,
        // devis déjà « commandé » à la main (sans n° de commande) : rattaché aussi (2026-12-04)
        devis_id: it.devis && (it.devis.statut !== 'commande' || !it.devis.commande_ref || it.devis.commande_ref === d.numero) ? it.devis.id : '',
      };
      try {
        const r = await this._otPost({ action: 'cde_enregistrer', commande, pdf: it.b64, nom: it.fichier }, 90000);
        it.enregistre = true; faits++;
        if (r.commande && r.commande.id) nouveaux.push(r.commande.id);
        const p = String(r.planning || '');
        if (p === 'ecrit' && it.module) it.module.d.commande = d.numero;
        if (p.startsWith('autre:')) notes.push(d.numero + ' : le Planning garde la commande ' + p.slice(6));
        else if (p.startsWith('erreur:')) notes.push(d.numero + ' : Planning non mis à jour (' + p.slice(7) + ')');
        else if (p === 'absent') notes.push(d.numero + ' : module absent du Planning (commande enregistrée)');
        if (r.devis && r.devis.erreur) notes.push(d.numero + ' : devis non passé « commandé » (' + r.devis.erreur + ')');
        else if (r.devis && r.devis.numero) {
          notes.push('devis ' + r.devis.numero + ' commandé' + (r.devis.fiche ? (r.devis.fiche.existante ? ' (fiche OT déjà ouverte)' : ', fiche OT établi ouverte') : ''));
          if (S.chf) S.chf.devis = null;
          if (S.pb) S.pb.fiches = null;
        }
      } catch (e) { it.erreurEnr = e.message; }
    }
    if (imp.dejaEbp && nouveaux.length) {
      try { await this._otPost({ action: 'cde_ebp', ids: nouveaux }, 60000); notes.push('marquées « déjà dans EBP »'); }
      catch (e) { notes.push('NON marquées « déjà dans EBP » (' + e.message + ') : à cocher puis « Fichier d’import EBP » sans l’importer'); }
    }
    imp.enCours = false;
    await this._recApresEnregistrement(imp, imp.items);
    imp.items = imp.items.filter(it => !it.enregistre);
    const echecs = imp.items.filter(it => it.erreurEnr).length;
    this.toast('✓ ' + faits + ' commande' + (faits > 1 ? 's' : '') + ' enregistrée' + (faits > 1 ? 's' : '')
      + (echecs ? ' — ' + echecs + ' en échec (voir la liste)' : '') + (notes.length ? ' — ' + notes.join(' ; ') : ''), notes.length || echecs ? 12000 : 4000);
    if (!imp.items.length) { S.cde.imp = null; S.cde.filtre = 'aexporter'; }
    await this._cdeCharger(true);
    this._cdeRendre();
  },

  // Correction d'une commande enregistrée (2026-12-03) : n° d'affaire, dates, agence — sans annuler ni réimporter
  async cdeModifier(id) {
    const c = (S.cde.liste || []).find(x => x.id === id);
    if (!c) return;
    await this._bcbEnsureAgencies();
    const val = await new Promise(resolve => {
      const voile = document.createElement('div');
      voile.className = 'sx-voile';
      // PDF enregistré affiché à côté des champs, comme la fenêtre « Vérifier / corriger » (2026-12-04)
      const pdfId = c.pdf && (c.pdf.id || (String(c.pdf.url || '').match(/[-\w]{25,}/) || [])[0]);
      voile.innerHTML = `<div class="sx-fenetre pb-fenetre${pdfId ? ' cd-fenetre' : ''}" role="dialog" aria-modal="true" aria-labelledby="cd-mo-titre">
        ${pdfId ? `<div class="cd-fenetre-pdf"><div class="cd-apercu" aria-label="PDF de la commande ${_otEsc(c.numero)}"><div class="sx-chargement">Aperçu du PDF…</div></div></div><div class="cd-fenetre-champs">` : ''}
        <h3 id="cd-mo-titre">Modifier la commande ${_otEsc(c.numero)}</h3>
        <p class="sx-aide">${_otEsc([c.code_planning, c.ref_module, _cdeEuros(c.total_ht)].filter(Boolean).join(' · '))}
          ${c.pdf && c.pdf.url ? ` · <a href="${_otEsc(c.pdf.url)}" target="_blank" rel="noopener">voir le PDF</a>` : ''}</p>
        <label class="cd-champ"><span>N° d’affaire</span><input class="sx-champ" id="cd-mo-aff" value="${_otEsc(c.affaire || '')}" placeholder="2026-098 ou 2026-CONTA071"></label>
        <label class="cd-champ"><span>Date de commande</span><input class="sx-champ" type="date" id="cd-mo-dc" value="${_otEsc(c.date_commande || '')}"></label>
        <label class="cd-champ"><span>Date souhaitée de livraison</span><input class="sx-champ" type="date" id="cd-mo-ds" value="${_otEsc(c.date_souhaitee || '')}"></label>
        <label class="cd-champ"><span>Agence (4 chiffres)</span><input class="sx-champ" id="cd-mo-cl" inputmode="numeric" maxlength="4" value="${_otEsc(c.client || '')}"><span class="cd-agence-verif"></span></label>
        ${c.ebp_le ? `<div class="sx-bandeau sx-bandeau-attention">Déjà exportée dans EBP le ${_otEsc(new Date(c.ebp_le).toLocaleDateString('fr-FR'))} : corrigez aussi la facture dans EBP.</div>` : ''}
        <span class="sx-aide">N° de commande, module et montant ne se modifient pas ici : en cas d’erreur, annuler puis réimporter.</span>
        <div class="sx-fenetre-boutons">
          <button type="button" class="sx-btn sx-btn-discret" data-r="0">Retour</button>
          <button type="button" class="sx-btn sx-btn-principal" data-r="1">Enregistrer</button>
        </div>${pdfId ? '</div>' : ''}</div>`;
      const fin = v => { voile.remove(); resolve(v); };
      voile.addEventListener('click', e => {
        if (e.target === voile) return fin(null);
        const r = e.target.closest('[data-r]');
        if (!r) return;
        if (r.dataset.r === '0') return fin(null);
        const q = s => voile.querySelector(s).value.trim();
        fin({ affaire: q('#cd-mo-aff').toUpperCase().replace(/\s+/g, ''), date_commande: q('#cd-mo-dc'), date_souhaitee: q('#cd-mo-ds'), client: q('#cd-mo-cl') });
      });
      document.body.appendChild(voile);
      voile.querySelector('#cd-mo-aff').focus();
      this._cdeBrancherAgence(voile, voile.querySelector('#cd-mo-cl'), null);
      if (pdfId) this._cdeApercuEnregistre('cde', c.id, voile.querySelector('.cd-apercu'));
    });
    if (!val) return;
    try {
      const r = await this._otPost({ action: 'cde_modifier', id: c.id, commande: val }, 60000);
      Object.assign(c, r.commande || {});
      this.toast('✓ Commande ' + c.numero + ' modifiée' + (c.ebp_le ? ' — pensez à EBP' : ''), 4000);
    } catch (e) { this.toast('Modification impossible : ' + e.message, 6000); }
    this._cdeRendre();
  },

  async cdeAnnuler(id) {
    const c = (S.cde.liste || []).find(x => x.id === id);
    if (!c) return;
    const motif = await new Promise(resolve => {
      const voile = document.createElement('div');
      voile.className = 'sx-voile';
      voile.innerHTML = `<div class="sx-fenetre pb-fenetre" role="dialog" aria-modal="true" aria-labelledby="cd-an-titre">
        <h3 id="cd-an-titre">Annuler la commande ${_otEsc(c.numero)} ?</h3>
        <p class="sx-aide">La ligne reste visible (« Annulées ») et le n° peut être réimporté. Le Planning n’est pas modifié.</p>
        <label class="cd-champ"><span>Motif</span><input class="sx-champ" id="cd-an-motif" placeholder="ex. erreur de lecture, commande remplacée…"></label>
        <div class="sx-fenetre-boutons">
          <button type="button" class="sx-btn sx-btn-discret" data-r="0">Retour</button>
          <button type="button" class="sx-btn sx-btn-principal" data-r="1">Annuler la commande</button>
        </div></div>`;
      const fin = v => { voile.remove(); resolve(v); };
      voile.addEventListener('click', e => {
        if (e.target === voile) return fin(null);
        const r = e.target.closest('[data-r]');
        if (!r) return;
        if (r.dataset.r === '0') return fin(null);
        const m = voile.querySelector('#cd-an-motif').value.trim();
        if (!m) { voile.querySelector('#cd-an-motif').focus(); return; }
        fin(m);
      });
      document.body.appendChild(voile);
      voile.querySelector('#cd-an-motif').focus();
    });
    if (!motif) return;
    try {
      const r = await this._otPost({ action: 'cde_annuler', id, motif }, 60000);
      const p = String(r.planning || '');
      const m = this._cdeModuleParCode(c.code_planning);
      if (p === 'retire' && m) m.d.commande = '';
      this.toast('Commande ' + c.numero + ' annulée' + (p === 'garde_lv' ? ' — le Planning la garde (LV déjà faite)' : p === 'retire' ? ' — retirée du Planning' : ''), 5000);
      S.cde.sel.delete(id);
      await this._cdeCharger(true);
    } catch (e) { this.toast('Annulation impossible : ' + e.message, 6000); }
  },

  /* ─ Export EBP ─ */

  async cdeExporter() {
    const choisies = (S.cde.liste || []).filter(c => S.cde.sel.has(c.id) && c.statut !== 'annulee').sort((a, b) => a.id - b.id);
    if (!choisies.length) return;
    const deja = choisies.filter(c => c.ebp_le).length;
    const ecarts = choisies.filter(c => c.verif_prix && c.verif_prix !== 'OK');
    const voile = document.createElement('div');
    voile.className = 'sx-voile';
    voile.innerHTML = `<div class="sx-fenetre pb-fenetre" role="dialog" aria-modal="true" aria-labelledby="cd-ebp-titre">
      <h3 id="cd-ebp-titre">Fichier d’import EBP — ${choisies.length} commande${choisies.length > 1 ? 's' : ''}</h3>
      <p class="sx-aide">Même format que le lecteur de commandes : CSV pour EBP (Windows-1252, « ; »), et la même chose en Excel pour contrôle.</p>
      ${deja ? `<p class="cd-al-attention">${deja} déjà exportée${deja > 1 ? 's' : ''} : attention au double import dans EBP.</p>` : ''}
      ${ecarts.length ? `<div class="cd-al-attention">Vérif prix à revoir :<ul>${ecarts.map(c => `<li>${_otEsc(c.numero)} (${_otEsc(c.code_planning || '?')}) : ${_otEsc(c.verif_prix)}</li>`).join('')}</ul></div>` : '<p class="cd-ok">Tous les prix correspondent aux OT.</p>'}
      <label class="pb-et-decote"><input type="checkbox" id="cd-ebp-marquer" checked> Marquer comme exportées au téléchargement du CSV</label>
      <div class="sx-fenetre-boutons">
        <button type="button" class="sx-btn sx-btn-discret" data-r="0">Fermer</button>
        <button type="button" class="sx-btn sx-btn-discret" data-r="xlsx">Excel (.xlsx)</button>
        <button type="button" class="sx-btn sx-btn-principal" data-r="csv">CSV pour EBP</button>
      </div></div>`;
    const horo = new Date(), p2 = n => String(n).padStart(2, '0');
    const nom = 'import_EBP_' + horo.getFullYear() + p2(horo.getMonth() + 1) + p2(horo.getDate()) + '_' + p2(horo.getHours()) + p2(horo.getMinutes()) + p2(horo.getSeconds());
    let marque = false;
    voile.addEventListener('click', async e => {
      if (e.target === voile) return voile.remove();
      const r = e.target.closest('[data-r]');
      if (!r) return;
      if (r.dataset.r === '0') return voile.remove();
      if (r.dataset.r === 'xlsx') return this._cdeTelecharger(this._cdeEbpXlsx(choisies), nom + '.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      this._cdeTelecharger(_cdeEbpCsv(choisies), nom + '.csv', 'text/csv;charset=windows-1252');
      if (!marque && voile.querySelector('#cd-ebp-marquer').checked) {
        marque = true;
        try {
          const res = await this._otPost({ action: 'cde_ebp', ids: choisies.map(c => c.id) }, 60000);
          this.toast('✓ ' + res.nb + ' commande' + (res.nb > 1 ? 's' : '') + ' marquée' + (res.nb > 1 ? 's' : '') + ' exportée' + (res.nb > 1 ? 's' : ''), 4000);
          S.cde.sel = new Set();
          this._cdeCharger(true);
        } catch (err) { marque = false; this.toast('CSV téléchargé, mais marquage impossible : ' + err.message, 8000); }
      }
    });
    document.body.appendChild(voile);
  },

  // Même contenu que le CSV, colonnes au même format que le .xlsx v6 (n° de commande, réf. module, à facturer en texte).
  _cdeEbpXlsx(commandes) {
    const ws = XLSX.utils.aoa_to_sheet([CDE_EBP_ENTETE].concat(_cdeEbpLignes(commandes)));
    const texte = [3, 8, 10, 11];   // N° commande, réf. module, A facturer, Client : texte (zéros de tête gardés)
    for (let r = 1; r <= commandes.length; r++) texte.forEach(c => {
      const ref = XLSX.utils.encode_cell({ r, c });
      if (ws[ref]) { ws[ref].t = 's'; ws[ref].z = '@'; }
    });
    ws['!cols'] = [14, 13, 22, 14, 14, 10, 12, 18, 14, 22, 12, 10, 55].map(w => ({ wch: w }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Commandes');
    return XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  },

  _cdeTelecharger(donnees, nom, type) {
    const url = URL.createObjectURL(new Blob([donnees], { type }));
    const a = document.createElement('a');
    a.href = url; a.download = nom;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  },
});
