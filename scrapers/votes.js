// Scraper — les votes nominatifs (« divisions ») de la législature en cours de l’Alberta, au format
// de DossierQuébec (data/votes.json : un vote = pour / contre, chaque votant par son numéro de fiche).
//
// SOURCE : les « Votes and Proceedings » (procès-verbaux quotidiens, PDF) de l'Assemblée législative
// de l’Alberta, listés dans la section « Assembly Records » du tableau de bord de chaque session.
// Quand un vote est demandé, le procès-verbal donne « For the motion: 44 », puis les noms de famille
// en trois colonnes, puis « Against the motion: 14 » et ses noms. Les homonymes sont suivis de leur
// circonscription : « Sigurdson (Highwood) », « Brar (Calgary-North East) ».
// Les procès-verbaux déjà lus ne changent plus : on garde leur lecture (data/votes-journaux.json)
// et on ne télécharge que les nouveaux.
//
// LE CONTRÔLE QUI REND CE SCRAPER HONNÊTE : un vote n'est publié que si (1) le nombre de noms lus
// égale le total annoncé, des deux côtés, et (2) chaque nom se rattache à UNE seule personne
// (député·e actuel·le ou ancien·ne de la législature). Sinon il est compté et nommé dans le journal
// du travail, jamais affiché à moitié : un vote mal lu ferait dire à quelqu'un le contraire de ce
// qu'il a voté.
//
// Lecture : pdftotext -layout (poppler) garde les colonnes ; les noms d'une ligne sont séparés par
// au moins deux espaces. La présidence ne vote pas (sauf pour départager) et n'est pas listée.
// Le rattachement d'un vote à un projet de loi ne se fait que sur la phrase « On the motion that the
// following Bill be now read a Second / Third time: Bill N » : on ne devine pas.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lire, lirePage, absolue, plierNom, HOTE } from './ab-commun.js';

const OUT_PATH = 'data/votes.json';
const CACHE_PATH = 'data/votes-journaux.json';
const TABLEAU = (leg, ses) => `/assembly-business/assembly-dashboard?legl=${leg}&session=${ses}&sectionb=d&btn=i`;

function extraireTexte(octets, nom) {
  let dossier;
  try {
    dossier = mkdtempSync(join(tmpdir(), 'ab-vp-'));
    writeFileSync(join(dossier, nom), octets);
    return execFileSync('pdftotext', ['-q', '-enc', 'UTF-8', '-layout', join(dossier, nom), '-'], { encoding: 'utf8', maxBuffer: 32 << 20 });
  } catch {
    return null;
  } finally {
    if (dossier) rmSync(dossier, { recursive: true, force: true });
  }
}

// Un nom de la liste : « Amery », « van Dijken », « de Jonge », « Sigurdson (Highwood) ».
const NOM = /^(?:(?:de|van|van der|Mc|Mac)\s)?[A-Z][\p{L}'’.-]*(?:\s[A-Z][\p{L}'’-]*)?(?:\s\([^)]+\))?$/u;
const ENTETE = /^(For|Against) the motion:\s*(\d+)/;

/** Les votes d'un procès-verbal (texte de pdftotext -layout). */
function lireVotes(texte) {
  const lignes = texte.split(/\r?\n/);
  const votes = [];
  for (let i = 0; i < lignes.length; i++) {
    const m = lignes[i].trim().match(/^For the motion:\s*(\d+)/);
    if (!m) continue;
    const camps = { pour: [], contre: [] };
    const annonce = { pour: Number(m[1]), contre: 0 };
    let camp = 'pour';
    let j = i;
    let vides = 0;
    for (; j < lignes.length; j++) {
      // Le compte annoncé est atteint : la ligne suivante est un intertitre (« Government Motions »,
      // « Adjournment »…) qui ressemble à un nom. On s'arrête là.
      if (camp === 'contre' && annonce.contre && camps.contre.length >= annonce.contre) break;
      let ligne = lignes[j].replace(/\f/g, '');
      const tete = ligne.trim().match(ENTETE);
      if (tete) {
        if (j !== i && tete[1] === 'For') break;          // un autre vote commence
        camp = tete[1] === 'For' ? 'pour' : 'contre';
        annonce[camp] = Number(tete[2]);
        ligne = ligne.replace(/^\s*(For|Against) the motion:\s*\d+/, '');
      }
      const morceaux = ligne.trim().split(/\s{2,}/).filter(Boolean);
      if (!morceaux.length) { vides++; if (vides > 2 && camp === 'contre') break; continue; }
      if (morceaux.length === 1 && /^\d+$/.test(morceaux[0])) continue;      // numéro de page
      if (!morceaux.every((x) => NOM.test(x))) {
        if (camp === 'contre' || tete) break;
        break;
      }
      vides = 0;
      camps[camp].push(...morceaux);
    }
    // Le texte avant le vote (depuis le vote précédent) : de quoi il s'agit.
    const debut = votes.length ? votes[votes.length - 1]._fin : 0;
    const avant = lignes.slice(Math.max(debut, i - 60), i).join('\n');
    votes.push({ objet: lireObjet(avant), annonce, pour: camps.pour, contre: camps.contre, _fin: j });
    i = j - 1;
  }
  return votes.map(({ _fin, ...v }) => v);
}

