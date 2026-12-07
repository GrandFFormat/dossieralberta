// Scraper — le lobbying déclaré sur chaque projet de loi (data/lobby.json → data/site/lobby-projets.json).
//
// SOURCE : le registre des lobbyistes de l'Alberta (albertalobbyistregistry.ca, Commissaire à l'éthique),
// application Oracle APEX. Le rapport public « Search Registry » liste les inscriptions actives (~1 200) ;
// chaque ligne a un lien « View » vers la fiche complète en PDF. Dans la fiche, la section « Lobbying
// Activity » donne une ligne par sujet, avec son type ; le type « Legislative Proposal, Bill or
// Resolution » nomme le projet de loi (« Bill 52 ») et explique ce que le lobbyiste en veut.
//
// DROITS : le registraire (Josh de Groot, 7 déc. 2026) : information publique, aucune permission
// requise, pas de jeu de données ; copier le tableau à la fréquence de notre choix. Pas de robots.txt
// sur le domaine (404, relu le 7 déc. 2026). Le robot se présente pour ce qu'il est (USER_AGENT) et
// garde 2 s entre deux lectures. Un refus (403, défi anti-robot) arrête tout : rien n'est contourné.
//
// RYTHME (Martin, 7 déc. 2026) : le lundi seulement (scripts/refresh.js), dans l'envoi du matin. Les
// fiches déjà lues ne sont jamais relues : une nouvelle déclaration porte un nouveau numéro de fiche.
//
// SESSION : les liens « View » portent une somme de contrôle liée à la session APEX ; on garde donc le
// témoin de session reçu à la première page, comme un navigateur. Aucune autre astuce.
//
// RATTACHEMENT : « Bill 52 » ne dit pas la session (les numéros recommencent à chaque session). Le
// projet retenu est celui qui porte ce numéro, déposé avant la fiche. S'il y en a plusieurs, on garde
// celui dont le titre ressemble au texte déclaré ; sinon la ligne va dans « aVerifier », pas en ligne.
// On ne devine rien.
//
// Usage : node scrapers/lobby.js [--max N] [--sans-lecture]
//   --max N : au plus N nouvelles fiches lues (essai) ; --sans-lecture : refait les rattachements depuis le cache.
//   Les cas que la règle ne tranche pas sont dans data/lobby.json, « aVerifier » ; on les règle dans
//   scrapers/lobby-rattachements.json.

