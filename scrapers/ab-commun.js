// Ce que les scrapers de l’Alberta partagent (repris de ceux du Nouveau-Brunswick, 3 déc. 2026).
//
// Règle n° 1 : jamais de donnée inventée, jamais de protection contournée. Le robot se présente
// pour ce qu'il est (USER_AGENT). Un 403, un 404 ou un défi anti-robot est une réponse : lire()
// lève une erreur, le scraper s'arrête sans écrire et les données de la veille restent.
//
// assembly.ab.ca : le robots.txt ne contient qu'un Sitemap (relu le 3 déc. 2026, rien d'interdit,
// pas de crawl-delay). Par politesse, on garde dix secondes entre deux lectures, en file.
// docs.assembly.ab.ca (les PDF) passe par la même file. Usage commercial permis par l'Assemblée
// (Martin, 3 déc. 2026). Avant la première lecture d'un domaine, son robots.txt est lu, et toute
// adresse qu'il interdit est refusée dans le code : une erreur de programmation ne peut pas le
// violer en silence. Une seule reprise, et seulement pour une panne réseau passagère.

import { load } from 'cheerio';

export const USER_AGENT =
  'dossier-alberta-scraper/0.1 (projet citoyen independant; +https://github.com/GrandFFormat/dossieralberta)';
export const HOTE = 'https://www.assembly.ab.ca';
const DELAI_MS = 10_000;

const dormir = (ms) => new Promise((ok) => setTimeout(ok, ms));
let derniere = 0;
let file = Promise.resolve();