/** L'objet du vote, lu dans le texte qui le précède. */
function lireObjet(avant) {
  const plat = avant.replace(/\s+/g, ' ').trim();
  // Le dernier paragraphe qui annonce une motion.
  const debuts = [...plat.matchAll(/On the motion that|Moved by|On the amendment|The following motion/g)];
  const depuis = debuts.length ? debuts[debuts.length - 1].index : Math.max(0, plat.length - 500);
  const phrase = nettoyerPhrase(plat.slice(depuis, depuis + 700)
    .replace(/(The question being put|A debate followed|Debate continued).*$/, '').replace(/\s+\d+\s*$/, '').trim());
  return { ...objetDeLaPhrase(phrase || ''), phrase };
}

// Une phrase qui commence par un mot connu est gardée. Sinon (fenêtre coupée au milieu d'un mot, ou
// noms du vote précédent) : on repart au premier début de phrase repérable ; s'il n'y en a pas, ou
// si ce qui reste est une liste de noms, on ne montre rien plutôt qu'un fragment.
const DEBUT_CONNU = /^(On the motion that|Moved by|On the amendment|The following motion|Pursuant to|According to Order|The following Bill|Be it resolved|BE IT)/;
function nettoyerPhrase(phrase) {
  if (!phrase) return null;
  let p = phrase;
  if (!DEBUT_CONNU.test(p)) {
    const m = p.match(/(Pursuant to|According to Order|The following Bill|Be it resolved|BE IT RESOLVED|BE IT FURTHER RESOLVED)/)
      || p.match(/[.:;]\s+(?=[A-Z][a-z])/);
    if (!m) return null;
    p = p.slice(m.index + (m[1] ? 0 : m[0].length)).trim();
  }
  // Une suite de noms propres sans aucun petit mot anglais : ce n'est pas un objet de vote.
  if (!/\b(the|that|of|be|to|and|for|on)\b/.test(p.slice(0, 120))) return null;
  return p;
}

// « amendment » seul, pas le mot d'un titre de loi (« … Amendment Act, 2026 »).
const AMENDEMENT = /\bamendment\b(?!\s+Act)/i;
function objetDeLaPhrase(phrase) {
  const lecture = phrase.match(/^On the motion that the following Bill be now read a (Second|Third) time:\s*Bill\s+(\d+|Pr\d+)\b/i);
  if (lecture) {
    const n = lecture[2];
    return { bill: /^\d+$/.test(n) ? Number(n) : n, etape: /third/i.test(lecture[1]) ? 'troisieme' : 'deuxieme' };
  }
  const etape = /sub-?\s?amendment\b(?!\s+Act)/i.test(phrase) ? 'sous-amendement'
    : AMENDEMENT.test(phrase) ? 'amendement'
      : 'motion';
  return { bill: null, etape };
}

// --- Rattachement des noms -----------------------------------------------------------------------
// Un nom de famille seul qui a deux titulaires AUJOURD'HUI : le procès-verbal n'ajoutait pas la
// circonscription quand une seule de ces personnes siégeait. Preuve tirée des procès-verbaux eux-mêmes :
//   « Brar » seul du 2023-10-31 au 2025-05-14, pendant que Loyola (Edmonton-Ellerslie) votait encore
//   (dernier vote le 2025-03-20) ; « Brar (Calgary-North East) » et « Brar (Edmonton-Ellerslie) » à
//   partir du 2025-10-27. Le « Brar » seul d'avant est donc celui de Calgary-North East.
const HOMONYMES = { brar: { avant: '2025-10-27', riding: 'Calgary-North East' } };

