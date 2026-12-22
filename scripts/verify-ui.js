/* ============================================================
   FAEE — Storefront UI verifier (`npm run verify` → UI group)
   Static checks (no execution):
     1. Every active storefront JS file compiles (vm.Script).
     2. The retired "Server offline" error banner text does not exist
        anywhere in active UI files.
     3. Critical page hooks/DOM ids and script includes are intact
        (navbar, checkout, orders, PDF bill, lookbook, collections,
        new-in, tracking).
   ============================================================ */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');

const UI_JS = [
  'script.js',
  'collections.js',
  'new-in.js',
  'lookbook.js',
  'royal-new.js',
  'journal.js',
  'store/api.js',
  'store/auth-guard.js',
  'store/orders.js',
  'store/checkout.js',
  'store/track.js',
  'store/success.js',
  'store/link.js',
  'store/phone.js',
  'store/social.js',
  'admin.js',
];

const UI_TEXT = [
  ...UI_JS,
  'admin.html',
  'index.html',
  'checkout.html',
  'orders.html',
  'track.html',
  'success.html',
  'collections.html',
  'lookbook.html',
  'new-in.html',
  'journal.html',
];

const FORBIDDEN_BANNER = [
  /Server offline\b/i,
  /showing your last saved orders/i,
  /store server is offline/i,
  /server is unreachable/i,
  /The FAEE server is unreachable/i,
  /start the backend\s*\(/i,
  /Start it with `cd faee-backend/i,
];

const REQUIRED_HOOKS = [
  ['index.html', ['id="cartBtn"', 'id="ftClubForm"', 'id="ftName"', 'id="ftClubEmail"', 'id="ftClubStatus"', 'store/api.js', 'store/link.js', 'script.js']],
  ['checkout.html', ['id="authGate"', 'id="checkoutZone"', 'id="bagList"', 'id="placeOrderBtn"', 'id="placeNote"', 'id="authFormSignIn"', 'id="authFormRegister"', 'id="inPassword"', 'id="regPassword"', 'id="pwRules"', 'data-pw-toggle="inPassword"', 'data-pw-toggle="regPassword"', 'store/checkout.js']],
  ['orders.html', ['id="authGate"', 'id="ordersZone"', 'id="ordersTabs"', 'id="ordersList"', 'id="ordersNote"', 'id="orderActionDialog"', 'store/orders.js']],
  ['track.html', ['id="trackForm"', 'id="orderInput"', 'id="trackNote"', 'id="resultZone"', 'store/track.js']],
  ['success.html', ['id="orderNumberDisplay"', 'id="pdfBillBtn"', 'id="receiptItems"', 'store/success.js']],
  ['collections.html', ['store/api.js', 'store/link.js', 'script.js']],
  ['lookbook.html', ['store/api.js', 'store/link.js']],
  ['new-in.html', ['id="cartBtn"', 'store/api.js', 'script.js']],
  ['journal.html', ['id="jrArticle"', 'journal-data.js', 'journal.js', 'script.js']],
  ['admin.html', [
    'id="adminLogin"', 'id="adminLoginForm"', 'id="adminEmail"', 'id="adminPassword"',
    'id="adminPwToggle"', 'data-pw-toggle="adminPassword"', 'id="adminApp"', 'id="adminKpis"',
    'id="chartTrend"', 'id="chartPayment"', 'id="chartCategory"', 'id="chartPipeline"',
    'id="ordersTbody"', 'id="ordersStatusFilters"', 'id="customersTbody"', 'id="orderDrawer"',
    'id="orderDrawerBody"', 'id="catalogAddBtn"', 'id="catalogProductsTbody"', 'id="catalogSnapshotsList"',
    'id="catalogSnapshotsEmpty"', 'id="catalogProductForm"', 'id="catalogProductDrawer"',
    'id="catalogCapacityBanner"', 'id="catalogPagination"', 'id="catalogPageInfo"', 'id="catalogPageSize"',
    'id="catalogPrevPage"', 'id="catalogNextPage"', 'id="catalogBackupSearch"', 'id="catalogBackupPagination"',
    'auto-optimized',
    'id="catalogBackupBtn"', 'id="catalogBackupDrawer"', 'id="catalogBackupDrawerClose"',
    'id="catalogBackupProducts"', 'id="catalogBackupStatus"', 'id="catalogRestoreLatestBtn"',
    'Backup Storage', 'Saved copy of your products for quick recovery',
    'admin.js',
  ]],
];

const CIRCLE_WIRING = [
  ['script.js', ['faee_circle_queue_v1', 'faee:api-online', 'postCircle', 'subscribeCircle']],
  ['store/api.js', ['/api/newsletter/subscribe', 'subscribeCircle']],
];

const results = [];
const verify = (group, ok, detail) => results.push({ group, state: ok ? 'PASS' : 'FAIL', detail });

/* 1 · syntax */
let syntaxBad = 0;
let compiled = 0;
for (const rel of UI_JS) {
  const file = path.join(ROOT, rel);
  try {
    new vm.Script(fs.readFileSync(file, 'utf8'), { filename: file });
    compiled += 1;
  } catch (err) {
    syntaxBad += 1;
    console.error(`✗ Syntax error in ${rel}: ${err.message}`);
  }
}
verify('UI SYNTAX', syntaxBad === 0, `${compiled}/${UI_JS.length} storefront scripts compile`);

/* 2 · no offline banner text in active UI */
const hits = [];
for (const rel of UI_TEXT) {
  const file = path.join(ROOT, rel);
  let src;
  try { src = fs.readFileSync(file, 'utf8'); } catch { continue; }
  for (const pattern of FORBIDDEN_BANNER) {
    if (pattern.test(src)) hits.push(`${rel} ← ${pattern}`);
  }
}
verify('NO OFFLINE BANNER', hits.length === 0,
  hits.length === 0
    ? `${UI_TEXT.length} active UI files are free of "Server offline" / retired error-banner text`
    : `forbidden banner text found: ${hits.join(' • ')}`);

/* 3 · critical page hooks remain intact */
const missingHooks = [];
for (const [rel, hooks] of REQUIRED_HOOKS) {
  let src = '';
  try { src = fs.readFileSync(path.join(ROOT, rel), 'utf8'); } catch {
    missingHooks.push(`${rel} (missing file)`);
    continue;
  }
  for (const hook of hooks) {
    if (!src.includes(hook)) missingHooks.push(`${rel} missing ${hook}`);
  }
}
verify('PAGE HOOKS', missingHooks.length === 0,
  missingHooks.length === 0
    ? 'navbar, FAEE Circle form, checkout, orders, tracking, PDF bill, lookbook, collections, new-in and journal hooks intact'
    : missingHooks.join(' • '));

/* 4 · FAEE Circle form ↔ API ↔ offline queue wiring */
const missingCircleWiring = [];
for (const [rel, needles] of CIRCLE_WIRING) {
  let src = '';
  try { src = fs.readFileSync(path.join(ROOT, rel), 'utf8'); } catch {
    missingCircleWiring.push(`${rel} (missing file)`);
    continue;
  }
  for (const needle of needles) {
    if (!src.includes(needle)) missingCircleWiring.push(`${rel} missing ${needle}`);
  }
}
verify('CIRCLE WIRING', missingCircleWiring.length === 0,
  missingCircleWiring.length === 0
    ? 'footer form posts to /api/newsletter/subscribe; localStorage faee_circle_queue_v1 auto-syncs on faee:api-online'
    : missingCircleWiring.join(' • '));

/* 5 · Auth UI wiring: sign in / create account / password eye toggles / refresh handling */
const checkoutJs = fs.readFileSync(path.join(ROOT, 'store', 'checkout.js'), 'utf8');
const authWiring = [
  ['store/api.js', ['/api/auth/register', '/api/auth/login', '/api/auth/logout']],
  ['store/checkout.js', [
    'API.api.register(name, email, password)',
    'API.api.login(email, password)',
    'result && result.updated',
    'data-pw-toggle',
    'updatePasswordFeedback',
    'invalid_password',
    'account_not_found',
  ]],
];
const missingAuthWiring = [];
for (const [rel, needles] of authWiring) {
  let src = '';
  try { src = fs.readFileSync(path.join(ROOT, rel), 'utf8'); } catch {
    missingAuthWiring.push(`${rel} (missing file)`);
    continue;
  }
  for (const needle of needles) {
    if (!src.includes(needle)) missingAuthWiring.push(`${rel} missing ${needle}`);
  }
}
if (!/eye|pw-toggle|pwToggles/.test(checkoutJs)) missingAuthWiring.push('store/checkout.js missing password visibility wiring');
verify('AUTH UI WIRING', missingAuthWiring.length === 0,
  missingAuthWiring.length === 0
    ? 'CREATE ACCOUNT refreshes existing credentials with clear success note; SIGN IN handles invalid_password/account_not_found; eye toggles + strength rules wired on both password fields'
    : missingAuthWiring.join(' • '));

/* 6 · Admin console wiring + storefront Admin Login entry points */
const adminJs = fs.readFileSync(path.join(ROOT, 'admin.js'), 'utf8');
const adminCss = fs.readFileSync(path.join(ROOT, 'admin.css'), 'utf8');
const mainCss = fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8');
const adminWiring = [
  ['admin.js', [
    '/api/admin/login', '/api/admin/overview', '/api/admin/orders', '/api/admin/customers',
    'faee_admin_session_v1', '/status', 'Authorization', 'Bearer',
    'adminPwToggle', 'is-showing',
    /* Backup Storage drawer: product list + per-item restore/remove + restore all */
    '/api/admin/catalog/backup', '/api/admin/catalog/backup/storage/',
    '/api/admin/catalog/restore/latest',
    'Restore to Store', 'Remove from Backup', 'Restore All Products',
    /* Paginated catalog + Backup Storage search + client image optimiser */
    'catalogCapacityBanner', 'catalogQueryString', 'catalogBackupSearch', 'optimizeCatalogImageFile',
  ]],
  ['admin.html', [
    'Admin Sign In', 'adm-login', 'adm-drawer', 'adm-sidebar', 'adminPwToggle',
    'Backup Storage', 'Saved copy of your products for quick recovery',
    'Restore All Products', 'Saved Products',
    'Removing a product from Backup Storage does not remove it from your website.',
  ]],
];
const missingAdminWiring = [];
for (const [rel, needles] of adminWiring) {
  let src = '';
  try { src = fs.readFileSync(path.join(ROOT, rel), 'utf8'); } catch {
    missingAdminWiring.push(`${rel} (missing file)`);
    continue;
  }
  for (const needle of needles) {
    if (!src.includes(needle)) missingAdminWiring.push(`${rel} missing ${needle}`);
  }
}
if (/console\.(error|warn|log)\s*\(/.test(adminJs)) missingAdminWiring.push('admin.js must stay free of console logging');
/* Backup Storage UI stays plain-language: no retired snapshot/audit/checksum terms. */
const RETIRED_BACKUP_TERMS = [
  ['admin.html', /Snapshot History|audit trail|checksum/i],
  ['admin.js', /Snapshot History|audit trail|checksum/i],
  ['admin.js', /\/api\/admin\/catalog\/backup\/export/],
  ['admin.html', /id="catalogCreateSnapshotBtn"|id="catalogExportBackupBtn"|id="catalogImportBtn"|id="catalogBackupCount"|id="catalogBackupLastVerified"/],
];
for (const [rel, pattern] of RETIRED_BACKUP_TERMS) {
  let src = '';
  try { src = fs.readFileSync(path.join(ROOT, rel), 'utf8'); } catch { continue; }
  if (pattern.test(src)) missingAdminWiring.push(`${rel} still contains retired Backup drawer text/markup (${pattern})`);
}
/* Catalog toolbar must not reintroduce Min / Max price filter inputs. */
for (const rel of ['admin.html', 'admin.js', 'admin.css']) {
  let src = '';
  try { src = fs.readFileSync(path.join(ROOT, rel), 'utf8'); } catch { continue; }
  if (/catalog(?:Min|Max)Price|adm-cat-price-(?:wrap|input|dash)/.test(src)) {
    missingAdminWiring.push(`${rel} still contains retired Min/Max price filter markup`);
  }
}
if (!/\.adm-sidebar/.test(adminCss) || !/#24060A/i.test(adminCss) || !/#D4AF37/i.test(adminCss)) {
  missingAdminWiring.push('admin.css missing burgundy/gold admin palette');
}
if (!/font-variant-numeric:\s*tabular-nums/.test(adminCss)) missingAdminWiring.push('admin.css missing tabular numerals');
for (const rel of ['index.html', 'collections.html', 'lookbook.html', 'new-in.html', 'journal.html']) {
  const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
  if (!src.includes('class="icon-btn admin-gate-btn" href="admin.html"')) missingAdminWiring.push(`${rel} missing desktop admin gate icon`);
  if (!src.includes('class="nav-admin-mobile"')) missingAdminWiring.push(`${rel} missing mobile admin login link`);
}
for (const rel of ['checkout.html', 'orders.html', 'track.html', 'success.html']) {
  const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
  if (!src.includes('st-chip st-admin-link') || !src.includes('href="admin.html"')) missingAdminWiring.push(`${rel} missing admin chip link`);
}
if (!/\.admin-gate-btn/.test(mainCss) || !/\.nav-admin-mobile/.test(mainCss)) missingAdminWiring.push('style.css missing admin gate styling');
verify('ADMIN UI WIRING', missingAdminWiring.length === 0,
  missingAdminWiring.length === 0
    ? 'admin login gate + password eye + live dashboard wired to /api/admin; Backup Storage drawer lists saved products with Restore to Store, Remove from Backup and Restore All Products; plain-language labels only; Min/Max price filter removed; no console logging'
    : missingAdminWiring.join(' • '));

/* 7 · Auth autofill guard: no prefill, hardened login inputs, storage purge */
const NOTE_TEXT = 'Note: Please remember your password. To sign in or track your orders, you must enter your exact email and exact password.';
const checkoutHtml = fs.readFileSync(path.join(ROOT, 'checkout.html'), 'utf8');
const adminHtml = fs.readFileSync(path.join(ROOT, 'admin.html'), 'utf8');
const storeCss = fs.readFileSync(path.join(ROOT, 'store', 'store.css'), 'utf8');
const storeApiJs = fs.readFileSync(path.join(ROOT, 'store', 'api.js'), 'utf8');
const authGuardJs = fs.readFileSync(path.join(ROOT, 'store', 'auth-guard.js'), 'utf8');
const prefillIssues = [];
const authInputSpecs = [
  ['checkout.html', checkoutHtml, ['inEmail', 'inPassword', 'regEmail', 'regPassword']],
  ['admin.html', adminHtml, ['adminEmail', 'adminPassword']],
];
for (const [rel, html, ids] of authInputSpecs) {
  for (const id of ids) {
    const tag = (html.match(new RegExp(`<input\\b[^>]*\\bid="${id}"[^>]*>`, 'i')) || [''])[0];
    if (!tag) { prefillIssues.push(`${rel} missing input #${id}`); continue; }
    if (/\bvalue\s*=/i.test(tag)) prefillIssues.push(`${rel} #${id} has a hardcoded value attribute`);
    if (!/\bautocomplete="new-password"/i.test(tag)) prefillIssues.push(`${rel} #${id} missing autocomplete="new-password"`);
    if (!/\bdata-lpignore="true"/i.test(tag)) prefillIssues.push(`${rel} #${id} missing data-lpignore="true"`);
    if (!/\breadonly\b/i.test(tag)) prefillIssues.push(`${rel} #${id} missing initial readonly autofill lock`);
    if (!/\bdata-faee-auth-field=/i.test(tag)) prefillIssues.push(`${rel} #${id} missing data-faee-auth-field`);
    if (!/\bdata-faee-name-base="[^"]+"/i.test(tag)) prefillIssues.push(`${rel} #${id} missing rotating-name base`);
    if (/\bautocomplete\s*=\s*["']off["']/i.test(tag)) prefillIssues.push(`${rel} #${id} uses autocomplete="off" instead of new-password`);
  }
}
if (!checkoutHtml.includes(NOTE_TEXT)) prefillIssues.push('checkout.html missing exact password reminder note text');
if (!/class="st-auth-cred-note"/.test(checkoutHtml)) prefillIssues.push('checkout.html missing .st-auth-cred-note element');
if (!/\.st-auth-cred-note\s*\{[^}]*#FAF7F2[^}]*#24060A/s.test(storeCss) || !/\.st-auth-cred-note\s*\{[^}]*#D4AF37/s.test(storeCss)) {
  prefillIssues.push('store/store.css missing burgundy/ivory/gold .st-auth-cred-note theme');
}
/* The shared guard must load before the page controller on both surfaces. */
for (const [rel, html, controller] of [
  ['checkout.html', checkoutHtml, 'store/checkout.js'],
  ['admin.html', adminHtml, 'admin.js'],
]) {
  const guardPos = html.indexOf('store/auth-guard.js');
  const controllerPos = html.indexOf(controller);
  if (guardPos === -1) prefillIssues.push(`${rel} missing store/auth-guard.js include`);
  else if (controllerPos !== -1 && guardPos > controllerPos) prefillIssues.push(`${rel} loads auth-guard.js after ${controller}`);
}
const guardWiring = [
  'data-faee-auth-field', 'new-password', 'data-lpignore', 'readonly',
  'pointerdown', 'touchstart', 'focus', 'keydown', 'beforeinput', 'paste',
  'animationstart', 'DOMContentLoaded', 'pageshow', '.persisted',
  'localStorage', 'sessionStorage', 'rotateName', 'purgeStorage', 'clearFields', 'hardReset',
];
for (const token of guardWiring) {
  if (!authGuardJs.includes(token)) prefillIssues.push(`store/auth-guard.js missing ${token} wiring`);
}
if (!/const LEGACY_AUTH_KEYS = \[/.test(storeApiJs) || !/const LIVE_STORAGE_KEYS = new Set\(\[/.test(storeApiJs) || !/function purgeLegacyAuthCaches\(\)/.test(storeApiJs)) {
  prefillIssues.push('store/api.js missing legacy credential cache purge wiring');
}
if (!/purgeLegacyAuthCaches\(\);\s*\n\s*bindGlobalHeaderActions\(\);/.test(storeApiJs)) prefillIssues.push('store/api.js does not purge legacy keys on boot');
if (!/function emptyAuthInputs\s*\(/.test(checkoutJs) || !/\.value = ''/.test(checkoutJs) || !/addEventListener\('pageshow'/.test(checkoutJs) || !/FAEE_AUTH_GUARD/.test(checkoutJs) || !/\.persisted/.test(checkoutJs) || !/DOMContentLoaded/.test(checkoutJs)) {
  prefillIssues.push('store/checkout.js missing empty-input reset / autofill-guard / pageshow wiring');
}
if (!/function clearLoginInputs\s*\(/.test(adminJs) || !/\.value = ''/.test(adminJs) || !/function isAdminStorageKey\(key\)/.test(adminJs) || !/LEGACY_ADMIN_KEYS/.test(adminJs) || !/FAEE_AUTH_GUARD/.test(adminJs) || !/\.persisted/.test(adminJs)) {
  prefillIssues.push('admin.js missing login-input reset / legacy purge / autofill-guard wiring');
}
/* No controller may hydrate a login field from saved/demo state. */
for (const [rel, src] of [['admin.js', adminJs], ['store/checkout.js', checkoutJs]]) {
  const savedRead = /(?:localStorage|sessionStorage)\.getItem\([^)]*(?:email|password|pass|login|signin|remember|demo|cred)/i;
  if (savedRead.test(src)) prefillIssues.push(`${rel} reads a saved credential key from storage`);
}
verify('AUTH PREFILL GUARD', prefillIssues.length === 0,
  prefillIssues.length === 0
    ? 'login inputs use new-password + data-lpignore + rotating names + readonly autofill lock; values hard-clear on mount, pageshow (e.persisted), focus, tab open and sign-out; cached credential keys purge on boot/pageshow/logout'
    : prefillIssues.join(' • '));

console.log('\n──────────────────────────────────────────────────────────────');
console.log(' FAEE · Storefront Verification');
console.log('──────────────────────────────────────────────────────────────');
for (const r of results) {
  console.log(` ${r.state === 'PASS' ? '✓' : '✗'} [${r.group}] ${r.detail}`);
}
console.log('──────────────────────────────────────────────────────────────');

if (results.some((r) => r.state !== 'PASS')) process.exit(1);