// --- Le garde-fou robots.txt ----------------------------------------------------------------
const robots = new Map();   // origine → { interdits: [préfixes], delai }
async function reglesDe(origine) {
  if (robots.has(origine)) return robots.get(origine);
  const res = await fetch(`${origine}/robots.txt`, { headers: { 'User-Agent': USER_AGENT } });
  const regles = { interdits: [], delai: DELAI_MS };
  if (res.ok) {
    let pourNous = false;
    for (const brut of (await res.text()).split(/\r?\n/)) {
      const ligne = brut.replace(/#.*/, '').trim();
      const [cle, ...reste] = ligne.split(':');
      const val = reste.join(':').trim();
      if (/^user-agent$/i.test(cle)) pourNous = val === '*' || /dossier/i.test(val);
      else if (pourNous && /^disallow$/i.test(cle) && val) regles.interdits.push(val);
      else if (pourNous && /^crawl-delay$/i.test(cle) && Number(val)) regles.delai = Math.max(DELAI_MS, Number(val) * 1000);
    }
  }
  robots.set(origine, regles);
  return regles;
}

function interdit(regles, chemin) {
  return regles.interdits.some((motif) => {
    const re = new RegExp('^' + motif.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$'));
    return re.test(chemin);
  });
}

/**
 * Lit une adresse d'assembly.ab.ca (ou d'un autre domaine permis), en file, au rythme demandé.
 * @param {string} chemin  chemin absolu sur assembly.ab.ca, ou adresse complète
 * @param {{ binaire?: boolean }} options
 */
export function lire(chemin, options = {}) {
  const url = new URL(chemin.startsWith('http') ? chemin : HOTE + chemin);
  const tache = file.then(async () => {
    const regles = await reglesDe(url.origin);
    if (interdit(regles, url.pathname + url.search)) {
      throw new Error(`${url} : interdit par le robots.txt de ${url.host} — on ne le lit pas`);
    }
    const attente = regles.delai - (Date.now() - derniere);
    if (attente > 0) await dormir(attente);
    // Jusqu'à 3 essais, une minute d'écart, si la connexion coupe ou si le site répond 429 ou 5xx
    // (panne passagère : les 9 et 19 déc. 2026, trois sections ont sauté pour la journée). Jamais
    // sur un 403 ou un défi anti-robot : on ne le contourne pas.
    let res;
    for (let essai = 1; ; essai++) {
      derniere = Date.now();
      try {
        res = await fetch(url, { headers: { 'User-Agent': USER_AGENT }, redirect: 'follow' });
        if ((res.status === 429 || res.status >= 500) && essai < 3) {
          console.warn(`  ${url} : HTTP ${res.status}, nouvel essai dans une minute`);
          await dormir(60000);
          continue;
        }
        break;
      } catch (e) {
        if (essai >= 3) throw new Error(`${url} : ${e.message}`);
        console.warn(`  ${url} : ${e.message}, nouvel essai dans une minute`);
        await dormir(60000);
      }
    }
    const octets = Buffer.from(await res.arrayBuffer());
    const debut = octets.subarray(0, 4000).toString('latin1');
    const defi = Boolean(res.headers.get('cf-mitigated')) || /Just a moment\.\.\.|cf-chl|challenge-platform|Attention Required/i.test(debut);
    if (!res.ok || defi) {
      throw new Error(`${url} : HTTP ${res.status}${defi ? ' (défi anti-robot — on ne le contourne pas)' : ''}`);
    }
    if (options.binaire) return octets;
    // Les textes des projets de loi sont en ISO-8859-1 ; les pages du site en UTF-8. On suit ce
    // que la réponse déclare.
    const latin = /charset=(iso-8859-1|windows-1252)/i.test(res.headers.get('content-type') || '')
      || /charset=["']?(iso-8859-1|windows-1252)/i.test(debut);
    return octets.toString(latin ? 'latin1' : 'utf8');
  });
  file = tache.catch(() => {});
  return tache;
}

export const lirePage = async (chemin) => load(await lire(chemin));

/** Texte lisible d'un bout de HTML : une seule espace, entités résolues. */
export function texte(html) {
  return String(html ?? '')
    .replace(/<sup>([\s\S]*?)<\/sup>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'")
    .replace(/&#(\d+);/g, (m, d) => String.fromCodePoint(+d))
    .replace(/&#x([0-9a-f]+);/gi, (m, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/\s+/g, ' ')
    .trim();
}

/** Les liens de l'Assemblée utilisent parfois des antislashs (LADDAR_files\docs\...). */
export const normaliserChemin = (href) => String(href ?? '').split('\\').join('/');
export const absolue = (href) => {
  const h = normaliserChemin(href);
  return !h ? null : h.startsWith('http') ? h : HOTE + (h.startsWith('/') ? '' : '/') + h;
};

/**
 * Les dates de legnb.ca s'écrivent m/j/aaaa en anglais et jj/mm/aaaa en français : « 11/4/2026 »
 * vaut le 4 novembre d'un côté et le 11 avril de l'autre. On ne lit les dates que sur les pages
 * anglaises.
 */
export function dateAnglaise(s) {
  const m = String(s ?? '').match(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/);
  if (!m) return null;
  const [, mois, jour, annee] = m;
  if (+mois < 1 || +mois > 12 || +jour < 1 || +jour > 31) return null;
  return `${annee}-${mois.padStart(2, '0')}-${jour.padStart(2, '0')}`;
}

/** Même logique que norm() côté page : sans accents, casse ni tirets. */
export function plierNom(nom) {
  return (nom || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[-–—'’.]/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Les titres professionnels que l'Assemblée intercale dans un nom (« McKee, K.C., Robert »). */
const TITRES = /^(K\.C\.|Q\.C\.|C\.M\.|O\.C\.|M\.D\.|Ph\.D\.|LL\.D\.|Dr\.?)$/i;

/** « Holt, Susan » → « Susan Holt » ; « McKee, K.C., Robert » → « Robert McKee ». */
export function nomCourant(officiel) {
  const morceaux = String(officiel ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (morceaux.length < 2) return String(officiel ?? '').replace(/\s+/g, ' ').trim();
  const prenom = morceaux.slice(1).filter((m) => !TITRES.test(m)).join(' ');
  return prenom ? `${prenom} ${morceaux[0]}` : morceaux[0];
}

/**
 * Les partis, tels que l'Assemblée les nomme sur ses cartes de député·e, et le code court que
 * la page utilise (couleurs, filtres). Le nom français est celui de la page française de
 * l'Assemblée. Un parti absent de cette table arrête deputes.js : on n'étiquette personne au hasard.
 */
export const PARTIS = {
  'Liberal Party': { code: 'LIB', fr: 'Parti libéral', en: 'Liberal Party' },
  'Progressive Conservative Party': { code: 'PC', fr: 'Parti progressiste-conservateur', en: 'Progressive Conservative Party' },
  'Green Party': { code: 'VERT', fr: 'Parti vert', en: 'Green Party' },
  'Independent': { code: 'IND', fr: 'Indépendant·e', en: 'Independent' },
};

const MOIS_EN = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
/** Les dates de l'Assemblée de l’Alberta : « Oct 23, 2025 pm », « May 14, 2026, with exceptions ». */
export function dateAlberta(s) {
  const m = String(s ?? '').match(/\b([A-Z][a-z]{2})[a-z]*\.?\s+(\d{1,2}),\s*(\d{4})\b/);
  if (!m) return null;
  const mois = MOIS_EN[m[1].toLowerCase()];
  if (!mois || +m[2] < 1 || +m[2] > 31) return null;
  return `${m[3]}-${String(mois).padStart(2, '0')}-${m[2].padStart(2, '0')}`;
}

/**
 * L’apostrophe française (19 déc. 2026, repris de DossierNewfoundland). Les modèles de langage
 * écrivent la droite, « l'alcool », alors que tout le reste du site porte la courbe : à l’écran,
 * la droite signe le texte comme venant d’une machine. On ne le demande pas au modèle, qui
 * l’oublierait : on le corrige dans le code, à l’écriture.
 *
 * Uniquement le FRANÇAIS. Les titres officiels anglais de l’Assemblée législative portent la
 * droite. On ne retouche pas une source.
 *
 * Touche l’apostrophe qui suit une lettre ET qui précède une lettre, un chiffre ou un guillemet
 * ouvrant : « l'alcool », « jusqu'à », « la définition d'« organisme » ». Une droite isolée, ou
 * qui ouvre une citation, n’est pas une élision et reste telle quelle.
 */
export const apostropheFr = (s) => String(s ?? '').replace(/(\p{L})'(?=[\p{L}\p{N}«“"])/gu, '$1\u2019');

/**
 * Les montants en français (19 déc. 2026). Le modèle écrit tantôt « 1 000 000 $ », tantôt
 * « 6000$ » : sur la même page, les deux se voient. La règle du français est l’espace insécable
 * entre les tranches de mille ET devant le signe de dollar. Même raison que pour apostropheFr :
 * on ne le demande pas au modèle, qui l’oublierait, on le corrige à l’écriture.
 *
 * Uniquement le FRANÇAIS. L’anglais écrit « $1,000,000 », signe devant et virgules.
 *
 * Ne touche qu’un nombre suivi du signe de dollar. Une année, un numéro de loi ou un compte
 * d’heures n’est pas un montant et reste tel quel.
 */
export const montantFr = (s) => String(s ?? '').replace(
  // Le nombre se lit SOIT en tranches de trois exactement (« 1 000 000 »), SOIT d’un bloc collé
  // (« 6000 »). Une suite d’espaces et de chiffres quelconque avalerait le nombre d’à côté :
  // « en 2026 5 000 $ » devenait « en 20 265 000 $ », un chiffre faussé. (19 déc. 2026)
  /(\d{1,3}(?:[\s\u00a0]\d{3})+|\d+)(,\d+)?[\s\u00a0]*\$/g,
  (_, entier, dec) => entier.replace(/[\s\u00a0]/g, '').replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0') + (dec || '') + '\u00a0$',
);

/**
 * La virgule devant « et » (19 déc. 2026). Règle d’écriture de Martin, dans les deux langues :
 * jamais de virgule devant « et » ni devant « and ». La consigne du modèle la demande déjà. Sur
 * 41 phrases à Terre-Neuve il n’en a laissé aucune, sur 140 ici il en a laissé 10. Troisième fois
 * que le même constat revient : une règle confiée au modèle tient le plus souvent, pas toujours.
 */
export const sansVirguleAvantEt = (s) => String(s ?? '').replace(/,(\s+(?:et|and)\s)/g, '$1');