function rattacheur(personnes) {
  const fiches = personnes.map((d) => ({ d, famille: plierNom(d.officiel.split(',')[0]), riding: plierNom(d.riding || '') }));
  return (nom, date) => {
    const m = nom.match(/^(.+?)(?:\s\(([^)]+)\))?$/);
    const famille = plierNom(m[1]);
    const h = HOMONYMES[famille];
    const riding = m[2] ? plierNom(m[2]) : (h && date && date < h.avant ? plierNom(h.riding) : null);
    let candidats = fiches.filter((f) => f.famille === famille);
    if (riding) candidats = candidats.filter((f) => f.riding === riding);
    return candidats.length === 1 ? candidats[0].d : null;
  };
}

// --- Les procès-verbaux de la législature --------------------------------------------------------
async function procesVerbaux(leg, sessions) {
  const liste = new Map();
  for (const ses of sessions) {
    const $ = await lirePage(TABLEAU(leg, ses));
    $('a[href]').each((_, a) => {
      const href = absolue($(a).attr('href'));
      const m = href && href.match(new RegExp(`/houserecords/vp/legislature_${leg}/session_(\\d+)/((\\d{4})(\\d{2})(\\d{2})_(\\d{4})_(\\d{2})_vp\\.pdf)$`, 'i'));
      if (m && Number(m[1]) === ses) liste.set(href, { url: href, session: ses, fichier: m[2], date: `${m[3]}-${m[4]}-${m[5]}` });
    });
  }
  return [...liste.values()].sort((a, b) => a.fichier.localeCompare(b.fichier));
}

const ETAPES = {
  deuxieme: ['Deuxième lecture', 'Second Reading'],
  troisieme: ['Troisième lecture', 'Third Reading'],
  amendement: ['Amendement', 'Amendment'],
  'sous-amendement': ['Sous-amendement', 'Subamendment'],
  motion: ['Motion', 'Motion'],
};

