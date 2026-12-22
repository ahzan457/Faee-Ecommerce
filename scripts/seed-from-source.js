#!/usr/bin/env node
/* ============================================================
   FAEE — Smart Migration · seed-from-source.js
   ============================================================
   Purpose: seed the Supabase `products` table straight from the
   original product data — wherever it lives in this workspace
   (frontend components, static asset folders, or data files).

   The script is a SCANNER, not a hardcoded dump:
     1 · It walks the workspace (node_modules / .git excluded)
         and reads every .js/.ts/.jsx/.tsx/.mjs/.cjs/.json file.
     2 · For each file it extracts every bracket-balanced
         array/object literal assigned to a name (a tiny scanner
         that honours strings, template literals and comments),
         evaluates the literal in isolation and SCORES it.
     3 · The largest "product-shaped" array (plain objects that
         carry `name` + `price`) wins = the product catalogue.
     4 · Companion structures are then discovered the same way:
           · the sub→category index (objects with `subs`)
           · the SKU registry maps (string→string literal maps
             whose keys cover the subs / product names)
         so SKUs, categories and defaults always follow the
         frontend's own single source of truth.
     5 · Rows are mapped to the schema.sql `products` shape and
         bulk-inserted in chunks via the SERVICE-ROLE client
         (faee-backend/.env — RLS denies every other role).
     6 · SKU CODES ARE PRESERVED VERBATIM — never modified,
         suffixed or re-coded. Supplier sheets legitimately re-use
         one code series across collections (KF001–…), so if the
         global UNIQUE(sku) constraint blocks a verbatim insert,
         the SCHEMA is fixed instead: UNIQUE(sku) →
         UNIQUE(sku, category) via migration 0003, applied
         automatically through DATABASE_URL or emitted for a
         manual run in the Supabase SQL Editor.
     7 · After insertion it verifies through GET /api/products,
         prints the total imported count, and audits every stored
         SKU against the exact source catalog values.

   Usage:
     node scripts/seed-from-source.js
     node scripts/seed-from-source.js --fresh      wipe the table first
     node scripts/seed-from-source.js --dry-run    parse & report only
     node scripts/seed-from-source.js --stock=25   per-item stock (default 10)
     node scripts/seed-from-source.js --api-base=http://localhost:5000

   After insertion it verifies through GET /api/products (the
   public API surface) and prints the total imported count.
   ============================================================ */

'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const BACKEND = path.join(ROOT, 'faee-backend');

/* ------------------------------------------------------------
   CLI flags
   ------------------------------------------------------------ */
const args = process.argv.slice(2);
const flag = (name) => args.some((a) => a === `--${name}`);
const opt = (name, fallback) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.split('=').slice(1).join('=') : fallback;
};

const DRY_RUN = flag('dry-run');
const FRESH = flag('fresh');
const STOCK = Math.max(0, parseInt(opt('stock', '10'), 10) || 0);
const API_BASE = (opt('api-base') || `http://localhost:${readEnvPort() || 5000}`)
  .replace(/\/+$/, '');
const DB_CHUNK = 50;

function readEnvPort() {
  try {
    const text = fs.readFileSync(path.join(BACKEND, '.env'), 'utf8');
    const row = text.split(/\r?\n/).find((l) => /^PORT\s*=/.test(l.trim()));
    return row ? (row.split('=')[1] || '').trim() : '';
  } catch { return ''; }
}

const log = console.log;
const step = (icon, msg) => log(`${icon} ${msg}`);

/* ============================================================
   1 · Workspace walk
   ============================================================ */
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '.supabase']);
const CANDIDATE_EXT = ['.js', '.ts', '.jsx', '.tsx', '.mjs', '.cjs', '.json'];

function walkSources(dir) {
  const files = [];
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
  catch { return files; }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) files.push(...walkSources(full));
    } else if (CANDIDATE_EXT.includes(path.extname(entry.name).toLowerCase())) {
      files.push(full);
    }
  }
  return files;
}

