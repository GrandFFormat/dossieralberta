// Génère « Quoi de neuf » à partir des données déjà scrapées, et l'injecte dans
// index.html entre les marqueurs NEWS_DATA_START / NEWS_DATA_END.
//
// Avant, ce bloc était écrit À LA MAIN : il est resté figé au 12 juin 2026
// pendant trois mois, donnant l'impression d'un site à l'abandon alors qu'il ne
// s'était simplement rien passé (Assemblée ajournée puis dissoute).
//
// N.-B. (3 déc. 2026) : les motions de l'Assemblée (data/motions.json), plus les grands
// événements écrits à la main (data/evenements.json). Tout est FACTUEL, aucun jugement.
//
// Les titres sont tronqués pour rester lisibles ; le texte complet vit déjà sur
// la fiche du projet de loi.

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';

const HTML_PATH = 'gabarit.html';   // le MODÈLE, jamais servi : les pages en sont tirées
// Le XML vit sous api/ et NON à la racine : Vercel sert le système de fichiers
// avant les réécritures, donc un /feed.xml statique court-circuiterait la
// fonction api/feed.js qui compte les lectures. api/ n'est pas servi tel quel.
const FEED_PATH = 'api/feed-data.xml';
const SITE = 'https://dossieralberta.ca';
const START_MARKER = '/* NEWS_DATA_START';
const END_MARKER = '/* NEWS_DATA_END */';
const MAX_ITEMS = 80; // le front paginera par fenêtres de 7 jours

const MOIS_FR = ['janvier','février','mars','avril','mai','juin','juillet','août','septembre','octobre','novembre','décembre'];
const MOIS_EN = ['January','February','March','April','May','June','July','August','September','October','November','December'];

function labels(iso) {
  const [a, m, j] = iso.split('-').map(Number);
  return { fr: `${j === 1 ? "1er" : j} ${MOIS_FR[m - 1]} ${a}`, en: `${MOIS_EN[m - 1]} ${j}, ${a}` };
}

function court(s, max = 105) {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > max ? t.slice(0, max - 1).trimEnd() + '…' : t;
}

function lire(path, cle) {
  try { return JSON.parse(readFileSync(path, 'utf-8'))[cle] || []; }
  catch { return []; }
}

