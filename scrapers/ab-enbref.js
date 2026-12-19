// Robot — « En bref » : une phrase claire par projet (anglais + français), affichée à la place du
// titre officiel sur la carte du projet. Le titre officiel anglais reste dessous, en petit.
//
// Copié de DossierNewfoundland (scrapers/nl-enbref.js, 18 déc. 2026), lui-même pris de DossierTexas,
// où Martin l’avait demandé ainsi :
// « 20 lignes d'IA c'est trop, personne va lire ça. Un récap du récap, en langage clair. »
// La liste détaillée reste dans la carte, au clic.
//
// Trois écarts avec le Texas, voulus :
//  1. Le Texas repart de data/bills-resumes-en.json, du HTML d'affichage qui porte déjà les votes
//     et les mémoires. Ici on lit data/resumes.json, les puces brutes de scrapers/ab-resumes.js :
//     rien à démêler, rien à nettoyer.
//  2. Les langues sont l'anglais et le français, pas l'espagnol.
//  3. Le nom de l'assemblée est fixé dans la consigne. Le lot de résumés du 18 déc. a écrit
//     le nom de l’assemblée. Ici c’est l’Assemblée législative de l’Alberta.
//
// Écrit data/bills-enbref.json : { id: { en, fr } }. Un projet qui a déjà sa phrase n'est pas refait.
// Nécessite ANTHROPIC_API_KEY (api.env ou l'environnement, jamais écrite dans le code).
// Usage : node scrapers/ab-enbref.js [--dry-run] [--limit 10] [--ids 31-2-1,31-2-2]
//
// DANS scripts/refresh.js, en mode doux. Un projet qui a déjà sa phrase n’est pas refait, donc un
// passage quotidien ne coûte que les nouveaux projets, quelques cents. Le Texas, lui, le lance à
// la main. Une panne du modèle n’empêche pas la publication du reste.

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import Anthropic from '@anthropic-ai/sdk';
import { apostropheFr, montantFr, sansVirguleAvantEt } from './ab-commun.js';

// Sonnet 5 : le réglage sans réflexion y fonctionne. Sonnet 5.5 l'a refusé (16 déc. 2026).
const MODEL = 'claude-sonnet-5';
const PARALLELE = 4;
const args = process.argv.slice(2);
const opt = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : null);
const IDS = opt('--ids')?.split(',') || null;
const LIMIT = Number(opt('--limit')) || Infinity;
const SEC = args.includes('--dry-run');
const FICHIER = 'data/bills-enbref.json';
const MAX_EN = 160, MAX_FR = 180;

const CONSIGNE = `You write the "In short" line of an Alberta bill for an independent, nonpartisan citizen website. It replaces the long official title on the bill's card, so a voter understands the bill in one glance.

Rules:
- English: ONE sentence, 25 words at most (${MAX_EN} characters at most). Plain everyday words, the way you'd tell a neighbour. No legal jargon, no section numbers.
- Say what would change and for whom. Keep the one key number if there is one (an amount, an age, a date).
- Use "would" (it is a proposal, not a law). Start with who is affected or what changes, never with "This bill" or "The bill".
- Only facts from the official title and the summary. Never invent, never judge, no loaded verbs ("attack", "protect", "crack down") unless the official text itself says so.
- Then the same sentence in Quebec French, ${MAX_FR} characters at most, same meaning. Use "permettrait", "obligerait", "créerait".
- In French the legislature is ALWAYS « Assemblée législative ». Never « Chambre d’assemblée », never « Assemblée nationale »: those are other provinces.
- French punctuation: never a semicolon. Never an em dash. Never a comma before « et ». Same in English: never a comma before "and", never an em dash.

Answer with JSON only: {"en": "...", "fr": "..."}.`;