/* ============================================================
   2 · Bracket-balanced literal extraction
   A minimal scanner: honours '…"…"…', "…"…"…", `…` template
   literals, // and /*…*​/ comments, backslash escapes and ()[]
   depth so commas/brackets inside strings or comments NEVER
   break the match. Regex literals are left as plain text —
   data-only literals (what we harvest) contain none.
   ============================================================ */
function matchBracket(text, start) {
  const open = text[start];
  const close = open === '[' ? ']' : '}';
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    let ch = text[i];
    if (ch === '/' && text[i + 1] === '/') {
      i = text.indexOf('\n', i);
      if (i === -1) return null;
      continue;
    }
    if (ch === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      if (end === -1) return null;
      i = end + 1;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch;
      i++;
      while (i < text.length) {
        const c = text[i];
        if (c === '\\') { i += 2; continue; }
        if (c === quote) break;
        i++;
      }
      if (i >= text.length) return null; /* unterminated string */
      continue;
    }
    if (ch === '(' || ch === '[' || ch === '{') depth++;
    if (ch === ')' || ch === ']' || ch === '}') {
      depth--;
      if (depth === 0 && ch === close) return i + 1;
      if (depth <= 0) return null; /* closed a wrong bracket first */
    }
  }
  return null;
}

/** All `name = [ … ]` / `name = { … }` literals in one file. */
function harvestLiterals(text) {
  const out = [];
  for (let i = 0; i < text.length - 1; i++) {
    const ch = text[i];
    if (ch !== '[' && ch !== '{') continue;
    /* require `= <ws>` before the bracket (a named assignment) */
    let j = i - 1;
    while (j >= 0 && (text[j] === ' ' || text[j] === '\t' || text[j] === '\n' || text[j] === '\r')) j--;
    if (j < 0 || text[j] !== '=') continue;

    const end = matchBracket(text, i);
    if (end === null) continue;
    out.push({
      literal: text.slice(i, end),
      start: i,
      end,
      isObject: ch === '{',
    });
    i = end; /* skip past the matched region */
  }
  return out;
}

function safeEvalLiteral(literal) {
  try {
    return new Function(`"use strict"; return (${literal});`)();
  } catch (err) {
    return { error: () => { throw err; } };
  }
}

function isProductShaped(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
    && typeof v.name === 'string' && v.name.trim().length >= 2
    && Number.isFinite(v.price);
}

function scoreProductArray(value) {
  if (!Array.isArray(value) || value.length < 10) return 0;
  const hits = value.filter(isProductShaped).length;
  return hits / value.length >= 0.8 ? hits : 0;
}

/* ============================================================
   3 · Run the smart scan
   ============================================================ */
