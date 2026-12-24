#!/usr/bin/env node
/* ============================================================
   FAEE — End-to-End Integration Test (orders & payments)
   Zero dependencies. Node 18+ (global fetch).

   Flow under test:
     0. GET  /api/health
     1. POST /api/auth/register (+ /login when reusing) → JWT
     2. GET  /api/products            → pick a live, in-stock piece
        POST /api/cart + GET /api/cart → server-side cart pricing
     3. POST /api/orders/checkout     → COD, expect 201 + unique
        FAEE-MMYY-XXXXXXXX number, server-computed totals
        (a forged client "total_amount" must be ignored)
     4. GET  /api/orders/track/:order_number → public timeline,
        enriched authed view, 404 on an unknown number
     5. POST /api/payments/create-checkout-session → hosted Stripe
        Checkout URL + AED amount in fils, priced by the database;
        legacy /api/orders/checkout MUST refuse online payments
        (needs Stripe keys configured; otherwise SKIP)

   Run:
     node scripts/e2e-orders-payments.js
       FAEE_E2E_BASE            base URL  (default )
       FAEE_E2E_EMAIL           test account email (default: auto-generated
                                fresh account each run; pin one to reuse it)
       FAEE_E2E_PASSWORD        account password   (default: random per-run
                                password for the auto-generated account)
       FAEE_E2E_STRICT_GATEWAY=1  fail the Stripe step when the gateway
                                  is unconfigured instead of marking SKIP

   Exit code: 0 = all PASS/SKIP · 1 = at least one FAIL
   ============================================================ */

'use strict';

const crypto = require('crypto');

/* ---------- console colours ---------- */
const C = {
  green: (s) => `\x1b[32m${s}\x1b[0m`,
  red: (s) => `\x1b[31m${s}\x1b[0m`,
  yellow: (s) => `\x1b[33m${s}\x1b[0m`,
  cyan: (s) => `\x1b[36m${s}\x1b[0m`,
  dim: (s) => `\x1b[2m${s}\x1b[0m`,
  bold: (s) => `\x1b[1m${s}\x1b[0m`,
};

/* ---------- config ---------- */
const BASE = (process.env.FAEE_E2E_BASE || '').replace(/\/+$/, '');
const PASSWORD = process.env.FAEE_E2E_PASSWORD
  || `Qa-${crypto.randomBytes(18).toString('base64url')}`;
const AUTO_EMAIL = `qa-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}@faee-testing.local`;
const EMAIL = (process.env.FAEE_E2E_EMAIL || AUTO_EMAIL).toLowerCase();
const STRICT_GATEWAY = process.env.FAEE_E2E_STRICT_GATEWAY === '1';

const ORDER_NUMBER_RE = /^FAEE-[0-9]{4}-[A-F0-9]{8}$/;
const STRIPE_SESSION_RE = /^cs_live_[A-Za-z0-9_]+$/;

/* ---------- state + counters ---------- */
let token = '';
let codOrderNumber = '';

let passes = 0, fails = 0, skips = 0;
const sections = [];
let currentSection = { title: 'SETUP', logs: [] };
sections.push(currentSection);

const logRaw = (line) => process.stdout.write(line + '\n');

function banner(title) {
  currentSection = { title, logs: [] };
  sections.push(currentSection);
}

function pass(name, detail = '') {
  passes++;
  const line = `  ${C.green('✓ PASS')}  ${name}${detail ? C.dim(`  —  ${detail}`) : ''}`;
  currentSection.logs.push(line); logRaw(line);
}

function failStep(name, detail = '') {
  fails++;
  const line = `  ${C.red('✗ FAIL')}  ${name}${detail ? C.dim(`  —  ${detail}`) : ''}`;
  currentSection.logs.push(line); logRaw(line);
}

function skip(name, reason = '') {
  skips++;
  const line = `  ${C.yellow('⚠ SKIP')}  ${name}${reason ? C.dim(`  —  ${reason}`) : ''}`;
  currentSection.logs.push(line); logRaw(line);
}

function assert(ok, name, failDetail = '', passDetail = '') {
  if (ok) pass(name, passDetail); else failStep(name, failDetail);
}

