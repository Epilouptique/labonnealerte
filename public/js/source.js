/* source.js — page de statut d'une source : /source/<id>/statut
   Lit l'id depuis l'URL, appelle /api/sources + /api/sources/:id/history. */

(function () {
  'use strict';

  /* ---- Thème ---- */
  var STORAGE_KEY = 'lba-theme';
  var root = document.documentElement;
  (function () {
    var saved = null;
    try { saved = localStorage.getItem(STORAGE_KEY); } catch (e) {}
    var t = (saved === 'light' || saved === 'dark') ? saved
      : (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    root.setAttribute('data-theme', t);
  })();
  window.toggleTheme = function () {
    var next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    root.setAttribute('data-theme', next);
    try { localStorage.setItem(STORAGE_KEY, next); } catch (e) {}
  };
  // Liaison du bouton (plus d'onclick inline — CSP script-src 'self').
  document.addEventListener('DOMContentLoaded', function () {
    var tb = document.querySelector('.theme-btn'); if (tb) tb.addEventListener('click', window.toggleTheme);
  });

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  // /source/<id>/statut
  var m = window.location.pathname.match(/^\/source\/([^/]+)\/statut/);
  var ID = m ? decodeURIComponent(m[1]) : null;
  var SHARE_URL = 'https://labonnealerte.fr/source/' + (ID || '') + '/statut';

  // Sources paramétrées : valeur courante de la combinaison (query string prioritaire).
  // schema = tous les réglages ; paramSchema = le premier ; currentQs = combinaison affichée,
  // sous forme de query string (« depart=gap&arrivee=paris&date=2027-01-08 »).
  var schema = [], paramSchema = null, currentQs = null;
  function queryParam(key) {
    var mm = window.location.search.match(new RegExp('[?&]' + key + '=([^&]+)'));
    return mm ? decodeURIComponent(mm[1]) : null;
  }
  // Ordre du schéma, donc comparable d'une combinaison à l'autre.
  function qsOf(params) {
    return schema.filter(function (d) { return params && params[d.key] != null && params[d.key] !== ''; })
      .map(function (d) { return encodeURIComponent(d.key) + '=' + encodeURIComponent(params[d.key]); }).join('&');
  }
  // Une liste suffit à choisir la combinaison si les autres réglages sont facultatifs.
  function selectable() {
    return !!paramSchema && paramSchema.type === 'enum' &&
      schema.slice(1).every(function (d) { return d.required === false; });
  }

  var loading = document.getElementById('src-loading');
  var view = document.getElementById('src-view');
  var errorEl = document.getElementById('src-error');

  function showError(msg) {
    loading.hidden = true;
    view.hidden = true;
    errorEl.textContent = msg || 'Source introuvable.';
    errorEl.hidden = false;
  }

  var BADGE_ICON = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">' +
    '<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/>' +
    '<path d="M8.4 12.4l2.3 2.3 4.9-4.9" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  var GITHUB_ICON = '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true"><path d="M12 2a10 10 0 0 0-3.16 19.49c.5.09.68-.22.68-.48v-1.7c-2.78.6-3.37-1.34-3.37-1.34-.46-1.16-1.11-1.47-1.11-1.47-.9-.62.07-.6.07-.6 1 .07 1.53 1.03 1.53 1.03.9 1.53 2.34 1.09 2.91.83.09-.65.35-1.09.63-1.34-2.22-.25-4.55-1.11-4.55-4.94 0-1.09.39-1.98 1.03-2.68-.1-.25-.45-1.27.1-2.64 0 0 .84-.27 2.75 1.02a9.5 9.5 0 0 1 5 0c1.9-1.29 2.74-1.02 2.74-1.02.55 1.37.2 2.39.1 2.64.64.7 1.03 1.59 1.03 2.68 0 3.84-2.34 4.68-4.57 4.93.36.31.68.92.68 1.85v2.74c0 .27.18.58.69.48A10 10 0 0 0 12 2z"/></svg>';

  // Badge = icône compacte (coche cerclée).
  function badgeFor(badge) {
    var b = (badge || 'community').toLowerCase();
    if (b !== 'official' && b !== 'verified' && b !== 'community') b = 'community';
    var title = (b === 'community') ? 'Source communautaire' : 'Source vérifiée';
    return '<span class="badge-ic ' + b + '" title="' + title + '" role="img" aria-label="' + title + '">' + BADGE_ICON + '</span>';
  }

  // Motifs de signalement (liste fermée, miroir du serveur source-lifecycle.js).
  var REPORT_REASONS = [
    { v: 'contenu-errone', l: 'Contenu erroné' },
    { v: 'spam-bruit', l: 'Spam / trop de bruit' },
    { v: 'doublon', l: 'Doublon d’une autre source' },
    { v: 'inapproprie', l: 'Contenu inapproprié' },
    { v: 'droits-donnees', l: 'Droits / données personnelles' },
  ];
  function tok() { try { return localStorage.getItem('lba-token') || ''; } catch (e) { return ''; } }

  // Insère la mention « communautaire, non vérifiée » et le widget « Signaler ».
  function renderCommunity(source) {
    var view = document.getElementById('src-view');
    var anchor = document.getElementById('src-action');
    if (!view || !anchor || document.getElementById('src-community')) return;
    var box = document.createElement('div');
    box.id = 'src-community';
    box.className = 'src-community';
    box.innerHTML =
      '<p class="src-community-note">Source <strong>communautaire</strong> — proposée par un utilisateur, <em>non vérifiée par l’équipe</em>.</p>' +
      '<button type="button" class="link-btn" id="src-report-toggle">Signaler cette source</button>' +
      '<form id="src-report-form" hidden style="margin-top:10px">' +
      '<label style="display:block;margin-bottom:8px">Motif' +
      '<select id="src-report-reason" style="display:block;width:100%;margin-top:4px">' +
      REPORT_REASONS.map(function (r) { return '<option value="' + r.v + '">' + esc(r.l) + '</option>'; }).join('') +
      '</select></label>' +
      '<label style="display:block;margin-bottom:8px">Commentaire (facultatif)' +
      '<textarea id="src-report-comment" maxlength="280" rows="2" style="display:block;width:100%;margin-top:4px"></textarea></label>' +
      '<button type="submit" class="share-btn">Envoyer le signalement</button>' +
      '<p id="src-report-msg" class="src-community-note" role="status"></p>' +
      '</form>';
    anchor.parentNode.insertBefore(box, anchor.nextSibling);

    var toggle = document.getElementById('src-report-toggle');
    var form = document.getElementById('src-report-form');
    toggle.onclick = function () {
      if (!tok()) { window.location.href = '/connexion?next=' + encodeURIComponent(window.location.pathname); return; }
      form.hidden = !form.hidden;
    };
    form.onsubmit = function (e) {
      e.preventDefault();
      var msg = document.getElementById('src-report-msg');
      msg.textContent = 'Envoi…';
      fetch('/api/community-sources/' + encodeURIComponent(ID) + '/report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok() },
        body: JSON.stringify({ reason: document.getElementById('src-report-reason').value, comment: document.getElementById('src-report-comment').value }),
      }).then(function (r) { return r.json().then(function (b) { return { ok: r.ok, b: b }; }); })
        .then(function (x) {
          if (!x.ok) { msg.textContent = (x.b && x.b.error) || 'Signalement impossible.'; return; }
          form.innerHTML = '<p class="src-community-note">' + esc(x.b.message || 'Merci, c’est enregistré.') + '</p>';
        }).catch(function () { msg.textContent = 'Erreur réseau.'; });
    };
  }

  // Barres d'uptime : rendu partagé (LBATimeline.uptimeBars) avec la vue liste.
  // Date locale en AAAA-MM-JJ : toISOString() repasserait en UTC et decalerait d'un
  // jour les libelles de la frise (infobulles) en heure d'ete.
  function ymd(d) {
    function p2(n) { return (n < 10 ? '0' : '') + n; }
    return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
  }

  // La frise doit TOUJOURS montrer ses 90 cases : une source sans historique — ou un
  // /history en echec — renvoyait un tableau vide, donc une bande blanche muette sous
  // « 90 derniers jours » (visible meme sur une source annoncee « Active »). On complete
  // a gauche avec des jours « Pas de donnees », deja prevus par la legende.
  function fill90(days) {
    var out = Array.isArray(days) ? days.slice(-90) : [];
    var missing = 90 - out.length;
    if (missing <= 0) return out;
    // Point d'ancrage : le 1er jour connu, sinon aujourd'hui (frise entierement vide).
    var anchor = (out.length && out[0].date) ? new Date(out[0].date + 'T00:00:00') : new Date();
    anchor.setHours(0, 0, 0, 0);
    var shift = out.length ? 0 : 1; // sans donnees, la derniere case est aujourd'hui
    var pad = [];
    for (var i = missing; i >= 1; i--) {
      var d = new Date(anchor);
      d.setDate(anchor.getDate() - i + shift);
      pad.push({ date: ymd(d), status: 'nodata' });
    }
    return pad.concat(out);
  }

  function renderUptime(days) {
    var el = document.getElementById('uptime');
    el.innerHTML = LBATimeline.uptimeBars(fill90(days));
  }

  var myInstances = []; // instances paramétrées de l'utilisateur connecté (volet 1)

  function setActiveTab(dep) {
    document.querySelectorAll('#src-action .dept-tab').forEach(function (t) {
      if (!t.classList.contains('dept-other')) t.classList.toggle('on', t.getAttribute('data-dept') === String(dep));
    });
  }
  // Sélectionne une combinaison : met à jour l'URL (SEO/partage), recharge l'historique.
  function selectDept(dep) {
    currentQs = String(dep);
    try { history.replaceState(null, '', '?' + currentQs); } catch (e) {}
    setActiveTab(currentQs);
    loadHistory();
  }

  // Historique (broadcast, ou par combinaison si source paramétrée).
  async function loadHistory() {
    var qs = (paramSchema && currentQs) ? ('?' + currentQs) : '';
    // On peint TOUJOURS les deux blocs, meme en echec : sans ca, un /history KO laissait
    // deux titres suivis de vide (frise blanche + timeline muette) au lieu d'une frise
    // grise et d'un « aucun evenement ».
    var hist = { days: [], events: [] };
    try {
      var hres = await fetch('/api/sources/' + encodeURIComponent(ID) + '/history' + qs, { headers: { Accept: 'application/json' } });
      if (hres.ok) hist = await hres.json();
    } catch (e) { /* silencieux : la frise vide et le message suffisent */ }
    renderUptime(hist.days || []);
    LBATimeline.render(document.getElementById('timeline'), hist.events || [], { shareName: source && source.name });
  }

  /* ---- Abonnement (switch) ---- */
  var source = null, subscribed = false, connected = false, token = null;

  function renderAction() {
    var el = document.getElementById('src-action');
    if (source.type === 'linked') {
      el.innerHTML = '<a class="link-btn" href="' + esc(source.link_url) + '" target="_blank" rel="noopener">Configurer sur le service partenaire →</a>';
      return;
    }
    if (paramSchema) {
      var k = paramSchema.key;
      var isEnum = selectable();
      var one = function (v) { var p = {}; p[k] = v; return qsOf(p); };
      var current = new URLSearchParams(currentQs || '').get(k);
      // Sélecteur complet : uniquement pour un enum (on ne peut pas énumérer un string).
      var fullSelect = '';
      if (isEnum) {
        var opts = (paramSchema.values || []).map(function (v) {
          return '<option value="' + esc(one(v.value)) + '"' + (String(v.value) === current ? ' selected' : '') + '>' + esc(v.label) + '</option>';
        }).join('');
        fullSelect = '<div class="dept-other-form"' + (myInstances.length ? ' hidden' : '') + '>' +
          '<label class="param-statut-label">' + esc(paramSchema.label) + ' : ' +
            '<select id="dept-select" class="param-select">' + opts + '</select></label></div>';
      }

      if (myInstances.length) {
        // Connecté & abonné : onglets rapides de SES instances (générique, tout type).
        var labelByVal = {};
        (paramSchema.values || []).forEach(function (v) { labelByVal[String(v.value)] = v.label; });
        var tabs = myInstances.map(function (inst) {
          var val = qsOf(inst.params);
          return '<button type="button" class="dept-tab' + (val === currentQs ? ' on' : '') + '" data-dept="' + esc(val) + '">' +
            esc(inst.label || labelByVal[String(inst.params[k])] || inst.params[k]) + '</button>';
        }).join('');
        // « autre… » seulement pour un enum (sélection dans une liste fermée).
        var otherChip = isEnum ? '<button type="button" class="dept-tab dept-other">autre ' + esc(paramSchema.label.toLowerCase()) + '…</button>' : '';
        el.innerHTML = '<div class="dept-tabs">' + tabs + otherChip + '</div>' + fullSelect;
      } else if (isEnum) {
        el.innerHTML = fullSelect +
          '<p class="param-statut-hint">Pour être alerté, choisissez votre ' + esc(paramSchema.label.toLowerCase()) + ' sur la <a href="/#alertes">page d\'accueil</a>.</p>';
      } else {
        // String ou plusieurs réglages requis, visiteur non abonné : vue broadcast + renvoi kiosque.
        el.innerHTML = '<p class="param-statut-hint">' + (schema.length > 1
          ? 'Pour être alerté, faites vos réglages'
          : 'Suivez votre propre ' + esc(paramSchema.label.toLowerCase())) + ' depuis le <a href="/#alertes">kiosque</a>.</p>';
      }
      return;
    }
    var on = connected && subscribed;
    el.innerHTML =
      '<label class="switch-row">' +
        '<span class="switch"><input type="checkbox"' + (on ? ' checked' : '') + ' aria-label="Basculer l\'abonnement"><span class="track"></span><span class="thumb"></span></span>' +
        '<span class="switch-label' + (on ? ' on' : '') + '">' + (on ? 'Abonné' : 'Non abonné') + '</span>' +
      '</label>' +
      '<div class="sub-form"><input type="email" placeholder="votre@email.fr" aria-label="Adresse email"><button type="button">OK</button></div>';
  }

  function setLabel(on, text) {
    var lbl = document.querySelector('#src-action .switch-label');
    if (lbl) { lbl.textContent = text || (on ? 'Abonné' : 'Non abonné'); lbl.classList.toggle('on', !!on); }
  }
  function celebrate() {
    var row = document.querySelector('#src-action .switch-row');
    if (row) { row.classList.add('celebrate'); setTimeout(function () { row.classList.remove('celebrate'); }, 700); }
  }

  document.addEventListener('change', function (e) {
    var input = e.target.closest('#src-action .switch input');
    if (!input) return;
    if (connected) {
      var desired = input.checked;
      setLabel(desired);
      input.disabled = true;
      fetch('/api/my-alerts/toggle', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: token, source_id: ID, subscribed: desired })
      }).then(function (r) {
        if (!r.ok) throw new Error('http');
        LBASession.refreshAlerts(); // abonnement modifié : invalide la fenêtre de déduplication
        subscribed = desired;
        if (desired) celebrate();
      }).catch(function () { input.checked = !desired; setLabel(!desired); })
        .finally(function () { input.disabled = false; });
    } else {
      // anonyme : révèle le formulaire email
      var row = document.querySelector('#src-action .switch-row');
      var form = document.querySelector('#src-action .sub-form');
      if (input.checked) {
        if (row) row.classList.add('pending'); setLabel(false, 'En attente…');
        if (form) { form.style.display = 'flex'; var i = form.querySelector('input'); if (i) i.focus(); }
      } else {
        if (row) row.classList.remove('pending'); setLabel(false, 'Non abonné');
        if (form) form.style.display = 'none';
      }
    }
  });

  document.addEventListener('click', function (e) {
    var ok = e.target.closest('#src-action .sub-form button');
    if (!ok) return;
    var form = ok.closest('.sub-form');
    var input = form.querySelector('input');
    var email = input ? input.value.trim() : '';
    if (!EMAIL_RE.test(email)) { if (input) { input.focus(); input.style.borderColor = 'var(--amber)'; } return; }
    ok.disabled = true;
    fetch('/api/subscribe', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: email, source_id: ID })
    }).then(function (r) {
      var row = document.querySelector('#src-action .switch-row');
      if (r.status === 200 || r.status === 409) {
        if (row) row.classList.remove('pending');
        var chk = document.querySelector('#src-action .switch input'); if (chk) chk.checked = true;
        setLabel(true, r.status === 409 ? 'Déjà inscrit' : 'Abonné'); celebrate();
        form.style.display = 'none';
      } else {
        if (row) row.classList.remove('pending');
        var c2 = document.querySelector('#src-action .switch input'); if (c2) c2.checked = false;
        setLabel(false, 'Réessaie plus tard');
      }
    }).catch(function () { setLabel(false, 'Réessaie plus tard'); })
      .finally(function () { ok.disabled = false; });
  });

  /* ---- Partage (9 : grande carte modale, unifiée avec collection/deck) ---- */
  document.addEventListener('click', function (e) {
    var btn = e.target.closest('#src-share');
    if (!btn) return;
    e.preventDefault(); e.stopPropagation();
    if (window.LBAShare && LBAShare.openModal) LBAShare.openModal(source ? source.name : 'La Bonne Alerte', SHARE_URL);
  });

  /* ---- Chargement ---- */
  async function load() {
    if (!ID) return showError('Source introuvable.');
    try {
      var sres = await fetch('/api/sources', { headers: { Accept: 'application/json' } });
      var list = sres.ok ? await sres.json() : [];
      source = (list || []).filter(function (s) { return s.id === ID; })[0];
      if (!source) return showError('Cette source n\'existe pas ou n\'est plus disponible.');

      // Source paramétrée ? (schéma exposé par /api/sources)
      schema = Array.isArray(source.params_schema) ? source.params_schema : [];
      paramSchema = schema[0] || null;
      var visitorDept = null;

      // Session : mode connecté ?
      try { token = localStorage.getItem('lba-token'); } catch (e) {}
      if (token) {
        var mr = await LBASession.fetchAlerts(token);
        if (mr.ok && mr.data) {
          connected = true;
          visitorDept = mr.data.departement || null;
          var mine = (mr.data.sources || []).filter(function (s) { return s.id === ID; })[0];
          subscribed = !!(mine && mine.subscribed);
          myInstances = (mine && Array.isArray(mine.instances)) ? mine.instances : [];
        } else if (mr.status === 401) { LBASession.clear(); }
      }

      // Valeur courante : query string > 1re instance de l'utilisateur > (enum :
      // personnalisation > 05). Pour un type non-enum (string), pas de défaut deviné.
      if (paramSchema) {
        var k = paramSchema.key;
        var wanted = {};
        if (queryParam(k)) schema.forEach(function (d) { wanted[d.key] = queryParam(d.key); });
        else if (myInstances[0] && myInstances[0].params) wanted = Object.assign({}, myInstances[0].params);
        if (selectable()) {
          var allowed = (paramSchema.values || []).map(function (v) { return String(v.value); });
          if (wanted[k] == null) wanted[k] = visitorDept || '05';
          if (allowed.indexOf(String(wanted[k])) < 0) { wanted = {}; wanted[k] = allowed[0]; }
        }
        currentQs = qsOf(wanted) || null;
      }

      document.getElementById('src-name').textContent = source.name;
      document.getElementById('src-badge').innerHTML = badgeFor(source.badge);
      var subEl = document.getElementById('src-subtitle');
      if (source.subtitle) subEl.textContent = source.subtitle; else subEl.hidden = true;

      // Source communautaire : mention « non vérifiée » + bouton « Signaler ».
      if ((source.badge || '').toLowerCase() === 'community') renderCommunity(source);

      // Auteur (proposée par @pseudo GitHub).
      if (source.submitted_by_github) {
        var au = document.getElementById('src-author');
        au.innerHTML = 'Proposée par ' + GITHUB_ICON + ' <a href="https://github.com/' +
          esc(source.submitted_by_github) + '" target="_blank" rel="noopener">@' + esc(source.submitted_by_github) + '</a>';
        au.hidden = false;
      }

      // B2) Liens de visibilité pro du déposant (LinkedIn, GitLab, Mastodon,
      // portfolio…). Endpoint dédié (jamais dans /api/sources). Rendu en
      // rel="nofollow noopener". Les liens sont déjà assainis côté serveur ; on
      // re-valide le protocole http(s) à l'affichage par prudence.
      (async function loadProLinks() {
        try {
          var lr = await fetch('/api/sources/' + encodeURIComponent(ID) + '/links', { headers: { Accept: 'application/json' } });
          if (!lr.ok) return;
          var ld = await lr.json();
          var links = (ld && Array.isArray(ld.submitted_links)) ? ld.submitted_links : [];
          links = links.filter(function (l) {
            return l && l.label && /^https?:\/\//i.test(String(l.url || ''));
          });
          if (!links.length) return;
          var box = document.getElementById('src-prolinks');
          if (!box) return;
          box.innerHTML = links.map(function (l) {
            return '<a class="src-prolink" href="' + esc(l.url) + '" target="_blank" rel="nofollow noopener">' + esc(l.label) + '</a>';
          }).join('');
          box.hidden = false;
        } catch (e) { /* silencieux : bonus non bloquant */ }
      })();

      // Section « plus d'infos » : description longue si présente, sinon la courte (fallback).
      document.getElementById('src-desc').textContent = source.description_long || source.description || '';

      var stEl = document.getElementById('src-state');
      if (source.type === 'linked') { stEl.className = 'state partner'; stEl.innerHTML = '<span class="dot-idle"></span> Service partenaire'; }
      else if (source.state === 'active') { stEl.className = 'state active'; stEl.innerHTML = '<span class="dot-live"></span> Active'; }
      else { stEl.className = 'state idle'; stEl.innerHTML = '<span class="dot-idle"></span> Rien à signaler'; }

      if (source.subscriber_count >= 10) {
        var cEl = document.getElementById('src-count');
        cEl.textContent = source.subscriber_count + ' abonnés';
        cEl.hidden = false;
      }

      renderAction();

      loading.hidden = true;
      view.hidden = false;

      // Historique (par combinaison si source paramétrée).
      await loadHistory();

      // Navigation par combinaison : onglets d'instances + sélecteur complet.
      if (paramSchema) {
        var actionEl = document.getElementById('src-action');
        actionEl.addEventListener('click', function (e) {
          var other = e.target.closest('.dept-other');
          if (other) {
            var form = actionEl.querySelector('.dept-other-form');
            if (form) form.hidden = false;
            return;
          }
          var tab = e.target.closest('.dept-tab');
          if (tab) selectDept(tab.getAttribute('data-dept'));
        });
        actionEl.addEventListener('change', function (e) {
          var sel = e.target.closest('#dept-select');
          if (sel) selectDept(sel.value);
        });
      }

      // Manifeste OpenAlert live (pas pour les sources liées ni paramétrées).
      if (source.type !== 'linked' && !paramSchema) {
        try {
          var ares = await fetch('/api/sources/' + encodeURIComponent(ID) + '/alert.json', { headers: { Accept: 'application/json' } });
          if (ares.ok) {
            var manifest = await ares.json();
            var pre = document.createElement('pre');
            pre.className = 'code';
            pre.textContent = JSON.stringify(manifest, null, 2);
            document.getElementById('manifest-code').appendChild(pre);
            document.getElementById('manifest-section').hidden = false;
            if (window.LBACopy) LBACopy.attach(pre);
          }
        } catch (e) { /* pas de manifeste */ }
      }
    } catch (e) {
      showError('Impossible de charger le statut de cette source.');
    }
  }

  load();
})();