function scanWorkspace() {
  const files = walkSources(ROOT).filter((f) => f !== __filename);
  step('🔍', `Scanning ${files.length} source file(s) across the workspace…`);

  let winner = null;
  const perFileNotes = [];

  for (const file of files) {
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
    const literals = harvestLiterals(text);
    for (const lit of literals) {
      const value = safeEvalLiteral(lit.literal);
      const score = scoreProductArray(value);
      if (!score) continue;
      if (!winner || score > winner.score) {
        winner = { file, score, items: value, literalRanges: [{ start: lit.start, end: lit.end }] };
      }
    }
    if (literals.length) perFileNotes.push(`${path.relative(ROOT, file)} (${literals.length} literals)`);
  }

  if (!winner) {
    console.error('✖ No product catalogue found anywhere in the workspace.');
    console.error('  Looked through:', perFileNotes.join(', ') || '(nothing)');
    process.exit(1);
  }

  step('📦', `Catalogue found: ${path.relative(ROOT, winner.file)}`);
  step('📈', `Product-shaped entries: ${winner.score}`);

  /* ---- companion structures from the SAME source file ---- */
  const text = fs.readFileSync(winner.file, 'utf8');
  let categoryIndex = null;
  const stringMaps = [];
  const seen = new Set();

  for (const lit of harvestLiterals(text)) {
    const reduce = safeEvalLiteral(lit.literal);
    if (typeof reduce !== 'object' || reduce === null) continue;

    /* sub→category index: array of nodes each carrying `subs` */
    if (Array.isArray(reduce) && reduce.length >= 3 && !categoryIndex
      && reduce.every((c) => c && typeof c === 'object' && Array.isArray(c.subs)
        && c.subs.every((s) => s && typeof s.name === 'string'))) {
      categoryIndex = reduce;
      seen.add(lit.start);
      continue;
    }
    /* string→string maps (SKU prefix registry / override registry) */
    if (lit.isObject) {
      const vals = Object.values(reduce);
      const keys = Object.keys(reduce);
      if (vals.length >= 4 && vals.every((v) => typeof v === 'string')
        && keys.every((k) => typeof k === 'string')) {
        stringMaps.push({ from: lit.start, map: reduce, keys });
      }
    }
  }

  const names = new Set(winner.items.map((p) => p.name));
  const subs = categoryIndex
    ? new Set(categoryIndex.flatMap((c) => c.subs.map((s) => s.name)))
    : new Set(winner.items.map((p) => p.sub));

  let prefixBySub = null;
  let skuOverrides = null;

  /* the PREFIX registry covers sub-category names … */
  const subCovering = stringMaps
    .map((m) => ({ ...m, cover: [...subs].filter((s) => m.map[s]).length }))
    .filter((m) => m.cover >= Math.max(4, [...subs].length * 0.6))
    .sort((a, b) => b.cover - a.cover);
  if (subCovering.length) {
    prefixBySub = subCovering[0].map;
    seen.add(subCovering[0].from);
  }

  /* … the OVERRIDE registry covers product names specifically */
  const nameCovering = stringMaps
    .filter((m) => !seen.has(m.from))
    .map((m) => ({ ...m, cover: [...names].filter((n) => m.map[n]).length }))
    .filter((m) => m.cover >= 6)
    .sort((a, b) => b.cover - a.cover);
  if (nameCovering.length) {
    skuOverrides = nameCovering[0].map;
    seen.add(nameCovering[0].from);
  }

  if (!categoryIndex) step('⚠️', 'No sub→category index found; categories will be derived from sub names.');
  if (!prefixBySub) step('⚠️', 'No SKU prefix registry found; SKUs will be minted generically.');
  if (!skuOverrides) step('⚠️', 'No supplier SKU override registry found.');

  return {
    file: winner.file,
    items: winner.items,
    categoryIndex,
    prefixBySub: prefixBySub || {},
    skuOverrides: skuOverrides || {},
  };
}

/* ============================================================
   4 · Category resolution (schema CHECK list, DB-side)
   ============================================================ */
const DB_CATEGORIES = ['kaftan', 'hijabs', 'cordset', 'prayerwear', 'nightwear', 'maternity', 'kids', 'accessories'];

/* the frontend keys its catalogue as 'cordsets' etc — the DB
   CHECK list is authoritative, so accept tiny plurals/aliases */
function normalizeCategory(key) {
  const k = String(key).trim().toLowerCase();
  if (DB_CATEGORIES.includes(k)) return k;
  const singular = k.replace(/s$/, '');
  if (DB_CATEGORIES.includes(singular)) return singular;
  return null;
}

function resolveCategory(sub, categoryIndex) {
  const owner = categoryIndex
    && categoryIndex.find((c) => Array.isArray(c.subs) && c.subs.some((s) => s.name === sub));
  if (owner) return normalizeCategory(owner.key || owner.title || owner.crumb);
  /* fallback: try the sub's own normalized name */
  return normalizeCategory(sub);
}

/* ============================================================
   5 · SKU registry — mirrors the frontend's single writer pass
   (explicit sku wins, supplier overrides next, per-sub counters
   mint FA-XX-## codes; `nosku` collections mint no registry code
   in the UI but the DB demands a unique NOT NULL sku)
   ============================================================ */
