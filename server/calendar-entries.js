// CANAL AGENDA — quelles alertes deviennent quels événements. Deux lecteurs : le flux
// iCal (routes/calendar.js) et la connexion Google (google-calendar.js). Une seule vérité.
//
// Trois natures d'événement :
//   'date'    : l'alerte ANNONCE une date (Noël, soldes, vacances, passage de l'ISS…).
//               L'événement est posé sur cette date, pas sur le jour de l'annonce.
//   'period'  : la source connaît un début et une fin (vigilance, jeu offert…).
//   'instant' : aucune date exploitable (retour en stock, nouvelle version, séisme…).
//               L'événement est posé au moment du déclenchement, 30 minutes.
//
// Dates : convention du dépôt (TZ=Europe/Paris, cf. sources/lib/format-fr.js). Une journée
// entière va de minuit à minuit, fin EXCLUE, comme dans iCal et chez Google.
'use strict';
const crypto = require('crypto');
const { alertInfo } = require('./alert-info');

const DAY_MS = 24 * 3600 * 1000;
const INSTANT_MS = 30 * 60 * 1000;
const MAX_PERIOD_MS = 31 * DAY_MS;    // au-delà, un bandeau noierait l'agenda
const MAX_PAST_SINCE_MS = 2 * DAY_MS; // un `since` plus ancien ne dit plus « quand »
const HORIZON_DAYS = 365;
const KEEP_DAYS = 180;
const MAX_ENTRIES = 1000;

// Sources dont `until` n'est PAS une fin réelle mais la durée d'affichage de la carte
// (constantes ACTIVE_MS / freshDays) : un séisme n'a pas duré 24 h. Traitées en 'instant'.
const DISPLAY_UNTIL = new Set([
  'bitcoin-mouvement', 'carburant', 'carburant-seuils', 'node-lts', 'maj-navigateurs',
  'seismes-france', 'seismes-departement', 'taux-de-change',
  'indice-reference-loyers', 'inflation-insee', 'chomage-stats', 'ipc-alimentaire', 'prix-logements-anciens',
]);

const sha1 = (s) => crypto.createHash('sha1').update(s).digest('hex');
const paramsKey = (p) => (p ? JSON.stringify(p) : '');
const isDate = (d) => d instanceof Date && !Number.isNaN(d.getTime());
const toDate = (v) => { if (v == null) return null; const d = v instanceof Date ? v : new Date(v); return isDate(d) ? d : null; };
const midnight = (d, plus = 0) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + plus);
const isMidnight = (d) => d.getTime() === midnight(d).getTime();
const isEndOfDay = (d) => d.getHours() === 23 && d.getMinutes() === 59;
const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

// Début + fin éventuelle → { starts_at, ends_at (exclue), all_day }.
function normalizeSpan(start, end) {
  const allDay = isMidnight(start) && (!end || isMidnight(end) || isEndOfDay(end));
  if (allDay) {
    let e = end && isEndOfDay(end) ? midnight(end, 1) : end;
    if (!e || e <= start) e = midnight(start, 1);
    return { starts_at: start, ends_at: e, all_day: true };
  }
  return { starts_at: start, ends_at: end && end > start ? end : new Date(start.getTime() + INSTANT_MS), all_day: false };
}

