// CANAL AGENDA — connexion directe à Google Agenda. Google n'actualise un agenda ajouté
// par lien que toutes les 8 à 24 h : trop lent pour une promo. Ici, l'alerte est écrite
// dans un agenda « LaBonneAlerte » du compte Google de l'abonné sous 2 minutes.
//
// Droit demandé : calendar.app.created, qui ne donne accès QU'AUX agendas créés par
// LaBonneAlerte, jamais aux autres agendas de l'abonné.
// INERTE tant que GOOGLE_CALENDAR_ENABLED != 'true' (réglages à faire d'abord dans la
// console Google, cf. docs/canal-agenda.md).
'use strict';
const crypto = require('crypto');
const { pool } = require('./db');
const { buildEntries, catchUp, dayKey, sha1 } = require('./calendar-entries');
const { describe } = require('./ics');

const SCOPE = 'https://www.googleapis.com/auth/calendar.app.created';
const API = 'https://www.googleapis.com/calendar/v3';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const BASE_URL = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/+$/, '');
const REDIRECT_URI = `${BASE_URL}/auth/google-agenda/callback`;
const CLIENT_ID = (process.env.GOOGLE_CLIENT_ID || '').trim();
const CLIENT_SECRET = (process.env.GOOGLE_CLIENT_SECRET || '').trim();
const MAX_OPS = 200; // écritures par abonné et par passage ; le reste suit au suivant

const isEnabled = () => process.env.GOOGLE_CALENDAR_ENABLED === 'true' && !!CLIENT_ID && !!CLIENT_SECRET;

