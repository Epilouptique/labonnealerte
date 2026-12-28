/* share.js — popover de partage réutilisable (cartes + page statut).
   window.LBAShare.open(anchorEl, name, url). Un seul popover ouvert à la fois.
   Deux partages : la FICHE (lien) et le CONTENU d'une alerte (son texte, openText / fill).
   Icônes SVG inline monochromes (currentColor), pas de CDN. */

(function () {
  'use strict';

  var IS_MOBILE = /Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent);

  var IC = {
    whatsapp: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" d="M12 3a9 9 0 0 0-7.7 13.6L3 21l4.6-1.2A9 9 0 1 0 12 3z"/><path fill="currentColor" d="M9 8.5c.2-.5.5-.5.7-.5s.5 0 .7.5l.5 1.1c.1.2 0 .4-.1.6l-.4.4c-.2.2-.2.3-.1.5.3.6 1 1.3 1.7 1.6.2.1.4.1.5-.1l.4-.5c.2-.2.4-.2.6-.1l1.1.5c.4.2.5.4.5.6 0 .8-.7 1.4-1.4 1.4-1 0-2.6-.7-3.9-2s-2-2.9-2-3.9c0-.4.2-.9.6-1.6z"/></svg>',
    facebook: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="4" fill="none" stroke="currentColor" stroke-width="2"/><path fill="currentColor" d="M13.2 18v-4.2h1.4l.3-1.8h-1.7v-1c0-.5.2-.8.9-.8h.9V8.6c-.2 0-.7-.1-1.3-.1-1.3 0-2.2.8-2.2 2.3v1.2H9.9v1.8h1.5V18z"/></svg>',
    x: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path stroke="currentColor" stroke-width="2.2" stroke-linecap="round" d="M5 5l14 14M19 5L5 19"/></svg>',
    linkedin: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="4" fill="none" stroke="currentColor" stroke-width="2"/><path fill="currentColor" d="M7.5 10h1.6v6H7.5zM8.3 7.2a.95.95 0 1 1 0 1.9.95.95 0 0 1 0-1.9zM10.6 10h1.5v.8c.3-.5.9-.9 1.7-.9 1.4 0 2 .9 2 2.5V16h-1.6v-3.1c0-.8-.3-1.2-.9-1.2s-1 .4-1 1.2V16h-1.6z"/></svg>',
    telegram: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="currentColor" d="M21.5 4.3 2.8 11.4c-.6.2-.6 1 0 1.2l4.6 1.5 1.8 5.3c.2.5.8.6 1.1.2l2.5-2.7 4.6 3.4c.4.3 1 .1 1.1-.4l3.2-14.5c.1-.6-.5-1.1-1.2-.9zM9.6 14.3l7.4-5.4-6.1 6.2c-.1.1-.2.3-.2.5l-.3 2z"/></svg>',
    bluesky: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="currentColor" d="M12 11c-1.2-2.4-4.6-4.7-6.3-4.9C4 5.9 3.5 7 3.7 8.7c.2 1.6 1.5 3.4 3.4 4-1.9.2-2.9 1-2.7 2.2.2 1.2 1.7 1.8 3.5 1.1C12 14.6 12 13 12 13s0 1.6 4.1 3c1.8.7 3.3.1 3.5-1.1.2-1.2-.8-2-2.7-2.2 1.9-.6 3.2-2.4 3.4-4 .2-1.7-.3-2.8-2-2.6C16.6 6.3 13.2 8.6 12 11z"/></svg>',
    mastodon: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" d="M5 8c0-2 1.5-3 3.5-3.2C10 4.6 11 4.6 12 4.6s2 0 3.5.2C17.5 5 19 6 19 8v4c0 2-1.5 3-3.5 3.2-1.2.1-2.4.1-3.5.1"/><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" d="M9 10v2.5M15 10v2.5M8 16.5c1.5.8 4.5 1 6.5.2M8 16.5V19"/></svg>',
    email: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path fill="none" stroke="currentColor" stroke-width="2" d="M3.5 6.5 12 13l8.5-6.5"/></svg>',
    sms: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" d="M4 4h16v11H8l-4 4z"/><path fill="currentColor" d="M8 9h2v2H8zM11 9h2v2h-2zM14 9h2v2h-2z"/></svg>',
    copy: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path fill="none" stroke="currentColor" stroke-width="2" d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>'
  };

  var pop = null, backdrop = null, escHandler = null, outsideHandler = null;

  function enc(s) { return encodeURIComponent(s); }

  function close() {
    if (pop) { pop.remove(); pop = null; }
    if (backdrop) { backdrop.remove(); backdrop = null; }
    if (escHandler) { document.removeEventListener('keydown', escHandler); escHandler = null; }
    if (outsideHandler) { document.removeEventListener('mousedown', outsideHandler, true); outsideHandler = null; }
  }

  function optLink(icon, label, href) {
    return '<a class="share-opt" href="' + href + '" target="_blank" rel="noopener">' +
      '<span class="share-ic">' + IC[icon] + '</span><span class="share-lbl">' + label + '</span></a>';
  }

  // Grille d'options HTML (réutilisée par le popover ET la face partage des cartes).
  function optionsHTML(name, url) {
    var text = name + ' — alerte gratuite sur labonnealerte.fr';
    var tu = enc(text + ' ' + url);
    var u = enc(url), t = enc(text), n = enc(name);
    return (
      optLink('whatsapp', 'WhatsApp', 'https://wa.me/?text=' + tu) +
      optLink('facebook', 'Facebook', 'https://www.facebook.com/sharer/sharer.php?u=' + u) +
      optLink('x', 'X', 'https://twitter.com/intent/tweet?text=' + t + '&url=' + u) +
      optLink('linkedin', 'LinkedIn', 'https://www.linkedin.com/sharing/share-offsite/?url=' + u) +
      optLink('telegram', 'Telegram', 'https://t.me/share/url?url=' + u + '&text=' + t) +
      optLink('bluesky', 'Bluesky', 'https://bsky.app/intent/compose?text=' + tu) +
      optLink('mastodon', 'Mastodon', 'https://mastodonshare.com/?url=' + u + '&text=' + t) +
      optLink('email', 'Email', 'mailto:?subject=' + n + '&body=' + tu) +
      (IS_MOBILE ? optLink('sms', 'SMS', 'sms:?&body=' + tu) : '') +
      '<button type="button" class="share-opt share-copy"><span class="share-ic">' + IC.copy + '</span><span class="share-lbl">Copier le lien</span></button>'
    );
  }

  // ── Partage du CONTENU d'une alerte (« Soldes d'hiver Steam en cours ») ──────
  // Le texte se suffit à lui-même ; la provenance tient en une ligne discrète.
  var SITE = 'https://labonnealerte.fr';

  // iso : date de déclenchement d'une alerte PASSÉE (jamais partagée comme si elle était en
  // cours) ; absente pour une alerte en cours. Règle identique dans les deux apps.
  function alertText(message, name, iso) {
    var d = iso ? new Date(iso) : null;
    var dated = !!d && !isNaN(d.getTime());
    var body = String(message || '').trim() ||
      (name || 'La Bonne Alerte') + (dated ? ' : alerte déclenchée' : ' : alerte en cours');
    var day = dated ? d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }) : '';
    return body + '\n' + (dated ? 'Alerte du ' + day + ', via labonnealerte.fr' : 'via labonnealerte.fr');
  }

  // Alerte à paramètre du Point : pas de message unique, on nomme les zones concernées.
  function paramMessage(a) {
    var labels = (a.labels || []).filter(function (l, i, all) { return l && all.indexOf(l) === i; });
    if (!labels.length) return '';
    return a.name + ' en cours : ' + labels.join(', ') + ((a.labels || []).length < (a.count || 0) ? '…' : '');
  }

  // Facebook et LinkedIn n'acceptent qu'un lien : absents ici.
  function textOptionsHTML(text) {
    var t = enc(text), u = enc(SITE), msg = enc(text.split('\n')[0]);
    return (
      optLink('whatsapp', 'WhatsApp', 'https://wa.me/?text=' + t) +
      optLink('x', 'X', 'https://twitter.com/intent/tweet?text=' + t) +
      optLink('telegram', 'Telegram', 'https://t.me/share/url?url=' + u + '&text=' + msg) +
      optLink('bluesky', 'Bluesky', 'https://bsky.app/intent/compose?text=' + t) +
      optLink('mastodon', 'Mastodon', 'https://mastodonshare.com/?url=' + u + '&text=' + msg) +
      optLink('email', 'Email', 'mailto:?subject=' + msg + '&body=' + t) +
      (IS_MOBILE ? optLink('sms', 'SMS', 'sms:?&body=' + t) : '') +
      '<button type="button" class="share-opt share-copy"><span class="share-ic">' + IC.copy + '</span><span class="share-lbl">Copier le texte</span></button>'
    );
  }

  // Texte de l'alerte EN COURS d'une source. Connecté : le dernier message reçu (sa zone à
  // lui), sinon Le Point (public). Jamais de rejet : repli sur le nom de l'alerte.
  var pointP = null, mineP = null;
  function getJSON(p) { return p.then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; }); }
  function activeText(id, name) {
    var S = window.LBASession, token = S && S.get();
    if (token && !mineP) mineP = getJSON(S.authFetch('/api/my-alerts/history', token, { headers: { Accept: 'application/json' } }));
    return (token ? mineP : Promise.resolve(null)).then(function (d) {
      var last = ((d && d.events) || []).filter(function (e) { return e.source_id === id && e.event !== 'failed'; })[0];
      if (last && last.event === 'activated' && last.message) return alertText(last.message, name);
      if (!pointP) pointP = getJSON(fetch('/api/le-point', { headers: { Accept: 'application/json' } }));
      return pointP.then(function (p) {
        var a = ((p && p.active) || []).filter(function (x) { return x.id === id; })[0];
        return alertText(a && (a.kind === 'param' ? paramMessage(a) : a.message), name);
      });
    });
  }

  // Remplit une grille de partage (face de carte, volet de la vue liste). Alerte en cours :
  // choix « L'alerte / La fiche », ouvert sur l'alerte. Sinon : le lien de la fiche, comme avant.
  // o : { name, url, id, active, head } ; head : élément qui accueille le choix (sinon avant la grille).
  function fill(grid, o) {
    function link() { grid.innerHTML = optionsHTML(o.name, o.url); bindCopy(grid, o.url); }
    if (!o.active) { link(); return; }
    var sw = document.createElement('span');
    sw.className = 'share-what';
    sw.setAttribute('role', 'group');
    sw.setAttribute('aria-label', 'Que partager ?');
    sw.innerHTML = '<button type="button" aria-pressed="true">L\'alerte</button>' +
      '<button type="button" aria-pressed="false">La fiche</button>';
    if (o.head) o.head.appendChild(sw); else grid.parentNode.insertBefore(sw, grid);
    var btns = sw.querySelectorAll('button'), wanted = 0;
    function pick(i) {
      wanted = i;
      btns[0].setAttribute('aria-pressed', String(i === 0));
      btns[1].setAttribute('aria-pressed', String(i === 1));
      if (i === 1) { link(); return; }
      activeText(o.id, o.name).then(function (text) {
        if (wanted !== 0) return; // l'utilisateur a changé d'avis pendant le chargement
        grid.innerHTML = textOptionsHTML(text);
        bindCopy(grid, text);
      });
    }
    btns[0].addEventListener('click', function () { pick(0); });
    btns[1].addEventListener('click', function () { pick(1); });
    pick(0);
  }

  // Câble le bouton « Copier » dans un conteneur (popover ou face de carte).
  function bindCopy(root, url) {
    var btn = root.querySelector('.share-copy');
    if (!btn) return;
    btn.addEventListener('click', function () {
      var lbl = btn.querySelector('.share-lbl');
      var done = function () { var o = lbl.textContent; lbl.textContent = 'Copié ✓'; setTimeout(function () { lbl.textContent = o; }, 1500); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(done, done);
      else done();
    });
  }

  function open(anchor, name, url) { openPop(anchor, optionsHTML(name, url), url); }
  function openText(anchor, text) { openPop(anchor, textOptionsHTML(text), text); }

  // copied : ce que copie le bouton « Copier » (lien ou texte).
  function openPop(anchor, opts, copied) {
    close(); // un seul à la fois

    pop = document.createElement('div');
    pop.className = 'share-pop';
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', 'Partager');
    pop.innerHTML =
      '<div class="share-pop-head"><span>Partager</span>' +
      '<button type="button" class="share-close" aria-label="Fermer">×</button></div>' +
      '<div class="share-grid">' + opts + '</div>';

    var mobile = window.matchMedia('(max-width: 480px)').matches;
    if (mobile) {
      backdrop = document.createElement('div');
      backdrop.className = 'share-backdrop';
      document.body.appendChild(backdrop);
      pop.classList.add('sheet');
      document.body.appendChild(pop);
    } else {
      pop.classList.add('anchored');
      document.body.appendChild(pop);
      var r = anchor.getBoundingClientRect();
      var top = window.scrollY + r.bottom + 8;
      var left = window.scrollX + r.right - pop.offsetWidth;
      if (left < 8) left = 8;
      var maxLeft = window.scrollX + document.documentElement.clientWidth - pop.offsetWidth - 8;
      if (left > maxLeft) left = maxLeft;
      pop.style.top = top + 'px';
      pop.style.left = left + 'px';
    }

    bindCopy(pop, copied);
    // Fermer × + clic sur une option ferme aussi
    pop.querySelector('.share-close').addEventListener('click', close);
    pop.querySelectorAll('.share-opt:not(.share-copy)').forEach(function (a) {
      a.addEventListener('click', function () { setTimeout(close, 10); });
    });
    if (backdrop) backdrop.addEventListener('click', close);

    escHandler = function (e) { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', escHandler);
    outsideHandler = function (e) {
      if (pop && !pop.contains(e.target) && e.target !== anchor && !anchor.contains(e.target)) close();
    };
    document.addEventListener('mousedown', outsideHandler, true);
  }

  // 9) Grande carte de partage (modale plein écran) : overlay + carte au style du
  // site (radius 24, ombre douce), croix de fermeture, clic hors carte et Échap.
  // Réutilise optionsHTML/bindCopy. Unifie le partage des pages collection / deck
  // partagé / source (remplace les lignes de boutons en ligne et le popover ancré).
  function openModal(name, url) {
    close(); // un seul à la fois
    backdrop = document.createElement('div');
    backdrop.className = 'share-modal-backdrop';
    var card = document.createElement('div');
    card.className = 'share-modal-card';
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');
    card.setAttribute('aria-label', 'Partager');
    card.innerHTML =
      '<button type="button" class="share-modal-close" aria-label="Fermer">✕</button>' +
      '<div class="share-modal-title">Partager</div>' +
      '<div class="share-grid share-modal-grid">' + optionsHTML(name, url) + '</div>';
    backdrop.appendChild(card);
    document.body.appendChild(backdrop);
    pop = card; // pour close()

    bindCopy(card, url);
    card.querySelector('.share-modal-close').addEventListener('click', close);
    card.querySelectorAll('.share-opt:not(.share-copy)').forEach(function (a) {
      a.addEventListener('click', function () { setTimeout(close, 10); });
    });
    // Clic hors carte (sur le fond) ferme.
    backdrop.addEventListener('click', function (e) { if (e.target === backdrop) close(); });
    escHandler = function (e) { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', escHandler);
    // Focus la croix (piégeage léger, accessible).
    var x = card.querySelector('.share-modal-close'); if (x) x.focus();
  }

  // Boutons « partager cette alerte » (frise, Le Point) : le texte est porté par le bouton.
  var SHARE_SVG = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4"/></svg>';
  function textBtnHTML(text) {
    var safe = String(text).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/\n/g, '&#10;');
    return '<button type="button" class="share-btn share-text" aria-label="Partager cette alerte" title="Partager cette alerte" data-text="' + safe + '">' + SHARE_SVG + '</button>';
  }
  document.addEventListener('click', function (e) {
    var b = e.target.closest('.share-text');
    if (!b) return;
    e.preventDefault(); e.stopPropagation();
    openText(b, b.getAttribute('data-text'));
  });

  window.LBAShare = { alertText: alertText, paramMessage: paramMessage, textBtnHTML: textBtnHTML, openText: openText, fill: fill, open: open, openModal: openModal, close: close, optionsHTML: optionsHTML, bindCopy: bindCopy, isMobile: IS_MOBILE };
})();
