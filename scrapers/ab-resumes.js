// Scraper — les résumés en langage clair des projets de loi de l’Alberta, et leur titre français.
//
// CE QUE FAIT CE SCRIPT. Pour chaque projet de loi, il lit le TEXTE OFFICIEL déposé à l'Assemblée
// (le PDF « as introduced » du tableau de bord) et demande à Claude d'en tirer trois à sept puces en
// langage courant, en anglais ET en français, plus une traduction française du titre.
//
// L'ALBERTA NE PUBLIE QU'EN ANGLAIS. Les deux résumés viennent donc du même texte anglais : le
// français n'est pas une traduction du résumé anglais, c'est un résumé rédigé en français depuis le
// texte officiel (règle 1 du guide : jamais résumer une traduction). La fiche le dit (summarySource
// dans bills.js). Le titre français va dans data/titres-fr.json, marqué non officiel.
//
// UN SEUL APPEL PAR PROJET (3 déc. 2026). Le texte source est le même pour les deux langues : l'envoyer
// une fois au lieu de deux coupe le coût d'entrée de moitié (environ 4 $ → 2 $ pour la session 2).
//
// CE QUE LE RÉSUMÉ N'EST PAS : une donnée officielle. Il est marqué, daté, le modèle est nommé, et la
// fiche renvoie toujours au PDF de l'Assemblée. La consigne interdit d'ajouter quoi que ce soit
// d'absent du texte, de juger, et de meubler un projet purement procédural (« sansContenu »).
//
// LES NOTES EXPLICATIVES. Les projets modificatifs de l’Alberta reproduisent, en « Explanatory
// Notes », le texte actuel des articles modifiés. La consigne dit au modèle de résumer ce que le
// projet CHANGE, pas la loi actuelle.
//
// L'ARGENT. Rien n'est jamais repayé : la signature d'un résumé porte le modèle, la version de la
// consigne et l'empreinte du texte source. `--dry-run` chiffre le travail sans dépenser (mais lit les
// PDF qui manquent au cache, à 10 secondes chacun).
//
// CLÉ : ANTHROPIC_API_KEY, prise dans l'environnement ou dans api.env — jamais dans le dépôt,
// api.env est ignoré par git.
//
// Usage :
//   node scrapers/ab-resumes.js --dry-run       ce que ça coûterait, sans rien dépenser
//   node scrapers/ab-resumes.js --limit 4       un petit lot (4 projets) pour relire à la main
//   node scrapers/ab-resumes.js                 tout ce qui manque
//   node scrapers/ab-resumes.js --session 2     une seule session