async function main() {
  const bills = JSON.parse(readFileSync('data/bills.json', 'utf8')).bills;
  const resumes = existsSync('data/resumes.json') ? JSON.parse(readFileSync('data/resumes.json', 'utf8')).resumes : {};
  const faitsAvant = existsSync(FICHIER) ? JSON.parse(readFileSync(FICHIER, 'utf8')) : {};

  // Seulement les projets qui ont déjà un résumé : la phrase est un récap du résumé. Un projet sans
  // texte publié (n° 37, n° 44) n'en a pas. On n'invente rien à partir du seul titre.
  const cle = (b) => `${b.legislature}-${b.introSession}-${b.num}`;
  const aFaire = bills
    .map((b) => ({ b, k: cle(b) }))
    .filter(({ b, k }) => (!IDS || IDS.includes(k)) && !faitsAvant[b.id] && resumes[`${k}-en`]?.puces?.length)
    .slice(0, LIMIT === Infinity ? undefined : LIMIT);

  console.log(`Phrases « En bref » — ${bills.length} projets de loi`);
  console.log(`modèle ${MODEL}${SEC ? ' — ESSAI, rien ne sera dépensé' : ''}`);
  const sansResume = bills.filter((b) => !resumes[`${cle(b)}-en`]?.puces?.length).map((b) => `n° ${b.num}`);
  if (sansResume.length) console.log(`  sautés, pas de résumé : ${sansResume.join(', ')}`);
  console.log(`\n${aFaire.length} phrases à écrire (EN + FR)`);
  if (SEC || !aFaire.length) {
    // ~700 jetons en entrée et ~150 en sortie par projet, au tarif Sonnet (3 $ / 15 $ le million).
    console.log(`  estimation : ${(aFaire.length * (700 * 3 + 150 * 15) / 1e6).toFixed(2)} $ US au plein tarif`);
    if (SEC) console.log("\nEssai : aucun appel au modèle, rien n'a été écrit.");
    return;
  }

  // La clé : l'environnement d'abord (le robot la reçoit en secret du dépôt), sinon api.env, qui
  // est ignoré par git. Même lecture que le scraper de résumés. Jamais de clé dans le code.
  const cleApi = process.env.ANTHROPIC_API_KEY || cleDepuisFichier();
  if (!cleApi) throw new Error("ANTHROPIC_API_KEY manque : ni dans l'environnement, ni dans api.env.");
  const client = new Anthropic({ apiKey: cleApi });
  let faits = 0, rates = 0, entree = 0, sortie = 0;
  const un = async ({ b, k }) => {
    try {
      const puces = resumes[`${k}-en`].puces.map((p) => `- ${p}`).join('\n');
      const messages = [{ role: 'user', content: `Bill ${b.num}\nOfficial title: ${b.titleEn}\n\nSummary:\n${puces}` }];
      let j = null;
      for (let essai = 0; essai < 3; essai++) {
        const r = await client.messages.create({
          model: MODEL, max_tokens: 600, thinking: { type: 'disabled' }, system: CONSIGNE,
          output_config: { effort: 'low', format: { type: 'json_schema', schema: {
            type: 'object', additionalProperties: false, required: ['en', 'fr'],
            properties: { en: { type: 'string' }, fr: { type: 'string' } },
          } } },
          messages,
        });
        entree += r.usage.input_tokens; sortie += r.usage.output_tokens;
        const brut = r.content.find((x) => x.type === 'text')?.text || '{}';
        try { j = JSON.parse(brut); } catch { j = {}; }
        if (!j.en || !j.fr) { j = null; continue; }
        // Le modele ecrit « l'alcool » avec la droite : on remet l’apostrophe francaise, comme
        // partout ailleurs sur le site. L’anglais garde la sienne, celle de la source officielle.
        j = { en: sansVirguleAvantEt(j.en.trim()), fr: sansVirguleAvantEt(montantFr(apostropheFr(j.fr.trim()))) };
        if (j.en.length <= MAX_EN && j.fr.length <= MAX_FR) break;
        messages.push({ role: 'assistant', content: brut },
          { role: 'user', content: `Too long (English ${j.en.length}/${MAX_EN}, French ${j.fr.length}/${MAX_FR} characters). Rewrite both shorter, one complete sentence each, same meaning.` });
        j = null;
      }
      if (!j) throw new Error('aucune phrase valable après 3 essais');
      faitsAvant[b.id] = j;
      faits++;
      console.log(`  n° ${b.num} : ${j.en}`);
    } catch (e) { rates++; console.warn(`  n° ${b.num} : sauté (${String(e.message).slice(0, 200)})`); }
  };
  const file = [...aFaire];
  await Promise.all(Array.from({ length: PARALLELE }, async () => { while (file.length) await un(file.shift()); }));
  writeFileSync(FICHIER, JSON.stringify(faitsAvant, null, 0));
  const cout = (entree * 3 + sortie * 15) / 1e6;
  console.log(`\n${faits} phrases écrites${rates ? `, ${rates} sautées` : ''}, ${cout.toFixed(2)} $ US réellement dépensés.`);
}

function cleDepuisFichier() {
  if (!existsSync('api.env')) return null;
  const m = readFileSync('api.env', 'utf8').match(/^ANTHROPIC_API_KEY\s*=\s*(.+)$/m);
  return m ? m[1].trim().replace(/^["']|["']$/g, '') : null;
}

if (/ab-enbref\.js$/.test(process.argv[1] || '')) main().catch((e) => { console.error(e); process.exit(1); });
