// Source interne : grande grève sur le réseau SNCF.
//
// Flux : messages d'information voyageurs SNCF (SIRI SX Lite), publiés en open data
// par SNCF Voyageurs via transport.data.gouv.fr. SANS clé. Licence ODbL → source citée
// dans le message. (Remplace l'API Navitia, dont la clé n'a jamais été posée : la carte
// était muette depuis sa création.)
//
// ── QU'EST-CE QU'UNE « GRANDE » GRÈVE ? ─────────────────────────────────────
// Un mot « grève » dans le flux ne suffit pas : il y en a presque tous les jours, pour
// un train ou une ligne. On compte les RÉGIONS TER qui signalent une grève en même temps.
// Calibrage sur l'archive quotidienne (21/11 → 27/12/2026, 37 jours, api.trainnomade.fr) :
//   • jours ordinaires : 0 à 4 régions ;
//   • grève simultanée du 11 au 14/12 : 5 régions.
// D'où le seuil de 5. Les trains longue distance (TGV, OUIGO, Intercités) n'ont signalé
// aucune grève sur la période : s'ils le font, 3 régions suffisent.
// Une fois l'alerte ouverte, elle tient jusqu'à moins de 3 régions : le 13/12, le compte
// a oscillé autour de 5 toute la journée, ce qui aurait renvoyé l'alerte plusieurs fois.
// NON calibré sur une grève nationale massive (aucune dans l'archive).
// requires_confirmation = TRUE : un second relevé confirme avant l'envoi.

const { plainText } = require('./lib/gtfs-rt-alertes');

const fetchFn = (...args) => import('node-fetch').then(({ default: fetch }) => fetch(...args));

const FEED_URL = 'https://proxy.transport.data.gouv.fr/resource/sncf-siri-lite-situation-exchange';
const PUBLIC_URL = 'https://www.sncf-connect.com/info-trafic';
const TIMEOUT_MS = 20_000; // ~2 Mo
const MAX_BYTES = 16 * 1024 * 1024;

const SEUIL_REGIONS = 5;
const SEUIL_AVEC_GRANDES_LIGNES = 3;
const SEUIL_SORTIE = 3;

const GREVE_RE = /\bgr[eè]ves?\b|mouvements? socia(?:l|ux)/i;

// Codes d'émetteur SNCF → région. Un code absent d'ici est ignoré (jamais compté au hasard).
const REGIONS = {
  NPC: 'Hauts-de-France', 'COP PARIS NORD': 'Hauts-de-France',
  AL: 'Grand Est', LOR: 'Grand Est', CA: 'Grand Est',
  BFC: 'Bourgogne-Franche-Comté',
  RA: 'Auvergne-Rhône-Alpes', AUV: 'Auvergne-Rhône-Alpes', RRR: 'Auvergne-Rhône-Alpes',
  MPY: 'Occitanie', LR: 'Occitanie', 'COP OCCITANIE': 'Occitanie',
  PDL: 'Pays de la Loire', BRE: 'Bretagne', NOR: 'Normandie',
  CEN: 'Centre-Val de Loire', EUR: 'Centre-Val de Loire',
  PAK: "Provence-Alpes-Côte d'Azur",
  PCA: 'Nouvelle-Aquitaine', LM: 'Nouvelle-Aquitaine',
};
const GRANDES_LIGNES = new Set(['ATL', 'EST', 'NORD', 'SUD-EST', 'OUI', 'IC']);

const tag = (name, xml) => {
  const m = new RegExp(`<${name}(?: [^>]*)?>([\\s\\S]*?)</${name}>`).exec(xml);
  return m ? m[1] : '';
};
// Les textes sont du HTML échappé dans du XML : deux passes.
const fr = (name, xml) => {
  const m = new RegExp(`<${name} xml:lang="FR">([\\s\\S]*?)</${name}>`).exec(xml);
  return m ? plainText(plainText(m[1])) : '';
};

// XML → { total, regions:Set, grandesLignes:boolean } pour les grèves non terminées.
function analyse(xml, now = Date.now()) {
  if (!/<SituationExchangeDelivery[\s>]/.test(xml)) throw new Error('Flux SNCF illisible (format inattendu)');
  const situations = xml.match(/<PtSituationElement>[\s\S]*?<\/PtSituationElement>/g) || [];
  const regions = new Set();
  let grandesLignes = false;
  for (const s of situations) {
    const fin = Date.parse(tag('EndTime', s));
    if (Number.isFinite(fin) && fin < now) continue;
    if (!GREVE_RE.test(`${fr('Summary', s)} ${fr('Description', s)}`)) continue;
    for (const brut of plainText(tag('ParticipantRef', s)).split(',')) {
      const code = brut.trim().replace(/^Expert /, '');
      if (REGIONS[code]) regions.add(REGIONS[code]);
      else if (GRANDES_LIGNES.has(code)) grandesLignes = true;
    }
  }
  return { total: situations.length, regions, grandesLignes };
}

function toResult({ regions, grandesLignes }, dejaOuverte = false) {
  const n = regions.size;
  const seuil = dejaOuverte ? SEUIL_SORTIE : (grandesLignes ? SEUIL_AVEC_GRANDES_LIGNES : SEUIL_REGIONS);
  if (n < seuil) {
    return { state: 'inactive', since: null, until: null, message: null, url: PUBLIC_URL };
  }
  const liste = [...regions].sort((a, b) => a.localeCompare(b, 'fr')).join(', ');
  return {
    state: 'active',
    since: new Date(),
    until: null,
    message: `🚆 Grève SNCF : trains perturbés dans ${n} régions (${liste})${grandesLignes ? ' et sur les grandes lignes' : ''}. `
      + 'Vérifiez votre train avant de partir. Source : SNCF Voyageurs.',
    url: PUBLIC_URL,
  };
}

// Alerte ouverte ou non : persistée (cf. poller.js) pour survivre à un redéploiement.
let ouverte = false;
let sauvee = null;
function loadRef(_params, data) {
  if (!data || typeof data.ouverte !== 'boolean') return;
  ouverte = data.ouverte;
  sauvee = data.ouverte;
}
function dumpRef() {
  if (ouverte === sauvee) return undefined;
  sauvee = ouverte;
  return { ouverte };
}

// Flux brut, partagé avec greve-mes-transports.js.
async function lireFlux() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let xml;
  try {
    const res = await fetchFn(FEED_URL, { signal: controller.signal, size: MAX_BYTES });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    xml = await res.text();
  } catch (err) {
    throw new Error(`Flux SNCF : ${err.name === 'AbortError' ? `délai dépassé (${TIMEOUT_MS} ms)` : err.message}`);
  } finally {
    clearTimeout(timer);
  }
  return xml;
}

async function check() {
  const bilan = analyse(await lireFlux());
  // Un flux national sans AUCUN message n'existe pas (plusieurs centaines par jour) :
  // c'est une panne, pas un réseau sans grève.
  if (bilan.total === 0) throw new Error('Flux SNCF vide : panne probable');
  const result = toResult(bilan, ouverte);
  ouverte = result.state === 'active';
  return result;
}

module.exports = {
  id: 'sncf-perturbations', check, loadRef, dumpRef, _analyse: analyse, _toResult: toResult,
  lireFlux, tag, fr, REGIONS, GREVE_RE,
};
