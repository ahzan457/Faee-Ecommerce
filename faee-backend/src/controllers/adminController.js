/* ============================================================
   FAEE — Admin Dashboard Controller
   POST  /api/admin/login                 → { ok, role, token, user }  (env credentials)
   GET   /api/admin/me                    → { ok, role, user }
   GET   /api/admin/overview              → KPIs + monthly analytics + insights
   GET   /api/admin/orders                → live orders + line items (archived=1 → storage)
   GET   /api/admin/archive               → archived (Monthly Storage) orders
   GET   /api/admin/orders/:id            → single order
   PATCH /api/admin/orders/:id/status     → persist fulfilment stage
   PATCH /api/admin/orders/:id/archive    → move to History / restore (never deletes)
   DELETE /api/admin/orders/:id           → permanent delete (History only)
   PATCH /api/admin/orders/:id/eta        → editable Shipping ETA (1–60 days)
   GET   /api/admin/customers             → identity/contact only

   Security posture:
   · Admin sign-in checks the plain ADMIN_EMAIL + ADMIN_PASSWORD configured
     in faee-backend/.env directly (timing-safe compare), or ADMIN_PASSWORD_HASH
     (bcrypt $2a/$2b) when no plaintext password is configured.
     No hardcoded fallback credentials exist: if the env credentials are
     missing, ADMIN_ENABLED is false and /api/admin/login answers 503.
     No password-hash requirement is forced in development. Failed sign-ins
     are throttled by an auth limiter (RATE_LIMIT_AUTH_MAX per IP/window;
     successful logins do not count). Rotate to strong hashed credentials
     (ADMIN_PASSWORD_HASH) before public production launch.
   · A profiles row with role='admin' is created/synced on successful
     login, and the issued HS256 JWT follows the standard
     { id, email, role, tv } contract checked against
     profiles.token_version by requireAuth on every request.
   · Every route except /login is gated by requireAuth +
     requireRole('admin') — customer JWTs receive 403.
   · The mobile customer-token contract is untouched; customers can
     never promote themselves through /api/auth/register.

   Archive / Monthly Storage:
   · Moving an order to History sets orders.archived_at (migration 0011) and
     NEVER deletes or rewrites order_status — customer tracking, order
     history and the PDF bill keep working exactly as before.
   · Only Shipped / Delivered orders can be moved to History. History rows
     remain in every analytics query (live + archived).
   · Permanent Delete (DELETE /api/admin/orders/:id) is allowed ONLY for
     orders already in History (archived_at is set). It removes the order
     row; order_items go with it via ON DELETE CASCADE. Live orders can
     never be deleted directly from this endpoint.
   ============================================================ */

const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { admin } = require('../config/supabase');
const { env } = require('../config/env');
const { ApiError } = require('../middleware/errorHandler');
const { signToken } = require('./authController');

const BCRYPT_COST = 12;
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,253}\.[^\s@]{2,}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ORDER_STATUSES = ['confirmed', 'processing', 'shipped', 'out_for_delivery', 'delivered', 'cancelled'];
const FULFILMENT_FLOW = ['confirmed', 'processing', 'shipped', 'out_for_delivery', 'delivered'];
const ACTIVE_STATUSES = new Set(['confirmed', 'processing', 'shipped', 'out_for_delivery']);
const ARCHIVABLE_STATUSES = new Set(['shipped', 'delivered']);

const DEFAULT_ETA_DAYS = 3;
const MIN_ETA_DAYS = 1;
const MAX_ETA_DAYS = 60;
const DAY_MS = 24 * 60 * 60 * 1000;
const STORE_TIMEZONE = 'Asia/Dubai';

/* Column sets — V2 includes the archive + ETA columns from migration 0011.
   If a database has not applied 0011 yet, loadDirectory falls back to the
   base columns so the dashboard still renders (writes then explain the fix). */
const ORDER_COLUMNS_BASE = 'id, order_number, user_id, order_status, payment_method, payment_status, subtotal, shipping_fee, total_amount, currency, customer_name, customer_email, shipping_address, placed_at, updated_at';
const ORDER_COLUMNS_V2 = `${ORDER_COLUMNS_BASE}, archived_at, archived_from_status, shipping_eta_days`;
let archiveSchemaSupported = true;

const CATEGORY_DISPLAY = [
  { key: 'cordset', label: 'Cordsets' },
  { key: 'nightwear', label: 'Nightwear' },
  { key: 'hijabs', label: 'Hijabs' },
  { key: 'prayerwear', label: 'Prayer Wear' },
  { key: 'kaftan', label: 'Kaftan' },
  { key: 'maternity', label: 'Maternity' },
  { key: 'kids', label: 'Kids' },
  { key: 'accessories', label: 'Accessories' },
];
const CATEGORY_LABEL = {
  cordset: 'Cordsets',
  nightwear: 'Nightwear',
  hijabs: 'Hijabs',
  prayerwear: 'Prayer Wear',
  kaftan: 'Kaftan',
  maternity: 'Maternity',
  kids: 'Kids',
  accessories: 'Accessories',
};

const STATUS_MESSAGES = {
  confirmed: 'Your order is confirmed and queued for packing',
  processing: 'Your order is being prepared',
  shipped: 'Your order is on its way',
  out_for_delivery: 'Your order is out for delivery today',
  delivered: 'Delivered — thank you for choosing FAEE',
  cancelled: 'This order has been cancelled',
};

/* ------------------------------------------------------------
   small helpers
   ------------------------------------------------------------ */
const bodyOf = (req) => (req && req.body && typeof req.body === 'object' ? req.body : {});
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const pct = (part, whole) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0);
const plainNumber = (n) => Number(n) || 0;
const plural = (n, one, many) => (Math.abs(Number(n)) === 1 ? one : many);
const moneyText = (n) => `AED ${round2(n).toFixed(2)}`;

function validBcryptHash(value) {
  return typeof value === 'string' && /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/.test(value);
}

/* Timing-safe comparison for equal-length digests (hashes both inputs). */
function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a == null ? '' : a), 'utf8').digest();
  const hb = crypto.createHash('sha256').update(String(b == null ? '' : b), 'utf8').digest();
  return crypto.timingSafeEqual(ha, hb);
}

function isMissingColumnError(err) {
  const code = String((err && err.code) || '');
  const msg = String((err && err.message) || '');
  return code === '42703' || code === 'PGRST204'
    || /column\b.*\bdoes not exist/i.test(msg)
    || /could not find the '.*' column/i.test(msg)
    || /schema cache/i.test(msg);
}

function throwWriteError(error) {
  if (isMissingColumnError(error)) {
    archiveSchemaSupported = false;
    throw new ApiError(
      503,
      'Archive / ETA storage is not ready on this database — apply migration 0011_admin_archive_eta.sql once, then retry.',
      'admin_schema_missing',
    );
  }
  throw error;
}

