// Scraper — les député·e·s (MLA) de l'Assemblée législative de l’Alberta ET le Conseil exécutif,
// au format de DossierQuébec : data/deputes.json ({ name, officiel, riding, party, partyFull,
// assnatId… }) et data/ministers.json ({ name, role, roleEn, party, assnatId }).
//
// Source : assembly.ab.ca.
//   - La liste « Members of the Legislative Assembly » (31e législature) : nom officiel
//     (« Guthrie, ECA, Honourable Pete »), caucus (UC, NDP, PTP…), circonscription, numéro de fiche
//     (mid), qui tient lieu d'identifiant (assnatId), comme le numéro d'assnat.qc.ca sur DQ.
//   - La fiche de chaque député·e : nom complet du caucus (« Progressive Tory Party »), courriel de
//     circonscription, et le tableau « Offices and Roles » : les rôles dont la fin est « Current »
//     sont ceux d'aujourd'hui (ministre, présidence…). C'est de là que vient le cabinet : la page
//     du Conseil exécutif n'existe pas sur le site de l'Assemblée.
//
// Les fiches changent rarement : on ne les relit que pour une personne nouvelle, ou quand la
// lecture précédente a plus de 7 jours (ou avec --fiches). 86 fiches à 10 secondes = 15 minutes.
//
// Vérifications, sinon rien n'est écrit (les données de la veille restent) :
//   - chaque caucus est connu (PARTIS) : on n'étiquette personne au hasard ;
//   - au plus 87 sièges (la loi électorale en compte 87) ;
//   - une seule présidence (le poste « Premier » manquant est signalé, pas bloquant).
//
// Le français : l'Assemblée ne publie qu'en anglais. Les noms des partis et des postes sont traduits
// ici (data/traductions-postes.json), sans prétendre être officiels. Un poste sans traduction est
// signalé et garde son nom anglais.

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { lirePage, texte, absolue, HOTE } from './ab-commun.js';

const LISTE = '/members/members-of-the-legislative-assembly';
const FICHE = (mid) => `/members/members-of-the-legislative-assembly/member-information?mid=${mid}&legl=31&from=mla_home`;
const SIEGES = 87;
const SEPT_JOURS = 7 * 24 * 3600 * 1000;

// Les caucus de la liste (abréviations de l'Assemblée) et leur nom complet tel que les fiches le donnent.
export const PARTIS = {
  UC: { code: 'UCP', en: 'United Conservative Party', fr: 'Parti conservateur uni', fiche: ['United Conservative Caucus'] },
  NDP: { code: 'NPD', en: 'New Democratic Party', fr: 'Nouveau Parti démocratique' },
  PTP: { code: 'PTP', en: 'Progressive Tory Party', fr: 'Parti tory progressiste' },
  IND: { code: 'IND', en: 'Independent', fr: 'Indépendant·e' },
};

// Le poste de la première ministre s'écrit « President of the Executive Council (Premier) » ; « Deputy Premier » n'en est pas un.
const estPremier = (p) => /^Premier$|(Premier)/i.test(p);

const lireJson = (p, defaut) => (existsSync(p) ? JSON.parse(readFileSync(p, 'utf-8')) : defaut);

/** « Guthrie, ECA, Honourable Pete » → { famille: 'Guthrie', prenom: 'Pete' }. */
function decouperNom(brut) {
  const [famille, ...reste] = String(brut).split(',').map((s) => s.trim()).filter(Boolean);
  const prenom = reste.join(' ')
    // Le titre seul, entouré d'espaces : « Mr. » part en entier (\b laissait le point : « . Eric »).
    .replace(/(^|\s)(KC|QC|ECA|MD|PhD|The|Honourable|Hon\.|Member|Mr\.?|Mrs\.?|Ms\.?|Dr\.?|Miss)(?=\s|$)/g, ' ')
    .replace(/\s+/g, ' ').trim();
  return { famille, prenom };
}