import { readFileSync, writeFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Anthropic from '@anthropic-ai/sdk';
import { lire } from './ab-commun.js';

const ecrireJson = (chemin, donnees) => writeFileSync(chemin, `${JSON.stringify(donnees, null, 1)}\n`, 'utf8');

const SOURCE = 'data/bills.json';
const SORTIE = 'data/resumes.json';
const TITRES = 'data/titres-fr.json';
const CACHE_TEXTES = 'data/textes';

const MODELE = 'claude-sonnet-5';
const VERSION_CONSIGNE = 1;        // à incrémenter quand la consigne change
const MAX_SIGNES = 60000;
const MAX_PUCES = 7;
const MAX_JETONS_SORTIE = 2000;    // deux listes de puces et un titre : jamais coupé au milieu
const TARIF = { entree: 3, sortie: 15 };   // $ US par million de jetons, pour l'estimation seulement

/* ─── La consigne ─────────────────────────────────────────────────────────── */

const CONSIGNE = `You write plain-language summaries of bills of the Legislative Assembly of Alberta for an independent citizen website, for readers in a hurry or who struggle with long blocks of text. The site is bilingual: you return the SAME summary twice, once written in ENGLISH (puces_en) and once written in FRENCH (puces_fr), plus a French translation of the bill's title (titre_fr). The bill text is in English (Alberta publishes its bills in English only); write the French bullets directly from that text, in natural Canadian French.

Format, for each language:
- Between 3 and ${MAX_PUCES} bullets. Never more than ${MAX_PUCES}, however complex the bill: keep the ones that matter most to the public and drop the rest.
- One concrete idea per bullet, ordinary words, about fifteen words maximum.
- No introduction, no conclusion, no heading — bullets only.
- The French and English bullets say the same things, in the same order.
- In French, translate the names of Alberta acts and bodies into plain French when the translation is obvious; otherwise keep the English name.

French title (titre_fr): a faithful French translation of the English title, without the bill number, in Canadian legislative style (« Loi modifiant… », « Loi de 2026 sur… »).

Substance:
- Summarise ONLY what the supplied text actually says. Never invent, never infer, never add context from your own knowledge.
- The "Explanatory Notes" at the end of an amending bill often reproduce the CURRENT law: do not summarise them as if they were the change. Say what the bill CHANGES.
- Stay neutral: no value judgement (good/bad, welcome/controversial), no opinion, no verdict on anyone.
- Do not describe the legislative process (readings, committee, royal assent) — the site already shows that elsewhere. Say what the bill DOES.
- Prefer concrete changes that reach people — amounts, obligations, prohibitions, new bodies, dates — over legal machinery.
- Never recompute or round a figure: copy it as the text gives it.
- If the text is procedural, too short or too technical to summarise honestly, set sansContenu to true and return empty bullet lists (still give titre_fr). That is a valid answer, and a better one than padding.`;

const OUTIL = {
  name: 'resume',
  description: 'Returns the bill summary as bullets in English and in French, and the French title.',
  input_schema: {
    type: 'object',
    properties: {
      puces_en: { type: 'array', items: { type: 'string' }, maxItems: MAX_PUCES, description: 'The bullets, written IN ENGLISH.' },
      puces_fr: { type: 'array', items: { type: 'string' }, maxItems: MAX_PUCES, description: 'Les mêmes puces, rédigées EN FRANÇAIS.' },
      titre_fr: { type: 'string', description: 'La traduction française du titre anglais, sans le numéro du projet.' },
      sansContenu: { type: 'boolean', description: 'True if the text does not allow an honest summary (procedural, too short, too technical).' },
    },
    required: ['puces_en', 'puces_fr', 'titre_fr', 'sansContenu'],
  },
};

/* ─── Le texte officiel ───────────────────────────────────────────────────── */

const empreinte = (s) => createHash('sha256').update(s).digest('hex').slice(0, 16);

function pdfEnTexte(octets) {
  let dossier;
  try {
    dossier = mkdtempSync(join(tmpdir(), 'ab-bill-'));
    writeFileSync(join(dossier, 'bill.pdf'), octets);
    return execFileSync('pdftotext', ['-q', '-enc', 'UTF-8', join(dossier, 'bill.pdf'), '-'], { encoding: 'utf8', maxBuffer: 32 << 20 });
  } finally {
    if (dossier) rmSync(dossier, { recursive: true, force: true });
  }
}

/** Le texte anglais d'un projet (PDF « as introduced »), gardé en cache : jamais lu deux fois. */
async function texteOfficiel(projet) {
  if (!projet.presentationPdfUrl) return null;
  mkdirSync(CACHE_TEXTES, { recursive: true });
  const chemin = `${CACHE_TEXTES}/${projet.numero}.txt`;
  if (existsSync(chemin)) return readFileSync(chemin, 'utf8');
  const brut = pdfEnTexte(await lire(projet.presentationPdfUrl, { binaire: true }))
    .replace(/\f/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (brut.length < 200) throw new Error(`projet ${projet.numero} : PDF illisible (${brut.length} signes) — rien n'est résumé`);
  writeFileSync(chemin, brut, 'utf8');
  return brut;
}

/* ─── Le travail ──────────────────────────────────────────────────────────── */

const args = process.argv.slice(2);
const aDrapeau = (nom) => args.includes(`--${nom}`);
const valeur = (nom) => {
  const i = args.indexOf(`--${nom}`);
  return i >= 0 ? args[i + 1] : null;
};

async function main() {
  const projetsFichier = JSON.parse(readFileSync(SOURCE, 'utf8'));
  const limite = Number(valeur('limit')) || Infinity;
  const session = valeur('session') ? Number(valeur('session')) : null;
  const essai = aDrapeau('dry-run');

  const deja = existsSync(SORTIE) ? JSON.parse(readFileSync(SORTIE, 'utf8')) : { resumes: {} };
  const resumes = deja.resumes || {};
  const titres = existsSync(TITRES) ? JSON.parse(readFileSync(TITRES, 'utf8')) : {};
  titres.titres ||= {};

  // Les plus récents d'abord : la session en cours compte le plus.
  const projets = projetsFichier.bills
    .filter((p) => !session || p.introSession === session)
    .sort((a, b) => (b.introSession - a.introSession) || String(a.num).localeCompare(String(b.num), 'en', { numeric: true }));
  console.log(`Résumés en langage clair — ${projets.length} projets de loi`);
  console.log(`modèle ${MODELE}, consigne v${VERSION_CONSIGNE}${essai ? ' — ESSAI, rien ne sera dépensé' : ''}`);

  const aFaire = [];
  for (const projet of projets) {
    projet.numero = `${projet.legislature}-${projet.introSession}-${projet.num}`;
    const texte = await texteOfficiel(projet);
    if (!texte) {
      console.log(`  projet ${projet.numero} — aucun PDF publié`);
      continue;
    }
    const tronque = texte.length > MAX_SIGNES;
    const envoye = tronque ? texte.slice(0, MAX_SIGNES) : texte;
    const signature = `${MODELE}|v${VERSION_CONSIGNE}|${empreinte(envoye)}`;
    const fait = (l) => resumes[`${projet.numero}-${l}`]?.signature === signature || resumes[`${projet.numero}-${l}`]?.relu;
    if (fait('en') && fait('fr')) continue;
    aFaire.push({ projet, texte: envoye, tronque, signature, signes: texte.length });
  }

  if (!aFaire.length) {
    console.log('\nTout est à jour : aucun résumé à refaire.');
    return;
  }

  const lot = aFaire.slice(0, limite);
  const jetonsEntree = lot.reduce((n, x) => n + Math.ceil(x.texte.length / 4) + 700, 0);
  const jetonsSortie = lot.length * 900;   // deux listes de puces et un titre
  const cout = (jetonsEntree / 1e6) * TARIF.entree + (jetonsSortie / 1e6) * TARIF.sortie;
  console.log(`\n${aFaire.length} projets à résumer (FR + EN)${lot.length < aFaire.length ? `, ${lot.length} dans ce lot` : ''}`);
  console.log(`  textes : médiane ${mediane(lot.map((x) => x.signes))} signes, `
    + `le plus long ${Math.max(...lot.map((x) => x.signes))}, `
    + `${lot.filter((x) => x.tronque).length} tronqué(s) au-delà de ${MAX_SIGNES}`);
  console.log(`  estimation : ${cout.toFixed(2)} $ US au plein tarif`);

  if (essai) {
    console.log('\nEssai : aucun appel au modèle, rien n\'a été écrit (les PDF lus restent en cache).');
    return;
  }

  const cle = process.env.ANTHROPIC_API_KEY || cleDepuisFichier();
  if (!cle) throw new Error('ANTHROPIC_API_KEY manque — ni dans l\'environnement, ni dans api.env.');
  const anthropic = new Anthropic({ apiKey: cle });

  let faits = 0;
  let coutReel = 0;
  const enregistrer = () => {
    ecrireJson(SORTIE, {
      luLe: new Date().toISOString(),
      modele: MODELE,
      versionConsigne: VERSION_CONSIGNE,
      avis: 'Résumés écrits par un modèle de langage à partir du texte officiel anglais de l\'Assemblée. Ils ne sont pas officiels.',
      resumes,
    });
    ecrireJson(TITRES, {
      avis: 'Traductions françaises des titres, faites par un modèle de langage. L\'Assemblée législative de l’Alberta ne publie qu\'en anglais : aucun de ces titres n\'est officiel.',
      modele: MODELE,
      titres: titres.titres,
    });
  };
  for (const x of lot) {
    const entete = x.tronque
      ? `\n\nWARNING: the text below was TRUNCATED at ${MAX_SIGNES} characters. Summarise what you read, without pretending to cover the rest.`
      : '';
    const titre = x.projet.titleEn || x.projet.title;
    const reponse = await anthropic.messages.create({
      model: MODELE,
      max_tokens: MAX_JETONS_SORTIE,
      system: CONSIGNE + entete,
      tools: [OUTIL],
      tool_choice: { type: 'tool', name: 'resume' },
      messages: [{ role: 'user', content: `Bill ${x.projet.num}, ${titre}\n\n${x.texte}` }],
    });

    const sortie = reponse.content.find((c) => c.type === 'tool_use')?.input;
    if (!sortie) throw new Error(`projet ${x.projet.numero} : le modèle n'a pas répondu par l'outil.`);
    const u = reponse.usage;
    coutReel += (u.input_tokens / 1e6) * TARIF.entree + (u.output_tokens / 1e6) * TARIF.sortie;

    let puces = { en: [], fr: [] };
    if (!sortie.sansContenu) {
      try {
        puces = { en: normaliserPuces(sortie.puces_en, x, 'en'), fr: normaliserPuces(sortie.puces_fr, x, 'fr') };
      } catch (e) { console.log(`  ${x.projet.numero} — ÉCARTÉ : ${e.message}`); continue; }
    }
    if (typeof sortie.titre_fr === 'string' && sortie.titre_fr.trim() && sortie.titre_fr.length < 300) {
      titres.titres[x.projet.numero] = sortie.titre_fr.trim().replace(/^Projet de loi\s+\S+\s*,\s*/i, '');
    }
    for (const langue of ['en', 'fr']) {
      resumes[`${x.projet.numero}-${langue}`] = {
        numero: x.projet.numero,
        langue,
        puces: puces[langue],
        sansContenu: !!sortie.sansContenu,
        tronque: x.tronque,
        signature: x.signature,
        modele: MODELE,
        faitLe: new Date().toISOString(),
      };
    }
    faits += 1;
    const etat = sortie.sansContenu ? 'sans contenu à résumer' : `${puces.en.length} + ${puces.fr.length} puces`;
    console.log(`  ${x.projet.numero} — ${etat}${x.tronque ? ', texte tronqué' : ''}`);
    enregistrer();   // après chaque projet : un arrêt en cours de route ne fait rien repayer
  }
  enregistrer();
  console.log(`\n${faits} projets résumés (FR + EN), ${coutReel.toFixed(2)} $ US réellement dépensés.`);
}

/** Les puces telles qu'on accepte de les publier ; tout le reste est refusé plutôt que rendu de travers. */
function normaliserPuces(brut, x, langue) {
  let puces = brut;
  if (typeof puces === 'string') {
    try { puces = JSON.parse(puces); }
    catch { puces = [...puces.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1].replace(/\\"/g, '"')); }
  }
  if (!Array.isArray(puces) || !puces.length) throw new Error(`(${langue}) pas de tableau de puces lisible`);
  puces = puces.map((p) => String(p).trim()).filter(Boolean);
  if (puces.length > MAX_PUCES) throw new Error(`(${langue}) ${puces.length} puces rendues, le maximum est ${MAX_PUCES}`);
  const trop = puces.find((p) => p.length > 300);
  if (trop) throw new Error(`(${langue}) une puce fait ${trop.length} signes — réponse mal formée`);
  return puces;
}

function mediane(xs) {
  const t = [...xs].sort((a, b) => a - b);
  return t.length % 2 ? t[(t.length - 1) / 2] : Math.round((t[t.length / 2 - 1] + t[t.length / 2]) / 2);
}

function cleDepuisFichier() {
  if (!existsSync('api.env')) return null;
  const m = readFileSync('api.env', 'utf8').match(/^ANTHROPIC_API_KEY\s*=\s*(.+)$/m);
  return m ? m[1].trim().replace(/^["']|["']$/g, '') : null;
}

main().catch((e) => { console.error(e.message); process.exit(1); });
