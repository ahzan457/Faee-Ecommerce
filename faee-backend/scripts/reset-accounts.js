#!/usr/bin/env node
/* ============================================================
   FAEE — Account & Credential Maintenance
   Uses the same Supabase service-role API as the backend, so it works
   even when the direct Postgres host is not reachable. Never prints or
   exports password hashes.

   Commands:
     list
         Show every profile with order/cart counts and TEST tags.

     purge-test [--with-orders] [--dry-run] [--yes]
         Delete synthetic test/QA accounts (qa-*, smoke-test-*, ui*, diag*,
         probe.* and @faee.test / @faee-testing.local / @faee.local /
         @faee-ui-test.dev). Accounts that own orders are skipped unless
         --with-orders is passed (then their synthetic orders + items are
         removed too, respecting the orders.user_id ON DELETE RESTRICT FK).

     purge-empty [--dry-run] [--yes]
         Delete customer accounts that have never placed an order. Their
         saved cart lines are removed by ON DELETE CASCADE.

     purge-all [--with-orders] [--dry-run] [--yes]
         Delete every customer account. Admin profiles are never touched.

     delete <email> [<email> ...] [--with-orders] [--dry-run] [--yes]
         Delete specific accounts by email.

     reset <email> [<email> ...] [--password <StrongPass1>] [--dry-run]
         Replace the account's bcrypt password hash with a freshly hashed
         password and bump token_version (revokes every existing session).
         Without --password a strong random password is generated/printed
         once. Reset never deletes the account or its order history.

   Examples:
     node scripts/reset-accounts.js list
     node scripts/reset-accounts.js purge-test --with-orders --yes
     node scripts/reset-accounts.js purge-empty --yes
     node scripts/reset-accounts.js reset user@example.com --password 'FreshPass2026'
   ============================================================ */

'use strict';

const path = require('path');
const crypto = require('crypto');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const bcrypt = require('bcryptjs');
const { createClient } = require('@supabase/supabase-js');

const BCRYPT_COST = 12;
const SUPABASE_URL = String(process.env.SUPABASE_URL || '').trim();
const SERVICE_KEY = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();

if (!SUPABASE_URL || !SERVICE_KEY) {
  console.error('✗ SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set in faee-backend/.env');
  process.exit(1);
}

const supabase = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
});

const TEST_PATTERNS = [
  /@(?:[a-z0-9-]+\.)?faee\.test$/i,
  /@faee-testing\.local$/i,
  /@faee-ui-test\.dev$/i,
  /@faee\.local$/i,
  /^smoke-test-/i,
  /^ui\d*-/i,
  /^qa(?:[-+.]|$)/i,
  /^diag\d+@/i,
  /^probe\.faee\.tester@example\.com$/i,
];

const isTestEmail = (email) => TEST_PATTERNS.some((re) => re.test(String(email || '')));
const isCustomer = (profile) => !profile.role || profile.role === 'customer';

function strongPasswordError(password) {
  if (typeof password !== 'string') return 'Password must be text';
  if (password.length < 8) return 'Password must be at least 8 characters';
  if (password.length > 128) return 'Password must not exceed 128 characters';
  if (!/[A-Z]/.test(password)) return 'Password must include at least one uppercase letter';
  if (!/[a-z]/.test(password)) return 'Password must include at least one lowercase letter';
  if (!/\d/.test(password)) return 'Password must include at least one digit';
  return null;
}

function generateStrongPassword() {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const all = `${upper}${lower}${digits}`;
  const pick = (chars) => chars[crypto.randomInt(0, chars.length)];
  const chars = [pick(upper), pick(lower), pick(digits)];
  while (chars.length < 16) chars.push(pick(all));
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(0, i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

function parseArgs(argv) {
  const opts = { command: null, targets: [], flags: new Set(), password: undefined };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--password') {
      opts.password = argv[i + 1];
      i += 1;
      if (opts.password === undefined) throw new Error('--password requires a value');
      continue;
    }
    if (arg.startsWith('--password=')) {
      opts.password = arg.slice('--password='.length);
      continue;
    }
    if (arg === '--list') { opts.command = 'list'; continue; }
    if (arg === '--help' || arg === '-h') { opts.command = 'help'; continue; }
    if (arg === '--with-orders' || arg === '--yes' || arg === '--dry-run') {
      opts.flags.add(arg.slice(2));
      continue;
    }
    if (arg.startsWith('--')) throw new Error(`Unknown option: ${arg}`);
    if (!opts.command) opts.command = arg.toLowerCase();
    else opts.targets.push(arg.trim().toLowerCase());
  }
  return opts;
}

