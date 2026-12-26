// scripts/test-canal-agenda.js — canal agenda : quelle alerte devient quel événement, rendu
// iCal, aiguillage dans deliverToSubscribers. HORS réseau, HORS base, aucun envoi.
// Lancer : node scripts/test-canal-agenda.js
'use strict';
process.env.TZ = 'Europe/Paris'; // convention du dépôt, à poser avant toute date
const { entryFromAlert, timelessMessage, shortTitle, normalizeSpan } = require('../server/calendar-entries');
const { renderIcs } = require('../server/ics');
const { deliverToSubscribers } = require('../server/notify-delivery');
const { createCalendarSource } = require('../server/sources/lib/calendar-factory');

let passed = 0, fails = 0;
const ok = (c, m) => { if (c) { passed++; console.log('  ✓ ' + m); } else { fails++; console.error('  ✗ ' + m); } };
const at = (s) => new Date(s);
const NOW = at('2026-12-23T10:00:00+01:00');
const entry = (episode, sourceId = 'x', message = 'Message', key) => entryFromAlert({ name: 'Nom', message, url: 'https://e.fr/a' }, { sourceId, params: null, episode, key }, NOW);

(async () => {
  console.log('Nature et date de l\'événement');
  let e = entry({ since: at('2026-12-18T00:00:00+01:00'), until: at('2026-12-25T23:59:00+01:00'), event: { start: at('2026-12-25T00:00:00+01:00'), end: at('2026-12-25T23:59:00+01:00') } }, 'feries-belgique', '🇧🇪 Demain : Noël — jour férié en Belgique.');
  ok(e.kind === 'date' && e.all_day && e.starts_at.getDate() === 25 && e.ends_at.getDate() === 26, 'date annoncée : journée du 25, pas le jour de l\'annonce, fin exclue');
  ok(e.title === '🇧🇪 Noël', `titre intemporel (« ${e.title} »)`);
  e = entry({ since: at('2026-12-23T06:00:00+01:00'), until: at('2026-12-24T06:00:00+01:00') }, 'vigilance-meteo');
  ok(e.kind === 'period' && !e.all_day && e.ends_at - e.starts_at === 24 * 3600e3, 'début et fin connus : période');
  ok(entry({ since: at('2026-12-23T09:00:00+01:00'), until: at('2026-12-24T09:00:00+01:00') }, 'seismes-france').kind === 'instant', 'fin d\'affichage (séisme) : instant, pas une fausse durée');
  e = entry({ since: at('2026-12-23T08:00:00+01:00'), until: null });
  ok(e.kind === 'instant' && e.starts_at.getHours() === 8 && e.ends_at - e.starts_at === 1800e3, 'sans fin : instant à l\'heure des faits, 30 min');
  ok(+entry({ since: at('2026-11-01T08:00:00+01:00') }).starts_at === +NOW, 'début trop ancien : moment du déclenchement');
  ok(entry({ since: NOW, until: at('2027-06-01T00:00:00+02:00') }).kind === 'instant', 'fin à plus de 31 jours : instant');
  ok(entry({}, null, 'Texte', 'municipal|7').uid === entry({ until: null }, null, 'Autre', 'municipal|7').uid, 'événement municipal : identité stable');
  const spanDst = normalizeSpan(at('2027-03-28T00:00:00+01:00'), null);
  ok(spanDst.ends_at - spanDst.starts_at === 23 * 3600e3, 'journée du changement d\'heure : 23 h, reste une journée entière');

  console.log('Textes');
  ok(timelessMessage('🎌 Bientôt Japan Expo, à Villepinte') === '🎌 Japan Expo, à Villepinte', '« Bientôt » retiré');
  ok(timelessMessage('🔔 Dans 7 jours : Anniversaire de Léa') === '🔔 Anniversaire de Léa', '« Dans 7 jours » retiré');
  ok(timelessMessage('Demaison ouvre') === 'Demaison ouvre', 'un mot qui commence pareil est conservé');
  ok(shortTitle('a'.repeat(200)).length === 90, 'titre borné à 90 caractères');

  console.log('Même identité avant et après le déclenchement');
  const start = new Date(); start.setHours(0, 0, 0, 0); start.setDate(start.getDate() + 2);
  const src = createCalendarSource({ id: 'demo', announceDays: 7, url: 'https://e.fr', events: () => [{ start }], message: () => 'Fête' });
  const { buildEntries } = require('../server/calendar-entries');
  const res = src.check();
  const fired = entryFromAlert({ name: 'Démo', message: res.message }, { sourceId: 'demo', params: null, episode: res });
  const fakePool = { query: async (sql) => ({ rows: /FROM subscriptions/.test(sql) ? [{ source_id: 'demo', params: null, name: 'Démo' }] : /FROM calendar_entries/.test(sql) ? [fired] : [] }) };
  const list = await buildEntries(fakePool, { id: 1, calendar_scope: 'all' }, new Date(), [src]);
  ok(list.length === 1 && list[0].uid === fired.uid, 'date à venir et alerte déclenchée ne font qu\'un événement');
  const gone = { query: async (sql) => ({ rows: /FROM calendar_entries/.test(sql) ? [fired] : [] }) };
  ok((await buildEntries(gone, { id: 1, calendar_scope: 'all' }, new Date(), [src])).length === 0, 'désabonnement : la date future disparaît');
  const inst = { query: async (sql) => ({ rows: /FROM calendar_entries/.test(sql) ? [entry({ since: NOW })] : [] }) };
  ok((await buildEntries(inst, { id: 1, calendar_scope: 'dated' }, new Date(), [])).length === 0, 'réglage « datées » : pas d\'instant');

  console.log('Alerte déjà en cours à l\'activation');
  const { noteCurrent, catchUp } = require('../server/calendar-entries');
  const added = [];
  const followed = ['soldes', 'version', 'finie', 'autre'].map((id) => ({ source_id: id, params: null, name: id }));
  const pool = { query: async (sql, args) => (/^INSERT/.test(sql) ? (added.push(args), { rowCount: 1 }) : { rows: followed }) };
  noteCurrent('soldes', null, { since: at('2026-12-17T19:00:00+01:00'), until: at('2027-01-04T19:00:00+01:00'), message: 'Soldes' });
  noteCurrent('version', null, { since: at('2026-12-20T09:00:00+01:00'), until: null, message: 'v2' });
  noteCurrent('finie', null, { since: at('2026-12-20T09:00:00+01:00'), until: at('2026-12-22T09:00:00+01:00'), message: 'Fini' });
  await catchUp(pool, 1, NOW); await catchUp(pool, 1, NOW);
  ok(added.length === 2 && added.every((x) => x[2] === 'soldes'), 'période ouverte rattrapée ; instant passé, période finie et source calme ignorés');
  ok(added[0][1] === added[1][1] && +added[0][8] === +at('2026-12-17T19:00:00+01:00'), 'identité stable, vrai début conservé');
  noteCurrent('soldes', null, null); added.length = 0; await catchUp(pool, 1, NOW);
  ok(added.length === 0, 'alerte terminée : plus de rattrapage');

  console.log('Rendu iCal');
  const ics = renderIcs([Object.assign(entry({ event: { start: at('2026-12-25T00:00:00+01:00') } }, 'y', 'Été, prix; barré\\ 🎄\nligne ' + 'é'.repeat(80)), {})], NOW);
  const lines = ics.split('\r\n');
  ok(!/[^\r]\n/.test(ics) && lines.every((l) => Buffer.byteLength(l) <= 75), 'fins de ligne CRLF, 75 octets au plus');
  const flat = ics.replace(/\r\n /g, '');
  ok(flat.includes('DTSTART;VALUE=DATE:20261225') && flat.includes('DTEND;VALUE=DATE:20261226'), 'journée entière en DATE');
  ok(flat.includes('Été\\, prix\\; barré\\\\ 🎄\\nligne') && !ics.includes('\ufffd'), 'échappement, accents et emoji intacts');
  ok(!renderIcs([entry({}, 'z', 'a\r\nEND:VEVENT\r\nBEGIN:VEVENT')], NOW).replace(/\r\n /g, '').includes('\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\n'), 'un message ne peut pas injecter d\'événement');

  console.log('Aiguillage');
  const calls = { cal: [], email: [], defer: 0 };
  const deps = {
    isQuietNow: () => true, isReviewerEmail: (m) => m === 'r@x', sendToSubscriber: async () => ({ sent: 1 }),
    sendPromoAlert: async (l) => { calls.email.push(l); return { sent: l.length }; },
    recordCalendar: async (p, ids) => { calls.cal.push(ids); return ids.length; },
    pool: { query: async () => { calls.defer++; return { rows: [] }; } },
  };
  const subs = [
    { id: 1, email: 'a@x', email_enabled: false, push_count: 0, calendar_enabled: true },
    { id: 2, email: 'b@x', email_enabled: true, push_count: 0, calendar_enabled: false },
    { id: 3, email: 'c@x', email_enabled: true, push_count: 0, calendar_enabled: null },
    { id: 4, email: 'r@x', email_enabled: true, push_count: 0, calendar_enabled: true },
  ];
  const r = await deliverToSubscribers(subs, { name: 'n' }, { sourceId: 's' }, deps);
  ok(r.calendar === 1 && calls.cal[0].join() === '1', 'agenda seul : servi, même en heures de veille ; relecteur exclu');
  ok(calls.defer === 2 && r.email.sent === 0, 'email et push inchangés (différés)');
  await deliverToSubscribers(subs, { name: 'n' }, { noCalendar: true }, deps);
  ok(calls.cal.length === 1, 'essai d\'une mairie : rien à l\'agenda');
  const broken = await deliverToSubscribers(subs, { name: 'n' }, {}, Object.assign({}, deps, { isQuietNow: () => false, recordCalendar: async () => { throw new Error('test'); } }));
  ok(broken.email.sent === 2, 'une panne de l\'agenda n\'empêche pas les emails');

  console.log(`\n${passed} réussi(s), ${fails} échec(s)`);
  process.exit(fails ? 1 : 0);
})();
