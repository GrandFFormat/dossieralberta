// Lecture des fiches PDF du registre des lobbyistes de l'Alberta (scrapers/lobby.js).
//
// Les fiches sortent toutes du même moteur (Apache FOP) : polices standard, encodage WinAnsi, un flux
// compressé par page. On lit ces flux nous-mêmes plutôt que de passer par pdftotext : la version de
// pdftotext n'est pas la même sur l'ordi de Martin (xpdf) et sur GitHub (poppler), et les deux mêlent
// les colonnes du tableau « Lobbying Activity » quand un sujet passe d'une page à l'autre. Ici, chaque
// ligne garde sa page, sa position et sa graisse : le texte d'un sujet est la colonne de droite, et son
// titre (« Legislative Proposal, Bill or Resolution: Bill 52 ») est en gras.

import { inflateSync, constants } from 'node:zlib';

// WinAnsi → Unicode pour les octets 128-159 (le reste est du Latin-1).
const WIN = { 128: '€', 130: '‚', 131: 'ƒ', 132: '„', 133: '…', 134: '†', 135: '‡', 136: 'ˆ', 137: '‰', 138: 'Š', 139: '‹', 140: 'Œ', 142: 'Ž', 145: '‘', 146: '’', 147: '“', 148: '”', 149: '•', 150: '–', 151: '—', 152: '˜', 153: '™', 154: 'š', 155: '›', 156: 'œ', 158: 'ž', 159: 'Ÿ' };
const winAnsi = (code) => WIN[code] ?? String.fromCharCode(code);

/** Le contenu d'une chaîne PDF littérale « (…) », échappements compris. */
function chaine(s) {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c !== '\\') { out += winAnsi(c.charCodeAt(0)); continue; }
    const n = s[++i];
    if (/[0-7]/.test(n)) {
      let oct = n;
      while (oct.length < 3 && /[0-7]/.test(s[i + 1])) oct += s[++i];
      out += winAnsi(parseInt(oct, 8));
    } else out += { n: '\n', r: '', t: ' ', b: '', f: '' }[n] ?? n;
  }
  return out;
}

const fois = (a, b) => [
  a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3],
  a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3],
  a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5],
];

/** Les lignes d'un flux de page : { x, y, gras, texte } en points, origine en haut à gauche. */
function lignesDuFlux(flux, page, hauteur) {
  const lignes = [];
  let ctm = [1, 0, 0, 1, 0, 0];
  const pile = [];
  let police = '';
  const pilePolice = [];
  const nombres = [];
  // Jetons : chaînes (…), tableaux […] (pour TJ), noms /X, nombres, opérateurs.
  const jeton = /\((?:\\[\s\S]|[^\\)])*\)|\[(?:\((?:\\[\s\S]|[^\\)])*\)|[^\]])*\]|\/[^\s/[\]()<>]+|-?\d*\.?\d+|[A-Za-z'"*]+/g;
  let m;
  let tm = null;
  while ((m = jeton.exec(flux))) {
    const t = m[0];
    if (/^-?\d*\.?\d+$/.test(t)) { nombres.push(Number(t)); continue; }
    if (t[0] === '/') { nombres.push(t); continue; }
    if (t[0] === '(' || t[0] === '[') { nombres.push(t); continue; }
    switch (t) {
      case 'q': pile.push(ctm); pilePolice.push(police); break;
      case 'Q': ctm = pile.pop() ?? [1, 0, 0, 1, 0, 0]; police = pilePolice.pop() ?? police; break;
      case 'cm': ctm = fois(nombres.slice(-6), ctm); break;
      case 'Tf': police = String(nombres.at(-2)); break;
      case 'Tm': tm = nombres.slice(-6); break;
      case 'Tj': case 'TJ': {
        const brut = nombres.at(-1);
        const morceaux = t === 'Tj' ? [brut] : (String(brut).match(/\((?:\\[\s\S]|[^\\)])*\)/g) ?? []);
        const texte = morceaux.map((p) => chaine(p.slice(1, -1))).join('');
        const pos = fois(tm ?? [1, 0, 0, 1, 0, 0], ctm);
        lignes.push({ page, x: pos[4], y: hauteur - pos[5], gras: police === '/F3', texte });
        break;
      }
      default: break;
    }
    nombres.length = 0;
  }
  return lignes;
}

/** Toutes les lignes d'une fiche, page par page, dans l'ordre du document. */
export function lignesDuPdf(octets) {
  const s = Buffer.from(octets).toString('latin1');
  const objets = new Map();
  for (const m of s.matchAll(/(\d+) 0 obj\b([\s\S]*?)endobj/g)) objets.set(Number(m[1]), { debut: m.index, corps: m[2] });
  const racine = s.match(/\/Type\s*\/Pages[\s\S]*?\/Kids\s*\[([^\]]*)\]/);
  if (!racine) throw new Error('PDF sans arbre de pages');
  const pages = [...racine[1].matchAll(/(\d+) 0 R/g)].map((x) => Number(x[1]));
  const lignes = [];
  pages.forEach((num, i) => {
    const corps = objets.get(num)?.corps ?? '';
    const hauteur = Number(corps.match(/\/MediaBox\s*\[\s*[\d.]+\s+[\d.]+\s+[\d.]+\s+([\d.]+)/)?.[1] ?? 792);
    const contenus = [...(corps.match(/\/Contents\s*(\[[^\]]*\]|\d+ 0 R)/)?.[1] ?? '').matchAll(/(\d+) 0 R/g)].map((x) => Number(x[1]));
    for (const c of contenus) {
      const obj = objets.get(c);
      if (!obj) continue;
      const debutFlux = s.indexOf('stream', obj.debut) + 'stream'.length;
      const ouvre = s[debutFlux] === '\r' ? debutFlux + 2 : debutFlux + 1;
      const fin = s.indexOf('endstream', ouvre);
      const flux = /FlateDecode/.test(obj.corps.slice(0, obj.corps.indexOf('stream')))
        ? inflateSync(Buffer.from(octets).subarray(ouvre, fin), { finishFlush: constants.Z_SYNC_FLUSH }).toString('latin1')
        : s.slice(ouvre, fin);
      // Le flux de FOP retourne l'axe vertical (« 1 0 0 -1 0 792 cm ») : y part déjà du haut.
      lignes.push(...lignesDuFlux(flux, i + 1, 0).map((l) => ({ ...l, y: -l.y })));
    }
  });
  return lignes;
}
