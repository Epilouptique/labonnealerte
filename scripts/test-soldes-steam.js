// scripts/test-soldes-steam.js — aucune base, aucun envoi.
// Rejoue de vrais titres du blog Steam (2022-2026).
// Usage : node scripts/test-soldes-steam.js [--live]
const assert = require('assert');
const { check, parseLaunch, currentSale } = require('../server/sources/soldes-steam');

const post = (iso, title, contents = '') => ({ date: Date.parse(iso) / 1000, title, contents });
const day = (d) => d && d.toISOString().slice(0, 16);

const winter26 = post('2026-12-17T18:38:50Z', 'The Steam Winter Sale is here!',
  "over two weeks of deals! From now through January 4th at 10 a.m. PT you'll find discounts");
const launches = [
  [winter26, '2027-01-04T18:00'],
  [post('2026-10-01T17:11:37Z', 'Steam Autumn Sale is here!', 'All week long'), '2026-10-08T17:11'],
  [post('2026-06-25T17:21:01Z', 'The Summer Sale has begun!', 'From now through July 9th at 10 a.m. Pacific'), '2026-07-09T17:00'],
  [post('2026-03-19T17:12:19Z', 'The Steam Spring Sale is blooming with deals!', 'a great time to shop'), '2026-03-26T17:12'],
  [post('2025-12-18T18:14:52Z', 'Steam Winter Sale is here!', 'is December 18th 2025 through January 5th 2026.'), '2026-01-05T18:00'],
  [post('2023-03-16T17:26:13Z', 'On NOW: The Steam Spring Sale!', 'From March 16th - March 23rd at 10am Pacific'), '2023-03-23T17:26'],
];
for (const [p, until] of launches) {
  const s = parseLaunch(p);
  assert(s, `devrait être un lancement : ${p.title}`);
  assert.strictEqual(day(s.until), until, p.title);
}

const ignored = [
  post('2026-11-26T18:20:05Z', 'Black Friday discounts abound!', 'between now and November 30th'),
  post('2023-12-15T20:43:19Z', 'Steam Winter Sale is coming, along with voting in the Steam Awards'),
  post('2023-11-17T21:16:37Z', 'The Steam Autumn Sale is just a few days away!'),
  post('2022-11-17T18:52:21Z', 'The Steam Autumn Sale is almost here!'),
  post('2022-12-15T20:03:17Z', '‘Tis the Season for the Steam Winter Sale!', 'December 22nd at 10am PST through January 5, 2023'),
  post('2021-07-07T15:05:57Z', 'Last Chance to Save in the Steam Summer Sale'),
  post('2022-03-14T17:03:09Z', 'Steam JRPG Sale Is Now Live!', 'Now through March 21'),
];
for (const p of ignored) assert.strictEqual(parseLaunch(p), null, `à ignorer : ${p.title}`);

const at = (iso) => currentSale([winter26, ...ignored], new Date(iso));
assert.strictEqual(at('2026-12-17T18:00:00Z'), null);
assert.strictEqual(at('2026-12-24T10:00:00Z').season, 'winter');
assert.strictEqual(at('2027-01-04T18:00:00Z'), null);
// Second billet pendant la même solde : since inchangé, pas de nouvel épisode.
const second = post('2026-12-22T18:00:00Z', 'The Steam Winter Sale is on now!');
assert.strictEqual(+currentSale([second, winter26], new Date('2026-12-24T10:00:00Z')).since, winter26.date * 1000);
console.log('test-soldes-steam : OK');

if (process.argv.includes('--live')) check().then((r) => console.log(r));