function usage() {
  console.log(`FAEE account maintenance

  node scripts/reset-accounts.js list
  node scripts/reset-accounts.js purge-test [--with-orders] [--dry-run] [--yes]
  node scripts/reset-accounts.js purge-empty [--dry-run] [--yes]
  node scripts/reset-accounts.js purge-all [--with-orders] [--dry-run] [--yes]
  node scripts/reset-accounts.js delete <email> [<email> ...] [--with-orders] [--dry-run] [--yes]
  node scripts/reset-accounts.js reset <email> [<email> ...] [--password <StrongPass1>] [--dry-run]

Destructive deletions require --yes (or use --dry-run to preview).
`);
}

async function loadState() {
  const { data: profiles, error: pErr } = await supabase
    .from('profiles')
    .select('id, email, full_name, role, token_version, created_at, updated_at')
    .order('created_at', { ascending: true });
  if (pErr) throw new Error(`profiles select failed: ${pErr.message}`);

  const { data: orders, error: oErr } = await supabase
    .from('orders')
    .select('id, user_id');
  if (oErr) throw new Error(`orders select failed: ${oErr.message}`);

  const { data: carts, error: cErr } = await supabase
    .from('cart_items')
    .select('id, user_id');
  if (cErr) throw new Error(`cart_items select failed: ${cErr.message}`);

  const orderCount = {};
  for (const row of orders || []) orderCount[row.user_id] = (orderCount[row.user_id] || 0) + 1;
  const cartCount = {};
  for (const row of carts || []) cartCount[row.user_id] = (cartCount[row.user_id] || 0) + 1;

  return (profiles || []).map((profile) => ({
    ...profile,
    orders: orderCount[profile.id] || 0,
    cart: cartCount[profile.id] || 0,
    test: isTestEmail(profile.email),
  }));
}

function printTable(profiles) {
  if (!profiles.length) {
    console.log('No profiles found.');
    return;
  }
  const rows = profiles.map((p) => ({
    email: p.email,
    role: p.role || 'customer',
    orders: p.orders,
    cart: p.cart,
    tag: p.test ? 'TEST' : '',
    created: String(p.created_at || '').slice(0, 10),
  }));
  const widths = {
    email: Math.max(5, ...rows.map((r) => r.email.length)),
    role: Math.max(4, ...rows.map((r) => r.role.length)),
    orders: 6,
    cart: 4,
    tag: 4,
  };
  const line = (r) => [
    r.email.padEnd(widths.email),
    r.role.padEnd(widths.role),
    String(r.orders).padStart(widths.orders),
    String(r.cart).padStart(widths.cart),
    r.tag.padEnd(widths.tag),
    r.created,
  ].join('  ');
  console.log(line({ email: 'EMAIL', role: 'ROLE', orders: 'ORDERS', cart: 'CART', tag: 'TAG', created: 'CREATED' }));
  console.log(line({ email: '-'.repeat(widths.email), role: '-'.repeat(widths.role), orders: '-'.repeat(6), cart: '-'.repeat(4), tag: '----', created: '----------' }));
  for (const r of rows) console.log(line(r));
}

async function deleteProfile(profile, { withOrders, dryRun }) {
  if (profile.orders > 0 && !withOrders) {
    return { deleted: false, reason: `owns ${profile.orders} order(s) — pass --with-orders to purge them too` };
  }
  if (dryRun) {
    return { deleted: true, dryRun: true, orders: profile.orders, cart: profile.cart };
  }

  if (profile.orders > 0) {
    const { error: orderErr } = await supabase.from('orders').delete().eq('user_id', profile.id);
    if (orderErr) throw new Error(`delete orders for ${profile.email}: ${orderErr.message}`);
  }
  if (profile.cart > 0) {
    const { error: cartErr } = await supabase.from('cart_items').delete().eq('user_id', profile.id);
    if (cartErr) throw new Error(`delete cart for ${profile.email}: ${cartErr.message}`);
  }
  const { error: profileErr, count } = await supabase
    .from('profiles')
    .delete({ count: 'exact' })
    .eq('id', profile.id);
  if (profileErr) throw new Error(`delete profile ${profile.email}: ${profileErr.message}`);
  if (count === 0) throw new Error(`delete profile ${profile.email}: no row removed`);
  return { deleted: true, orders: profile.orders, cart: profile.cart };
}

