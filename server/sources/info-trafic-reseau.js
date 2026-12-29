// Source PARAMÉTRÉE (OpenAlert v2) : grève ou interruption sur le réseau de transport
// choisi par l'abonné.
//
// Flux : alertes GTFS-RT des réseaux, en open data (référencés par transport.data.gouv.fr,
// Licence Ouverte ou ODbL → source citée dans le message). SANS clé.
// Réseaux retenus après appel réel de chaque flux le 28/12/2026 : seuls ceux qui publient
// vraiment des alertes sont proposés. Écartés car vides ce jour-là : Amiens, Cannes,
// Carcassonne, Évreux, Le Mans, Metz, Montpellier, Rouen, Tours, Valence, Vannes…
//
// ── FILTRE « QUE DU SIGNAL » ─────────────────────────────────────────────────
// Ces flux sont dominés par les arrêts reportés, déviations et changements d'horaires.
// On n'alerte QUE sur : grève / mouvement social, ou service interrompu.
//
// ── DÉTECTION (anti-rétroactif) ──────────────────────────────────────────────
//   • 1er relevé = amorçage : les alertes déjà en ligne sont mémorisées, sans envoi.
//   • Ensuite, une alerte jamais vue ouvre l'épisode, qui dure tant qu'elle reste en ligne
//     (72 h au plus : certaines grèves sont affichées des mois).
//   • Autre alerte pendant un épisode : on le ferme un cycle, elle ouvre le suivant.
//     Sans cela le poller, qui n'envoie que sur inactive → active, la passerait sous silence.
//   • Clé = titre + jour de début : les identifiants changent d'un relevé à l'autre selon
//     les réseaux, ou désignent une ligne et non un événement.

const crypto = require('crypto');
const { fetchAlertes, CAUSE_GREVE, EFFET_AUCUN_SERVICE } = require('./lib/gtfs-rt-alertes');
const { recordFailure, recordSuccess, defaultThreshold } = require('./lib/fail-threshold');

const PROXY = 'https://proxy.transport.data.gouv.fr/resource/';
const RATP_DEV = (code) => `https://notify.ratpdev.com/api/networks/${encodeURIComponent(code)}/alerts/gtfsrt`;

// value (STABLE, stockée dans les abonnements) · label · flux · page publique du réseau.
const RESEAUX = [
  { value: 'aix-les-bains', label: 'Aix-les-Bains (Ondéa)', flux: `${PROXY}ondea-aix-les-bains-gtfs-rt-alerts`, url: 'https://ondeagrandlac.fr' },
  { value: 'aix-marseille', label: 'Aix-Marseille-Provence (RTM et métropole)', flux: 'https://api-mobilite.rbgl.fr/api/v1/mamp/getServiceAlerts', url: 'https://www.lametropolemobilite.fr' },
  { value: 'angers', label: 'Angers (Irigo)', flux: RATP_DEV('RD ANGERS'), url: 'https://www.irigo.fr' },
  { value: 'annemasse', label: 'Annemasse (TAC)', flux: `${PROXY}annemasse-tp2a-gtfs-rt-alerts`, url: 'https://tac-mobilites.fr' },
  { value: 'bordeaux', label: 'Bordeaux (TBM)', flux: 'https://bdx.mecatran.com/utw/ws/gtfsfeed/alerts/bordeaux?apiKey=opendata-bordeaux-metropole-flux-gtfs-rt', url: 'https://www.infotbm.com' },
  { value: 'boulogne-sur-mer', label: 'Boulogne-sur-Mer (Marinéo)', flux: `${PROXY}marineo-boulonnais-gtfs-rt-alerts`, url: 'https://www.marineo.fr' },
  { value: 'bourges', label: 'Bourges (AggloBus)', flux: `${PROXY}agglobus-bourges-gtfs-rt-alerts`, url: 'https://www.agglobus.com' },
  { value: 'brest', label: 'Brest (Bibus)', flux: `${PROXY}bibus-brest-gtfs-rt-alerts`, url: 'https://www.bibus.fr' },
  { value: 'la-roche-sur-yon', label: 'La Roche-sur-Yon (Impulsyon)', flux: `${PROXY}la-roche-sur-yon-ct-gtfs-rt-alerts`, url: 'https://www.impulsyon.fr' },
  { value: 'le-havre', label: 'Le Havre (LiA)', flux: 'https://opendata.transports-lia.fr/gtfs-rt/Alert.pb', url: 'https://transport.data.gouv.fr/datasets/reseau-de-transport-en-commun-lia-gtfs-siri' },
  { value: 'lorient', label: 'Lorient (Izilo)', flux: `${PROXY}ctrl-lorient-gtfs-rt-alerts`, url: 'https://www.izilo.bzh' },
  { value: 'mulhouse', label: 'Mulhouse (Soléa)', flux: `${PROXY}solea-mulhouse-gtfs-rt-service-alert`, url: 'https://www.solea.info' },
  { value: 'nantes', label: 'Nantes (Naolib)', flux: `${PROXY}naolib-nantes-gtfs-rt-alerts`, url: 'https://naolib.fr' },
  { value: 'pays-de-la-loire', label: 'Pays de la Loire (cars Aléop)', flux: `${PROXY}aleop-pdl-gtfs-rt-alerts`, url: 'https://aleop.paysdelaloire.fr' },
  { value: 'quimper', label: 'Quimper (Qub)', flux: RATP_DEV('RD QUIMPER'), url: 'https://www.qub.bzh' },
  { value: 'rennes', label: 'Rennes (STAR)', flux: `${PROXY}star-rennes-integration-gtfs-rt-alerts`, url: 'https://www.star.fr' },
  { value: 'toulon', label: 'Toulon (Mistral)', flux: RATP_DEV('RD TPM'), url: 'https://www.reseaumistral.com' },
  { value: 'toulouse', label: 'Toulouse (Tisséo)', flux: 'https://api.tisseo.fr/opendata/gtfsrt/GtfsRt.pb', url: 'https://www.tisseo.fr' },
  { value: 'vienne', label: "Vienne (L'va)", flux: `${PROXY}lva-vienne-gtfs-rt-alerts`, url: 'https://www.lva-mobilite.fr' },
  { value: 'vierzon', label: "Vierzon (Le Vib')", flux: `${PROXY}le-vib-vierzon-gtfs-rt-alerts`, url: 'https://transport.data.gouv.fr/datasets/reseau-urbain-le-vib' },
];
const PAR_CODE = new Map(RESEAUX.map((r) => [r.value, r]));

