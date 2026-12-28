// Lecture des ALERTES d'un flux GTFS-RT (« service alerts »), le format binaire
// (protobuf) des réseaux de transport. Décodeur minimal, sans dépendance : on ne lit
// que les champs utiles aux alertes.
//
// Spécification : https://gtfs.org/documentation/realtime/reference/
//   FeedMessage { header=1, entity=2 } · FeedEntity { id=1, alert=5 }
//   Alert { active_period=1, cause=6, effect=7, url=8, header_text=10, description_text=11 }

const fetchFn = (...args) => import('node-fetch').then(({ default: fetch }) => fetch(...args));

const TIMEOUT_MS = 12_000;
const MAX_BYTES = 8 * 1024 * 1024; // certains flux mêlent alertes et positions des véhicules

const CAUSE_GREVE = 4;    // STRIKE
const EFFET_AUCUN_SERVICE = 1; // NO_SERVICE

function varint(buf, start) {
  let value = 0n;
  let shift = 0n;
  let pos = start;
  for (;;) {
    if (pos >= buf.length || shift > 63n) throw new Error('GTFS-RT illisible (entier tronqué)');
    const byte = buf[pos];
    pos += 1;
    value |= BigInt(byte & 0x7f) << shift;
    if (byte < 0x80) return [value, pos];
    shift += 7n;
  }
}

// Message protobuf → Map(numéro de champ → valeurs : BigInt ou Buffer).
function fields(buf) {
  const out = new Map();
  let pos = 0;
  while (pos < buf.length) {
    let key;
    [key, pos] = varint(buf, pos);
    const wire = Number(key & 7n);
    let value;
    if (wire === 0) {
      [value, pos] = varint(buf, pos);
    } else {
      let len = wire === 1 ? 8 : 4;
      if (wire === 2) { [len, pos] = varint(buf, pos); len = Number(len); }
      else if (wire !== 1 && wire !== 5) throw new Error(`GTFS-RT illisible (type ${wire})`);
      if (pos + len > buf.length) throw new Error('GTFS-RT illisible (champ tronqué)');
      value = buf.subarray(pos, pos + len);
      pos += len;
    }
    const num = Number(key >> 3n);
    if (!out.has(num)) out.set(num, []);
    out.get(num).push(value);
  }
  return out;
}

const all = (msg, num) => msg.get(num) || [];
const text = (msg, num) => (Buffer.isBuffer(all(msg, num)[0]) ? all(msg, num)[0].toString('utf8') : '');
const int = (msg, num) => (typeof all(msg, num)[0] === 'bigint' ? Number(all(msg, num)[0]) : null);

// TranslatedString → version française, sinon la première.
function translated(msg, num) {
  const buf = all(msg, num)[0];
  if (!Buffer.isBuffer(buf)) return '';
  const list = all(fields(buf), 1).map(fields);
  const fr = list.find((t) => /^fr/i.test(text(t, 2))) || list[0];
  return fr ? text(fr, 1) : '';
}

const ENTITES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
function plainText(html) {
  return String(html || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(?:#(\d+)|([a-z]+));/gi, (m, dec, nom) =>
      (dec ? String.fromCodePoint(Math.min(Number(dec), 0x10ffff)) : (ENTITES[nom.toLowerCase()] || m)))
    .replace(/\s+/g, ' ')
    .trim();
}

// Buffer → [{ id, debut, fin, cause, effet, titre, texte, url }] (dates en ms ou null).
// Lève si le contenu n'est pas un FeedMessage : une page d'erreur ne doit jamais
// passer pour « aucune alerte ».
function parseAlertes(buf) {
  if (!buf || buf.length === 0) throw new Error('GTFS-RT vide');
  const feed = fields(buf);
  const header = all(feed, 1)[0];
  if (!Buffer.isBuffer(header) || !/^\d+\.\d+$/.test(text(fields(header), 1))) {
    throw new Error('GTFS-RT illisible (en-tête absent)');
  }
  const out = [];
  for (const raw of all(feed, 2)) {
    const entity = fields(raw);
    const alertBuf = all(entity, 5)[0];
    if (!Buffer.isBuffer(alertBuf)) continue;
    const alert = fields(alertBuf);
    const periodes = all(alert, 1).map(fields).map((p) => [int(p, 1), int(p, 2)]);
    const debuts = periodes.map((p) => p[0]).filter(Boolean);
    const fins = periodes.map((p) => p[1]);
    out.push({
      id: text(entity, 1),
      debut: debuts.length ? Math.min(...debuts) * 1000 : null,
      fin: fins.length && fins.every(Boolean) ? Math.max(...fins) * 1000 : null,
      cause: int(alert, 6),
      effet: int(alert, 7),
      titre: plainText(translated(alert, 10)),
      texte: plainText(translated(alert, 11)),
      url: translated(alert, 8).trim(),
    });
  }
  return out;
}

async function fetchAlertes(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetchFn(url, { signal: controller.signal, size: MAX_BYTES });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return parseAlertes(Buffer.from(await res.arrayBuffer()));
  } catch (err) {
    if (err.name === 'AbortError') throw new Error(`délai dépassé (${TIMEOUT_MS} ms)`);
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { fetchAlertes, parseAlertes, plainText, CAUSE_GREVE, EFFET_AUCUN_SERVICE };
