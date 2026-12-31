// Source PARAMÉTRÉE (OpenAlert v2) : grève dans la région TER ou le réseau urbain choisi.
//
// Flux officiels, SANS clé, déjà lus ailleurs :
//   • régions TER : messages SNCF (SIRI Lite), cf. sncf-perturbations.js. ODbL, source citée ;
//   • réseaux     : alertes GTFS-RT, cf. info-trafic-reseau.js (même liste de réseaux).
// Contrairement à ces deux cartes : que des grèves, et dès la première région touchée.
//
// ── FILTRE SNCF ──────────────────────────────────────────────────────────────
//   • message visant moins de 10 trains : écarté (un train supprimé n'est pas une grève
//     de région, il y en a presque tous les jours) ;
//   • message relayant une grève des TCL (vu le 05/12/2026 en Auvergne-Rhône-Alpes) : écarté.
//
// ── UNE ALERTE PAR GRÈVE ─────────────────────────────────────────────────────
// Certaines régions republient un message par jour de grève. On raisonne donc par ÉPISODE :
//   • 1er relevé = amorçage : les messages déjà en ligne sont mémorisés, sans envoi ;
//   • un message jamais vu ouvre l'épisode ; les suivants le prolongent sans renvoi ;
//   • il se ferme après 48 h sans message de grève ;
//   • un message affiché des mois (Vierzon) ne le prolonge que 7 jours, sinon il
//     masquerait toutes les grèves suivantes.
// Limite assumée : deux grèves distinctes qui se chevauchent ne font qu'une alerte.
// Rejeu sur l'archive : node scripts/test-greve-mes-transports.js --archive <dossier>

const crypto = require('crypto');
const { fetchAlertes, plainText } = require('./lib/gtfs-rt-alertes');
const { recordFailure, recordSuccess, defaultThreshold } = require('./lib/fail-threshold');
const { lireFlux, tag, fr, REGIONS, GREVE_RE } = require('./sncf-perturbations');
const { RESEAUX, construire, _retenir: retenirReseau } = require('./info-trafic-reseau');

const HOUR_MS = 60 * 60 * 1000;
const ANNONCE_MS = 7 * 24 * HOUR_MS;
const SILENCE_MS = 48 * HOUR_MS;        // sans message : l'épisode est fini
const SOUTIEN_MAX_MS = 7 * 24 * HOUR_MS; // durée pendant laquelle un même message compte
const PERIMEE_MS = 24 * HOUR_MS;        // plus relevé depuis un jour → nouvel amorçage
const PAS_MS = 6 * HOUR_MS;             // horodatages rafraîchis toutes les 6 h : peu d'écritures
const MIN_TRAINS = 10;
const URL_SNCF = 'https://www.sncf-connect.com/info-trafic';

const slug = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-');
const TER = [...new Set(Object.values(REGIONS))]
  .sort((a, b) => a.localeCompare(b, 'fr'))
  .map((region) => ({ value: `ter-${slug(region)}`, label: `TER ${region}`, region, url: URL_SNCF }));
// value STABLE : stockée dans les abonnements.
const ZONES = [...TER, ...RESEAUX];
const PAR_CODE = new Map(ZONES.map((z) => [z.value, z]));

const paramsSchema = [
  {
    key: 'zone',
    label: 'Région TER ou réseau',
    type: 'enum',
    values: ZONES.map(({ value, label }) => ({ value, label })),
    multiple: true,
    required: true,
    default: null,
  },
];

const hash = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 16);
const couper = (s, n) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

// Message SNCF → texte utile : le titre s'il dit quand ou où, sinon la phrase qui parle de grève.
function resumer(titre, texte) {
  if (GREVE_RE.test(titre) && /\d/.test(titre)) return titre;
  const phrase = texte.split(/(?<=[.!?])\s+(?=[\p{Lu}\d])/u).find((p) => GREVE_RE.test(p));
  return phrase || titre || texte;
}

// XML → Map(région → Map(clé → { cree, resume })) des grèves en cours ou annoncées.
function grevesParRegion(xml, now) {
  if (!/<SituationExchangeDelivery[\s>]/.test(xml)) throw new Error('Flux SNCF illisible (format inattendu)');
  const situations = xml.match(/<PtSituationElement>[\s\S]*?<\/PtSituationElement>/g) || [];
  if (!situations.length) throw new Error('Flux SNCF vide : panne probable');
  const out = new Map();
  for (const s of situations) {
    const debut = Date.parse(tag('StartTime', s));
    const fin = Date.parse(tag('EndTime', s));
    if (fin < now || debut > now + ANNONCE_MS) continue;
    const titre = fr('Summary', s);
    const texte = fr('Detail', s) || fr('Description', s);
    const tout = `${titre} ${fr('Description', s)} ${texte}`;
    if (!GREVE_RE.test(tout) || /\bTCL\b/.test(tout)) continue;
    if (tag('ScopeType', s) === 'vehicleJourney'
      && (s.match(/<AffectedVehicleJourney>/g) || []).length < MIN_TRAINS) continue;
    const item = { cree: Date.parse(tag('CreationTime', s)) || 0, resume: resumer(titre, texte) };
    for (const brut of plainText(tag('ParticipantRef', s)).split(',')) {
      const region = REGIONS[brut.trim().replace(/^Expert /, '')];
      if (!region) continue;
      if (!out.has(region)) out.set(region, new Map());
      out.get(region).set(hash(`${titre}|${texte}`), item);
    }
  }
  return out;
}