function main() {
  // N.-B. (Martin, 3 déc. 2026) : le fil montre les MOTIONS de l'Assemblée. Les dépôts et les
  // sanctions de projets de loi qu'il montrait avant répétaient la bande « Projets de loi
  // récemment actifs ». Les motions viennent de data/motions.json (scrapers/motions.js, lu dans
  // le Feuilleton). Une motion paraît à la date de son règlement ; à débattre, à la date de son
  // premier Feuilleton. Le guid porte le statut : une motion adoptée revient dans le flux RSS.
  const items = [];
  let motions = [], session = '';
  try { const j = JSON.parse(readFileSync('data/motions.json', 'utf-8')); motions = j.motions || []; session = `${j.legislature}-${j.session}`; }
  catch { throw new Error('data/motions.json absent ou illisible : lancer scrapers/motions.js'); }
  // Martin (3 déc. 2026) : une ligne courte, le sujet seulement ; le menu ne donne que la source.
  // Les motions n'ont pas de titre officiel : le sujet est le début du texte officiel, sans la
  // formule d'ouverture (« que l'Assemblée législative exhorte le gouvernement à »), en entier.
  const STATUT = {
    aDebattre: ['à débattre', 'to be debated'],
    adoptee: ['adoptée', 'carried'],
    adopteeAmendee: ['adoptée avec amendement', 'carried as amended'],
    rejetee: ['rejetée', 'defeated'],
    retiree: ['retirée', 'withdrawn'],
    debatAjourne: ['débat ajourné', 'debate adjourned'],
  };
  const sujet = (t, langue) => {
    const debut = langue === 'fr'
      ? /^que (?:(?:l’Assemblée législative|la Chambre)\s+exhorte le gouvernement(?: du Nouveau[- ]Brunswick)?\s+(?:à|d’|de)\s*:?\s*)?/i
      : /^that (?:(?:the Legislative Assembly|this House)\s+urges? the Government(?: of Alberta)?\s+to\s*:?\s*)?/i;
    const mots = String(t || '').replace(debut, '').replace(/^[•\s:]+/, '').split(/\s+/).filter(Boolean);
    if (!mots.length) return '';
    return mots.join(' ').replace(/[,;:.]+$/, '');
  };
  // « En bref » (Martin, 28 déc. 2026) : data/motions-enbref.json, une phrase claire par motion, EN et FR.
  // L'empreinte du texte anglais la rend caduque si la motion est amendée : on revient alors à la
  // citation du texte plutôt que de montrer un résumé qui ne correspond plus.
  let phrases = {};
  try { phrases = JSON.parse(readFileSync('data/motions-enbref.json', 'utf-8')); } catch {}
  const enBref = (m) => {
    const p = phrases[`${session}-${m.type}-${m.num}`];
    return p && p.empreinte === createHash('sha1').update((m.texteEn || '') + (m.amendementEn || '')).digest('hex').slice(0, 12) ? p : null;
  };
  const auteurFr = (a) => String(a || '').replace(/\bHon\. /g, '').replace(/\bon behalf of\b/g, 'au nom de')
    .replace(/\bMr\. /g, 'M. ').replace(/\b(?:Mrs\.|Ms\.?) /g, 'Mme ').replace(/^MLA (.+)$/, '$1, député·e');
  let sansPhrase = 0;
  for (const m of motions) {
    const st = STATUT[m.statut];
    if (!st) continue;
    const date = m.statut === 'aDebattre' ? m.premiereParution : m.dateStatut;
    if (!date) continue;
    // Alberta : « Government Motions » ou « Motions Other Than Government Motions » (simples député·e·s,
    // de tout parti). Le texte officiel n'existe qu'en anglais ; sans « En bref », on le cite tel quel.
    const typeFr = m.type === 'gouvernement' ? 'gouvernement' : 'député·e';
    const typeEn = m.type === 'gouvernement' ? 'Government' : 'Private Member';
    const sEn = court(sujet(m.dispositifEn, 'en').replace(/^the Legislative Assembly\s+/i, '').replace(/^\(a\)\s*/, ''), 150);
    const bref = enBref(m), fr = bref?.fr, en = bref?.en;
    if (!bref) sansPhrase++;
    const nom = `Motion ${m.num} (${typeFr})`, nomEn = `Motion ${m.num} (${typeEn})`;
    const tete = `${nom}, ${st[0]}`, teteEn = `${nomEn}, ${st[1]}`;
    items.push({
      date,
      text: `${tete}${fr ? ` : ${fr}` : sEn ? ` : « ${sEn} » (en anglais)` : ''}`,
      textEn: `${teteEn}${en ? `: ${en}` : sEn ? `${m.amendementEn ? '. Original text' : ''}: ${sEn}` : ''}`,
      link: m.sourceEn || 'https://www.assembly.ab.ca/assembly-business/assembly-records/votes-and-proceedings',
      guid: `motion-${m.type}-${m.num}-${m.statut}-${date}`,
      motion: { ...(bref ? { nom, nomEn, resultat: st[0], resultatEn: st[1], statut: m.statut, bref: fr, brefEn: en } : {}), sourceFr: m.sourceEn || '', sourceEn: m.sourceEn || '', auteur: m.auteurEn || '', auteurFr: auteurFr(m.auteurEn), texte: m.texteEn || '', ...(m.amendementEn ? { amendement: m.amendementEn } : {}) },
    });
  }

  if (sansPhrase) console.log(`${sansPhrase} motion(s) sans « En bref » : le début du texte officiel est cité.`);

  // 4. Les grands événements de l'Assemblée (dissolution, élection, conseil des ministres…), écrits
  //    à la main dans data/evenements.json, chacun daté et sourcé (23 oct. 2026).
  try {
    for (const e of JSON.parse(readFileSync('data/evenements.json', 'utf-8')).evenements ?? []) {
      items.push({ date: e.date, text: e.text, textEn: e.textEn, link: e.link || `${SITE}/`, guid: `evenement-${e.date}-${e.text.length}` });
    }
  } catch {}

  // Une session sans motion encore inscrite donne un fil vide, pas une erreur : la page le dit.

  items.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  const retenus = items.slice(0, MAX_ITEMS).map((it) => {
    const l = labels(it.date);
    return { date: it.date, label: l.fr, labelEn: l.en, text: it.text, textEn: it.textEn, link: it.link, guid: it.guid, ...(it.motion ? { motion: it.motion } : {}) };
  });

  const html = readFileSync(HTML_PATH, 'utf-8');
  const startIdx = html.indexOf(START_MARKER);
  const endIdx = html.indexOf(END_MARKER);
  if (startIdx === -1 || endIdx === -1) {
    throw new Error(`Marqueurs NEWS_DATA_START/END introuvables dans ${HTML_PATH}`);
  }

  // Le Journal de l'accueil français montre les dernières motions, peu importe leur date (28 déc. 2026).
  writeFileSync('data/fil-motions.json', JSON.stringify(retenus, null, 1));

  // Martin (3 déc. 2026) : la page ne montre que les 14 derniers jours (2 semaines). Le robot passe chaque jour ;
  // le flux RSS garde tout l'historique.
  const depuis = new Date(Date.now() - 14 * 864e5).toLocaleDateString('en-CA', { timeZone: 'America/Edmonton' });
  const semaine = retenus.filter((it) => it.date >= depuis);

  const block =
    `${START_MARKER} — généré par scrapers/build-news-data.js à partir de data/motions.json\n` +
    `   et data/evenements.json. Ne pas éditer à la main : relancer le build.\n` +
    `   Généré le ${new Date().toISOString()} */\n` +
    `const newsItems = ${JSON.stringify(semaine, null, 2)};\n`;

  writeFileSync(HTML_PATH, html.slice(0, startIdx) + block + html.slice(endIdx));
  console.log(semaine.length ? `${semaine.length} événement(s) des 14 derniers jours (sur ${retenus.length}) injecté(s) dans « Quoi de neuf ».` : 'Aucune motion pour l’instant : « Quoi de neuf » est vide.');

  // Flux RSS : les MÊMES événements, une seule source de vérité. Généré ici et
  // non dans un script à part, pour qu'il ne puisse jamais diverger du bloc
  // affiché. Le guid est stable (type + numéro + date) : un agrégateur ne
  // republiera pas un événement déjà vu quand le fichier est régénéré.
  writeFileSync(FEED_PATH, rss(retenus));
  console.log(`✓ ${FEED_PATH} : ${retenus.length} item(s).`);
}