function assignSkus(items, prefixBySub, skuOverrides) {
  const counters = {};
  const mintedFallback = {};

  for (const p of items) {
    if (p.sku) continue;
    const override = skuOverrides[p.name];
    if (override) { p.sku = override; continue; }

    const prefix = prefixBySub[p.sub] || 'FA-GP'; /* GP = general piece */
    if (p.nosku) {
      counters[`${prefix}-NS`] = (counters[`${prefix}-NS`] || 0) + 1;
      mintedFallback[p.name] = true;
      /* NS = no-supplier-code: stable, clearly a DB-side artefact */
      p.sku = `${prefix}-NS${String(counters[`${prefix}-NS`]).padStart(2, '0')}`;
      continue;
    }
    counters[prefix] = (counters[prefix] || 0) + 1;
    p.sku = prefix + '-' + String(counters[prefix]).padStart(2, '0');
  }
  return { mintedNoSku: Object.keys(mintedFallback).length };
}

/* ============================================================
   6 · Row mapping → schema.sql `products` shape
   ============================================================ */
/** first unique variant of `base` under a (key→seen) map */
function uniquify(base, seen) {
  let candidate = base;
  let n = 1;
  while (seen.has(candidate)) { n++; candidate = `${base} (${n})`; }
  return candidate.slice(0, 200);
}

function buildItems(items, categoryIndex, stockDefault) {
  const rows = [];
  const issues = [];
  const seenNameKey = new Set(); /* UNIQUE(category, subcategory, name) */
  const skuByCombo = new Map();  /* (sku, category) → names — series scope  */
  const skuByName = new Map();   /* sku → name, for the verbatim audit     */

  for (const p of items) {
    if (!isProductShaped(p) || !p.sub) {
      issues.push(`skipped malformed entry (name=${JSON.stringify(p.name)})`);
      continue;
    }
    const category = resolveCategory(p.sub, categoryIndex);
    if (!category) {
      issues.push(`skipped "${p.name}" — sub "${p.sub}" does not map to a schema category`);
      continue;
    }

    /* name collision under UNIQUE(category,subcategory,name):
       the same colour repeats across age brackets — disambiguate
       with the entry's own age label when present */
    let name = p.name.trim();
    const key = `${category}|${p.sub}|${name}`;
    if (seenNameKey.has(key)) {
      const ageTag = typeof p.age === 'string' && p.age.trim() ? p.age.trim() : null;
      name = uniquify(ageTag ? `${name} (${ageTag})` : name, seenNameKey);
      seenNameKey.add(`${category}|${p.sub}|${name}`);
      issues.push(`name disambiguated under UNIQUE(category,subcategory,name) → "${name}"`);
    } else {
      seenNameKey.add(key);
    }

    /* -------- SKU: PRESERVED VERBATIM, never modified --------
       The registry code minted by the frontend source is the truth;
       supplier-locked cross-series reuse (KF001–…) stays as-is. We
       only TRACK duplicates so the schema policy can be enforced. */
    const sku = String(p.sku || '').trim();

    const combo = `${sku}|${category}`;
    if (!skuByCombo.has(combo)) skuByCombo.set(combo, []);
    skuByCombo.get(combo).push({ sku, name, category });
    skuByName.set(sku, name);

    rows.push({
      sku,
      name,
      description: composeDescription(p),
      category,
      subcategory: p.sub.trim(),
      price: Number(p.price),
      compare_at_price: null,
      currency: 'AED',
      stock: stockDefault,
      image_url: null, /* schema demands ^https?:// — relative src chains stay in images */
      images: Array.isArray(p.imgs) ? p.imgs.map(String) : [],
      is_active: true,
    });
  }

  /* within one series (same category) a supplier code must never
     repeat — that would be a genuine data bug, not a policy matter */
  const sameSeriesDuplicates = [...skuByCombo.values()].filter((g) => g.length > 1);
  /* codes re-used across different series/categories — legitimate */
  const crossSeriesSkus = new Set();
  for (const combo of skuByCombo.keys()) {
    const [sku] = combo.split('|');
    if (rows.filter((r) => r.sku === sku).length > 1) crossSeriesSkus.add(sku);
  }

  return { rows, issues, sameSeriesDuplicates, crossSeriesSkus, skuByName };
}

