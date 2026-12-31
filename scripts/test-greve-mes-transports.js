// Test de greve-mes-transports. Hors ligne par défaut : node scripts/test-greve-mes-transports.js
//   --live               : lit les vrais flux
//   --archive <dossier>  : rejoue des jours https://api.trainnomade.fr/donnees/v1/perturbations/AAAA-MM-JJ.json
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const src = require('../server/sources/greve-mes-transports');

const H = 3600e3;
const now = Date.parse('2026-12-29T12:00:00Z');
const esc = (t) => String(t || '').replace(/&/g, '&amp;').replace(/</g, '&lt;');
const sit = ({ ref, titre, texte = '', debut = now - H, fin = now + 24 * H, scope = 'general', trains = 0, cree = now }) =>
  `<PtSituationElement><CreationTime>${new Date(cree).toISOString()}</CreationTime><ParticipantRef>${ref}</ParticipantRef>`
  + `<StartTime>${new Date(debut).toISOString()}</StartTime><EndTime>${new Date(fin).toISOString()}</EndTime><ScopeType>${scope}</ScopeType>`
  + `<Summary xml:lang="FR">${esc(titre)}</Summary><Description xml:lang="FR">${esc(texte)}</Description>`
  + `${'<AffectedVehicleJourney></AffectedVehicleJourney>'.repeat(trains)}</PtSituationElement>`;
const xml = (l) => `<SituationExchangeDelivery version="2.0">${l.join('')}</SituationExchangeDelivery>`;
const lire = (l, t = now) => src._grevesParRegion(xml(l.map(sit)), t);
const zone = (v) => src.ZONES.find((z) => z.value === v);

// ── Catalogue : même liste dans init.sql ──
assert.equal(new Set(src.ZONES.map((z) => z.value)).size, src.ZONES.length);
const sql = fs.readFileSync(path.join(__dirname, '../server/db/init.sql'), 'utf8');
const ligne = /UPDATE sources SET params_schema = '(.*)'::jsonb WHERE id = 'greve-mes-transports';/.exec(sql);
assert(ligne, 'params_schema absent d\'init.sql');
assert.deepStrictEqual(JSON.parse(ligne[1].replace(/''/g, "'")), src.paramsSchema);
const longue = /description_long = '((?:[^']|'')*)'\s+WHERE id = 'greve-mes-transports'/.exec(sql)[1].replace(/''/g, "'");
assert(longue.length <= 300, `description_long : ${longue.length} caractères`);

// ── Filtre SNCF ──
const r = lire([
  { ref: 'LR,MPY', titre: 'Mouvement social local du 11 au 14 décembre' },
  { ref: 'NOR', titre: 'Grève', scope: 'vehicleJourney', trains: 1 },
  { ref: 'BRE', titre: 'Travaux' },
  { ref: 'RRR', titre: 'INFO TRAFIC', texte: 'Réseau TCL : offre réduite en raison d\'un mouvement social.' },
  { ref: 'PAK', titre: 'Grève', fin: now - 1 },
  { ref: 'PCA', titre: 'Grève', debut: now + 9 * 24 * H },
  { ref: 'COP PARIS NORD', titre: 'Grève', scope: 'vehicleJourney', trains: 40 },
]);
assert.deepStrictEqual([...r.keys()].sort(), ['Hauts-de-France', 'Occitanie']);
assert.equal(r.get('Occitanie').size, 1);
assert.throws(() => src._grevesParRegion('<html>', now));
assert.throws(() => lire([]), 'un flux vide est une panne');