const HOUR_MS = 60 * 60 * 1000;
const ANNONCE_MS = 7 * 24 * HOUR_MS;  // une grève annoncée plus tôt attend J-7
const EPISODE_MAX_MS = 72 * HOUR_MS;

const paramsSchema = [
  {
    key: 'reseau',
    label: 'Réseau de transport',
    type: 'enum',
    values: RESEAUX.map(({ value, label }) => ({ value, label })),
    multiple: true,
    required: true,
    default: null,
  },
];

const GREVE_RE = /\bgr[eè]ves?\b|mouvements? socia(?:l|ux)/i;
// « arrêt » exclu entre les deux : « Ligne 30 - Arrêt X suspendu » ne coupe pas la ligne.
const COUPURE_RE = /\b(?:ligne|trafic|circulation|service|réseau|métro|metro|tram(?:way)?|bus|navette|téléphérique|funiculaire)s?\b(?:(?!\barrêts?\b)[^.!?]){0,40}\b(?:interrompue?s?|suspendue?s?|à l['’]arrêt)(?![\p{L}])/iu;
const FIN_RE = /\b(?:fin|levée) (?:de la |de |du |d['’]une )?(?:grève|mouvement|perturbation|interruption)|reprise (?:normale|du (?:trafic|service)|de la circulation)|retour à la normale/i;

function importance(a) {
  const tout = `${a.titre}. ${a.texte}`;
  if (FIN_RE.test(a.titre)) return null;
  if (a.cause === CAUSE_GREVE || GREVE_RE.test(tout)) return 'greve';
  // « Aucun service » isolé peut être une desserte d'entreprise fermée pour congés (cause 7).
  if (COUPURE_RE.test(tout) || (a.effet === EFFET_AUCUN_SERVICE && a.cause !== 7)) return 'coupure';
  return null;
}

function cle(a) {
  const jour = a.debut ? new Date(a.debut).toISOString().slice(0, 10) : '';
  return crypto.createHash('sha1').update(`${a.titre || a.texte.slice(0, 120)}|${jour}`).digest('hex').slice(0, 16);
}

// Alertes importantes en cours ou à venir sous 7 jours, sans doublon (une par ligne souvent).
function retenir(alertes, now) {
  const out = new Map();
  for (const a of alertes) {
    if (a.fin && a.fin < now) continue;
    if (a.debut && a.debut > now + ANNONCE_MS) continue;
    const type = importance(a);
    if (type && (a.titre || a.texte) && !out.has(cle(a))) out.set(cle(a), { ...a, type });
  }
  return out;
}

const couper = (s, n) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

function construire(reseau, items) {
  const [a] = items;
  let resume = a.titre || a.texte;
  // Titre muet sur l'essentiel (« Offre de transport — Vacances », avec un préavis de grève
  // au milieu du texte, vu à Bourges) : on cite la phrase qui a déclenché l'alerte.
  const motif = a.type === 'greve' ? GREVE_RE : COUPURE_RE;
  const phrase = motif.test(a.titre) ? null : a.texte.split(/(?<=[.!?])\s+|\s+(?=\p{Extended_Pictographic})/u).find((p) => motif.test(p));
  if (phrase) resume = phrase.replace(/^[^\p{L}\d]+/u, '').trim();
  // Titre trop court (« Grève ») : le début du texte dit où et quand.
  else if (resume.length < 40 && a.texte && a.texte !== resume) resume = `${resume} : ${a.texte}`;
  const autres = items.length > 1 ? ` (+ ${items.length - 1} autre${items.length > 2 ? 's' : ''})` : '';
  return {
    message: `${a.type === 'greve' ? '✊ Grève' : '🚧 Service interrompu'} à ${reseau.label} : ${couper(resume, 180)}${autres}. Source : données ouvertes du réseau.`
      .replace(/([.!?…])\. Source/, '$1 Source'),
    url: /^https:\/\//i.test(a.url) ? a.url : reseau.url,
  };
}

const inactive = (reseau) => ({
  state: 'inactive', since: null, until: null, message: null, url: reseau ? reseau.url : 'https://labonnealerte.fr',
});

// Étape PURE : mémoire précédente + alertes retenues → { memoire, result }.
//   memoire : { vues:[clé], episode: { since:ISO, cles:[clé] } | null }
function avancer(reseau, memoire, retenues, now) {
  const enLigne = [...retenues.keys()];
  if (!memoire) return { memoire: { vues: enLigne, episode: null }, result: inactive(reseau) };

  const vues = memoire.vues.filter((k) => retenues.has(k));
  const nouvelles = enLigne.filter((k) => !vues.includes(k));

  if (memoire.episode) {
    const encore = memoire.episode.cles.filter((k) => retenues.has(k));
    const tropLong = now - Date.parse(memoire.episode.since) > EPISODE_MAX_MS;
    if (nouvelles.length || !encore.length || tropLong) {
      // Les nouvelles ne sont PAS marquées vues : elles ouvriront l'épisode suivant.
      return { memoire: { vues, episode: null }, result: inactive(reseau) };
    }
    return {
      memoire: { vues, episode: { since: memoire.episode.since, cles: encore } },
      result: { state: 'active', since: new Date(memoire.episode.since), until: null, ...construire(reseau, encore.map((k) => retenues.get(k))) },
    };
  }
  if (!nouvelles.length) return { memoire: { vues, episode: null }, result: inactive(reseau) };
  const since = new Date(now);
  return {
    memoire: { vues: [...vues, ...nouvelles], episode: { since: since.toISOString(), cles: nouvelles } },
    result: { state: 'active', since, until: null, ...construire(reseau, nouvelles.map((k) => retenues.get(k))) },
  };
}

// Mémoire par réseau, persistée (cf. poller.js).
const PERIMEE_MS = 24 * HOUR_MS; // plus aucun abonné depuis un jour → nouvel amorçage
const memoires = new Map(); // code → { memoire, result, at }
const sauvees = new Map();  // code → JSON

const codeDe = (params) => String((params && params.reseau) || '');

function loadRef(params, data) {
  const code = codeDe(params);
  // La base ne sert qu'au démarrage : ensuite la mémoire du processus fait foi.
  if (!PAR_CODE.has(code) || memoires.has(code) || !data || !Array.isArray(data.vues)) return;
  memoires.set(code, { memoire: data, result: null, at: Date.now() });
  sauvees.set(code, JSON.stringify(data));
}

function dumpRef(params) {
  const entry = memoires.get(codeDe(params));
  if (!entry) return undefined;
  const json = JSON.stringify(entry.memoire);
  if (json === sauvees.get(codeDe(params))) return undefined;
  sauvees.set(codeDe(params), json);
  return entry.memoire;
}

async function relever(code, now) {
  const reseau = PAR_CODE.get(code);
  if (!reseau) return { ok: true, result: inactive(null) }; // réseau retiré du catalogue
  const avant = memoires.get(code);
  try {
    const alertes = await fetchAlertes(reseau.flux);
    recordSuccess(`info-trafic-reseau::${code}`);
    const suite = avancer(reseau, avant && now - avant.at < PERIMEE_MS ? avant.memoire : null, retenir(alertes, now), now);
    memoires.set(code, { ...suite, at: now });
    return { ok: true, result: suite.result };
  } catch (err) {
    const r = recordFailure(`info-trafic-reseau::${code}`, defaultThreshold());
    console.warn(`[info-trafic-reseau] ${code} échec ${r.count}/${r.threshold} : ${err.message}`);
    return { ok: false, escalate: r.escalate, erreur: `${code} : ${err.message}`, result: avant ? avant.result : null };
  }
}

async function checkWithParams(paramsList) {
  const combos = Array.isArray(paramsList) ? paramsList : [];
  const now = Date.now();
  const codes = [...new Set(combos.map(codeDe))];
  const releves = new Map(await Promise.all(codes.map(async (c) => [c, await relever(c, now)])));
  // Un réseau en panne ne prive pas les autres : l'incident n'est levé que si TOUS le sont.
  const tous = [...releves.values()];
  if (tous.length && tous.every((r) => !r.ok && r.escalate)) {
    throw new Error(`info-trafic-reseau : aucun flux lisible — ${tous.map((r) => r.erreur).join(' ; ')}`);
  }
  // En panne sans état connu (juste après un démarrage) : la combinaison est omise,
  // le poller garde alors l'état enregistré.
  return combos
    .filter((params) => releves.get(codeDe(params)).result)
    .map((params) => ({ params, ...releves.get(codeDe(params)).result }));
}

module.exports = {
  id: 'info-trafic-reseau', paramsSchema, checkWithParams, loadRef, dumpRef,
  _importance: importance, _retenir: retenir, _avancer: avancer, RESEAUX, construire,
};