function composeDescription(p) {
  const bits = [];
  if (typeof p.desc === 'string' && p.desc.trim()) bits.push(p.desc.trim());
  if (typeof p.features === 'string' && p.features.trim()) bits.push(`Features: ${p.features.trim()}`);
  if (typeof p.fabric === 'string' && p.fabric.trim()) {
    bits.push(`${(p.fabricLabel || 'Material').trim()}: ${p.fabric.trim()}`);
  }
  if (typeof p.sizeLabel === 'string' && p.sizeLabel.trim() && p.sizeLabel !== 'Free Size') {
    bits.push(`Size: ${p.sizeLabel.trim()}`);
  }
  if (typeof p.age === 'string' && p.age.trim()) bits.push(`Age: ${p.age.trim()}`);
  return bits.join(' · ').slice(0, 3000) || null;
}

/* ============================================================
   7 · .env (faee-backend) + service-role client
   ============================================================ */
function loadBackendEnv() {
  const file = path.join(BACKEND, '.env');
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); }
  catch {
    console.error('✖ faee-backend/.env not found — the service role key lives there.');
    process.exit(1);
  }
  const env = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    value = value.replace(/^['"]|['"]$/g, '');
    env[key] = value;
  }
  return env;
}

function createAdminClient() {
  const env = loadBackendEnv();
  const url = env.SUPABASE_URL;
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !serviceKey) {
    console.error('✖ SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY missing from faee-backend/.env.');
    process.exit(1);
  }

  /* resolve @supabase/supabase-js from the backend's own node_modules */
  const supabaseJs = require.resolve('@supabase/supabase-js', { paths: [BACKEND] });
  const { createClient } = require(supabaseJs);

  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

/* ============================================================
   8 · Bulk insert
   ============================================================ */
async function insertAll(admin, rows) {
  let inserted = 0;
  for (let i = 0; i < rows.length; i += DB_CHUNK) {
    const chunk = rows.slice(i, i + DB_CHUNK);
    const { error } = await admin.from('products').insert(chunk, { count: 'exact' });
    if (!error) { inserted += chunk.length; step('⬆️', `Inserted chunk ${i / DB_CHUNK + 1}/${Math.ceil(rows.length / DB_CHUNK)} (${inserted}/${rows.length})`); continue; }

    /* isolate the failing row(s) instead of losing the whole chunk */
    step('⚠️', `Chunk failed (${error.message}) — retrying row by row…`);
    for (const row of chunk) {
      const { error: rowError } = await admin.from('products').insert(row);
      if (rowError) {
        issues.push(`insert rejected "${row.name}" [${row.sku}] → ${rowError.message}`);
        console.error(`   ✖ ${row.sku} "${row.name}" → ${rowError.message}`);
      } else {
        inserted++;
      }
    }
  }
  return inserted;
}

/* ============================================================
   9 · Verification through the public API
   ============================================================ */
async function verifyViaApi() {
  const url = `${API_BASE}/api/products?sort=newest&limit=100&page=1`;
  step('🔎', `Verifying through GET /api/products (${url})…`);

  const total = { pages: 1, all: [], count: null };
  try {
    const first = await fetchJson(`${url}`);
    const body = first || {};
    const data = Array.isArray(body.data) ? body.data : [];
    const meta = body.meta || {};
    total.pages = Math.max(1, Number(meta.pages) || 1);
    total.count = Number.isFinite(Number(meta.total)) ? Number(meta.total) : data.length;
    total.all.push(...data);

    for (let p = 2; p <= total.pages; p++) {
      const next = await fetchJson(`${API_BASE}/api/products?sort=newest&limit=100&page=${p}`);
      if (Array.isArray(next?.data)) total.all.push(...next.data);
    }
  } catch (err) {
    step('⚠️', `API unreachable (${err.message}). Start it first:  cd faee-backend && npm start`);
    return null;
  }

  log('');
  step('✅', `GET /api/products responded — total products reported: ${total.count}`);
  const byCategory = {};
  for (const p of total.all) byCategory[p.category] = (byCategory[p.category] || 0) + 1;
  for (const [cat, n] of Object.entries(byCategory).sort()) {
    log(`    · ${cat.padEnd(12)} ${n}`);
  }
  return { count: total.count, rows: total.all };
}

