// Scraper — les motions de la session en cours, lues dans le Feuilleton (Order and Notice Paper).
//
// N.-B. (Martin, 3 déc. 2026) : « Quoi de neuf » montre les motions plutôt qu'une copie des
// projets de loi récemment actifs.
//
// LA SOURCE. Chaque jour de séance, l'Assemblée publie un Feuilleton en PDF, en français et en
// anglais. Il donne l'état de TOUTES les motions de la session : une motion à débattre y paraît
// avec son texte entier, une motion réglée n'y garde qu'une ligne (« Motion 1 by Hon. Ms. Holt.
// Carried October 21, 2026. »). On lit donc tous les Feuilletons de la session, une fois chacun,
// et on garde le texte de chaque motion du dernier Feuilleton qui le donnait.
//
// CE QU'IL FAUT SAVOIR :
//   - on lit les liens de la page des Feuilletons, on ne fabrique jamais l'adresse ;
//   - des PDF sont coupés à la source (le Feuilleton français du 2 et du 3 déc. 2026) : un
//     fichier illisible n'est pas gardé en cache, il est réessayé au passage suivant ;
//   - le statut (adoptée, retirée…) vient du dernier Feuilleton ANGLAIS lisible, puis du français ;
//   - « proposera, le jeudi 19 novembre » est la date PRÉVUE du débat, pas celle de l'avis : une
//     motion à débattre est datée du premier Feuilleton où elle paraît ;
//   - les amendements (« Amendment moved by… ») ne sont pas des motions et ne sont pas lus ;
//   - rien n'est publié à moitié : une motion sans numéro, auteur ou statut lisible est écartée.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pdf from 'pdf-parse/lib/pdf-parse.js';
import { lire, lirePage, absolue } from './nb-commun.js';

const CACHE_PATH = 'data/motions-feuilletons.json';
const OUT_PATH = 'data/motions.json';

const MOIS_FR = { janvier: 1, février: 2, mars: 3, avril: 4, mai: 5, juin: 6, juillet: 7, août: 8, septembre: 9, octobre: 10, novembre: 11, décembre: 12 };
const MOIS_EN = { january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12 };
const iso = (a, m, j) => `${a}-${String(m).padStart(2, '0')}-${String(j).padStart(2, '0')}`;

async function extraireTexte(octets, nom) {
  try {
    return (await pdf(octets)).text;
  } catch {
    let dossier;
    try {
      dossier = mkdtempSync(join(tmpdir(), 'nb-feuilleton-'));
      writeFileSync(join(dossier, nom), octets);
      return execFileSync('pdftotext', ['-q', '-enc', 'UTF-8', join(dossier, nom), '-'], { encoding: 'utf8', maxBuffer: 32 << 20 });
    } catch {
      return null;
    } finally {
      if (dossier) rmSync(dossier, { recursive: true, force: true });
    }
  }
}

/** Le texte d'un PDF, nettoyé : exposants recollés (M<sup>me</sup>, 1<sup>er</sup>), numéros de page retirés, une seule ligne. */
export function nettoyer(texte) {
  return String(texte)
    .replace(/\bM\s*\n\s*(mes?|lle)\s*\n/g, 'M$1 ')
    .replace(/(\d)\s*\n\s*(er|re|e)\s*\n/g, '$1$2 ')
    .split('\n').filter((l) => !/^\s*\d{1,3}\s*$/.test(l)).join('\n')
    .replace(/[’]/g, '’')
    .replace(/(\p{L})-\s*\n\s*(\p{Lu})/gu, '$1-$2')   // Nouveau-\nBrunswick
    .replace(/\s+/g, ' ')
    .trim();
}

