/* ============================================================
   FAEE — Environment Configuration

   Production remains strict (fail-fast on anything missing or weak).
   Development/test is self-healing: an omitted or malformed OPTIONAL
   credential (Stripe, Try-On, CORS, FRONTEND_URL) or even a missing
   database/JWT secret never prevents the API from booting — it simply
   degrades that capability and keeps serving the storefront + health
   endpoint. This is what lets the watchdog / autostart keep the shop
   reachable after reboots or partial environments.
   ============================================================ */

/* Load faee-backend/.env explicitly so the server can be launched from any
   working directory (project root `npm start`, an IDE, a service manager…)
   without silently missing its configuration. A second, non-overriding
   lookup still honours a .env in the current directory for custom setups. */
const path = require('path');
const crypto = require('crypto');
require('dotenv').config({ path: path.resolve(__dirname, '..', '..', '.env') });
require('dotenv').config();

const PLACEHOLDER_PATTERN = /your[_-]|placeholder|here$/i;

/** Reads an env var that may legitimately be omitted. */
function optional(name, fallbackValue = undefined) {
  const raw = process.env[name];
  return raw === undefined || raw.trim() === '' ? fallbackValue : raw.trim();
}

function asInt(value, fallbackValue) {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : fallbackValue;
}

const asBool = (value, fallbackValue = false) => {
  if (value === undefined || value === null || value === '') return fallbackValue;
  return /^(1|true|yes|on)$/i.test(String(value).trim());
};

function fail(name, reason) {
  console.error('──────────────────────────────────────────────────────');
  console.error(`⌘ FATAL: environment variable "${name}" ${reason}.`);
  console.error(`⌘ Open faee-backend/.env and set it to a real value.`);
  console.error('──────────────────────────────────────────────────────');
  process.exit(1);
}

/*---- Runtime mode ----*/
const rawNodeEnv = optional('NODE_ENV');
let NODE_ENV = rawNodeEnv ?? 'development';
if (!/^(development|production|test)$/i.test(NODE_ENV)) {
  console.warn(`⌘ NOTE: NODE_ENV "${NODE_ENV}" is not one of development, production, test — using development.`);
  NODE_ENV = 'development';
}
const isProduction = NODE_ENV.toLowerCase() === 'production';

/*---- Port / host (always safe defaults) ----*/
const PORT = asInt(optional('PORT'), 3001);
const PORT_FALLBACK_LIMIT = Math.min(100, asInt(optional('PORT_FALLBACK_LIMIT'), 20));
const HOST = optional('HOST', '0.0.0.0');

/*---- JWT secret ----*/
let JWT_SECRET = optional('JWT_SECRET');
const DEV_SECRET_FLOOR = 32;
const PROD_SECRET_FLOOR = 64;
const isRandomHex = (s) => /^[0-9a-f]{64,}$/i.test(String(s || ''));
const isHumanReadable = (s) => !isRandomHex(s) && /^[\w _-]+$/.test(String(s || ''));

if (isProduction) {
  if (!JWT_SECRET || JWT_SECRET.length < PROD_SECRET_FLOOR || isHumanReadable(JWT_SECRET)) {
    fail('JWT_SECRET', `must be ≥ ${PROD_SECRET_FLOOR} random high-entropy characters in production`);
  }
} else if (!JWT_SECRET || JWT_SECRET.length < DEV_SECRET_FLOOR) {
  if (!JWT_SECRET) {
    console.warn('⌘ NOTE: JWT_SECRET is not set — using an ephemeral development secret.');
  } else {
    console.warn('⌘ NOTE: JWT_SECRET is shorter than 32 chars — using an ephemeral development secret.');
  }
  JWT_SECRET = crypto.randomBytes(48).toString('hex');
  process.env.JWT_SECRET = JWT_SECRET;
}

/*---- Registration credential refresh ----
   When enabled, POST /api/auth/register on an existing customer email replaces
   the stored password hash with the newly entered password and revokes old
   sessions. Development/test defaults to enabled so local QA and account
   creation are never blocked by stale test credentials. Production defaults
   to disabled (opt in explicitly with ALLOW_REGISTER_CREDENTIAL_REFRESH=true
   only for controlled test deployments — never on a public production store). */