import { existsSync, readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { load } from 'cheerio';
import { USER_AGENT } from './ab-commun.js';
import { lignesDuPdf } from './lobby-pdf.js';

const HOTE = 'https://www.albertalobbyistregistry.ca';
const RAPPORT = `${HOTE}/apex/f?p=171:936:0:::RIR:IREQ_ITEM_015_CHAR:Active`;
const CACHE_PATH = 'data/lobby.json';
const SITE_PATH = 'data/site/lobby-projets.json';
const DELAI_MS = 2000;
const max = (() => { const i = process.argv.indexOf('--max'); return i > 0 ? Number(process.argv[i + 1]) : Infinity; })();

const dormir = (ms) => new Promise((ok) => setTimeout(ok, ms));
const lireJson = (p, d) => (existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : d);

// --- Lecture HTTP polie, avec le témoin de session ------------------------------------------------
const temoins = new Map();
let derniere = 0;
async function demander(url, options = {}) {
  const attente = derniere + DELAI_MS - Date.now();
  if (attente > 0) await dormir(attente);
  derniere = Date.now();
  let adresse = url;
  for (let saut = 0; saut < 5; saut++) {
    const res = await fetch(adresse, {
      ...options,
      redirect: 'manual',
      headers: { 'User-Agent': USER_AGENT, Cookie: [...temoins].map(([k, v]) => `${k}=${v}`).join('; '), ...(options.headers || {}) },
    });
    for (const c of res.headers.getSetCookie?.() ?? []) {
      const [paire] = c.split(';');
      const i = paire.indexOf('=');
      if (i > 0) temoins.set(paire.slice(0, i).trim(), paire.slice(i + 1).trim());
    }
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      adresse = new URL(res.headers.get('location'), adresse).href;
      options = { headers: options.headers };
      continue;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status} pour ${adresse}`);
    return res;
  }
  throw new Error(`trop de redirections pour ${url}`);
}

// --- Le tableau des inscriptions actives, 15 lignes à la fois -------------------------------------
function lireLignes(html) {
  const $ = load(html);
  const lignes = [];
  $('tr').each((_, tr) => {
    const c = (h) => $(tr).find(`td[headers="${h}"]`).text().replace(/\s+/g, ' ').trim();
    const lien = $(tr).find('td[headers="ITEM_016_CHAR"] a').attr('href');
    const cd = lien?.match(/IDOC_CNTRL_CD:(\d+),/)?.[1];
    if (!cd) return;
    const tiret = (s) => (s === '-' ? '' : s);
    lignes.push({
      cd, lien,
      date: c('ITEM_002_DATE'), org: tiret(c('ITEM_005_CHAR')), client: tiret(c('ITEM_006_CHAR')),
      reg: c('ITEM_011_CHAR'), typeLobbyiste: c('ITEM_012_CHAR'), typeInscription: c('ITEM_014_CHAR'),
    });
  });
  const total = Number(html.match(/\d+ - \d+ of ([\d,]+)/)?.[1]?.replace(/,/g, '') ?? 0);
  return { lignes, total };
}

async function lireRegistre() {
  const premiere = await (await demander(RAPPORT)).text();
  if (/captcha|challenge-platform|cf-chl/i.test(premiere)) throw new Error('défi anti-robot : on arrête');
  const champ = (n) => premiere.match(new RegExp(`name="${n}" value="([^"]*)"`))?.[1];
  const id = (n) => premiere.match(new RegExp(`id="${n}" value="([^"]*)"`))?.[1];
  const instance = champ('p_instance');
  const ws = id('apexir_WORKSHEET_ID');
  const rapport = id('apexir_REPORT_ID');
  if (!instance || !ws || !rapport) throw new Error('le rapport du registre a changé de forme');
  let { lignes, total } = lireLignes(premiere);
  if (!total) throw new Error('nombre total d’inscriptions introuvable');
  const toutes = new Map(lignes.map((l) => [l.cd, l]));
  for (let debut = lignes.length + 1; debut <= total; debut += 15) {
    const corps = new URLSearchParams({
      p_request: 'APXWGT', p_flow_id: '171', p_flow_step_id: '936', p_instance: instance,
      p_widget_name: 'worksheet', p_widget_mod: 'ACTION', p_widget_action: 'PAGE',
      p_widget_action_mod: `pgR_min_row=${debut}max_rows=15rows_fetched=15`, x01: ws, x02: rapport,
    });
    const html = await (await demander(`${HOTE}/apex/wwv_flow.show`, {
      method: 'POST', body: corps, headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    })).text();
    const page = lireLignes(html).lignes;
    if (!page.length) throw new Error(`page vide à la ligne ${debut}`);
    for (const l of page) toutes.set(l.cd, l);
  }
  // Un écart de quelques lignes (inscription ajoutée pendant la lecture) est normal ; un trou, non.
  if (toutes.size < total * 0.95) throw new Error(`seulement ${toutes.size} inscriptions lues sur ${total}`);
  return { lignes: [...toutes.values()], total };
}

// --- La fiche PDF (lue par scrapers/lobby-pdf.js) ---------------------------------------------------
const PROJET_DE_LOI = 'Legislative Proposal, Bill or Resolution';

