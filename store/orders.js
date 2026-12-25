/* ============================================================
   FAEE — Order History (store/orders.js)
   GET /api/orders — the signed-in customer's placed orders.

   Every order renders as a straight-aligned luxury card:
     · order code + placed date/time, payment + status pills
     · each purchased piece with its exact ordered image, size,
       quantity, AED rate and an explicit estimated delivery date
     · the paid/payable AED total (never blank)
     · a stage strip + TRACK ORDER / CANCEL / RETURN / REFUND action

   Status tabs filter the list instantly:
     ALL · IN PROGRESS · CANCELLED · COMPLETED (with live counts).

   Lifecycle notes:
     · Cancellations and returns persist in localStorage so a hard
       reload (Ctrl + Shift + R) keeps the updated order state.
     · A paid cancellation can be advanced to REFUND SUCCESS. The
       resolved card is cleared from the active lists and the state
       stays cleared on reload.
     · A delivered order can be marked COMPLETED. completedAt is
       stored, and completed orders older than 30 days are filtered
       out of the history automatically.

   Images are strictly the ordered line's own image or an exact
   catalogue match (id · slug · unique normalised name). When no
   exact image exists, a neutral FAEE placeholder is shown — a
   different product photo is never substituted.
   ============================================================ */

(() => {
  'use strict';

  const API = window.FAEE_API;
  if (!API) return;

  const $ = (id) => document.getElementById(id);

  const authGate = $('authGate');
  const ordersZone = $('ordersZone');

  const ordersTabs = $('ordersTabs');
  const ordersList = $('ordersList');
  const ordersEmpty = $('ordersEmpty');
  const ordersNote = $('ordersNote');
  const toast = $('stToast');

  const orderDialog = $('orderActionDialog');
  const orderForm = $('orderActionForm');
  const dialogKicker = $('odDialogKicker');
  const dialogTitle = $('odDialogTitle');
  const dialogCopy = $('odDialogCopy');
  const dialogReasonField = $('odDialogReasonField');
  const dialogReason = $('odDialogReason');
  const dialogNote = $('odDialogNote');
  const dialogDismiss = $('odDialogDismiss');
  const dialogConfirm = $('odDialogConfirm');

  const ORDER_ACTIONS_KEY = 'faee_order_actions_v1';
  const ESTIMATED_DAYS = 6; /* order placed date + 5–7 days */
  const STAGES = ['CONFIRMED', 'PROCESSING', 'SHIPPED', 'OUT FOR DELIVERY', 'DELIVERED'];
  const CANCELLABLE = new Set(['processing', 'confirmed', 'pending', 'shipped']);
  const RETENTION_MS = 30 * 24 * 60 * 60 * 1000; /* 30-day completed retention */
  const REFUND_FLASH_MS = 1800;
  const FILTERS = ['all', 'progress', 'cancelled', 'completed'];

  const EMPTY_COPY = {
    all: {
      title: 'No orders yet',
      copy: 'Your placed orders appear here — open any order to track it live.',
    },
    progress: {
      title: 'No orders in progress',
      copy: 'New and in-transit orders will appear here with live tracking.',
    },
    cancelled: {
      title: 'No cancelled orders',
      copy: 'Cancelled orders and their refund status appear here.',
    },
    completed: {
      title: 'No completed orders',
      copy: 'Completed orders stay in your history for 30 days, then clear automatically.',
    },
  };

  let allOrders = [];
  let currentMaps = null;
  let activeFilter = 'all';
  let pendingAction = null;
  let refundFlashKey = null;
  let refundFlashTimer = null;
  let toastTimer = null;

  /* ---------- quiet resilience ----------
     The last successful order list is cached per signed-in customer, so a
     backend that is restarting still shows real orders instead of an empty
     page. The shared API connectivity monitor emits `faee:api-online` the
     moment the backend answers again, and the list refreshes automatically. */
  const ORDERS_CACHE_KEY = 'faee_orders_cache_v1';
  const CATALOGUE_CACHE_KEY = 'faee_catalogue_cache_v1';

  function showToast(msg, ms = 3200) {
    if (!toast) return;
    toast.textContent = msg;
    toast.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('is-visible'), ms);
  }
  function note(el, message, isError = true) {
    if (!el) return;
    el.textContent = message || '';
    el.classList.toggle('is-visible', Boolean(message));
    el.classList.toggle('is-error', isError);
  }

  function userKey() {
    const user = API.session.getUser();
    return String((user && (user.id || user.email)) || '').toLowerCase();
  }

  function readOrdersCache() {
    try {
      const cached = JSON.parse(localStorage.getItem(ORDERS_CACHE_KEY) || 'null');
      if (!cached || !Array.isArray(cached.orders)) return null;
      const key = userKey();
      if (cached.user && key && cached.user !== key) return null;
      return cached;
    } catch { return null; }
  }

  function writeOrdersCache(orders) {
    const key = userKey();
    if (!key) return;
    try {
      localStorage.setItem(ORDERS_CACHE_KEY, JSON.stringify({
        user: key,
        orders: Array.isArray(orders) ? orders : [],
        savedAt: new Date().toISOString(),
      }));
    } catch { /* storage full / private mode — the cache is optional */ }
  }

  function readCachedCatalogue() {
    try {
      const cached = JSON.parse(localStorage.getItem(CATALOGUE_CACHE_KEY) || 'null');
      const list = cached && Array.isArray(cached.catalogue) ? cached.catalogue : cached;
      return Array.isArray(list) && list.length ? list : null;
    } catch { return null; }
  }

  const esc = (v) => String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  const text = (value, fallback = '') => {
    const clean = String(value == null ? '' : value).trim();
    return clean || fallback;
  };

  const toNumber = (value) => {
    if (value === null || value === undefined || value === '') return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  };

  const wholeAed = (value) => {
    const amount = toNumber(value);
    return amount == null ? 0 : Math.round(amount);
  };

  const money = (value, currency = 'AED') =>
    `${text(currency, 'AED').toUpperCase()} ${wholeAed(value).toLocaleString('en-US')}`;

  const parseDate = (value) => {
    if (!value) return null;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  };

  function placedLabel(stamp) {
    const date = parseDate(stamp);
    if (!date) return 'Placed recently';
    return `Placed ${date.toLocaleString('en-GB', {
      weekday: 'short', day: '2-digit', month: 'short', year: 'numeric',
      hour: '2-digit', minute: '2-digit',
    })}`;
  }

  function dayLabel(date) {
    return date.toLocaleDateString('en-GB', {
      weekday: 'short', day: '2-digit', month: 'short', year: 'numeric',
    });
  }

  function estimatedDelivery(order, item) {
    const stored = [
      item && item.estimated_delivery_at,
      item && item.estimated_delivery,
      item && item.estimated_delivery_date,
      order.estimated_delivery_at,
      order.estimated_delivery,
      order.estimated_delivery_date,
      order.delivery_estimate,
      order.delivery_date,
    ].map(parseDate).find(Boolean);
    if (stored) return dayLabel(stored);

    const base = parseDate(order.placed_at) || new Date();
    const estimate = new Date(base.getTime());
    estimate.setDate(estimate.getDate() + ESTIMATED_DAYS);
    return dayLabel(estimate);
  }

  const itemQty = (item) => {
    const raw = toNumber(item.quantity);
    const alt = toNumber(item.qty);
    const qty = raw != null && raw > 0 ? raw : alt;
    return qty != null && qty > 0 ? Math.max(1, Math.round(qty)) : 1;
  };

  const itemRate = (item) => {
    const unit = toNumber(item.unit_price);
    if (unit != null) return Math.round(unit);
    const line = toNumber(item.line_total);
    if (line != null) return Math.round(line / itemQty(item));
    const price = toNumber(item.price);
    return price != null ? Math.round(price) : 0;
  };

  const itemLine = (item) => {
    const line = toNumber(item.line_total);
    if (line != null) return Math.round(line);
    return itemRate(item) * itemQty(item);
  };

  /* Missing totals are rebuilt from the stored lines, then from the
     server subtotal + delivery fee, so the card never reads AED 0. */
  function orderTotal(order) {
    const exact = toNumber(order.total_amount);
    const items = Array.isArray(order.items) ? order.items : [];
    const shipping = toNumber(order.shipping_fee);
    const fee = shipping == null ? 0 : Math.round(shipping);

    if (exact != null && exact > 0) return Math.round(exact);
    if (items.length) {
      const lines = items.reduce((sum, item) => sum + itemLine(item), 0);
      if (lines > 0) return lines + fee;
    }
    const subtotal = toNumber(order.subtotal);
    if (subtotal != null) return Math.round(subtotal) + fee;
    return exact != null ? Math.round(exact) : 0;
  }

  /* ============================================================
     PERSISTED ORDER LIFECYCLE
     Shape: { [orderIdOrNumber]: {
       status: 'cancelled' | 'return_requested' | 'completed',
       kind, reason, at,
       refund_status?: 'refund_completed', refundedAt?,
       completedAt?, purged?, purgedAt?
     } }
     ============================================================ */
  function readOrderActions() {
    try {
      const raw = JSON.parse(localStorage.getItem(ORDER_ACTIONS_KEY) || '{}');
      return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    } catch { return {}; }
  }

  function writeOrderActions(map) {
    try { localStorage.setItem(ORDER_ACTIONS_KEY, JSON.stringify(map)); }
    catch { /* storage may be unavailable — card still updates this session */ }
  }

  function orderKey(order) {
    return String((order && (order.id || order.order_number)) || '').trim();
  }

  function actionFor(order, actions) {
    if (!order) return null;
    for (const key of [String(order.id || '').trim(), String(order.order_number || '').trim()]) {
      if (key && actions[key]) return actions[key];
    }
    return null;
  }

  function isPaidOrder(order) {
    const method = text(order && order.payment_method, 'COD').toUpperCase();
    return String((order && order.payment_status) || '').toLowerCase() === 'paid' || method === 'STRIPE';
  }

  function baseStatusKey(order) {
    const raw = text(order && order.order_status, '').toLowerCase();
    if (raw) return raw;
    return isPaidOrder(order) ? 'confirmed' : 'processing';
  }

  function statusKeyFor(order, action) {
    return action && action.status ? action.status : baseStatusKey(order);
  }

  function completedStamp(order, action) {
    return parseDate(action && (action.completedAt || action.at))
      || parseDate(order && (order.completed_at || order.completedAt || order.completed_date));
  }

  function categoryOf(order, action) {
    if (action && action.purged) return 'expired';
    const statusKey = statusKeyFor(order, action);

    if (statusKey === 'completed') {
      const at = completedStamp(order, action);
      if (at && Date.now() - at.getTime() >= RETENTION_MS) return 'expired';
      return 'completed';
    }
    if (statusKey === 'cancelled') {
      if (action && action.refund_status === 'refund_completed') return 'cleared';
      return 'cancelled';
    }
    return 'progress';
  }

  function visibleIn(filter, order, action, category) {
    /* A resolved refund keeps its confirmation card on screen briefly,
       then the persisted state clears it from the active lists. */
    if (refundFlashKey && orderKey(order) === refundFlashKey) {
      return filter === 'all' || filter === 'cancelled';
    }
    if (filter === 'all') return category !== 'cleared' && category !== 'expired';
    if (filter === 'progress') return category === 'progress';
    if (filter === 'cancelled') return category === 'cancelled';
    if (filter === 'completed') return category === 'completed';
    return false;
  }

  /* Backend-completed orders get a local completedAt the first time
     they are seen, so the 30-day retention clock always exists. */
  function ensureLifecycle(orders, actions) {
    let changed = false;

    (Array.isArray(orders) ? orders : []).forEach((order) => {
      if (!order || baseStatusKey(order) !== 'completed') return;
      const key = orderKey(order);
      if (!key) return;

      const existing = actions[key];
      if (existing && (existing.status === 'cancelled'
        || existing.status === 'return_requested' || existing.purged)) return;

      const stamp = parseDate(order.completed_at || order.completedAt
        || order.completed_date || order.delivered_at || order.deliveredAt);
      const completedAt = stamp ? stamp.toISOString() : new Date().toISOString();

      if (!existing || existing.status !== 'completed') {
        actions[key] = Object.assign({}, existing || {}, {
          status: 'completed',
          kind: 'complete',
          at: (existing && existing.at) || completedAt,
          completedAt,
        });
        changed = true;
      } else if (!existing.completedAt) {
        existing.completedAt = completedAt;
        changed = true;
      }
    });

    return changed;
  }

  /* Completed orders past 30 days are marked purged, which keeps the
     history entry hidden even though the backend still returns it. */
  function pruneExpiredCompletions(actions) {
    let changed = false;
    const now = Date.now();

    Object.keys(actions).forEach((key) => {
      const action = actions[key];
      if (!action || action.status !== 'completed' || action.purged) return;
      const at = parseDate(action.completedAt || action.at);
      if (at && now - at.getTime() >= RETENTION_MS) {
        action.purged = true;
        action.purgedAt = new Date().toISOString();
        changed = true;
      }
    });

    return changed;
  }

  function actionState(orders) {
    const actions = readOrderActions();
    const recorded = ensureLifecycle(orders || [], actions);
    const purged = pruneExpiredCompletions(actions);
    if (recorded || purged) writeOrderActions(actions);
    return actions;
  }

  function persistOrderAction(order, action, reason) {
    const key = orderKey(order);
    if (!key) return;
    const actions = readOrderActions();
    actions[key] = {
      status: action === 'return' ? 'return_requested' : 'cancelled',
      kind: action === 'return' ? 'return' : 'cancel',
      reason: text(reason, ''),
      at: new Date().toISOString(),
    };
    writeOrderActions(actions);
  }

  function persistCompleted(order) {
    const key = orderKey(order);
    if (!key) return;
    const actions = readOrderActions();
    const existing = actions[key] || {};
    const now = new Date().toISOString();
    actions[key] = Object.assign({}, existing, {
      status: 'completed',
      kind: 'complete',
      at: existing.at || now,
      completedAt: existing.completedAt || now,
    });
    writeOrderActions(actions);
  }

  function persistRefundSuccess(order) {
    const key = orderKey(order);
    if (!key) return;
    const actions = readOrderActions();
    const existing = actions[key] || {
      status: 'cancelled',
      kind: 'cancel',
      reason: '',
      at: new Date().toISOString(),
    };
    actions[key] = Object.assign({}, existing, {
      refund_status: 'refund_completed',
      refundedAt: new Date().toISOString(),
    });
    writeOrderActions(actions);
  }

  /* Uses a backend cancel/return method when the API layer provides
     one; otherwise the persisted local state is the source of truth. */
  async function callOrderActionApi(order, action, reason) {
    const api = API.api || {};
    const fn = action === 'return' ? api.returnOrder : api.cancelOrder;
    if (typeof fn !== 'function' || !order || !order.id) return null;
    return fn(order.id, { reason: reason || null });
  }

  /* ---------- session ---------- */
  function renderSession() {
    const signed = API.session.isSignedIn();
    if (API.session.renderHeader) API.session.renderHeader();
    if (authGate) authGate.hidden = signed;
    if (ordersZone) ordersZone.hidden = !signed;
  }
  /* Sign-out is handled centrally by store/api.js. React to every session
     change (including other tabs) and refresh the order list or gate. */
  window.addEventListener('faee:session-change', () => {
    const signed = API.session.isSignedIn();
    renderSession();
    if (signed) {
      loadOrders();
    } else {
      allOrders = [];
      renderList();
      showToast('SIGNED OUT');
    }
  });

  /* ---------- exact catalogue image fallback ---------- */
  const EMPTY_MAPS = { byId: new Map(), bySlug: new Map(), byName: new Map() };
  let cataloguePromise = null;

  function normaliseTitle(value) {
    return String(value || '')
      .toLowerCase()
      .replace(/[·•].*$/, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function productImage(product) {
    if (!product) return '';
    const direct = product.image_url || product.imageUrl || product.image;
    if (direct && String(direct).trim()) return String(direct).trim();
    const gallery = Array.isArray(product.images) ? product.images : [];
    for (const entry of gallery) {
      if (typeof entry === 'string' && entry.trim()) return entry.trim();
      if (entry && typeof entry === 'object') {
        const url = entry.url || entry.image_url || entry.src || entry.path;
        if (url && String(url).trim()) return String(url).trim();
      }
    }
    return '';
  }

  function buildCatalogueMaps(catalogue) {
    const byId = new Map();
    const bySlug = new Map();
    const byName = new Map();
    const nameLists = new Map();

    (Array.isArray(catalogue) ? catalogue : []).forEach((product) => {
      if (!product) return;
      const id = String(product.id || '').trim().toLowerCase();
      if (id && !byId.has(id)) byId.set(id, product);

      const slug = String(product.slug || '').trim().toLowerCase();
      if (slug && !bySlug.has(slug)) bySlug.set(slug, product);

      const name = normaliseTitle(product.name);
      if (name) {
        if (!nameLists.has(name)) nameLists.set(name, []);
        nameLists.get(name).push(product);
      }
    });

    /* only an unambiguous exact name may resolve a product image */
    for (const [name, list] of nameLists) {
      if (list.length === 1) byName.set(name, list[0]);
    }
    return { byId, bySlug, byName };
  }

  function loadCatalogue() {
    if (cataloguePromise) return cataloguePromise;
    const apiFn = API.api && API.api.products;
    if (typeof apiFn !== 'function') return Promise.resolve(EMPTY_MAPS);

    const build = (async () => {
      const all = [];
      try {
        const first = await apiFn({ page: 1, limit: 100 });
        if (first && Array.isArray(first.data)) all.push(...first.data);
        const pages = Math.max(1, Number(first && first.meta && first.meta.pages) || 1);
        if (pages > 1) {
          const rest = await Promise.all(
            Array.from({ length: Math.min(pages - 1, 7) }, (_, i) =>
              apiFn({ page: i + 2, limit: 100 }).catch(() => null)),
          );
          rest.forEach((page) => {
            if (page && Array.isArray(page.data)) all.push(...page.data);
          });
        }
      } catch { /* best-effort — fall back to the cached catalogue below */ }
      if (!all.length) {
        const cached = readCachedCatalogue();
        if (cached) return buildCatalogueMaps(cached);
      }
      return all.length ? buildCatalogueMaps(all) : EMPTY_MAPS;
    })();

    /* never let a slow catalogue hold the order list hostage */
    const timed = Promise.race([
      build,
      new Promise((resolve) => setTimeout(() => resolve(EMPTY_MAPS), 6000)),
    ]);
    cataloguePromise = timed;
    build.then((maps) => {
      if (maps && maps !== EMPTY_MAPS) cataloguePromise = Promise.resolve(maps);
    }).catch(() => {});
    return timed;
  }

  function savedImage(item) {
    if (!item) return '';
    for (const key of ['image_url', 'image', 'imageUrl', 'img', 'thumbnail']) {
      const value = String(item[key] || '').trim();
      if (value) return value;
    }
    return '';
  }

  function catalogueImage(item, maps) {
    if (!item || !maps) return '';
    const id = String(item.product_id || item.productId || item.id || '').trim().toLowerCase();
    const slug = String(item.slug || item.product_slug || item.productSlug || '').trim().toLowerCase();
    const name = normaliseTitle(item.product_name || item.name || item.display || item.title);
    const product = (id && maps.byId.get(id))
      || (slug && maps.bySlug.get(slug))
      || (name && maps.byName.get(name));
    return productImage(product);
  }

  function imageFor(item, maps) {
    return savedImage(item) || catalogueImage(item, maps);
  }

  function needsCatalogueImage(orders) {
    return (Array.isArray(orders) ? orders : []).some((order) =>
      (Array.isArray(order.items) ? order.items : []).some((item) => !savedImage(item)));
  }

  function thumbMarkup(item, maps) {
    const image = imageFor(item, maps);
    const name = text(item && (item.product_name || item.name || item.productName), 'FAEE piece');
    if (!image) {
      return '<div class="od-thumb is-empty" role="img" aria-label="FAEE product image placeholder"><img class="od-thumb-mark" src="./Logo/logo-circle-256.png" srcset="./Logo/logo-circle-256.png 1x, ./Logo/logo-circle-512.png 2x" onerror="this.onerror=null;this.removeAttribute(&quot;srcset&quot;);this.src=&quot;./Logo/Logo1.jpg&quot;" alt="FAEE" /></div>';
    }
    return `
      <div class="od-thumb">
        <img src="${esc(image)}" alt="${esc(name)}" loading="lazy"
          onerror="this.parentElement.classList.add('is-empty'); this.remove();" />
        <img class="od-thumb-mark" src="./Logo/logo-circle-256.png" srcset="./Logo/logo-circle-256.png 1x, ./Logo/logo-circle-512.png 2x" onerror="this.onerror=null;this.removeAttribute(&quot;srcset&quot;);this.src=&quot;./Logo/Logo1.jpg&quot;" alt="FAEE" />
      </div>`;
  }

  /* ---------- card rendering ---------- */
  const trackHref = (orderNumber) => `track.html?order=${encodeURIComponent(orderNumber)}`;

  function noteBlock(tone, message, reason) {
    return `
      <div class="od-status-note ${tone}">
        <span>${esc(message)}</span>
        ${reason ? `<span class="od-status-note-reason">Reason: ${esc(reason)}</span>` : ''}
      </div>`;
  }

  function statusNoteMarkup(order, action) {
    const statusKey = statusKeyFor(order, action);
    const reason = text(action && action.reason, '');

    if (statusKey === 'completed') {
      const at = completedStamp(order, action);
      const when = at ? dayLabel(at).toUpperCase() : 'RECENTLY';
      return noteBlock('is-completed', `COMPLETED ON ${when} · AUTOMATICALLY REMOVED AFTER 30 DAYS`, reason);
    }

    if (statusKey === 'cancelled') {
      if (action && action.refund_status === 'refund_completed') {
        return noteBlock('is-completed', 'REFUND SUCCESSFULLY PROCESSED · ORIGINAL PAYMENT METHOD', reason);
      }
      if (isPaidOrder(order)) {
        return noteBlock('is-cancelled', 'REFUND INITIATED TO ORIGINAL PAYMENT METHOD · RETURN & REFUND STATUS: INITIATED', reason);
      }
      return noteBlock('is-cancelled', 'CANCELLED · NO PAYMENT COLLECTED', reason);
    }

    if (statusKey === 'return_requested') {
      return noteBlock('is-return', 'RETURN REQUESTED · RETURN & REFUND STATUS: INITIATED', reason);
    }

    return '';
  }

  function statusBadge(order, action) {
    const statusKey = statusKeyFor(order, action);

    if (statusKey === 'cancelled') {
      if (action && action.refund_status === 'refund_completed') {
        return { label: 'REFUND SUCCESSFULLY PROCESSED', tone: 'is-good' };
      }
      return { label: 'CANCELLED', tone: 'is-bad' };
    }
    if (statusKey === 'return_requested') return { label: 'RETURN REQUESTED', tone: 'is-gold' };
    if (statusKey === 'completed') return { label: 'COMPLETED', tone: 'is-good' };

    const raw = text(order.order_status, '');
    if (raw) {
      return {
        label: raw.toUpperCase().replace(/_/g, ' '),
        tone: (statusKey === 'delivered' || isPaidOrder(order)) ? 'is-good' : 'is-gold',
      };
    }
    return isPaidOrder(order)
      ? { label: 'PAID', tone: 'is-good' }
      : { label: 'CONFIRMED', tone: 'is-gold' };
  }

  function stageMarkup(statusKey, href) {
    if (statusKey === 'cancelled') {
      return `
        <div class="od-track">
          <span class="od-track-label">Current Stage</span>
          <div class="od-steps"><span class="od-step is-cancelled">CANCELLED</span></div>
          <a class="od-live" href="${esc(href)}">Live tracking →</a>
        </div>`;
    }
    if (statusKey === 'return_requested') {
      return `
        <div class="od-track">
          <span class="od-track-label">Current Stage</span>
          <div class="od-steps">
            <span class="od-step is-done">DELIVERED</span>
            <span class="od-step is-current">RETURN REQUESTED</span>
          </div>
          <a class="od-live" href="${esc(href)}">Live tracking →</a>
        </div>`;
    }
    if (statusKey === 'completed') {
      return `
        <div class="od-track">
          <span class="od-track-label">Current Stage</span>
          <div class="od-steps">
            <span class="od-step is-done">DELIVERED</span>
            <span class="od-step is-current">COMPLETED</span>
          </div>
          <a class="od-live" href="${esc(href)}">Live tracking →</a>
        </div>`;
    }
    const idx = Math.max(0, STAGES.indexOf(statusKey.toUpperCase().replace(/_/g, ' ')));
    const steps = STAGES.map((stage, i) => {
      const tone = i < idx ? ' is-done' : i === idx ? ' is-current' : '';
      return `<span class="od-step${tone}">${stage}</span>`;
    }).join('');
    return `
      <div class="od-track">
        <span class="od-track-label">Current Stage</span>
        <div class="od-steps">${steps}</div>
        <a class="od-live" href="${esc(href)}">Live tracking →</a>
      </div>`;
  }

  function actionsMarkup(order, action, statusKey, href) {
    const buttons = [];

    if (!action) {
      if (CANCELLABLE.has(statusKey)) {
        buttons.push(`<button type="button" class="od-cancel-btn" data-order-action="cancel"
          data-order-key="${esc(orderKey(order))}">CANCEL ORDER</button>`);
      } else if (statusKey === 'delivered') {
        buttons.push(`<button type="button" class="od-cancel-btn" data-order-action="return"
          data-order-key="${esc(orderKey(order))}">RETURN ORDER</button>`);
        buttons.push(`<button type="button" class="od-complete-btn" data-order-action="complete"
          data-order-key="${esc(orderKey(order))}">MARK COMPLETED</button>`);
      }
    }

    if (statusKey === 'cancelled' && isPaidOrder(order)
      && !(action && action.refund_status === 'refund_completed')) {
      buttons.push(`<button type="button" class="od-refund-btn" data-order-action="refund"
        data-order-key="${esc(orderKey(order))}">REFUND SUCCESS</button>`);
    }

    return `
      <div class="od-actions">
        ${buttons.join('')}
        <a class="od-track-btn" href="${esc(href)}">TRACK ORDER →</a>
      </div>`;
  }

  function itemRows(order, maps) {
    const items = Array.isArray(order.items) ? order.items : [];
    const currency = text(order.currency, 'AED');
    if (!items.length) {
      return '<p class="od-no-items">Every payment and fulfilment detail for this order is confirmed in your invoice.</p>';
    }

    return items.map((item) => {
      const name = text(item.product_name || item.name || item.productName, 'FAEE Piece');
      const size = text(item.size || item.variant || item.size_label, 'One Size');
      const qty = itemQty(item);
      const rate = itemRate(item);
      const delivery = estimatedDelivery(order, item);
      return `
        <div class="od-item">
          ${thumbMarkup(item, maps)}
          <div class="od-item-main">
            <h3 class="od-item-name">${esc(name)}</h3>
            <p class="od-item-meta">
              <span>Size: ${esc(size)}</span>
              <span class="od-sep">·</span>
              <span>Qty: ${qty}</span>
            </p>
            <p class="od-item-delivery">Estimated Delivery: <strong>${esc(delivery)}</strong></p>
          </div>
          <div class="od-rate">
            <span>Rate</span>
            <strong>${esc(money(rate, currency))}</strong>
          </div>
        </div>`;
    }).join('');
  }

  function cardMarkup(order, action) {
    const orderNumber = text(order.order_number, 'FAEE-PENDING');
    const currency = text(order.currency, 'AED');
    const payment = text(order.payment_method, 'COD').toUpperCase();
    const statusKey = statusKeyFor(order, action);
    const badge = statusBadge(order, action);
    const href = trackHref(orderNumber);

    return `
      <article class="od-card">
        <header class="od-card-head">
          <div class="od-card-id">
            <div class="od-order-code">ORDER <span>${esc(orderNumber)}</span></div>
            <p class="od-placed">${esc(placedLabel(order.placed_at))}</p>
          </div>
          <div class="od-pills">
            <span class="od-pill is-payment">${esc(payment)}</span>
            <span class="od-pill ${badge.tone}">${esc(badge.label)}</span>
          </div>
        </header>

        <div class="od-items">${itemRows(order, currentMaps)}</div>

        <div class="od-total-row">
          <span class="od-total-label">Total</span>
          <strong class="od-total-value">${esc(money(orderTotal(order), currency))}</strong>
        </div>

        ${statusNoteMarkup(order, action)}

        <footer class="od-foot">
          ${stageMarkup(statusKey, href)}
          ${actionsMarkup(order, action, statusKey, href)}
        </footer>
      </article>`;
  }

  /* ---------- tabs, counts & list ---------- */
  function updateTabCounts(counts) {
    if (!ordersTabs) return;
    FILTERS.forEach((filter) => {
      const el = ordersTabs.querySelector(`[data-count="${filter}"]`);
      if (el) el.textContent = String(counts[filter] || 0);
    });
    Array.from(ordersTabs.querySelectorAll('[data-filter]')).forEach((btn) => {
      const active = btn.getAttribute('data-filter') === activeFilter;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
  }

  function renderEmpty(filter) {
    if (!ordersEmpty) return;
    const copy = EMPTY_COPY[filter] || EMPTY_COPY.all;
    ordersEmpty.innerHTML = `<span class="st-empty-title">${esc(copy.title)}</span><br />${esc(copy.copy)}`;
  }

  function renderList() {
    if (!ordersList) return;
    const actions = actionState(allOrders);
    const counts = { all: 0, progress: 0, cancelled: 0, completed: 0 };
    const buckets = [];

    allOrders.forEach((order) => {
      const action = actionFor(order, actions);
      const category = categoryOf(order, action);
      buckets.push({ order, action, category });
      FILTERS.forEach((filter) => {
        if (visibleIn(filter, order, action, category)) counts[filter] += 1;
      });
    });

    updateTabCounts(counts);

    const shown = buckets.filter(({ order, action, category }) =>
      visibleIn(activeFilter, order, action, category));

    ordersList.innerHTML = shown.map(({ order, action }) => cardMarkup(order, action)).join('');
    if (ordersEmpty) ordersEmpty.hidden = shown.length > 0;
    if (!shown.length) renderEmpty(activeFilter);
  }

  /* ---------- cancellation / return / complete dialog ---------- */
  function dialogConfig(order, action) {
    const orderNumber = text(order.order_number, 'this order');
    const paid = isPaidOrder(order);

    if (action === 'return') {
      return {
        kicker: `RETURN REQUEST · ${orderNumber}`,
        title: 'RETURN ORDER',
        copy: `Request a return for ${orderNumber}. Your return and refund status will be marked as initiated.`,
        note: 'RETURN & REFUND STATUS: INITIATED once confirmed.',
        confirm: 'CONFIRM RETURN',
        reason: true,
      };
    }
    if (action === 'refund') {
      return {
        kicker: `REFUND COMPLETION · ${orderNumber}`,
        title: 'REFUND SUCCESS',
        copy: `Mark the refund for ${orderNumber} as successfully processed? This clears the order from your cancelled list.`,
        note: 'REFUND SUCCESSFULLY PROCESSED · ORIGINAL PAYMENT METHOD',
        confirm: 'CONFIRM REFUND',
        reason: false,
      };
    }
    if (action === 'complete') {
      return {
        kicker: `ORDER COMPLETION · ${orderNumber}`,
        title: 'MARK COMPLETED',
        copy: `Mark ${orderNumber} as completed? Completed orders are kept for 30 days, then removed automatically.`,
        note: 'COMPLETED · AUTO-REMOVED AFTER 30 DAYS',
        confirm: 'CONFIRM COMPLETION',
        reason: false,
      };
    }
    return {
      kicker: `ORDER CANCELLATION · ${orderNumber}`,
      title: 'CANCEL ORDER',
      copy: `Cancel ${orderNumber}? This order will be marked as cancelled and cannot be reinstated from this page.`,
      note: paid
        ? 'A refund will be initiated to your original payment method.'
        : 'This is a Cash on Delivery order — no payment will be collected.',
      confirm: 'CONFIRM CANCEL',
      reason: true,
    };
  }

  function openOrderDialog(order, action) {
    if (!orderDialog || !orderForm) return;
    const config = dialogConfig(order, action);

    if (dialogKicker) dialogKicker.textContent = config.kicker;
    if (dialogTitle) dialogTitle.textContent = config.title;
    if (dialogCopy) dialogCopy.textContent = config.copy;
    if (dialogNote) dialogNote.textContent = config.note;
    if (dialogConfirm) dialogConfirm.textContent = config.confirm;
    if (dialogReasonField) dialogReasonField.hidden = !config.reason;
    if (dialogReason) dialogReason.value = '';
    pendingAction = { order, action };

    if (typeof orderDialog.showModal === 'function') orderDialog.showModal();
    else orderDialog.setAttribute('open', '');
  }

  function closeOrderDialog() {
    pendingAction = null;
    if (!orderDialog) return;
    if (typeof orderDialog.close === 'function' && orderDialog.open) orderDialog.close();
    else orderDialog.removeAttribute('open');
  }

  function findOrder(key) {
    return allOrders.find((candidate) => {
      const id = String(candidate.id || '').trim();
      const number = String(candidate.order_number || '').trim();
      return key && (key === id || key === number);
    });
  }

  function onOrderActionClick(event) {
    const button = event.target && event.target.closest ? event.target.closest('[data-order-action]') : null;
    if (!button) return;
    const key = String(button.getAttribute('data-order-key') || '').trim();
    const action = button.getAttribute('data-order-action');
    const order = findOrder(key);
    if (order) openOrderDialog(order, action);
  }

  if (ordersTabs) {
    ordersTabs.addEventListener('click', (event) => {
      const button = event.target && event.target.closest
        ? event.target.closest('[data-filter]') : null;
      if (!button) return;
      const filter = String(button.getAttribute('data-filter') || 'all');
      activeFilter = FILTERS.includes(filter) ? filter : 'all';
      renderList();
    });
  }

  if (ordersList) ordersList.addEventListener('click', onOrderActionClick);

  if (dialogDismiss) dialogDismiss.addEventListener('click', closeOrderDialog);
  if (orderDialog) {
    orderDialog.addEventListener('close', () => { pendingAction = null; });
    orderDialog.addEventListener('cancel', () => { pendingAction = null; });
  }

  if (orderForm) {
    orderForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!pendingAction) return;

      const { order, action } = pendingAction;
      const key = orderKey(order);
      const reason = String((dialogReason && dialogReason.value) || '').trim().slice(0, 240);
      const confirmLabel = dialogConfirm ? dialogConfirm.textContent : '';
      if (dialogConfirm) {
        dialogConfirm.disabled = true;
        dialogConfirm.textContent = 'PROCESSING…';
      }

      try {
        if (action === 'refund') {
          persistRefundSuccess(order);
          refundFlashKey = key;
          closeOrderDialog();
          renderList();
          showToast('REFUND SUCCESSFULLY PROCESSED');
          clearTimeout(refundFlashTimer);
          refundFlashTimer = setTimeout(() => {
            if (refundFlashKey === key) {
              refundFlashKey = null;
              renderList();
              showToast('ORDER CLEARED FROM CANCELLED');
            }
          }, REFUND_FLASH_MS);
          return;
        }

        if (action === 'complete') {
          persistCompleted(order);
          closeOrderDialog();
          renderList();
          showToast('ORDER COMPLETED · KEPT FOR 30 DAYS');
          return;
        }

        await callOrderActionApi(order, action, reason);
        persistOrderAction(order, action, reason);
        closeOrderDialog();
        renderList();
        showToast(action === 'return' ? 'RETURN REQUESTED' : 'ORDER CANCELLED');
      } catch (err) {
        showToast(err && err.message ? err.message : 'Could not update this order');
      } finally {
        if (dialogConfirm) {
          dialogConfirm.disabled = false;
          dialogConfirm.textContent = confirmLabel;
        }
      }
    });
  }

  /* ---------- orders ---------- */
  async function loadOrders() {
    note(ordersNote, '');
    try {
      const body = await API.api.orders();
      allOrders = Array.isArray(body && body.data) ? body.data : [];
      writeOrdersCache(allOrders);
      activeFilter = 'all';
      renderList();

      /* older orders may have lost their image — recover only an
         exact catalogue match, then redraw once */
      if (allOrders.length && needsCatalogueImage(allOrders)) {
        const maps = await loadCatalogue();
        if (maps && maps !== EMPTY_MAPS && needsCatalogueImage(allOrders)
          && API.session.isSignedIn()) {
          currentMaps = maps;
          renderList();
        }
      }
    } catch (err) {
      const transient = Boolean(err && (err.code === 'api_unreachable' || err.code === 'api_timeout'));
      if (transient) {
        const cached = readOrdersCache();
        note(ordersNote, '');
        if (cached && cached.orders.length) {
          /* show real, previously loaded orders instead of an empty page */
          allOrders = cached.orders;
          activeFilter = 'all';
          renderList();
        } else {
          allOrders = [];
          renderList();
        }
        /* the API monitor refreshes the list on `faee:api-online` */
        return;
      }
      if (err && (err.status === 401 || err.code === 'unauthorized')) {
        /* store/api.js already cleared the dead session + emitted the event */
        renderSession();
        note(ordersNote, 'Please sign in again to view your orders.');
        return;
      }
      note(ordersNote, err && err.message ? err.message : 'Could not load your orders.');
    }
  }

  /* ---------- boot ---------- */
  /* The API layer owns reconnect polling; the moment it confirms the
     backend is back, reload the real orders quietly. */
  window.addEventListener('faee:api-online', () => {
    if (!API.session.isSignedIn()) return;
    note(ordersNote, '');
    cataloguePromise = null;
    loadOrders();
  });
  window.addEventListener('online', () => {
    if (API.session.isSignedIn()) loadOrders();
  });

  /* Returning via back/forward cache must never keep a stale signed-in
     orders view after sign-out: re-check the session and show the gate. */
  window.addEventListener('pageshow', (event) => {
    const signed = API.session.isSignedIn();
    renderSession();
    if (!signed) {
      allOrders = [];
      currentMaps = null;
      closeOrderDialog();
      renderList();
      return;
    }
    if (event && event.persisted) loadOrders();
  });

  renderSession();
  if (API.session.isSignedIn()) loadOrders();

})();
