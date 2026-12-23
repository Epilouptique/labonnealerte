// CANAUX DE NOTIFICATION DU COMPTE : « Notification » (push) et « E-mail », deux
// interrupteurs indépendants (les deux peuvent être coupés). L'agenda a sa propre colonne.
//
// Deux colonnes historiques portent ces deux réglages :
//   - email_enabled   : l'interrupteur e-mail du site ;
//   - notify_channel  : l'ancien choix des apps (push | email | both).
// Un canal est ouvert si AUCUNE des deux ne le ferme. Toute écriture passe par
// saveChannels, qui range les deux ensemble : plus de réglage du site ignoré à cause
// d'un choix fait dans l'app, ni l'inverse.
'use strict';

const pushOn = (s) => (s.notify_channel || 'both') !== 'email';
const emailOn = (s) => (s.notify_channel || 'both') !== 'push' && s.email_enabled !== false;
const readChannels = (s) => ({ push: pushOn(s), email: emailOn(s) });

// Valeur unique attendue par les anciennes versions des apps ('none' : aucun des deux).
const legacyOf = ({ push, email }) => (push ? (email ? 'both' : 'push') : (email ? 'email' : 'none'));
// Ancien choix unique -> deux interrupteurs ; null si la valeur est inconnue.
const LEGACY = {
  push: { push: true, email: false },
  email: { push: false, email: true },
  both: { push: true, email: true },
};
const fromLegacy = (value) => (Object.prototype.hasOwnProperty.call(LEGACY, value) ? LEGACY[value] : null);

async function loadChannels(db, id) {
  const { rows } = await db.query('SELECT notify_channel, email_enabled FROM subscribers WHERE id = $1', [id]);
  return readChannels(rows[0] || {});
}

// change = { push?, email? } : ne touche que les canaux fournis. UNE requête, donc deux
// interrupteurs actionnés coup sur coup ne s'écrasent pas.
async function saveChannels(db, id, change) {
  const { rows } = await db.query(
    `UPDATE subscribers SET
       notify_channel = CASE WHEN COALESCE($2::boolean, COALESCE(notify_channel, 'both') <> 'email') THEN 'both' ELSE 'email' END,
       email_enabled = COALESCE($3::boolean, COALESCE(notify_channel, 'both') <> 'push' AND email_enabled IS NOT FALSE)
     WHERE id = $1 RETURNING notify_channel, email_enabled`,
    [id, change.push === undefined ? null : change.push, change.email === undefined ? null : change.email]);
  return readChannels(rows[0] || {});
}

module.exports = { pushOn, emailOn, readChannels, legacyOf, fromLegacy, loadChannels, saveChannels };