/** Le tableau « Offices and Roles » d'une fiche : [{ debut, fin, type, poste }]. */
function lireRoles($) {
  return $('#mla_or .mla_or.mla_table:not(.th)').map((_, r) => {
    const v = (n) => texte($(r).find(`.col${n} .data`).text());
    return { debut: v(1), fin: v(2), type: v(3), poste: v(4) };
  }).get().filter((r) => r.poste);
}

function lireFiche($) {
  const entete = $('#mla-header');
  const lignes = entete.find('p.m-0').map((_, p) => texte($(p).text())).get();
  const courriel = $('a[href^="mailto:"]').map((_, a) => $(a).attr('href').replace(/^mailto:/i, '')).get()
    .find((m) => /@assembly\.ab\.ca$/i.test(m)) ?? null;
  return {
    caucusComplet: lignes[0] || null,
    courriel,
    roles: lireRoles($),
    luLe: new Date().toISOString(),
  };
}

async function main() {
  const toutRelire = process.argv.includes('--fiches');
  const avant = lireJson('data/deputes.json', { deputes: [] });
  const ficheAvant = new Map((avant.deputes || []).filter((d) => d.mid && d._fiche).map((d) => [d.mid, d._fiche]));
  const traductions = lireJson('data/traductions-postes.json', { postes: {} }).postes;

  const $ = await lirePage(LISTE);
  const lignes = $('#dtMemberIndex tbody tr').map((_, tr) => {
    const td = $(tr).find('td');
    const lien = td.eq(1).find('a');
    const mid = (String(lien.attr('href') || '').match(/[?&]mid=(\d+)/) || [])[1];
    return {
      mid, brut: texte(lien.text()), caucus: texte(td.eq(2).text()), riding: texte(td.eq(3).text()),
      photo: absolue(td.eq(0).find('img').attr('src')),
    };
  }).get().filter((l) => l.mid && l.brut);
  // Les ancien·ne·s député·e·s de la législature (démission, décès…) : « Former Member » à la place de la
  // circonscription, caucus vide. À part : pas de siège, mais leur nom sert aux projets de loi qu'ils ont parrainés.
  const anciens = lignes.filter((l) => /Former Member/i.test(l.riding)).map((l) => {
    const { famille, prenom } = decouperNom(l.brut);
    return { name: `${prenom} ${famille}`, officiel: `${famille}, ${prenom}`, assnatId: Number(l.mid), mid: l.mid, fiche: HOTE + FICHE(l.mid) };
  });
  lignes.splice(0, lignes.length, ...lignes.filter((l) => !/Former Member/i.test(l.riding)));
  if (!lignes.length) throw new Error('liste des député·e·s vide — gabarit changé');
  if (lignes.length > SIEGES) throw new Error(`${lignes.length} député·e·s lus pour ${SIEGES} sièges`);
  const inconnu = lignes.find((l) => !PARTIS[l.caucus]);
  if (inconnu) throw new Error(`caucus inconnu « ${inconnu.caucus} » (${inconnu.brut}) : l'ajouter à PARTIS avant tout`);

  const deputes = [];
  const ecarts = [];
  let lues = 0;
  for (const l of lignes) {
    let fiche = ficheAvant.get(l.mid);
    if (!fiche || toutRelire || Date.now() - Date.parse(fiche.luLe || 0) > SEPT_JOURS) {
      fiche = lireFiche(await lirePage(FICHE(l.mid)));
      lues++;
      process.stdout.write('.');
    }
    const { famille, prenom } = decouperNom(l.brut);
    const parti = PARTIS[l.caucus];
    if (fiche.caucusComplet && fiche.caucusComplet !== parti.en && !(parti.fiche || []).includes(fiche.caucusComplet)) {
      ecarts.push(`${l.brut} : la liste dit ${l.caucus}, la fiche dit « ${fiche.caucusComplet} »`);
    }
    const actuels = fiche.roles.filter((r) => /^current$/i.test(r.fin));
    const president = actuels.some((r) => /^Speaker$/i.test(r.poste));
    deputes.push({
      name: `${prenom} ${famille}`,
      officiel: `${famille}, ${prenom}`,
      riding: l.riding,
      ridingEn: l.riding,
      region: null,
      party: parti.code,
      partyFull: parti.fr,
      partyFullEn: parti.en,
      assnatId: Number(l.mid),
      mid: l.mid,
      fiche: HOTE + FICHE(l.mid),
      ficheFr: HOTE + FICHE(l.mid),
      photo: l.photo,
      courriel: fiche.courriel,
      ...(president ? { role: 'speaker' } : {}),
      postes: actuels.map((r) => ({ type: r.type, poste: r.poste, depuis: r.debut })),
      _fiche: fiche,
    });
  }
  if (lues) process.stdout.write('\n');
  const presidents = deputes.filter((d) => d.role === 'speaker');
  if (presidents.length > 1) throw new Error(`plusieurs présidences : ${presidents.map((d) => d.name).join(', ')}`);

  // Le Conseil exécutif : les rôles « Executive Council » en cours.
  const posteFr = (p) => traductions[p] ?? null;
  const ministres = deputes.map((d) => {
    const postes = d.postes.filter((p) => /Executive Council/i.test(p.type)).map((p) => p.poste);
    if (!postes.length) return null;
    postes.sort((a, b) => estPremier(b) - estPremier(a));
    return {
      name: d.name,
      role: postes.map((p) => posteFr(p) ?? p).join(' · '),
      roleEn: postes.join(' · '),
      party: d.party,
      assnatId: d.assnatId,
      _postes: postes,
    };
  }).filter(Boolean);
  if (!ministres.some((m) => m._postes.some(estPremier))) console.log('  ⚠ aucun poste « Premier » exact parmi les rôles en cours : vérifier le libellé');
  const sansTraduction = [...new Set(ministres.flatMap((m) => m._postes).filter((p) => !posteFr(p)))];

  const maintenant = new Date().toISOString();
  writeFileSync('data/deputes.json', JSON.stringify({
    source: HOTE + LISTE, sourceFr: HOTE + LISTE, scrapedAt: maintenant, sieges: SIEGES, count: deputes.length, deputes, anciens,
  }, null, 2) + '\n');
  // Le premier ministre d'abord, puis l'ordre alphabétique.
  ministres.sort((a, b) => (b._postes.some(estPremier) - a._postes.some(estPremier)) || a.name.localeCompare(b.name));
  writeFileSync('data/ministers.json', JSON.stringify({
    source: HOTE + LISTE, sourceFr: HOTE + LISTE, scrapedAt: maintenant, count: ministres.length,
    ministers: ministres.map(({ _postes, ...m }) => m),
  }, null, 2) + '\n');

  const compte = {};
  for (const d of deputes) compte[d.party] = (compte[d.party] || 0) + 1;
  console.log(`${deputes.length} député·e·s (${Object.entries(compte).map(([p, n]) => `${p} ${n}`).join(', ')}), ${SIEGES - deputes.length} siège(s) vacant(s), ${lues} fiches lues`);
  console.log(`présidence : ${presidents[0]?.name ?? '(aucune lue)'} ; cabinet : ${ministres.length} membres`);
  if (sansTraduction.length) console.log(`  ⚠ postes sans traduction française (data/traductions-postes.json) :\n    ${sansTraduction.join('\n    ')}`);
  if (ecarts.length) console.log(`  ⚠ parti de la liste ≠ parti de la fiche :\n    ${ecarts.join('\n    ')}`);
  const sansCourriel = deputes.filter((d) => !d.courriel).map((d) => d.name);
  if (sansCourriel.length) console.log(`  ⚠ sans courriel : ${sansCourriel.join(', ')}`);
}

main().catch((e) => { console.error(`ÉCHEC : ${e.message}`); process.exit(1); });