// Les titres de section qui disent à qui appartient une motion.
const SECTIONS = [
  [/MOTIONS ÉMANANT DE L’OPPOSITION|AFFAIRES ÉMANANT DE L’OPPOSITION|OPPOSITION MEMBERS’ (?:MOTIONS|BUSINESS)/g, 'opposition'],
  [/MOTIONS ÉMANANT DU GOUVERNEMENT|PROJETS DE LOI D’INITIATIVE MINISTÉRIELLE ET ORDRES MINISTÉRIELS|GOVERNMENT MOTIONS|GOVERNMENT BILLS AND ORDERS/g, 'gouvernement'],
];
// Ce qui ferme le bloc d'une motion.
const FIN = /\s(?:Motion \d+ (?:—|by )|Amendement proposé|Amendment moved|\[Débat|\[Debate|Motions réglées|Motions retirées|Motions pouvant|Debatable Motions|Disposed|Withdrawn Motions|PÉTITIONS|PETITIONS|(?![A-ZÉÈÀÇ’'\- ]*RESOLVED)[A-ZÉÈÀÇ’'\- ]{18,})/;

/** Les motions d'un Feuilleton : { num: { type, auteur, texte?, statut?, dateStatut? } }. */
export function lireMotions(brut, langue) {
  const t = nettoyer(brut);
  const reperes = [];
  for (const [re, type] of SECTIONS) for (const m of t.matchAll(re)) reperes.push({ i: m.index, type });
  reperes.sort((a, b) => a.i - b.i);
  const typeA = (i) => { let type = null; for (const r of reperes) if (r.i < i) type = r.type; return type; };

  const motions = {};
  const debut = langue === 'fr' ? /Motion (\d+) — /g : /Motion (\d+) by /g;
  for (const m of t.matchAll(debut)) {
    const num = Number(m[1]);
    const reste = t.slice(m.index + m[0].length);
    const fin = reste.search(FIN);
    const bloc = (fin >= 0 ? reste.slice(0, fin) : reste.slice(0, 4000)).trim();
    const lue = langue === 'fr' ? lireFr(bloc) : lireEn(bloc);
    if (!lue) continue;
    lue.auteur = lue.auteur.replace(/\b(K\.C|c\.r)$/, '$1.');            // « K.C. » perd son point final au découpage
    if (lue.texte) lue.texte = lue.texte.replace(/\s+(?:CONCLUDED|FIN)$/, '');   // la fin du Feuilleton
    motions[num] = { type: typeA(m.index), ...lue };
  }
  return motions;
}

function lireFr(bloc) {
  // À débattre : « L’hon. M. Legacy, appuyé par l’hon. Mme Holt, proposera, le mardi 1er décembre 2026, la résolution suivante : que… »
  let m = bloc.match(/^(.+?), appuyée? par (.+?), proposera, (?:le )?\S+ (\d{1,2})(?:er)? (\p{L}+) (\d{4}), la résolution suivante : (.+)$/u);
  if (m) return { auteur: m[1].trim(), appuyeur: m[2].trim(), debatPrevu: MOIS_FR[m[4].toLowerCase()] ? iso(m[5], MOIS_FR[m[4].toLowerCase()], m[3]) : null, texte: m[6].trim() };
  // Réglée : « L’hon. Mme Holt. Adoption de la motion le 21 octobre 2026. »
  // L'auteur s'arrête au premier mot de statut (« L’hon. Mme Holt. » contient deux points) ;
  // le statut, à la fin de sa phrase.
  m = bloc.match(/^(.+?)\. ((?:Adoption|Débat|Retrait|Rejet|Défaite)\b.*?\d{4})\./u);
  if (!m) return null;
  const s = m[2];
  const dates = [...s.matchAll(/(\d{1,2})(?:er)? (\p{L}+) (\d{4})/gu)].filter((d) => MOIS_FR[d[2].toLowerCase()]);
  if (!dates.length) return null;
  const d = dates[dates.length - 1];
  const statut = /retrait/i.test(s) ? 'retiree' : /rejet|défaite/i.test(s) ? 'rejetee' : /adoption de la motion amendée/i.test(s) ? 'adopteeAmendee' : /adoption/i.test(s) ? 'adoptee' : null;
  if (!statut) return null;
  return { auteur: m[1].trim(), statut, dateStatut: iso(d[3], MOIS_FR[d[2].toLowerCase()], d[1]) };
}

function lireEn(bloc) {
  let m = bloc.match(/^(.+?), seconded by (.+?),? to propose the following resolution on \S+,? (\p{L}+) (\d{1,2}), (\d{4}): (.+)$/u);
  if (m) return { auteur: m[1].trim(), appuyeur: m[2].trim(), debatPrevu: MOIS_EN[m[3].toLowerCase()] ? iso(m[5], MOIS_EN[m[3].toLowerCase()], m[4]) : null, texte: m[6].trim() };
  m = bloc.match(/^(.+?)\. ((?:Carried|Debated|Withdrawn|Defeated|Negatived|Lost)\b.*?\d{4})\./u);
  if (!m) return null;
  const s = m[2];
  const dates = [...s.matchAll(/(\p{L}+) (\d{1,2}), (\d{4})/gu)].filter((d) => MOIS_EN[d[1].toLowerCase()]);
  if (!dates.length) return null;
  const d = dates[dates.length - 1];
  const statut = /withdrawn/i.test(s) ? 'retiree' : /defeated|negatived|lost/i.test(s) ? 'rejetee' : /carried as amended/i.test(s) ? 'adopteeAmendee' : /carried/i.test(s) ? 'adoptee' : null;
  if (!statut) return null;
  return { auteur: m[1].trim(), statut, dateStatut: iso(d[3], MOIS_EN[d[1].toLowerCase()], d[2]) };
}

/** Le cœur d'une résolution : ce qui suit « qu’il soit à ces causes résolu » / « BE IT THEREFORE RESOLVED ». */
export function dispositif(texte, langue) {
  const t = String(texte || '');
  const m = langue === 'fr'
    ? t.match(/qu’il soit (?:à ces causes )?résolu (que .+)$/i)
    : t.match(/BE IT (?:THEREFORE |FURTHER )?RESOLVED (that .+)$/i);
  return (m ? m[1] : t).trim();
}

async function feuilletons(leg, ses, langue) {
  const chemin = langue === 'fr' ? `/fr/travaux/feuilleton/${leg}/${ses}` : `/en/house-business/order-papers/${leg}/${ses}`;
  const $ = await lirePage(chemin);
  const liste = new Map();
  $('a[href]').each((_, a) => {
    const href = absolue($(a).attr('href'));
    const m = href.match(new RegExp(`/house_business/${leg}/${ses}/order_papers/(o(\\d{2})(\\d{2})(\\d{2})${langue === 'fr' ? 'f' : 'e'}\\.pdf)$`, 'i'));
    if (m) liste.set(href, { url: href, langue, fichier: m[1], date: `20${m[2]}-${m[3]}-${m[4]}` });
  });
  return [...liste.values()].sort((a, b) => a.date.localeCompare(b.date));
}

async function main() {
  const { legislature: leg, bills } = JSON.parse(readFileSync('data/bills.json', 'utf-8'));
  const ses = Math.max(...bills.filter((b) => b.legislature === leg).map((b) => b.introSession));
  const cache = existsSync(CACHE_PATH) ? JSON.parse(readFileSync(CACHE_PATH, 'utf-8')) : { feuilletons: {} };
  if (cache.legislature !== leg || cache.session !== ses) Object.assign(cache, { legislature: leg, session: ses, feuilletons: {} });

  const liste = [...await feuilletons(leg, ses, 'en'), ...await feuilletons(leg, ses, 'fr')];
  if (!liste.length) throw new Error(`aucun Feuilleton trouvé pour la ${ses}e session de la ${leg}e législature`);
  const nouveaux = liste.filter((f) => !cache.feuilletons[f.fichier]);
  console.log(`${liste.length} Feuilletons (${nouveaux.length} à lire, un toutes les dix secondes)`);

  const illisibles = [];
  for (const f of nouveaux) {
    const texte = await extraireTexte(await lire(f.url, { binaire: true }), f.fichier);
    if (!texte) { illisibles.push(f.fichier); console.error(`  ${f.fichier} ILLISIBLE (coupé à la source ?) — réessayé au prochain passage`); continue; }
    cache.feuilletons[f.fichier] = { ...f, motions: lireMotions(texte, f.langue) };
    console.log(`  ${f.fichier}  ${f.date}  ${Object.keys(cache.feuilletons[f.fichier].motions).length} motion(s)`);
  }
  writeFileSync(CACHE_PATH, JSON.stringify(cache) + '\n');

  // On assemble, du plus ancien au plus récent : le dernier Feuilleton a raison.
  const parNum = {};
  const tous = Object.values(cache.feuilletons).sort((a, b) => a.date.localeCompare(b.date) || (a.langue === 'en' ? 1 : -1));
  for (const f of tous) {
    for (const [num, m] of Object.entries(f.motions)) {
      const p = parNum[num] ||= { num: Number(num), premiereParution: f.date };
      const L = f.langue === 'fr' ? 'Fr' : 'En';
      if (m.type) p.type = m.type;
      if (m.auteur) p[`auteur${L}`] = m.auteur;
      if (m.texte) {
        p[`texte${L}`] = m.texte;
        p[`dispositif${L}`] = dispositif(m.texte, f.langue);
        p[`source${L}`] = f.url;
        p.statut = 'aDebattre'; p.dateStatut = null;
        if (m.debatPrevu) p.debatPrevu = m.debatPrevu;
      }
      if (m.statut) {
        // Le statut anglais l'emporte ; le français ne sert que s'il est plus récent.
        if (f.langue === 'en' || !p.dateStatut || m.dateStatut > p.dateStatut) { p.statut = m.statut; p.dateStatut = m.dateStatut; }
        p[`source${L}`] ||= f.url;
      }
      p.vuLe = f.date;
    }
  }

  const motions = Object.values(parNum).filter((p) => p.type && (p.auteurEn || p.auteurFr) && p.statut).sort((a, b) => b.num - a.num);
  const ecartees = Object.values(parNum).length - motions.length;
  writeFileSync(OUT_PATH, JSON.stringify({
    legislature: leg,
    session: ses,
    source: 'https://www.legnb.ca/en/house-business/order-papers',
    scrapedAt: new Date().toISOString(),
    note: 'Motions lues dans le Feuilleton de l\'Assemblée législative du Nouveau-Brunswick. Le texte est celui du dernier Feuilleton qui le donnait en entier.',
    feuilletonsIllisibles: illisibles,
    count: motions.length,
    motions,
  }, null, 1) + '\n');
  console.log(`${motions.length} motions écrites dans ${OUT_PATH}${ecartees ? ` (${ecartees} écartée(s), illisibles)` : ''}`);
  for (const p of motions) {
    if (!p.dispositifFr || !p.dispositifEn) console.log(`  ⚠ motion ${p.num} : texte ${!p.dispositifFr ? 'français' : 'anglais'} absent (motion réglée avant tout Feuilleton lisible)`);
  }
  // Un Feuilleton illisible ne fait pas échouer le robot : les autres donnent l'essentiel.
}

const direct = process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop());
if (direct) main().catch((err) => {
  console.error('Échec du scraper motions.js :', err.message);
  process.exitCode = 1;
});