/** Les sujets d'une fiche qui touchent un projet de loi. Exporté pour les essais. */
export function lireSujets(octets) {
  const lignes = lignesDuPdf(octets);
  const sujets = [];
  let periode = null;
  let colonne = null;   // x de la colonne « Subject Matter Details »
  let sujet = null;
  const fermer = () => {
    if (!sujet) return;
    const m = sujet.titre.match(/^([^:]{3,60}):\s*(.*)$/);
    const type = m ? m[1].trim() : '';
    const titre = (m ? m[2] : sujet.titre).trim();
    const texte = sujet.texte.join(' ').replace(/\s+/g, ' ').trim();
    if (type === PROJET_DE_LOI || numerosDeProjet(titre).length) sujets.push({ periode, type, titre, texte });
    sujet = null;
  };
  for (const l of lignes) {
    const t = l.texte.trim();
    if (/^Lobbying Activity - Previous 6 Months/.test(t)) { fermer(); periode = 'passe'; colonne = null; continue; }
    if (/^Lobbying Activity - Next 6 Months/.test(t)) { fermer(); periode = 'avenir'; colonne = null; continue; }
    if (!periode) continue;
    if (/^Communication Techniques/.test(t)) { fermer(); periode = null; continue; }
    if (t === 'Subject Matter Details') { colonne = l.x; continue; }
    if (colonne === null || Math.abs(l.x - colonne) > 2 || !t) continue;
    if (l.gras) {
      if (sujet && sujet.texte.length) fermer();
      if (!sujet) sujet = { titre: t, texte: [] };
      else sujet.titre += ` ${t}`;
    } else if (sujet) sujet.texte.push(t);
  }
  fermer();
  return sujets;
}

// « Bill 52 », « Bill Pr2 », « Bills 4 and 7 » — pas « Bill C-69 » (fédéral) ni un projet d'une autre province.
export function numerosDeProjet(s) {
  const nums = new Set();
  const autreParlement = /\b(federal|Canada|Ontario|British Columbia|Saskatchewan|Manitoba|Quebec|House of Commons)\b/i;
  for (const m of s.matchAll(/\bBills?\s+((?:Pr\s?\d{1,2}|\d{1,3})(?:\s*(?:,|and|&)\s*(?:Pr\s?\d{1,2}|\d{1,3}))*)\b/gi)) {
    const avant = s.slice(Math.max(0, m.index - 40), m.index);
    if (autreParlement.test(avant)) continue;
    for (const n of m[1].split(/\s*(?:,|and|&)\s*/i)) nums.add(n.replace(/\s/g, '').replace(/^pr/i, 'Pr'));
  }
  return [...nums];
}

// --- Rattacher un numéro à un projet de DossierAlberta --------------------------------------------
function tousLesProjets() {
  const projets = [...(lireJson('data/bills.json', { bills: [] }).bills)];
  const arch = 'data/archives';
  if (existsSync(arch)) for (const d of readdirSync(arch).filter((x) => /^\d+$/.test(x))) {
    projets.push(...(lireJson(`${arch}/${d}/bills-brut.json`, { bills: [] }).bills));
  }
  const vus = new Set();
  return projets.filter((b) => {
    const k = `${b.num}-${b.legislature}-${b.introSession}`;
    if (vus.has(k) || !b.legislature || !b.introSession) return false;
    vus.add(k);
    return true;
  });
}
// Mots qui ne distinguent pas deux projets : on compare le reste, par racine (6 premières lettres).
const MOTS_VIDES = new Set('act acts amendment amendments amend statutes statute bill bills alberta albertas the and of for to in on a an with by from this that act, no'.split(' '));
const racines = (s) => new Set((String(s).toLowerCase().match(/[a-z]{4,}/g) ?? []).filter((w) => !MOTS_VIDES.has(w)).map((w) => w.slice(0, 6)));
const annees = (s) => new Set(String(s).match(/\b20\d{2}\b/g) ?? []);

/** Ce que la fiche dit du projet numéro `num` : le morceau du titre qui le nomme, sinon le texte autour. */
function nomDeclare(num, titre, texte) {
  const morceaux = titre.split(/(?=\bBills?\s+(?:Pr\s?)?\d)/i);
  const nomme = new RegExp(`\\bBills?\\s+(?:[\\w\\s,&]*?\\b)?${num}\\b`, 'i');
  const sien = morceaux.find((m) => nomme.test(m));
  if (sien) {
    const autour = morceaux.filter((m) => m === sien || !/\bBills?\s+(?:Pr\s?)?\d/i.test(m)).join(' ');
    if (racines(autour).size) return { source: 'titre', declare: autour };
  }
  const i = texte.search(new RegExp(`\\bBills?\\s+${num}\\b`, 'i'));
  return { source: 'texte', declare: i >= 0 ? texte.slice(Math.max(0, i - 150), i + 200) : '' };
}

