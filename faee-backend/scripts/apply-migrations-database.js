#!/usr/bin/env node
/* Apply faee-backend migration files 0005 + 0004 + 0007 to the live Supabase
   Postgres directly (bypassing the SQL Editor entirely).
   Usage: node scripts/apply-migrations-database.js "<connection string>" */

const fs = require('fs');
const path = require('path');
const { Client } = require(require.resolve('pg', { paths: [path.join(__dirname, '..')] }));

const CONN = process.argv[2];
if (!CONN) { console.error('usage: node scripts/apply-migrations-database.js "postgresql://..."'); process.exit(1); }

const files = [
  path.join(__dirname, '..', 'supabase', 'migrations', '0005_legacy_orders_convergence.sql'),
  path.join(__dirname, '..', 'supabase', 'migrations', '0004_payments_cod_razorpay.sql'),
  path.join(__dirname, '..', 'supabase', 'migrations', '0007_stripe_checkout.sql'),
];

(async () => {
  const client = new Client({ connectionString: CONN, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 15000 });
  await client.connect();
  console.log('✓ connected to Postgres');

  /* before-state: let us see exactly what exists */
  const before = await client.query(`
    SELECT n.proname, pg_get_function_identity_arguments(n.oid) AS args
      FROM pg_proc n JOIN pg_namespace x ON x.oid = n.pronamespace
     WHERE x.nspname = 'public' ORDER BY 1`);
  console.log('— public functions BEFORE:', before.rows.map((r) => `${r.proname}(${r.args})`).join(', ') || '(none)');

  const legacyOrders = await client.query(`
    SELECT column_name FROM information_schema.columns
     WHERE table_schema='public' AND table_name='orders' ORDER BY ordinal_position`);
  console.log('— orders columns BEFORE:', legacyOrders.rows.map((r) => r.column_name).join(', '));

  for (const file of files) {
    const sql = fs.readFileSync(file, 'utf8');
    process.stdout.write(`→ applying ${path.basename(file)} (${sql.length} bytes) ... `);
    try {
      const result = await client.query(sql); // one implicit transaction; all-or-nothing
      const tag = Array.isArray(result) ? `${result.length} statements` : 'ok';
      console.log(`✓ SUCCESS — ${tag}`);
    } catch (err) {
      console.log(`✗ FAILED`);
      console.log(`   PostgreSQL: ${err.message}`);
      if (err.position) {
        const upto = sql.slice(0, err.position - 1);
        const lineNo = upto.split('\n').length;
        const line = sql.split('\n')[lineNo - 1];
        console.log(`   at character ${err.position} (line ${lineNo}): ${String(line).trim().slice(0, 160)}`);
      }
      await client.end();
      process.exit(2);
    }
  }

  /* after-state */
  const after = await client.query(`
    SELECT n.proname, pg_get_function_identity_arguments(n.oid) AS args,
           pg_get_function_result(n.oid) AS result
      FROM pg_proc n JOIN pg_namespace x ON x.oid = n.pronamespace
     WHERE x.nspname = 'public' ORDER BY 1`);
  console.log('— public functions AFTER:', after.rows.map((r) => `${r.proname}(${r.args}) → ${r.result}`).join(', ') || '(none)');

  /* legacy-generation overloads would confuse PostgREST's overload
     resolution — keep only the 0004 (COD) / 0007 (Stripe) signatures */
  const TARGET = {
    quote_order: 'p_items jsonb',
    create_cod_order: 'p_user_id uuid, p_items jsonb, p_customer jsonb, p_shipping jsonb',
    create_stripe_pending_order: 'p_user_id uuid, p_items jsonb, p_customer jsonb, p_shipping jsonb',
    attach_stripe_session_id: 'p_order_id uuid, p_session_id text',
    cancel_stripe_pending_order: 'p_order_id uuid',
    finalize_stripe_order: 'p_order_id uuid, p_session_id text, p_payment_intent_id text',
  };
  for (const [fn, expected] of Object.entries(TARGET)) {
    const over = await client.query(`
      SELECT n.oid, pg_get_function_identity_arguments(n.oid) AS args
        FROM pg_proc n
       WHERE n.proname = $1 AND n.pronamespace = 'public'::regnamespace`,
      [fn]);
    for (const row of over.rows) {
      if (row.args.replace(/\s+/g, ' ').trim() !== expected) {
        await client.query(`DROP FUNCTION public.${fn}(${row.args}) CASCADE`);
        console.log(`✓ dropped legacy overload ${fn}(${row.args}) CASCADE`);
      }
    }
  }

  /* refresh the API's schema cache immediately */
  await client.query(`NOTIFY pgrst, 'reload schema';`);
  console.log('✓ PostgREST schema cache reload notified');

  await client.end();
  console.log('ALL MIGRATIONS APPLIED');
})().catch((e) => { console.error('CONNECTION FAILED:', e.message); process.exit(3); });
