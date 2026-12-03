// Scraper — les projets de loi de la législature en cours de l’Alberta, au format de DossierQuébec.
//
// Source : le tableau de bord de l'Assemblée législative de l’Alberta (assembly.ab.ca, « Assembly
// Dashboard », onglet des projets de loi). Une seule page par session contient TOUT : titre, parrain,
// type, amendements, PDF du projet, et chaque passage en Chambre (lecture, date, issue). Aucune
// fiche à lire une à une.
//
// Pièges de l’Alberta, réglés ici :
//   1. L'ASSEMBLÉE NE PUBLIE QU'EN ANGLAIS : pas de titre français officiel. Le titre français vient
//      de data/titres-fr.json (traduction faite à part, marquée non officielle : titleFrOfficiel
//      false) ; sans traduction, le titre anglais sert dans les deux langues.
//   2. LE NUMÉRO N'EST PAS UNE CLÉ : chaque session repart à 1, et les projets d'intérêt privé
//      s'écrivent « Pr1 ». La clé est législature + session + numéro.
//   3. UNE LECTURE PEUT AVOIR PLUSIEURS LIGNES : « adjourned » plusieurs jours, puis « passed ».
//      Une étape n'est franchie qu'à la ligne « passed… » (ou « reported… ; proceeded with »).
//   4. UNE SESSION QUI N'EXISTE PAS RENVOIE LA SESSION EN COURS (legl=31&session=3 affiche la
//      session 2) : on vérifie la mention « Legislature 31, Session N » de chaque projet.
//   5. LA PAGE ANNONCE SES TOTAUX par catégorie (« Private Bills (2) ») : on les compare aux nôtres ;
//      un écart arrête tout, les données de la veille restent.
//
// Statuts (ceux de DossierQuébec, commun/dq.js) :
//   - 'sanctionne'     : sanction royale reçue (ligne « RA ») ;
//   - 'encours'        : session en cours, pas encore sanctionné ;
//   - 'laisse_de_cote' : rejeté ou retiré (lu sur la page), ou d'une session antérieure sans sanction
//                        (mort à la prorogation).

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { lirePage, texte, dateAlberta, absolue, HOTE } from './ab-commun.js';

const OUT_PATH = 'data/bills.json';
const TABLEAU = (leg, ses) => `/assembly-business/assembly-dashboard?legl=${leg}&session=${ses}&sectionb=d&btn=i`;

// Les lectures de la page, sur l'échelle de DossierQuébec (1 présentation … 5 sanction). Comme au
// N.-B., la 3e lecture va dans la dernière case (« Troisième lecture / Sanction »).
const ETAPES = {
  '1R': { cle: 'premiere', step: 1 },
  '2R': { cle: 'deuxieme', step: 2 },
  CW: { cle: 'comite', step: 3 },
  '3R': { cle: 'troisieme', step: 5 },
  RA: { cle: 'sanction', step: 5 },
  CF: { cle: 'vigueur', step: 5 },
};

// Les catégories de l'Assemblée, traduites ici (l'Assemblée n'a pas de libellés français).
const TYPES_FR = {
  'Government Bills': 'Projet de loi du gouvernement',
  "Private Members' Public Bills": "Projet de loi d'intérêt public émanant d'un député",
  'Private Bills': "Projet de loi d'intérêt privé",
};
const TYPE_EN_SINGULIER = {
  'Government Bills': 'Government Bill',
  "Private Members' Public Bills": "Private Member's Public Bill",
  'Private Bills': 'Private Bill',
};

/** La législature et la session en cours : ce que le tableau de bord affiche sans paramètre. */
async function sessionEnCours() {
  const $ = await lirePage('/assembly-business/assembly-dashboard?sectionb=d&btn=i');
  const vus = $('#accordionBill .detail').map((_, d) => texte($(d).text())).get()
    .map((t) => t.match(/^Legislature Legislature (\d+), Session (\d+)$/)).filter(Boolean)
    .map((m) => ({ leg: Number(m[1]), ses: Number(m[2]) }));
  if (!vus.length) throw new Error('tableau de bord : aucune mention « Legislature N, Session N » — gabarit changé');
  const leg = Math.max(...vus.map((v) => v.leg));
  const ses = Math.max(...vus.filter((v) => v.leg === leg).map((v) => v.ses));
  return { leg, ses };
}

