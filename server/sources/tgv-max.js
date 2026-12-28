// Source PARAMÉTRÉE à trois réglages : place TGV Max (MAX JEUNE / MAX SENIOR) à 0 € sur un
// trajet et un jour choisis.
//
// Données : jeu « tgvmax » de SNCF Voyageurs (ODbL), lu dans l'archive quotidienne de
// Train Nomade (ODbL, SANS clé) : le robots.txt de SNCF Open Data ferme son API aux robots.
// Un relevé par jour, publié vers 8 h 30 : pour chaque train DIRECT des 30 prochains jours,
// reste-t-il au moins une place à 0 € ?
//
// ── POURQUOI UNE DATE ────────────────────────────────────────────────────────
// Mesuré sur 34 relevés (nov.-déc. 2026) : sans date, Paris-Lyon aurait alerté 27 jours
// sur 34. Trajet + jour est le plus petit réglage qui donne un vrai signal.
//
// ── DÉTECTION ────────────────────────────────────────────────────────────────
//   • active dès qu'il reste une place, y compris au premier relevé : l'abonné a choisi
//     ce jour, lui taire une place déjà libre serait un contresens.
//   • `since` = jour du relevé où un train ABSENT du relevé précédent est apparu. Il avance
//     donc de 24 h pile quand un autre train s'ouvre, ce qui déclenche une nouvelle alerte
//     (cf. EPISODE_THRESHOLD_MS du poller), et reste figé sinon.
//   • jour passé : inactive, sans aucun appel réseau.

const readline = require('readline');
const GARES = require('./lib/gares-tgv-max');
const { recordFailure, recordSuccess, defaultThreshold } = require('./lib/fail-threshold');

const fetchFn = (...args) => import('node-fetch').then(({ default: fetch }) => fetch(...args));

const BASE = 'https://api.trainnomade.fr/donnees/v1/tgvmax/';
const URL_RESERVATION = 'https://www.sncf-connect.com/';
const INDEX_TIMEOUT_MS = 12_000;
const RELEVE_TIMEOUT_MS = 60_000;       // 1,7 Mo compressés, 42 Mo une fois ouverts
const DAY_MS = 24 * 60 * 60 * 1000;
const RELEVE_PERIME_JOURS = 3;
const REESSAI_MS = 10 * 60 * 1000;      // entre deux lectures de l'index
const FENETRE_JOURS = 30;
const TRAINS_AFFICHES = 5;

const PAR_CODE = new Map(GARES.map(([value, label, sncf]) => [value, { label, sncf }]));
const CODE_PAR_NOM = new Map(GARES.map(([value, , sncf]) => [sncf, value]));

const valeurs = GARES.map(([value, label]) => ({ value, label }));
const paramsSchema = [
  { key: 'depart', label: 'Gare de départ', type: 'enum', searchable: true, values: valeurs, multiple: true, required: true, default: null },
  { key: 'arrivee', label: "Gare d'arrivée", type: 'enum', searchable: true, values: valeurs, multiple: true, required: true, default: null },
  // type 'string' + format 'date' : le site affiche un calendrier, un client qui ne connaît
  // pas `format` garde un champ texte valide.
  {
    key: 'date', label: 'Jour du voyage', type: 'string', format: 'date', placeholder: 'AAAA-MM-JJ',
    pattern: '^20[0-9]{2}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$',
    multiple: true, required: true, default: null,
  },
];

