// ═══════════════════════════════════════════════════════════════════════════════
// QR CODE côté navigateur (2026-12-10) — copie de sonotrad-scripts/masterfile/ot_qr.js (lignes 9-200 : matrice seule).
// Sert au bandeau SONOTRAD des bons de commande imprimés depuis Facturation : QR vers le dossier Drive du module.
//   _qrMatrice(texte) → { taille, m: [[bool]] }  (mode octets UTF-8, correction M, versions 1 à 10)
// ═══════════════════════════════════════════════════════════════════════════════
var _QR_ECC_M = [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26];   // codes correcteurs par bloc, niveau M
var _QR_BLOCS_M = [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5];          // nombre de blocs, niveau M

function _qrUtf8(s) {
  var o = [];
  for (var i = 0; i < s.length; i++) {
    var c = s.charCodeAt(i);
    if (c >= 0xD800 && c <= 0xDBFF && i + 1 < s.length) { c = 0x10000 + ((c - 0xD800) << 10) + (s.charCodeAt(++i) - 0xDC00); }
    if (c < 0x80) o.push(c);
    else if (c < 0x800) o.push(0xC0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) o.push(0xE0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else o.push(0xF0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return o;
}

function _qrModulesBruts(v) {
  var r = (16 * v + 128) * v + 64;
  if (v >= 2) { var na = Math.floor(v / 7) + 2; r -= (25 * na - 10) * na - 55; if (v >= 7) r -= 36; }
  return r;
}
function _qrOctetsDonnees(v) { return Math.floor(_qrModulesBruts(v) / 8) - _QR_ECC_M[v] * _QR_BLOCS_M[v]; }

// Reed-Solomon sur GF(256), polynôme 0x11D
function _qrMul(x, y) {
  var z = 0;
  for (var i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11D); z ^= ((y >>> i) & 1) * x; }
  return z & 0xFF;
}
function _qrDiviseur(deg) {
  var r = []; for (var i = 0; i < deg - 1; i++) r.push(0); r.push(1);
  var root = 1;
  for (var i = 0; i < deg; i++) {
    for (var j = 0; j < r.length; j++) { r[j] = _qrMul(r[j], root); if (j + 1 < r.length) r[j] ^= r[j + 1]; }
    root = _qrMul(root, 0x02);
  }
  return r;
}
function _qrReste(data, div) {
  var r = div.map(function() { return 0; });
  data.forEach(function(b) {
    var f = b ^ r.shift(); r.push(0);
    div.forEach(function(c, i) { r[i] ^= _qrMul(c, f); });
  });
  return r;
}

function _qrMatrice(texte) {
  var octets = _qrUtf8(String(texte));
  var v = 1;
  for (; v <= 10; v++) {
    var bitsCompte = v <= 9 ? 8 : 16;
    if (4 + bitsCompte + octets.length * 8 <= _qrOctetsDonnees(v) * 8) break;
  }
  if (v > 10) throw new Error('Lien trop long pour le QR code (' + octets.length + ' octets)');

  // Données : mode octets (0100), longueur, octets, terminateur, remplissage 0xEC / 0x11
  var bits = [];
  var ajouter = function(val, n) { for (var i = n - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
  ajouter(4, 4); ajouter(octets.length, v <= 9 ? 8 : 16);
  octets.forEach(function(b) { ajouter(b, 8); });
  var cap = _qrOctetsDonnees(v) * 8;
  ajouter(0, Math.min(4, cap - bits.length));
  ajouter(0, (8 - bits.length % 8) % 8);
  for (var pad = 0xEC; bits.length < cap; pad ^= 0xEC ^ 0x11) ajouter(pad, 8);
  var donnees = [];
  for (var i = 0; i < bits.length; i += 8) { var b = 0; for (var k = 0; k < 8; k++) b = (b << 1) | bits[i + k]; donnees.push(b); }

  // Blocs + codes correcteurs, entrelacés
  var nb = _QR_BLOCS_M[v], ecc = _QR_ECC_M[v], brut = Math.floor(_qrModulesBruts(v) / 8);
  var nbCourts = nb - brut % nb, lgCourt = Math.floor(brut / nb), div = _qrDiviseur(ecc), blocs = [];
  for (var i = 0, pos = 0; i < nb; i++) {
    var dat = donnees.slice(pos, pos + lgCourt - ecc + (i < nbCourts ? 0 : 1));
    pos += dat.length;
    var blk = dat.concat(_qrReste(dat, div));
    if (i < nbCourts) blk.splice(lgCourt - ecc, 0, -1);
    blocs.push(blk);
  }
  var tout = [];
  for (var i = 0; i < blocs[0].length; i++) blocs.forEach(function(blk, j) { if (i !== lgCourt - ecc || j >= nbCourts) tout.push(blk[i]); });

  // Motifs fixes
  var taille = v * 4 + 17, m = [], fct = [];
  for (var y = 0; y < taille; y++) { m.push([]); fct.push([]); for (var x = 0; x < taille; x++) { m[y].push(false); fct[y].push(false); } }
  var poser = function(x, y, noir) { m[y][x] = noir; fct[y][x] = true; };
  for (var i = 0; i < taille; i++) { poser(6, i, i % 2 === 0); poser(i, 6, i % 2 === 0); }
  var reperage = function(cx, cy) {
    for (var dy = -4; dy <= 4; dy++) for (var dx = -4; dx <= 4; dx++) {
      var d = Math.max(Math.abs(dx), Math.abs(dy)), x = cx + dx, y = cy + dy;
      if (x >= 0 && x < taille && y >= 0 && y < taille) poser(x, y, d !== 2 && d !== 4);
    }
  };
  reperage(3, 3); reperage(taille - 4, 3); reperage(3, taille - 4);
  if (v >= 2) {
    var na = Math.floor(v / 7) + 2, pas = Math.ceil((v * 4 + 4) / (na * 2 - 2)) * 2, posA = [6];
    for (var p = taille - 7; posA.length < na; p -= pas) posA.splice(1, 0, p);
    posA.forEach(function(ay, a) {
      posA.forEach(function(ax, b) {
        if ((a === 0 && b === 0) || (a === 0 && b === na - 1) || (a === na - 1 && b === 0)) return;
        for (var dy = -2; dy <= 2; dy++) for (var dx = -2; dx <= 2; dx++)
          poser(ax + dx, ay + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
      });
    });
  }
  var format = function(masque) {
    var d = (0 << 3) | masque, r = d;                        // niveau M = 00
    for (var i = 0; i < 10; i++) r = (r << 1) ^ ((r >>> 9) * 0x537);
    var f = ((d << 10) | r) ^ 0x5412, bit = function(i) { return ((f >>> i) & 1) !== 0; };
    for (var i = 0; i <= 5; i++) poser(8, i, bit(i));
    poser(8, 7, bit(6)); poser(8, 8, bit(7)); poser(7, 8, bit(8));
    for (var i = 9; i < 15; i++) poser(14 - i, 8, bit(i));
    for (var i = 0; i < 8; i++) poser(taille - 1 - i, 8, bit(i));
    for (var i = 8; i < 15; i++) poser(8, taille - 15 + i, bit(i));
    poser(8, taille - 8, true);
  };
  format(0);                                                  // réserve les cases (réécrites avec le bon masque)
  if (v >= 7) {
    var r = v;
    for (var i = 0; i < 12; i++) r = (r << 1) ^ ((r >>> 11) * 0x1F25);
    var vb = (v << 12) | r;
    for (var i = 0; i < 18; i++) {
      var noir = ((vb >>> i) & 1) !== 0, a = taille - 11 + i % 3, b = Math.floor(i / 3);
      poser(a, b, noir); poser(b, a, noir);
    }
  }

  // Placement en zigzag
  var n = 0;
  for (var droite = taille - 1; droite >= 1; droite -= 2) {
    if (droite === 6) droite = 5;
    for (var vert = 0; vert < taille; vert++) for (var j = 0; j < 2; j++) {
      var x = droite - j, monte = ((droite + 1) & 2) === 0, y = monte ? taille - 1 - vert : vert;
      if (!fct[y][x] && n < tout.length * 8) { m[y][x] = ((tout[n >>> 3] >>> (7 - (n & 7))) & 1) !== 0; n++; }
    }
  }

  // Masque : celui qui pénalise le moins
  var appliquer = function(k) {
    for (var y = 0; y < taille; y++) for (var x = 0; x < taille; x++) {
      if (fct[y][x]) continue;
      var inv;
      switch (k) {
        case 0: inv = (x + y) % 2 === 0; break;
        case 1: inv = y % 2 === 0; break;
        case 2: inv = x % 3 === 0; break;
        case 3: inv = (x + y) % 3 === 0; break;
        case 4: inv = (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0; break;
        case 5: inv = x * y % 2 + x * y % 3 === 0; break;
        case 6: inv = (x * y % 2 + x * y % 3) % 2 === 0; break;
        default: inv = ((x + y) % 2 + x * y % 3) % 2 === 0;
      }
      if (inv) m[y][x] = !m[y][x];
    }
  };
  var penalite = function() {
    var p = 0, noirs = 0;
    var lignes = function(get) {
      for (var a = 0; a < taille; a++) {
        var suite = 1;
        for (var b = 1; b <= taille; b++) {
          if (b < taille && get(a, b) === get(a, b - 1)) suite++;
          else { if (suite >= 5) p += 3 + (suite - 5); suite = 1; }
        }
        for (var b = 0; b + 11 <= taille; b++) {       // 1011101 bordé de 4 clairs (d'un côté ou de l'autre)
          var s = ''; for (var t = 0; t < 11; t++) s += get(a, b + t) ? '1' : '0';
          if (s === '10111010000' || s === '00001011101') p += 40;
        }
      }
    };
    lignes(function(a, b) { return m[a][b]; });
    lignes(function(a, b) { return m[b][a]; });
    for (var y = 0; y < taille - 1; y++) for (var x = 0; x < taille - 1; x++) {
      var c = m[y][x];
      if (c === m[y][x + 1] && c === m[y + 1][x] && c === m[y + 1][x + 1]) p += 3;
    }
    for (var y = 0; y < taille; y++) for (var x = 0; x < taille; x++) if (m[y][x]) noirs++;
    var tot = taille * taille;
    p += Math.floor(Math.abs(noirs * 20 - tot * 10) / tot) * 10;
    return p;
  };
  var meilleur = 0, minP = Infinity;
  for (var k = 0; k < 8; k++) {
    appliquer(k); format(k);
    var pk = penalite();
    if (pk < minP) { minP = pk; meilleur = k; }
    appliquer(k);                                             // XOR : annule
  }
  appliquer(meilleur); format(meilleur);
  return { taille: taille, version: v, masque: meilleur, m: m };
}

