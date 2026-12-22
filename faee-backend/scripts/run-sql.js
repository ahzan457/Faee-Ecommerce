#!/usr/bin/env node
/* Execute one or more SQL files against the live Supabase Postgres.
   Usage: node scripts/run-sql.js "postgresql://..." file1.sql [file2.sql …] */

const fs = require('fs');
const path = require('path');
const { Client } = require(require.resolve('pg', { paths: [path.join(__dirname, '..')] }));

/* connection string: CLI arg, or fall back to .env's DATABASE_URL */
function resolveConn() {
  const arg = process.argv[2];
  const looksLikeConn = /^postgres(ql)?:\/\//.test(arg || '');
  const envFile = fs.readFileSync(path.join(__dirname, '..', '.env'), 'utf8');
  const hit = envFile.match(/^DATABASE_URL=(.+)$/m);
  if (!looksLikeConn && !(arg && arg === '.')) {
    console.error('first argument must be a postgres:// connection string or "." to use .env DATABASE_URL');
    process.exit(1);
  }
  if (!hit) { console.error('no DATABASE_URL in .env — pass the connection string as an argument'); process.exit(1); }
  return looksLikeConn ? arg : hit[1].trim();
}
const CONN = resolveConn();
/* files start after the resolved connection arg: arg0 = conn ('.' = from .env) */
const FILES = process.argv.slice(process.argv[2] === '.' ? 3 : 3);
if (!CONN || !FILES.length) { console.error('usage: node scripts/run-sql.js ["pg-connection-string" — optional, else .env DATABASE_URL] file.sql [more.sql …]'); process.exit(1); }

(async () => {
  const client = new Client({ connectionString: CONN, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 15000 });
  await client.connect();
  console.log('✓ connected to Postgres');

  for (const file of FILES) {
    const sql = fs.readFileSync(file, 'utf8');
    process.stdout.write(`→ ${file} ... `);
    try {
      const result = await client.query(sql);
      const rows = Array.isArray(result) ? result.reduce((n, r) => n + r.rowCount || 0, 0) : result.rowCount;
      console.log(`✓ SUCCESS${rows ? ` (${rows} rows touched)` : ''}`);
      if (Array.isArray(result)) for (const r of result) for (const row of r.rows || []) console.log('  ', JSON.stringify(row));
      else for (const row of result.rows || []) console.log('  ', JSON.stringify(row));
    } catch (err) {
      console.log('✗ FAILED');
      console.log(`   PostgreSQL: ${err.message}`);
      if (err.position) console.log(`   at character ${err.position}`);
      console.log(`   detail: ${err.detail || '(none)'} · line ${err.line || '?'} · routine ${err.routine || '?'}`);
      await client.end();
      process.exit(2);
    }
  }

  await client.query(`NOTIFY pgrst, 'reload schema';`);
  console.log('✓ PostgREST schema cache reload notified');
  await client.end();
})().catch((e) => { console.error('CONNECTION FAILED:', e.message); process.exit(3); });
