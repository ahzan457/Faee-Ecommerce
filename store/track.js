/* ============================================================
   FAEE — Live Order Tracking Controller (store/track.js)
   GET /api/orders/track/:order_number — public for anyone holding
   the number (no personal data leaks), the full receipt view when
   the session token belongs to the order's owner (the backend
   enriches the same response with id · amounts · items).

   Timeline stages map to the server contract:
     confirmed → processing → shipped → out_for_delivery → delivered
     (cancelled overrides all)

   Design contract: straight upright type, no decorative symbols,
   plain status wording (Processing / Shipped / Delivered).
   ============================================================ */

(() => {
  'use strict';

  const API = window.FAEE_API;
  if (!API) return;

  const $ = (id) => document.getElementById(id);

  const form = $('trackForm');
  const input = $('orderInput');
  const btn = $('trackBtn');
  const note = $('trackNote');
  const resultZone = $('resultZone');
  const emptyZone = $('emptyZone');

  const rOrderNo = $('rOrderNo');
  const rChips = $('rChips');
  const rMessage = $('rMessage');
  const rTimeline = $('rTimeline');
  const rItemsZone = $('rItemsZone');
  const rItems = $('rItems');
  const rTotals = $('rTotals');
  const rVisibility = $('rVisibility');

  const esc = (v) => String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

  const money = (n, currency = 'AED') =>
    `${currency} ${Math.round(Number(n) || 0).toLocaleString('en-US')}`;

  /* an order that is confirmed (and belongs to this browser) means the
     bag was bought — reset YOUR BAG to 0 wherever tracking is opened */
  function clearBag() {
    try {
      API.bag.clear();
      localStorage.removeItem('faee_cart');
    } catch { /* optional legacy key */ }
  }

  function showToast(msg, ms = 3200) {
    const toast = $('stToast');
    if (!toast) return;
    toast.textContent = msg;
    toast.classList.add('is-visible');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => toast.classList.remove('is-visible'), ms);
  }

  /* ------------------------------------------------------------
     QUIET CACHE — last successful lookup per order number, so a
     restarting backend can still paint the tracking card while the
     connectivity monitor reconnects in the background.
     ------------------------------------------------------------ */
  const TRACK_CACHE_KEY = 'faee_track_cache_v1';
  const TRACK_CACHE_MAX = 20;

  function readTrackCache() {
    try {
      const raw = JSON.parse(localStorage.getItem(TRACK_CACHE_KEY) || '{}');
      return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    } catch { return {}; }
  }

  function readCachedTrack(orderNumber) {
    const hit = readTrackCache()[orderNumber];
    return hit && hit.data ? hit : null;
  }

  function writeTrackCache(orderNumber, data, visibility) {
    if (!orderNumber || !data) return;
    try {
      const cache = readTrackCache();
      cache[orderNumber] = { data, visibility: visibility || '', savedAt: Date.now() };
      const keys = Object.keys(cache);
      if (keys.length > TRACK_CACHE_MAX) {
        keys.sort((a, b) => (Number(cache[a] && cache[a].savedAt) || 0) - (Number(cache[b] && cache[b].savedAt) || 0));
        keys.slice(0, keys.length - TRACK_CACHE_MAX).forEach((key) => { delete cache[key]; });
      }
      localStorage.setItem(TRACK_CACHE_KEY, JSON.stringify(cache));
    } catch { /* storage unavailable — the cache is optional */ }
  }

  /* ------------------------------------------------------------
     RENDER
     ------------------------------------------------------------ */
  const STAGE_COPY = {
    confirmed: {
      title: 'CONFIRMED',
      sub: 'Your order is confirmed and queued for packing.',
    },
    processing: {
      title: 'PROCESSING',
      sub: 'Your order is being prepared and packed for dispatch.',
    },
    shipped: {
      title: 'SHIPPED',
      sub: 'Your parcel is on its way — 1 to 3 working days across the Emirates.',
    },
    out_for_delivery: {
      title: 'OUT FOR DELIVERY',
      sub: 'Your order is with the courier and arriving today.',
    },
    delivered: {
      title: 'DELIVERED',
      sub: 'Your order has arrived. Thank you for choosing FAEE.',
    },
    cancelled: {
      title: 'CANCELLED',
      sub: 'This order has been cancelled.',
    },
  };
  const STAGE_MESSAGES = {
    confirmed: 'Your order is confirmed and queued for packing',
    processing: 'Your order is being prepared',
    shipped: 'Your order is on its way',
    out_for_delivery: 'Your order is out for delivery today',
    delivered: 'Delivered — thank you for choosing FAEE',
    cancelled: 'This order has been cancelled',
  };

  function chips(data) {
    const rows = [];
    const push = (text, tone = '') => rows.push(`<span class="tk-chip ${tone}">${esc(text)}</span>`);

    const pm = String(data.payment_method || '').toUpperCase();
    if (pm) push(`Payment · ${pm}`, 'is-strong');

    const state = data.payment_state
      || (String(data.payment_status || '').toUpperCase() === 'PENDING' && pm === 'COD'
        ? 'collect_on_delivery' : String(data.payment_status || '').toUpperCase());
    if (state) {
      const paid = /^(paid|collect_on_delivery)$/.test(String(state).toLowerCase());
      push(`Payment ${String(state).toUpperCase().replace(/_/g, ' ')}`, paid ? 'is-good' : '');
    }

    const os = String(data.order_status || '').toUpperCase().replace(/_/g, ' ');
    if (os) push(os, /^(CANCELLED)$/.test(os) ? 'is-bad' : 'is-strong');

    if (data.currency && data.total_amount != null) {
      push(`${money(data.total_amount, data.currency)} · Total`);
    }
    if (rChips) rChips.innerHTML = rows.join('');
  }

  function timeline(data) {
    const statusKey = String(data.order_status || '').toLowerCase();
    const stages = Array.isArray(data.timeline) && data.timeline.length
      ? data.timeline
      : [
        { stage: 'confirmed', at: null },
        { stage: 'processing', at: data.placed_at || null },
        { stage: 'shipped', at: null },
        { stage: 'out_for_delivery', at: null },
        { stage: 'delivered', at: null },
      ];

    const cancelled = statusKey === 'cancelled';

    const timelineHtml = stages.map((s) => {
      const stage = String(s.stage || '').toLowerCase();
      const copy = STAGE_COPY[stage]
        || { title: String(stage).replace(/_/g, ' ').toUpperCase(), sub: '' };
      const reached = Boolean(s.at);
      const current = s.current === true || stage === statusKey;
      const when = s.at
        ? new Date(s.at).toLocaleString('en-GB', {
          day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit',
        })
        : (current ? 'Current' : '—');
      return `
        <div class="tk-stage${reached ? ' is-done' : ' is-future'}${current ? ' is-current' : ''}${(cancelled && stage === 'cancelled') ? ' is-cancelled' : ''}">
          <div>
            <div class="tk-stage-title">${esc(copy.title)}</div>
            <div class="tk-stage-sub">${esc(copy.sub)}</div>
          </div>
          <div class="tk-stage-when">${esc(when)}</div>
        </div>`;
    }).join('');

    if (rTimeline) rTimeline.innerHTML = timelineHtml;

    if (rMessage) {
      rMessage.textContent = data.message || STAGE_MESSAGES[statusKey]
        || 'Your order is being prepared';
    }
  }

  /* ------------------------------------------------------------
     PROGRESS — Confirmed → Processing → Shipped → Out for Delivery → Delivered
     ------------------------------------------------------------ */
  const rProgress = $('rProgress');
  const rProgressFill = $('rProgressFill');
  const STAGE_INDEX = {
    confirmed: 0,
    processing: 1,
    shipped: 2,
    out_for_delivery: 3,
    delivered: 4,
  };
  const STAGE_WIDTH = [20, 40, 60, 80, 100];

  function progress(data) {
    if (!rProgress) return;
    const key = String(data.order_status || '').toLowerCase();
    const idx = Object.prototype.hasOwnProperty.call(STAGE_INDEX, key)
      ? STAGE_INDEX[key]
      : -1;
    if (key === 'cancelled' || idx < 0) {
      rProgress.hidden = true;
      return;
    }
    rProgress.hidden = false;
    if (rProgressFill) rProgressFill.style.width = `${STAGE_WIDTH[idx]}%`;
    rProgress.querySelectorAll('.tk-steps span').forEach((label, i) => {
      label.classList.toggle('is-done', i < idx);
      label.classList.toggle('is-current', i === idx);
    });
  }

  function items(data) {
    const list = Array.isArray(data.items) ? data.items : [];
    if (!list.length) {
      if (rItemsZone) rItemsZone.hidden = true;
      return;
    }
    if (rItemsZone) rItemsZone.hidden = false;
    if (rItems) {
      rItems.innerHTML = list.map((it) => `
        <div class="tk-item">
          <img src="${esc(it.image_url || './Categories/kaftan.jpg.jpeg')}" alt="" onerror="this.style.visibility='hidden'"/>
          <div>
            <div class="tk-item-name">${esc(it.product_name)}</div>
            <p class="tk-item-qty">Qty ${esc(it.quantity)}${it.size ? ` · Size ${esc(it.size)}` : ''}</p>
          </div>
          <span class="tk-item-cost">${esc(money(it.line_total, data.currency || 'AED'))}</span>
        </div>`).join('');
    }

    if (rTotals) {
      rTotals.innerHTML = `
        <div><span class="tk-t-label">Subtotal</span><strong>${esc(money(data.subtotal, data.currency || 'AED'))}</strong></div>
        <div><span class="tk-t-label">Delivery</span><strong>${esc(money(data.shipping_fee, data.currency || 'AED'))}</strong></div>
        <div class="tk-t-grand"><span class="tk-t-label">Total</span><strong>${esc(money(data.total_amount, data.currency || 'AED'))}</strong></div>`;
    }
  }

  function render(data, visibility) {
    if (emptyZone) emptyZone.hidden = true;
    if (resultZone) resultZone.hidden = false;
    if (rOrderNo) {
      rOrderNo.textContent = data.order_number
        || (input ? input.value.trim().toUpperCase() : '');
    }
    chips(data);
    timeline(data);
    progress(data);
    items(data);
    if (rVisibility) {
      rVisibility.textContent = String(visibility || data.visibility) === 'authenticated'
        ? 'Authenticated view — full receipt'
        : 'Public tracking view — no personal details are shown';
    }
    if (resultZone && typeof window.scrollTo === 'function') {
      window.scrollTo({ top: resultZone.offsetTop - 110, behavior: 'smooth', block: 'start' });
    }
  }

  /* ------------------------------------------------------------
     TRACK
     ------------------------------------------------------------ */
  let busy = false;
  let lastQuery = '';
  let pendingRetry = false;

  function trackNow(raw) {
    if (!input || !note) return;
    const orderNumber = String(raw || input.value || '').trim().toUpperCase();
    input.value = orderNumber;
    pendingRetry = false;
    note.textContent = '';
    note.classList.remove('is-visible');

    if (!API.ORDER_NUMBER_RE.test(orderNumber)) {
      note.textContent = 'An order number looks like FAEE-MMYY-XXXXXXXX — 4 digits, a dash, then 8 characters.';
      note.classList.add('is-visible');
      fieldBad(true);
      return;
    }
    lastQuery = orderNumber;
    fieldBad(false);

    busy = true;
    if (btn) btn.disabled = true;
    updateBtn('Loading…');

    API.api
      .track(orderNumber)
      .then((body) => {
        const data = (body && body.data) || body;
        /* the server reports `visibility` at the top level of the body
           ({status, visibility, data}) — accept it there or on data */
        const visibility = (data && data.visibility) || (body && body.visibility);
        if (data && (visibility || data.order_number)) {
          try {
            render(data, visibility);
            writeTrackCache(orderNumber, data, visibility);
            const last = API.bag.lastOrder.read();
            const matchesLast = last
              && String(last.order_number || '').toUpperCase() === orderNumber;
            const deepLink = params.get('auto') === '1';
            if (matchesLast || deepLink) clearBag();
          } catch (renderErr) {
            /* a rendering bug must never masquerade as "no order" */
            note.textContent = 'Order found — the page could not draw it yet. Please try again in a moment.';
            note.classList.add('is-visible');
          }
        } else {
          note.textContent = 'The tracking response was not understood — please retry.';
          note.classList.add('is-visible');
        }
      })
      .catch((err) => {
        if (err && (err.code === 'order_missing' || err.status === 404)) {
          note.textContent = 'No order matches this number — check it and try again.';
          note.classList.add('is-visible');
        } else if (err && (err.code === 'api_unreachable' || err.code === 'api_timeout')) {
          pendingRetry = true;
          const cached = readCachedTrack(orderNumber);
          if (cached) {
            try {
              render(cached.data, cached.visibility);
              note.textContent = '';
              note.classList.remove('is-visible');
              return; /* refreshed automatically when the API answers */
            } catch { /* fall through to the calm message */ }
          }
          note.textContent = 'Order details are loading — please try again in a moment.';
          note.classList.add('is-visible');
        } else {
          note.textContent = (err && err.message) || 'Could not load the order.';
          note.classList.add('is-visible');
        }
      })
      .finally(() => {
        busy = false;
        if (btn) btn.disabled = false;
        updateBtn();
      });
  }

  function fieldBad(bad) { if (input) input.classList.toggle('is-invalid', bad); }
  function updateBtn(label) {
    if (btn) btn.textContent = label || 'Track Order';
  }

  if (form) form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!busy) trackNow();
  });

  if (input) input.addEventListener('input', () => {
    fieldBad(false);
    input.classList.remove('is-invalid');
  });

  /* The top-right profile header + sign-out are rendered centrally by
     store/api.js and stay in sync across tabs via `faee:session-change`. */
  window.addEventListener('faee:session-change', () => {
    if (API.session.renderHeader) API.session.renderHeader();
  });

  /* When the API layer confirms recovery, retry the last lookup
     automatically — no manual refresh needed. */
  window.addEventListener('faee:api-online', () => {
    if (!pendingRetry || busy || !lastQuery) return;
    if (note) {
      note.textContent = '';
      note.classList.remove('is-visible');
    }
    trackNow(lastQuery);
  });

  /* boot: ?order=FAEE-… (or the orderId / order_id aliases) →
     deep-linked track */
  const params = new URLSearchParams(window.location.search);
  const deep = (
    params.get('order') || params.get('orderId') || params.get('order_id') || ''
  ).trim().toUpperCase();
  if (deep) {
    if (input) input.value = deep;
    if (API.ORDER_NUMBER_RE.test(deep)) trackNow(deep);
  }
})();