const rawRegisterRefresh = optional('ALLOW_REGISTER_CREDENTIAL_REFRESH');
const ALLOW_REGISTER_CREDENTIAL_REFRESH = rawRegisterRefresh === undefined
  ? !isProduction
  : /^(1|true|yes|on)$/i.test(rawRegisterRefresh);
if (isProduction && ALLOW_REGISTER_CREDENTIAL_REFRESH) {
  console.warn('⌘ WARNING: ALLOW_REGISTER_CREDENTIAL_REFRESH is enabled in production — any public CREATE ACCOUNT can replace an existing customer password.');
}

/*---- Supabase (required in production; degradable in development) ----*/
const rawSupabaseUrl = optional('SUPABASE_URL');
const rawServiceKey = optional('SUPABASE_SERVICE_ROLE_KEY');
const rawAnonKey = optional('SUPABASE_ANON_KEY');

function apiKeyRole(key) {
  const parts = String(key || '').split('.');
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

const serviceKeyValid = (key) => apiKeyRole(key) === 'service_role'
  || /^sb_secret_[A-Za-z0-9_-]+$/.test(String(key || ''));
const anonKeyValid = (key) => apiKeyRole(key) === 'anon'
  || /^sb_publishable_[A-Za-z0-9_-]+$/.test(String(key || ''));

let SUPABASE_URL = rawSupabaseUrl;
let SUPABASE_SERVICE_ROLE_KEY = rawServiceKey;
let SUPABASE_ANON_KEY = rawAnonKey;
let SUPABASE_ENABLED = true;

function degradeSupabase(name, reason) {
  if (isProduction) fail(name, reason);
  console.warn(`⌘ NOTE: ${name} ${reason} — database-backed routes will answer 503 until fixed.`);
  SUPABASE_ENABLED = false;
}

if (!SUPABASE_URL || PLACEHOLDER_PATTERN.test(SUPABASE_URL)
  || !/^https:\/\/[a-z0-9-]+\.supabase\.(co|in)$/i.test(SUPABASE_URL)) {
  degradeSupabase('SUPABASE_URL', 'is missing or not a valid Supabase project URL');
  SUPABASE_URL = SUPABASE_URL || '';
}
if (!SUPABASE_SERVICE_ROLE_KEY || PLACEHOLDER_PATTERN.test(SUPABASE_SERVICE_ROLE_KEY)
  || !serviceKeyValid(SUPABASE_SERVICE_ROLE_KEY)) {
  degradeSupabase('SUPABASE_SERVICE_ROLE_KEY', 'must be the service_role JWT or an "sb_secret_…" key');
  SUPABASE_SERVICE_ROLE_KEY = SUPABASE_SERVICE_ROLE_KEY || '';
}
if (!SUPABASE_ANON_KEY || PLACEHOLDER_PATTERN.test(SUPABASE_ANON_KEY)
  || !anonKeyValid(SUPABASE_ANON_KEY)) {
  degradeSupabase('SUPABASE_ANON_KEY', 'must be the anon JWT or an "sb_publishable_…" key');
  SUPABASE_ANON_KEY = SUPABASE_ANON_KEY || '';
}

/*---- Stripe (optional, never fatal in development) ----*/
let STRIPE_SECRET_KEY = optional('STRIPE_SECRET_KEY');
let STRIPE_PUBLISHABLE_KEY = optional('STRIPE_PUBLISHABLE_KEY');
let STRIPE_WEBHOOK_SECRET = optional('STRIPE_WEBHOOK_SECRET');

/* Explicit, temporary staging opt-in. OFF by default. When production is
   running with Stripe test keys (sk_test_/pk_test_) the live-key guard below
   still FAILS unless this flag is literally true. Enabling it ONLY relaxes
   the key-mode check: the webhook signing secret remains mandatory and
   server-side pricing is untouched. */
const ALLOW_TEST_STRIPE_IN_PROD = asBool(optional('ALLOW_TEST_STRIPE_IN_PROD'), false);

function badOptional(name, value, pattern) {
  if (!value || pattern.test(value)) return false;
  if (isProduction) fail(name, 'has an invalid format');
  console.warn(`⌘ NOTE: ${name} has an invalid format — ignoring it (online card payment disabled).`);
  return true;
}

if (badOptional('STRIPE_SECRET_KEY', STRIPE_SECRET_KEY, /^$|^sk_(test|live)_[A-Za-z0-9]{16,}$/)) STRIPE_SECRET_KEY = undefined;
if (badOptional('STRIPE_PUBLISHABLE_KEY', STRIPE_PUBLISHABLE_KEY, /^$|^pk_(test|live)_[A-Za-z0-9]{16,}$/)) STRIPE_PUBLISHABLE_KEY = undefined;
if (badOptional('STRIPE_WEBHOOK_SECRET', STRIPE_WEBHOOK_SECRET, /^$|^whsec_[A-Za-z0-9+/=]{8,}$/)) STRIPE_WEBHOOK_SECRET = undefined;

if (Boolean(STRIPE_SECRET_KEY) !== Boolean(STRIPE_PUBLISHABLE_KEY)) {
  console.warn('⌘ NOTE: STRIPE_SECRET_KEY and STRIPE_PUBLISHABLE_KEY should be set together.');
}

const secretMode = /^sk_live_/.test(STRIPE_SECRET_KEY || '') ? 'live'
  : /^sk_test_/.test(STRIPE_SECRET_KEY || '') ? 'test' : null;
const publishableMode = /^pk_live_/.test(STRIPE_PUBLISHABLE_KEY || '') ? 'live'
  : /^pk_test_/.test(STRIPE_PUBLISHABLE_KEY || '') ? 'test' : null;

/* Production money guard: live mode must never silently run on test keys,
   and the webhook signing secret is mandatory whenever Stripe is enabled so
   paid sessions can only be finalized from authenticated Stripe events. */
if (isProduction) {
  if (secretMode === 'test' && !ALLOW_TEST_STRIPE_IN_PROD) {
    fail('STRIPE_SECRET_KEY', 'is a test-mode key (sk_test_…) — live production requires an sk_live_… key (or explicitly opt in to temporary staging with ALLOW_TEST_STRIPE_IN_PROD=true)');
  }
  if (publishableMode === 'test' && !ALLOW_TEST_STRIPE_IN_PROD) {
    fail('STRIPE_PUBLISHABLE_KEY', 'is a test-mode key (pk_test_…) — live production requires a pk_live_… key (or explicitly opt in to temporary staging with ALLOW_TEST_STRIPE_IN_PROD=true)');
  }
  if (Boolean(STRIPE_SECRET_KEY) !== Boolean(STRIPE_PUBLISHABLE_KEY)) {
    fail('STRIPE_PUBLISHABLE_KEY', 'must be set together with STRIPE_SECRET_KEY in production');
  }
  if (secretMode && publishableMode && secretMode !== publishableMode) {
    fail('STRIPE_PUBLISHABLE_KEY', 'mode must match STRIPE_SECRET_KEY');
  }
  if (STRIPE_SECRET_KEY && !STRIPE_WEBHOOK_SECRET) {
    fail('STRIPE_WEBHOOK_SECRET', 'is required in production when Stripe is enabled — webhooks must be signature-verified');
  }
  if (ALLOW_TEST_STRIPE_IN_PROD && (secretMode === 'test' || publishableMode === 'test')) {
    console.warn('══════════════════════════════════════════════════════');
    console.warn('⌘ WARNING: STRIPE STAGING TEST MODE IN PRODUCTION');
    console.warn('⌘ ALLOW_TEST_STRIPE_IN_PROD=true is active and production is');
    console.warn('⌘ running with TEST keys (sk_test_/pk_test_). No real money');
    console.warn('⌘ can be collected. Webhook signatures remain mandatory and');
    console.warn('⌘ every price is still computed server-side from the database.');
    console.warn('⌘ Before taking real money: replace with sk_live_/pk_live_ +');
    console.warn('⌘ live whsec_ and REMOVE ALLOW_TEST_STRIPE_IN_PROD.');
    console.warn('══════════════════════════════════════════════════════');
  } else if (ALLOW_TEST_STRIPE_IN_PROD && (secretMode === 'live' || publishableMode === 'live')) {
    console.warn('⌘ NOTE: ALLOW_TEST_STRIPE_IN_PROD is set but live Stripe keys are in use — the staging override has no effect. Remove it before launch.');
  }
}

const STRIPE_TEST_IN_PROD = isProduction && ALLOW_TEST_STRIPE_IN_PROD
  && (secretMode === 'test' || publishableMode === 'test');
const STRIPE_MODE = secretMode || publishableMode || null;

if (!STRIPE_SECRET_KEY) {
  console.warn('⌘ NOTE: Stripe is not configured — online checkout is disabled, Cash on Delivery still works.');
}

/*---- Frontend URL ----*/
const rawFrontend = optional('FRONTEND_URL', `http://localhost:${PORT}`);
let FRONTEND_URL;
try {
  const parsed = new URL(rawFrontend);
  if (!/^https?:$/.test(parsed.protocol) || !parsed.host) throw new Error('bad protocol');
  FRONTEND_URL = parsed.origin;
} catch {
  if (isProduction) {
    fail('FRONTEND_URL', `must be an absolute http(s) origin (e.g. http://localhost:${PORT})`);
  }
  console.warn(`⌘ NOTE: FRONTEND_URL "${rawFrontend}" is invalid — using http://localhost:${PORT}.`);
  FRONTEND_URL = `http://localhost:${PORT}`;
}

/*---- FAEE Circle email delivery (optional, never fatal) ----
   Any key still holding an example/placeholder value is treated as unset,
   so the backend stores the subscription and reports a clear
   "not_configured" status instead of crashing or trying bad credentials. */
const cleanOptional = (name) => {
  const raw = optional(name);
  if (!raw || PLACEHOLDER_PATTERN.test(raw)) return undefined;
  return raw;
};

let MAIL_PROVIDER = String(cleanOptional('MAIL_PROVIDER') || 'auto').trim().toLowerCase();
let RESEND_API_KEY = cleanOptional('RESEND_API_KEY');
const RESEND_API_URL = cleanOptional('RESEND_API_URL') || 'https://api.resend.com/emails';
const SMTP_HOST = cleanOptional('SMTP_HOST');
const SMTP_PORT = asInt(cleanOptional('SMTP_PORT'), 587);
const SMTP_SECURE = asBool(cleanOptional('SMTP_SECURE'), SMTP_PORT === 465);
const SMTP_USER = cleanOptional('SMTP_USER') || cleanOptional('GMAIL_USER');
const SMTP_PASS = cleanOptional('SMTP_PASS') || cleanOptional('SMTP_PASSWORD') || cleanOptional('GMAIL_APP_PASSWORD');
const SMTP_ALLOW_INSECURE = asBool(cleanOptional('SMTP_ALLOW_INSECURE'), false);
const SMTP_CONNECTION_TIMEOUT_MS = asInt(cleanOptional('SMTP_CONNECTION_TIMEOUT_MS'), 20000);
const SMTP_AUTH_METHOD = String(cleanOptional('SMTP_AUTH_METHOD') || 'auto').trim().toLowerCase();
const MAIL_WEBHOOK_URL = cleanOptional('MAIL_WEBHOOK_URL') || cleanOptional('APPS_SCRIPT_URL') || cleanOptional('GOOGLE_SCRIPT_URL');
const MAIL_WEBHOOK_SECRET = cleanOptional('MAIL_WEBHOOK_SECRET');
const MAIL_HTTP_TIMEOUT_MS = asInt(cleanOptional('MAIL_HTTP_TIMEOUT_MS'), 15000);
const MAIL_FROM = cleanOptional('MAIL_FROM') || cleanOptional('RESEND_FROM') || cleanOptional('SMTP_FROM');
const configuredInbox = cleanOptional('FAEE_MAIN_INBOX') || cleanOptional('CONTACT_EMAIL') || cleanOptional('MAIL_TO');
/* Default FAEE main inbox when none of FAEE_MAIN_INBOX / CONTACT_EMAIL / MAIL_TO is set. */
const DEFAULT_FAEE_MAIN_INBOX = 'mohamedahzan768@gmail.com';
const FAEE_MAIN_INBOX = configuredInbox || DEFAULT_FAEE_MAIN_INBOX;

if (!RESEND_API_KEY && !MAIL_WEBHOOK_URL && !SMTP_HOST) {
  if (isProduction) {
    console.warn('⌘ NOTE: FAEE Circle email delivery is not configured — subscriptions are stored in Supabase and flagged delivery=not_configured. Set FAEE_MAIN_INBOX + RESEND_API_KEY (or SMTP_* / MAIL_WEBHOOK_URL) in faee-backend/.env.');
  }
}

/*---- Admin dashboard credentials (server-side only, never exposed) ----
   Admin sign-in is strictly environment-configured: ADMIN_EMAIL plus
   ADMIN_PASSWORD (or ADMIN_PASSWORD_HASH, bcrypt $2a/$2b) must be set in
   faee-backend/.env. There are NO hardcoded fallback credentials — if they
   are missing, ADMIN_ENABLED is false and /api/admin/login answers 503
   instead of accepting a default login. Admin sessions use the same HS256
   token + profiles.token_version contract as customers, with role='admin'. */
const configuredAdminEmail = String(cleanOptional('ADMIN_EMAIL') || '').trim().toLowerCase();
const configuredAdminPassword = cleanOptional('ADMIN_PASSWORD');
const rawAdminHash = cleanOptional('ADMIN_PASSWORD_HASH');
const ADMIN_PASSWORD_HASH = rawAdminHash && /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/.test(rawAdminHash)
  ? rawAdminHash
  : undefined;

const ADMIN_EMAIL = configuredAdminEmail;
const ADMIN_PASSWORD = configuredAdminPassword;
const ADMIN_NAME = (cleanOptional('ADMIN_NAME') || 'FAEE Admin').slice(0, 100);
const ADMIN_ENABLED = Boolean(ADMIN_EMAIL
  && /^[^\s@]{1,64}@[^\s@]{1,253}\.[^\s@]{2,}$/.test(ADMIN_EMAIL)
  && (ADMIN_PASSWORD || ADMIN_PASSWORD_HASH));

/*---- Catalog capacity & image pipeline ----
   The storefront comfortably runs at 500–700 products. The hard ceiling
   defaults to 1,000 (well above the 700 target) and the soft limit defaults
   to 500 so the owner sees a clear headroom warning before the catalog fills.
   Quality-safe image pipeline: small / medium photos (≤ 4 MB and ≤ 2048 px)
   are uploaded byte-for-byte without re-encoding. Only very large (> 4 MB) or
   oversized (> 2048 px longest side) photos are re-encoded at 0.92 quality
   (server-side sharp when available, otherwise the admin client resizes
   with canvas before upload). Uploads accept up to 100 MB safely. */
const MAX_CATALOG_PRODUCTS = Math.max(1, asInt(optional('MAX_CATALOG_PRODUCTS'), 1000));
const CATALOG_SOFT_LIMIT = Math.min(
  MAX_CATALOG_PRODUCTS,
  Math.max(1, asInt(optional('CATALOG_SOFT_LIMIT'), 500)),
);
const IMAGE_MAX_UPLOAD_BYTES = Math.max(
  10 * 1024 * 1024,
  asInt(optional('IMAGE_MAX_UPLOAD_BYTES'), 100 * 1024 * 1024),
);
const IMAGE_MAX_DIMENSION = Math.max(400, asInt(optional('IMAGE_MAX_DIMENSION'), 2048));
const IMAGE_OPTIMIZE_THRESHOLD_BYTES = Math.max(
  0,
  asInt(optional('IMAGE_OPTIMIZE_THRESHOLD_BYTES'), 4 * 1024 * 1024),
);

/*---- Durable storage configuration ----
   FAEE_PERSISTENT_DIR points to a mounted persistent volume (Render disk,
   Fly volume, Docker volume, external drive…). When set, products.json,
   backup-storage.json, backups/catalog/ and uploads/ all live there.
   When unset, the local paths remain the default mirror and Supabase
   Storage is the durable off-disk copy. Bucket names are optional. */
const validBucketName = (value) => /^[a-z0-9][a-z0-9._-]{1,62}$/i.test(String(value || ''));
const rawImageBucket = cleanOptional('FAEE_IMAGE_BUCKET');
if (rawImageBucket && !validBucketName(rawImageBucket)) {
  console.warn(`⌘ NOTE: FAEE_IMAGE_BUCKET "${rawImageBucket}" is not a valid bucket name — using "faee-catalog".`);
}
const FAEE_IMAGE_BUCKET = rawImageBucket && validBucketName(rawImageBucket) ? rawImageBucket : 'faee-catalog';
const rawDataBucket = cleanOptional('FAEE_DATA_BUCKET');
if (rawDataBucket && !validBucketName(rawDataBucket)) {
  console.warn(`⌘ NOTE: FAEE_DATA_BUCKET "${rawDataBucket}" is not a valid bucket name — using "faee-catalog-backups".`);
}
const FAEE_DATA_BUCKET = rawDataBucket && validBucketName(rawDataBucket) ? rawDataBucket : 'faee-catalog-backups';
const FAEE_PERSISTENT_DIR = cleanOptional('FAEE_PERSISTENT_DIR') || null;

/*---- CORS ----*/
const rawCors = optional('CORS_ORIGINS');
const invalidOrigin = (o) => !/^https?:\/\/[^\s/:?#]+(:\d+)?$/.test(o);
const parsedCors = (rawCors ?? 'http://localhost:5500,http://127.0.0.1:5500')
  .split(',').map((s) => s.trim()).filter(Boolean);
const validCors = parsedCors.filter((o) => !invalidOrigin(o));
const invalidProd = parsedCors.filter(invalidOrigin);

if (isProduction) {
  if (!rawCors) fail('CORS_ORIGINS', 'is required in production — no localhost fallback is applied');
  if (invalidProd.length > 0) {
    console.error(`⌘ FATAL: CORS_ORIGINS contains malformed origin(s): ${invalidProd.join(', ')}`);
    process.exit(1);
  }
} else if (invalidProd.length > 0) {
  console.warn(`⌘ NOTE: CORS_ORIGINS ignored malformed origin(s): ${invalidProd.join(', ')}`);
}

const env = {
  NODE_ENV,
  PORT,
  PORT_FALLBACK_LIMIT,
  HOST,
  SUPABASE_URL: SUPABASE_URL || null,
  SUPABASE_SERVICE_ROLE_KEY: SUPABASE_SERVICE_ROLE_KEY || null,
  SUPABASE_ANON_KEY: SUPABASE_ANON_KEY || null,
  SUPABASE_ENABLED,
  JWT_SECRET,
  JWT_EXPIRES_IN: optional('JWT_EXPIRES_IN', '7d'),
  ALLOW_REGISTER_CREDENTIAL_REFRESH,
  CORS_ORIGINS: validCors.length ? validCors : ['http://localhost:5500', 'http://127.0.0.1:5500'],
  RATE_LIMIT_WINDOW_MS: asInt(optional('RATE_LIMIT_WINDOW_MS'), 15 * 60 * 1000),
  RATE_LIMIT_GENERAL_MAX: asInt(optional('RATE_LIMIT_GENERAL_MAX'), 300),
  RATE_LIMIT_AUTH_MAX: asInt(optional('RATE_LIMIT_AUTH_MAX'), 10),
  STRIPE_SECRET_KEY,
  STRIPE_PUBLISHABLE_KEY,
  STRIPE_WEBHOOK_SECRET,
  STRIPE_MODE,
  STRIPE_TEST_IN_PROD,
  ALLOW_TEST_STRIPE_IN_PROD,
  STRIPE_CURRENCY: 'aed',
  FRONTEND_URL,
  /* FAEE Circle email delivery */
  MAIL_PROVIDER,
  FAEE_MAIN_INBOX,
  MAIL_FROM,
  RESEND_API_KEY,
  RESEND_API_URL,
  SMTP_HOST,
  SMTP_PORT,
  SMTP_SECURE,
  SMTP_USER,
  SMTP_PASS,
  SMTP_ALLOW_INSECURE,
  SMTP_CONNECTION_TIMEOUT_MS,
  SMTP_AUTH_METHOD,
  MAIL_WEBHOOK_URL,
  MAIL_WEBHOOK_SECRET,
  MAIL_HTTP_TIMEOUT_MS,
  /* Admin dashboard gate */
  ADMIN_EMAIL,
  ADMIN_PASSWORD,
  ADMIN_PASSWORD_HASH,
  ADMIN_NAME,
  ADMIN_ENABLED,
  /* Catalog capacity & image pipeline */
  MAX_CATALOG_PRODUCTS,
  CATALOG_SOFT_LIMIT,
  IMAGE_MAX_UPLOAD_BYTES,
  IMAGE_MAX_DIMENSION,
  IMAGE_OPTIMIZE_THRESHOLD_BYTES,
  /* Durable storage */
  FAEE_PERSISTENT_DIR,
  FAEE_IMAGE_BUCKET,
  FAEE_DATA_BUCKET,
};

module.exports = { env, isProduction };