// Les messages sont écrits pour le jour de l'envoi (« Demain : Noël »). Posés sur la
// date elle-même, ces repères seraient faux : on les retire.
const RELATIVE_RE = /^([^\p{L}\p{N}]*)(?:Demain|Aujourd['’]hui|Ce soir|Bientôt|En ce moment|Cette année|Dans \d+ jours?)(?:\s*[:,]\s*|\s+)(.+)$/su;
function timelessMessage(message) {
  const text = String(message || '').trim();
  const m = RELATIVE_RE.exec(text);
  return m ? m[1] + m[2].charAt(0).toUpperCase() + m[2].slice(1) : text;
}

// Titre court tiré du message : première proposition, 90 caractères au plus.
function shortTitle(message) {
  const t = message.split(/ — |\. /)[0].replace(/\s+/g, ' ').replace(/\.$/, '').trim();
  return t.length > 90 ? t.slice(0, 89).trimEnd() + '…' : t;
}

function datedEntry({ sourceId, params, name, message, url, start, end, rank = 0 }) {
  const text = timelessMessage(message);
  return Object.assign({
    uid: sha1(['date', sourceId, paramsKey(params), dayKey(start), rank].join('|')),
    source_id: sourceId, params: params || null, kind: 'date',
    title: shortTitle(text) || name, description: text || null, url: url || null,
  }, normalizeSpan(start, end));
}

// Alerte déclenchée → événement.
//   info    : { name, message, url, statusUrl } (celui de l'email et du push)
//   ref     : { sourceId, params, key?, episode: { since, until, event:{start,end} } }
function entryFromAlert(info, ref, now = new Date()) {
  const sourceId = ref.sourceId || null;
  const params = ref.params || null;
  const ep = ref.episode || {};
  const url = info.url || info.statusUrl || null;

  const start = ep.event ? toDate(ep.event.start) : null;
  if (start) {
    const entry = datedEntry({ sourceId, params, name: info.name, message: info.message, url, start, end: toDate(ep.event.end) });
    // Événement municipal : le titre est celui saisi par la mairie, l'identité son numéro.
    if (ref.key) { entry.uid = sha1(ref.key); entry.title = info.name; }
    return entry;
  }

  const since = toDate(ep.since);
  const until = DISPLAY_UNTIL.has(sourceId) ? null : toDate(ep.until);
  const base = {
    uid: sha1(ref.key || ['alert', sourceId, paramsKey(params), now.toISOString()].join('|')),
    source_id: sourceId, params, title: info.name, description: info.message || null, url, all_day: false,
  };
  const from = since || now;
  if (until && until > now && until > from && until - from <= MAX_PERIOD_MS) {
    return Object.assign(base, { kind: 'period', starts_at: from, ends_at: until });
  }
  const at = since && since <= now && now - since <= MAX_PAST_SINCE_MS ? since : now;
  return Object.assign(base, { kind: 'instant', starts_at: at, ends_at: new Date(at.getTime() + INSTANT_MS) });
}

/* ── Écriture (chemin de notification) ─────────────────────────────────────── */

// Les abonnés concernés dont Google est connecté seront resynchronisés sous 2 minutes.
async function markGoogleDirty(pool, ids) {
  if (!ids.length) return;
  await pool.query("UPDATE calendar_google SET dirty = true WHERE subscriber_id = ANY($1::int[]) AND status = 'active'", [ids]);
}

async function recordAlert(pool, subscriberIds, info, ref, now = new Date()) {
  if (!subscriberIds.length) return 0;
  const e = entryFromAlert(info, ref, now);
  const r = await pool.query(
    `INSERT INTO calendar_entries (subscriber_id, uid, source_id, params, kind, title, description, url, starts_at, ends_at, all_day)
     SELECT id, $2, $3, $4::jsonb, $5, $6, $7, $8, $9, $10, $11 FROM unnest($1::int[]) AS id
     ON CONFLICT (subscriber_id, uid) DO UPDATE
       SET title = EXCLUDED.title, description = EXCLUDED.description, url = EXCLUDED.url,
           starts_at = EXCLUDED.starts_at, ends_at = EXCLUDED.ends_at, all_day = EXCLUDED.all_day, updated_at = NOW()`,
    [subscriberIds, e.uid, e.source_id, e.params ? JSON.stringify(e.params) : null, e.kind, e.title,
      e.description, e.url, e.starts_at, e.ends_at, e.all_day]);
  await markGoogleDirty(pool, subscriberIds);
  return r.rowCount;
}

// Une période déjà inscrite suit la source : fin prolongée ou avancée tant que l'alerte
// est active, coupée à maintenant quand elle s'arrête, retirée si elle n'avait pas commencé.
async function syncEpisode(pool, sourceId, params, result) {
  if (DISPLAY_UNTIL.has(sourceId) || (result && result.event)) return;
  const until = result ? toDate(result.until) : null;
  if (result && !until) return;
  const where = "kind = 'period' AND source_id = $1 AND params IS NOT DISTINCT FROM $2::jsonb AND ends_at > NOW()";
  const args = [sourceId, params ? JSON.stringify(params) : null];
  try {
    const ids = [];
    if (until) {
      const r = await pool.query(
        `UPDATE calendar_entries SET ends_at = $3, updated_at = NOW()
          WHERE ${where} AND ends_at <> $3 AND starts_at < $3 RETURNING subscriber_id`, [...args, until]);
      ids.push(...r.rows);
    } else {
      const d = await pool.query(`DELETE FROM calendar_entries WHERE ${where} AND starts_at > NOW() RETURNING subscriber_id`, args);
      const u = await pool.query(`UPDATE calendar_entries SET ends_at = NOW(), updated_at = NOW() WHERE ${where} RETURNING subscriber_id`, args);
      ids.push(...d.rows, ...u.rows);
    }
    await markGoogleDirty(pool, ids.map((x) => x.subscriber_id));
  } catch (err) {
    if (err.code !== '42P01') console.error(`[agenda] ${sourceId} : mise à jour de la période :`, err.message); // 42P01 = migration pas encore passée
  }
}

/* ── Rattrapage : alertes DÉJÀ en cours quand l'abonné active l'agenda ─────────── */

// Dernier résultat actif de chaque source (et combinaison), tenu par le poller. En mémoire :
// une seule instance, et le premier cycle après un démarrage le remplit. `event` n'est pas
// en base, d'où ce choix plutôt qu'une lecture de source_states.
const current = new Map();
const currentKey = (sourceId, params) => sourceId + '|' + (params ? JSON.stringify(Object.entries(params).sort()) : '');
function noteCurrent(sourceId, params, result) {
  if (result) current.set(currentKey(sourceId, params), result);
  else current.delete(currentKey(sourceId, params));
}

// Inscrit les alertes suivies, en cours et datées qui manquent à l'agenda de l'abonné.
// Les 'instant' sont laissés de côté : leur moment est passé.
async function catchUpNow(pool, subscriberId, now = new Date()) {
  if (!current.size) return 0;
  const { rows } = await pool.query(
    `SELECT sub.source_id, sub.params, s.name, s.params_schema FROM subscriptions sub JOIN sources s ON s.id = sub.source_id
      WHERE sub.subscriber_id = $1 AND sub.muted = false AND s.enabled = true`, [subscriberId]);
  let added = 0;
  for (const r of rows) {
    const result = current.get(currentKey(r.source_id, r.params));
    if (!result) continue;
    const e = entryFromAlert(alertInfo(r.source_id, r, r.params, result), { sourceId: r.source_id, params: r.params, episode: result }, now);
    if (e.kind === 'instant' || e.ends_at <= now) continue;
    // Identité stable : deux lectures simultanées n'inscrivent qu'un événement.
    if (e.kind === 'period') e.uid = sha1(['current', currentKey(r.source_id, r.params), e.starts_at.toISOString()].join('|'));
    const ins = await pool.query(
      `INSERT INTO calendar_entries (subscriber_id, uid, source_id, params, kind, title, description, url, starts_at, ends_at, all_day)
       SELECT $1::int, $2, $3::varchar, $4::jsonb, $5, $6, $7, $8, $9::timestamptz, $10::timestamptz, $11::boolean
        WHERE NOT EXISTS (SELECT 1 FROM calendar_entries WHERE subscriber_id = $1::int AND source_id = $3::varchar
                             AND params IS NOT DISTINCT FROM $4::jsonb AND (ends_at > $12::timestamptz OR created_at >= $13::timestamptz))
       ON CONFLICT (subscriber_id, uid) DO NOTHING`,
      [subscriberId, e.uid, e.source_id, e.params ? JSON.stringify(e.params) : null, e.kind, e.title,
        e.description, e.url, e.starts_at, e.ends_at, e.all_day, now, toDate(result.since)]);
    added += ins.rowCount;
  }
  return added;
}

// Une panne du rattrapage ne prive pas l'abonné du reste de son agenda.
async function catchUp(pool, subscriberId, now) {
  try { return await catchUpNow(pool, subscriberId, now); }
  catch (err) { console.error(`[agenda] rattrapage, abonné #${subscriberId} :`, err.message); return 0; }
}

async function purgeOld(pool) {
  await pool.query(`DELETE FROM calendar_entries WHERE ends_at < NOW() - INTERVAL '${KEEP_DAYS} days'`);
  await pool.query(`DELETE FROM calendar_google_events WHERE starts_at < NOW() - INTERVAL '${KEEP_DAYS * 2} days'`);
}

/* ── Lecture (flux et Google) ──────────────────────────────────────────────── */

// Dates à venir (un an) d'une source calculée, sans attendre sa fenêtre d'annonce.
function upcomingEntries(mod, name, now) {
  const perDay = new Map();
  return mod.upcoming(now, HORIZON_DAYS).map((ev) => {
    const day = dayKey(ev.start);
    const rank = perDay.get(day) || 0; // deux événements le même jour : identités distinctes
    perDay.set(day, rank + 1);
    return datedEntry({ sourceId: mod.id, params: null, name, message: ev.message, url: ev.url, start: ev.start, end: ev.end, rank });
  });
}

function taskEntry(t) {
  const start = t.next_due; // DATE → minuit local (pg)
  return Object.assign({
    uid: sha1(`task|${t.id}|${dayKey(start)}`), source_id: t.source_id, params: null, kind: 'date',
    title: `⏰ ${t.label}`, description: 'Échéance suivie sur LaBonneAlerte.', url: null,
  }, normalizeSpan(start, null));
}

// Tous les événements d'un abonné, triés. sub : { id, calendar_scope }.
async function buildEntries(pool, sub, now = new Date(), calendarSources) {
  const mods = calendarSources || require('./sources/lib/calendar-sources').CALENDAR_SOURCES;
  const [stored, subs, tasks] = await Promise.all([
    pool.query(
      `SELECT uid, source_id, params, kind, title, description, url, starts_at, ends_at, all_day
         FROM calendar_entries WHERE subscriber_id = $1 AND ends_at > NOW() - INTERVAL '${KEEP_DAYS} days'`, [sub.id]),
    pool.query(
      `SELECT sub.source_id, sub.params, s.name FROM subscriptions sub JOIN sources s ON s.id = sub.source_id
        WHERE sub.subscriber_id = $1 AND sub.muted = false AND s.enabled = true`, [sub.id]),
    pool.query(
      `SELECT ut.id, ut.label, ut.next_due, s.id AS source_id
         FROM user_tasks ut
         JOIN sources s ON s.type = 'user-task' AND s.enabled = true
         LEFT JOIN subscriptions sub ON sub.source_id = s.id AND sub.subscriber_id = ut.subscriber_id
        WHERE ut.subscriber_id = $1 AND ut.active = true AND ut.tracking_mode = 'time'
          AND ut.next_due IS NOT NULL AND COALESCE(sub.muted, false) = false`, [sub.id]),
  ]);

  const followed = new Map(subs.rows.map((r) => [r.source_id + '|' + paramsKey(r.params), r.name]));
  const byUid = new Map();
  for (const mod of mods) {
    const name = followed.get(mod.id + '|');
    if (name === undefined) continue;
    try { for (const e of upcomingEntries(mod, name, now)) byUid.set(e.uid, e); }
    catch (err) { console.error(`[agenda] ${mod.id} : dates à venir illisibles :`, err.message); }
  }
  for (const t of tasks.rows) { const e = taskEntry(t); byUid.set(e.uid, e); }
  for (const e of stored.rows) {
    // Une date future ne survit pas au désabonnement ni à la mise en pause.
    if (e.source_id && e.starts_at > now && !followed.has(e.source_id + '|' + paramsKey(e.params))) continue;
    byUid.set(e.uid, e);
  }

  let list = [...byUid.values()];
  if (sub.calendar_scope === 'dated') list = list.filter((e) => e.kind !== 'instant');
  list.sort((a, b) => a.starts_at - b.starts_at || (a.uid < b.uid ? -1 : 1));
  return list.slice(-MAX_ENTRIES);
}

module.exports = {
  normalizeSpan, timelessMessage, shortTitle, entryFromAlert, recordAlert, syncEpisode, purgeOld,
  noteCurrent, catchUp, buildEntries, dayKey, sha1, DISPLAY_UNTIL,
};
