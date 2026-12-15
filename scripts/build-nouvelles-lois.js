// LES NOUVELLES LOIS, MOIS PAR MOIS — /nouvelles-lois (onglet « Loi + »). Repris de DossierQuébec et
// DossierBC (14 déc. 2026, Martin : « fais pareil sur les autres sites dossier »).
//
// data/nouvelles-lois.json est tenu À LA MAIN, à partir du texte ADOPTÉ de chaque loi (champ `source`),
// jamais du projet tel que présenté s'il a été amendé. Une loi sanctionnée n'est pas toujours en vigueur :
// chaque loi porte ses `etapes`, une date par morceau. `date: null` = « par proclamation » ou « par
// règlement » : on n'affirme jamais qu'une proclamation a eu lieu sans l'avoir lue. Ces étapes ne font
// donc jamais dire « pas encore en vigueur » à une boîte qui n'a qu'elles. Le statut se calcule ICI, à
// chaque build.
import { readFileSync } from 'node:fs';

const CONFIG = {"fuseau":"America/Edmonton","source":{"fr":"l’Assemblée législative de l’Alberta (assembly.ab.ca)","en":"the Legislative Assembly of Alberta (assembly.ab.ca)"}};

const MOIS = { fr: ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'],
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'] };
const STATUTS = {
  vert: ['En vigueur', 'In force'], jaune: ['En vigueur en partie', 'Partly in force'],
  gris: ['Pas encore en vigueur', 'Not yet in force'], gouvernement: ['Date fixée par le gouvernement', 'Date set by the government'],
};
const h = (x) => String(x ?? '').replace(/(\d) (?=\d{3}(?!\d))/g, '$1\u00a0').replace(/ (?=[:;»$?!])/g, '\u00a0').replace(/« /g, '«\u00a0').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const deux = (fr, en) => `<span class="fr-txt" lang="fr">${fr}</span><span class="en-txt" lang="en">${en}</span>`;
const date = (iso, l) => {
  const [a, m, j] = iso.split('-').map(Number);
  return l === 'fr' ? `${j === 1 ? '1er' : j} ${MOIS.fr[m - 1]} ${a}` : `${MOIS.en[m - 1]} ${j}, ${a}`;
};
const aujourdhui = () => new Intl.DateTimeFormat('en-CA', { timeZone: CONFIG.fuseau }).format(new Date());
const chap = (l, lang) => (typeof l.chapitre === 'object' && l.chapitre ? l.chapitre[lang] : l.chapitre) || '';

function quand(e, jour) {
  const dit = (l) => {
    const d = e.date && date(e.date, l);
    const debut = !e.date ? (l === 'fr' ? 'Date à venir' : 'Date to come')
      : e.date <= jour ? (l === 'fr' ? `Depuis le ${d}` : `Since ${d}`)
      : (l === 'fr' ? `Le ${d}` : `On ${d}`);
    return `<b>${debut}</b>${e[l] ? `${l === 'fr' ? ' ' : ''}: ${h(e[l])}` : ''}`;
  };
  return `<li class="${e.date && e.date <= jour ? 'nl-fait' : 'nl-avenir'}">${deux(dit('fr'), dit('en'))}</li>`;
}
function statut(l, jour) {
  const faites = l.etapes.filter((e) => e.date && e.date <= jour).length;
  if (faites === l.etapes.length) return 'vert';
  if (faites) return 'jaune';
  return l.etapes.every((e) => !e.date) ? 'gouvernement' : 'gris';
}

function carte(l, b, jour) {
  const s = statut(l, jour);
  const slug = b ? `${b.num}-${b.legislature}-${b.introSession}` : null;
  const lien = (url, fr, en) => `<a href="${url}" target="_blank" rel="noopener">${deux(`${h(fr)} ↗`, `${h(en)} ↗`)}</a>`;
  const fr = chap(l, 'fr'), en = chap(l, 'en');
  return `      <article class="nl-carte nl-${s}" id="loi-${String(l.num).toLowerCase()}">
        <p class="nl-meta"><span class="nl-statut">${deux(...STATUTS[s])}</span>${l.prive ? `<span class="nl-prive">${deux('Loi d’intérêt privé', 'Private Act')}</span>` : ''}</p>
        <h3>${deux(h(l.fr.titre), h(l.en.titre))}</h3>
        <p>${deux(h(l.fr.texte), h(l.en.texte))}</p>
        <ul class="nl-quand">${l.etapes.map((e) => quand(e, jour)).join('')}</ul>
        <p class="nl-liens">${slug ? `<a class="nl-fiche" href="/projets-de-loi/${slug}">${deux(`Projet de loi ${h(l.num)} →`, `Bill ${h(l.num)} →`)}</a>` : ''}${l.source ? lien(l.source, 'Le texte officiel', 'The official text') : ''}${(l.sources || []).map((x) => lien(x.url, x.fr, x.en)).join('')}</p>
        <p class="nl-sanction">${deux(`Sanctionnée le ${date(l.sanction, 'fr')}${fr ? ` · ${h(fr)}` : ''}`, `Royal Assent on ${date(l.sanction, 'en')}${en ? ` · ${h(en)}` : ''}`)}</p>
      </article>`;
}

// Rend le HTML posé par le repère <!--PRERENDU:nouvellesLois--> de gabarit.html.
export function nouvellesLois(bills) {
  const { lois, verifieLe } = JSON.parse(readFileSync('data/nouvelles-lois.json', 'utf8'));
  const jour = aujourdhui();
  const triees = [...lois].sort((a, b) => (a.sanction < b.sanction ? 1 : a.sanction > b.sanction ? -1 : String(b.num).localeCompare(String(a.num), 'en', { numeric: true })));
  // Le projet de loi de chaque loi : sanctionné, avec 2026 dans sa note (un même numéro revient d'une session à l'autre).
  const de2026 = bills.filter((b) => b.status === 'sanctionne' && /2026/.test(b.note || ''));
  const parNum = new Map(de2026.map((b) => [String(b.num).toLowerCase(), b]));
  const connues = new Set(lois.map((l) => String(l.num).toLowerCase()));
  for (const b of de2026) if (!connues.has(String(b.num).toLowerCase())) console.warn(`⚠ nouvelles lois : le projet de loi ${b.num} (${b.note}) manque dans data/nouvelles-lois.json`);

  const mois = [...new Set(triees.map((l) => l.sanction.slice(0, 7)))];
  const nom = (m, l) => MOIS[l][Number(m.slice(5)) - 1];
  const ancre = (m) => `${MOIS.en[Number(m.slice(5)) - 1].toLowerCase()}-${m.slice(0, 4)}`;
  const maj = (x) => x[0].toUpperCase() + x.slice(1);
  const compte = { vert: 0, jaune: 0, gouvernement: 0, gris: 0 };
  for (const l of triees) compte[statut(l, jour)]++;
  return `<p class="nl-compte">${Object.entries(compte).filter(([, n]) => n).map(([s, n]) => `<span class="nl-${s}"><b>${n}</b> ${deux(STATUTS[s][0].toLowerCase(), STATUTS[s][1].toLowerCase())}</span>`).join('')}</p>
    <nav class="nl-mois" aria-label="Mois / Months">${mois.map((m) => `<a href="#${ancre(m)}">${deux(`${maj(nom(m, 'fr'))} ${m.slice(0, 4)}`, `${nom(m, 'en')} ${m.slice(0, 4)}`)} <small>${triees.filter((l) => l.sanction.startsWith(m)).length}</small></a>`).join('')}</nav>
${mois.map((m) => `    <h2 class="nl-titre" id="${ancre(m)}">${deux(`${maj(nom(m, 'fr'))} ${m.slice(0, 4)}`, `${nom(m, 'en')} ${m.slice(0, 4)}`)}</h2>
    <div class="nl-liste">
${triees.filter((l) => l.sanction.startsWith(m)).map((l) => carte(l, parNum.get(String(l.num).toLowerCase()), jour)).join('\n')}
    </div>`).join('\n')}
    <p class="regles-suite">${deux(
    `Sources : le texte de chaque projet de loi et, s’il a été amendé, les procès-verbaux des amendements, publiés par ${CONFIG.source.fr}, lu le ${date(verifieLe, 'fr')}. « Date à venir » : la loi laisse au gouvernement le soin de fixer la date, par proclamation ou par règlement. Nous ne l’affirmons qu’après l’avoir lue dans une source officielle. Les résumés sont rédigés par une IA. Le texte officiel fait toujours foi.`,
    `Sources: the text of each bill and, if amended, the minutes of the amendments, published by ${CONFIG.source.en}, read on ${date(verifieLe, 'en')}. “Date to come”: the Act lets the government set the date, by proclamation or by regulation. We only state it once we have read it in an official source. Summaries are written by an AI. The official text always prevails.`)}</p>`;
}
