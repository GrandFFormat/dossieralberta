// Scraper — les motions de l'Assemblée législative de l’Alberta (data/motions.json), pour « Quoi de neuf ».
//
// SOURCE : les « Votes and Proceedings » (procès-verbaux quotidiens, PDF), les mêmes que votes.js.
// Chaque motion numérotée y paraît sous « Government Motions » ou « Motions Other Than Government
// Motions » :
//   516. Moved by Mr. Deol:
//   Be it resolved that the Legislative Assembly (a) acknowledge … (c) urge the Government to …
//   A debate followed.
//   The question being put, the motion was defeated …
// Le texte est celui du procès-verbal, mot pour mot (l'Alberta ne publie qu'en anglais). Le sort de
// la motion est lu dans la phrase officielle qui suit ; sans phrase reconnue, la motion reste « à
// débattre ». On ne devine rien : une motion dont le bloc est illisible n'est pas publiée.
//
// Cache : data/motions-journaux.json garde la lecture de chaque procès-verbal (ils ne changent plus).
// Seule la session en cours est lue. Rythme : 10 s entre deux téléchargements (ab-commun.js).

import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lire, lirePage, absolue, HOTE } from './ab-commun.js';

const OUT_PATH = 'data/motions.json';
const CACHE_PATH = 'data/motions-journaux.json';
const TABLEAU = (leg, ses) => `/assembly-business/assembly-dashboard?legl=${leg}&session=${ses}&sectionb=d&btn=i`;

function extraireTexte(octets, nom) {
  let dossier;
  try {
    dossier = mkdtempSync(join(tmpdir(), 'ab-mo-'));
    writeFileSync(join(dossier, nom), octets);
    // Sans -layout : les paragraphes restent d'un bloc (le texte d'une motion tient sur ses lignes).
    return execFileSync('pdftotext', ['-q', '-enc', 'UTF-8', join(dossier, nom), '-'], { encoding: 'utf8', maxBuffer: 32 << 20 });
  } catch {
    return null;
  } finally {
    if (dossier) rmSync(dossier, { recursive: true, force: true });
  }
}

