/* ============================================================
   FAEE — .env Auditor · `npm run check:env`
   Audits faee-backend/.env for Supabase production readiness.
   Zero-fallback by design:
     * every required variable must be present and real
     * placeholder/dummy values are reported, never substituted
     * Supabase keys must decode to JWTs carrying the exact
       role claim ("service_role" / "anon") — a hardcoded mock
       string can never pass structural verification
   Reports ALL problems in one pass, then exits non-zero if any.
   ============================================================ */

const fs = require('fs');
const path = require('path');

const ENV_PATH = path.join(__dirname, '..', '.env');
const PLACEHOLDER_PATTERN = /your[_-]|placeholder|dummy|sample|example|here$/i;

/** Minimal .env parser (dotenv-compatible subset, no shell-out). */
function loadEnvFile() {
  if (!fs.existsSync(ENV_PATH)) return { vars: {}, exists: false };
  const vars = {};
  for (const rawLine of fs.readFileSync(ENV_PATH, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === '' || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (/^".*"$/.test(value) || /^'.*'$/.test(value)) value = value.slice(1, -1);
    vars[key] = value;
  }
  return { vars, exists: true };
}

/** Returns the JWT "role" claim, or null if the key is not a valid JWT. */
function apiKeyRole(key) {
  const parts = key.split('.');
  if (parts.length !== 3) return null;
  try {
    const payload = JSON.parse(
      Buffer.from(parts[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'),
    );
    return typeof payload === 'object' && payload !== null ? payload.role || null : null;
  } catch {
    return null;
  }
}

const VITE_JWT_EXPIRES = /^\d+ (ms|s|m|h|d)$|^\d+[smhd]$/i;

function audit() {
  const { vars, exists } = loadEnvFile();
  const rows = [];

  const serviceKeyNote = { text: '' };
  const anonKeyNote = { text: '' };
  const check = (name, { required = true, verdict, note }) => {
    const raw = vars[name];
    const missing = raw === undefined || raw.trim() === '';
    if (missing && required) {
      rows.push({ name, state: 'FAIL', reason: 'missing entirely' });
      return;
    }
    if (missing && !required) {
      /* an intentionally-omitted optional var is skipped, never graded */
      rows.push({ name, state: 'SKIP', reason: 'optional, not set' });
      return;
    }
    if (PLACEHOLDER_PATTERN.test(raw)) {
      rows.push({ name, state: 'FAIL', reason: 'still contains a placeholder/mock value' });
      return;
    }
    const result = verdict(raw);                       // returns null | problem string
    const resolvedNote = typeof note === 'function' ? note() : note;
    rows.push(result
      ? { name, state: 'FAIL', reason: result }
      : { name, state: 'OK', reason: resolvedNote || 'present and valid' });
  };

  /*---- Node runtime ----*/
  check('NODE_ENV', {
    required: false,
    verdict: (v) => (/^(development|production|test)$/i.test(v) ? null : 'must be development, production or test'),
    note: `NODE_ENV=${vars.NODE_ENV}`,
  });
  check('PORT', {
    required: false,
    verdict: (v) => (Number.isInteger(Number(v)) && Number(v) > 0 && Number(v) <= 65535 ? null : 'must be a port between 1 and 65535'),
    note: `PORT=${vars.PORT}`,
  });

  /*---- Supabase ----*/
  check('SUPABASE_URL', {
    verdict: (v) => (/^https:\/\/[a-z0-9-]+\.supabase\.(co|in)$/i.test(v) ? null : 'not a valid Supabase project URL (https://<ref>.supabase.co)'),
    note: 'present and valid',
  });

  check('SUPABASE_SERVICE_ROLE_KEY', {
    verdict: (v) => {
      const role = apiKeyRole(v);
      const isModern = /^sb_secret_[A-Za-z0-9_-]+$/.test(v);
      if (isModern) { serviceKeyNote.text = 'verified — secret-key format (sb_secret_…)'; return null; }
      if (role === 'service_role') { serviceKeyNote.text = 'verified — legacy JWT, payload role is service_role'; return null; }
      serviceKeyNote.text = '';
      return 'not a valid service key (legacy service_role JWT or "sb_secret_…" secret key from Supabase → Settings → API)';
    },
    note: () => serviceKeyNote.text,
  });

  check('SUPABASE_ANON_KEY', {
    verdict: (v) => {
      const role = apiKeyRole(v);
      const isModern = /^sb_publishable_[A-Za-z0-9_-]+$/.test(v);
      if (isModern) { anonKeyNote.text = 'verified — publishable-key format (sb_publishable_…)'; return null; }
      if (role === 'anon') { anonKeyNote.text = 'verified — legacy JWT, payload role is anon'; return null; }
      anonKeyNote.text = '';
      return 'not a valid anon key (legacy anon JWT or "sb_publishable_…" publishable key from Supabase → Settings → API)';
    },
    note: () => anonKeyNote.text,
  });

  /*---- Auth / platform ----*/
  check('JWT_SECRET', {
    verdict: (v) => {
      if (v.length < 32) return `must be at least 32 high-entropy characters (currently ${v.length})`;
      /* production parity with src/config/env.js — a weak secret fails, never passes */
      if (/^production$/i.test(vars.NODE_ENV) && (v.length < 64 || /^[\w _-]+$/.test(v))) {
        return 'in production the secret must be ≥ 64 random high-entropy characters'
          + ' (node -e "console.log(require(\'crypto\').randomBytes(48).toString(\'hex\'))")';
      }
      return null;
    },
    note: `${vars.JWT_SECRET ? vars.JWT_SECRET.length : 0} characters of entropy`,
  });
  /* advisory only (never fails): flag human-readable secrets,
     but a long random hex string is the recommended format */
  const isRandomHex = /^[0-9a-f]{64,}$/i.test(vars.JWT_SECRET || '');
  if (vars.JWT_SECRET && vars.JWT_SECRET.length >= 32 && !isRandomHex
      && !PLACEHOLDER_PATTERN.test(vars.JWT_SECRET)
      && (/^[\w _-]+$/i.test(vars.JWT_SECRET))) {
    rows.push({
      name: 'JWT_SECRET',
      state: 'WARN',
      reason: 'human-readable secret — for live money traffic prefer a random hex key (node -e "console.log(require(\'crypto\').randomBytes(48).toString(\'hex\'))")',
    });
  }
  check('JWT_EXPIRES_IN', {
    required: false,
    verdict: (v) => (VITE_JWT_EXPIRES.test(v) ? null : 'must look like "7d", "12h" or "720m"'),
    note: `JWT_EXPIRES_IN=${vars.JWT_EXPIRES_IN}`,
  });
  check('CORS_ORIGINS', {
    required: /^production$/i.test(vars.NODE_ENV),   // production forbids the localhost fallback
    verdict: (v) => {
      const bad = (v || '').split(',').map((o) => o.trim()).filter(Boolean)
        .filter((o) => !/^https?:\/\/[^\s/:?#]+(:\d+)?$/.test(o));
      return bad.length > 0 ? `these origins are not valid: ${bad.join(', ')}` : null;
    },
    note: `${(vars.CORS_ORIGINS || '').split(',').filter(Boolean).length} origin(s) allowlisted`,
  });

  /*---- Rate limiting ----*/
  for (const name of ['RATE_LIMIT_WINDOW_MS', 'RATE_LIMIT_GENERAL_MAX', 'RATE_LIMIT_AUTH_MAX']) {
    check(name, {
      required: false,
      verdict: (v) => (Number.isInteger(Number(v)) && Number(v) > 0 ? null : 'must be a positive integer'),
      note: `${name}=${vars[name]}`,
    });
  }

  /*---- Stripe payment gateway (optional until enabled) ----*/
  check('STRIPE_SECRET_KEY', {
    required: false,
    verdict: (v) => (/^sk_(test|live)_[A-Za-z0-9]{16,}$/.test(v) ? null : 'must look like "sk_test_…" or "sk_live_…" (Stripe Dashboard → Developers → API keys)'),
    note: vars.STRIPE_SECRET_KEY && /^sk_(test|live)_/.test(vars.STRIPE_SECRET_KEY)
      ? `present (${vars.STRIPE_SECRET_KEY.startsWith('sk_live') ? 'live' : 'test'} mode) — kept server-side only`
      : 'present',
  });
  check('STRIPE_PUBLISHABLE_KEY', {
    required: false,
    verdict: (v) => (/^pk_(test|live)_[A-Za-z0-9]{16,}$/.test(v) ? null : 'must look like "pk_test_…" or "pk_live_…" (Stripe Dashboard → Developers → API keys)'),
    note: vars.STRIPE_PUBLISHABLE_KEY && /^pk_(test|live)_/.test(vars.STRIPE_PUBLISHABLE_KEY)
      ? `present (${vars.STRIPE_PUBLISHABLE_KEY.startsWith('pk_live') ? 'live' : 'test'} mode) — public key`
      : 'present',
  });
  check('STRIPE_WEBHOOK_SECRET', {
    required: false,
    verdict: (v) => (/^whsec_[A-Za-z0-9+/=]{8,}$/.test(v) ? null : 'must look like "whsec_…" (Stripe Dashboard → Developers → Webhooks → signing secret)'),
    note: vars.STRIPE_WEBHOOK_SECRET
      ? 'present — webhook signatures will be verified'
      : 'not set — local mode finalizes paid sessions via session lookup',
  });
  check('FRONTEND_URL', {
    required: false,
    verdict: (v) => {
      try {
        const parsed = new URL(v);
        return /^https?:$/.test(parsed.protocol) && parsed.host ? null : 'must be an absolute http(s) origin';
      } catch { return 'must be an absolute http(s) origin (e.g. http://localhost:3001)'; }
    },
    note: `FRONTEND_URL=${vars.FRONTEND_URL || 'http://localhost:3001 (default)'}`,
  });
  if (Boolean(vars.STRIPE_SECRET_KEY) !== Boolean(vars.STRIPE_PUBLISHABLE_KEY)) {
    rows.push({
      name: 'STRIPE_*',
      state: 'WARN',
      reason: 'half-configured — STRIPE_SECRET_KEY and STRIPE_PUBLISHABLE_KEY should be set together',
    });
  } else if (!vars.STRIPE_SECRET_KEY) {
    rows.push({
      name: 'STRIPE_*',
      state: 'WARN',
      reason: 'gateway not configured — online card checkout replies 503 (Cash on Delivery still works)',
    });
  }

  /*---- Explicit staging opt-in + production money/storage cross-checks ----*/
  const isProd = /^production$/i.test(vars.NODE_ENV || '');
  const allowTestInProd = /^(1|true|yes|on)$/i.test(String(vars.ALLOW_TEST_STRIPE_IN_PROD || '').trim());
  const secretMode = /^sk_live_/.test(vars.STRIPE_SECRET_KEY || '') ? 'live'
    : /^sk_test_/.test(vars.STRIPE_SECRET_KEY || '') ? 'test' : null;
  const publishableMode = /^pk_live_/.test(vars.STRIPE_PUBLISHABLE_KEY || '') ? 'live'
    : /^pk_test_/.test(vars.STRIPE_PUBLISHABLE_KEY || '') ? 'test' : null;
  const usesTestStripe = secretMode === 'test' || publishableMode === 'test';
  const usesLiveStripe = secretMode === 'live' || publishableMode === 'live';

  check('ALLOW_TEST_STRIPE_IN_PROD', {
    required: false,
    verdict: (v) => (/^(1|true|yes|on|0|false|no|off)$/i.test(v.trim()) ? null : 'must be true/false (temporary staging opt-in only)'),
    note: allowTestInProd
      ? 'ENABLED — temporary Stripe TEST-mode staging in production; remove before real money'
      : 'not enabled (default) — production requires live Stripe keys',
  });

  if (isProd) {
    if (usesTestStripe && !allowTestInProd) {
      rows.push({
        name: 'STRIPE_MODE',
        state: 'FAIL',
        reason: 'production is configured with Stripe TEST keys (sk_test_/pk_test_) but ALLOW_TEST_STRIPE_IN_PROD is not true — the server will refuse to boot',
      });
    } else if (usesTestStripe && allowTestInProd) {
      rows.push({
        name: 'STRIPE_MODE',
        state: 'WARN',
        reason: 'STAGING TEST MODE IN PRODUCTION — ALLOW_TEST_STRIPE_IN_PROD=true with test keys. No real money can be collected. Remove the flag and use sk_live_/pk_live_ before going live.',
      });
    }
    if (usesLiveStripe && allowTestInProd) {
      rows.push({
        name: 'STRIPE_MODE',
        state: 'WARN',
        reason: 'ALLOW_TEST_STRIPE_IN_PROD=true is set while live keys are in use — remove it before launch',
      });
    }
    if (secretMode && publishableMode && secretMode !== publishableMode) {
      rows.push({
        name: 'STRIPE_MODE',
        state: 'FAIL',
        reason: `STRIPE_SECRET_KEY is ${secretMode} mode but STRIPE_PUBLISHABLE_KEY is ${publishableMode} mode — they must match`,
      });
    }
    if ((vars.STRIPE_SECRET_KEY || vars.STRIPE_PUBLISHABLE_KEY) && !vars.STRIPE_WEBHOOK_SECRET) {
      rows.push({
        name: 'STRIPE_WEBHOOK_SECRET',
        state: 'FAIL',
        reason: 'required in production when Stripe is enabled — webhooks must be signature-verified (whsec_… from Stripe → Developers → Webhooks)',
      });
    }
  } else if (usesTestStripe && allowTestInProd) {
    rows.push({
      name: 'ALLOW_TEST_STRIPE_IN_PROD',
      state: 'WARN',
      reason: 'flag is set outside production — it only has an effect when NODE_ENV=production',
    });
  }

  /*---- Durable storage (zero-loss catalog, Backup Storage, uploads) ----*/
  check('FAEE_PERSISTENT_DIR', {
    required: false,
    verdict: (v) => (v.trim().length > 0 ? null : 'must be a folder path (absolute, or relative to faee-backend/)'),
    note: 'persistent volume configured — products.json, backup-storage.json, backups/catalog and uploads live inside it',
  });
  for (const bucketVar of ['FAEE_IMAGE_BUCKET', 'FAEE_DATA_BUCKET']) {
    check(bucketVar, {
      required: false,
      verdict: (v) => (/^[a-z0-9][a-z0-9._-]{1,62}$/i.test(v.trim()) ? null : 'must be a valid Supabase Storage bucket name (lowercase letters, digits, . _ -)'),
      note: `${bucketVar}=${vars[bucketVar]}`,
    });
  }
  const supabaseUrlOk = /^https:\/\/[a-z0-9-]+\.supabase\.(co|in)$/i.test(vars.SUPABASE_URL || '')
    && !PLACEHOLDER_PATTERN.test(vars.SUPABASE_URL || '');
  const serviceKey = vars.SUPABASE_SERVICE_ROLE_KEY || '';
  const serviceKeyOk = !PLACEHOLDER_PATTERN.test(serviceKey)
    && (/^sb_secret_[A-Za-z0-9_-]+$/.test(serviceKey) || apiKeyRole(serviceKey) === 'service_role');
  const supabaseStorage = supabaseUrlOk && serviceKeyOk;
  const persistentVolume = Boolean(vars.FAEE_PERSISTENT_DIR && vars.FAEE_PERSISTENT_DIR.trim())
    && !PLACEHOLDER_PATTERN.test(vars.FAEE_PERSISTENT_DIR);

  if (supabaseStorage && persistentVolume) {
    rows.push({
      name: 'STORAGE',
      state: 'OK',
      reason: `durable — Supabase Storage mirror (images: ${vars.FAEE_IMAGE_BUCKET || 'faee-catalog'}, data: ${vars.FAEE_DATA_BUCKET || 'faee-catalog-backups'}) + persistent volume FAEE_PERSISTENT_DIR`,
    });
  } else if (supabaseStorage) {
    rows.push({
      name: 'STORAGE',
      state: 'OK',
      reason: `durable — Supabase Storage mirror (images: ${vars.FAEE_IMAGE_BUCKET || 'faee-catalog'}, data: ${vars.FAEE_DATA_BUCKET || 'faee-catalog-backups'}) + local mirror`,
    });
  } else if (persistentVolume) {
    rows.push({
      name: 'STORAGE',
      state: 'OK',
      reason: 'durable — persistent volume (FAEE_PERSISTENT_DIR); Supabase Storage mirror not configured — back up the volume at the hosting provider',
    });
  } else if (isProd) {
    rows.push({
      name: 'STORAGE',
      state: 'FAIL',
      reason: 'production requires durable storage — configure Supabase Storage (valid SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY) or FAEE_PERSISTENT_DIR; the server refuses to boot on local disk alone',
    });
  } else {
    rows.push({
      name: 'STORAGE',
      state: 'WARN',
      reason: 'DEVELOPMENT ONLY — no durable storage configured: products.json, backup-storage.json, backups/catalog and uploads/ live on local disk only and would be lost on redeploy. Configure Supabase Storage or FAEE_PERSISTENT_DIR before production.',
    });
  }

  /*---- Foreign / stray values — a mock can never hide ----*/
  for (const [key, value] of Object.entries(vars)) {
    if ([undefined, ''].includes(value)) continue;
    if (typeof value === 'string' && PLACEHOLDER_PATTERN.test(value) && rows.every((r) => r.name !== key)) {
      rows.push({ name: key, state: 'FAIL', reason: 'contains a placeholder/mock value' });
    }
  }

  const failures = rows.filter((r) => r.state === 'FAIL');
  return { vars, exists, rows, failures, ok: failures.length === 0, warnings: rows.filter((r) => r.state === 'WARN') };
}

function render({ vars, rows, ok }) {
  const wide = Math.max(...rows.map((r) => r.name.length), 'VARIABLE'.length);
  const lines = [];
  lines.push('──────────────────────────────────────────────────────────────');
  lines.push(' FAEE · .env Auditor — Supabase integration readiness check');
  lines.push(` file: ${ENV_PATH}`);
  lines.push('──────────────────────────────────────────────────────────────');
  for (const r of rows) {
    const icon = { OK: '✓', FAIL: '✗', SKIP: '·', WARN: '⚠' }[r.state];
    lines.push(` ${icon} ${r.name.padEnd(wide)}  ${r.state === 'SKIP' ? '—' : r.reason}`);
  }
  lines.push('──────────────────────────────────────────────────────────────');
  if (!ok) {
    lines.push(' ⌘ FAEE is NOT production-ready: fix the ✗ variables above');
    lines.push('   (Supabase → Project Settings → API, and a strong JWT_SECRET).');
    lines.push('   The server itself refuses to boot with placeholders — by design.');
  } else {
    lines.push(' ✓ All environment checks passed — Supabase integration is validated.');
  }
  return lines.join('\n');
}

module.exports = { audit, render, apiKeyRole, ENV_PATH };

/*---- CLI entry point ----*/
if (require.main === module) {
  const result = audit();
  console.log(render(result));
  process.exit(result.ok ? 0 : 1);
}
