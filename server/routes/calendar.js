// CANAL AGENDA — réglages (Mon compte), flux iCal privé et retour de l'OAuth Google.
//   apiRouter   (/api)  : /my-alerts/calendar…
//   pagesRouter (racine): /agenda/<jeton>.ics, /auth/google-agenda/callback
'use strict';
const express = require('express');
const crypto = require('crypto');
const { pool } = require('../db');
const { authenticate } = require('../sessions');
const { buildEntries, catchUp } = require('../calendar-entries');
const { renderIcs } = require('../ics');
const google = require('../google-calendar');

const apiRouter = express.Router();
const pagesRouter = express.Router();
const BASE_URL = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/+$/, '');

/* ── Adresse du flux : clé (en base) + signature (jamais en base) ─────────────── */
const newKey = () => crypto.randomBytes(12).toString('hex');
const sign = (key) => crypto.createHmac('sha256', (process.env.TOKEN_HASH_SECRET || '').trim())
  .update('agenda:' + key).digest('hex').slice(0, 32);
const feedUrl = (key) => `${BASE_URL}/agenda/${key}${sign(key)}.ics`;
// Vérifie la signature AVANT toute lecture en base. Rend la clé, ou null.
function keyFromFile(file) {
  const m = /^([0-9a-f]{24})([0-9a-f]{32})\.ics$/.exec(String(file || ''));
  return m && crypto.timingSafeEqual(Buffer.from(m[2]), Buffer.from(sign(m[1]))) ? m[1] : null;
}

async function readSettings(id) {
  const { rows } = await pool.query(
    `SELECT s.calendar_enabled, s.calendar_scope, s.calendar_feed_key, g.status, g.last_sync_at
       FROM subscribers s LEFT JOIN calendar_google g ON g.subscriber_id = s.id WHERE s.id = $1`, [id]);
  const r = rows[0];
  const url = r.calendar_enabled && r.calendar_feed_key ? feedUrl(r.calendar_feed_key) : null;
  const webcal = url && url.replace(/^https?:/, 'webcal:');
  const outlook = url && `/calendar/0/addfromweb?url=${encodeURIComponent(url)}&name=LaBonneAlerte`;
  return {
    enabled: r.calendar_enabled,
    scope: r.calendar_scope,
    feed_url: url,
    links: url && {
      google: `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcal)}`,
      outlook: `https://outlook.live.com${outlook}`,
      microsoft365: `https://outlook.office.com${outlook}`,
      apple: webcal,
    },
    google: {
      available: google.isEnabled(),
      status: r.status || 'none', // none | active | disconnected
      last_sync_at: r.last_sync_at ? r.last_sync_at.toISOString() : null,
    },
  };
}

// Authentifie, exécute, répond avec les réglages à jour. Même gestion d'erreur partout.
const route = (name, fn) => async (req, res) => {
  try {
    const auth = await authenticate(req);
    if (!auth) return res.status(401).json({ error: 'Session invalide ou expirée' });
    if ((await fn(auth, req, res)) === false) return undefined; // réponse déjà envoyée
    return res.status(200).json(await readSettings(auth.id));
  } catch (err) {
    console.error(`[agenda] Erreur ${name} :`, err.message);
    return res.status(503).json({ error: 'Service indisponible' });
  }
};

apiRouter.get('/my-alerts/calendar', route('GET /calendar', async () => {}));

// { enabled?: boolean, scope?: 'all' | 'dated' }
apiRouter.post('/my-alerts/calendar', route('POST /calendar', async (auth, req, res) => {
  const { enabled, scope } = req.body || {};
  const badEnabled = enabled !== undefined && typeof enabled !== 'boolean';
  const badScope = scope !== undefined && scope !== 'all' && scope !== 'dated';
  if (badEnabled || badScope || (enabled === undefined && scope === undefined)) {
    res.status(400).json({ error: 'Réglage invalide' });
    return false;
  }
  await pool.query(
    `UPDATE subscribers SET calendar_enabled = COALESCE($2, calendar_enabled), calendar_scope = COALESCE($3, calendar_scope),
            calendar_feed_key = COALESCE(calendar_feed_key, $4) WHERE id = $1`,
    [auth.id, enabled === undefined ? null : enabled, scope || null, newKey()]);
  await pool.query('UPDATE calendar_google SET dirty = true WHERE subscriber_id = $1', [auth.id]);
  return undefined;
}));

// Nouvelle adresse : l'ancienne cesse de répondre immédiatement.
apiRouter.post('/my-alerts/calendar/rotate', route('POST /calendar/rotate', async (auth) => {
  await pool.query('UPDATE subscribers SET calendar_feed_key = $2 WHERE id = $1', [auth.id, newKey()]);
}));