// Rattachements réglés à la main (Martin et Claude), quand la règle ne tranche pas :
// { "OL-10099|28": 3102028 } ou { "OL-10099|28": null } pour écarter. Clé : inscription sans suffixe | numéro.
const MANUELS = lireJson('scrapers/lobby-rattachements.json', {});

function rattacher(num, dateFiche, titre, texte, projets, base) {
  const cle = `${base}|${num}`;
  if (cle in MANUELS) {
    const p = projets.find((b) => String(b.id) === String(MANUELS[cle]));
    return p ? { projet: p } : { raison: 'écarté à la main' };
  }
  const candidats = projets.filter((b) => String(b.num) === num && (!b.presentedOn || b.presentedOn <= dateFiche));
  if (!candidats.length) return { raison: 'aucun projet de ce numéro déposé avant la fiche (autre législature ?)' };
  // Le titre déclaré doit ressembler au titre du projet sur au moins la moitié des mots des deux
  // (« Public Sector Compensation Transparency Act » n'est pas « Public Sector Employers Amendment Act »).
  // Si la fiche ne nomme le projet que dans son texte, la moitié des mots du titre du projet doit s'y lire.
  const { source, declare } = nomDeclare(num, titre, texte);
  const motsDeclares = racines(declare);
  if (!motsDeclares.size) return { raison: 'la fiche ne dit que le numéro' };
  const anDeclare = annees(declare);
  const notes = candidats.map((b) => {
    const anProjet = annees(b.titleEn || '');
    // Une année nommée qui ne concorde pas exclut le projet (« Act, 2022 » n'est pas un projet de 2024).
    if (anDeclare.size && anProjet.size && ![...anDeclare].some((a) => anProjet.has(a))) return { b, n: -1 };
    const motsProjet = racines(b.titleEn || '');
    const communs = [...motsProjet].filter((w) => motsDeclares.has(w)).length;
    const base = source === 'titre' ? new Set([...motsProjet, ...motsDeclares]).size : motsProjet.size;
    return { b, n: communs && communs / base >= 0.5 ? communs / base : 0 };
  }).sort((x, y) => y.n - x.n);
  if (notes[0].n > 0 && (notes.length === 1 || notes[0].n > notes[1].n)) return { projet: notes[0].b };
  return { raison: notes[0].n <= 0 ? 'le titre déclaré ne ressemble à aucun projet de ce numéro' : 'deux projets de ce numéro ressemblent au titre déclaré' };
}

const ISO = (d) => {
  const m = String(d).match(/^(\d{2})-([A-Za-z]{3})-(\d{4})$/);
  if (!m) return null;
  const mois = 'JanFebMarAprMayJunJulAugSepOctNovDec'.indexOf(m[2]) / 3 + 1;
  return `${m[3]}-${String(mois).padStart(2, '0')}-${m[1]}`;
};