function categoryKey(value) {
  const key = String(value || '').trim().toLowerCase();
  return CATEGORY_LABEL[key] ? key : 'accessories';
}

function shapeAddress(raw) {
  const a = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  return {
    line1: String(a.address_line_1 || '').trim(),
    line2: String(a.address_line_2 || '').trim(),
    city: String(a.city || '').trim(),
    country: String(a.country || '').trim(),
    postal_code: String(a.postal_code || '').trim(),
    phone: String(a.phone || '').trim(),
  };
}

function etaDaysOf(raw) {
  const n = Number(raw);
  return Number.isInteger(n) && n >= MIN_ETA_DAYS && n <= MAX_ETA_DAYS ? n : DEFAULT_ETA_DAYS;
}

function estimatedShipDate(placedAt, etaDays) {
  const t = Date.parse(placedAt);
  if (!Number.isFinite(t)) return null;
  return new Date(t + etaDaysOf(etaDays) * DAY_MS).toISOString();
}

/* ------------------------------------------------------------
   Store-timezone month helpers (Asia/Dubai — FAEE is a UAE atelier)
   ------------------------------------------------------------ */
const MONTH_KEY_FMT = new Intl.DateTimeFormat('en-CA', { timeZone: STORE_TIMEZONE, year: 'numeric', month: '2-digit' });
const MONTH_NAME_FMT = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', month: 'short' });
const MONTH_LONG_FMT = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', month: 'long', year: 'numeric' });

function monthKeyOf(value) {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  const parts = MONTH_KEY_FMT.formatToParts(d);
  const year = parts.find((p) => p.type === 'year');
  const month = parts.find((p) => p.type === 'month');
  return year && month ? `${year.value}-${month.value}` : null;
}

function monthKeyToUtcDate(key) {
  const [y, m] = String(key || '').split('-').map(Number);
  if (!Number.isInteger(y) || !Number.isInteger(m) || m < 1 || m > 12) return null;
  return new Date(Date.UTC(y, m - 1, 15, 12, 0, 0));
}

function monthLabelOfKey(key) {
  const d = monthKeyToUtcDate(key);
  return d ? `${MONTH_NAME_FMT.format(d)} ${d.getUTCFullYear()}` : '—';
}

function monthLongLabelOfKey(key) {
  const d = monthKeyToUtcDate(key);
  return d ? MONTH_LONG_FMT.format(d) : '—';
}

function monthShortLabelOfKey(key) {
  const d = monthKeyToUtcDate(key);
  if (!d) return '—';
  return `${MONTH_NAME_FMT.format(d)} '${String(d.getUTCFullYear()).slice(-2)}`;
}