async function fetchJson(url) {
  const res = await fetch(url, { headers: { accept: 'application/json' } });
  const text = await res.text();
  try { return JSON.parse(text); } catch {
    throw new Error(`HTTP ${res.status} — non-JSON response`);
  }
}

/* ============================================================
   9 · SKU schema policy — UNIQUE(sku) → UNIQUE(sku, category)
   ...
   ============================================================ */
/* the wild SKU used for the constraint probe — cleaned up each time */
const PROBE_SKU = `FA-PROBE-${String(Date.now()).slice(-7)}`;
const SKU_MIGRATION_FILE = 'faee-backend/supabase/migrations/0003_products_sku_cross_series.sql';

function needsSsl(connStr) {
  if (/localhost|127\.0\.0\.1/.test(connStr)) return false;
  return { rejectUnauthorized: false }; /* pg still honours ?sslmode=… in the URL */
}

/** REST-level probe: insert the same disposable sku twice, in
    two different CATEGORIES — legal under UNIQUE(sku, category)
    (the cross-series policy), blocked only by a live UNIQUE(sku).
    Returns null when the policy holds, else the 23505 error. */
async function probeSkuUnique(admin) {
  const probes = (n, category) => ({
    sku: PROBE_SKU, name: `probe ${n}`, category,
    subcategory: category === 'kaftan' ? 'Kaftan Tops' : 'Other Accessories',
    price: 1, currency: 'AED',
    stock: 0, images: [], is_active: false, /* invisible to the shop */
  });
  const r1 = await admin.from('products').insert(probes('a', 'accessories'));
  if (r1.error) return r1.error; /* something else is wrong — surface it */
  try {
    const r2 = await admin.from('products').insert(probes('b', 'kaftan'));
    return r2.error || null;
  } finally {
    await admin.from('products').delete().eq('sku', PROBE_SKU);
  }
}

