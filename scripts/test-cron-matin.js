// Essai hors ligne du PASSAGE DU MATIN (18 déc. 2026) : api/infolettre-envoi.js.
//
// Le cron de ce site a été posé en même temps que l'infolettre. Il appelle TROIS mécaniques, pas
// une : les alertes sur mesure, la veille par thème, puis l'infolettre. Les deux premières sont
// arrivées telles quelles de DossierQuébec, jamais adaptées. Elles parlent encore de l'Assemblée
// nationale sous l'en-tête « DossierQuébec ». Elles sont éteintes par ALERTES_ET_VEILLE.
//
// Cet essai prouve qu'elles le restent : aucun appel à Supabase ni à Resend pour elles, et
// l'infolettre garde tout le quota du jour.
//
//   node scripts/test-cron-matin.js

import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'https://supabase.simule';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'cle-simulee';
process.env.RESEND_API_KEY = 'cle-simulee';
process.env.DIGEST_FROM = 'essai@test.ca';
process.env.CRON_SECRET = 'secret-simule';

const appels = [];
globalThis.fetch = async (url, options = {}) => {
  const u = String(url);
  appels.push(u);
  if (u.includes('resend.com')) return new Response(JSON.stringify({ id: 'x' }), { status: 200 });
  // Aucun numéro publié en attente : l'infolettre n'a rien à envoyer, mais elle a bien été appelée.
  return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
};

const { default: handler } = await import('../api/infolettre-envoi.js');

const reponse = () => {
  const r = { statut: null, corps: null, entetes: {} };
  r.setHeader = (k, v) => { r.entetes[k] = v; };
  r.status = (s) => { r.statut = s; return r; };
  r.json = (c) => { r.corps = c; return r; };
  return r;
};

// ─── 1. Le passage du matin ──────────────────────────────────────────────────────────────────
let r = reponse();
await handler({ method: 'GET', headers: { authorization: 'Bearer secret-simule' }, query: {} }, r);
assert.equal(r.statut, 200, 'le passage du matin répond 200');
assert.deepEqual(r.corps.alertes, { eteint: true, envoyes: 0 }, 'les alertes sont éteintes');
assert.deepEqual(r.corps.veille, { eteint: true, envoyes: 0 }, 'la veille est éteinte');
assert.ok(r.corps.infolettre, "l'infolettre, elle, a bien été appelée");

// Rien n'a touché les tables d'alertes ni Resend.
const interdits = appels.filter((u) => /_alertes_|_dossiers_suivis|_follows|_organismes_suivis|resend\.com/.test(u));
assert.deepEqual(interdits, [], `aucun appel pour les alertes ni la veille, vu : ${interdits.join(', ')}`);
assert.ok(appels.some((u) => u.includes('infolettre_numeros')), "la file de l'infolettre a bien été lue");

// ─── 2. L'aperçu et l'essai ne réveillent rien ───────────────────────────────────────────────
for (const query of [{ apercu: '1' }, { essai: 'moi@test.ca' }]) {
  appels.length = 0;
  r = reponse();
  await handler({ method: 'GET', headers: { authorization: 'Bearer secret-simule' }, query }, r);
  assert.equal(r.statut, 200);
  assert.equal(r.corps.alertes.eteint, true, `${JSON.stringify(query)} : les alertes restent éteintes`);
  assert.deepEqual(appels, [], `${JSON.stringify(query)} : aucun appel réseau`);
}

// ─── 3. La veille seule et l'essai pour soi disent non ────────────────────────────────────────
appels.length = 0;
r = reponse();
await handler({ method: 'GET', headers: { authorization: 'Bearer secret-simule' }, query: { veille: '1', apercu: '1' } }, r);
assert.equal(r.statut, 503, 'la veille seule répond 503');

r = reponse();
await handler({ method: 'POST', headers: { authorization: 'Bearer jeton-abonne' }, query: { essai: 'moi' } }, r);
assert.equal(r.statut, 503, "l'essai demandé depuis Mon dossier répond 503");
assert.deepEqual(appels, [], 'toujours aucun appel réseau');

// ─── 4. Sans la clé du cron : non autorisé ───────────────────────────────────────────────────
r = reponse();
await handler({ method: 'GET', headers: {}, query: {} }, r);
assert.equal(r.statut, 401, 'sans la clé du cron, rien ne part');

console.log('passage du matin : tous les essais passent (alertes et veille éteintes, infolettre seule).');