// --- Programme principal ---------------------------------------------------------------------------
async function main() {
  const cache = lireJson(CACHE_PATH, { source: HOTE, fiches: {} });
  // --sans-lecture : refait seulement les rattachements depuis le cache (aucune lecture du registre).
  const sansLecture = process.argv.includes('--sans-lecture');
  const { lignes, total } = sansLecture
    ? { lignes: Object.entries(cache.fiches).filter(([, f]) => f.active !== false).map(([cd]) => ({ cd })), total: cache.total }
    : await lireRegistre();
  console.log(`Registre : ${lignes.length} inscriptions actives lues (sur ${total}).`);

  const nouvelles = lignes.filter((l) => !cache.fiches[l.cd]);
  console.log(`${nouvelles.length} fiche(s) jamais lue(s)${Number.isFinite(max) ? ` ; essai limité à ${max}` : ''}.`);
  let lues = 0;
  for (const l of nouvelles) {
    if (lues >= max) break;
    const res = await demander(`${HOTE}/apex/${l.lien.replace(/&amp;/g, '&')}`);
    if (!/pdf/i.test(res.headers.get('content-type') || '')) throw new Error(`la fiche ${l.cd} n'est pas un PDF (session refusée ?)`);
    const sujets = lireSujets(Buffer.from(await res.arrayBuffer()));
    cache.fiches[l.cd] = {
      reg: l.reg, org: l.org, client: l.client, type: l.typeLobbyiste, inscription: l.typeInscription,
      date: ISO(l.date), sujets,
    };
    lues++;
    if (lues % 50 === 0) { writeFileSync(CACHE_PATH, JSON.stringify(cache, null, 1)); console.log(`  … ${lues} fiches lues`); }
  }
  // Les fiches qui ne sont plus actives restent au cache : ce qui a été déclaré reste vrai.
  const actives = new Set(lignes.map((l) => l.cd));
  for (const [cd, f] of Object.entries(cache.fiches)) f.active = actives.has(cd);
  if (!sansLecture) cache.scrapedAt = new Date().toISOString();
  cache.total = total;

  // Par projet de loi (son id) : une entrée par inscription (OL-13512) et par période, la déclaration la plus récente.
  const projets = tousLesProjets();
  const parProjet = {};
  const aVerifier = [];
  const recentes = Object.entries(cache.fiches).sort(([, a], [, b]) => String(b.date).localeCompare(String(a.date)));
  const vus = new Map();
  for (const [, f] of recentes) {
    const base = f.reg.replace(/-\d+$/, '');
    // Le sujet de type « projet de loi » passe devant un programme qui nomme le même projet dans son titre.
    const sujets = [...f.sujets].sort((a, b) => (b.type === PROJET_DE_LOI) - (a.type === PROJET_DE_LOI));
    for (const s of sujets) {
      // Le numéro vient du titre ; à défaut, du texte, mais seulement pour un sujet déclaré « projet de loi ».
      const source = numerosDeProjet(s.titre).length || s.type !== PROJET_DE_LOI ? s.titre : s.texte;
      for (const num of numerosDeProjet(source)) {
        const r = rattacher(num, f.date, s.titre, s.texte, projets, base);
        if (!r.projet) {
          if (!aVerifier.some((a) => a.cle === `${base}|${num}`)) aVerifier.push({ cle: `${base}|${num}`, fiche: f.reg, org: f.org, date: f.date, titre: s.titre, raison: r.raison });
          continue;
        }
        const id = String(r.projet.id);   // clé : l'id du projet, celui de la carte (data-bill)
        // Une entrée par inscription : la déclaration la plus récente ; ses deux périodes se réunissent.
        const deja = vus.get(`${id}|${base}`);
        if (deja) { if (deja.reg === f.reg && !deja.periodes.includes(s.periode)) deja.periodes.push(s.periode); continue; }
        const entree = {
          org: f.org, client: f.client || undefined, type: /consultant/i.test(f.type) ? 'conseil' : 'organisation',
          reg: f.reg, date: f.date, periodes: [s.periode], titre: s.titre, texte: s.texte,
        };
        vus.set(`${id}|${base}`, entree);
        (parProjet[id] ??= []).push(entree);
      }
    }
  }
  cache.aVerifier = aVerifier;
  writeFileSync(CACHE_PATH, JSON.stringify(cache, null, 1));
  mkdirSync('data/site', { recursive: true });
  const site = JSON.stringify({ source: `${HOTE}/apex/f?p=171:936:0:::RIR:IREQ_ITEM_015_CHAR:Active`, lu: cache.scrapedAt.slice(0, 10), projets: parProjet });
  writeFileSync(SITE_PATH, site);
  const n = Object.values(parProjet).reduce((s, a) => s + a.length, 0);
  console.log(`✓ ${lues} nouvelle(s) fiche(s) lue(s) ; ${n} déclaration(s) sur ${Object.keys(parProjet).length} projet(s) de loi ; ${aVerifier.length} à vérifier.`);
}

if (process.argv[1]?.endsWith('lobby.js')) main().catch((e) => { console.error(`✖ ${e.message}`); process.exit(1); });