/* ── Google : le `state` est lié à l'abonné ET à celui qui revient de Google ──── */
// Sans cela, on pourrait faire valider à quelqu'un d'autre une connexion préparée avec son
// propre compte LaBonneAlerte. En mémoire : une seule instance (comme auth.js).
//   - site : cookie posé au départ, exigé au retour ;
//   - apps : le retour ne connecte RIEN, il rend le code à l'app (labonnealerte://agenda),
//     qui le renvoie avec sa session à /google/finish ; un autre compte est refusé.
const states = new Map();
const STATE_MS = 10 * 60 * 1000;
const COOKIE = 'lba_agenda';
const APP_RETURN = 'labonnealerte://agenda';
const cookieOptions = { httpOnly: true, sameSite: 'lax', secure: BASE_URL.startsWith('https:'), path: '/auth/google-agenda' };

apiRouter.post('/my-alerts/calendar/google/connect', route('POST /google/connect', async (auth, req, res) => {
  if (!google.isEnabled()) { res.status(404).json({ error: 'Connexion Google indisponible' }); return false; }
  const now = Date.now();
  for (const [k, v] of states) if (v.expires < now) states.delete(k);
  const state = crypto.randomBytes(24).toString('hex');
  const app = (req.body || {}).app === true;
  states.set(state, { id: auth.id, app, expires: now + STATE_MS });
  if (!app) res.cookie(COOKIE, state, Object.assign({ maxAge: STATE_MS }, cookieOptions));
  res.status(200).json({ url: google.authUrl(state) });
  return false;
}));

// Fin de la connexion depuis une app : { state, code } reçus par labonnealerte://agenda.
apiRouter.post('/my-alerts/calendar/google/finish', route('POST /google/finish', async (auth, req, res) => {
  const { state, code } = req.body || {};
  const entry = states.get(String(state || ''));
  if (!google.isEnabled() || !entry || !entry.app || entry.id !== auth.id || entry.expires < Date.now() || typeof code !== 'string' || !code) {
    res.status(400).json({ error: 'Connexion Google expirée, recommencez' });
    return false;
  }
  states.delete(String(state));
  await google.connect(auth.id, code);
  google.syncDue(); // premier remplissage sans attendre le cron ; gère ses propres erreurs
  return undefined;
}));

apiRouter.delete('/my-alerts/calendar/google', route('DELETE /google', async (auth) => { await google.disconnect(auth.id); }));

pagesRouter.get('/auth/google-agenda/callback', async (req, res) => {
  const back = (result) => res.redirect(`/?agenda=${result}#mon-compte`);
  const state = String(req.query.state || '');
  const entry = states.get(state);
  if (entry && entry.app) {
    // Refus chez Google : pas de code, l'app affiche l'échec.
    const params = new URLSearchParams(req.query.code ? { state, code: String(req.query.code) } : { state });
    return res.redirect(`${APP_RETURN}?${params}`);
  }
  states.delete(state);
  const cookie = new RegExp(`(?:^|;\\s*)${COOKIE}=([0-9a-f]+)`).exec(req.headers.cookie || '');
  res.clearCookie(COOKIE, cookieOptions);
  if (!google.isEnabled() || !entry || entry.expires < Date.now() || !cookie || cookie[1] !== state || !req.query.code) return back('echec');
  try {
    await google.connect(entry.id, String(req.query.code));
    google.syncDue(); // premier remplissage sans attendre le cron ; gère ses propres erreurs
    return back('google');
  } catch (err) {
    console.error('[agenda] retour Google :', err.message);
    return back('echec');
  }
});

/* ── Le flux ──────────────────────────────────────────────────────────────────── */
pagesRouter.get('/agenda/:file', async (req, res, next) => {
  const key = keyFromFile(req.params.file);
  if (!key) return next(); // 404 commun
  try {
    const { rows } = await pool.query('SELECT id, calendar_enabled, calendar_scope FROM subscribers WHERE calendar_feed_key = $1', [key]);
    if (!rows.length) return next();
    if (rows[0].calendar_enabled) await catchUp(pool, rows[0].id);
    // Canal coupé : agenda VIDE et non 404, sinon les événements resteraient affichés.
    const entries = rows[0].calendar_enabled ? await buildEntries(pool, rows[0]) : [];
    res.set({
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': 'inline; filename="labonnealerte.ics"',
      'Cache-Control': 'private, no-store', // jamais dans le cache de Cloudflare
      'X-Robots-Tag': 'noindex',
    });
    return res.send(renderIcs(entries));
  } catch (err) {
    console.error('[agenda] Erreur flux :', err.message);
    return res.status(503).type('text').send('Service momentanément indisponible.');
  }
});

module.exports = { apiRouter, pagesRouter, keyFromFile, feedUrl };