/* pretty-print a response body — capped so runs stay readable */
function dump(body, cap = 1400) {
  const text = JSON.stringify(body, null, 1)
    .replace(/\n\s*/g, ' ')
    .slice(0, cap);
  const ellipsis = JSON.stringify(body).length > cap ? C.dim(' …') : '';
  logRaw(C.cyan(`    ↳ ${text}${ellipsis}`));
}

/* ---------- http core ---------- */
async function api(method, path, { body, auth = false } = {}) {
  const headers = { accept: 'application/json' };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (auth && token) headers.authorization = `Bearer ${token}`;

  const t0 = Date.now();
  let res, json = null;
  try {
    res = await fetch(BASE + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    try { json = await res.clone().json(); } catch { /* non-JSON body */ }
  } catch (err) {
    return { ok: false, status: 0, dur: Date.now() - t0, network: true,
      error: String(err.message || err).split(' (')[0], json: null };
  }
  return { ok: res.ok, status: res.status, dur: Date.now() - t0, network: false, json };
}

const ms = (d) => `${d}ms`;

function jwtPayload(t) {
  try {
    const payloadPart = String(t || '').split('.')[1];
    if (!payloadPart) return null;
    const b64 = payloadPart.replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(Buffer.from(b64, 'base64').toString('utf8'));
  } catch { return null; }
}

/* ============================================================
   STEP 0 — health
   ============================================================ */
async function step0Health() {
  banner('STEP 0 · HEALTH — GET /api/health');
  const r = await api('GET', '/api/health');
  dump(r.json === null ? { status: r.status } : r.json);
  if (r.status === 0) {
    failStep('Backend is reachable', `${BASE} — ${r.error} (start it: npm start)`);
    return false;
  }
  assert(r.ok && r.status === 200, 'GET /api/health → 200', `got ${r.status}`, ms(r.dur));
  return r.ok;
}

/* ============================================================
   STEP 1 — registration / login → JWT
   ============================================================ */
async function step1Auth() {
  banner('STEP 1 · AUTH — POST /api/auth/register, POST /api/auth/login');
  const reg = await api('POST', '/api/auth/register', {
    body: { email: EMAIL, password: PASSWORD, full_name: 'QA E2E Runner' },
  });
  dump(reg.json);

  if (reg.ok && reg.status === 201) {
    pass('Register → 201 { user, id }', ms(reg.dur));
  } else if (reg.ok && reg.status === 200 && reg.json && reg.json.updated) {
    pass('Register → 200 existing customer credential refreshed', ms(reg.dur));
  } else if (reg.status === 409) {
    skip('Register → 409 (credential refresh disabled / admin account)', 'pinned FAEE_E2E_EMAIL being reused');
  } else {
    failStep('Register usable', reg.network ? reg.error : `unexpected ${reg.status}`);
    return;
  }

  const login = await api('POST', '/api/auth/login', { body: { email: EMAIL, password: PASSWORD } });
  dump(login.json);
  assert(login.ok && login.status === 200, 'Login → 200 { token, user }',
    login.network ? login.error : `got ${login.status}`);
  token = (login.json && login.json.token) || '';

  const pay = jwtPayload(token);
  assert(Boolean(token && pay && pay.id && pay.email), 'Bearer JWT carries id + email',
    'token missing or payload unreadable',
    pay ? `role ${pay.role || 'customer'} · id ${String(pay.id).slice(0, 8)}…` : '');
}

/* ============================================================
   STEP 2 — catalogue + server-side cart pricing
   ============================================================ */
async function step2CatalogAndCart() {
  banner('STEP 2 · CATALOGUE & CART — GET /api/products · POST+GET /api/cart');

  const prod = await api('GET', '/api/products?page=1&limit=100&sort=newest');
  const list = (prod.json && prod.json.data) || [];
  dump({ ...prod.json, data: `…${list.length} products` });

  assert(prod.ok && prod.status === 200 && list.length > 0, 'Catalogue has live products',
    prod.network ? prod.error : (list.length ? `got ${prod.status}` : 'empty DB — seed it: node scripts/seed-from-source.js'),
    `${list.length} products · ${Object.keys((prod.json && prod.json.meta) || {}).length} meta fields`);

  const pick = list.find((p) => p.is_active !== false && Number(p.stock) > 0 && Number(p.price) > 0);
  if (!pick) {
    failStep('An in-stock piece exists to place an order with', 'nothing live to order');
    return null;
  }
  logRaw(C.dim(`    ↳ picked: ${pick.name} · AED ${Math.round(Number(pick.price) || 0)} · stock ${pick.stock} · ${pick.sku || pick.id.slice(0, 8)}`));

  /* cart write */
  const add = await api('POST', '/api/cart', { body: { product_id: pick.id, quantity: 1 }, auth: true });
  dump(add.json);
  assert(add.ok && (add.status === 200 || add.status === 201),
    `POST /api/cart → accepted`, `got ${add.status}`, ms(add.dur));

  /* server-side re-price: subtotal must come from the DB, not from us */
  const cart = await api('GET', '/api/cart', { auth: true });
  dump(cart.json);
  const meta = (cart.json && cart.json.meta) || {};
  const expectedSubtotal = Math.round(Number(pick.price) || 0);
  assert(cart.ok && cart.status === 200
    && Number(meta.subtotal) === expectedSubtotal,
    'GET /api/cart — whole-AED subtotal re-priced server-side from the DB',
    `cart sub ${meta.subtotal} vs rounded DB price AED ${expectedSubtotal}`,
    `AED ${meta.subtotal} · price authority = the database`);
  return pick;
}

/* ============================================================
   STEP 3 — COD checkout
   ============================================================ */
async function step3CodCheckout(pick) {
  banner('STEP 3 · COD CHECKOUT — POST /api/orders/checkout');
  if (!pick) { skip('COD placement', 'no product to buy'); return; }

  const expectedSub = Math.round(Number(pick.price) || 0);
  /* TEMP WEBHOOK VERIFICATION TEST: AED 1 below AED 500 (original was AED 20). */
  const expectedFee = expectedSub >= 500 ? 0 : 1; /* restore 20 after test */
  const expectedTotal = expectedSub + expectedFee;

  /* a forged total_amount / amount ride along on purpose —
     the server must never read a client-supplied total. */
  const body = {
    payment_method: 'cod',
    items: [{ product_id: pick.id, quantity: 1 }],
    customer: { full_name: 'QA E2E Runner', email: EMAIL },
    shipping: {
      phone: '+971500000000',
      address_line_1: 'QA Tower, Sheikh Zayed Road',
      address_line_2: 'Flat 404',
      city: 'Dubai',
      country: 'United Arab Emirates',
      postal_code: '00000',
    },
    total_amount: 0.01,
    amount: 1,
  };

  const r = await api('POST', '/api/orders/checkout', { body, auth: true });
  dump(r.json);
  assert(r.ok && r.status === 201, 'COD checkout → 201',
    r.network ? r.error : `got ${r.status}`, ms(r.dur));

  const order = (r.json && r.json.order) || null;
  if (!r.ok || !order) {
    failStep('Response carries { order }', 'order missing from body');
    return;
  }

  const orderNumber = String(order.order_number || '');
  codOrderNumber = orderNumber;
  assert(ORDER_NUMBER_RE.test(orderNumber), 'Order number matches FAEE-MMYY-XXXXXXXX',
    `got "${orderNumber}"`, orderNumber);

  assert(String(order.payment_method).toUpperCase() === 'COD'
    && String(order.payment_status).toLowerCase() === 'pending'
    && String(order.order_status).toLowerCase() === 'processing',
    'COD → payment_method COD · payment pending · order processing',
    `got ${order.payment_method}/${order.payment_status}/${order.order_status}`);

  assert(Number(order.subtotal) === expectedSub
    && Number(order.shipping_fee) === expectedFee
    && Number(order.total_amount) === expectedTotal,
    'Whole-AED totals are server-computed (forged client totals ignored)',
    `got sub ${order.subtotal} fee ${order.shipping_fee} total ${order.total_amount}`,
    `AED ${order.subtotal} + ${order.shipping_fee} = AED ${order.total_amount}`);

  if (order.currency && order.currency !== 'AED') {
    failStep('Currency is AED', `got ${order.currency}`);
  } else {
    pass('Currency is AED');
  }
}

/* ============================================================
   STEP 4 — tracking (public + authed + 404)
   ============================================================ */
async function step4Tracking() {
  banner('STEP 4 · TRACKING — GET /api/orders/track/:order_number');
  if (!codOrderNumber) { skip('Tracking suite', 'no order number from step 3'); return; }

  /* public view (no Authorization header) */
  const pub = await api('GET', `/api/orders/track/${codOrderNumber}`);
  dump(pub.json);
  const pubBody = pub.json || {};
  assert(pub.ok && pub.status === 200 && pubBody.visibility === 'public',
    'Public tracking → 200 { visibility: public }',
    `got ${pub.status} visibility=${pubBody.visibility}`, ms(pub.dur));

  const d = pubBody.data || {};
  const tline = Array.isArray(d.timeline) ? d.timeline : [];
  const stageOf = (s) => tline.find((x) => x.stage === s);
  assert(Boolean(d.order_number)
    && stageOf('processing') && Boolean(stageOf('processing').at)
    && stageOf('shipped') && !stageOf('shipped').at
    && stageOf('delivered') && !stageOf('delivered').at,
    'Timeline: processing live · shipped/delivered pending',
    JSON.stringify(tline.map((s) => `${s.stage}:${s.at ? 'set' : '—'}`)).slice(0, 90));

  assert(typeof d.message === 'string' && d.message.length > 0,
    'Public view carries a status message (no personal data)', '', `"${d.message}"`);

  /* authed view — the owner's session unlocks the full receipt */
  const authed = await api('GET', `/api/orders/track/${codOrderNumber}`, { auth: true });
  const aBody = authed.json || {};
  const aData = aBody.data || {};
  dump({ ...aBody, data: `…{${Object.keys(aData).join(', ')}}` });
  assert(authed.ok && aBody.visibility === 'authenticated'
    && Array.isArray(aData.items) && aData.items.length > 0
    && Number(aData.total_amount) > 0,
    'Authed tracking returns the full receipt (items + totals)',
    `got ${authed.status} visibility=${aBody.visibility}`,
    `AED ${aData.total_amount} · ${Array.isArray(aData.items) ? aData.items.length : 0} pieces`);

  /* negative — well-formed number that cannot exist */
  const miss = await api('GET', '/api/orders/track/FAEE-0101-DEADBEEF');
  dump(miss.json);
  assert(miss.status === 404 && miss.json && miss.json.code === 'order_missing',
    'Unknown number → 404 { code: order_missing }', `got ${miss.status}`);
}

/* ============================================================
   STEP 5 — Stripe Checkout session + server-priced AED invariants
   ============================================================ */
async function step5Stripe(pick) {
  banner('STEP 5 · STRIPE — create-checkout-session · server-priced AED');
  if (!pick) { skip('Stripe suite', 'no product to price'); return; }

  /* public gateway capability — never exposes a secret */
  const cfg = await api('GET', '/api/payments/config');
  dump(cfg.json);
  assert(cfg.ok && cfg.status === 200 && cfg.json && cfg.json.provider === 'stripe'
      && cfg.json.currency === 'AED' && typeof cfg.json.online === 'boolean'
      && !('secret' in cfg.json) && !('secretKey' in cfg.json),
    'GET /api/payments/config → { provider: stripe, currency: AED, online: boolean }',
    cfg.network ? cfg.error : `got ${cfg.status}`);

  const items = [{ product_id: pick.id, quantity: 1 }];

  /* the legacy COD endpoint must never perform an online payment */
  const legacy = await api('POST', '/api/orders/checkout', {
    body: {
      payment_method: 'STRIPE',
      items,
      customer: { full_name: 'QA E2E Runner', email: EMAIL },
      shipping: {
        phone: '+971500000000',
        address_line_1: 'QA Tower, Sheikh Zayed Road',
        city: 'Dubai',
        country: 'United Arab Emirates',
      },
    },
    auth: true,
  });
  dump(legacy.json);
  assert(legacy.status === 422 && legacy.json && legacy.json.code === 'online_payment_required',
    'Legacy /api/orders/checkout refuses online payment → 422 online_payment_required',
    `got ${legacy.status}`);

  /* a forged client amount must never reach the gateway total */
  const create = await api('POST', '/api/payments/create-checkout-session', {
    body: {
      items,
      customer: { full_name: 'QA E2E Runner', email: EMAIL },
      shipping: {
        phone: '+971500000000',
        address_line_1: 'QA Tower, Sheikh Zayed Road',
        address_line_2: 'Flat 404',
        city: 'Dubai',
        country: 'United Arab Emirates',
        postal_code: '00000',
      },
      total_amount: 0.01,
      amount: 1,
    },
    auth: true,
  });
  dump(create.json);

  if (create.status === 503 && create.json && create.json.code === 'gateway_not_configured') {
    if (STRICT_GATEWAY) {
      failStep('Stripe gateway configured',
        'STRIPE_SECRET_KEY absent — set it in faee-backend/.env, or drop FAEE_E2E_STRICT_GATEWAY');
      return;
    }
    pass('create-checkout-session → 503 gateway_not_configured (precise, COD unaffected)');
    skip('Stripe Checkout session → 201', 'gateway not configured on the server (expected without keys)');
    return;
  }

  const body = create.json || {};
  const quoted = body.quoted || {};
  const amount = Number(body.amount);
  const sessionId = String(body.sessionId || '');

  assert(create.ok && create.status === 201, 'create-checkout-session → 201',
    `got ${create.status}`, ms(create.dur));
  assert(STRIPE_SESSION_RE.test(sessionId), 'sessionId is a valid Stripe Checkout reference',
    `got "${sessionId}"`, sessionId);
  assert(typeof body.url === 'string' && /^https:\/\/checkout\.stripe\.com\//.test(body.url),
    'response carries the hosted Stripe Checkout URL', `got "${String(body.url).slice(0, 48)}…"`);
  assert(ORDER_NUMBER_RE.test(String(body.orderNumber || '')),
    'pending order number matches FAEE-MMYY-XXXXXXXX', `got "${body.orderNumber}"`, body.orderNumber);

  /* Stripe charges whole AED in fils = round(total) × 100, from the DB quote */
  const expectedMinor = Math.round(Number(quoted.total_amount)) * 100;
  assert(Number.isInteger(amount) && amount === expectedMinor && body.currency === 'AED',
    'amount = whole-AED total × 100 in fils (forged client total ignored)',
    `got amount ${body.amount} (${body.currency}) vs ${expectedMinor}`,
    `AED ${Math.round(amount / 100)}`);

  /* TEMP WEBHOOK VERIFICATION TEST: AED 1 below AED 500 (original was AED 20). */
  const expectedFee = Math.round(Number(quoted.subtotal)) >= 500 ? 0 : 1; /* restore 20 after test */
  assert(Number(quoted.total_amount) === Math.round(Number(quoted.subtotal)) + expectedFee
    && Number(quoted.shipping_fee) === expectedFee,
    'quoted.subtotal + shipping fee (= 1 temp test / original 20 when < 500) reconciles with the total',
    JSON.stringify(quoted).slice(0, 90),
    `sub ${quoted.subtotal} + fee ${quoted.shipping_fee} = ${quoted.total_amount}`);
}

/* ============================================================
   Summary
   ============================================================ */
function summary() {
  logRaw('');
  logRaw(C.bold('════════════════════ E2E RESULTS ════════════════════'));
  logRaw(`  ${C.green(`${passes} passed`)}  ${C.red(`${fails} failed`)}  ${C.yellow(`${skips} skipped`)}  —  total ${passes + fails + skips}`);
  logRaw(C.bold('═════════════════════════════════════════════════════'));
  if (fails > 0) logRaw(C.red('  ✗  E2E FAILED — investigate the ✗ lines above'));
  else logRaw(C.green('  ✓  E2E PASSED — orders & payments behave as specced'));
}

/* ============================================================
   main
   ============================================================ */
(async () => {
  logRaw(C.bold(`FAEE E2E · orders & payments · target ${C.cyan(BASE)} · user ${C.cyan(EMAIL)}\n`));
  const alive = await step0Health();
  if (alive) {
    await step1Auth();
    const pick = await step2CatalogAndCart();
    await step3CodCheckout(pick);
    await step4Tracking();
    await step5Stripe(pick);
  } else {
    ['STEP 1 · AUTH', 'STEP 2 · CATALOGUE & CART', 'STEP 3 · COD CHECKOUT',
      'STEP 4 · TRACKING', 'STEP 5 · STRIPE'].forEach((t) => {
      currentSection = { title: t, logs: [] };
      sections.push(currentSection);
      skip('all steps in this section', 'backend not reachable');
    });
  }
  summary();
  process.exit(fails > 0 ? 1 : 0);
})();