// Le strict nécessaire de RSS 2.0, sans dépendance. Dates au format RFC 822
// exigé par le standard, à midi heure d’Edmonton pour ne pas glisser d'un jour
// en UTC. Tout texte passe par xml() : un « & » dans un titre de loi (fréquent)
// suffirait sinon à rendre le flux illisible.
function xml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function rfc822(iso) {
  return new Date(`${iso}T12:00:00-07:00`).toUTCString();
}
function rss(items) {
  const entries = items.map((it) => `    <item>
      <title>${xml(it.text)}</title>
      <link>${xml(it.link || SITE)}</link>
      <guid isPermaLink="false">${xml(it.guid || `${it.date}-${it.text}`)}</guid>
      <pubDate>${rfc822(it.date)}</pubDate>
      <description>${xml(it.text)}</description>
    </item>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>DossierAlberta — Quoi de neuf</title>
    <link>${SITE}/</link>
    <atom:link href="${SITE}/${FEED_PATH}" rel="self" type="application/rss+xml"/>
    <description>Les motions de l'Assemblée législative de l’Alberta : inscrites au Feuilleton, adoptées, rejetées ou retirées. Site citoyen indépendant, données publiques officielles.</description>
    <language>fr-CA</language>
    <lastBuildDate>${new Date().toUTCString()}</lastBuildDate>
${entries}
  </channel>
</rss>
`;
}

main();
