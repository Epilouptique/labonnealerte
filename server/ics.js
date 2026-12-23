// Rendu iCalendar (RFC 5545) du canal agenda. Fonction pure, aucune dépendance.
'use strict';
const { dayKey } = require('./calendar-entries');

const esc = (s) => String(s == null ? '' : s)
  .replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,')
  .replace(/\r\n|\r|\n/g, '\\n').replace(/[\u0000-\u001f\u007f]/g, '');
const utc = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const day = (d) => dayKey(d).replace(/-/g, '');

// Lignes de 75 OCTETS au plus, sans couper un caractère UTF-8 (accents, emoji).
function fold(line) {
  const out = [];
  let cur = '', size = 0;
  for (const ch of line) {
    const n = Buffer.byteLength(ch);
    if (size + n > 75) { out.push(cur); cur = ' '; size = 1; }
    cur += ch; size += n;
  }
  out.push(cur);
  return out.join('\r\n');
}

const describe = (e) => [e.description, e.url].filter(Boolean).join('\n\n');

function renderIcs(entries, now = new Date()) {
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//LaBonneAlerte//Agenda//FR', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'NAME:LaBonneAlerte', 'X-WR-CALNAME:LaBonneAlerte', 'X-WR-TIMEZONE:Europe/Paris',
    'REFRESH-INTERVAL;VALUE=DURATION:PT1H', 'X-PUBLISHED-TTL:PT1H',
  ];
  for (const e of entries) {
    lines.push('BEGIN:VEVENT', `UID:${e.uid}@labonnealerte.fr`, `DTSTAMP:${utc(now)}`);
    if (e.all_day) lines.push(`DTSTART;VALUE=DATE:${day(e.starts_at)}`, `DTEND;VALUE=DATE:${day(e.ends_at)}`);
    else lines.push(`DTSTART:${utc(e.starts_at)}`, `DTEND:${utc(e.ends_at)}`);
    lines.push(`SUMMARY:${esc(e.title)}`);
    const text = describe(e);
    if (text) lines.push(`DESCRIPTION:${esc(text)}`);
    if (/^https?:\/\/\S+$/.test(e.url || '')) lines.push(`URL:${e.url}`);
    lines.push('TRANSP:TRANSPARENT', 'END:VEVENT'); // jamais « occupé »
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

module.exports = { renderIcs, describe };
