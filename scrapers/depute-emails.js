// Les courriels des député·e·s, au format de DossierQuébec (data/deputes-contacts.json).
//
// En Alberta, la fiche de chaque député·e sur assembly.ab.ca donne en clair un courriel de
// circonscription (…@assembly.ab.ca). scrapers/deputes.js le lit déjà avec la fiche : ce fichier ne
// fait aucune requête, il recopie ce qui est dans data/deputes.json.

import { readFileSync, writeFileSync } from 'node:fs';

const { deputes, source } = JSON.parse(readFileSync('data/deputes.json', 'utf-8'));
const contacts = deputes.map((d) => ({ name: d.name, email: d.courriel ?? null, fiche: d.fiche }));

writeFileSync('data/deputes-contacts.json', JSON.stringify({
  source,
  scrapedAt: new Date().toISOString(),
  note: 'Courriels de circonscription publiés sur la fiche officielle de chaque député·e (assembly.ab.ca).',
  count: contacts.length,
  contacts,
}, null, 2) + '\n');
const avec = contacts.filter((c) => c.email).length;
console.log(`${contacts.length} député·e·s écrit·e·s dans data/deputes-contacts.json, ${avec} avec courriel`);