function presenterTer(zone, items) {
  const [a] = [...items].sort((x, y) => y.cree - x.cree);
  return {
    message: `✊ Grève ${zone.label} : ${couper(a.resume, 200)}. Source : SNCF Voyageurs.`
      .replace(/([.!?…])\. Source/, '$1 Source'),
    url: zone.url,
  };
}

const inactive = (zone) => ({
  state: 'inactive', since: null, until: null, message: null, url: zone ? zone.url : 'https://labonnealerte.fr',
});

// Étape PURE : mémoire précédente + grèves en ligne → { memoire, result }.
//   memoire : { maj, vues: { clé: [premier, dernier] }, episode: { since, dernier, message, url } | null }
//   premier = 0 : message déjà là à l'amorçage, il n'ouvre ni ne prolonge rien.
function avancer(zone, precedente, enLigne, now, presenter) {
  const amorcage = !precedente || now - precedente.maj > PERIMEE_MS;
  const vues = {};
  for (const [k, [p, d]] of Object.entries(amorcage ? {} : precedente.vues)) {
    if (now - d < SILENCE_MS) vues[k] = [p, d];
  }
  for (const k of enLigne.keys()) {
    if (!vues[k]) vues[k] = [amorcage ? 0 : now, now];
    else if (now - vues[k][1] >= PAS_MS) vues[k][1] = now;
  }
  const maj = amorcage || now - precedente.maj >= PAS_MS ? now : precedente.maj;
  let episode = amorcage ? null : precedente.episode;

  const actifs = [...enLigne].filter(([k]) => vues[k][0] && now - vues[k][0] < SOUTIEN_MAX_MS).map(([, v]) => v);
  if (actifs.length) {
    const dernier = episode && now - episode.dernier < PAS_MS ? episode.dernier : now;
    episode = { since: episode ? episode.since : now, dernier, ...presenter(zone, actifs) };
  } else if (episode && now - episode.dernier >= SILENCE_MS) {
    episode = null;
  }
  return {
    memoire: { maj, vues, episode },
    result: episode
      ? { state: 'active', since: new Date(episode.since), until: null, message: episode.message, url: episode.url }
      : inactive(zone),
  };
}

// Mémoire par zone, persistée (cf. poller.js).
const memoires = new Map(); // code → { memoire, result }
const sauvees = new Map();  // code → JSON

const codeDe = (params) => String((params && params.zone) || '');

function loadRef(params, data) {
  const code = codeDe(params);
  // La base ne sert qu'au démarrage : ensuite la mémoire du processus fait foi.
  if (!PAR_CODE.has(code) || memoires.has(code) || !data || !data.vues || !data.maj) return;
  memoires.set(code, { memoire: data, result: null });
  sauvees.set(code, JSON.stringify(data));
}

function dumpRef(params) {
  const code = codeDe(params);
  const entry = memoires.get(code);
  if (!entry) return undefined;
  const json = JSON.stringify(entry.memoire);
  if (json === sauvees.get(code)) return undefined;
  sauvees.set(code, json);
  return entry.memoire;
}

async function relever(code, now, fluxSncf) {
  const zone = PAR_CODE.get(code);
  if (!zone) return { ok: true, result: inactive(null) }; // zone retirée du catalogue
  const avant = memoires.get(code);
  const compteur = `greve-mes-transports::${code}`;
  try {
    let enLigne;
    if (zone.region) {
      enLigne = (await fluxSncf()).get(zone.region) || new Map();
    } else {
      enLigne = new Map([...retenirReseau(await fetchAlertes(zone.flux), now)].filter(([, a]) => a.type === 'greve'));
    }
    recordSuccess(compteur);
    const suite = avancer(zone, avant && avant.memoire, enLigne, now, zone.region ? presenterTer : construire);
    memoires.set(code, suite);
    return { ok: true, result: suite.result };
  } catch (err) {
    const r = recordFailure(compteur, defaultThreshold());
    console.warn(`[greve-mes-transports] ${code} échec ${r.count}/${r.threshold} : ${err.message}`);
    return { ok: false, escalate: r.escalate, erreur: `${code} : ${err.message}`, result: avant ? avant.result : null };
  }
}

async function checkWithParams(paramsList) {
  const combos = Array.isArray(paramsList) ? paramsList : [];
  const now = Date.now();
  // Un seul appel SNCF par cycle, quel que soit le nombre de régions suivies.
  let sncf = null;
  const fluxSncf = () => { sncf = sncf || lireFlux().then((xml) => grevesParRegion(xml, now)); return sncf; };
  const codes = [...new Set(combos.map(codeDe))];
  const releves = new Map(await Promise.all(codes.map(async (c) => [c, await relever(c, now, fluxSncf)])));
  // Un flux en panne ne prive pas les autres : l'incident n'est levé que si TOUS le sont.
  const tous = [...releves.values()];
  if (tous.length && tous.every((r) => !r.ok && r.escalate)) {
    throw new Error(`greve-mes-transports : aucun flux lisible — ${tous.map((r) => r.erreur).join(' ; ')}`);
  }
  // En panne sans état connu (juste après un démarrage) : la combinaison est omise,
  // le poller garde alors l'état enregistré.
  return combos
    .filter((params) => releves.get(codeDe(params)).result)
    .map((params) => ({ params, ...releves.get(codeDe(params)).result }));
}

module.exports = {
  id: 'greve-mes-transports', paramsSchema, checkWithParams, loadRef, dumpRef,
  _grevesParRegion: grevesParRegion, _avancer: avancer, _presenterTer: presenterTer, ZONES,
};