function shiftMonthKey(key, delta) {
  const d = monthKeyToUtcDate(key);
  if (!d) return '';
  const shifted = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + delta, 15, 12, 0, 0));
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, '0')}`;
}

/* ------------------------------------------------------------
   Admin credential + profile synchronization
   ------------------------------------------------------------ */
async function credentialForEnv() {
  if (validBcryptHash(env.ADMIN_PASSWORD_HASH)) {
    return { mode: 'hash', hash: env.ADMIN_PASSWORD_HASH };
  }
  return { mode: 'plain', hash: await bcrypt.hash(String(env.ADMIN_PASSWORD || ''), BCRYPT_COST) };
}

async function ensureAdminProfile(row) {
  const adminName = String(env.ADMIN_NAME || 'FAEE Admin').slice(0, 100);
  let existing = row;

  if (!existing) {
    const credential = await credentialForEnv();
    const { data, error } = await admin
      .from('profiles')
      .insert([{
        email: env.ADMIN_EMAIL,
        password_hash: credential.hash,
        full_name: adminName.length >= 2 ? adminName : 'FAEE Admin',
        role: 'admin',
        token_version: 0,
      }])
      .select('id, email, full_name, role, token_version')
      .single();

    if (!error && data) return data;

    /* Concurrent first login: re-read the row this request raced with. */
    const duplicate = error && (error.code === '23505' || /duplicate key/i.test(String(error.message || '')));
    if (!duplicate) throw error;
    const { data: reread, error: readError } = await admin
      .from('profiles')
      .select('id, email, full_name, role, token_version, password_hash')
      .eq('email', env.ADMIN_EMAIL)
      .maybeSingle();
    if (readError) throw readError;
    if (!reread) throw new ApiError(500, 'Admin account could not be initialised', 'admin_profile_failed');
    existing = reread;
  }

  if (existing.role !== 'admin') {
    /* Promoting an existing row bumps token_version so every token minted
       under the previous role is invalidated immediately. */
    const credential = await credentialForEnv();
    const patch = {
      role: 'admin',
      password_hash: credential.hash,
      token_version: (Number(existing.token_version) || 0) + 1,
    };
    if (!existing.full_name || String(existing.full_name).trim().length < 2) patch.full_name = adminName;

    const { data, error } = await admin
      .from('profiles')
      .update(patch)
      .eq('id', existing.id)
      .select('id, email, full_name, role, token_version')
      .single();
    if (error) throw error;
    return data;
  }

  /* Existing admin profile: reuse its live token_version as-is. Local/testing
     sign-in trusts the env credentials directly, so there is no stored-hash
     comparison or token_version churn on every login. */
  return {
    id: existing.id,
    email: existing.email,
    full_name: existing.full_name,
    role: 'admin',
    token_version: Number(existing.token_version) || 0,
  };
}

const publicAdmin = (row) => ({
  id: row.id,
  email: row.email,
  full_name: row.full_name || env.ADMIN_NAME || 'FAEE Admin',
  role: 'admin',
});

/* POST /api/admin/login */
const login = async (req, res) => {
  if (!env.ADMIN_ENABLED) {
    throw new ApiError(
      503,
      'Admin sign-in is not configured on the server — set ADMIN_EMAIL and ADMIN_PASSWORD (or ADMIN_PASSWORD_HASH) in faee-backend/.env',
      'admin_not_configured',
    );
  }

  const body = bodyOf(req);
  const email = String(body.email || '').trim().toLowerCase();
  const password = typeof body.password === 'string' ? body.password : '';

  if (!email || !password) {
    throw ApiError.unauthorized('Enter your admin email and password to sign in', 'credentials_required');
  }

  /* Local/testing mode: compare directly against ADMIN_EMAIL + ADMIN_PASSWORD
     from faee-backend/.env. ADMIN_PASSWORD_HASH is only consulted when no
     plaintext password is configured (optional production upgrade path). */
  const emailOk = EMAIL_RE.test(email) && safeEqual(email, env.ADMIN_EMAIL);
  let passwordOk = false;
  if (env.ADMIN_PASSWORD) {
    passwordOk = safeEqual(password, env.ADMIN_PASSWORD);
  } else if (validBcryptHash(env.ADMIN_PASSWORD_HASH)) {
    passwordOk = await bcrypt.compare(password, env.ADMIN_PASSWORD_HASH);
  }

  if (!emailOk || !passwordOk) {
    throw new ApiError(401, 'Invalid admin credentials — check the email and password', 'invalid_admin_credentials');
  }

  const { data: existing, error } = await admin
    .from('profiles')
    .select('id, email, full_name, role, token_version, password_hash')
    .eq('email', env.ADMIN_EMAIL)
    .maybeSingle();
  if (error) throw error;

  const profile = await ensureAdminProfile(existing || null);
  const token = signToken(
    { id: profile.id, email: profile.email, role: 'admin' },
    profile.token_version || 0,
  );

  return res.status(200).json({
    ok: true,
    status: 'success',
    role: 'admin',
    message: 'Admin signed in.',
    token,
    user: publicAdmin(profile),
  });
};

/* GET /api/admin/me */
const me = async (req, res) => res.status(200).json({
  ok: true,
  status: 'success',
  role: 'admin',
  user: publicAdmin(req.user),
});

/* ------------------------------------------------------------
   Data loaders
   ------------------------------------------------------------ */
async function loadDirectory() {
  let ordersRes = await admin
    .from('orders')
    .select(archiveSchemaSupported ? ORDER_COLUMNS_V2 : ORDER_COLUMNS_BASE)
    .order('placed_at', { ascending: false });

  if (ordersRes.error && archiveSchemaSupported && isMissingColumnError(ordersRes.error)) {
    archiveSchemaSupported = false;
    ordersRes = await admin
      .from('orders')
      .select(ORDER_COLUMNS_BASE)
      .order('placed_at', { ascending: false });
  }

  const [itemsRes, productsRes] = await Promise.all([
    admin
      .from('order_items')
      .select('id, order_id, product_id, product_name, image_url, unit_price, quantity, line_total, size'),
    admin
      .from('products')
      .select('id, category, subcategory'),
  ]);
  if (ordersRes.error) throw ordersRes.error;
  if (itemsRes.error) throw itemsRes.error;
  if (productsRes.error) throw productsRes.error;

  const orders = (Array.isArray(ordersRes.data) ? ordersRes.data : []).filter(Boolean);
  const items = (Array.isArray(itemsRes.data) ? itemsRes.data : []).filter(Boolean);
  const products = new Map();
  for (const p of (Array.isArray(productsRes.data) ? productsRes.data : [])) {
    if (p && p.id) products.set(p.id, p);
  }

  const itemsByOrder = new Map();
  for (const it of items) {
    if (!it || !it.order_id) continue;
    if (!itemsByOrder.has(it.order_id)) itemsByOrder.set(it.order_id, []);
    itemsByOrder.get(it.order_id).push(it);
  }

  return { orders, itemsByOrder, products };
}

function shapeOrder(order, items, products) {
  const address = shapeAddress(order.shipping_address);
  const lines = (Array.isArray(items) ? items : []).map((it) => {
    const product = products && products.get(it.product_id);
    const rawCategory = product && product.category;
    const key = categoryKey(rawCategory);
    return {
      id: it.id,
      product_id: it.product_id,
      product_name: it.product_name || (product && product.name) || 'FAEE Piece',
      image_url: it.image_url || null,
      category: key,
      category_label: CATEGORY_LABEL[key],
      subcategory: (product && product.subcategory) || null,
      size: it.size || null,
      quantity: plainNumber(it.quantity),
      unit_price: round2(it.unit_price),
      line_total: round2(it.line_total),
    };
  });

  const method = String(order.payment_method || 'COD').toUpperCase();
  const status = String(order.order_status || 'processing').toLowerCase();
  const archivedAt = order.archived_at || null;
  const etaDays = etaDaysOf(order.shipping_eta_days);

  return {
    id: order.id,
    order_number: order.order_number,
    user_id: order.user_id,
    customer_name: order.customer_name || 'FAEE Customer',
    customer_email: order.customer_email || '',
    customer_phone: address.phone || null,
    placed_at: order.placed_at,
    updated_at: order.updated_at,
    order_status: ORDER_STATUSES.includes(status) ? status : 'processing',
    payment_method: method,
    payment_badge: method === 'STRIPE' ? 'ONLINE' : 'COD',
    payment_status: String(order.payment_status || 'pending').toLowerCase(),
    subtotal: round2(order.subtotal),
    shipping_fee: round2(order.shipping_fee),
    total_amount: round2(order.total_amount != null ? order.total_amount : order.total),
    currency: order.currency || 'AED',
    /* Archive / Monthly Storage + Shipping ETA (migration 0011) */
    archived: Boolean(archivedAt),
    archived_at: archivedAt,
    archived_from_status: order.archived_from_status || null,
    shipping_eta_days: etaDays,
    estimated_ship_date: estimatedShipDate(order.placed_at, etaDays),
    shipping_address: {
      line1: address.line1,
      line2: address.line2,
      city: address.city,
      country: address.country,
      postal_code: address.postal_code,
      phone: address.phone,
      formatted: [
        address.line1,
        address.line2,
        [address.city, address.country].filter(Boolean).join(', '),
        address.postal_code,
      ].filter(Boolean).join(' · '),
    },
    items: lines,
    item_count: lines.reduce((sum, line) => sum + (Number(line.quantity) || 0), 0),
  };
}

/* Re-read one persisted order with items + categories and shape it. */
async function fetchShapedOrder(id, { required = false } = {}) {
  let orderRes = await admin
    .from('orders')
    .select(archiveSchemaSupported ? ORDER_COLUMNS_V2 : ORDER_COLUMNS_BASE)
    .eq('id', id)
    .maybeSingle();

  if (orderRes.error && archiveSchemaSupported && isMissingColumnError(orderRes.error)) {
    archiveSchemaSupported = false;
    orderRes = await admin
      .from('orders')
      .select(ORDER_COLUMNS_BASE)
      .eq('id', id)
      .maybeSingle();
  }
  if (orderRes.error) throw orderRes.error;
  if (!orderRes.data) {
    if (required) throw ApiError.notFound('Order not found', 'order_missing');
    return null;
  }

  const { data: items, error: itemsError } = await admin
    .from('order_items')
    .select('id, order_id, product_id, product_name, image_url, unit_price, quantity, line_total, size')
    .eq('order_id', id);
  if (itemsError) throw itemsError;

  const productIds = [...new Set((items || []).map((it) => it.product_id).filter(Boolean))];
  const products = new Map();
  if (productIds.length) {
    const { data: rows, error: productsError } = await admin
      .from('products')
      .select('id, category, subcategory')
      .in('id', productIds);
    if (productsError) throw productsError;
    for (const p of (rows || [])) if (p && p.id) products.set(p.id, p);
  }

  return shapeOrder(orderRes.data, items || [], products);
}

/* GET /api/admin/orders — Live Orders by default (archived=1 → storage rows). */
const getOrders = async (req, res) => {
  const { orders, itemsByOrder, products } = await loadDirectory();
  const query = req.query && typeof req.query === 'object' ? req.query : {};
  const wantedStatus = String(query.status || '').trim().toLowerCase();
  const wantedPayment = String(query.payment || '').trim().toUpperCase();
  const search = String(query.search || '').trim().toLowerCase();
  const archiveMode = String(query.archived || '').trim().toLowerCase();

  const all = orders.map((order) => shapeOrder(order, itemsByOrder.get(order.id) || [], products));
  const archivedTotal = all.filter((o) => o.archived).length;
  const liveTotal = all.length - archivedTotal;

  let shaped = all;
  if (archiveMode === '1' || archiveMode === 'true' || archiveMode === 'only') {
    shaped = all.filter((o) => o.archived);
  } else if (archiveMode === 'all' || archiveMode === 'include') {
    shaped = all;
  } else {
    shaped = all.filter((o) => !o.archived);
  }

  if (ORDER_STATUSES.includes(wantedStatus)) shaped = shaped.filter((o) => o.order_status === wantedStatus);
  if (wantedPayment === 'COD' || wantedPayment === 'ONLINE' || wantedPayment === 'STRIPE') {
    const target = wantedPayment === 'COD' ? 'COD' : 'ONLINE';
    shaped = shaped.filter((o) => o.payment_badge === target);
  }
  if (search) {
    shaped = shaped.filter((o) => {
      const haystack = [
        o.order_number,
        o.customer_name,
        o.customer_email,
        o.customer_phone,
        o.order_status,
        o.payment_badge,
        ...o.items.map((it) => `${it.product_name} ${it.category_label}`),
      ].filter(Boolean).join(' ').toLowerCase();
      return haystack.includes(search);
    });
  }

  return res.status(200).json({
    status: 'success',
    data: shaped,
    meta: {
      total: shaped.length,
      live_total: liveTotal,
      archived_total: archivedTotal,
      all_orders: all.length,
      archive_schema_ready: archiveSchemaSupported,
      generated_at: new Date().toISOString(),
    },
  });
};

/* GET /api/admin/archive — persistent Monthly Storage list (never deleted). */
const getArchive = async (req, res) => {
  const { orders, itemsByOrder, products } = await loadDirectory();
  const all = orders.map((order) => shapeOrder(order, itemsByOrder.get(order.id) || [], products));
  const archived = all.filter((o) => o.archived);
  const revenue = round2(archived.reduce((sum, o) => sum + (o.order_status === 'cancelled' ? 0 : o.total_amount), 0));

  return res.status(200).json({
    status: 'success',
    data: archived,
    meta: {
      total: archived.length,
      revenue,
      currency: 'AED',
      live_total: all.length - archived.length,
      all_orders: all.length,
      generated_at: new Date().toISOString(),
    },
  });
};

/* GET /api/admin/orders/:id */
const getOrderById = async (req, res) => {
  const id = String((req.params && req.params.id) || '').trim().toLowerCase();
  if (!UUID_RE.test(id)) throw ApiError.badRequest('Identifiers must be valid UUIDs', 'invalid_identifier');
  const shaped = await fetchShapedOrder(id, { required: true });
  return res.status(200).json({ status: 'success', data: shaped });
};

/* PATCH /api/admin/orders/:id/status — the single fulfilment write path. */
const updateOrderStatus = async (req, res) => {
  const id = String((req.params && req.params.id) || '').trim().toLowerCase();
  const body = bodyOf(req);
  const raw = String(body.status != null ? body.status : body.order_status || '').trim().toLowerCase();
  const status = raw.replace(/[\s-]+/g, '_');
  const normalised = status === 'packed' ? 'processing' : status === 'out_for_delivery' ? 'out_for_delivery' : status;

  if (!UUID_RE.test(id)) throw ApiError.badRequest('Identifiers must be valid UUIDs', 'invalid_identifier');
  if (!ORDER_STATUSES.includes(normalised)) {
    throw ApiError.unprocessable(
      `Status must be one of: ${ORDER_STATUSES.join(', ')}`,
      'invalid_order_status',
    );
  }

  const { data: current, error: readError } = await admin
    .from('orders')
    .select('id, order_number, order_status, updated_at')
    .eq('id', id)
    .maybeSingle();
  if (readError) throw readError;
  if (!current) throw ApiError.notFound('Order not found', 'order_missing');

  const nowIso = new Date().toISOString();
  let updatedAt = current.updated_at || nowIso;

  if (String(current.order_status || '').toLowerCase() !== normalised) {
    const { data: updated, error: writeError } = await admin
      .from('orders')
      .update({ order_status: normalised })
      .eq('id', id)
      .select('id, updated_at, order_status')
      .single();
    if (writeError) throw writeError;
    updatedAt = updated.updated_at || nowIso;
  }

  /* Return the complete, freshly persisted order for the drawer + list. */
  const order = await fetchShapedOrder(id, { required: true });

  return res.status(200).json({
    status: 'success',
    message: `${order.order_number} marked ${normalised.replace(/_/g, ' ')} — live tracking updated.`,
    data: order,
    persisted: { id: order.id, order_number: order.order_number, order_status: order.order_status, updated_at: updatedAt },
  });
};

/* PATCH /api/admin/orders/:id/archive — move Shipped / Delivered orders into
   persistent Monthly Storage (or restore them to Live Orders). The row is
   never deleted and order_status is never changed, so customer tracking,
   order history and the PDF bill keep working untouched. */
const archiveOrder = async (req, res) => {
  const id = String((req.params && req.params.id) || '').trim().toLowerCase();
  if (!UUID_RE.test(id)) throw ApiError.badRequest('Identifiers must be valid UUIDs', 'invalid_identifier');

  const body = bodyOf(req);
  const rawFlag = body.archived != null ? body.archived : body.archive;
  const wantArchived = rawFlag == null ? true : !(rawFlag === false || rawFlag === 'false' || rawFlag === 0 || rawFlag === '0');

  const { data: current, error: readError } = await admin
    .from('orders')
    .select('id, order_number, order_status, archived_at, archived_from_status')
    .eq('id', id)
    .maybeSingle();
  if (readError) throw readError;
  if (!current) throw ApiError.notFound('Order not found', 'order_missing');

  const currentStatus = String(current.order_status || '').toLowerCase();
  const nowIso = new Date().toISOString();

  if (wantArchived) {
    if (!ARCHIVABLE_STATUSES.has(currentStatus)) {
      throw ApiError.unprocessable(
        'Only Shipped or Delivered orders can be moved to History.',
        'order_not_archivable',
      );
    }
    if (!current.archived_at) {
      const { error: writeError } = await admin
        .from('orders')
        .update({ archived_at: nowIso, archived_from_status: currentStatus })
        .eq('id', id);
      if (writeError) throwWriteError(writeError);
    }
  } else if (current.archived_at) {
    const { error: writeError } = await admin
      .from('orders')
      .update({ archived_at: null, archived_from_status: null })
      .eq('id', id);
    if (writeError) throwWriteError(writeError);
  }

  const order = await fetchShapedOrder(id, { required: true });
  const message = wantArchived
    ? `${order.order_number} moved to History — details kept until permanently deleted.`
    : `${order.order_number} restored to Live Orders.`;

  return res.status(200).json({
    status: 'success',
    message,
    data: order,
    persisted: {
      id: order.id,
      order_number: order.order_number,
      archived: order.archived,
      archived_at: order.archived_at,
      archived_from_status: order.archived_from_status,
    },
  });
};

/* DELETE /api/admin/orders/:id — permanent delete for orders already in
   History only. Live orders are rejected so the two-step flow
   (Live Orders → Move to History → Permanent Delete) is always enforced.
   order_items are removed by the ON DELETE CASCADE foreign key. */
const deleteOrder = async (req, res) => {
  const id = String((req.params && req.params.id) || '').trim().toLowerCase();
  if (!UUID_RE.test(id)) throw ApiError.badRequest('Identifiers must be valid UUIDs', 'invalid_identifier');

  const { data: current, error: readError } = await admin
    .from('orders')
    .select('id, order_number, order_status, archived_at')
    .eq('id', id)
    .maybeSingle();
  if (readError) throw readError;
  if (!current) throw ApiError.notFound('Order not found', 'order_missing');
  if (!current.archived_at) {
    throw ApiError.unprocessable(
      'Move this order to History before permanently deleting it.',
      'order_not_in_history',
    );
  }

  const { data: deleted, error: deleteError } = await admin
    .from('orders')
    .delete()
    .eq('id', id)
    .select('id')
    .maybeSingle();
  if (deleteError) throw deleteError;
  if (!deleted) throw ApiError.notFound('Order not found', 'order_missing');

  return res.status(200).json({
    status: 'success',
    message: `${current.order_number || 'Order'} permanently deleted from History.`,
    data: {
      id,
      order_number: current.order_number || null,
      deleted: true,
    },
  });
};

/* PATCH /api/admin/orders/:id/eta — editable Shipping ETA (whole days 1–60). */
const updateShippingEta = async (req, res) => {
  const id = String((req.params && req.params.id) || '').trim().toLowerCase();
  if (!UUID_RE.test(id)) throw ApiError.badRequest('Identifiers must be valid UUIDs', 'invalid_identifier');

  const body = bodyOf(req);
  const raw = body.eta_days != null ? body.eta_days : body.shipping_eta_days;
  const days = Number(raw);
  if (raw === '' || raw == null || !Number.isInteger(days) || days < MIN_ETA_DAYS || days > MAX_ETA_DAYS) {
    throw ApiError.unprocessable(
      `Shipping ETA must be a whole number of days between ${MIN_ETA_DAYS} and ${MAX_ETA_DAYS}.`,
      'invalid_shipping_eta',
    );
  }

  const { data: current, error: readError } = await admin
    .from('orders')
    .select('id, order_number, shipping_eta_days')
    .eq('id', id)
    .maybeSingle();
  if (readError) throw readError;
  if (!current) throw ApiError.notFound('Order not found', 'order_missing');

  if (etaDaysOf(current.shipping_eta_days) !== days || Number(current.shipping_eta_days) !== days) {
    const { error: writeError } = await admin
      .from('orders')
      .update({ shipping_eta_days: days })
      .eq('id', id);
    if (writeError) throwWriteError(writeError);
  }

  const order = await fetchShapedOrder(id, { required: true });

  return res.status(200).json({
    status: 'success',
    message: `${order.order_number} shipping ETA set to ${days} ${plural(days, 'day', 'days')}.`,
    data: order,
    persisted: {
      id: order.id,
      order_number: order.order_number,
      shipping_eta_days: order.shipping_eta_days,
      estimated_ship_date: order.estimated_ship_date,
    },
  });
};

/* ------------------------------------------------------------
   Monthly analytics + automated narrative insights
   Every aggregation below reads ALL non-cancelled orders — live AND
   archived — so Monthly Storage is reflected everywhere.
   ------------------------------------------------------------ */
function createBucket(monthKey) {
  return {
    month_key: monthKey,
    label: monthLabelOfKey(monthKey),
    short_label: monthShortLabelOfKey(monthKey),
    orders: 0,
    live_orders: 0,
    archived_orders: 0,
    cancelled_orders: 0,
    revenue: 0,
    live_revenue: 0,
    archived_revenue: 0,
    units: 0,
    customers: new Set(),
    products: new Map(),
    categories: new Map(),
  };
}

function addProductSale(month, line, order) {
  const name = String(line.product_name || 'FAEE Piece').trim() || 'FAEE Piece';
  const key = String(line.product_id || name).toLowerCase();
  if (!month.products.has(key)) {
    month.products.set(key, {
      key,
      name,
      category: line.category,
      category_label: line.category_label || CATEGORY_LABEL[line.category] || 'Accessories',
      units: 0,
      revenue: 0,
      orders: 0,
    });
  }
  const p = month.products.get(key);
  p.units += line.quantity;
  p.revenue = round2(p.revenue + line.line_total);
  p.orders += 1;
  void order;
}

function addCategorySale(month, line) {
  const key = categoryKey(line.category);
  if (!month.categories.has(key)) month.categories.set(key, { key, label: CATEGORY_LABEL[key], units: 0, revenue: 0, orders: 0 });
  const c = month.categories.get(key);
  c.units += line.quantity;
  c.revenue = round2(c.revenue + line.line_total);
  c.orders += 1;
}

function rankProducts(month) {
  return [...month.products.values()]
    .filter((p) => p.units > 0)
    .sort((a, b) => (b.revenue - a.revenue) || (b.units - a.units) || a.name.localeCompare(b.name));
}

function rankCategories(month) {
  const buckets = new Map(CATEGORY_DISPLAY.map((c) => [c.key, { key: c.key, label: c.label, units: 0, revenue: 0, orders: 0 }]));
  for (const c of month.categories.values()) {
    if (buckets.has(c.key)) buckets.set(c.key, { ...c });
  }
  return [...buckets.values()];
}

function computeInsight(monthMap, monthlyAsc, currentKey) {
  const current = monthMap.get(currentKey) || createBucket(currentKey);
  const focusKey = current.orders > 0 ? currentKey : (monthlyAsc.length ? monthlyAsc[monthlyAsc.length - 1].month_key : currentKey);
  const focus = monthMap.get(focusKey) || createBucket(focusKey);
  const isCurrent = focusKey === currentKey && focus.orders > 0;
  const label = monthLabelOfKey(focusKey);
  const currentLabel = monthLongLabelOfKey(currentKey);
  const prevKey = shiftMonthKey(focusKey, -1);
  const prev = monthMap.get(prevKey) || createBucket(prevKey);
  const prevLabel = monthLabelOfKey(prevKey);
  const aov = focus.orders > 0 ? round2(focus.revenue / focus.orders) : 0;
  const shareBase = round2(focus.revenue);

  const products = rankProducts(focus);
  const bestProduct = products.length ? products[0] : null;
  const slowProduct = products.length > 1 ? products[products.length - 1] : null;

  const allCategories = rankCategories(focus);
  const soldCategories = allCategories
    .filter((c) => c.units > 0 || c.revenue > 0)
    .sort((a, b) => (b.revenue - a.revenue) || (b.units - a.units) || a.label.localeCompare(b.label));
  const bestCategory = soldCategories.length ? soldCategories[0] : null;
  const slowCategory = soldCategories.length > 1 ? soldCategories[soldCategories.length - 1] : null;
  const zeroCategories = allCategories.filter((c) => c.units === 0 && c.revenue === 0);
  const catShare = (c) => pct(c ? c.revenue : 0, shareBase);

  let momPct = 0;
  let momDir = 'flat';
  if (prev.revenue > 0 && focus.revenue > 0) {
    momPct = Math.round(((focus.revenue - prev.revenue) / prev.revenue) * 1000) / 10;
    momDir = momPct > 0 ? 'up' : momPct < 0 ? 'down' : 'flat';
  } else if (prev.revenue <= 0 && focus.revenue > 0) {
    momDir = 'new';
  }

  const bullets = [];
  const headlineParts = [];

  if (!focus.orders) {
    const headline = `No orders recorded yet for ${currentLabel}. Monthly performance, product leaders and category insights will appear here as soon as orders arrive.`;
    return {
      month_key: currentKey,
      month_label: monthLongLabelOfKey(currentKey),
      month_short_label: monthShortLabelOfKey(currentKey),
      is_current_month: true,
      order_count: 0,
      revenue: 0,
      aov: 0,
      units: 0,
      live_orders: 0,
      archived_orders: 0,
      live_revenue: 0,
      archived_revenue: 0,
      best_product: null,
      slow_product: null,
      best_category: null,
      slow_category: null,
      zero_categories: zeroCategories.map((c) => ({ key: c.key, label: c.label })),
      previous_month_label: monthLabelOfKey(shiftMonthKey(currentKey, -1)),
      previous_revenue: 0,
      mom_pct: 0,
      mom_dir: 'flat',
      top_products: [],
      category_performance: allCategories.map((c) => ({ key: c.key, label: c.label, units: c.units, revenue: c.revenue, orders: c.orders, pct: 0 })),
      headline,
      bullets: [headline],
      summary_text: headline,
    };
  }

  if (!isCurrent) {
    bullets.push(`No orders yet in ${currentLabel} — showing the latest active month, ${label}.`);
  }
  bullets.push(
    `${label}: ${focus.orders} ${plural(focus.orders, 'order', 'orders')} worth ${moneyText(focus.revenue)} across live (${moneyText(focus.live_revenue)}) and archived (${moneyText(focus.archived_revenue)}) books · AOV ${moneyText(aov)}.`,
  );

  if (bestProduct) {
    const line = `${bestProduct.name} was the best-selling product (${bestProduct.units} ${plural(bestProduct.units, 'piece', 'pieces')} · ${moneyText(bestProduct.revenue)}).`;
    bullets.push(line);
    headlineParts.push(`${bestProduct.name} led products`);
  } else {
    bullets.push(`No product-level sales were recorded in ${label}.`);
  }

  if (bestCategory) {
    const share = catShare(bestCategory);
    const line = `${bestCategory.label} was the top category with ${bestCategory.units} ${plural(bestCategory.units, 'piece', 'pieces')} · ${moneyText(bestCategory.revenue)} (${share}% of month revenue).`;
    bullets.push(line);
    headlineParts.push(`${bestCategory.label} topped categories`);
  }

  if (slowProduct) {
    bullets.push(`Slower mover: ${slowProduct.name} (${slowProduct.units} ${plural(slowProduct.units, 'piece', 'pieces')} · ${moneyText(slowProduct.revenue)}) — consider a feature, bundle or restock push next month.`);
  } else if (bestProduct) {
    bullets.push('Only one product sold this month, so there is no slower product to flag.');
  }

  if (slowCategory) {
    bullets.push(`Lower-performing category: ${slowCategory.label} (${slowCategory.units} ${plural(slowCategory.units, 'piece', 'pieces')} · ${moneyText(slowCategory.revenue)}).`);
  }
  if (zeroCategories.length) {
    const names = zeroCategories.map((c) => c.label).join(', ');
    bullets.push(`No sales this month in ${names} — ${zeroCategories.length === 1 ? 'this category is' : 'these categories are'} running slower than the rest.`);
  }

  if (momDir === 'new') {
    bullets.push(`First recorded revenue after ${prevLabel} (${moneyText(prev.revenue)}).`);
  } else if (momDir === 'up') {
    bullets.push(`Revenue is up ${Math.abs(momPct)}% versus ${prevLabel} (${moneyText(prev.revenue)}).`);
  } else if (momDir === 'down') {
    bullets.push(`Revenue is down ${Math.abs(momPct)}% versus ${prevLabel} (${moneyText(prev.revenue)}).`);
  } else if (prev.revenue > 0) {
    bullets.push(`Revenue is level with ${prevLabel} (${moneyText(prev.revenue)}).`);
  }

  const headline = headlineParts.length
    ? `${label} at a glance: ${headlineParts.join(' and ')} across ${focus.orders} ${plural(focus.orders, 'order', 'orders')} worth ${moneyText(focus.revenue)} (live + archived).`
    : `${label}: ${focus.orders} ${plural(focus.orders, 'order', 'orders')} worth ${moneyText(focus.revenue)}.`;

  return {
    month_key: focusKey,
    month_label: label,
    month_short_label: monthShortLabelOfKey(focusKey),
    is_current_month: isCurrent,
    order_count: focus.orders,
    revenue: round2(focus.revenue),
    aov,
    units: focus.units,
    live_orders: focus.live_orders,
    archived_orders: focus.archived_orders,
    live_revenue: round2(focus.live_revenue),
    archived_revenue: round2(focus.archived_revenue),
    best_product: bestProduct ? { name: bestProduct.name, units: bestProduct.units, revenue: round2(bestProduct.revenue), orders: bestProduct.orders, category_label: bestProduct.category_label } : null,
    slow_product: slowProduct ? { name: slowProduct.name, units: slowProduct.units, revenue: round2(slowProduct.revenue), orders: slowProduct.orders, category_label: slowProduct.category_label } : null,
    best_category: bestCategory ? { key: bestCategory.key, label: bestCategory.label, units: bestCategory.units, revenue: round2(bestCategory.revenue), orders: bestCategory.orders, pct: catShare(bestCategory) } : null,
    slow_category: slowCategory ? { key: slowCategory.key, label: slowCategory.label, units: slowCategory.units, revenue: round2(slowCategory.revenue), orders: slowCategory.orders, pct: catShare(slowCategory) } : null,
    zero_categories: zeroCategories.map((c) => ({ key: c.key, label: c.label })),
    previous_month_label: prevLabel,
    previous_revenue: round2(prev.revenue),
    mom_pct: momPct,
    mom_dir: momDir,
    top_products: products.slice(0, 8).map((p) => ({ name: p.name, category_label: p.category_label, units: p.units, revenue: round2(p.revenue), orders: p.orders })),
    category_performance: allCategories
      .map((c) => ({ key: c.key, label: c.label, units: c.units, revenue: round2(c.revenue), orders: c.orders, pct: catShare(c) }))
      .sort((a, b) => (b.revenue - a.revenue) || (b.units - a.units) || a.label.localeCompare(b.label)),
    headline,
    bullets,
    summary_text: bullets.join(' '),
  };
}

/* GET /api/admin/overview — KPIs + monthly analytics + charts in one round trip. */
const getOverview = async (req, res) => {
  const [{ orders, itemsByOrder, products }, profilesRes] = await Promise.all([
    loadDirectory(),
    admin.from('profiles').select('id, role'),
  ]);
  if (profilesRes.error) throw profilesRes.error;

  const shaped = orders.map((order) => shapeOrder(order, itemsByOrder.get(order.id) || [], products));
  const currentKey = monthKeyOf(new Date());
  const nonCancelled = shaped.filter((o) => o.order_status !== 'cancelled');
  const archivedList = shaped.filter((o) => o.archived);
  const liveList = shaped.filter((o) => !o.archived);
  const customerCount = (profilesRes.data || []).filter((p) => p && p.role !== 'admin').length;

  /* ---- Monthly buckets: live + archived orders both included ---- */
  const monthMap = new Map();
  const ensureMonth = (key) => {
    const k = key || currentKey;
    if (!monthMap.has(k)) monthMap.set(k, createBucket(k));
    return monthMap.get(k);
  };

  /* All-time product + category performance (live + archived) */
  const productTotals = new Map();
  const categoryTotals = new Map(CATEGORY_DISPLAY.map((c) => [c.key, { key: c.key, label: c.label, units: 0, revenue: 0, orders: 0, _orders: new Set() }]));

  for (const order of shaped) {
    const key = monthKeyOf(order.placed_at) || monthKeyOf(order.updated_at) || currentKey;
    if (order.order_status === 'cancelled') {
      const m = ensureMonth(key);
      m.cancelled_orders += 1;
      continue;
    }
    const month = ensureMonth(key);
    month.orders += 1;
    month.revenue = round2(month.revenue + order.total_amount);
    month.units += order.item_count;
    if (order.archived) {
      month.archived_orders += 1;
      month.archived_revenue = round2(month.archived_revenue + order.total_amount);
    } else {
      month.live_orders += 1;
      month.live_revenue = round2(month.live_revenue + order.total_amount);
    }
    if (order.customer_email) month.customers.add(String(order.customer_email).toLowerCase());
    else month.customers.add(order.id);

    for (const line of order.items) {
      addProductSale(month, line, order);
      addCategorySale(month, line);

      const pKey = String(line.product_id || line.product_name || 'piece').toLowerCase();
      if (!productTotals.has(pKey)) {
        productTotals.set(pKey, {
          key: pKey,
          name: line.product_name || 'FAEE Piece',
          category: line.category,
          category_label: line.category_label || 'Accessories',
          units: 0,
          revenue: 0,
          orders: 0,
          archived_units: 0,
          live_units: 0,
        });
      }
      const pt = productTotals.get(pKey);
      pt.units += line.quantity;
      pt.revenue = round2(pt.revenue + line.line_total);
      pt.orders += 1;
      if (order.archived) pt.archived_units += line.quantity;
      else pt.live_units += line.quantity;

      const cat = categoryTotals.get(categoryKey(line.category)) || categoryTotals.get('accessories');
      cat.units += line.quantity;
      cat.revenue = round2(cat.revenue + line.line_total);
      cat._orders.add(order.id);
    }
  }

  /* Month-over-month trend uses the previous month's non-cancelled revenue. */
  const monthlyAsc = [...monthMap.values()]
    .sort((a, b) => a.month_key.localeCompare(b.month_key))
    .map((m) => ({
      month_key: m.month_key,
      label: m.label,
      short_label: m.short_label,
      orders: m.orders,
      live_orders: m.live_orders,
      archived_orders: m.archived_orders,
      cancelled_orders: m.cancelled_orders,
      revenue: round2(m.revenue),
      live_revenue: round2(m.live_revenue),
      archived_revenue: round2(m.archived_revenue),
      aov: m.orders > 0 ? round2(m.revenue / m.orders) : 0,
      units: m.units,
      customers: m.customers.size,
      archived: m.orders > 0 && m.archived_orders === m.orders,
    }));

  const grandRevenue = round2(monthlyAsc.reduce((sum, m) => sum + m.revenue, 0));
  const monthly = monthlyAsc.map((m) => ({
    ...m,
    share_pct: pct(m.revenue, grandRevenue),
    prev_revenue: null,
    mom_pct: null,
  }));
  for (let i = 1; i < monthly.length; i += 1) {
    const prevRev = monthly[i - 1].revenue;
    monthly[i].prev_revenue = prevRev;
    monthly[i].mom_pct = prevRev > 0 ? Math.round(((monthly[i].revenue - prevRev) / prevRev) * 1000) / 10 : null;
  }

  const insight = computeInsight(monthMap, monthlyAsc, currentKey);
  const currentMonth = monthMap.get(currentKey) || createBucket(currentKey);

  /* ---- Headline numbers (live + archived) ---- */
  const totalRevenue = round2(nonCancelled.reduce((sum, o) => sum + o.total_amount, 0));
  const liveRevenue = round2(nonCancelled.filter((o) => !o.archived).reduce((sum, o) => sum + o.total_amount, 0));
  const archivedRevenue = round2(nonCancelled.filter((o) => o.archived).reduce((sum, o) => sum + o.total_amount, 0));
  const liveOrders = liveList.filter((o) => o.order_status !== 'cancelled').length;
  const pendingProcessing = liveList.filter((o) => o.order_status === 'confirmed' || o.order_status === 'processing').length;
  const inTransit = liveList.filter((o) => o.order_status === 'shipped' || o.order_status === 'out_for_delivery').length;
  const delivered = shaped.filter((o) => o.order_status === 'delivered').length;
  const archivedDelivered = archivedList.filter((o) => o.order_status === 'delivered').length;
  const cancelled = shaped.filter((o) => o.order_status === 'cancelled').length;

  /* Payment split (non-cancelled, live + archived) */
  const codList = nonCancelled.filter((o) => o.payment_badge === 'COD');
  const onlineList = nonCancelled.filter((o) => o.payment_badge === 'ONLINE');
  const codCount = codList.length;
  const onlineCount = onlineList.length;
  const codAmount = round2(codList.reduce((sum, o) => sum + o.total_amount, 0));
  const onlineAmount = round2(onlineList.reduce((sum, o) => sum + o.total_amount, 0));
  const paymentSplit = {
    total_orders: nonCancelled.length,
    cod: { count: codCount, amount: codAmount, pct: pct(codCount, nonCancelled.length) },
    online: { count: onlineCount, amount: onlineAmount, pct: pct(onlineCount, nonCancelled.length) },
  };

  /* Status pipeline (live + archived rows, so archived orders still show their stage) */
  const statusPipeline = ORDER_STATUSES.map((key) => {
    const n = shaped.filter((o) => o.order_status === key).length;
    return {
      status: key,
      label: key === 'out_for_delivery' ? 'Out for Delivery' : key.charAt(0).toUpperCase() + key.slice(1),
      count: n,
      pct: pct(n, shaped.length),
    };
  });

  /* Category split (all non-cancelled orders, live + archived) */
  const categorySplit = CATEGORY_DISPLAY.map(({ key }) => {
    const b = categoryTotals.get(key);
    return { key: b.key, label: b.label, units: b.units, orders: b._orders.size, revenue: round2(b.revenue) };
  });
  const totalUnits = categorySplit.reduce((sum, c) => sum + c.units, 0);

  /* Product performance (all non-cancelled orders, live + archived) */
  const productSplit = [...productTotals.values()]
    .filter((p) => p.units > 0)
    .sort((a, b) => (b.revenue - a.revenue) || (b.units - a.units) || a.name.localeCompare(b.name))
    .map((p) => ({ ...p, revenue: round2(p.revenue) }));

  /* Revenue + orders trend over time (daily up to 31 days, else weekly) */
  const trendSource = nonCancelled
    .map((o) => ({ ts: Date.parse(o.placed_at), amount: o.total_amount }))
    .filter((r) => Number.isFinite(r.ts));
  let revenueTrend = [];
  if (trendSource.length) {
    const minTs = Math.min(...trendSource.map((r) => r.ts));
    const maxTs = Math.max(...trendSource.map((r) => r.ts));
    const start = new Date(minTs); start.setUTCHours(0, 0, 0, 0);
    const end = new Date(maxTs); end.setUTCHours(0, 0, 0, 0);
    const spanDays = Math.round((end - start) / DAY_MS) + 1;
    const bucketDays = spanDays <= 31 ? 1 : 7;
    const buckets = [];
    for (let t = start.getTime(); t <= end.getTime(); t += bucketDays * DAY_MS) {
      const from = t;
      const to = t + bucketDays * DAY_MS;
      const rows = trendSource.filter((r) => r.ts >= from && r.ts < to);
      const label = new Date(t).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', timeZone: 'UTC' });
      buckets.push({
        label,
        from: new Date(from).toISOString(),
        to: new Date(to).toISOString(),
        revenue: round2(rows.reduce((sum, r) => sum + r.amount, 0)),
        orders: rows.length,
      });
    }
    revenueTrend = buckets;
  }

  return res.status(200).json({
    status: 'success',
    data: {
      kpis: {
        total_revenue: totalRevenue,
        currency: 'AED',
        live_orders: liveOrders,
        pending_processing: pendingProcessing,
        in_transit: inTransit,
        delivered,
        archived_delivered: archivedDelivered,
        archived_orders: archivedList.length,
        archived_revenue: archivedRevenue,
        live_revenue: liveRevenue,
        cancelled,
        total_customers: customerCount,
        total_orders: shaped.length,
        aov: nonCancelled.length ? round2(totalRevenue / nonCancelled.length) : 0,
        monthly_key: currentKey,
        monthly_label: monthLongLabelOfKey(currentKey),
        monthly_orders: currentMonth.orders,
        monthly_revenue: round2(currentMonth.revenue),
        monthly_archived_orders: currentMonth.archived_orders,
        cod_vs_online: paymentSplit,
      },
      revenue_trend: revenueTrend,
      monthly,
      insight,
      category_split: categorySplit.map((c) => ({ ...c, pct: pct(c.units, totalUnits) })),
      product_split: productSplit,
      payment_split: paymentSplit,
      status_pipeline: statusPipeline,
      archive: {
        archived_orders: archivedList.length,
        archived_revenue: archivedRevenue,
        live_orders: liveList.length,
        live_revenue: liveRevenue,
        retained_orders: shaped.length,
        total_revenue: totalRevenue,
      },
      generated_at: new Date().toISOString(),
    },
  });
};

/* GET /api/admin/customers — identity/contact ONLY (no order/product lists). */
const getCustomers = async (req, res) => {
  const [profilesRes, ordersRes] = await Promise.all([
    admin
      .from('profiles')
      .select('id, full_name, email, role, created_at')
      .order('created_at', { ascending: false }),
    admin
      .from('orders')
      .select('user_id, shipping_address, placed_at')
      .order('placed_at', { ascending: false }),
  ]);
  if (profilesRes.error) throw profilesRes.error;
  if (ordersRes.error) throw ordersRes.error;

  /* Latest known phone + location per customer (contact details only) */
  const contactByUser = new Map();
  for (const order of (ordersRes.data || [])) {
    if (!order || !order.user_id) continue;
    const address = shapeAddress(order.shipping_address);
    const current = contactByUser.get(order.user_id) || { phone: '', city: '', country: '', postal_code: '' };
    contactByUser.set(order.user_id, {
      phone: current.phone || address.phone,
      city: current.city || address.city,
      country: current.country || address.country,
      postal_code: current.postal_code || address.postal_code,
    });
  }

  const customers = (profilesRes.data || [])
    .filter((p) => p && p.role !== 'admin')
    .map((p) => {
      const contact = contactByUser.get(p.id) || { phone: '', city: '', country: '', postal_code: '' };
      const location = [contact.city, contact.country].filter(Boolean).join(', ');
      return {
        id: p.id,
        full_name: p.full_name || 'FAEE Customer',
        email: p.email || '',
        phone: contact.phone || null,
        city: contact.city || null,
        country: contact.country || null,
        location: location || null,
        joined_at: p.created_at,
      };
    });

  return res.status(200).json({
    status: 'success',
    data: customers,
    meta: { total: customers.length, generated_at: new Date().toISOString() },
  });
};

module.exports = {
  ORDER_STATUSES,
  FULFILMENT_FLOW,
  ACTIVE_STATUSES,
  ARCHIVABLE_STATUSES,
  DEFAULT_ETA_DAYS,
  MIN_ETA_DAYS,
  MAX_ETA_DAYS,
  STATUS_MESSAGES,
  login,
  me,
  getOverview,
  getOrders,
  getArchive,
  getOrderById,
  updateOrderStatus,
  archiveOrder,
  deleteOrder,
  updateShippingEta,
  getCustomers,
};
