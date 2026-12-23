/* calendar.js — « Dans mon agenda » (tuile Notifications de Mon compte).
   Interrupteur, puis : boutons d'ajout par agenda, choix des alertes inscrites,
   connexion directe à Google quand le serveur la propose. Auto-sauvegarde. */

(function () {
  'use strict';

  var S = window.LBASession;
  var mount = document.getElementById('calendar-mount');
  if (!mount || !S) return;
  var token = S.get();
  if (!token) return;

  var cfg = null;
  var flashTimer = null;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  async function call(method, path, body) {
    var res = await fetch('/api/my-alerts/calendar' + path, {
      method: method,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.json();
  }

  function flash(msg, ok) {
    var el = document.getElementById('calendar-feedback');
    if (!el) return;
    el.textContent = msg;
    el.classList.toggle('err', !ok);
    el.classList.add('show');
    clearTimeout(flashTimer);
    flashTimer = setTimeout(function () { el.classList.remove('show'); }, 2500);
  }

  // Exécute un appel qui rend les réglages, puis redessine. keepFocus : id à refocaliser.
  async function apply(promise, keepFocus, okMsg) {
    try {
      cfg = await promise;
      render();
      var el = keepFocus && document.getElementById(keepFocus);
      if (el) el.focus();
      flash(okMsg || 'Enregistré ✓', true);
    } catch (e) {
      render(); // revient à l'état connu du serveur
      flash('Échec, réessayez', false);
    }
  }

  function link(id, label) {
    // webcal: ouvre l'application Calendrier, sans nouvel onglet.
    var target = id === 'apple' ? '' : ' target="_blank" rel="noopener noreferrer"';
    return '<a class="pref-chip" href="' + esc(cfg.links[id]) + '"' + target + '>' + label + '</a>';
  }

  function googleRow() {
    var g = cfg.google;
    if (!g.available) return '';
    var on = g.status === 'active';
    var sub = on ? 'Vos alertes arrivent dans l\'agenda « LaBonneAlerte » en quelques minutes.'
      : g.status === 'disconnected' ? 'La connexion a été interrompue. Reconnectez votre compte.'
        : 'Vos alertes y arrivent en quelques minutes.';
    return '<div class="notif-row"><div class="notif-txt"><strong>Google Agenda</strong><span class="notif-sub">' + sub + '</span></div>' +
      '<button type="button" class="pref-chip" id="calendar-google">' +
      (on ? 'Déconnecter' : g.status === 'disconnected' ? 'Reconnecter' : 'Connecter') + '</button></div>';
  }

  function render() {
    var html = '<div class="notif-card"><div class="notif-row"><div class="notif-txt"><strong>Dans mon agenda' +
      ' <span id="calendar-feedback" class="pref-feedback" role="status"></span></strong>' +
      '<span class="notif-sub">Chaque alerte devient un événement.</span></div>' +
      '<button type="button" class="notif-toggle' + (cfg.enabled ? ' on' : '') + '" id="calendar-toggle" role="switch" aria-checked="' +
      cfg.enabled + '" aria-label="Alertes dans mon agenda"></button></div>';
    if (cfg.enabled && cfg.links) {
      // Connexion directe disponible : pas de lien Google en plus, il ferait doublon.
      html += googleRow() +
        '<div class="notif-row pref-interests-row"><div class="notif-txt"><strong>Ajouter à</strong>' +
        '<span class="notif-sub">À faire une fois. ' + (cfg.google.available ? '' : 'Google actualise ses agendas en 8 à 24 h, ') +
        (cfg.google.available ? 'Outlook et Apple s\'actualisent' : 'Outlook et Apple') + ' en quelques heures.</span></div><div class="pref-chips">' +
        (cfg.google.available ? '' : link('google', 'Google Agenda')) +
        link('apple', 'Apple') + link('outlook', 'Outlook.com') + link('microsoft365', 'Microsoft 365') +
        '<button type="button" class="pref-chip" id="calendar-copy">Copier le lien</button></div></div>' +
        '<div class="notif-row"><div class="notif-txt"><strong>Alertes inscrites</strong></div>' +
        '<select class="pref-select" id="calendar-scope" aria-label="Alertes inscrites à l\'agenda">' +
        '<option value="all"' + (cfg.scope === 'all' ? ' selected' : '') + '>Toutes</option>' +
        '<option value="dated"' + (cfg.scope === 'dated' ? ' selected' : '') + '>Seulement les alertes datées</option></select></div>' +
        '<div class="notif-row"><div class="notif-txt"><strong>Lien privé</strong>' +
        '<span class="notif-sub">Qui a ce lien voit vos alertes. En changer coupe l\'ancien.</span></div>' +
        '<button type="button" class="pref-chip" id="calendar-rotate">Changer le lien</button></div>';
    }
    mount.innerHTML = html + '</div>';
  }

  // Délégué : render() remplace tout le contenu à chaque réponse.
  mount.addEventListener('click', async function (e) {
    var btn = e.target.closest('button');
    if (!btn) return;
    if (btn.id === 'calendar-toggle') return void apply(call('POST', '', { enabled: !cfg.enabled }), btn.id);
    if (btn.id === 'calendar-rotate') return void apply(call('POST', '/rotate'), btn.id, 'Lien changé : ajoutez-le de nouveau');
    if (btn.id === 'calendar-copy') {
      try { await navigator.clipboard.writeText(cfg.feed_url); flash('Lien copié ✓', true); }
      catch (err) { flash('Copie impossible', false); }
      return;
    }
    if (btn.id === 'calendar-google') {
      if (cfg.google.status === 'active') return void apply(call('DELETE', '/google'), btn.id, 'Google Agenda déconnecté');
      btn.disabled = true;
      try { window.location.href = (await call('POST', '/google/connect')).url; }
      catch (err) { btn.disabled = false; flash('Connexion impossible', false); }
    }
  });
  mount.addEventListener('change', function (e) {
    if (e.target.id === 'calendar-scope') apply(call('POST', '', { scope: e.target.value }), e.target.id);
  });

  (async function init() {
    try { cfg = await call('GET', ''); } catch (e) { return; } // tuile absente plutôt que cassée
    render();
    // Retour de la connexion Google : /?agenda=google|echec#mon-compte
    var q = new URLSearchParams(window.location.search);
    var result = q.get('agenda');
    if (!result) return;
    flash(result === 'google' ? 'Google Agenda connecté ✓' : 'Google Agenda : connexion échouée', result === 'google');
    q.delete('agenda');
    var rest = q.toString();
    history.replaceState(null, '', window.location.pathname + (rest ? '?' + rest : '') + window.location.hash);
  })();
})();
