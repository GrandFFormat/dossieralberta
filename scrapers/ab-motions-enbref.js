// Robot — « En bref » : une phrase claire par motion (anglais + français), pour le Journal de l'accueil et le flux RSS
// (Martin, 28 déc. 2026). L'Alberta ne publie ses motions qu'en anglais. Les 54 premières ont été
// écrites et relues à la main ; ce robot ne fait que les suivantes. Même modèle que ab-enbref.js.
//
// Lit data/motions.json, écrit data/motions-enbref.json : { "31-2-gouvernement-54": { empreinte, en, fr } }.
// L'empreinte est celle du texte anglais : une motion amendée change de texte, donc sa phrase est refaite.
// scrapers/build-news-data.js compare la même empreinte et cite l'anglais quand la phrase manque.
//
// Nécessite ANTHROPIC_API_KEY (api.env ou l'environnement, jamais écrite dans le code).
// Usage : node scrapers/ab-motions-enbref.js [--dry-run] [--limit 5] [--essai gouvernement-41,depute-513]
//   --essai : refait ces motions et montre le résultat, sans rien écrire.
//
// Dans scripts/refresh.js, en mode doux, après motions.js. Sans nouvelle motion, aucun appel.

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import Anthropic from '@anthropic-ai/sdk';
import { apostropheFr, montantFr, sansVirguleAvantEt } from './ab-commun.js';

const MODEL = 'claude-sonnet-5';   // comme ab-enbref.js
const args = process.argv.slice(2);
const opt = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : null);
const ESSAI = opt('--essai')?.split(',') || null;
const LIMIT = Number(opt('--limit')) || 25;   // plafond par passage : une source cassée ne coûte pas cher
const SEC = args.includes('--dry-run');
const FICHIER = 'data/motions-enbref.json';
const MAX = 215, MAX_EN = 200;

const CONSIGNE = `Tu écris en français du Québec la phrase qui résume une motion de l'Assemblée législative de l'Alberta, pour un site citoyen indépendant et non partisan. Elle s'affiche ainsi : « Motion 516 (député·e), rejetée : <ta phrase> ». Le texte officiel n'existe qu'en anglais.

Règles :
- UNE phrase, ${MAX - 45} caractères au maximum : garde l'essentiel, laisse tomber le secondaire. Elle commence par un verbe à l'infinitif : Demander, Affirmer, Limiter, Recommander… Elle doit rester vraie que la motion soit adoptée, rejetée ou à débattre. Ne dis jamais si elle est adoptée.
- Des mots de tous les jours, comme pour l'expliquer à un voisin. Pas de jargon. Garde le chiffre ou la date clé s'il y en a un.
- Seulement ce que dit le texte. N'ajoute aucun fait, aucun contexte, aucun jugement.
- Si un amendement adopté suit le texte, résume la motion APRÈS l'amendement : ce qu'il retire n'existe plus.
- Si un article du Règlement est modifié sans que le texte dise à quoi il sert, dis seulement ce qui change. Ne devine pas.
- « consider » = envisager. Garde cette nuance.
- Une opinion contenue dans la motion n'est pas un fait. Écris « Affirmer que… », jamais « Reconnaître que… », même si le texte dit « recognize » ou « acknowledge ».
- « urge the Government » = demander au gouvernement. « urge the Government of Canada » = demander à Ottawa. « Lieutenant Governor in Council » = le cabinet. « Committee of the Whole » = comité plénier. « Standing Orders » = Règlement de l'Assemblée. « Child and Youth Advocate » = défenseur ou défenseure des enfants et des jeunes. « Information and Privacy Commissioner » = commissaire à l'information et à la protection de la vie privée. « Alberta Sovereignty Within a United Canada Act » = la loi albertaine sur la souveraineté, à mentionner quand la motion s'appuie dessus. « Bill 25 » = projet de loi 25 : son titre est en anglais, dis plutôt en deux mots de quoi il traite si le titre le dit clairement.
- Langage neutre, apostrophe et guillemets français. Jamais de tiret cadratin, jamais de point-virgule, jamais de virgule avant « et ». Termine par un point.

Exemples :
- Limiter à une heure par étape le reste du débat sur les projets de loi 25, 28, 29 et 32.
- Demander au gouvernement de faire de septembre le Mois de la sensibilisation au cancer chez l'enfant.
- Changer des membres dans neuf comités de l'Assemblée.

Puis la même phrase en anglais simple, même sens, ${MAX_EN - 40} caractères au maximum, qui commence par un verbe : « Urge the government to… », « Limit… », « Change… ». Jamais de virgule avant « and », jamais de tiret cadratin ni de point-virgule.

Réponds en JSON seulement : {"fr": "...", "en": "..."}.`;

