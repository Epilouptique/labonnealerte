/* timeline.js — timeline verticale réutilisable (page statut + home historique).
   window.LBATimeline.render(el, events) où events = [{ event, message, created_at }]. */

(function () {
  'use strict';

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function fmt(d) {
    try {
      return d.toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    } catch (e) { return d.toISOString(); }
  }

  // Barres d'uptime (page statut + « i » de la vue liste) : un seul rendu partagé
  // → aucune duplication de la logique/markup entre source.js et list-view.js.
  var UPTIME_LABEL = { calm: 'Calme', active: 'Alerte active', failed: 'Incident de surveillance', nodata: 'Pas de données' };
  function uptimeBars(days) {
    return (days || []).map(function (d) {
      return '<span class="uptime-bar u-' + esc(d.status) + '" title="' + esc(d.date) +
        ' · ' + esc(UPTIME_LABEL[d.status] || d.status) + '"></span>';
    }).join('');
  }

  function meta(ev) {
    if (ev === 'activated') return { cls: 'act', title: 'Alerte déclenchée' };
    if (ev === 'deactivated') return { cls: 'calm', title: 'Retour au calme' };
    return { cls: 'fail', title: 'Incident de surveillance' };
  }

  // options : { sourceName } pour préfixer l'entrée (home multi-sources) ; { shareName } :
  // nom de l'alerte pour le partage seul, sans l'afficher (page statut).
  function render(el, events, options) {
    if (!el) return;
    options = options || {};
    if (!events || !events.length) {
      el.innerHTML = '<p class="tl-empty">Aucun événement enregistré pour l\'instant.</p>';
      return;
    }
    // Dernier événement de chaque source : s'il est « déclenché », l'alerte est encore en
    // cours et se partage sans date ; les autres sont datées (alertes passées).
    var seen = {};
    var html = '<ul class="tl">' + events.map(function (ev) {
      var m = meta(ev.event);
      var when = fmt(new Date(ev.created_at));
      var srcName = ev.source_name || options.sourceName;
      var src = srcName ? '<span class="tl-src">' + esc(srcName) + '</span> — ' : '';
      var quote = (ev.event === 'activated' && ev.message)
        ? '<div class="tl-quote">« ' + esc(ev.message) + ' »</div>' : '';
      var share = '';
      if (ev.event !== 'failed') {
        var key = ev.source_name || '';
        var past = !!seen[key];
        seen[key] = true;
        if (ev.event === 'activated' && window.LBAShare) {
          share = LBAShare.textBtnHTML(LBAShare.alertText(ev.message, srcName || options.shareName, past ? ev.created_at : null));
        }
      }
      return '<li class="tl-item ' + m.cls + '"><span class="tl-dot"></span>' +
        '<div class="tl-body"><div class="tl-head">' + src + m.title +
        ' <span class="tl-when">' + when + '</span></div>' + quote + '</div>' + share + '</li>';
    }).join('') + '</ul>';
    el.innerHTML = html;
  }

  window.LBATimeline = { render: render, uptimeBars: uptimeBars, UPTIME_LABEL: UPTIME_LABEL };
})();