/** Les projets d'une session, lus sur son tableau de bord. */
async function lireSession(leg, ses) {
  const $ = await lirePage(TABLEAU(leg, ses));
  const projets = [];
  const parCategorie = {};
  $('#accordionBill > .bill').each((_, el) => {
    const $b = $(el);
    const categorie = texte($b.prevAll('.head').first().text());
    const tete = $b.find('.item').first().children('div');
    const numTexte = texte(tete.eq(0).text()).replace(/^Bill\s*/i, '');
    // Les pastilles « * » (amendé) et « $ » (projet financier) collées au titre : déjà dans amende / argent.
    const titre = texte(tete.eq(1).text()).replace(/[\s*$]+$/, '');
    const details = {};
    const liens = {};
    $b.find('.detail').each((__, d) => {
      const cle = texte($(d).children().eq(0).text());
      details[cle] = texte($(d).children().eq(1).text());
      liens[cle] = $(d).find('a').map((___, a) => $(a).attr('href')).get();
    });
    const passages = $b.find('.b_entry:not(.header)').map((__, e) => ({
      lecture: texte($(e).find('.b_reading').text()),
      date: dateAlberta(texte($(e).find('.b_date').text())),
      issue: texte($(e).find('.b_status').text()),
    })).get().filter((p) => ETAPES[p.lecture]);
    const mid = (String(liens.Sponsor?.[0] ?? '').match(/[?&]mid=(\d+)/) || [])[1] ?? null;
    projets.push({
      numTexte, titre, categorie,
      session: details.Legislature,
      parrain: details.Sponsor || null,
      parrainMid: mid,
      amende: /^yes/i.test(details.Amendments || ''),
      argent: /^yes/i.test(details['Money Bill'] || ''),
      pdf: absolue((liens.Documents || []).find((h) => /\.pdf$/i.test(h))) ?? null,
      passages,
    });
    parCategorie[categorie] = (parCategorie[categorie] || 0) + 1;
  });
  // Les totaux annoncés par la légende (« Government Bills (52) »).
  const legende = texte($('body').text());
  for (const [cat, n] of Object.entries(parCategorie)) {
    const annonce = Number((legende.match(new RegExp(cat.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\((\\d+)\\)')) || [])[1]);
    if (annonce && annonce !== n) throw new Error(`session ${leg}-${ses}, « ${cat} » : la page annonce ${annonce} projets, j'en lis ${n}`);
  }
  const autre = projets.find((p) => p.session !== `Legislature ${leg}, Session ${ses}`);
  if (autre) throw new Error(`session ${leg}-${ses} : le projet ${autre.numTexte} dit « ${autre.session} » — la session demandée n'existe pas ou le gabarit a changé`);
  return projets;
}

/** Dates franchies et issues, d'après les passages (piège 3). */
function lireEtapes(passages) {
  const dates = {};
  const issues = {};
  let loi = null;
  for (const p of passages) {
    const { cle } = ETAPES[p.lecture];
    if (cle === 'vigueur') { if (p.date) dates.vigueur ??= p.date; loi = p.issue.replace(/^\s*/, '') || loi; continue; }
    if (cle === 'sanction') { if (p.date) dates.sanction = p.date; continue; }
    issues[cle] = p.issue;
    if (/^passed|proceeded with/i.test(p.issue) && p.date && !(cle === 'premiere' && dates.premiere)) dates[cle] = p.date;
    if (cle === 'premiere' && p.date && !dates.premiere) dates.premiere = p.date;
  }
  return { dates, issues, loi: loi && /^SA /.test(loi) ? loi : null };
}

const fr = (d) => d ?? '(date non publiée)';
const en = (d) => d ?? '(date not published)';

function statutEtNote({ dates, issues, loi }, passages, ses, sessionFinie) {
  const rejet = passages.find((p) => /^defeated/i.test(p.issue));
  const retrait = passages.find((p) => /^withdrawn/i.test(p.issue));
  if (dates.sanction) {
    return ['sanctionne', `Sanctionné le ${dates.sanction}${loi ? ` (${loi})` : ''}`, `Received Royal Assent on ${dates.sanction}${loi ? ` (${loi})` : ''}`];
  }
  if (rejet) return ['laisse_de_cote', `Rejeté le ${fr(rejet.date)}`, `Defeated on ${en(rejet.date)}`];
  if (retrait) return ['laisse_de_cote', `Retiré le ${fr(retrait.date)}`, `Withdrawn on ${en(retrait.date)}`];
  const derniere = Object.values(dates).sort().pop() ?? null;
  if (sessionFinie) {
    return ['laisse_de_cote',
      `Mort au Feuilleton à la fin de la session ${ses}${derniere ? `, dernière activité le ${derniere}` : ''}`,
      `Died on the Order Paper at the end of session ${ses}${derniere ? `, last activity on ${derniere}` : ''}`];
  }
  const dernier = passages[passages.length - 1];
  const renvoi = dernier && dernier.issue.match(/referred to (?:the )?(Standing Committee on [^;]+)/i);
  if (renvoi && !/proceeded with/i.test(dernier.issue)) {
    return ['encours', `Renvoyé le ${fr(dernier.date)} à un comité permanent (${renvoi[1]})`, `Referred on ${en(dernier.date)} to the ${renvoi[1]}`];
  }
  if (dates.troisieme) return ['encours', `Adopté en troisième lecture le ${dates.troisieme}, en attente de la sanction royale`, `Passed third reading on ${dates.troisieme}, awaiting Royal Assent`];
  if (dates.comite) return ['encours', `Étude en comité plénier terminée le ${dates.comite}`, `Committee of the Whole completed on ${dates.comite}`];
  if (dates.deuxieme) return ['encours', `Adopté en deuxième lecture le ${dates.deuxieme}`, `Passed second reading on ${dates.deuxieme}`];
  return ['encours', `Déposé le ${fr(dates.premiere)}`, `Introduced on ${en(dates.premiere)}`];
}

// Les titres français (non officiels) et les résumés, faits à part.
const lireJson = (p) => (existsSync(p) ? JSON.parse(readFileSync(p, 'utf-8')) : null);
const TITRES_FR = lireJson('data/titres-fr.json');
const RESUMES = lireJson('data/resumes.json');
function resumeDe(leg, ses, num) {
  const vide = { summary: null, summaryEn: null };
  if (!RESUMES?.resumes) return vide;
  const entree = (langue) => RESUMES.resumes[`${leg}-${ses}-${num}-${langue}`] ?? null;
  const lire = (langue) => {
    const r = entree(langue);
    if (!r || r.sansContenu || !r.puces?.length) return null;
    const tronque = r.tronque ? [langue === 'en'
      ? '(Summary based on the start of the official text only: the bill is too long to be read in full.)'
      : '(Résumé tiré du début du texte officiel seulement : le projet est trop long pour être lu en entier.)'] : [];
    return [...r.puces, ...tronque].map((p) => `- ${p}`).join('\n');
  };
  const summary = lire('fr');
  const summaryEn = lire('en');
  if (!summary && !summaryEn) return vide;
  return {
    summary, summaryEn,
    summaryAiGenerated: true,
    summarySource: 'texte officiel tel que déposé (anglais) ; résumé français écrit depuis le texte anglais',
    summaryGeneratedAt: entree('en')?.faitLe ?? entree('fr')?.faitLe ?? null,
  };
}

async function main() {
  const { leg, ses: derniere } = await sessionEnCours();
  console.log(`${leg}e législature, session en cours : ${derniere}`);
  const lus = lireJson('data/deputes.json') || {};
  const deputes = [...(lus.deputes || []), ...(lus.anciens || [])];
  const deputeParMid = new Map(deputes.filter((d) => d.mid).map((d) => [String(d.mid), d]));

  const bills = [];
  for (let ses = 1; ses <= derniere; ses++) {
    const projets = await lireSession(leg, ses);
    console.log(`  session ${ses} : ${projets.length} projets, conformes aux totaux annoncés`);
    for (const p of projets) {
      const num = /^\d+$/.test(p.numTexte) ? Number(p.numTexte) : p.numTexte;
      const rang = typeof num === 'number' ? num : 900 + Number(String(num).replace(/\D/g, '') || 0);
      const id = leg * 100000 + ses * 1000 + rang;
      const etapes = lireEtapes(p.passages);
      const [status, note, noteEn] = statutEtNote(etapes, p.passages, ses, ses !== derniere);
      const { dates } = etapes;
      const step = Math.max(0, ...Object.keys(dates).map((k) => Object.values(ETAPES).find((e) => e.cle === k)?.step ?? 0)) || null;
      const depute = p.parrainMid ? deputeParMid.get(String(Number(p.parrainMid))) ?? deputeParMid.get(p.parrainMid) : null;
      const titreFr = TITRES_FR?.titres?.[`${leg}-${ses}-${num}`] ?? null;
      const fiche = `${HOTE}${TABLEAU(leg, ses)}`;
      bills.push({
        id,
        num,
        legislature: leg,
        introSession: ses,
        type: TYPES_FR[p.categorie] ?? p.categorie,
        typeEn: TYPE_EN_SINGULIER[p.categorie] ?? p.categorie,
        title: titreFr || p.titre,
        titleEn: p.titre,
        titleFrOfficiel: false,
        titleFrTraduit: Boolean(titreFr),
        status,
        step,
        note,
        noteEn,
        presentedOn: dates.premiere ?? null,
        lastActivity: Object.entries(dates).filter(([k]) => k !== 'vigueur').map(([, v]) => v).sort().pop() ?? null,
        dates,
        loi: etapes.loi,
        amende: p.amende,
        projetArgent: p.argent,
        url: fiche,
        urlEn: fiche,
        sponsor: depute?.officiel ?? p.parrain,
        sponsorId: depute ? depute.assnatId : null,
        sponsorMid: p.parrainMid,
        texteHtmlFr: null,
        texteHtmlEn: null,
        presentationPdfUrl: p.pdf,
        passages: p.passages,
        ...resumeDe(leg, ses, num),
      });
    }
  }

  bills.sort((a, b) => String(b.lastActivity ?? '').localeCompare(String(a.lastActivity ?? '')) || b.id - a.id);
  writeFileSync(OUT_PATH, JSON.stringify({
    source: `${HOTE}${TABLEAU(leg, derniere)}`,
    legislature: leg,
    scrapedAt: new Date().toISOString(),
    avis: "Seuls les documents publiés par l'Assemblée législative de l’Alberta font foi. L'Assemblée publie en anglais ; les titres français sont des traductions non officielles.",
    count: bills.length,
    bills,
  }, null, 2) + '\n');

  const compte = (s) => bills.filter((b) => b.status === s).length;
  console.log(`${bills.length} projets écrits dans ${OUT_PATH} — sanctionnés ${compte('sanctionne')}, en cours ${compte('encours')}, laissés de côté ${compte('laisse_de_cote')}`);
  const manque = (f) => bills.filter(f).map((b) => `${b.introSession}-${b.num}`).join(', ');
  if (manque((b) => !b.sponsor)) console.log(`  ⚠ sans parrain lu : ${manque((b) => !b.sponsor)}`);
  if (manque((b) => !b.presentationPdfUrl)) console.log(`  ⚠ sans PDF : ${manque((b) => !b.presentationPdfUrl)}`);
  if (manque((b) => !b.presentedOn)) console.log(`  ⚠ sans date de dépôt : ${manque((b) => !b.presentedOn)}`);
}

main().catch((e) => { console.error(`ÉCHEC : ${e.message}`); process.exit(1); });