/* ── Jeton de rafraîchissement : chiffré au repos, lié à l'abonné (AAD) ───────── */
const KEY = Buffer.from(crypto.hkdfSync('sha256', (process.env.TOKEN_HASH_SECRET || '').trim(), '', 'lba-google-agenda', 32));
function encrypt(text, subscriberId) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', KEY, iv).setAAD(Buffer.from(String(subscriberId)));
  const body = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return 'g1:' + Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
}
function decrypt(stored, subscriberId) {
  const b = Buffer.from(String(stored).slice(3), 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', KEY, b.subarray(0, 12)).setAAD(Buffer.from(String(subscriberId)));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
}

/* ── Appels HTTP ─────────────────────────────────────────────────────────────── */
class GoogleError extends Error {
  constructor(status, reason) { super(`Google ${status}${reason ? ' ' + reason : ''}`); this.status = status; this.reason = reason; }
}
async function readError(res) {
  const b = await res.json().catch(() => ({}));
  if (typeof b.error === 'string') return b.error; // endpoint OAuth
  const first = b.error && Array.isArray(b.error.errors) && b.error.errors[0];
  return (first && first.reason) || '';
}
async function tokenRequest(fields) {
  const res = await fetch(TOKEN_URL, {
    method: 'POST', signal: AbortSignal.timeout(10000),
    body: new URLSearchParams(Object.assign({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET }, fields)),
  });
  if (!res.ok) throw new GoogleError(res.status, await readError(res));
  return res.json();
}
async function api(accessToken, method, path, body) {
  const res = await fetch(API + path, {
    method, signal: AbortSignal.timeout(10000),
    headers: { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new GoogleError(res.status, await readError(res));
  return res.status === 204 ? null : res.json();
}

/* ── Connexion / déconnexion ─────────────────────────────────────────────────── */
function authUrl(state) {
  return 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
    client_id: CLIENT_ID, redirect_uri: REDIRECT_URI, response_type: 'code', scope: SCOPE, state,
    access_type: 'offline', prompt: 'consent', // sans eux, Google ne rend pas de jeton durable
  });
}

async function connect(subscriberId, code) {
  const tok = await tokenRequest({ code, redirect_uri: REDIRECT_URI, grant_type: 'authorization_code' });
  if (!tok.refresh_token || !String(tok.scope || '').split(' ').includes(SCOPE)) throw new Error('autorisation agenda non accordée');
  // Reconnexion : on tente de retrouver l'agenda déjà créé plutôt que d'en faire un second.
  const old = (await pool.query('SELECT calendar_id FROM calendar_google WHERE subscriber_id = $1', [subscriberId])).rows[0];
  let calendarId = null;
  if (old) {
    try { calendarId = (await api(tok.access_token, 'GET', `/calendars/${encodeURIComponent(old.calendar_id)}`)).id; }
    catch (err) { if (!(err instanceof GoogleError) || ![403, 404, 410].includes(err.status)) throw err; }
  }
  if (!calendarId) {
    calendarId = (await api(tok.access_token, 'POST', '/calendars', { summary: 'LaBonneAlerte', timeZone: 'Europe/Paris' })).id;
    await pool.query('DELETE FROM calendar_google_events WHERE subscriber_id = $1', [subscriberId]);
  }
  await pool.query(
    `INSERT INTO calendar_google (subscriber_id, refresh_token, calendar_id) VALUES ($1, $2, $3)
     ON CONFLICT (subscriber_id) DO UPDATE
       SET refresh_token = EXCLUDED.refresh_token, calendar_id = EXCLUDED.calendar_id, status = 'active', dirty = true`,
    [subscriberId, encrypt(tok.refresh_token, subscriberId), calendarId]);
  await pool.query('UPDATE subscribers SET calendar_enabled = true WHERE id = $1', [subscriberId]);
}

// Rend une fonction qui révoque l'accès chez Google. Lire AVANT de supprimer la ligne,
// révoquer après : une panne de Google ne doit pas empêcher la déconnexion.
async function prepareRevoke(subscriberId) {
  const { rows } = await pool.query('SELECT refresh_token FROM calendar_google WHERE subscriber_id = $1', [subscriberId]);
  if (!rows.length) return async () => {};
  const token = decrypt(rows[0].refresh_token, subscriberId);
  return async () => {
    try {
      await fetch('https://oauth2.googleapis.com/revoke', { method: 'POST', signal: AbortSignal.timeout(5000), body: new URLSearchParams({ token }) });
    } catch (err) { console.warn('[agenda] révocation Google :', err.message); }
  };
}

async function disconnect(subscriberId) {
  const revoke = await prepareRevoke(subscriberId);
  await pool.query('DELETE FROM calendar_google WHERE subscriber_id = $1', [subscriberId]);
  await revoke();
}

/* ── Synchronisation ─────────────────────────────────────────────────────────── */
function toGoogleEvent(e) {
  const when = (d) => (e.all_day ? { date: dayKey(d) } : { dateTime: d.toISOString() });
  return {
    id: e.uid, summary: e.title, description: describe(e), start: when(e.starts_at), end: when(e.ends_at),
    transparency: 'transparent', reminders: { useDefault: false },
  };
}

// Écrit chez Google la différence entre ce qui y est et ce qui devrait y être.
async function syncOne(row) {
  // Baissé AVANT la lecture : une alerte qui arrive pendant le passage le relève.
  await pool.query('UPDATE calendar_google SET dirty = false WHERE subscriber_id = $1', [row.subscriber_id]);
  if (row.calendar_enabled) await catchUp(pool, row.subscriber_id);
  const entries = row.calendar_enabled ? await buildEntries(pool, { id: row.subscriber_id, calendar_scope: row.calendar_scope }) : [];
  const known = new Map((await pool.query('SELECT uid, hash, starts_at FROM calendar_google_events WHERE subscriber_id = $1', [row.subscriber_id]))
    .rows.map((r) => [r.uid, r]));

  const ops = [];
  const wanted = new Set();
  for (const e of entries) {
    wanted.add(e.uid);
    const body = toGoogleEvent(e);
    const hash = sha1(JSON.stringify(body));
    const k = known.get(e.uid);
    if (!k || k.hash !== hash) ops.push({ e, body, hash, isNew: !k });
  }
  const now = new Date();
  // On ne retire que l'avenir : ce qui est passé reste dans l'agenda de l'abonné.
  for (const k of known.values()) if (!wanted.has(k.uid) && k.starts_at > now) ops.push({ remove: k.uid });

  if (ops.length) {
    const base = `/calendars/${encodeURIComponent(row.calendar_id)}/events`;
    const { access_token: at } = await tokenRequest({ refresh_token: decrypt(row.refresh_token, row.subscriber_id), grant_type: 'refresh_token' });
    for (const op of ops.slice(0, MAX_OPS)) {
      if (op.remove) {
        try { await api(at, 'DELETE', `${base}/${op.remove}`); }
        catch (err) { if (![404, 410].includes(err.status)) throw err; } // déjà retiré par l'abonné
        await pool.query('DELETE FROM calendar_google_events WHERE subscriber_id = $1 AND uid = $2', [row.subscriber_id, op.remove]);
        continue;
      }
      if (op.isNew) {
        try { await api(at, 'POST', base, op.body); }
        catch (err) { if (err.status !== 409) throw err; await api(at, 'PUT', `${base}/${op.e.uid}`, op.body); } // déjà écrit, suivi perdu
      } else {
        await api(at, 'PUT', `${base}/${op.e.uid}`, op.body);
      }
      await pool.query(
        `INSERT INTO calendar_google_events (subscriber_id, uid, hash, starts_at) VALUES ($1, $2, $3, $4)
         ON CONFLICT (subscriber_id, uid) DO UPDATE SET hash = EXCLUDED.hash, starts_at = EXCLUDED.starts_at`,
        [row.subscriber_id, op.e.uid, op.hash, op.e.starts_at]);
    }
  }
  await pool.query('UPDATE calendar_google SET last_sync_at = NOW(), dirty = dirty OR $2 WHERE subscriber_id = $1',
    [row.subscriber_id, ops.length > MAX_OPS]);
  return Math.min(ops.length, MAX_OPS);
}

let running = false;
// Appelé toutes les 2 minutes : les abonnés qui ont une alerte en attente, et chacun au
// moins une fois par heure (nouveaux abonnements, dates à venir, échéances).
async function syncDue() {
  if (!isEnabled() || running) return;
  running = true;
  try {
    const { rows } = await pool.query(
      `SELECT g.*, s.calendar_enabled, s.calendar_scope FROM calendar_google g JOIN subscribers s ON s.id = g.subscriber_id
        WHERE g.status = 'active' AND (g.dirty OR g.last_sync_at IS NULL OR g.last_sync_at < NOW() - INTERVAL '1 hour')
        ORDER BY g.last_sync_at ASC NULLS FIRST LIMIT 100`);
    for (const row of rows) {
      try { await syncOne(row); }
      catch (err) {
        // Accès retiré, ou agenda supprimé par l'abonné : on s'arrête et Mon compte le dit.
        const gone = err.reason === 'invalid_grant' || (err instanceof GoogleError && err.status === 404);
        await pool.query(
          `UPDATE calendar_google SET last_sync_at = NOW(), dirty = NOT $2::boolean,
                  status = CASE WHEN $2 THEN 'disconnected' ELSE status END WHERE subscriber_id = $1`,
          [row.subscriber_id, gone]);
        console.error(`[agenda] Google, abonné #${row.subscriber_id} : ${err.message}${gone ? ' → déconnecté' : ''}`);
      }
    }
  } catch (err) {
    if (err.code !== '42P01') console.error('[agenda] synchronisation Google :', err.message);
  } finally { running = false; }
}

// Au démarrage : revoir chaque abonné sans attendre l'heure. Sans changement, aucun appel à Google.
async function resyncAll() {
  if (!isEnabled()) return;
  try { await pool.query("UPDATE calendar_google SET dirty = true WHERE status = 'active'"); await syncDue(); }
  catch (err) { console.error('[agenda] reprise Google :', err.message); }
}

module.exports = { isEnabled, resyncAll, authUrl, connect, disconnect, prepareRevoke, syncDue, encrypt, decrypt, SCOPE };
