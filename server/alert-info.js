// Alerte (source + combinaison éventuelle + résultat) → { id, name, message, url, statusUrl },
// tel que l'email, le push et l'agenda l'affichent. Une seule vérité.
'use strict';
const { resolveLabel } = require('./params');

// source : { name, params_schema } de la table sources, ou null (repli = id).
function alertInfo(sourceId, source, params, result = {}) {
  const name = (source && source.name) || sourceId;
  // Libellé résolu via le schéma (ex. « Vigilance météo — Hautes-Alpes »).
  const value = params ? resolveLabel((source && source.params_schema) || null, params) || Object.values(params).join(', ') : '';
  const qs = Object.keys(params || {})
    .map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(params[k])}`).join('&');
  return {
    id: sourceId,
    name: value ? `${name} — ${value}` : name,
    message: result.message || null,
    url: result.url || null,
    statusUrl: `https://labonnealerte.fr/source/${sourceId}/statut${qs ? '?' + qs : ''}`,
  };
}

module.exports = { alertInfo };