// ── Épisodes ──
const z = zone('ter-occitanie');
const L = (...t) => new Map(t.map((x) => [x, { cree: 1, resume: `Grève ${x}` }]));
const pas = (m, l, t) => src._avancer(z, m && JSON.parse(JSON.stringify(m)), l, t, src._presenterTer);
let s = pas(null, L('a'), now);
assert.equal(s.result.state, 'inactive', 'amorçage silencieux');
s = pas(s.memoire, L('a'), now + H);
assert.equal(s.result.state, 'inactive');
s = pas(s.memoire, L('a', 'b'), now + 2 * H);
assert(s.result.state === 'active' && /Grève TER Occitanie : Grève b/.test(s.result.message));
const debut = s.result.since.getTime();
s = pas(s.memoire, L('c'), now + 20 * H);
assert.equal(s.result.since.getTime(), debut, 'message du lendemain : même épisode');
s = pas(s.memoire, L(), now + 40 * H);
assert.equal(s.result.state, 'active', 'trou de moins de 48 h');
for (let h = 60; h <= 80; h += 10) s = pas(s.memoire, L(), now + h * H);
assert.equal(s.result.state, 'inactive', 'fini');
s = pas(s.memoire, L('d'), now + 81 * H);
assert.equal(s.result.state, 'active', 'nouvelle grève');
for (let h = 90; h <= 81 + 10 * 24; h += 10) s = pas(s.memoire, L('d'), now + h * H);
assert.equal(s.result.state, 'inactive', 'message interminable : plafonné');
s = pas(s.memoire, L('d', 'e'), now + 330 * H);
assert.equal(s.result.state, 'active', 'il ne masque pas la suivante');
assert.equal(pas(s.memoire, L('f'), now + 400 * H).result.state, 'inactive', 'relevé interrompu : nouvel amorçage');
console.log('test-greve-mes-transports : tous les cas passent.');

const arg = process.argv.indexOf('--archive');
if (arg > 0) {
  const dir = process.argv[arg + 1];
  const vus = new Map();
  let t0 = Infinity; let t1 = 0;
  for (const f of fs.readdirSync(dir).sort()) {
    for (const x of JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')).situations) {
      const a = Date.parse(x.premiere_vue); const b = Date.parse(x.derniere_vue);
      t0 = Math.min(t0, a); t1 = Math.max(t1, b);
      if (!/gr[eè]ve|mouvements? socia/i.test(`${x.titre} ${x.description}`)) continue;
      vus.set(`${f}|${x.id}|${x.version}`, { a, b, ref: x.emetteur, titre: x.titre, texte: x.description,
        debut: Date.parse(x.debut), fin: Date.parse(x.fin), cree: Date.parse(x.cree_le),
        scope: x.portee === 'train' ? 'vehicleJourney' : 'general', trains: x.trains.length });
    }
  }
  const etats = new Map();
  for (let t = t0; t <= t1; t += H / 2) {
    // Un message neutre évite l'erreur « flux vide ».
    const m = src._grevesParRegion(xml([sit({ ref: 'X', titre: 'Travaux' }), ...[...vus.values()].filter((x) => x.a <= t && x.b >= t).map(sit)]), t);
    for (const zz of src.ZONES.filter((q) => q.region)) {
      const e = etats.get(zz.value) || { m: null, st: 'inactive', n: 0 };
      const o = src._avancer(zz, e.m, m.get(zz.region) || new Map(), t, src._presenterTer);
      if (o.result.state !== e.st) {
        console.log(new Date(t).toISOString().slice(0, 16), zz.value, o.result.state === 'active' ? o.result.message : '(fin)');
        if (o.result.state === 'active') e.n += 1;
      }
      etats.set(zz.value, { m: o.memoire, st: o.result.state, n: e.n });
    }
  }
  console.log('Alertes par région :', Object.fromEntries([...etats].map(([k, e]) => [k, e.n])));
}

if (process.argv.includes('--live')) {
  src.checkWithParams(src.ZONES.map((q) => ({ zone: q.value }))).then((res) => {
    console.log(`Réel : ${res.length}/${src.ZONES.length} zones lues, ${res.filter((x) => x.state === 'active').length} active(s) au premier relevé (attendu : 0).`);
    for (const q of src.ZONES) {
      const ref = src.dumpRef({ zone: q.value });
      const n = ref ? Object.keys(ref.vues).length : 0;
      if (n) console.log(`  ${q.label} : ${n} message(s) de grève déjà en ligne`);
    }
  });
}