async function runDeletion(label, candidates, opts, requireYes = true) {
  const dryRun = opts.flags.has('dry-run');
  const withOrders = opts.flags.has('with-orders');
  const confirmed = opts.flags.has('yes');

  if (!candidates.length) {
    console.log(`No accounts match ${label}.`);
    return 0;
  }

  console.log(`\n${label} — ${candidates.length} account(s):`);
  printTable(candidates);

  if (requireYes && !confirmed && !dryRun) {
    console.log('\nRefusing to delete without --yes. Preview only; nothing was changed.');
    return 1;
  }
  if (dryRun) console.log('\n--dry-run: nothing will be changed.');

  let deleted = 0;
  let skipped = 0;
  for (const profile of candidates) {
    // eslint-disable-next-line no-await-in-loop
    const result = await deleteProfile(profile, { withOrders, dryRun });
    if (result.deleted) {
      deleted += 1;
      console.log(`  ✓ ${dryRun ? 'would delete' : 'deleted'} ${profile.email} (orders: ${result.orders}, cart lines: ${result.cart})`);
    } else {
      skipped += 1;
      console.log(`  • skipped ${profile.email}: ${result.reason}`);
    }
  }
  console.log(`\n${dryRun ? 'Would delete' : 'Deleted'} ${deleted}/${candidates.length} account(s)${skipped ? ` · skipped ${skipped} (use --with-orders to include order-owning accounts)` : ''}.`);
  return 0;
}

async function runReset(profiles, targets, opts) {
  if (!targets.length) {
    console.error('reset requires at least one email address.');
    return 1;
  }
  const dryRun = opts.flags.has('dry-run');
  if (opts.password !== undefined) {
    const problem = strongPasswordError(opts.password);
    if (problem) {
      console.error(`✗ --password rejected: ${problem}`);
      return 1;
    }
  }

  let failures = 0;
  for (const email of targets) {
    const profile = profiles.find((p) => String(p.email || '').toLowerCase() === email);
    if (!profile) {
      console.error(`  ✗ ${email}: no account exists for this email`);
      failures += 1;
      continue;
    }
    const password = opts.password !== undefined ? opts.password : generateStrongPassword();
    const nextVersion = (Number(profile.token_version) || 0) + 1;
    if (dryRun) {
      console.log(`  • would reset ${profile.email} (token_version ${profile.token_version || 0} → ${nextVersion})`);
      continue;
    }
    // eslint-disable-next-line no-await-in-loop
    const passwordHash = await bcrypt.hash(password, BCRYPT_COST);
    // eslint-disable-next-line no-await-in-loop
    const { data, error } = await supabase
      .from('profiles')
      .update({ password_hash: passwordHash, token_version: nextVersion })
      .eq('id', profile.id)
      .select('id, email')
      .single();
    if (error || !data) {
      console.error(`  ✗ ${email}: ${(error && error.message) || 'no row updated'}`);
      failures += 1;
      continue;
    }
    console.log(`  ✓ Reset ${profile.email} · sessions revoked (token_version ${nextVersion})`);
    if (opts.password === undefined) {
      console.log(`    temporary password (shown once): ${password}`);
    }
  }
  if (!dryRun) console.log('\nUse the new password on SIGN IN, or run CREATE ACCOUNT with the same email to choose another.');
  return failures > 0 ? 1 : 0;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.command || opts.command === 'help') {
    usage();
    return 0;
  }

  const profiles = await loadState();

  switch (opts.command) {
    case 'list': {
      printTable(profiles);
      console.log(`\n${profiles.length} account(s) · ${profiles.filter((p) => p.test).length} test account(s).`);
      return 0;
    }
    case 'purge-test': {
      const candidates = profiles.filter((p) => p.test && isCustomer(p));
      return runDeletion('Test accounts', candidates, opts);
    }
    case 'purge-empty': {
      const candidates = profiles.filter((p) => isCustomer(p) && p.orders === 0);
      return runDeletion('Empty customer accounts (no orders)', candidates, opts);
    }
    case 'purge-all': {
      const candidates = profiles.filter((p) => isCustomer(p));
      return runDeletion('All customer accounts', candidates, opts);
    }
    case 'delete': {
      if (!opts.targets.length) {
        console.error('delete requires at least one email address.');
        return 1;
      }
      const wanted = new Set(opts.targets);
      const candidates = profiles.filter((p) => wanted.has(String(p.email || '').toLowerCase()));
      const missing = [...wanted].filter((email) => !profiles.some((p) => String(p.email || '').toLowerCase() === email));
      for (const email of missing) console.error(`  • not found: ${email}`);
      return runDeletion('Selected accounts', candidates, opts);
    }
    case 'reset': {
      return runReset(profiles, opts.targets, opts);
    }
    default:
      console.error(`Unknown command: ${opts.command}`);
      usage();
      return 1;
  }
}

main()
  .then((code) => process.exit(code || 0))
  .catch((err) => {
    console.error(`✗ ${err && err.message ? err.message : String(err)}`);
    process.exit(1);
  });
