// Source interne : grandes soldes saisonnières Steam (printemps, été, automne, hiver).
//
// API publique officielle (sans clé) : ISteamNews/GetNewsForApp sur l'appid 593110
// (le blog « Steam »). Valve y publie un billet au lancement de chaque solde
// saisonnière, en anglais, avec le plus souvent la date de fin dans le texte.
//
// HISTORIQUE (24/12/2026) : la version précédente cherchait « Soldes » dans les
// spotlights numérotés de store/api/featuredcategories. Steam ne renvoie plus
// ces blocs (il ne reste que specials, top_sellers, new_releases...) : l'API
// répondait 200, la source restait « inactive » sans aucune erreur, et les soldes
// d'automne (1er octobre 2026) comme celles d'hiver (17 décembre 2026) ont été
// manquées. D'où la règle ci-dessous : une réponse sans aucun billet est une
// ERREUR, jamais un « inactive » silencieux.

const fetchFn = (...args) => import('node-fetch').then(({ default: fetch }) => fetch(...args));

const API_URL = 'https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/'
  + '?appid=593110&count=30&maxlength=600&feeds=steam_community_blog';
const PUBLIC_URL = 'https://store.steampowered.com';
const TIMEOUT_MS = 10_000;
const DAY_MS = 86_400_000;

// Durée de repli (jours) quand le billet ne donne pas de date de fin.
const SEASONS = {
  spring: { label: 'Soldes de printemps Steam', days: 7 },
  summer: { label: "Soldes d'été Steam", days: 14 },
  autumn: { label: "Soldes d'automne Steam", days: 7 },
  winter: { label: "Soldes d'hiver Steam", days: 14 },
};
const MAX_DAYS = 21; // au-delà, la date lue n'est pas celle de la fin des soldes

const TITLE_RE = /\b(spring|summer|autumn|winter)\s+sale\b/i;
// Billets d'annonce avant l'heure, de rappel, ou sur un sous-ensemble des soldes.
const NOT_LAUNCH_RE = /\b(coming|away|almost|soon|last chance|during|save on)\b/i;

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july',
  'august', 'september', 'october', 'november', 'december'];
const DATE = `(${MONTHS.join('|')})\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`;
const END_RE = new RegExp(`\\b(?:through|until|till|to)\\s+${DATE}`, 'i');
const RANGE_RE = new RegExp(`${DATE}[^.!?]{0,40}?(?:through|until|till|to|-|–)\\s*${DATE}`, 'i');

// Les soldes commencent et finissent à 10 h, heure du Pacifique. L'année se
// déduit de la date du billet (soldes d'hiver à cheval sur deux années).
function pacificTenAm(monthName, day, postDate) {
  const m = MONTHS.indexOf(monthName.toLowerCase());
  const hourUtc = (m >= 10 || m <= 1) ? 18 : 17; // PST de novembre à février, sinon PDT
  let d = new Date(Date.UTC(postDate.getUTCFullYear(), m, Number(day), hourUtc));
  if (d.getTime() < postDate.getTime() - 180 * DAY_MS) {
    d = new Date(Date.UTC(postDate.getUTCFullYear() + 1, m, Number(day), hourUtc));
  }
  return d;
}

// Billet → { season, since, until } s'il annonce un LANCEMENT, sinon null.
function parseLaunch(item) {
  const title = String((item && item.title) || '');
  const match = title.match(TITLE_RE);
  if (!match || NOT_LAUNCH_RE.test(title)) return null;
  const since = new Date(Number(item.date) * 1000);
  if (Number.isNaN(since.getTime())) return null;

  const season = match[1].toLowerCase();
  const text = String(item.contents || '');
  // « du 22 décembre au 5 janvier » alors qu'on est le 15 : pas encore lancé.
  const range = text.match(RANGE_RE);
  if (range && pacificTenAm(range[1], range[2], since) - since > DAY_MS) return null;

  let until = new Date(since.getTime() + SEASONS[season].days * DAY_MS);
  const end = text.match(END_RE);
  if (end) {
    const parsed = pacificTenAm(end[1], end[2], since);
    const span = parsed - since;
    if (span > 0 && span <= MAX_DAYS * DAY_MS) until = parsed;
  }
  return { season, since, until };
}

// Solde en cours à l'instant `now`, ou null. Plusieurs billets pour une même
// solde : on garde le plus ancien, pour que `since` ne bouge pas (sinon le
// poller y verrait un nouvel épisode et notifierait deux fois).
function currentSale(items, now = new Date()) {
  return items
    .map(parseLaunch)
    .filter((s) => s && s.since <= now && now < s.until)
    .sort((a, b) => a.since - b.since)[0] || null;
}

async function check() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let payload;
  try {
    const res = await fetchFn(API_URL, { headers: { Accept: 'application/json' }, signal: controller.signal });
    if (!res.ok) throw new Error(`réponse HTTP ${res.status} ${res.statusText}`);
    payload = await res.json();
  } catch (err) {
    if (err.name === 'AbortError') throw new Error(`Timeout API Steam (>${TIMEOUT_MS} ms)`);
    throw new Error(`Appel API Steam échoué : ${err.message}`);
  } finally {
    clearTimeout(timer);
  }

  const items = payload && payload.appnews && payload.appnews.newsitems;
  if (!Array.isArray(items) || items.length === 0) {
    throw new Error('Structure Steam inattendue : aucun billet');
  }

  const sale = currentSale(items);
  if (!sale) {
    return { state: 'inactive', since: null, until: null, message: null, url: PUBLIC_URL };
  }
  return {
    state: 'active',
    since: sale.since,
    until: sale.until,
    message: `🎮 ${SEASONS[sale.season].label} en cours — des milliers de jeux en promo`,
    url: PUBLIC_URL,
  };
}

module.exports = { id: 'soldes-steam', check, parseLaunch, currentSale };