const empreinte = (m) => createHash('sha1').update((m.texteEn || '') + (m.amendementEn || '')).digest('hex').slice(0, 12);

function defaut(fr, en) {
  if (!fr || !en) return 'Il manque une des deux phrases.';
  if (en.length > MAX_EN) return `Anglais trop long : ${en.length} caractères, le maximum est ${MAX_EN}.`;
  if (fr.length > MAX) return `Trop long : ${fr.length} caractères, le maximum est ${MAX}.`;
  if (/[—;]/.test(fr + en)) return 'Pas de tiret cadratin ni de point-virgule.';
  if (!/^\p{Lu}\p{L}*(?:er|ir|re|oir)\b/u.test(fr) && !/^Ne pas /.test(fr)) return "La phrase doit commencer par un verbe à l'infinitif.";
  return '';
}

async function main() {
  const j = JSON.parse(readFileSync('data/motions.json', 'utf8'));
  const phrases = existsSync(FICHIER) ? JSON.parse(readFileSync(FICHIER, 'utf8')) : {};
  const cle = (m) => `${j.legislature}-${j.session}-${m.type}-${m.num}`;
  const aFaire = j.motions
    .filter((m) => m.texteEn && (ESSAI ? ESSAI.includes(`${m.type}-${m.num}`) : phrases[cle(m)]?.empreinte !== empreinte(m)))
    .slice(0, LIMIT);

  console.log(`« En bref » des motions : ${j.motions.length} motions, ${aFaire.length} phrase(s) à écrire${SEC ? ' (essai à sec, rien ne sera dépensé)' : ''}`);
  if (SEC || !aFaire.length) { aFaire.forEach((m) => console.log(`  ${cle(m)}`)); return; }

  const cleApi = process.env.ANTHROPIC_API_KEY || cleDepuisFichier();
  if (!cleApi) throw new Error("ANTHROPIC_API_KEY manque : ni dans l'environnement, ni dans api.env.");
  const client = new Anthropic({ apiKey: cleApi });
  let faits = 0, rates = 0, entree = 0, sortie = 0;
  for (const m of aFaire) {
    try {
      const messages = [{ role: 'user', content: `Motion ${m.num}\n\n${m.texteEn}${m.amendementEn ? `\n\nAMENDMENT AGREED TO:\n${m.amendementEn}` : ''}` }];
      let fr = '', en = '', probleme = '';
      for (let essai = 0; essai < 3; essai++) {
        const r = await client.messages.create({
          model: MODEL, max_tokens: 700, thinking: { type: 'disabled' }, system: CONSIGNE,
          output_config: { effort: 'low', format: { type: 'json_schema', schema: {
            type: 'object', additionalProperties: false, required: ['fr', 'en'], properties: { fr: { type: 'string' }, en: { type: 'string' } },
          } } },
          messages,
        });
        entree += r.usage.input_tokens; sortie += r.usage.output_tokens;
        const brut = r.content.find((x) => x.type === 'text')?.text || '{}';
        try { const r2 = JSON.parse(brut); fr = r2.fr || ''; en = r2.en || ''; } catch { fr = ''; en = ''; }
        fr = sansVirguleAvantEt(montantFr(apostropheFr(fr.trim())));
        en = sansVirguleAvantEt(en.trim());
        probleme = defaut(fr, en);
        if (!probleme) break;
        messages.push({ role: 'assistant', content: brut }, { role: 'user', content: `${probleme} Réécris la phrase, même sens.` });
      }
      if (probleme) throw new Error(`aucune phrase valable après 3 essais (${probleme})`);
      if (!ESSAI) phrases[cle(m)] = { empreinte: empreinte(m), en, fr };
      faits++;
      console.log(`  ${cle(m)} : ${fr}\n    ${en}`);
    } catch (e) { rates++; console.warn(`  ${cle(m)} : sautée (${String(e.message).slice(0, 200)})`); }
  }
  if (!ESSAI && faits) writeFileSync(FICHIER, JSON.stringify(phrases, null, 1));
  console.log(`${faits} phrase(s)${ESSAI ? ' (essai, rien écrit)' : ' écrites'}${rates ? `, ${rates} sautée(s)` : ''}, ${((entree * 3 + sortie * 15) / 1e6).toFixed(3)} $ US dépensés.`);
}

function cleDepuisFichier() {
  if (!existsSync('api.env')) return null;
  const m = readFileSync('api.env', 'utf8').match(/^ANTHROPIC_API_KEY\s*=\s*(.+)$/m);
  return m ? m[1].trim().replace(/^["']|["']$/g, '') : null;
}

main().catch((e) => { console.error(e); process.exit(1); });