const jourParis = (ms) => new Date(ms).toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' });
const heureParis = (ms) => new Date(ms).toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' });
const jours = (de, a) => Math.round((Date.parse(a) - Date.parse(de)) / DAY_MS);
const jourLisible = (iso) => new Date(`${iso}T12:00:00Z`)
  .toLocaleDateString('fr-FR', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' });
const heureLisible = (h) => h.replace(/^0/, '').replace(':', 'h');

// ── Lecture du relevé ────────────────────────────────────────────────────────

// Lignes CSV (itérable, synchrone ou non) → { places, trajets, lignes }.
//   places  : 'depart|arrivee|AAAA-MM-JJ' → [{ dep, arr, num }] des trains avec place à 0 €
//   trajets : 'depart|arrivee' desservis en direct, avec ou sans place
async function lireReleve(source) {
  const places = new Map();
  const trajets = new Set();
  let col = null;
  let lignes = 0;
  for await (const ligne of source) {
    if (!ligne) continue;
    const c = ligne.split(',');
    if (!col) {
      col = Object.fromEntries(c.map((nom, i) => [nom.trim(), i]));
      const manque = ['date', 'train', 'axe', 'origine', 'destination', 'heure_depart', 'heure_arrivee', 'place_disponible'].filter((n) => !(n in col));
      if (manque.length) throw new Error(`relevé TGV Max : colonnes absentes (${manque.join(', ')})`);
      continue;
    }
    lignes += 1;
    if (c[col.axe] === 'AUTOCAR SNCF') continue;
    const depart = CODE_PAR_NOM.get(c[col.origine]);
    const arrivee = CODE_PAR_NOM.get(c[col.destination]);
    if (!depart || !arrivee) continue;
    trajets.add(`${depart}|${arrivee}`);
    if (c[col.place_disponible] !== 'oui') continue;
    const cle = `${depart}|${arrivee}|${c[col.date]}`;
    if (!places.has(cle)) places.set(cle, []);
    // Un même train dessert deux gares d'une ville (Lyon Part-Dieu puis Perrache) : compté une fois.
    const trains = places.get(cle);
    const train = { dep: c[col.heure_depart], arr: c[col.heure_arrivee], num: c[col.train] };
    const deja = trains.findIndex((t) => t.num === train.num);
    if (deja < 0) trains.push(train);
    else if (train.arr < trains[deja].arr) trains[deja] = train;
  }
  for (const trains of places.values()) trains.sort((a, b) => a.dep.localeCompare(b.dep));
  return { places, trajets, lignes };
}

let releve = null;      // { date, places, trajets } du dernier relevé lu
let indexLuA = 0;
let enCours = null;     // une seule lecture à la fois (poller et abonnements)

async function telecharger(url, timeout) {
  const res = await fetchFn(url, {
    headers: { 'User-Agent': 'LaBonneAlerte/1.0 (+https://labonnealerte.fr)' },
    redirect: 'error',
    signal: AbortSignal.timeout(timeout),
  });
  if (!res.ok) throw new Error(`relevé TGV Max : HTTP ${res.status}`);
  return res;
}

async function actualiser(now) {
  const index = await (await telecharger(`${BASE}index.json`, INDEX_TIMEOUT_MS)).json();
  const fichiers = Array.isArray(index.fichiers) ? index.fichiers : [];
  const dernier = fichiers.filter((f) => /^\d{4}-\d{2}-\d{2}$/.test(f.date)).sort((a, b) => a.date.localeCompare(b.date)).pop();
  if (!dernier) throw new Error('relevé TGV Max : index vide');
  if (!releve || releve.date !== dernier.date) {
    const res = await telecharger(`${BASE}${dernier.date}.csv`, RELEVE_TIMEOUT_MS);
    const lu = await lireReleve(readline.createInterface({ input: res.body, crlfDelay: Infinity }));
    // Fichier tronqué : des places manqueraient et des alertes se fermeraient à tort.
    if (!lu.places.size || lu.lignes < dernier.lignes) throw new Error(`relevé TGV Max : ${lu.lignes} lignes sur ${dernier.lignes}`);
    releve = { date: dernier.date, places: lu.places, trajets: lu.trajets };
  }
  indexLuA = now;
}

async function dernierReleve(now) {
  const aJour = releve && (releve.date === jourParis(now) || now - indexLuA < REESSAI_MS);
  if (!aJour) {
    if (!enCours) enCours = actualiser(now).finally(() => { enCours = null; });
    await enCours;
  }
  if (jours(releve.date, jourParis(now)) >= RELEVE_PERIME_JOURS) throw new Error(`relevé TGV Max : aucun relevé depuis le ${releve.date}`);
  return releve;
}

// ── État d'une combinaison ───────────────────────────────────────────────────

const inactive = () => ({ state: 'inactive', since: null, until: null, message: null, url: URL_RESERVATION });

function construire(params, trains, dateReleve) {
  const liste = trains.slice(0, TRAINS_AFFICHES).map((t) => `${heureLisible(t.dep)} (arrivée ${heureLisible(t.arr)})`).join(', ');
  const reste = trains.length - TRAINS_AFFICHES;
  const s = trains.length > 1 ? 's' : '';
  const court = (code) => PAR_CODE.get(code).label.replace(/ \(.*\)$/, '');
  return `🎫 ${trains.length} train${s} avec place à 0 € de ${court(params.depart)} à ${court(params.arrivee)} `
    + `le ${jourLisible(params.date)} : ${liste}${reste > 0 ? ` et ${reste} autre${reste > 1 ? 's' : ''}` : ''}. `
    + `Relevé du matin du ${jourLisible(dateReleve)}, les places partent vite. Source : SNCF Voyageurs via Train Nomade.`;
}

// Étape PURE : mémoire + relevé → { memoire, result }.
//   memoire : { releve, trains:[heure de départ], since } | null
function avancer(params, memoire, rel, now) {
  const tous = rel.places.get(`${params.depart}|${params.arrivee}|${params.date}`) || [];
  if (!tous.length) return { memoire: { releve: rel.date, trains: [], since: null }, result: inactive() };

  let suite = memoire;
  if (!memoire || memoire.releve !== rel.date) {
    const avant = memoire ? memoire.trains : [];
    const nouveau = tous.some((t) => !avant.includes(t.dep));
    const since = nouveau || !memoire.since ? `${rel.date}T06:00:00.000Z` : memoire.since;
    suite = { releve: rel.date, trains: tous.map((t) => t.dep), since };
  }
  // Le jour même, un train parti n'est plus une place à prendre.
  const restants = params.date === jourParis(now) ? tous.filter((t) => t.dep > heureParis(now)) : tous;
  if (!restants.length) return { memoire: suite, result: inactive() };
  return {
    memoire: suite,
    result: { state: 'active', since: new Date(suite.since), until: null, message: construire(params, restants, rel.date), url: URL_RESERVATION },
  };
}

// ── Mémoire persistée (cf. poller.js) ────────────────────────────────────────
const memoires = new Map(); // clé → mémoire
const sauvees = new Map();  // clé → JSON
const cleDe = (p) => `${p.depart}|${p.arrivee}|${p.date}`;

function loadRef(params, data) {
  const cle = cleDe(params);
  if (memoires.has(cle) || !data || !Array.isArray(data.trains)) return;
  memoires.set(cle, data);
  sauvees.set(cle, JSON.stringify(data));
}

function dumpRef(params) {
  const cle = cleDe(params);
  const memoire = memoires.get(cle);
  if (!memoire) return undefined;
  const json = JSON.stringify(memoire);
  if (json === sauvees.get(cle)) return undefined;
  sauvees.set(cle, json);
  return memoire;
}

async function checkWithParams(paramsList) {
  const now = Date.now();
  const combos = Array.isArray(paramsList) ? paramsList : [];
  const lisible = (p) => p.date >= jourParis(now) && PAR_CODE.has(p.depart) && PAR_CODE.has(p.arrivee);
  // Voyage passé (ou gare retirée de la liste) : fermé, sans dépendre du relevé.
  const clos = combos.filter((p) => !lisible(p)).map((params) => ({ params, ...inactive() }));
  const aSuivre = combos.filter(lisible);
  for (const p of combos) if (!lisible(p)) { memoires.delete(cleDe(p)); sauvees.delete(cleDe(p)); }
  if (!aSuivre.length) return clos;

  let rel;
  try {
    rel = await dernierReleve(now);
    recordSuccess('tgv-max');
  } catch (err) {
    const r = recordFailure('tgv-max', defaultThreshold());
    console.warn(`[tgv-max] échec ${r.count}/${r.threshold} : ${err.message}`);
    if (r.escalate) throw err;
    return clos; // combinaisons omises : le poller garde leur état enregistré
  }
  return clos.concat(aSuivre.map((params) => {
    const suite = avancer(params, memoires.get(cleDe(params)) || null, rel, now);
    memoires.set(cleDe(params), suite.memoire);
    return { params, ...suite.result };
  }));
}

// Refus à l'abonnement (cf. params-refus.js) : évite une alerte qui ne pourrait jamais
// sonner. null = accepté. Relevé injoignable : on accepte.
async function refuser(params, now = Date.now()) {
  if (params.depart === params.arrivee) return 'Choisissez deux gares différentes.';
  const aujourdhui = jourParis(now);
  if (params.date < aujourdhui) return 'Ce jour est déjà passé.';
  // Au-delà de la fenêtre publiée, un train saisonnier n'est pas encore connu.
  if (jours(aujourdhui, params.date) > FENETRE_JOURS) return null;
  let rel;
  try { rel = await dernierReleve(now); } catch { return null; }
  if (rel.trajets.has(`${params.depart}|${params.arrivee}`)) return null;
  return 'Aucun train direct TGV Max entre ces deux gares.';
}

module.exports = {
  id: 'tgv-max', paramsSchema, checkWithParams, loadRef, dumpRef, refuser,
  _lireReleve: lireReleve, _avancer: avancer,
};