async function main() {
  const lus = JSON.parse(readFileSync('data/deputes.json', 'utf-8'));
  const personnes = [...(lus.deputes || []), ...(lus.anciens || [])];
  const { bills, legislature: leg } = JSON.parse(readFileSync('data/bills.json', 'utf-8'));
  const sessions = [...new Set(bills.map((b) => b.introSession))].sort();
  const trouver = rattacheur(personnes);
  const billDe = (ses, num) => bills.find((b) => b.introSession === ses && String(b.num) === String(num)) || null;

  const cache = existsSync(CACHE_PATH) ? JSON.parse(readFileSync(CACHE_PATH, 'utf-8')) : { journaux: {} };
  if (!cache.journaux || cache.province !== 'AB') { cache.journaux = {}; cache.province = 'AB'; }
  const liste = await procesVerbaux(leg, sessions);
  if (!liste.length) throw new Error(`aucun procès-verbal trouvé pour la ${leg}e législature`);
  const nouveaux = liste.filter((j) => !cache.journaux[j.url]);
  console.log(`${liste.length} procès-verbaux de la ${leg}e législature (${nouveaux.length} nouveaux, lus un toutes les dix secondes)`);

  const illisibles = [];
  for (const j of nouveaux) {
    const texte = extraireTexte(await lire(j.url, { binaire: true }), j.fichier);
    if (!texte) { illisibles.push(j.fichier); console.error(`  ${j.fichier} ILLISIBLE`); continue; }
    cache.journaux[j.url] = { ...j, votes: lireVotes(texte) };
    if (cache.journaux[j.url].votes.length) console.log(`  ${j.fichier}  ${cache.journaux[j.url].votes.length} vote(s)`);
    writeFileSync(CACHE_PATH, JSON.stringify(cache) + '\n');   // à chaque fois : une coupure ne perd rien
  }

  const votes = [];
  const rejetes = [];
  const numParSession = {};
  for (const j of Object.values(cache.journaux).sort((a, b) => a.fichier.localeCompare(b.fichier))) {
    for (const v of j.votes) {
      const raisons = [];
      // Les procès-verbaux lus avant le 3 déc. 2026 (cache) : un intertitre qui suit la liste des
      // « contre » (« Adjournment », « Government Motions ») y a été lu comme un nom. Il est retiré
      // seulement s'il dépasse le compte annoncé ET ne désigne personne.
      while (v.contre.length > v.annonce.contre && !trouver(v.contre[v.contre.length - 1], j.date)) v.contre = v.contre.slice(0, -1);
      if (v.pour.length !== v.annonce.pour || v.contre.length !== v.annonce.contre) {
        raisons.push(`annonce ${v.annonce.pour} pour / ${v.annonce.contre} contre, lu ${v.pour.length} / ${v.contre.length}`);
      }
      const camp = (noms) => noms.map((n) => {
        const d = trouver(n, j.date);
        if (!d) raisons.push(`« ${n} » ne se rattache à personne (ou à plusieurs)`);
        return d && { assnatId: d.assnatId, lastName: d.officiel.split(',')[0], riding: d.riding ?? null, party: d.party ?? null };
      });
      const pour = camp(v.pour);
      const contre = camp(v.contre);
      if (raisons.length) { rejetes.push(`${j.fichier} : ${raisons.join(' ; ')}`); continue; }

      numParSession[j.session] = (numParSession[j.session] || 0) + 1;
      const phrasePropre = nettoyerPhrase(v.objet.phrase);
      v.objet = { ...v.objet, phrase: phrasePropre, ...objetDeLaPhrase(phrasePropre || '') };
      const bill = v.objet.bill ? billDe(j.session, v.objet.bill) : null;
      const [stage, stageEn] = ETAPES[v.objet.etape];
      const subject = bill ? `Projet de loi ${bill.num}, ${bill.title}` : (v.objet.phrase ?? 'Objet non lisible dans le procès-verbal (voir le document officiel)');
      const subjectEn = bill ? `Bill ${bill.num}, ${bill.titleEn}` : (v.objet.phrase ?? 'Subject not readable in the Votes and Proceedings (see the official document)');
      votes.push({
        legislature: leg,
        session: j.session,
        num: numParSession[j.session],
        url: j.url,
        date: j.date,
        title: `${stage} – ${subject}`,
        titleEn: `${stageEn} – ${subjectEn}`,
        stage,
        stageEn,
        subject,
        subjectEn,
        extrait: v.objet.phrase,
        billNum: bill ? bill.num : (v.objet.bill ?? null),
        resultat: pour.length > contre.length ? 'adopte' : 'rejete',
        totals: { pour: pour.length, contre: contre.length, abstentions: null },
        pour,
        contre,
        // Le procès-verbal ne consigne pas d'abstention : qui ne vote pas n'apparaît simplement pas.
        abstentions: [],
      });
    }
  }

  writeFileSync(OUT_PATH, JSON.stringify({
    legislature: leg,
    source: `${HOTE}${TABLEAU(leg, Math.max(...sessions))}`,
    scrapedAt: new Date().toISOString(),
    note: "Votes nominatifs lus dans les procès-verbaux (Votes and Proceedings) de l'Assemblée législative de l’Alberta. Bien des projets de loi y sont adoptés de vive voix : l'absence de vote nominatif ne veut pas dire « unanime ».",
    journauxLus: Object.keys(cache.journaux).length,
    journauxIllisibles: illisibles,
    votesNonPublies: rejetes,
    count: votes.length,
    votes,
  }, null, 1) + '\n');

  console.log(`${votes.length} votes nominatifs écrits dans ${OUT_PATH} — ${votes.filter((v) => v.billNum).length} sur un projet de loi`);
  if (rejetes.length) { console.log(`  ⚠ ${rejetes.length} vote(s) NON publié(s) :`); for (const r of rejetes) console.log(`    ${r}`); }
  if (illisibles.length) { console.error(`  ✗ procès-verbaux illisibles : ${illisibles.join(', ')}`); process.exitCode = 1; }
}

// Essai sur un PDF local : node scrapers/votes.js --essai fichier.pdf
if (process.argv[2] === '--essai') {
  const texte = extraireTexte(readFileSync(process.argv[3]), 'essai.pdf');
  console.log(JSON.stringify(lireVotes(texte), null, 1));
} else {
  main().catch((err) => {
    console.error('Échec du scraper votes.js :', err.message);
    process.exitCode = 1;
  });
}