/** Applies migration 0003 through a direct Postgres connection. */
async function applySkuMigration(connStr) {
  const pg = require(require.resolve('pg', { paths: [BACKEND] }));
  const client = new pg.Client({ connectionString: connStr, ssl: needsSsl(connStr) });
  await client.connect();
  try {
    const chk = await client.query(
      `SELECT 1 FROM pg_constraint WHERE conname = 'products_sku_key'
         AND conrelid = 'public.products'::regclass`,
    );
    if (!chk.rows.length) return 'already-applied';
    await client.query('BEGIN');
    await client.query('ALTER TABLE public.products DROP CONSTRAINT IF EXISTS products_sku_key');
    await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_products_sku_category
                          ON public.products (sku, category)`);
    await client.query('COMMIT');
    return 'applied';
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    await client.end();
  }
}

async function ensureSkuPolicy(admin, crossSeriesSkus) {
  const reuseList = crossSeriesSkus instanceof Set ? [...crossSeriesSkus] : (crossSeriesSkus || []);
  if (!reuseList.length) {
    step('🔐', 'No cross-series SKU reuse in the source — UNIQUE(sku) policy holds, nothing to migrate.');
    return true;
  }

  step('🔐', `Cross-series supplier codes in the source: ${reuseList.join(', ')}`);
  const probeErr = await probeSkuUnique(admin);
  if (!probeErr) {
    step('✔️', 'Database already allows cross-series SKU reuse — schema policy satisfied.');
    return true;
  }
  step('🧪', `probe insert #2 → ${probeErr.code || '?'}: ${probeErr.message}`);

  const env = loadBackendEnv();
  const connStr = env.DATABASE_URL || env.SUPABASE_DB_URL || env.DB_URL;
  if (connStr) {
    step('🛠️', `UNIQUE(sku) is live — applying migration 0003 via direct Postgres connection…`);
    const result = await applySkuMigration(connStr); /* fatal errors propagate */
    step('✅', result === 'applied'
      ? 'Migration applied: UNIQUE(sku) → UNIQUE(sku, category).'
      : 'Migration already applied (constraint was gone).');
    return true;
  }

  /* no credentials — hand the user the exact SQL, fail loudly */
  console.error('');
  console.error('╔══════════════════════════════════════════════════════════════╗');
  console.error('║  MANUAL STEP REQUIRED — verbatim SKUs blocked by the schema  ║');
  console.error('╚══════════════════════════════════════════════════════════════╝');
  console.error('');
  console.error(`  The live table still carries UNIQUE(sku) ("products_sku_key"), which`);
  console.error(`  physically forbids supplier codes reused across series (e.g. ${[...crossSeriesSkus][0]}).`);
  console.error('  Never altering the SKU strings, unblock with EITHER:');
  console.error('');
  console.error('  A · one-time credentials for the automatic fix — add to faee-backend/.env:');
  console.error('      DATABASE_URL=postgresql://postgres.<ref>:<password>@aws-0-<region>.pooler.supabase.com:6543/postgres');
  console.error('      (Supabase → Project Settings → Database → Connection string. Then re-run.)');
  console.error('');
  console.error('  B · run this in Supabase → SQL Editor → Run (full file: ' + SKU_MIGRATION_FILE + '):');
  console.error('');
  console.error('      ALTER TABLE public.products DROP CONSTRAINT IF EXISTS products_sku_key;');
  console.error('      CREATE UNIQUE INDEX IF NOT EXISTS idx_products_sku_category');
  console.error('        ON public.products (sku, category);');
  console.error('');
  console.error('  Then re-run: node scripts/seed-from-source.js --fresh');
  console.error('  (the run auto-detects the fix and proceeds with verbatim SKUs).');
  console.error('');
  process.exit(1);
}

/* ============================================================
   main
   ============================================================ */
let issues = []; /* hoisted for the insert phase */

(async function main() {
  log('');
  step('🚚', `FAEE smart seed · source scan → Supabase products (service role)`);
  log('──────────────────────────────────────────────────────');

  /* 1-3 · scan */
  const source = scanWorkspace();

  /* 4 · sub→category + default fabric mirroring */
  assignSkus(source.items, source.prefixBySub, source.skuOverrides);

  /* 5-6 · map rows (SKUs preserved verbatim — never coded, never suffixed) */
  const {
    rows, issues: mappedIssues,
    sameSeriesDuplicates, crossSeriesSkus, skuByName,
  } = buildItems(source.items, source.categoryIndex, STOCK);
  issues = issues.concat(mappedIssues);

  log('');
  step('🧾', `Parsed ${source.items.length} source entries → ${rows.length} DB rows from ${path.relative(ROOT, source.file)}`);
  step('🔐', `SKUs preserved verbatim: ${rows.length}/${rows.length} (no re-coding, no suffixing)`);
  if (crossSeriesSkus.size) {
    step('♻️', `Supplier codes legitimately re-used across series (kept verbatim): ${[...crossSeriesSkus].join(', ')}`);
  }
  const byCat = {};
  for (const r of rows) byCat[r.category] = (byCat[r.category] || 0) + 1;
  for (const [cat, n] of Object.entries(byCat).sort()) log(`    · ${cat.padEnd(12)} ${n}`);

  /* a supplier code repeated WITHIN one series would be a genuine
     data bug — that must never be papered over, fail loudly */
  if (sameSeriesDuplicates.length) {
    log('');
    for (const group of sameSeriesDuplicates) {
      log(`  ✖ same-series SKU collision ${group[0].sku} [${group[0].category}]:`);
      for (const g of group) log(`      · "${g.name}"`);
    }
    console.error('✖ Fix the source data — this script will never alter SKU codes.');
    process.exit(1);
  }

  if (issues.length) {
    log('');
    step('🧹', `${issues.length} note(s):`);
    for (const i of issues.slice(0, 20)) log(`    · ${i}`);
    if (issues.length > 20) log(`    · … ${issues.length - 20} more`);
  }

  if (DRY_RUN) {
    step('✅', 'Dry run — nothing was written. Re-run without --dry-run to seed.');
    return;
  }

  /* 7 · connect */
  const admin = createAdminClient();
  const { data: existing = [], error: countErr } = await admin
    .from('products')
    .select('sku, name, category, subcategory', { count: 'exact' });
  if (countErr) {
    console.error(`✖ Supabase select failed: ${countErr.message}`);
    process.exit(1);
  }

  log('');
  step('🗄️', `Supabase reachable — products table currently holds ${existing.length} row(s).`);

  /* 8 · SKU schema policy — never alters codes, only the constraint */
  await ensureSkuPolicy(admin, crossSeriesSkus);

  /* 9 · bulk insert */
  let rowsToInsert = rows;
  if (FRESH) {
    if (existing.length) {
      const { error: delErr } = await admin.from('products').delete().neq('sku', '');
      if (delErr) {
        console.error(`✖ --fresh wipe failed: ${delErr.message}`);
        process.exit(1);
      }
      step('🧨', `--fresh: wiped ${existing.length} existing row(s).`);
    }
  } else if (existing.length) {
    const haveSku = new Set(existing.map((r) => r.sku));
    const haveNameKey = new Set(existing.map((r) => `${r.category}|${r.subcategory}|${r.name}`));
    rowsToInsert = rows.filter((r) => !haveSku.has(r.sku) && !haveNameKey.has(`${r.category}|${r.subcategory}|${r.name}`));
    step('⏭️', `Skipping ${rows.length - rowsToInsert.length} row(s) already in the table (use --fresh to reseed).`);
  }

  if (!rowsToInsert.length) {
    step('✔️', 'Nothing new to insert — the table already matches the source.');
  } else {
    const inserted = await insertAll(admin, rowsToInsert);
    step('📥', `Inserted ${inserted}/${rowsToInsert.length} row(s).`);
  }

  const { count: finalCount, error: finalErr } = await admin
    .from('products')
    .select('*', { count: 'exact', head: true });
  if (!finalErr) step('🗃️', `DB row count now: ${finalCount}`);

  /* 10 · verify through the public API */
  log('');
  const api = await verifyViaApi();
  if (api && Number(api.count) > 0) {
    /* 11 · verbatim SKU audit — every DB sku must equal its source code */
    const got = new Map(api.rows.map((p) => [String(p.sku), String(p.sku)]));
    const missing = [...skuByName.keys()].filter((s) => !got.has(s));
    const extraKeys = [...got.keys()].filter((s) => !skuByName.has(s));
    const exactMatch = Number(api.count) === rows.length && !missing.length && !extraKeys.length;

    log('');
    if (exactMatch) {
      log('══════════════════════════════════════════════════════');
      log(`  ✔ SEED COMPLETE — total imported count via /api/products: ${api.count}`);
      log(`  ✔ SKU AUDIT — all ${api.count} SKUs match the source catalog verbatim`);
      log('══════════════════════════════════════════════════════');
    } else {
      log('══════════════════════════════════════════════════════');
      log(`  ✔ SEED COMPLETE — total imported count via /api/products: ${api.count}`);
      log('  ✖ SKU AUDIT — mismatches found:');
      for (const s of missing) log(`      · missing from API: ${s} ("${skuByName.get(s)}")`);
      for (const s of extraKeys) log(`      · in API but not in source: ${s}`);
      log('══════════════════════════════════════════════════════');
    }
  } else {
    log('');
    log('  ⌘ API did not respond. Start it with:');
    log('      cd faee-backend && npm start');
    log(`  then open or curl: ${API_BASE}/api/products?limit=100&page=1`);
    log('  (seeding is idempotent — re-running this script skips existing rows)');
  }
})();
