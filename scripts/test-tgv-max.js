// Test hors ligne de la source tgv-max et des réglages multiples (format date).
//   node scripts/test-tgv-max.js          → hors ligne
//   node scripts/test-tgv-max.js --live   → + lecture du vrai relevé du jour
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const tgv = require('../server/sources/tgv-max');
const GARES = require('../server/sources/lib/gares-tgv-max');
const { validateParams, resolveLabel } = require('../server/params');

const ENTETE = 'date_releve,date,train,axe,origine,destination,gare_depart_code,gare_depart,gare_arrivee_code,gare_arrivee,heure_depart,heure_arrivee,place_disponible';
const ligne = (date, dep, arr, dispo, axe = 'SUD EST', num = dep) =>
  `2027-01-02,${date},${num},${axe},PARIS (intramuros),GAP,X,Paris,Y,Gap,${dep},${arr},${dispo}`;
const P = { depart: 'paris', arrivee: 'gap', date: '2027-01-08' };
const lire = async (date, lignes) => ({ date, ...(await tgv._lireReleve([ENTETE, ...lignes])) });
const a = (iso) => Date.parse(iso);

(async () => {
  // Lecture : seules les places « oui », hors autocars, triées par heure.
  const r1 = await lire('2027-01-02', [ligne('2027-01-08', '12:10', '15:00', 'oui'), ligne('2027-01-08', '07:58', '11:00', 'oui'),
    ligne('2027-01-08', '09:00', '12:00', 'non'), ligne('2027-01-08', '06:00', '12:00', 'oui', 'AUTOCAR SNCF')]);
  assert.deepStrictEqual(r1.places.get('paris|gap|2027-01-08').map((t) => t.dep), ['07:58', '12:10']);
  assert.ok(r1.trajets.has('paris|gap'));
  const double = await lire('2027-01-02', [ligne('2027-01-08', '07:58', '11:10', 'oui', 'SUD EST', '1'), ligne('2027-01-08', '07:58', '11:00', 'oui', 'SUD EST', '1')]);
  assert.deepStrictEqual(double.places.get('paris|gap|2027-01-08').map((t) => t.arr), ['11:00']);
  await assert.rejects(tgv._lireReleve(['a,b,c', '1,2,3']), /colonnes absentes/);

  // Place déjà libre à l'abonnement → alerte tout de suite.
  let e = tgv._avancer(P, null, r1, a('2027-01-02T10:00:00Z'));
  assert.strictEqual(e.result.state, 'active');
  assert.match(e.result.message, /2 trains avec place à 0 € de Paris à Gap le vendredi 8 janvier : 7h58 \(arrivée 11h00\), 12h10/);
  const since1 = e.result.since.getTime();

  // Même relevé, plus tard : rien ne bouge.
  e = tgv._avancer(P, e.memoire, r1, a('2027-01-02T20:00:00Z'));
  assert.strictEqual(e.result.since.getTime(), since1);
  // Lendemain, un train en moins : toujours pas de nouvelle alerte.
  e = tgv._avancer(P, e.memoire, await lire('2027-01-03', [ligne('2027-01-08', '07:58', '11:00', 'oui')]), a('2027-01-03T10:00:00Z'));
  assert.strictEqual(e.result.since.getTime(), since1);
  // Un autre train s'ouvre : since avance d'au moins 24 h, le poller renotifie.
  e = tgv._avancer(P, e.memoire, await lire('2027-01-04', [ligne('2027-01-08', '07:58', '11:00', 'oui'), ligne('2027-01-08', '18:00', '21:00', 'oui')]), a('2027-01-04T10:00:00Z'));
  assert.ok(e.result.since.getTime() - since1 >= 24 * 3600e3);
  // Complet, puis une place revient.
  e = tgv._avancer(P, e.memoire, await lire('2027-01-05', [ligne('2027-01-08', '07:58', '11:00', 'non')]), a('2027-01-05T10:00:00Z'));
  assert.strictEqual(e.result.state, 'inactive');
  const r8 = await lire('2027-01-08', [ligne('2027-01-08', '07:58', '11:00', 'oui')]);
  assert.strictEqual(tgv._avancer(P, e.memoire, r8, a('2027-01-08T06:00:00Z')).result.state, 'active');
  // Jour même : le train de 7 h 58 est parti à 10 h.
  assert.strictEqual(tgv._avancer(P, e.memoire, r8, a('2027-01-08T09:00:00Z')).result.state, 'inactive');

  // Voyage passé : fermé sans appel réseau. Refus immédiats à l'abonnement.
  const passe = { ...P, date: '2026-01-08' };
  assert.strictEqual((await tgv.checkWithParams([passe]))[0].state, 'inactive');
  assert.match(await tgv.refuser(passe), /passé/);
  assert.match(await tgv.refuser({ ...P, arrivee: 'paris' }), /différentes/);

  // Réglages : format, jour inexistant, libellé.
  assert.deepStrictEqual(validateParams(tgv.paramsSchema, P), { ok: true, params: P });
  assert.strictEqual(validateParams(tgv.paramsSchema, { ...P, date: '2027-02-30' }).ok, false);
  assert.strictEqual(validateParams(tgv.paramsSchema, { ...P, date: '8/01/2027' }).ok, false);
  assert.strictEqual(validateParams(tgv.paramsSchema, { ...P, arrivee: undefined }).ok, false);
  assert.strictEqual(resolveLabel(tgv.paramsSchema, P), 'Paris (toutes gares), Gap, 8 janvier 2027');

  // Liste des gares : identifiants uniques, identique dans init.sql.
  assert.strictEqual(new Set(GARES.map((g) => g[0])).size, GARES.length);
  const sql = fs.readFileSync(path.join(__dirname, '..', 'server', 'db', 'init.sql'), 'utf8');
  const m = sql.match(/SET params_schema = '(.*)'::jsonb WHERE id = 'tgv-max'/);
  assert.deepStrictEqual(JSON.parse(m[1].replace(/''/g, "'")), JSON.parse(JSON.stringify(tgv.paramsSchema)));

  if (process.argv.includes('--live')) {
    const jour = new Date(Date.now() + 9 * 864e5).toISOString().slice(0, 10);
    const res = await tgv.checkWithParams(['lyon', 'marseille-saint-charles', 'nantes', 'rennes'].map((arrivee) => ({ depart: 'paris', arrivee, date: jour })));
    assert.strictEqual(res.length, 4);
    res.forEach((r) => console.log(r.params.arrivee, r.state, r.message || ''));
    console.log('refus Gap-Brest :', await tgv.refuser({ depart: 'gap', arrivee: 'brest', date: jour }));
    console.log('refus Paris-Lyon :', await tgv.refuser({ depart: 'paris', arrivee: 'lyon', date: jour }));
    console.log('mémoire (Mo) :', Math.round(process.memoryUsage().rss / 1e6));
  }
  console.log('test-tgv-max : OK');
})().catch((err) => { console.error(err); process.exit(1); });
