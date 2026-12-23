// scripts/test-canaux.js — interrupteurs « Notification » et « E-mail » (server/channels.js).
// Sans base ni envoi réel.   node scripts/test-canaux.js
'use strict';
const assert = require('assert');
const { readChannels, legacyOf, fromLegacy } = require('../server/channels');
const { deliverToSubscribers } = require('../server/notify-delivery');

let n = 0;
const ok = (label, actual, expected) => { assert.deepStrictEqual(actual, expected, label); n += 1; console.log('  OK  ' + label); };

(async () => {
  ok('colonnes absentes : les deux ouverts', readChannels({}), { push: true, email: true });
  ok('email coupé sur le site', readChannels({ email_enabled: false, notify_channel: 'both' }), { push: true, email: false });
  ok('ancien choix « push »', readChannels({ email_enabled: true, notify_channel: 'push' }), { push: true, email: false });
  ok('ancien choix « email »', readChannels({ email_enabled: true, notify_channel: 'email' }), { push: false, email: true });
  ok('les deux coupés', readChannels({ email_enabled: false, notify_channel: 'email' }), { push: false, email: false });
  for (const v of ['push', 'email', 'both']) ok(`ancien format « ${v} » aller-retour`, legacyOf(fromLegacy(v)), v);
  ok('ancien format : aucun', legacyOf({ push: false, email: false }), 'none');
  ok('valeur inconnue refusée', [fromLegacy('sms'), fromLegacy(undefined), fromLegacy('toString')], [null, null, null]);

  // Livraison : chaque combinaison, tout de suite puis en heures calmes.
  const COMBOS = [['both', true, 'EP'], ['both', false, 'P'], ['email', true, 'E'], ['email', false, ''], ['push', true, 'P']];
  for (const quiet of [false, true]) {
    for (const [notify_channel, email_enabled, expected] of COMBOS) {
      const out = [];
      await deliverToSubscribers([{ id: 1, email: 'a@x.fr', token: 't', push_count: 1, notify_channel, email_enabled }], { name: 'x' }, {}, {
        sendPromoAlert: async () => { out.push('E'); return { sent: 1, failed: 0 }; },
        sendToSubscriber: async () => { out.push('P'); return { sent: 1 }; },
        isQuietNow: () => quiet, isReviewerEmail: () => false, recordCalendar: async () => 0,
        pool: { query: async (sql, v) => { out.push(v[3] === 'email' ? 'E' : 'P'); return { rows: [] }; } },
      });
      ok(`livraison ${notify_channel}/${email_enabled}${quiet ? ' en veille' : ''}`, out.join(''), expected);
    }
  }
  console.log(`\n${n} vérifications OK`);
})().catch((e) => { console.error('ECHEC :', e.message); process.exit(1); });
