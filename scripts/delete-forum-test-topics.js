// ─────────────────────────────────────────────────────────────────────────────
// Suppression DÉFINITIVE de sujets de test du forum, repérés par titre EXACT.
//
//   node scripts/delete-forum-test-topics.js --check     (lecture seule, défaut)
//   node scripts/delete-forum-test-topics.js --apply     (suppression réelle)
//
// Titres visés : constante TITRES ci-dessous (égalité stricte, sensible à la casse).
// Les messages (forum_posts) et signalements (forum_reports) partent en
// ON DELETE CASCADE. Le script vérifie aussi, dans le catalogue PostgreSQL,
// qu'aucune autre table ne référence forum_topics / forum_posts avant d'écrire.
// Toute l'écriture tient dans une transaction : DELETE avec WHERE id = ANY($1)
// sur les ids listés au --check, et ROLLBACK si le nombre supprimé diffère.
// ─────────────────────────────────────────────────────────────────────────────

require('dotenv').config();
const { pool } = require('../server/db');

const TITRES = ['test123', 'Test 1']; // « Test1 » demandé = « Test 1 » en base (#2)
const APPLY = process.argv.includes('--apply');

(async () => {
  const client = await pool.connect();
  try {
    console.log(`=== Sujets de test du forum (${APPLY ? 'APPLY' : 'CHECK, lecture seule'}) ===\n`);

    const refs = await client.query(`
      SELECT conrelid::regclass::text AS tbl, confrelid::regclass::text AS ref, confdeltype
        FROM pg_constraint
       WHERE contype = 'f' AND confrelid IN ('forum_topics'::regclass, 'forum_posts'::regclass)`);
    console.log('Clés étrangères vers le forum :');
    for (const r of refs.rows) console.log(`  ${r.tbl} -> ${r.ref} (on delete ${r.confdeltype === 'c' ? 'CASCADE' : r.confdeltype})`);
    const nonCascade = refs.rows.filter((r) => r.confdeltype !== 'c');

    const topics = await client.query(
      `SELECT id, category, title, slug, author_subscriber_id, reply_count, created_at
         FROM forum_topics WHERE title = ANY($1::text[]) ORDER BY id`, [TITRES]);
    if (!topics.rows.length) { console.log('\nAucun sujet trouvé : rien à faire.'); return; }
    const ids = topics.rows.map((t) => t.id);
    console.log('\nSujets visés :');
    for (const t of topics.rows) console.log(`  #${t.id} [${t.category}] « ${t.title} » /${t.slug} auteur=${t.author_subscriber_id} réponses=${t.reply_count} ${t.created_at.toISOString()}`);

    const posts = await client.query(
      `SELECT topic_id, COUNT(*)::int AS n FROM forum_posts WHERE topic_id = ANY($1::bigint[]) GROUP BY topic_id`, [ids]);
    const reports = await client.query(
      `SELECT COUNT(*)::int AS n FROM forum_reports r JOIN forum_posts p ON p.id = r.post_id
        WHERE p.topic_id = ANY($1::bigint[])`, [ids]);
    for (const p of posts.rows) console.log(`  messages du sujet #${p.topic_id} : ${p.n}`);
    console.log(`  signalements liés : ${reports.rows[0].n}`);
    const totalAvant = (await client.query('SELECT COUNT(*)::int AS n FROM forum_topics')).rows[0].n;
    console.log(`\nSujets au total avant : ${totalAvant}`);

    if (nonCascade.length) {
      console.log('\nARRÊT : une clé étrangère sans CASCADE référence le forum, à traiter à la main.');
      process.exitCode = 1; return;
    }
    if (!APPLY) { console.log('\nMode check : rien n\'a été écrit. Relancer avec --apply.'); return; }

    await client.query('BEGIN');
    const del = await client.query(
      'DELETE FROM forum_topics WHERE id = ANY($1::bigint[]) AND title = ANY($2::text[]) RETURNING id', [ids, TITRES]);
    if (del.rowCount !== ids.length) {
      await client.query('ROLLBACK');
      console.log(`\nROLLBACK : ${del.rowCount} ligne(s) au lieu de ${ids.length}.`);
      process.exitCode = 1; return;
    }
    await client.query('COMMIT');
    console.log(`\nSupprimés : ${del.rows.map((r) => '#' + r.id).join(', ')}`);

    // Vérification après coup.
    const reste = await client.query('SELECT COUNT(*)::int AS n FROM forum_topics WHERE title = ANY($1::text[])', [TITRES]);
    const orphPosts = await client.query('SELECT COUNT(*)::int AS n FROM forum_posts WHERE topic_id = ANY($1::bigint[])', [ids]);
    const totalApres = (await client.query('SELECT COUNT(*)::int AS n FROM forum_topics')).rows[0].n;
    const incoherents = await client.query(`
      SELECT t.id, t.reply_count, COUNT(p.id)::int AS posts
        FROM forum_topics t LEFT JOIN forum_posts p ON p.topic_id = t.id
       GROUP BY t.id HAVING t.reply_count <> GREATEST(COUNT(p.id) - 1, 0)`);
    console.log(`Restants avec ces titres : ${reste.rows[0].n} | messages orphelins : ${orphPosts.rows[0].n}`);
    console.log(`Sujets au total : ${totalAvant} -> ${totalApres}`);
    console.log(`Sujets dont reply_count ≠ messages - 1 : ${incoherents.rows.length}`
      + (incoherents.rows.length ? ' ' + JSON.stringify(incoherents.rows) : ''));
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch (_) { /* pas de transaction ouverte */ }
    console.error(e); process.exitCode = 1;
  } finally {
    client.release(); await pool.end();
  }
})();
