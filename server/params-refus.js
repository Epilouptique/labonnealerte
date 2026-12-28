// Refus métier à l'abonnement, APRÈS validateParams (qui ne contrôle que le format) :
// combinaison bien écrite mais qui ne sonnerait jamais. Une source s'inscrit ici en
// exportant refuser(params) → message affiché à l'utilisateur, ou null.
'use strict';

const REFUS = {
  'tgv-max': (params) => require('./sources/tgv-max').refuser(params),
};

async function refusParams(sourceId, params) {
  if (!Object.prototype.hasOwnProperty.call(REFUS, sourceId)) return null;
  try { return await REFUS[sourceId](params); }
  catch (err) {
    console.error(`[params-refus] ${sourceId} :`, err.message);
    return null; // un contrôle en panne ne bloque pas l'abonnement
  }
}

module.exports = { refusParams };