const DEBUT = /^(\d{1,3})\.\s+Moved by\s+([^:]{3,80}):\s*(.*)$/;
// Ce qui ferme le bloc d'une motion : un intertitre, la journée suivante, l'ajournement. Pas un titre
// d'article cité DANS une motion : « Written Questions 34(1) … » coupait la motion 28, adoptée, qui
// restait « à débattre » (28 déc. 2026).
const INTERTITRE = /^(?![^\d]{3,60}\s\d+(?:\.\d+)?\(\d)(Government Motions|Motions Other Than Government Motions|Motions for Returns|Written Questions|Government Bills and Orders|Public Bills and Orders Other Than Government Bills and Orders|Adjournment|ORDERS OF THE DAY|ROUTINE|Committee of the Whole|Second Reading|Third Reading|Introduction of Bills|Notices of Motions|Tabling Returns and Reports|Members’ Statements|Oral Question Period|(MONDAY|TUESDAY|WEDNESDAY|THURSDAY|FRIDAY),)/;
// Ce qui ferme le TEXTE de la motion (la suite du bloc dit ce qui lui est arrivé).
const FIN_TEXTE = /^(A debate followed|The question being put|Debate adjourned|Sessional Paper|For the motion|Against the motion|.{3,120}\bmoved (that the motion be amended|adjournment of the debate|the following amendment)|.{0,80}\bwithdrawn\b)/;

/** Les motions numérotées d'un procès-verbal (texte de pdftotext). */
export function lireMotions(texte) {
  const lignes = texte.split('\n').map((l) => l.replace(/\f/g, '').trim()).filter((l) => l && !/^\d{1,3}$/.test(l));
  const motions = [];
  let section = null;
  for (let i = 0; i < lignes.length; i++) {
    const l = lignes[i];
    if (/^Government Motions$/.test(l)) { section = 'gouvernement'; continue; }
    if (/^Motions Other Than Government Motions$/.test(l)) { section = 'depute'; continue; }
    const d = l.match(DEBUT);
    if (!d) continue;
    const num = Number(d[1]);
    const bloc = [];
    for (let k = i + 1; k < lignes.length && !DEBUT.test(lignes[k]) && !INTERTITRE.test(lignes[k]); k++) bloc.push(lignes[k]);
    const texteMotion = [d[3]];
    let k = 0;
    for (; k < bloc.length && !FIN_TEXTE.test(bloc[k]); k++) texteMotion.push(bloc[k]);
    const suite = bloc.slice(k).join(' ');
    const texteEn = texteMotion.join(' ').replace(/\s+/g, ' ').trim();
    if (!/^(A\.\s+)?Be it resolved that\b/i.test(texteEn)) continue;   // pas un texte de motion reconnu
    let statut = 'aDebattre';
    if (/the motion as amended was agreed to/i.test(suite)) statut = 'adopteeAmendee';
    else if (/the motion was agreed to/i.test(suite)) statut = /\(amended\)/i.test(d[2]) ? 'adopteeAmendee' : 'adoptee';
    else if (/the motion was (defeated|negatived)/i.test(suite)) statut = 'rejetee';
    else if (/\bwithdrawn\b/i.test(suite)) statut = 'retiree';
    else if (/Debate adjourned|moved adjournment of the debate/i.test(suite)) statut = 'debatAjourne';
    // Amendée le jour même : le procès-verbal donne le texte d'AVANT, puis l'amendement. On garde les deux,
    // sinon le site attribue à l'Assemblée des passages qu'elle a retirés (motion 512, 28 déc. 2026).
    const am = /the amendment was agreed to/i.test(suite)
      ? suite.match(/\bmoved (?:that the motion be amended as follows:?|the following amendment:?)\s*(.*?)\s*(?:Sessional Paper [\d/-]+\s*)?(?:A debate followed on the amendment|The question being put)/i) : null;
    motions.push({
      num,
      // Section d'abord ; à défaut, les motions des député·e·s portent les numéros 501 et plus.
      type: section || (num >= 500 ? 'depute' : 'gouvernement'),
      auteurEn: d[2].replace(/\s*\(amended\)/i, '').trim(),
      texteEn,
      ...(am && am[1] ? { amendementEn: am[1].trim() } : {}),
      ...(/\(amended\)/i.test(d[2]) ? { texteAmende: true } : {}),
      statut,
    });
  }
  return motions;
}

async function procesVerbaux(leg, ses) {
  const liste = new Map();
  const $ = await lirePage(TABLEAU(leg, ses));
  $('a[href]').each((_, a) => {
    const href = absolue($(a).attr('href'));
    const m = href && href.match(new RegExp(`/houserecords/vp/legislature_${leg}/session_(\\d+)/((\\d{4})(\\d{2})(\\d{2})_(\\d{4})_(\\d{2})_vp\\.pdf)$`, 'i'));
    if (m && Number(m[1]) === ses) liste.set(href, { url: href, session: ses, fichier: m[2], date: `${m[3]}-${m[4]}-${m[5]}` });
  });
  return [...liste.values()].sort((a, b) => a.fichier.localeCompare(b.fichier));
}

async function main() {
  const { bills, legislature: leg } = JSON.parse(readFileSync('data/bills.json', 'utf-8'));
  const ses = Math.max(...bills.map((b) => b.introSession));
  const cache = existsSync(CACHE_PATH) ? JSON.parse(readFileSync(CACHE_PATH, 'utf-8')) : {};
  if (cache.legislature !== leg || cache.session !== ses) Object.assign(cache, { legislature: leg, session: ses, journaux: {} });

  const liste = await procesVerbaux(leg, ses);
  if (!liste.length) throw new Error(`aucun procès-verbal trouvé pour la session ${leg}-${ses}`);
  const nouveaux = liste.filter((j) => !cache.journaux[j.url]);
  console.log(`${liste.length} procès-verbaux de la session ${leg}-${ses} (${nouveaux.length} nouveaux, lus un toutes les dix secondes)`);

  const illisibles = [];
  for (const j of nouveaux) {
    const texte = extraireTexte(await lire(j.url, { binaire: true }), j.fichier);
    if (!texte) { illisibles.push(j.fichier); console.error(`  ${j.fichier} ILLISIBLE`); continue; }
    cache.journaux[j.url] = { ...j, motions: lireMotions(texte) };
    if (cache.journaux[j.url].motions.length) console.log(`  ${j.fichier}  ${cache.journaux[j.url].motions.length} motion(s)`);
    writeFileSync(CACHE_PATH, JSON.stringify(cache) + '\n');   // à chaque fois : une coupure ne perd rien
  }

  // Une motion peut revenir plusieurs jours (débat ajourné, puis repris) : le texte vient de sa
  // première parution, le statut de sa dernière.
  const parCle = new Map();
  for (const j of Object.values(cache.journaux).sort((a, b) => a.fichier.localeCompare(b.fichier))) {
    for (const m of j.motions) {
      const cle = `${m.type}-${m.num}`;
      const deja = parCle.get(cle);
      if (!deja) {
        parCle.set(cle, {
          num: m.num, type: m.type, auteurEn: m.auteurEn, auteurFr: m.auteurEn,
          premiereParution: j.date, statut: m.statut, dateStatut: j.date,
          dispositifEn: m.texteEn.replace(/^(A\.\s+)?Be it resolved that,?\s*/i, 'that '),
          texteEn: m.texteEn, ...(m.amendementEn ? { amendementEn: m.amendementEn } : {}), sourceEn: j.url, vuLe: j.date,
        });
      } else if (m.statut !== 'aDebattre') {
        Object.assign(deja, { statut: m.statut, dateStatut: j.date, sourceEn: j.url, vuLe: j.date });
        if (m.amendementEn) deja.amendementEn = m.amendementEn;
        // Le procès-verbal imprime le texte déjà amendé : c'est lui qui a été voté.
        if (m.texteAmende) Object.assign(deja, { texteEn: m.texteEn, dispositifEn: m.texteEn.replace(/^(A\.\s+)?Be it resolved that,?\s*/i, 'that ') });
      }
    }
  }
  const motions = [...parCle.values()].sort((a, b) => (a.dateStatut < b.dateStatut ? 1 : -1) || b.num - a.num);

  writeFileSync(OUT_PATH, JSON.stringify({
    legislature: leg,
    session: ses,
    source: `${HOTE}${TABLEAU(leg, ses)}`,
    scrapedAt: new Date().toISOString(),
    note: "Motions numérotées lues dans les procès-verbaux (Votes and Proceedings) de l'Assemblée législative de l’Alberta. Texte officiel en anglais seulement.",
    journauxIllisibles: illisibles,
    count: motions.length,
    motions,
  }, null, 1) + '\n');
  console.log(`${motions.length} motions écrites dans ${OUT_PATH}`);
  if (illisibles.length) { console.error(`  ✗ procès-verbaux illisibles : ${illisibles.join(', ')}`); process.exitCode = 1; }
}

// Essai sur un PDF local : node scrapers/motions.js --essai fichier.pdf
if (process.argv[2] === '--essai') {
  console.log(JSON.stringify(lireMotions(extraireTexte(readFileSync(process.argv[3]), 'essai.pdf')), null, 1));
} else {
  main().catch((err) => {
    console.error('Échec du scraper motions.js :', err.message);
    process.exitCode = 1;
  });
}
