// Test hors ligne : lecture GTFS-RT, info-trafic-reseau et sncf-perturbations.
// Aucun appel réseau, aucune base. Usage : node scripts/test-info-trafic.js
'use strict';
const assert = require('assert');
const { parseAlertes } = require('../server/sources/lib/gtfs-rt-alertes');
const trafic = require('../server/sources/info-trafic-reseau');
const sncf = require('../server/sources/sncf-perturbations');

// ── Mini-encodeur protobuf (longueurs < 16 384) ──
const vi = (n) => { const o = []; do { o.push((n & 127) | (n > 127 ? 128 : 0)); n = Math.floor(n / 128); } while (n); return Buffer.from(o); };
const len = (f, b) => { const c = Buffer.from(b); return Buffer.concat([vi(f * 8 + 2), vi(c.length), c]); };
const num = (f, n) => Buffer.concat([vi(f * 8), vi(n)]);
const tr = (f, t) => len(f, len(1, Buffer.concat([len(1, t), len(2, 'fr')])));
const feed = (...ents) => Buffer.concat([len(1, len(1, '2.0')), ...ents.map((e) => len(2, e))]);

const now = Date.now();
const s = Math.floor(now / 1000);
const [a] = parseAlertes(feed(Buffer.concat([len(1, 'x1'), len(5, Buffer.concat([
  len(1, Buffer.concat([num(1, s - 60), num(2, s + 3600)])), num(6, 4), num(7, 2), tr(10, 'Grève'), tr(11, '<p>Ligne&nbsp;A &eacute; &amp; B</p>'),
]))])));
assert.deepStrictEqual([a.id, a.debut, a.fin, a.cause, a.effet, a.titre], ['x1', (s - 60) * 1000, (s + 3600) * 1000, 4, 2, 'Grève']);
assert(a.texte.startsWith('Ligne A') && a.texte.endsWith('& B'));
assert.deepStrictEqual(parseAlertes(feed()), []);
assert.throws(() => parseAlertes(Buffer.from('<html>erreur</html>')), 'une page d\'erreur ne vaut pas « aucune alerte »');
assert.throws(() => parseAlertes(Buffer.alloc(0)));

// ── Filtre ──
const A = (titre, x = {}) => ({ titre, texte: '', cause: null, effet: null, debut: null, fin: null, url: '', ...x });
const type = (...p) => trafic._importance(A(...p));
assert.equal(type('Ligne 3 Interrompue'), 'coupure');
assert.equal(type('Grève', { cause: 4 }), 'greve');
assert.equal(type('Vacances', { texte: 'Préavis de grève les 24 et 26.' }), 'greve');
assert.equal(type('Ligne 30 - Arrêt Chemin des Jardins suspendu'), null);
assert.equal(type('Déviation ligne 2', { cause: 10, effet: 4 }), null);
assert.equal(type('Fermeture entreprise ligne 124', { cause: 7, effet: 1 }), null);
assert.equal(type('Fin de la grève', { cause: 4 }), null);

// ── Épisodes ──
const net = trafic.RESEAUX[0];
const mk = (...l) => trafic._retenir(l.map((t) => (typeof t === 'string' ? A(t, { cause: 4 }) : t)), now);
const step = (m, l, t = now) => trafic._avancer(net, m && JSON.parse(JSON.stringify(m)), l, t);
let r = step(null, mk('Grève 1'));
assert.equal(r.result.state, 'inactive', 'amorçage sans alerte');
r = step(r.memoire, mk('Grève 1', 'Grève 2'));
assert(r.result.state === 'active' && /Grève 2/.test(r.result.message));
const actif = r;
r = step(r.memoire, mk('Grève 1', 'Grève 2'), now + 1);
assert(r.result.state === 'active' && r.result.since.getTime() === now, 'since stable');
r = step(r.memoire, mk('Grève 2', 'Grève 3'));
assert.equal(r.result.state, 'inactive', 'un cycle fermé avant la suivante');
r = step(r.memoire, mk('Grève 2', 'Grève 3'));
assert(r.result.state === 'active' && /Grève 3/.test(r.result.message));
assert.equal(step(actif.memoire, mk()).result.state, 'inactive');
const vieux = step(actif.memoire, mk('Grève 2'), now + 73 * 3600e3);
assert.equal(vieux.result.state, 'inactive', 'plafond 72 h');
assert.equal(step(vieux.memoire, mk('Grève 2'), now + 74 * 3600e3).result.state, 'inactive', 'pas de rappel après le plafond');
assert.equal(mk(A('Grève', { debut: now + 9 * 864e5 })).size, 0, 'au-delà de J+7 : attendre');
assert.equal(mk(A('Grève', { fin: now - 1 })).size, 0, 'terminée');
assert.equal(new Set(trafic.RESEAUX.map((x) => x.value)).size, trafic.RESEAUX.length);

// ── SNCF ──
const sit = (ref, txt, fin = now + 864e5) => `<PtSituationElement><ParticipantRef>${ref}</ParticipantRef><EndTime>${new Date(fin).toISOString()}</EndTime><Summary xml:lang="FR">${txt}</Summary></PtSituationElement>`;
const xml = (...l) => `<SituationExchangeDelivery version="2.0">${l.join('')}</SituationExchangeDelivery>`;
let b = sncf._analyse(xml(sit('LR,MPY', 'Mouvement social'), sit('MPY', 'Suite à une grève'), sit('NOR', 'Travaux'), sit('BRE', 'Grève', now - 1), sit('ZZZ', 'Grève'), sit('EST,OUI', 'Grève')), now);
assert.deepStrictEqual([[...b.regions], b.grandesLignes, b.total], [['Occitanie'], true, 6]);
assert.throws(() => sncf._analyse('<html>'));
const n = (k, gl = false) => ({ regions: new Set([...'abcdefgh'].slice(0, k)), grandesLignes: gl });
const etat = (...p) => sncf._toResult(...p).state;
assert.deepStrictEqual([etat(n(4)), etat(n(5)), etat(n(3, true)), etat(n(3), true), etat(n(2), true)],
  ['inactive', 'active', 'active', 'active', 'inactive']);

console.log('test-info-trafic : tous les cas passent.');
