// Sources CALCULÉES (calendar-factory) exposant upcoming() : liste partagée par
// « Le Point » et par le canal agenda. Chargée une fois, lecture seule.
'use strict';
const fs = require('fs');
const path = require('path');

function loadCalendarSources() {
  const dir = path.join(__dirname, '..');
  const out = [];
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.js')) continue;
    try {
      const m = require(path.join(dir, f));
      if (m && m.id && typeof m.upcoming === 'function') out.push(m);
    } catch (e) { /* module non chargeable : ignoré */ }
  }
  return out;
}

module.exports = { CALENDAR_SOURCES: loadCalendarSources() };
