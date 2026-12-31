/* ============================================================
   FAEE — Interactions
   Sticky navbar state · Search drawer · Mobile menu ·
   Cart & wishlist · Swatches · Scroll reveal · Toast
   ============================================================ */

(() => {
  'use strict';

  const navbar = document.getElementById('navbar');
  const navToggle = document.getElementById('navToggle');  const navLinks = document.querySelector('.nav-links');
  const searchBtn = document.getElementById('searchBtn');
  const searchDrawer = document.getElementById('searchDrawer');
  const searchClose = document.getElementById('searchClose');
  const searchInput = document.getElementById('searchInput');
  const cartBtn = document.getElementById('cartBtn');
  const cartBadge = document.getElementById('cartBadge');
  const toast = document.getElementById('toast');

  /* Every DOM collaborator is optional — a page that ships without a
     navbar/search/bag node degrades that one feature instead of
     throwing on addEventListener and killing this whole IIFE. */
  let cartCount = 0;
  let toastTimer = null;
  let toastActionHandler = null;
  let toastVisibleMs = 2400;

  const TOAST_MS = 2400;
  const TOAST_ACTION_MS = 5200;

  /* ------------------------------------------------------------
     Toast helper — supports one inline action (e.g. View Bag →)
  ------------------------------------------------------------ */
  function hideToast() {
    if (!toast) return;
    clearTimeout(toastTimer);
    toastTimer = null;
    toast.classList.remove('is-visible', 'has-action');
    toast.setAttribute('aria-hidden', 'true');
    const action = toast.querySelector('.toast-action');
    if (action) action.setAttribute('tabindex', '-1');
    toastActionHandler = null;
  }

  function showToast(message, options) {
    if (!toast) return;
    const opts = options || {};
    const wantsBag = opts.bag === true;
    const actionLabel = typeof opts.actionLabel === 'string'
      ? opts.actionLabel
      : (wantsBag ? 'View Bag' : '');
    const onAction = typeof opts.onAction === 'function'
      ? opts.onAction
      : (wantsBag ? () => openBagDrawer() : null);
    const hasAction = Boolean(actionLabel && onAction);

    clearTimeout(toastTimer);
    toastActionHandler = hasAction ? onAction : null;
    toast.textContent = '';

    const msg = document.createElement('span');
    msg.className = 'toast-msg';
    msg.textContent = message;
    toast.appendChild(msg);

    if (hasAction) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'toast-action';
      if (opts.actionAriaLabel) btn.setAttribute('aria-label', String(opts.actionAriaLabel));
      btn.appendChild(document.createTextNode(actionLabel + ' '));
      const arrow = document.createElement('span');
      arrow.setAttribute('aria-hidden', 'true');
      arrow.textContent = '→';
      btn.appendChild(arrow);
      toast.appendChild(btn);
    }

    toast.classList.toggle('has-action', hasAction);
    toast.setAttribute('aria-hidden', 'false');
    toast.classList.add('is-visible');

    toastVisibleMs = Number(opts.duration) > 0
      ? Number(opts.duration)
      : (hasAction ? TOAST_ACTION_MS : TOAST_MS);
    toastTimer = setTimeout(hideToast, toastVisibleMs);
  }

  if (toast) {
    toast.setAttribute('aria-hidden', 'true');

    /* one delegated listener owns the toast action — clicking or
       keyboard-activating View Bag opens the SAME shared bag drawer */
    toast.addEventListener('click', (e) => {
      const action = e.target && e.target.closest ? e.target.closest('.toast-action') : null;
      if (!action || !toast.classList.contains('is-visible')) return;
      const run = toastActionHandler;
      hideToast();
      if (run) run(e);
    });

    /* keep an actionable toast on screen while it is hovered or focused */
    const pauseToast = () => {
      if (!toast.classList.contains('has-action')) return;
      clearTimeout(toastTimer);
      toastTimer = null;
    };
    const resumeToast = () => {
      if (!toast.classList.contains('is-visible') || !toast.classList.contains('has-action')) return;
      clearTimeout(toastTimer);
      toastTimer = setTimeout(hideToast, Math.min(toastVisibleMs, 2600));
    };
    toast.addEventListener('pointerenter', pauseToast);
    toast.addEventListener('pointerleave', resumeToast);
    toast.addEventListener('focusin', pauseToast);
    toast.addEventListener('focusout', (e) => {
      if (!toast.contains(e.relatedTarget)) resumeToast();
    });
  }

  /* HTML attribute escaping — every data-* the cards carry is quoted */
  const escAttr = (v) => String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  /* HTML text/attribute escaping for admin-entered catalogue copy */
  const escHtml = (v) => String(v == null ? '' : v)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

  /* price digits from a card's price element ("AED 460" → 460) */
  function parseTextPrice(card) {
    const el = card && card.querySelector('.pl-price, .bs-price');
    const n = el ? parseFloat(el.textContent.replace(/[^\d.]/g, '')) : 0;
    return n || 0;
  }

  /* ------------------------------------------------------------
     Curtain entry reveal: brand holds 0.8s, then panels part over
     1.7s (total 2.5s). Seen once per session; click, scroll, tap,
     or Esc skips the sequence instantly.
  ------------------------------------------------------------ */
  const curtain = document.getElementById('curtainLoader');
  const body = document.body;
  const CURTAIN_SEEN_KEY = 'faee.curtain.seen';
  const CURTAIN_HOLD_MS = 800;
  const CURTAIN_OPEN_MS = 1700;
  const CURTAIN_TOTAL_MS = CURTAIN_HOLD_MS + CURTAIN_OPEN_MS;

  // Ensure body overflow is auto on load (prevents 'hidden' from bag drawer JS)
  if (body) body.style.overflow = 'auto';

  let curtainHoldTimer = 0;
  let curtainClearTimer = 0;
  let curtainFallbackTimer = 0;

  function clearCurtainTimers() {
    if (curtainHoldTimer) clearTimeout(curtainHoldTimer);
    if (curtainClearTimer) clearTimeout(curtainClearTimer);
    if (curtainFallbackTimer) clearTimeout(curtainFallbackTimer);
    curtainHoldTimer = curtainClearTimer = curtainFallbackTimer = 0;
  }

  function curtainAlreadySeen() {
    try {
      return sessionStorage.getItem(CURTAIN_SEEN_KEY) === '1';
    } catch (e) {
      return false;
    }
  }

  function markCurtainSeen() {
    try { sessionStorage.setItem(CURTAIN_SEEN_KEY, '1'); } catch (e) {}
  }

  function dismissCurtainInstant() {
    clearCurtainTimers();
    if (!curtain) return;
    curtain.classList.add('is-cleared');
    curtain.style.display = 'none';
    curtain.style.opacity = '0';
    curtain.style.pointerEvents = 'none';
    document.documentElement.classList.add('curtain-seen');
  }

  function openCurtain() {
    // Guard: if body or curtain is missing, just hide the loader immediately
    if (!body || !curtain) {
      if (curtain) curtain.classList.add('is-cleared');
      return;
    }

    // Already seen this session: dismiss instantly with no intro replay
    if (curtainAlreadySeen()) {
      body.classList.add('loaded');
      dismissCurtainInstant();
      return;
    }
    markCurtainSeen();

    // Hold briefly on the brand, then add .loaded to part the panels
    curtainHoldTimer = setTimeout(() => {
      curtainHoldTimer = 0;
      body.classList.add('loaded');
    }, CURTAIN_HOLD_MS);

    // Primary: complete after the 1.7s panel transition (800 + 1700 = 2500ms)
    curtainClearTimer = setTimeout(() => {
      curtainClearTimer = 0;
      if (curtain) curtain.classList.add('is-cleared');
    }, CURTAIN_TOTAL_MS);

    // Fallback: clear just after the sequence if the animation stalls
    curtainFallbackTimer = setTimeout(() => {
      curtainFallbackTimer = 0;
      dismissCurtainInstant();
    }, CURTAIN_TOTAL_MS + 400);
  }

  const wasCurtainSeen = curtainAlreadySeen();
  if (body && curtain) {
    openCurtain();
  } else if (body) {
    // If no curtain, still ensure overflow is auto
    body.style.overflow = 'auto';
  }

  // Immediate-dismiss: clicking, tapping, scrolling or pressing Esc skips right away
  if (curtain && !wasCurtainSeen) {
    const skipCurtain = () => {
      markCurtainSeen();
      if (body) body.classList.add('loaded');
      dismissCurtainInstant();
      window.removeEventListener('click', skipCurtain);
      window.removeEventListener('scroll', skipCurtain);
      window.removeEventListener('touchstart', skipCurtain);
      window.removeEventListener('keydown', onCurtainKey);
    };
    const onCurtainKey = (ev) => {
      if (ev.key === 'Escape' || ev.key === ' ' || ev.key === 'Enter') skipCurtain();
    };
    window.addEventListener('click', skipCurtain);
    window.addEventListener('scroll', skipCurtain, { passive: true });
    window.addEventListener('touchstart', skipCurtain, { passive: true });
    window.addEventListener('keydown', onCurtainKey);
  }

  /* ------------------------------------------------------------
     Navbar: hidden above viewport on load; slides down past 40px
  ------------------------------------------------------------ */
  function updateNavbar() {
    navbar.classList.toggle('scrolled', window.scrollY > (Number(document.body.dataset.navThreshold) || 40));
  }
  if (navbar) {
    updateNavbar();
    window.addEventListener('scroll', updateNavbar, { passive: true });
    window.addEventListener('resize', updateNavbar);
  }

  /* ------------------------------------------------------------
     Mobile menu
  ------------------------------------------------------------ */
  if (navToggle && navLinks) {
    navToggle.addEventListener('click', () => {
      navToggle.classList.toggle('is-open');
      navLinks.classList.toggle('is-open');
    });

    navLinks.querySelectorAll('a').forEach((link) =>
      link.addEventListener('click', () => {
        navToggle.classList.remove('is-open');
        navLinks.classList.remove('is-open');
      })
    );
  }

  /* ------------------------------------------------------------
     Search drawer
  ------------------------------------------------------------ */
  function openSearch() {
    if (!searchDrawer || !searchInput) return;
    searchDrawer.classList.add('is-open');
    setTimeout(() => searchInput.focus(), 250);
  }
  function closeSearch() {
    if (!searchDrawer) return;
    searchDrawer.classList.remove('is-open');
  }

  if (searchBtn) searchBtn.addEventListener('click', openSearch);
  if (searchClose) searchClose.addEventListener('click', closeSearch);

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeSearch();
      if (navLinks) navLinks.classList.remove('is-open');
      if (navToggle) navToggle.classList.remove('is-open');
      closeBagDrawer();
    }
    // Ctrl/Cmd + K opens search (luxury-UX nicety)
    // e.key can be undefined (dead keys / IME / synthetic events) — guard it
    if ((e.key || '').toLowerCase() === 'k' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      openSearch();
    }
  });

  if (searchInput) {
    searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && searchInput.value.trim()) {
        showToast(`SEARCHING “${searchInput.value.trim().toUpperCase()}”`);
        closeSearch();
        searchInput.value = '';
      }
    });
  }

  /* ------------------------------------------------------------
     Cart
     The shared FAEE bag (store/api.js · localStorage) is the
     source of truth once the link layer is live — entries carry
     the live product_id (uuid) so checkout can speak UUIDs.
     ------------------------------------------------------------ */
  function addToCart(productName, meta) {
    let bagCount = null;
    if (window.FAEE_API && window.FAEE_API.bag) {
      bagCount = window.FAEE_API.bag.add({
        name: productName,
        display: productName,
        ...(meta || {}),
        qty: (meta && meta.qty) || 1,
      });
    }
    cartCount = bagCount !== null ? bagCount : cartCount + 1;
    syncBagBadge();
    animateBagBadge();
    showToast(`${productName} ADDED TO BAG`, {
      bag: true,
      actionAriaLabel: 'View bag and open the bag drawer',
    });
    /* the drawer is a live view of the bag — mirror the new state */
    if (bagDrawer && bagDrawer.classList.contains('is-open')) renderBagDrawer();
  }

  /* live count — the shared bag when the storefront core is loaded */
  function bagCountNow() {
    if (window.FAEE_API && window.FAEE_API.bag) return window.FAEE_API.bag.count();
    return cartCount;
  }

  /* keep the badge + accessible trigger label in step with the shared bag
     (and cross-tab edits) — one count, one source of truth */
  function syncBagBadge() {
    if (!cartBadge) return;
    const count = bagCountNow();
    cartBadge.textContent = String(count);
    if (cartBtn) {
      cartBtn.setAttribute('aria-label', `Open bag, ${count} ${count === 1 ? 'item' : 'items'}`);
      cartBtn.setAttribute(
        'aria-expanded',
        bagDrawer && bagDrawer.classList.contains('is-open') ? 'true' : 'false'
      );
    }
  }
  window.addEventListener('storage', (e) => {
    if (e.key !== 'faee_bag_v1') return;
    syncBagBadge();
    if (bagDrawer && bagDrawer.classList.contains('is-open')) renderBagDrawer();
  });

  window.addEventListener('faee:bag-relinked', () => {
    syncBagBadge();
    if (bagDrawer && bagDrawer.classList.contains('is-open')) renderBagDrawer();
  });

  function animateBagBadge() {
    if (!cartBadge || typeof cartBadge.animate !== 'function') return;
    cartBadge.animate(
      [
        { transform: 'scale(1)' },
        { transform: 'scale(1.5)' },
        { transform: 'scale(1)' }
      ],
      { duration: 320, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
    );
  }

  /* ------------------------------------------------------------
      BAG DRAWER — one shared slide-in bag, every boutique page.
      The Bag icon reliably toggles it on index.html,
      collections.html and any page loading this engine. Items,
      quantities and removals all mutate the SAME shared FAEE_API.bag,
      so checkout.html and the drawer never drift apart. Totals shown
      here are display-only — the server re-prices the order at
      checkout (client prices are never authoritative).
      ------------------------------------------------------------ */
  let bagDrawer = null;
  let bagDrawerList = null;
  let bagDrawerCount = null;
  let bagDrawerSubtotal = null;
  let bagDrawerCheckout = null;
  let bagDrawerDelivery = null;
  let bagDrawerTotal = null;
  let bagReturnFocus = null;

  const wholeAed = (n) => {
    const v = Number(n);
    return Number.isFinite(v) && v > 0 ? Math.round(v) : 0;
  };
  const moneyAed = (n) => `AED ${wholeAed(n).toLocaleString('en-US')}`;
  const bagAttr = (v) => String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  /* display-only delivery rule, mirrored from FAEE_API.bag —
     the server re-prices everything at checkout.
     TEMP WEBHOOK VERIFICATION TEST: AED 1 below AED 500 (original was AED 20). */
  const bagDeliveryFee = (subtotal) => {
    if (window.FAEE_API && window.FAEE_API.bag && window.FAEE_API.bag.shippingFee) {
      return Number(window.FAEE_API.bag.shippingFee(subtotal)) || 0;
    }
    return wholeAed(subtotal) >= 500 ? 0 : 1; /* restore 20 after test */
  };

  function ensureBagDrawer() {
    if (bagDrawer || !document.body) return;
    bagDrawer = document.createElement('div');
    bagDrawer.id = 'faeeBagDrawer';
    bagDrawer.className = 'bag-drawer';
    bagDrawer.setAttribute('aria-hidden', 'true');
    bagDrawer.innerHTML = `
      <div class="bag-drawer-backdrop" data-bag-close></div>
      <aside class="bag-drawer-panel" role="dialog" aria-modal="true" aria-label="Your FAEE bag">
        <div class="bag-drawer-head">
          <div class="bag-drawer-heading">
            <img class="bag-drawer-kicker site-logo" src="./Logo/logo-circle-256.png" srcset="./Logo/logo-circle-256.png 1x, ./Logo/logo-circle-512.png 2x" onerror="this.onerror=null;this.removeAttribute('srcset');this.src='./Logo/Logo1.jpg'" alt="FAEE" />
            <h2 class="bag-drawer-title">YOUR BAG</h2>
            <p class="bag-drawer-count"><span id="bagDrawerCount">0</span> <span id="bagDrawerCountUnit">PIECES</span></p>
          </div>
          <button class="bag-drawer-close" type="button" data-bag-close aria-label="Close bag">&#10005;</button>
        </div>
        <div class="bag-drawer-items" id="bagDrawerList"></div>
        <div class="bag-drawer-foot" id="bagDrawerFoot">
          <div class="bag-drawer-rows">
            <div class="bag-drawer-row">
              <span class="bag-drawer-row-label">SUBTOTAL</span>
              <strong id="bagDrawerSubtotal">AED 0</strong>
            </div>
            <div class="bag-drawer-row">
              <span class="bag-drawer-row-label">DELIVERY</span>
              <em id="bagDrawerDelivery" class="bag-drawer-delivery">AED 1</em>
            </div>
            <div class="bag-drawer-row is-grand">
              <span class="bag-drawer-row-label">TOTAL</span>
              <strong id="bagDrawerTotal">AED 0</strong>
            </div>
          </div>
          <p class="bag-drawer-note">The server re-prices the bag at checkout — every total here is display-only.</p>
          <a class="bag-drawer-checkout" id="bagDrawerCheckout" href="checkout.html">CHECKOUT</a>
        </div>
      </aside>`;
    document.body.appendChild(bagDrawer);
    bagDrawerList = bagDrawer.querySelector('#bagDrawerList');
    bagDrawerCount = bagDrawer.querySelector('#bagDrawerCount');
    bagDrawerSubtotal = bagDrawer.querySelector('#bagDrawerSubtotal');
    bagDrawerCheckout = bagDrawer.querySelector('#bagDrawerCheckout');
    bagDrawerDelivery = bagDrawer.querySelector('#bagDrawerDelivery');
    bagDrawerTotal = bagDrawer.querySelector('#bagDrawerTotal');

    /* one delegated listener owns every drawer interaction:
       close surfaces (backdrop / ✕), qty steppers and removes */
    bagDrawer.addEventListener('click', (e) => {
      if (e.target.hasAttribute('data-bag-close')) { closeBagDrawer(); return; }
      if (!(window.FAEE_API && window.FAEE_API.bag)) return;

      const dec = e.target.closest('[data-bag-dec]');
      const inc = e.target.closest('[data-bag-inc]');
      const rem = e.target.closest('[data-bag-remove]');
      const items = window.FAEE_API.bag.list();
      if (dec && items[Number(dec.dataset.bagDec)]) {
        window.FAEE_API.bag.setQty(Number(dec.dataset.bagDec), items[Number(dec.dataset.bagDec)].qty - 1);
      } else if (inc && items[Number(inc.dataset.bagInc)]) {
        window.FAEE_API.bag.setQty(Number(inc.dataset.bagInc), items[Number(inc.dataset.bagInc)].qty + 1);
      } else if (rem) {
        window.FAEE_API.bag.remove(Number(rem.dataset.bagRemove));
      } else {
        return;
      }
      syncBagBadge();
      renderBagDrawer();
    });
  }

  function autoRelinkBagIfNeeded() {
    try {
      if (!window.FAEE_API || !window.FAEE_API.bag) return false;
      if (!window.FAEE_API.bag.hasUnlinked()) return false;
      const catalogue = (window.FAEE_LINK && window.FAEE_LINK.catalogue) || [];
      if (!catalogue.length) return false;
      return window.FAEE_API.bag.relinkFromCatalogue(catalogue) > 0;
    } catch { return false; }
  }

  function renderBagDrawer() {
    if (!bagDrawerList) return;
    autoRelinkBagIfNeeded();
    bagDrawerList.innerHTML = '';
    const items = window.FAEE_API && window.FAEE_API.bag ? window.FAEE_API.bag.list() : [];
    const subtotal = window.FAEE_API && window.FAEE_API.bag ? window.FAEE_API.bag.subtotal() : 0;
    const fee = bagDeliveryFee(subtotal);

    if (bagDrawerCount) bagDrawerCount.textContent = String(bagCountNow());
    const countUnit = bagDrawer.querySelector('#bagDrawerCountUnit');
    if (countUnit) countUnit.textContent = bagCountNow() === 1 ? 'PIECE' : 'PIECES';
    if (bagDrawerSubtotal) bagDrawerSubtotal.textContent = moneyAed(subtotal);
    if (bagDrawerDelivery) bagDrawerDelivery.textContent = fee === 0 ? 'COMPLIMENTARY' : moneyAed(fee);
    if (bagDrawerTotal) bagDrawerTotal.textContent = moneyAed(subtotal + fee);
    if (bagDrawerCheckout) {
      bagDrawerCheckout.classList.toggle('is-disabled', items.length === 0);
    }

    if (!items.length) {
      bagDrawerList.innerHTML = `
        <div class="bag-drawer-empty">
          <p>YOUR BAG IS EMPTY</p>
          <span>EXPLORE THE EDIT — PIECES YOU ADD GATHER HERE.</span>
        </div>`;
      return;
    }

    items.forEach((item, i) => {
      const title = bagAttr(item.display || item.name);
      const line = `
        <article class="bag-drawer-item${item.product_id ? '' : ' is-unlinked'}">
          <img class="bag-drawer-thumb" src="${bagAttr(item.image || './Categories/kaftan.jpg.jpeg')}"
               alt="" onerror="this.style.visibility='hidden'" />
          <div class="bag-drawer-info">
            <h3 class="bag-drawer-name">${title}</h3>
            ${item.sub ? `<p class="bag-drawer-sub">${bagAttr(item.sub)}</p>` : ''}
            ${item.size ? `<p class="bag-drawer-sub">SIZE ${bagAttr(item.size)}</p>` : ''}
            <div class="bag-drawer-qty" role="group" aria-label="Quantity for ${title}">
              <button type="button" data-bag-dec="${i}" aria-label="Decrease quantity">&minus;</button>
              <span>${Number(item.qty) || 1}</span>
              <button type="button" data-bag-inc="${i}" aria-label="Increase quantity">+</button>
            </div>
          </div>
          <div class="bag-drawer-side">
            <div class="bag-drawer-price">
              <strong>${moneyAed(window.FAEE_API && window.FAEE_API.bag && window.FAEE_API.bag.lineTotal
                ? window.FAEE_API.bag.lineTotal(item)
                : wholeAed(item.price) * Math.max(1, Number(item.qty) || 1))}</strong>
            </div>
            <button type="button" class="bag-drawer-remove" data-bag-remove="${i}"
                    aria-label="Remove ${title}" title="Remove item">
              <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor"
                   stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
                <path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a1.5 1.5 0 0 0 1.5 1.4h7A1.5 1.5 0 0 0 17 19L18 7M9.5 7V5a1.5 1.5 0 0 1 1.5-1.5h2A1.5 1.5 0 0 1 14.5 5v2" />
              </svg>
              <span>REMOVE</span>
            </button>
          </div>
        </article>`;
      bagDrawerList.insertAdjacentHTML('beforeend', line);
    });
  }

  function openBagDrawer(trigger) {
    ensureBagDrawer();
    if (!bagDrawer) return;
    const active = document.activeElement;
    bagReturnFocus = trigger || (active && active !== document.body ? active : null);
    renderBagDrawer();
    bagDrawer.classList.add('is-open');
    bagDrawer.setAttribute('aria-hidden', 'false');
    if (cartBtn) cartBtn.setAttribute('aria-expanded', 'true');
    document.body.style.overflow = 'hidden'; /* lock the page behind the panel */
    window.setTimeout(() => {
      if (!bagDrawer || !bagDrawer.classList.contains('is-open')) return;
      const closeBtn = bagDrawer.querySelector('.bag-drawer-close');
      if (closeBtn) closeBtn.focus({ preventScroll: true });
    }, 80);
  }

  function closeBagDrawer() {
    if (!bagDrawer || !bagDrawer.classList.contains('is-open')) return;
    bagDrawer.classList.remove('is-open');
    bagDrawer.setAttribute('aria-hidden', 'true');
    if (cartBtn) cartBtn.setAttribute('aria-expanded', 'false');
    /* release the scroll lock ONLY when no other modal (checkout /
       detail / FAQ / zoom) is currently holding the page open */
    const otherModal = document.querySelector(
      '.co-modal.is-open, .pd-modal.is-open, .faq-modal.is-open, .pd-zoom.is-open'
    );
    if (!otherModal) document.body.style.overflow = '';
    /* return focus to the opener (Bag trigger / toast action) or, when
       another drawer sits underneath, to that drawer's close control */
    let back = bagReturnFocus && document.contains(bagReturnFocus)
      && !bagReturnFocus.closest('.toast')
      ? bagReturnFocus
      : cartBtn;
    if (otherModal) {
      back = otherModal.querySelector('.pd-close, .co-close, .faq-close, .pd-zoom-close') || back;
    }
    bagReturnFocus = null;
    if (back && typeof back.focus === 'function') {
      try { back.focus({ preventScroll: true }); } catch { /* older browsers */ }
    }
  }

  function toggleBagDrawer() {
    if (bagDrawer && bagDrawer.classList.contains('is-open')) closeBagDrawer();
    else openBagDrawer(cartBtn);
  }

  if (cartBtn) {
    cartBtn.addEventListener('click', () => {
      /* storefront core not loaded → legacy internal-counter behaviour */
      if (!(window.FAEE_API && window.FAEE_API.bag)) {
        const n = bagCountNow();
        if (n === 0) showToast('YOUR BAG IS EMPTY — EXPLORE THE EDIT');
        else window.location.href = 'checkout.html';
        return;
      }
      syncBagBadge();
      toggleBagDrawer();
    });
  }

  /* the badge opens in step with the shared bag on every page load */
  syncBagBadge();
  /* store/link.js can run after this script (index, lookbook) and repaint
     the badge from the shared bag — re-sync the trigger label/count once
     every deferred script has run so they never disagree */
  if (cartBadge) {
    window.addEventListener('load', syncBagBadge);
    window.addEventListener('pageshow', syncBagBadge);
  }

  /* ------------------------------------------------------------
     Wishlist hearts
  ------------------------------------------------------------ */
  document.querySelectorAll('[data-wish]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      btn.classList.toggle('is-active');
      /* The product grid was retired — hearts now live on Best Sellers
         cards (also .product-card for safety on future re-adds). */
      const card = btn.closest('.bs-card') || btn.closest('.product-card');
      const nameEl = card && card.querySelector('.bs-name, .card-name');
      const name = nameEl ? nameEl.textContent.toUpperCase() : 'PIECE';
      showToast(
        btn.classList.contains('is-active')
          ? `${name} SAVED TO WISHLIST`
          : `${name} REMOVED FROM WISHLIST`
      );
    });
  });

  /* ------------------------------------------------------------
     Scroll reveal
  ------------------------------------------------------------ */
  const revealObserver = ('IntersectionObserver' in window)
    ? new IntersectionObserver(
        (entries) => {
          entries.forEach((entry, i) => {
            if (entry.isIntersecting) {
              // Stagger siblings entering together
              entry.target.style.transitionDelay = `${(i % 4) * 90}ms`;
              entry.target.classList.add('is-visible');
              revealObserver.unobserve(entry.target);
            }
          });
        },
        { threshold: 0.12, rootMargin: '0px 0px -40px 0px' }
      )
    : null;

  if (revealObserver) {
    document.querySelectorAll('[data-reveal]').forEach((el) => revealObserver.observe(el));
  } else {
    document.querySelectorAll('[data-reveal]').forEach((el) => el.classList.add('is-visible'));
  }

  /* ------------------------------------------------------------
     Jharokha category carousel — infinite rotation, arrows +
     perpetual continuous auto-motion (never pauses)
  ------------------------------------------------------------ */
  const track = document.getElementById('archTrack');
  const prevBtn = document.querySelector('.arch-prev');
  const nextBtn = document.querySelector('.arch-next');
  const carousel = document.querySelector('.arch-carousel');

  if (track && prevBtn && nextBtn) {
    let animating = false;

    const stepPx = () => {
      const slide = track.firstElementChild;
      if (!slide) return 0;
      const gap = parseFloat(getComputedStyle(track).columnGap) || 28;
      return slide.getBoundingClientRect().width + gap;
    };

    /* GPU-only slide: translate3d promotes the track to its own
       compositor layer — sliding never triggers layout or paint.
       Optimized ease-out-quart curve for frame-drop-free motion. */
    const EASE_GPU = 'transform 0.6s cubic-bezier(0.25, 1, 0.5, 1)';

    const animateTo = (offset) => {
      track.style.transition = EASE_GPU;
      track.style.transform = `translate3d(${offset}px, 0, 0)`;
    };

    const settle = (remap) => {
      // Hygienic latch release: transitionend can be missed (style stomp,
      // `transition: none` interruption), so a watchdog guarantees the
      // `animating` flag always releases — the loop can never freeze.
      const finish = () => {
        if (finish.done) return;
        finish.done = true;
        clearTimeout(finish.watchdog);
        track.removeEventListener('transitionend', finish);
        track.style.transition = 'none';
        remap();
        track.style.transform = 'translate3d(0, 0, 0)';
        requestAnimationFrame(() => { void track.offsetWidth; animating = false; updateActive(); });
      };
      finish.done = false;
      finish.watchdog = setTimeout(finish, 750); // > the 600ms slide transition
      track.addEventListener('transitionend', finish, { once: true });
    };

    /* Center-focus: whichever arch sits nearest the exact horizontal
       center of the viewport pops forward (scale 1.12, z 10); the
       others recede (scale 0.92, opacity .8). */
    const updateActive = () => {
      const vp = document.querySelector('.arch-viewport');
      if (!vp) return;
      const vr = vp.getBoundingClientRect();
      const center = vr.left + vr.width / 2;
      let best = null, bestDist = Infinity;
      document.querySelectorAll('.arch-card').forEach((cardEl) => {
        const r = cardEl.getBoundingClientRect();
        const dist = Math.abs((r.left + r.width / 2) - center);
        if (dist < bestDist) { bestDist = dist; best = cardEl; }
      });
      document.querySelectorAll('.arch-card').forEach((cardEl) => {
        cardEl.classList.toggle('is-active', cardEl === best);
      });
    };
    window.__updateArchActive = updateActive;
    updateActive();

    const goNext = () => {
      if (animating) return;
      animating = true;
      animateTo(-stepPx());
      settle(() => { if (track.firstElementChild) track.appendChild(track.firstElementChild); });
    };

    const goPrev = () => {
      if (animating) return;
      animating = true;
      // Position the incoming card while rotating last -> first (GPU 3d)
      track.style.transition = 'none';
      track.insertBefore(track.lastElementChild, track.firstElementChild);
      track.style.transform = `translate3d(${-stepPx()}px, 0, 0)`;
      requestAnimationFrame(() => animateTo(0));
      settle(() => {});
    };

    nextBtn.addEventListener('click', goNext);
    prevBtn.addEventListener('click', goPrev);

    /* Perpetual motion: auto-advances every 3.5s, NEVER pausing —
       no hover, scroll, focus or visibility handlers touch the loop. */
    let timer = null;
    const start = () => {
      if (timer) return;
      timer = setInterval(() => { if (!animating) goNext(); }, 3500);
    };
    /* rAF-throttled resize: batches the geometry read into one frame
       instead of running per resize event (prevents layout thrash). */
    let resizeRAF = 0;
    window.addEventListener('resize', () => {
      if (resizeRAF) return;
      resizeRAF = requestAnimationFrame(() => {
        resizeRAF = 0;
        updateActive();
      });
    }, { passive: true });
    start();
  }

  /* ------------------------------------------------------------
     BEST SELLERS — strictly-4 horizontal auto-loop with paired
     category sets (A,A,B,B), plus luxury pill-tab filtering.
     Motion: GPU translate3d only, no hover/scroll/visibility
     handlers — the loop never pauses. Filtered sets re-loop from
     a clean transform with zero drift.
  ------------------------------------------------------------ */
  /* ============================================================
     BEST SELLERS — "One Of The Most Loved Picks" rail, REAL edit
     The two pill tabs (BEST SELLERS / NEW ARRIVALS) each resolve a
     strict 4-card set straight from the real catalogue. Every
     card's detail payload (SKU, material, sizes, features, desc)
     resolves from PRODUCT_SET by name in initBsRailData() — no
     editorial shadow data, the catalogue stays the one truth.
     Face = media + clean name + price (+flag) only: SKU suppressed.
     ============================================================ */
  function initBsRailData() {
    bsCards.forEach((card) => {
      const name = card.querySelector('.bs-name')?.textContent.trim() || '';
      const p = PRODUCT_SET.find((x) => x.name === name);
      if (!p) return; /* a non-catalogue name never renders tray/payload */

      const flagEl = card.querySelector('.bs-flag');
      if (flagEl) {
        card.dataset.flag = flagEl.textContent.trim().toUpperCase();
        flagEl.remove();
      }
      card.querySelector('.bs-cat')?.remove();
      card.querySelector('.wishlist-btn')?.remove();

      /* full detail payload — same attribute set the pl-grid
         renderer writes, so the shared detail view just works */
      card.dataset.sub = p.sub;
      card.dataset.name = name;
      card.dataset.title = p.displayTitle || p.name;
      card.dataset.price = String(p.price);
      card.dataset.sku = p.sku || '';
      card.dataset.sizes = (p.sizes || []).join(' ');
      card.dataset.desc = p.desc || '';
      card.dataset.fabric = p.fabric || '';
      card.dataset.fabricLabel = p.fabricLabel || 'Material';
      card.dataset.sizeLabel = p.sizeLabel || 'Free Size';
      card.dataset.length = p.length || '';
      card.dataset.sleeves = p.sleeves || '';
      card.dataset.dimensions = p.dimensions || '';
      card.dataset.features = p.features || '';

      /* dual action tray on the burgundy body box */
      const body = card.querySelector('.bs-body');
      if (body && !body.querySelector('.pl-actions')) {
        body.insertAdjacentHTML('beforeend',
          `<div class="pl-actions">
             <button class="pl-cart" type="button" data-name="${escAttr(name)}">ADD TO CART</button>
             <button class="pl-buy" type="button" data-name="${escAttr(name)}" data-price="${p.price}">BUY NOW</button>
           </div>`);
      }
    });
  }

  const bsCards = Array.from(document.querySelectorAll('.bs-card'));
  const bsTrack = document.getElementById('bsTrack');
  const bsSection = document.querySelector('.bs-section');

  /* ---- Scroll-triggered gallery lighting ----
     Initial state: the wall sits dim under the veil. The moment the
     section enters the viewport, one IntersectionObserver fires the
     smooth "light-on": veil fades out, spotlight blooms, and the
     poster row steps in with a staggered entrance (opacity/transform
     on the compositor only, once — never re-animated on re-scroll). */
  if (bsSection) {
    if ('IntersectionObserver' in window) {
      const bsLights = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (!entry.isIntersecting) return;
            bsSection.classList.add('is-lit');
            let litCount = 0;
            bsCards.forEach((card) => {
              if (card.classList.contains('is-filtered')) return;
              card.style.animationDelay = `${litCount++ * 90}ms`;
              card.classList.add('is-pop');
            });
            bsLights.disconnect();
          });
        },
        { threshold: 0.22 }
      );
      bsLights.observe(bsSection);
    } else {
      bsSection.classList.add('is-lit'); /* graceful no-IO fallback */
    }
  }

  /* Size data retired permanently — no size lists, pills or labels
     render on any grid card; the detail drawer holds its own specs. */

  let bsResetRail = null;

  if (bsCards.length && bsTrack) {
    try {
    /* the rail's payload resolution runs later in initBsRailData()
       once PRODUCT_SET is live — the loop + tabs live directly here */

    /* ---- Continuous paired auto-loop: steps one full 4-card set ----
       Card order in markup is 2-per-category, so a 4-card step always
       presents [Cat A ×2 | Cat B ×2] and hands off to the next pair. */
    const STEP = 4;
    const EASE_GPU = 'transform 0.7s cubic-bezier(0.25, 1, 0.5, 1)';
    let bsAnimating = false;
    let bsSettleGen = 0;

    const bsFirstVisible = () =>
      bsTrack.querySelector('.bs-card:not(.is-filtered)') || bsTrack.firstElementChild;

    const bsStepPx = () => {
      const slide = bsFirstVisible();
      if (!slide) return 0;
      const gap = parseFloat(getComputedStyle(bsTrack).columnGap) || 24;
      return slide.getBoundingClientRect().width + gap;
    };

    const bsAnimateTo = (offset) => {
      bsTrack.style.transition = EASE_GPU;
      bsTrack.style.transform = `translate3d(${offset}px, 0, 0)`;
    };

    /* Watchdog latch release — transitionend can be missed, so the
       loop flag can never freeze (mirrors the arch carousel). */
    const bsSettle = (remap) => {
      const gen = bsSettleGen;
      const finish = () => {
        if (finish.done || gen !== bsSettleGen) return;
        finish.done = true;
        clearTimeout(finish.watchdog);
        bsTrack.removeEventListener('transitionend', finish);
        bsTrack.style.transition = 'none';
        remap();
        bsTrack.style.transform = 'translate3d(0, 0, 0)';
        requestAnimationFrame(() => { void bsTrack.offsetWidth; bsAnimating = false; });
      };
      finish.done = false;
      finish.watchdog = setTimeout(finish, 950); // > the 700ms slide
      bsTrack.addEventListener('transitionend', finish, { once: true });
    };

    /* Mobile (<=767px) renders Best Sellers as a static 2-column grid,
       so the transform rail, auto-loop and DOM rotation stay switched off. */
    const bsMobileMQ = window.matchMedia ? window.matchMedia('(max-width: 767px)') : null;
    const bsIsMobile = () => !!(bsMobileMQ && bsMobileMQ.matches);

    /* Zero pauses: interval fires regardless of hover/scroll/focus */
    let bsTimer = null;
    const bsStart = () => {
      if (bsTimer || bsIsMobile()) return;
      bsTimer = setInterval(bsGoNext, 3800);
    };

    /* ---- SLIDE NAVIGATION · 4 structured slides, seamless wrap ----
       Markup order is strictly 2-per-category, so every STEP-4 window
       presents its exact [A x2 | B x2] pairing:
         S1 Kaftan x2 + Cordset x2        S2 Maternity x2 + Nightwear x2
         S3 Accessories x2 + Hijab x2     S4 Prayer Wear x2 + Kids x2
       After S4 the rotation wraps cleanly to S1 from its first card
       — the track simply keeps cycling. */
    let bsSlide = 0; /* current slide index (0-3) */
    const bsDots = Array.from(document.querySelectorAll('.bs-dot'));

    const bsPaintDots = () => {
      bsDots.forEach((d, i) => {
        d.classList.toggle('is-active', i === bsSlide);
        d.setAttribute('aria-selected', i === bsSlide ? 'true' : 'false');
      });
    };

    const bsRotateFirstSetToEnd = () => {
      for (let i = 0; i < STEP && bsTrack.firstElementChild; i++) {
        bsTrack.appendChild(bsTrack.firstElementChild);
      }
    };
    const bsRotateLastSetToStart = () => {
      for (let i = 0; i < STEP && bsTrack.lastElementChild; i++) {
        bsTrack.insertBefore(bsTrack.lastElementChild, bsTrack.firstElementChild);
      }
    };

    /* AUTO — one full 4-card set per 3.8s tick, S1→S2→S3→S4→S1… */
    const bsGoNext = () => {
      if (bsIsMobile() || bsAnimating || !bsFirstVisible()) return;
      const step = bsStepPx();
      if (!step) return;
      bsAnimating = true;
      bsAnimateTo(-(STEP * step));
      bsSettle(() => {
        bsRotateFirstSetToEnd();
        bsSlide = (bsSlide + 1) % 4;
        bsPaintDots();
      });
    };

    /* MANUAL — previous: the trailing set is pre-staged in front
       un-animated, then the row slides right into the previous slide
       (the exact reverse geometry of bsGoNext) */
    const bsGoPrev = () => {
      if (bsIsMobile() || bsAnimating || !bsFirstVisible()) return;
      const step = bsStepPx();
      if (!step) return;
      bsAnimating = true;
      bsTrack.style.transition = 'none';
      bsRotateLastSetToStart();
      void bsTrack.offsetWidth;
      bsTrack.style.transform = `translate3d(${-(STEP * step)}px, 0, 0)`;
      void bsTrack.offsetWidth;
      bsAnimateTo(0);
      bsSettle(() => {
        bsSlide = (bsSlide + 3) % 4;
        bsPaintDots();
      });
    };

    /* MANUAL — dot jump: rotate forward (DOM-only, instant) to the
       target slide, never animating through intermediate sets */
    const bsJump = (target) => {
      if (bsIsMobile()) return;
      target = ((Number(target) || 0) % 4 + 4) % 4;
      if (target === bsSlide || bsAnimating) return;
      bsTrack.style.transition = 'none';
      bsTrack.style.transform = 'translate3d(0, 0, 0)';
      bsAnimating = false;
      let steps = (target - bsSlide + 4) % 4;
      while (steps--) bsRotateFirstSetToEnd();
      bsSlide = target;
      bsPaintDots();
    };

    bsStart();

    /* Breakpoint handoff: entering mobile clears the timer/transform and
       resets the rail; returning to desktop resumes the auto-loop. */
    const bsSyncMobile = () => {
      if (!bsIsMobile()) { bsStart(); return; }
      bsSettleGen += 1;
      bsAnimating = false;
      if (bsTimer) { clearInterval(bsTimer); bsTimer = null; }
      bsTrack.style.transition = 'none';
      bsTrack.style.transform = 'translate3d(0, 0, 0)';
    };
    if (bsMobileMQ) {
      if (bsMobileMQ.addEventListener) bsMobileMQ.addEventListener('change', bsSyncMobile);
      else if (bsMobileMQ.addListener) bsMobileMQ.addListener(bsSyncMobile);
    }

    /* Reset hook used after the rail is rebuilt from live catalog data */
    bsResetRail = () => {
      bsSettleGen += 1;
      bsAnimating = false;
      bsSlide = 0;
      if (bsTimer) { clearInterval(bsTimer); bsTimer = null; }
      bsTrack.style.transition = 'none';
      bsTrack.style.transform = 'translate3d(0, 0, 0)';
      bsPaintDots();
      bsStart();
    };

    document.querySelector('[data-bs-prev]')?.addEventListener('click', bsGoPrev);
    document.querySelector('[data-bs-next]')?.addEventListener('click', bsGoNext);
    bsDots.forEach((d) => d.addEventListener('click', () => bsJump(d.dataset.slide)));
    bsPaintDots();
    } catch (err) {
      console.error('FAEE: best-sellers rail failed to initialise', err);
    }
  }

  /* ------------------------------------------------------------
     HOME & MATERNITY EDIT — 60fps canvas sequence player.
     240 original 1280×720 frames (0001.jpg … 0240.jpg) are
     preloaded and painted at 24fps against the display refresh
     clock, looping seamlessly. The canvas backing store is sized
     to the physical pixels of the on-screen cover box at
     min(devicePixelRatio, 2) so frames stay pin-sharp on HiDPI
     displays. Decoding only runs while the showcase is on screen
     and the tab is visible.
  ------------------------------------------------------------ */
  const campaignFrame = document.querySelector('.campaign-frame');
  const campaignCanvas = document.getElementById('campaignCanvas');
  if (campaignFrame && campaignCanvas && campaignCanvas.getContext) {
    try {
      const campaignMedia = campaignFrame.querySelector('.campaign-media');
      const ctx = campaignCanvas.getContext('2d', { alpha: false });
      const nativeW = campaignCanvas.width || 1280;
      const nativeH = campaignCanvas.height || 720;
      const frameBase = campaignCanvas.dataset.frameBase || './assets/frames/Herovideo/';
      const frameCount = Math.max(1, parseInt(campaignCanvas.dataset.frameCount, 10) || 240);
      const frameRate = Math.max(1, parseFloat(campaignCanvas.dataset.frameRate) || 24);
      const framePath = (i) => frameBase + String(i + 1).padStart(4, '0') + '.jpg';
      const frames = new Array(frameCount);
      const loopMs = (frameCount / frameRate) * 1000;

      let settled = 0;
      let loaded = 0;
      let ready = false;
      let elapsed = 0;
      let lastTs = 0;
      let rafId = 0;
      let resizeRaf = 0;
      let running = false;
      let inView = false;
      let lastDrawn = -1;
      let currentTarget = 0;

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';

      const nearestFrame = (target) => {
        for (let step = 0; step < frameCount; step++) {
          const idx = (target - step + frameCount) % frameCount;
          if (frames[idx]) return idx;
        }
        return -1;
      };

      const paint = (target) => {
        currentTarget = target;
        const idx = nearestFrame(target);
        if (idx < 0 || idx === lastDrawn) return;
        try {
          ctx.drawImage(frames[idx], 0, 0, campaignCanvas.width, campaignCanvas.height);
          lastDrawn = idx;
          campaignCanvas.classList.add('is-playing');
          /* Warm the decoder for the next couple of frames */
          for (let k = 1; k <= 2; k++) {
            const ahead = frames[(idx + k) % frameCount];
            if (ahead && typeof ahead.decode === 'function') ahead.decode().catch(() => {});
          }
        } catch (err) {
          console.warn('FAEE: showcase frame draw skipped', err);
        }
      };

      /* Match the bitmap to the physical pixels the cover box actually
         occupies while keeping the frames' 16:9 ratio (so CSS
         object-fit: cover crops instead of stretching). */
      const syncCanvasResolution = () => {
        const box = (campaignMedia || campaignCanvas).getBoundingClientRect();
        const cssW = box.width || nativeW;
        const cssH = box.height || nativeH;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const coverScale = Math.max(cssW / nativeW, cssH / nativeH);
        const targetW = Math.max(1, Math.ceil(nativeW * coverScale * dpr));
        const targetH = Math.max(1, Math.ceil(nativeH * coverScale * dpr));
        if (campaignCanvas.width === targetW && campaignCanvas.height === targetH) {
          return;
        }
        campaignCanvas.width = targetW;
        campaignCanvas.height = targetH;
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        lastDrawn = -1;
        if (ready) paint(currentTarget);
      };

      const scheduleResize = () => {
        if (resizeRaf) return;
        resizeRaf = requestAnimationFrame(() => {
          resizeRaf = 0;
          syncCanvasResolution();
        });
      };

      const tick = (ts) => {
        if (!running) return;
        if (!lastTs) lastTs = ts;
        const delta = Math.min(ts - lastTs, 120); /* clamp tab-switch jumps */
        lastTs = ts;
        elapsed = (elapsed + delta) % loopMs;
        const target = Math.floor((elapsed / 1000) * frameRate) % frameCount;
        paint(target);
        rafId = requestAnimationFrame(tick);
      };

      const startPlayback = () => {
        if (!ready || running || !inView || document.hidden) return;
        running = true;
        lastTs = 0;
        paint(Math.floor((elapsed / 1000) * frameRate) % frameCount);
        rafId = requestAnimationFrame(tick);
      };

      const stopPlayback = () => {
        running = false;
        if (rafId) cancelAnimationFrame(rafId);
        rafId = 0;
      };

      const setInView = (visible) => {
        inView = visible;
        if (inView) startPlayback();
        else stopPlayback();
      };

      /* Size the backing store before the first frame is decoded, then
         keep it in sync with layout, orientation and DPR changes. */
      syncCanvasResolution();
      if ('ResizeObserver' in window) {
        new ResizeObserver(scheduleResize).observe(campaignMedia || campaignCanvas);
      }
      window.addEventListener('resize', scheduleResize, { passive: true });
      window.addEventListener('orientationchange', scheduleResize, { passive: true });
      const watchDpr = () => {
        if (!window.matchMedia) return;
        const mq = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
        const onChange = () => {
          scheduleResize();
          watchDpr();
        };
        if (typeof mq.addEventListener === 'function') {
          mq.addEventListener('change', onChange, { once: true });
        } else if (typeof mq.addListener === 'function') {
          mq.addListener(onChange);
        }
      };
      watchDpr();

      /* --- preload the sequence (8 requests at a time) before rolling --- */
      let cursor = 0;
      const CONCURRENCY = 8;
      const pump = () => {
        while (cursor < frameCount && cursor - settled < CONCURRENCY) {
          const index = cursor++;
          const img = new Image();
          img.decoding = 'async';
          const finish = () => {
            settled++;
            if (frames[index]) loaded++;
            if (settled === frameCount) {
              ready = loaded > 0;
              if (!ready) return;
              paint(0);
              startPlayback();
            } else {
              pump();
            }
          };
          img.onload = () => { frames[index] = img; finish(); };
          img.onerror = finish;
          img.src = framePath(index);
        }
      };
      pump();

      if ('IntersectionObserver' in window) {
        const campaignIO = new IntersectionObserver((entries) => {
          entries.forEach((entry) => setInView(entry.isIntersecting));
        }, { threshold: 0.15 });
        campaignIO.observe(campaignFrame);
      } else {
        setInView(true);
      }

      document.addEventListener('visibilitychange', () => {
        if (!document.hidden && inView) startPlayback();
        else stopPlayback();
      });
    } catch (err) {
      console.error('FAEE: home & maternity showcase sequence failed to initialise', err);
    }
  }

  /* ------------------------------------------------------------
     "OUR COLLECTIONS" MARQUEE — dynamic scroll wrapper guarantee
     The duplicated 8-card set ships in the HTML; this guarded
     fallback re-clones it at runtime if only one set is present,
     so the translateX(-50%) keyframe loop is always seamless.
   ------------------------------------------------------------ */
  const marqueeTrack = document.querySelector('.marquee-track');
  if (marqueeTrack && marqueeTrack.children.length < 2) {
    const clone = marqueeTrack.children[0].cloneNode(true);
    clone.setAttribute('aria-hidden', 'true');
    clone.querySelectorAll('a').forEach((a) => a.setAttribute('tabindex', '-1'));
    marqueeTrack.appendChild(clone);
  }


  /* ============================================================
     DYNASTY SHOWCASE — 8-CATEGORY AUTO-LOOPING SLIDESHOW
     (Collections page only · rendered from config below)
     Strictly below the marquee, above the product filter grid.
     ============================================================ */
  const DYN_CATEGORIES = [
    {
      key: 'kaftan', title: 'Kaftan', crumb: 'KAFTAN',
      subtitle: 'Grace in every drape.',
      desc: 'Experience the beauty of flowy elegance with our exquisite Kaftan collection.',
      cta: 'EXPLORE KAFTAN', alt: 'Luxury kaftan model in flowing drapes',
      imgs: ['./assets/hero/kaftanhero.jpg', './Categories/kaftan.jpg.jpeg'],
      subs: [
        { name: 'Kaftan Tops',    imgs: ['./assets/hero/kaftantopshero.jpg.jpeg'] },
        { name: 'Kaftan Cordset', imgs: ['./assets/hero/kaftancordsethero.jpg.jpeg'] },
        { name: 'Maternity Kaftan', imgs: ['./assets/hero/maternityhero1.jpg'] },
        { name: 'Kaftan Shirt',   imgs: ['./assets/hero/kaftanshirthero.jpg.jpeg'] }
      ]
    },
    {
      key: 'maternity', title: 'Maternity Collections', crumb: 'MATERNITY',
      subtitle: 'Comfort meets elegance.',
      desc: 'Thoughtfully designed for grace during motherhood.',
      cta: 'EXPLORE MATERNITY', alt: 'Expecting mother in an elegant flowing gown',
      imgs: ['./assets/hero/maternityhero1.jpg'],
      subs: [
        { name: 'Maternity Anarkali',    imgs: ['./assets/hero/maternityhero1.jpg'] },
        { name: 'Maxi Dress',           imgs: ['./assets/hero/maxidresshero.jpg.jpeg'] },
        { name: 'Aura Cross Cut Cordset', imgs: ['./assets/hero/auracordsethero.jpg.jpeg'] },
        { name: 'Zipless Feeding Gown', imgs: ['./assets/hero/ziplessfeedinggownhero.jpg.jpeg'] }
      ]
    },
    {
      key: 'cordsets', title: 'Cordsets', crumb: 'CORDSETS',
      subtitle: 'Effortless style, unmatched comfort.',
      desc: 'Discover modern chic and versatile cordsets tailored for every occasion.',
      cta: 'EXPLORE CORDSETS', alt: 'Luxury cordset model in tailored two-piece styling',
      imgs: ['./Collections/cordsethero.jpg', './Categories/cordset.jpg.jpeg'],
      subs: [
        { name: 'Premium Short Cordset', imgs: ['./assets/hero/premiumshortcordsethero.jpg.jpeg'] },
        { name: 'Premium Long Cordset', imgs: ['./assets/hero/premiumlongcordsethero.jpg.jpeg'] }
      ]
    },
    {
      key: 'nightwear', title: 'Nightwear', crumb: 'NIGHTWEAR',
      subtitle: 'Sleep in luxury.',
      desc: 'Unwind in ultra-soft fabrics and dreamy silhouettes.',
      cta: 'EXPLORE NIGHTWEAR', alt: 'Luxurious bedtime styling in soft fabrics',
      imgs: ['./Collections/nightwearhero.jpg', './Categories/nightwear.jpg'],
      subs: [
        { name: 'Pyjama Set', imgs: ['./assets/hero/pyjamasethero.jpg', './Products/Nightwear/nightdress (1).jpeg', './Categories/nightwear.jpg'] },
        { name: 'Night Gowns', imgs: ['./assets/hero/nightgownhero.jpg', './Categories/nightwear.jpg'] }
        /* Payjams / Nighty / Robes subs retired with their placeholder
           listings — Nightwear now carries Pyjama Set + Night Gowns. */
      ]
    },
    {
      key: 'hijabs', title: 'Hijabs', crumb: 'HIJABS',
      subtitle: 'Elegance in modesty.',
      desc: 'Premium drapes crafted for timeless sophistication.',
      cta: 'EXPLORE HIJABS', alt: 'Silk hijabs styled with refined warmth',
      imgs: ['./Collections/hijabshero.jpg', './Categories/hijabs.jpg'],
      subs: [
        { name: 'Jersey Hijabs',   imgs: ['./assets/hero/jerseyhijabhero.jpg', './Categories/hijabs.jpg'] },
        { name: 'Chiffon Hijabs',  imgs: ['./assets/hero/chiffonhijabhero.jpg', './Categories/hijabs.jpg'] },
        /* All four Hijab arch-card images resolve from dedicated slots in
           ./assets/hero/ · overwrite a file to swap its card. */
        { name: 'Shimmer Hijab',   imgs: ['./assets/hero/shimmerhijabhero.jpg', './Products/Hijabs/Jersey Hijabs/hijab (1).jpeg', './Categories/hijabs.jpg'] },
        { name: 'Printed Hijab',   imgs: ['./assets/hero/printedhijabhero.jpg', './Products/Hijabs/Chiffon Hijabs/chiffonhijabs (1).jpeg', './Categories/hijabs.jpg'] }
      ]
    },
    {
      key: 'prayerwear', title: 'Prayer Wear', crumb: 'PRAYER WEAR',
      subtitle: 'Graceful devotion.',
      desc: 'Serene and comfortable attire designed for your sacred moments.',
      cta: 'EXPLORE PRAYER WEAR', alt: 'Serene prayer abaya in soft drapes',
      imgs: ['./Collections/prayerdresshero.jpg', './Categories/prayerwear.jpg'],
      subs: [
        { name: 'Adult Prayer Dress', imgs: ['./assets/hero/adultprayerdresshero.jpg.jpeg'] },
        { name: 'Kids Prayer Wear', imgs: ['./assets/hero/kidsprayerdresshero.jpg.jpeg'] }
      ]
    },
    {
      key: 'accessories', title: 'Accessories', crumb: 'ACCESSORIES',
      subtitle: 'The finishing touch.',
      desc: 'Elevate your everyday ensemble with delicate luxury details.',
      cta: 'EXPLORE ACCESSORIES', alt: 'Curated luxury accessories flat lay',
      imgs: ['./Categories/accessories.jpg.jpeg', './Categories/accessories.jpg.jpeg'],
      subs: [
        { name: 'Sleeve Covers',      imgs: ['./assets/hero/sleevecovershero.jpg.jpeg'] },
        { name: 'Other Accessories',  imgs: ['./assets/hero/otheraccessorieshero.jpg.jpeg'] }
      ]
    },
    {
      key: 'kids', title: 'Kids Collections', crumb: 'KIDS',
      subtitle: 'Little royalty.',
      desc: 'Adorable traditional and modern wear for your little ones.',
      cta: 'EXPLORE KIDS', alt: 'Children in elegant traditional and modern wear',
      imgs: ['./Collections/kidshero.jpg', './Categories/kids.jpg.jpeg'],
      subs: [
        { name: 'Pattupaavada', imgs: ['./assets/hero/pattupavaadahero.jpg.jpeg'] },
        { name: 'Frocks',       imgs: ['./assets/hero/frockhero.jpg.jpeg'] }
        /* 'Kids Sets' retired — its only piece (Petit Prince Set) was
           a mock listing; the sub had nothing real to stock. */
      ]
    }
  ];

  /* sub-name → breadcrumb category map (drives crumbs + grid filter) */
  const DYN_SUB_TO_CAT = {};
  DYN_CATEGORIES.forEach((cat) => {
    cat.subs.forEach((sub) => { DYN_SUB_TO_CAT[sub.name] = cat.crumb; });
  });

  /* ============================================================
     CATEGORY & SUB-CATEGORY INTERACTION LOGIC — Collections page
     ONE coordinator: every category surface (Our Collections
     marquee cards, dynasty arch-cards, sub-category chip bar,
     deep-link ?cat= param) funnels its click into a single writer
     (setSubFilter), so the active state, grid, breadcrumbs and
     sub-bar are always painted from one truth. Filtering is instant.
     ============================================================ */
  const DYN_CAT_BY_CRUMB = {};
  DYN_CATEGORIES.forEach((cat) => { DYN_CAT_BY_CRUMB[cat.crumb] = cat; });

  /* own-key guard — URL input must never resolve Object prototype names */
  const dynHasOwn = (map, key) => Object.prototype.hasOwnProperty.call(map, key);

  /* unresolved ?cat= / ?sub= deep link retried once custom categories arrive */
  let pendingCustomDeepLink = null;

  /* ============================================================
     URL FILTER NORMALISATION
     Deep links may arrive as a crumb (?cat=KAFTAN), a category
     key (kaftan), a display title (Kids Collections), a sub name
     (Kaftan%20Tops) or a slug form (prayer-wear). Every token is
     folded to the canonical value the filter engine understands:
     a category crumb or an exact sub-category name.
     ============================================================ */
  function dynDecodeFilterToken(value) {
    let raw = String(value == null ? '' : value).trim();
    if (!raw) return '';
    for (let pass = 0; pass < 2; pass++) {
      if (!/%[0-9a-f]{2}/i.test(raw)) break;
      try {
        const decoded = decodeURIComponent(raw);
        if (!decoded || decoded === raw) break;
        raw = decoded;
      } catch { break; }
    }
    return raw.replace(/\+/g, ' ').trim();
  }

  function dynFilterSlug(value) {
    return dynDecodeFilterToken(value)
      .toLowerCase()
      .replace(/['\u2019`]/g, '')
      .replace(/&/g, ' and ')
      .replace(/[_/\s-]+/g, ' ')
      .replace(/[^a-z0-9]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /* plural/singular tolerant token canonicaliser — "Nighties"/"Nighty",
     "Dresses"/"Dress", "Tops"/"Top", "Hijabs"/"Hijab" all fold to the
     same comparison token without touching display names. */
  function dynCanonicalToken(token) {
    const t = String(token || '');
    if (t.length > 4 && /ies$/.test(t)) return t.slice(0, -3) + 'y';
    if (t.length > 4 && /(?:ches|shes|sses|xes|zes)$/.test(t)) return t.slice(0, -2);
    if (t.length > 3 && /s$/.test(t) && !/(?:ss|us|is)$/.test(t)) return t.slice(0, -1);
    return t;
  }

  function dynFilterSignature(value, opts = {}) {
    const slug = dynFilterSlug(value);
    if (!slug) return '';
    let tokens = slug.split(' ').map(dynCanonicalToken);
    if (opts.dropAnd) tokens = tokens.filter((token) => token !== 'and');
    return tokens.join(' ');
  }

  function dynFilterTokenMatches(a, b) {
    const sigA = dynFilterSignature(a);
    const sigB = dynFilterSignature(b);
    if (!sigA || !sigB) return false;
    return [
      [sigA, sigB],
      [dynFilterSignature(a, { dropAnd: true }), dynFilterSignature(b, { dropAnd: true })],
      [sigA.replace(/ /g, ''), sigB.replace(/ /g, '')],
    ].some(([left, right]) => left && left === right);
  }

  function dynAllProductsSafe() {
    try { return Array.isArray(PRODUCT_SET) ? PRODUCT_SET : []; } catch { return []; }
  }

  /* folder-name aliases → canonical sub name, sourced from the explicit
     folder map and every product's real ./Products/... asset path. */
  function dynFolderAliasMap() {
    const map = {};
    const add = (crumb, alias, sub) => {
      if (!crumb || !alias || !sub) return;
      if (!map[crumb]) map[crumb] = {};
      map[crumb][alias] = sub;
    };
    try {
      Object.keys(SUBCATEGORY_BY_FOLDER).forEach((crumb) => {
        const entries = SUBCATEGORY_BY_FOLDER[crumb] || {};
        Object.keys(entries).forEach((folder) => add(crumb, folder, entries[folder]));
      });
    } catch { /* path map hydrates from live product rows below */ }
    dynAllProductsSafe().forEach((product) => {
      if (!product) return;
      const imgs = Array.isArray(product.imgs) ? product.imgs : [];
      imgs.forEach((img) => {
        const path = typeof decodeAssetPath === 'function' ? decodeAssetPath(img) : '';
        if (!path) return;
        const segments = path.split('/').map((part) => part.trim()).filter(Boolean);
        const rootIdx = segments.findIndex((part) => part.toLowerCase() === 'products');
        if (rootIdx < 0 || rootIdx >= segments.length - 2) return;
        const folders = segments.slice(rootIdx + 1, -1);
        if (!folders.length) return;
        const folderSlug = String(folders[0]).toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '');
        const crumb = CATEGORY_FOLDER_TO_CRUMB[folderSlug];
        if (!crumb || !folders[1] || !product.sub) return;
        const subFolder = String(folders[1]).toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '');
        add(crumb, subFolder, product.sub);
      });
    });
    return map;
  }

  const CATEGORY_TEXT_ALIASES = {
    KAFTAN: ['Kaftan', 'Kaftans', 'Kaftan Collection', 'Kaftan Collections'],
    MATERNITY: ['Maternity', 'Maternity Collection', 'Maternity Collections', 'Maternity Wear'],
    CORDSETS: ['Cordset', 'Cordsets', 'Cord Set', 'Cord Sets', 'Co-ord Set', 'Co-ord Sets', 'Co Ord Set', 'Co Ord Sets', 'Cordset Collection', 'Cordsets Collection'],
    NIGHTWEAR: ['Nightwear', 'Night Wears', 'Nightwear Collection', 'Nightwear Collections'],
    HIJABS: ['Hijab', 'Hijabs', 'Hijab Collection', 'Hijabs Collection', 'Hijab Collections'],
    'PRAYER WEAR': ['Prayer Wear', 'Prayer Wears', 'Prayer Wear Collection', 'Prayer Wear Collections'],
    ACCESSORIES: ['Accessory', 'Accessories', 'Accessories Collection'],
    KIDS: ['Kid', 'Kids', 'Kids Collection', 'Kids Collections', 'Kids Wear'],
  };
  const SUBCATEGORY_TEXT_ALIASES = {
    'Pattupaavada': ['Pattupavada', 'Pattu Pavada', 'Pattu Pavadam', 'Pattu Pavadai'],
    'Aura Cross Cut Cordset': ['Aura Cut Cordset', 'Aura Cut Co-ord Set', 'Aura Cross Cut Co-ord Set', 'Aura Cordset', 'Aura Cut Cord Set'],
    'Zipless Feeding Gown': ['Zipless Maternity Gown', 'Zipless Gown', 'Zipless Maternity Nighty'],
    'Kaftan Shirt': ['Kaftan Shirts'],
    'Kaftan Tops': ['Kaftan Top'],
    'Maternity Kaftan': ['Kaftan Nighties', 'Kaftan Nighty', 'Kaftan Nightie'],
    'Maternity Anarkali': ['Anarkali Nighties', 'Anarkali Nighty', 'Anarkali Nightie'],
    'Premium Short Cordset': ['Premium Cordset', 'Premium Cordsets', 'Premium Cord Set', 'Premium Cord Sets', 'Short Cordset'],
    'Premium Long Cordset': ['Long Sleeve Cordset', 'Long Sleeve Cordsets', 'Long Sleeve Cord Set', 'Long Sleeve Cord Sets'],
    'Maxi Dress': ['Maxi Dresses'],
    'Pyjama Set': ['Ribbed Nightwear Sets', 'Ribbed Nightwear Set', 'Ribbed Nightwear', 'Pyjama Sets'],
    'Night Gowns': ['Night Gown', 'Nightgown', 'Nightgowns'],
    'Jersey Hijabs': ['Jersey Hijab'],
    'Chiffon Hijabs': ['Chiffon Hijab'],
    'Shimmer Hijab': ['Shimmer Hijabs'],
    'Printed Hijab': ['Printed Hijabs'],
    'Adult Prayer Dress': ["Women's Prayer Dresses", "Women's Prayer Dress", 'Womens Prayer Dress', 'Womens Prayer Dresses', 'Women Prayer Dress', 'Women Prayer Dresses', 'Adult Prayer Dresses'],
    'Kids Prayer Wear': ['Kids Prayer Dress', 'Kids Prayer Dresses', 'Kid Prayer Wear'],
    'Sleeve Covers': ['Sleeve Cover'],
    'Other Accessories': ['Other Accessory'],
    'Frocks': ['Frock'],
  };

  function dynCategoryAliases(cat) {
    if (!cat) return [];
    const aliases = [cat.crumb, cat.key, cat.title, ...(CATEGORY_TEXT_ALIASES[cat.crumb] || [])];
    const stripped = String(cat.title || '').replace(/\s+collections?\b/i, '').trim();
    if (stripped) aliases.push(stripped);
    try {
      Object.keys(CATEGORY_FOLDER_TO_CRUMB).forEach((folder) => {
        if (CATEGORY_FOLDER_TO_CRUMB[folder] === cat.crumb) aliases.push(folder);
      });
    } catch { /* no folder aliases */ }
    return aliases.filter(Boolean);
  }

  function dynCanonicalSubLabel(value) {
    const raw = String(value == null ? '' : value).trim();
    if (!raw) return '';
    const lower = raw.toLowerCase();
    const keys = Object.keys(SUBCATEGORY_TEXT_ALIASES);
    for (const canonical of keys) {
      if (canonical.toLowerCase() === lower) return canonical;
      const aliases = SUBCATEGORY_TEXT_ALIASES[canonical] || [];
      if (aliases.some((alias) => String(alias).toLowerCase() === lower)) return canonical;
    }
    return raw;
  }

  function dynSubAliases(crumb, subName) {
    const aliases = [subName, ...(SUBCATEGORY_TEXT_ALIASES[subName] || [])];
    const folderMap = dynFolderAliasMap()[crumb] || {};
    Object.keys(folderMap).forEach((folder) => {
      if (folderMap[folder] === subName) aliases.push(folder);
    });
    return aliases;
  }

  function dynNormalizeFilterToken(value) {
    const raw = dynDecodeFilterToken(value);
    if (!raw) return null;

    /* exact fast path — the canonical form most links already use */
    if (dynHasOwn(DYN_CAT_BY_CRUMB, raw) || dynHasOwn(DYN_SUB_TO_CAT, raw)) return raw;

    /* 1 · category aliases (crumb, key, display title, folder names) */
    for (const cat of DYN_CATEGORIES) {
      if (dynCategoryAliases(cat).some((alias) => dynFilterTokenMatches(raw, alias))) {
        return cat.crumb;
      }
    }

    /* 2 · configured sub-category aliases + path-derived folder keys */
    for (const cat of DYN_CATEGORIES) {
      for (const sub of cat.subs) {
        if (dynSubAliases(cat.crumb, sub.name).some((alias) => dynFilterTokenMatches(raw, alias))) {
          return sub.name;
        }
      }
    }

    /* 3 · live catalog sub-categories (registered or arriving in rows) */
    const candidateSubs = new Set();
    Object.keys(DYN_SUB_TO_CAT).forEach((name) => candidateSubs.add(name));
    dynAllProductsSafe().forEach((product) => {
      if (product && product.sub) candidateSubs.add(product.sub);
    });
    for (const subName of candidateSubs) {
      const crumb = DYN_SUB_TO_CAT[subName]
        || (dynAllProductsSafe().find((p) => p && p.sub === subName && p.cat) || {}).cat
        || null;
      const aliases = crumb ? dynSubAliases(crumb, subName) : [subName];
      if (aliases.some((alias) => dynFilterTokenMatches(raw, alias))) return subName;
    }
    return null;
  }

  /* paint every highlightable surface from the resolved filter state */
  function paintFilterChrome(resolved) {
    const activeCat = resolved.mode === 'cat'
      ? resolved.value
      : (resolved.mode === 'sub'
        ? (resolved.cat || DYN_SUB_TO_CAT[resolved.value] || null)
        : null);

    /* 1 · dynasty arch-cards (gold ring) — this slideshow rebuilds its
       cards constantly, so always re-query and never cache the list.
       A sub card only glows when BOTH its parent category and sub match. */
    document.querySelectorAll('#dynasty .d-card[data-sub]').forEach((card) => {
      const on = resolved.mode === 'sub'
        ? (card.dataset.sub === resolved.value
          && (!activeCat || card.dataset.cat === activeCat))
        : (resolved.mode === 'cat' && card.dataset.cat === resolved.value);
      card.classList.toggle('is-active', on);
    });

    /* 2 · Our Collections marquee cards — the marquee duplicates its
       markup, so highlight every copy of the selected category; the
       parent card stays ringed while one of its sub tabs is active,
       so browsing a sub never visually orphans its parent */
    document.querySelectorAll('.oc-card[data-cat]').forEach((card) => {
      card.classList.toggle('is-active', resolved.mode !== 'all' && card.dataset.cat === activeCat);
    });

    /* 3 · sub-category chip bar — rendered by the page controller
       (collections.js, subCatBarRenderer) on the 'fa-filter' contract.
       Any future collection page that loads script.js can plug its own
       renderer in without touching the filter engine itself. */
    window.dispatchEvent(new CustomEvent('fa-filter', { detail: resolved }));
  }

  /* Interaction glue (marquee card clicks, sub-chip bar clicks, the
     4-second hold carousel policy) lives in collections.js — the
     collections-page controller — which consumes the window.FAEE
     facade exposed at the bottom of this file. script.js itself stays
     the shared single-writer renderer for both home and collections. */

  /* ---- Home-page arch carousel: deep-link into a pre-filtered edit ----
     The home page owns no product grid, so each arch card hands the
     chosen category to collections.html through the ?cat= param. */
  const archTrack = document.getElementById('archTrack');
  if (archTrack && !document.getElementById('plGrid')) {
    archTrack.addEventListener('click', (e) => {
      const card = e.target.closest('.arch-card');
      if (!card) return;
      const cat = card.dataset.cat;
      if (!cat) return; /* untagged cards keep their default anchor */
      e.preventDefault();
      e.stopPropagation();
      window.location.href = `collections.html?cat=${encodeURIComponent(cat)}`;
    });
  }

  /* ============================================================
     ASSET-PATH FILTER CLASSIFICATION — category, sub-category and
     age filter keys are derived strictly from the product's actual
     ./Products/... image path. Names, prices, currency, image lists
     and descriptive metadata are never rewritten here.
     ============================================================ */
  const AGE_PATH_GROUPS = {
    '2-3': '2-3 Years',
    '3-6': '3-6 Years',
    '3-4': '3-4 Years',
    '5-6': '5-6 Years',
    '7-8': '7-8 Years',
    '9-14': '9-14 Years',
  };
  const CATEGORY_FOLDER_TO_CRUMB = {
    kaftan: 'KAFTAN', maternity: 'MATERNITY',
    cordset: 'CORDSETS', cordsets: 'CORDSETS', cordsetcollection: 'CORDSETS',
    nightwear: 'NIGHTWEAR',
    hijab: 'HIJABS', hijabs: 'HIJABS',
    prayerwear: 'PRAYER WEAR',
    accessories: 'ACCESSORIES',
    kids: 'KIDS',
  };
  const CATEGORY_FOLDER_TO_KEY = {
    KAFTAN: 'kaftan', MATERNITY: 'maternity', CORDSETS: 'cordset',
    NIGHTWEAR: 'nightwear', HIJABS: 'hijabs', 'PRAYER WEAR': 'prayerwear',
    ACCESSORIES: 'accessories', KIDS: 'kids',
  };
  const SUBCATEGORY_BY_FOLDER = {
    KAFTAN: {
      kaftantops: 'Kaftan Tops',
      kaftancordset: 'Kaftan Cordset',
      kaftannighties: 'Maternity Kaftan',
      kaftanshirts: 'Kaftan Shirt',
      kaftanshirt: 'Kaftan Shirt',
    },
    MATERNITY: {
      anarkalinighties: 'Maternity Anarkali',
      maxidress: 'Maxi Dress',
      auracutcordset: 'Aura Cross Cut Cordset',
      auracrosscutcordset: 'Aura Cross Cut Cordset',
      ziplessmaternitygown: 'Zipless Feeding Gown',
      ziplessfeedinggown: 'Zipless Feeding Gown',
    },
    CORDSETS: {
      premiumcordset: 'Premium Short Cordset',
      longsleevecordset: 'Premium Long Cordset',
    },
    NIGHTWEAR: {
      pyjamaset: 'Pyjama Set',
      pyjamasets: 'Pyjama Set',
      ribbednightwearsets: 'Pyjama Set',
      nightgown: 'Night Gowns',
      nightgowns: 'Night Gowns',
    },
    HIJABS: {
      jerseyhijabs: 'Jersey Hijabs',
      chiffonhijabs: 'Chiffon Hijabs',
      shimmerhijab: 'Shimmer Hijab',
      shimmerhijabs: 'Shimmer Hijab',
      printedhijab: 'Printed Hijab',
      printedhijabs: 'Printed Hijab',
    },
    'PRAYER WEAR': {
      kidsprayerwear: 'Kids Prayer Wear',
      wsprayerdresses: 'Adult Prayer Dress',
    },
    ACCESSORIES: {
      sleevecovers: 'Sleeve Covers',
      otheraccessories: 'Other Accessories',
    },
    KIDS: {
      pattupavada: 'Pattupaavada',
      pattupaavada: 'Pattupaavada',
      frocks: 'Frocks',
    },
  };
  const ROOT_FOLDER_SUBCATEGORY = {
    CORDSETS: 'Premium Short Cordset',
    NIGHTWEAR: 'Pyjama Set',
    'PRAYER WEAR': 'Adult Prayer Dress',
  };

  function assetPathSlug(value) {
    return String(value == null ? '' : value)
      .toLowerCase()
      .replace(/&/g, ' and ')
      .replace(/[^a-z0-9]+/g, '');
  }

  function decodeAssetPath(value) {
    let raw = String(value == null ? '' : value).trim();
    if (!raw) return '';
    raw = raw.split(/[?#]/)[0];
    try { raw = decodeURIComponent(raw); } catch { /* keep raw */ }
    return raw.replace(/\\/g, '/').replace(/\/+/g, '/');
  }

  function deriveFilterKeysFromAssetPath(value) {
    const path = decodeAssetPath(value);
    if (!path) return null;
    const segments = path.split('/').map((part) => part.trim()).filter(Boolean);
    const rootIdx = segments.findIndex((part) => part.toLowerCase() === 'products');
    if (rootIdx < 0 || rootIdx >= segments.length - 2) return null;
    const rel = segments.slice(rootIdx + 1);
    const folders = rel.slice(0, -1);
    if (!folders.length) return null;

    const crumb = CATEGORY_FOLDER_TO_CRUMB[assetPathSlug(folders[0])] || null;
    if (!crumb) return null;

    const subFolder = folders[1] ? assetPathSlug(folders[1]) : '';
    const subMap = SUBCATEGORY_BY_FOLDER[crumb] || {};
    const sub = subFolder
      ? (subMap[subFolder] || '')
      : (ROOT_FOLDER_SUBCATEGORY[crumb] || '');

    let ageGroup = '';
    for (const part of rel) {
      const match = part.toLowerCase().match(/(?:^|[^0-9])(\d{1,2})\s*(?:to|-|\u2013|\u2014)\s*(\d{1,2})(?:[^0-9]|$)/);
      if (!match) continue;
      const key = `${parseInt(match[1], 10)}-${parseInt(match[2], 10)}`;
      if (AGE_PATH_GROUPS[key]) { ageGroup = key; break; }
    }

    return {
      categoryKey: CATEGORY_FOLDER_TO_KEY[crumb] || null,
      cat: crumb,
      sub,
      ageGroup,
      ageLabel: ageGroup ? AGE_PATH_GROUPS[ageGroup] : '',
    };
  }

  function deriveFilterKeysFromPaths(paths) {
    const list = Array.isArray(paths) ? paths : [paths];
    for (const item of list) {
      const derived = deriveFilterKeysFromAssetPath(item);
      if (derived) return derived;
    }
    return null;
  }

  function normalizeAgeGroupKey(value) {
    if (value == null) return null;
    let raw = String(value).trim().toLowerCase();
    if (!raw) return null;
    raw = raw.replace(/[\u2013\u2014]/g, '-').replace(/^age\s+/, '').replace(/\s*years?\b/g, '').replace(/\s+/g, '');
    const match = raw.match(/^(\d{1,2})(?:-|to)(\d{1,2})$/);
    if (!match) return null;
    const key = `${parseInt(match[1], 10)}-${parseInt(match[2], 10)}`;
    return AGE_PATH_GROUPS[key] ? key : null;
  }

  function applyPathDerivedFilterKeys(product, paths) {
    if (!product || typeof product !== 'object') return product;
    const list = Array.isArray(paths) ? paths : (Array.isArray(product.imgs) ? product.imgs : []);
    const derived = deriveFilterKeysFromPaths(list);
    if (!derived) return product;
    if (derived.cat) product.cat = derived.cat;
    if (derived.sub) product.sub = derived.sub;
    if (derived.ageGroup) {
      product.ageGroup = derived.ageGroup;
      const existingAge = typeof product.age === 'string' ? product.age.trim() : '';
      if (!existingAge || normalizeAgeGroupKey(existingAge) !== derived.ageGroup) {
        product.age = derived.ageLabel;
      }
    } else {
      delete product.ageGroup;
      delete product.age;
    }
    return product;
  }

  /* ============================================================
     PRODUCT LISTING — boutique grid filtered from the showcase
     ============================================================ */
  /* One piece per sub-category so every arch card filters to a stocked edit */
  const PRODUCT_SET = [
    /* --- KAFTAN TOPS · WhatsApp-reference edit, 5 prints ---
       AED 30 each · length 54/55 in · free size · feeding-friendly
       invisible zipper with side pockets. Names are supplier-locked
       and SKUs are KF001–KF005; prints map 1:1 to kaftantops
       (1)-(5).jpeg. */
    {
      name: 'TAUPE LEAF PRINT KAFTAN', price: 30, sub: 'Kaftan Tops', flag: '',
      desc: 'Kaftan Tops – Comfortable and elegantly cut free-size kaftans.',
      lengthLabel: 'Length', length: '54/55 inches',
      sizeLabel: 'Free Size',
      features: 'Feeding Friendly with Invisible Zipper, Comfortable fit with side pockets',
      imgs: ['./Products/Kaftan/Kaftan Tops/kaftantops (1).jpeg']
    },
    {
      name: 'TEAL CHECK PRINT KAFTAN', price: 30, sub: 'Kaftan Tops', flag: '',
      desc: 'Kaftan Tops – Comfortable and elegantly cut free-size kaftans.',
      lengthLabel: 'Length', length: '54/55 inches',
      sizeLabel: 'Free Size',
      features: 'Feeding Friendly with Invisible Zipper, Comfortable fit with side pockets',
      imgs: ['./Products/Kaftan/Kaftan Tops/kaftantops (2).jpeg']
    },
    {
      name: 'PASTEL GEOMETRIC PRINT KAFTAN', price: 30, sub: 'Kaftan Tops', flag: '',
      desc: 'Kaftan Tops – Comfortable and elegantly cut free-size kaftans.',
      lengthLabel: 'Length', length: '54/55 inches',
      sizeLabel: 'Free Size',
      features: 'Feeding Friendly with Invisible Zipper, Comfortable fit with side pockets',
      imgs: ['./Products/Kaftan/Kaftan Tops/kaftantops (3).jpeg']
    },
    {
      name: 'MULTICOLOUR FLORAL PAISLEY KAFTAN', price: 30, sub: 'Kaftan Tops', flag: '',
      desc: 'Kaftan Tops – Comfortable and elegantly cut free-size kaftans.',
      lengthLabel: 'Length', length: '54/55 inches',
      sizeLabel: 'Free Size',
      features: 'Feeding Friendly with Invisible Zipper, Comfortable fit with side pockets',
      imgs: ['./Products/Kaftan/Kaftan Tops/kaftantops (4).jpeg']
    },
    {
      name: 'BLACK & ORANGE STRIPED KAFTAN', price: 30, sub: 'Kaftan Tops', flag: '',
      desc: 'Kaftan Tops – Comfortable and elegantly cut free-size kaftans.',
      lengthLabel: 'Length', length: '54/55 inches',
      sizeLabel: 'Free Size',
      features: 'Feeding Friendly with Invisible Zipper, Comfortable fit with side pockets',
      imgs: ['./Products/Kaftan/Kaftan Tops/kaftantops (5).jpeg']
    },
    /* --- KAFTAN TOPS · indices 16-19 · supplier-locked KF006-KF009 ---
       Mixed-fabric extension of the print edit (linen opening at
       AED 65, satin pieces at AED 40) · free size · EXACT 1:1
       name-to-file mapping (never re-order the array):
         KF006 Off-White Linen <- kaftantops (16).jpeg
         KF007 Mint Satin      <- kaftantops (17).jpeg
         KF008 Lilac Satin     <- kaftantops (18).jpeg
         KF009 Pink Satin      <- kaftantops (19).jpeg
       Grid face = clean name + material + price only · SKU, specs
       and full-screen image zoom live in the modal. */
    {
      name: 'Off-White Linen Kaftan', price: 65, sub: 'Kaftan Tops', flag: '',
      desc: 'Kaftan Tops – Breechy off-white linen free-size kaftan with an elegant, airy drape.',
      fabric: 'Linen', fabricLabel: 'Material',
      lengthLabel: 'Length', length: '54/55 inches',
      sizeLabel: 'Free Size',
      features: 'Comfortable free-size cut with side pockets',
      imgs: ['./Products/Kaftan/Kaftan Tops/kaftantops (16).jpeg']
    },
    {
      name: 'Mint Satin Kaftan', price: 40, sub: 'Kaftan Tops', flag: '',
      desc: 'Kaftan Tops – Glossy mint satin free-size kaftan with a fluid, elegant fall.',
      fabric: 'Satin', fabricLabel: 'Material',
      lengthLabel: 'Length', length: '54/55 inches',
      sizeLabel: 'Free Size',
      features: 'Comfortable free-size cut with side pockets',
      imgs: ['./Products/Kaftan/Kaftan Tops/kaftantops (17).jpeg']
    },
    {
      name: 'Lilac Satin Kaftan', price: 40, sub: 'Kaftan Tops', flag: '',
      desc: 'Kaftan Tops – Glossy lilac satin free-size kaftan with a fluid, elegant fall.',
      fabric: 'Satin', fabricLabel: 'Material',
      lengthLabel: 'Length', length: '54/55 inches',
      sizeLabel: 'Free Size',
      features: 'Comfortable free-size cut with side pockets',
      imgs: ['./Products/Kaftan/Kaftan Tops/kaftantops (18).jpeg']
    },
    {
      name: 'Pink Satin Kaftan', price: 40, sub: 'Kaftan Tops', flag: '',
      desc: 'Kaftan Tops – Glossy pink satin free-size kaftan with a fluid, elegant fall.',
      fabric: 'Satin', fabricLabel: 'Material',
      lengthLabel: 'Length', length: '54/55 inches',
      sizeLabel: 'Free Size',
      features: 'Comfortable free-size cut with side pockets',
      imgs: ['./Products/Kaftan/Kaftan Tops/kaftantops (19).jpeg']
    },
    /* --- KAFTAN CORDSET · feeding-friendly rayon cotton edit, 7 prints ---
       AED 35 · free size with elastic waist · specs carried into the
       checkout modal through each card's data-* attributes. */
    {
      name: 'Ivory Zebra Kaftan Cordset', price: 35, sub: 'Kaftan Cordset', flag: 'BEST SELLER',
      desc: 'Feeding-friendly rayon cotton kaftan set with invisible zipper and elastic waist comfort.',
      fabric: 'Rayon Cotton',
      sizeLabel: 'Free Size (Elastic Waist 38-39", Top Length 32")',
      features: 'Feeding Friendly with Invisible Zipper, 3/4th Sleeves',
      imgs: ['./Products/Kaftan/Kaftan Cordset/kaftancordset (1).jpg', './Categories/kaftan.jpg.jpeg']
    },
    {
      name: 'Lagoon Palm Kaftan Cordset', price: 35, sub: 'Kaftan Cordset', flag: '',
      desc: 'Feeding-friendly rayon cotton kaftan set with invisible zipper and elastic waist comfort.',
      fabric: 'Rayon Cotton',
      sizeLabel: 'Free Size (Elastic Waist 38-39", Top Length 32")',
      features: 'Feeding Friendly with Invisible Zipper, 3/4th Sleeves',
      imgs: ['./Products/Kaftan/Kaftan Cordset/kaftancordset (2).jpg', './Categories/kaftan.jpg.jpeg']
    },
    {
      name: 'Azure Diamond Kaftan Cordset', price: 35, sub: 'Kaftan Cordset', flag: 'NEW',
      desc: 'Feeding-friendly rayon cotton kaftan set with invisible zipper and elastic waist comfort.',
      fabric: 'Rayon Cotton',
      sizeLabel: 'Free Size (Elastic Waist 38-39", Top Length 32")',
      features: 'Feeding Friendly with Invisible Zipper, 3/4th Sleeves',
      imgs: ['./Products/Kaftan/Kaftan Cordset/kaftancordset (3).jpg', './Categories/kaftan.jpg.jpeg']
    },
    {
      name: 'Scarlet Leaf Kaftan Cordset', price: 35, sub: 'Kaftan Cordset', flag: '',
      desc: 'Feeding-friendly rayon cotton kaftan set with invisible zipper and elastic waist comfort.',
      fabric: 'Rayon Cotton',
      sizeLabel: 'Free Size (Elastic Waist 38-39", Top Length 32")',
      features: 'Feeding Friendly with Invisible Zipper, 3/4th Sleeves',
      imgs: ['./Products/Kaftan/Kaftan Cordset/kaftancordset (4).jpg', './Categories/kaftan.jpg.jpeg']
    },
    {
      name: 'Golden Cherry Kaftan Cordset', price: 35, sub: 'Kaftan Cordset', flag: '',
      desc: 'Feeding-friendly rayon cotton kaftan set with invisible zipper and elastic waist comfort.',
      fabric: 'Rayon Cotton',
      sizeLabel: 'Free Size (Elastic Waist 38-39", Top Length 32")',
      features: 'Feeding Friendly with Invisible Zipper, 3/4th Sleeves',
      imgs: ['./Products/Kaftan/Kaftan Cordset/kaftancordset (5).jpg', './Categories/kaftan.jpg.jpeg']
    },
    {
      name: 'Rosewood Bloom Kaftan Cordset', price: 35, sub: 'Kaftan Cordset', flag: 'LIMITED',
      desc: 'Feeding-friendly rayon cotton kaftan set with invisible zipper and elastic waist comfort.',
      fabric: 'Rayon Cotton',
      sizeLabel: 'Free Size (Elastic Waist 38-39", Top Length 32")',
      features: 'Feeding Friendly with Invisible Zipper, 3/4th Sleeves',
      imgs: ['./Products/Kaftan/Kaftan Cordset/kaftancordset (6).jpg', './Categories/kaftan.jpg.jpeg']
    },
    {
      name: 'Amber Lily Kaftan Cordset', price: 35, sub: 'Kaftan Cordset', flag: '',
      desc: 'Feeding-friendly rayon cotton kaftan set with invisible zipper and elastic waist comfort.',
      fabric: 'Rayon Cotton',
      sizeLabel: 'Free Size (Elastic Waist 38-39", Top Length 32")',
      features: 'Feeding Friendly with Invisible Zipper, 3/4th Sleeves',
      imgs: ['./Products/Kaftan/Kaftan Cordset/kaftancordset (7).jpg', './Categories/kaftan.jpg.jpeg']
    },
    /* --- KAFTAN NIGHTIES · rayon-cotton loungewear edit, 8 prints ---
       AED 25 each · feeding-friendly invisible zipper, half sleeves.
       Variant names are print-mapped to kaftannighties (1)-(8).jpeg. */
    {
      name: 'Violet Bloom', price: 25, sub: 'Maternity Kaftan', flag: '',
      desc: 'Maternity Kaftan – Comfortable and elegant loungewear.',
      fabric: 'Rayon Cotton',
      fabricLabel: 'Fabric',
      sizeLabel: 'Free Size (Length 54-56)',
      features: 'Feeding Friendly with Invisible Zipper, Half Sleeves',
      imgs: ['./Products/Kaftan/Kaftan Nighties/kaftannighties (1).jpeg']
    },
    {
      name: 'Lavender Mist', price: 25, sub: 'Maternity Kaftan', flag: '',
      desc: 'Maternity Kaftan – Comfortable and elegant loungewear.',
      fabric: 'Rayon Cotton',
      fabricLabel: 'Fabric',
      sizeLabel: 'Free Size (Length 54-56)',
      features: 'Feeding Friendly with Invisible Zipper, Half Sleeves',
      imgs: ['./Products/Kaftan/Kaftan Nighties/kaftannighties (2).jpeg']
    },
    {
      name: 'Marigold Garden', price: 25, sub: 'Maternity Kaftan', flag: '',
      desc: 'Maternity Kaftan – Comfortable and elegant loungewear.',
      fabric: 'Rayon Cotton',
      fabricLabel: 'Fabric',
      sizeLabel: 'Free Size (Length 54-56)',
      features: 'Feeding Friendly with Invisible Zipper, Half Sleeves',
      imgs: ['./Products/Kaftan/Kaftan Nighties/kaftannighties (3).jpeg']
    },
    {
      name: 'Sage Meadow', price: 25, sub: 'Maternity Kaftan', flag: '',
      desc: 'Maternity Kaftan – Comfortable and elegant loungewear.',
      fabric: 'Rayon Cotton',
      fabricLabel: 'Fabric',
      sizeLabel: 'Free Size (Length 54-56)',
      features: 'Feeding Friendly with Invisible Zipper, Half Sleeves',
      imgs: ['./Products/Kaftan/Kaftan Nighties/kaftannighties (4).jpeg']
    },
    {
      name: 'Peach Petal', price: 25, sub: 'Maternity Kaftan', flag: '',
      desc: 'Maternity Kaftan – Comfortable and elegant loungewear.',
      fabric: 'Rayon Cotton',
      fabricLabel: 'Fabric',
      sizeLabel: 'Free Size (Length 54-56)',
      features: 'Feeding Friendly with Invisible Zipper, Half Sleeves',
      imgs: ['./Products/Kaftan/Kaftan Nighties/kaftannighties (5).jpeg']
    },
    {
      name: 'Periwinkle Bloom', price: 25, sub: 'Maternity Kaftan', flag: '',
      desc: 'Maternity Kaftan – Comfortable and elegant loungewear.',
      fabric: 'Rayon Cotton',
      fabricLabel: 'Fabric',
      sizeLabel: 'Free Size (Length 54-56)',
      features: 'Feeding Friendly with Invisible Zipper, Half Sleeves',
      imgs: ['./Products/Kaftan/Kaftan Nighties/kaftannighties (6).jpeg']
    },
    {
      name: 'Midnight Coral', price: 25, sub: 'Maternity Kaftan', flag: '',
      desc: 'Maternity Kaftan – Comfortable and elegant loungewear.',
      fabric: 'Rayon Cotton',
      fabricLabel: 'Fabric',
      sizeLabel: 'Free Size (Length 54-56)',
      features: 'Feeding Friendly with Invisible Zipper, Half Sleeves',
      imgs: ['./Products/Kaftan/Kaftan Nighties/kaftannighties (7).jpeg']
    },
    {
      name: 'Blush Blossom', price: 25, sub: 'Maternity Kaftan', flag: '',
      desc: 'Maternity Kaftan – Comfortable and elegant loungewear.',
      fabric: 'Rayon Cotton',
      fabricLabel: 'Fabric',
      sizeLabel: 'Free Size (Length 54-56)',
      features: 'Feeding Friendly with Invisible Zipper, Half Sleeves',
      imgs: ['./Products/Kaftan/Kaftan Nighties/kaftannighties (8).jpeg']
    },
    /* --- SHIRT KAFTAN · collared gingham-check cotton edit, 4 prints ---
       AED 30 each · free size up to 3XL · 50 in length · feeding
       friendly. SKU codes are SUSPENDED for this collection for now
       (nosku flag — the registry skips them, so no code is ever
       minted). Print names map to kaftanshirts (1)-(4).jpeg. */
    {
      name: 'Violet Tulip Check', price: 30, sub: 'Kaftan Shirt', flag: '', nosku: true,
      desc: 'Shirt Kaftan – Breezy black & white gingham cotton with violet tulip embroidery on a collared shirt silhouette.',
      fabric: 'Cotton Material',
      fabricLabel: 'Fabric',
      sizeLabel: 'Free size upto 3XL',
      length: '50 inches',
      features: 'Feeding Friendly, Shirt Kaftan styling',
      imgs: ['./Products/Kaftan/Kaftan Shirts/kaftanshirts (1).jpeg']
    },
    {
      name: 'Rose Tulip Check', price: 30, sub: 'Kaftan Shirt', flag: '', nosku: true,
      desc: 'Shirt Kaftan – Breezy black & white gingham cotton with rose tulip embroidery on a collared shirt silhouette.',
      fabric: 'Cotton Material',
      fabricLabel: 'Fabric',
      sizeLabel: 'Free size upto 3XL',
      length: '50 inches',
      features: 'Feeding Friendly, Shirt Kaftan styling',
      imgs: ['./Products/Kaftan/Kaftan Shirts/kaftanshirts (2).jpeg']
    },
    {
      name: 'Emerald Tulip Check', price: 30, sub: 'Kaftan Shirt', flag: '', nosku: true,
      desc: 'Shirt Kaftan – Breezy black & white gingham cotton with emerald tulip embroidery on a collared shirt silhouette.',
      fabric: 'Cotton Material',
      fabricLabel: 'Fabric',
      sizeLabel: 'Free size upto 3XL',
      length: '50 inches',
      features: 'Feeding Friendly, Shirt Kaftan styling',
      imgs: ['./Products/Kaftan/Kaftan Shirts/kaftanshirts (3).jpeg']
    },
    {
      name: 'Amber Tulip Check', price: 30, sub: 'Kaftan Shirt', flag: '', nosku: true,
      desc: 'Shirt Kaftan – Breezy black & white gingham cotton with amber tulip embroidery on a collared shirt silhouette.',
      fabric: 'Cotton Material',
      fabricLabel: 'Fabric',
      sizeLabel: 'Free size upto 3XL',
      length: '50 inches',
      features: 'Feeding Friendly, Shirt Kaftan styling',
      imgs: ['./Products/Kaftan/Kaftan Shirts/kaftanshirts (4).jpeg']
    },
    /* --- ANARKALI NIGHTIES · rayon-cotton maternity edit, 7 prints ---
       Supplier-locked SKUs, sorted STRICTLY in ascending SKU order
       (never re-order). Image files are NOT stored in SKU order —
       visually audited and colour-locked per SKU against the
       physical folder contents:
         AN-001 Golden Rose      <- anarkalinighties (3).jpeg
         AN-002 Lime Green Floral  <- anarkalinighties (8).jpeg
         AN-003 Orange Blossom     <- anarkalinighties (1).jpeg
         AN-004 Mocha Floral       <- anarkalinighties (5).jpeg
         AN-005 Monochrome Bloom   <- anarkalinighties (4).jpeg
         AN-006 Blue Ikat          <- anarkalinighties (6).jpeg
         AN-007 Crimson Bloom      <- anarkalinighties (7).jpeg
       All AED 25 · free size · length 54-56 · 3/4th sleeves ·
       feeding-friendly invisible zipper · rayon cotton. */
    {
      name: 'Golden Rose Anarkali Nighty', price: 25, sub: 'Maternity Anarkali', flag: '',
      desc: 'Maternity Anarkali – Elegant maternity and comfort wear.',
      fabric: 'Rayon Cotton',
      fabricLabel: 'Fabric',
      sizeLabel: 'Free Size',
      length: '54-56 inches',
      sleeves: '3/4th Sleeves',
      features: 'Feeding Friendly, Invisible Zipper',
      imgs: ['./Products/Maternity/Anarkali Nighties/anarkalinighties (3).jpeg']
    },
    {
      name: 'Lime Green Floral Anarkali Nighty', price: 25, sub: 'Maternity Anarkali', flag: '',
      desc: 'Maternity Anarkali – Elegant maternity and comfort wear.',
      fabric: 'Rayon Cotton',
      fabricLabel: 'Fabric',
      sizeLabel: 'Free Size',
      length: '54-56 inches',
      sleeves: '3/4th Sleeves',
      features: 'Feeding Friendly, Invisible Zipper',
      imgs: ['./Products/Maternity/Anarkali Nighties/anarkalinighties (8).jpeg']
    },
    {
      name: 'Orange Blossom Anarkali Nighty', price: 25, sub: 'Maternity Anarkali', flag: '',
      desc: 'Maternity Anarkali – Elegant maternity and comfort wear.',
      fabric: 'Rayon Cotton',
      fabricLabel: 'Fabric',
      sizeLabel: 'Free Size',
      length: '54-56 inches',
      sleeves: '3/4th Sleeves',
      features: 'Feeding Friendly, Invisible Zipper',
      imgs: ['./Products/Maternity/Anarkali Nighties/anarkalinighties (1).jpeg']
    },
    {
      name: 'Mocha Floral Anarkali Nighty', price: 25, sub: 'Maternity Anarkali', flag: '',
      desc: 'Maternity Anarkali – Elegant maternity and comfort wear.',
      fabric: 'Rayon Cotton',
      fabricLabel: 'Fabric',
      sizeLabel: 'Free Size',
      length: '54-56 inches',
      sleeves: '3/4th Sleeves',
      features: 'Feeding Friendly, Invisible Zipper',
      imgs: ['./Products/Maternity/Anarkali Nighties/anarkalinighties (5).jpeg']
    },
    {
      name: 'Monochrome Bloom Anarkali Nighty', price: 25, sub: 'Maternity Anarkali', flag: '',
      desc: 'Maternity Anarkali – Elegant maternity and comfort wear.',
      fabric: 'Rayon Cotton',
      fabricLabel: 'Fabric',
      sizeLabel: 'Free Size',
      length: '54-56 inches',
      sleeves: '3/4th Sleeves',
      features: 'Feeding Friendly, Invisible Zipper',
      imgs: ['./Products/Maternity/Anarkali Nighties/anarkalinighties (4).jpeg']
    },
    {
      name: 'Blue Ikat Anarkali Nighty', price: 25, sub: 'Maternity Anarkali', flag: '',
      desc: 'Maternity Anarkali – Elegant maternity and comfort wear.',
      fabric: 'Rayon Cotton',
      fabricLabel: 'Fabric',
      sizeLabel: 'Free Size',
      length: '54-56 inches',
      sleeves: '3/4th Sleeves',
      features: 'Feeding Friendly, Invisible Zipper',
      imgs: ['./Products/Maternity/Anarkali Nighties/anarkalinighties (6).jpeg']
    },
    {
      name: 'Crimson Bloom Anarkali Nighty', price: 25, sub: 'Maternity Anarkali', flag: '',
      desc: 'Maternity Anarkali – Elegant maternity and comfort wear.',
      fabric: 'Rayon Cotton',
      fabricLabel: 'Fabric',
      sizeLabel: 'Free Size',
      length: '54-56 inches',
      sleeves: '3/4th Sleeves',
      features: 'Feeding Friendly, Invisible Zipper',
      imgs: ['./Products/Maternity/Anarkali Nighties/anarkalinighties (7).jpeg']
    },
    /* --- MAXI DRESS · collared rayon-cotton maternity edit, 9 prints ---
       AED 30 each · free size · 56 inch length · 3/4 sleeves ·
       feeding-friendly invisible zipper. Supplier-locked MX series,
       sorted STRICTLY in ascending SKU order (never re-order).
       Image files are mapped EXACTLY to the user-specified sequence:
         MX001 Golden Mosaic Maxi Dress   <- maxidress (1).jpeg
         MX002 Aqua Leaf Maxi Dress       <- maxidress (2).jpeg
         MX003 Olive Bloom Maxi Dress     <- maxidress (3).jpeg
         MX004 Ruby Palm Maxi Dress       <- maxidress (4).jpeg
         MX005 Red Fern Maxi Dress        <- maxidress (9).jpeg
         MX006 Lavender Mosaic Maxi Dress <- maxidress (8).jpeg
         MX007 Pink wave Maxi Dress       <- maxidress (7).jpeg
         MX008 Olive damasak Maxi Dress   <- maxidress (6).jpeg
         MX009 Pastel Swirl Maxi Dress    <- maxidress (5).jpeg */
    {
      name: 'Golden Mosaic Maxi Dress', price: 30, sub: 'Maxi Dress', flag: '',
      desc: 'Maxi Dress – Yellow and blue geometric mosaic print on soft rayon cotton.',
      fabric: 'Rayon Cotton',
      fabricLabel: 'Fabric',
      sizeLabel: 'Free Size',
      length: '56 Inches',
      sleeves: '3/4 Sleeves',
      features: 'Feeding Friendly, 3/4 Sleeves, Invisible Zipper',
      imgs: ['./Products/Maternity/Maxi Dress/maxidress (1).jpeg']
    },
    {
      name: 'Aqua Leaf Maxi Dress', price: 30, sub: 'Maxi Dress', flag: '',
      desc: 'Maxi Dress – Teal and blue aqua leaf pattern on soft rayon cotton.',
      fabric: 'Rayon Cotton',
      fabricLabel: 'Fabric',
      sizeLabel: 'Free Size',
      length: '56 Inches',
      sleeves: '3/4 Sleeves',
      features: 'Feeding Friendly, 3/4 Sleeves, Invisible Zipper',
      imgs: ['./Products/Maternity/Maxi Dress/maxidress (2).jpeg']
    },
    {
      name: 'Olive Bloom Maxi Dress', price: 30, sub: 'Maxi Dress', flag: '',
      desc: 'Maxi Dress – Green and white vintage medallion pattern on soft rayon cotton.',
      fabric: 'Rayon Cotton',
      fabricLabel: 'Fabric',
      sizeLabel: 'Free Size',
      length: '56 Inches',
      sleeves: '3/4 Sleeves',
      features: 'Feeding Friendly, 3/4 Sleeves, Invisible Zipper',
      imgs: ['./Products/Maternity/Maxi Dress/maxidress (3).jpeg']
    },
    {
      name: 'Ruby Palm Maxi Dress', price: 30, sub: 'Maxi Dress', flag: '',
      desc: 'Maxi Dress – Ruby berry-pink palm-frond print with patterned collar panel on soft rayon cotton.',
      fabric: 'Rayon Cotton',
      fabricLabel: 'Fabric',
      sizeLabel: 'Free Size',
      length: '56 Inches',
      sleeves: '3/4 Sleeves',
      features: 'Feeding Friendly, 3/4 Sleeves, Invisible Zipper',
      imgs: ['./Products/Maternity/Maxi Dress/maxidress (4).jpeg']
    },
    {
      name: 'Red Fern Maxi Dress', price: 30, sub: 'Maxi Dress', flag: '',
      desc: 'Maxi Dress – Red fern-leaf print on soft rayon cotton.',
      fabric: 'Rayon Cotton',
      fabricLabel: 'Fabric',
      sizeLabel: 'Free Size',
      length: '56 Inches',
      sleeves: '3/4 Sleeves',
      features: 'Feeding Friendly, 3/4 Sleeves, Invisible Zipper',
      imgs: ['./Products/Maternity/Maxi Dress/maxidress (9).jpeg']
    },
    {
      name: 'Lavender Mosaic Maxi Dress', price: 30, sub: 'Maxi Dress', flag: '',
      desc: 'Maxi Dress – Magenta and maroon floral mosaic pattern on soft rayon cotton.',
      fabric: 'Rayon Cotton',
      fabricLabel: 'Fabric',
      sizeLabel: 'Free Size',
      length: '56 Inches',
      sleeves: '3/4 Sleeves',
      features: 'Feeding Friendly, 3/4 Sleeves, Invisible Zipper',
      imgs: ['./Products/Maternity/Maxi Dress/maxidress (8).jpeg']
    },
    {
      name: 'Pink wave Maxi Dress', price: 30, sub: 'Maxi Dress', flag: '',
      desc: 'Maxi Dress – Pastel abstract face and wave pattern on soft rayon cotton.',
      fabric: 'Rayon Cotton',
      fabricLabel: 'Fabric',
      sizeLabel: 'Free Size',
      length: '56 Inches',
      sleeves: '3/4 Sleeves',
      features: 'Feeding Friendly, 3/4 Sleeves, Invisible Zipper',
      imgs: ['./Products/Maternity/Maxi Dress/maxidress (7).jpeg']
    },
    {
      name: 'Olive damasak Maxi Dress', price: 30, sub: 'Maxi Dress', flag: '',
      desc: 'Maxi Dress – Light blue and beige abstract pattern on soft rayon cotton.',
      fabric: 'Rayon Cotton',
      fabricLabel: 'Fabric',
      sizeLabel: 'Free Size',
      length: '56 Inches',
      sleeves: '3/4 Sleeves',
      features: 'Feeding Friendly, 3/4 Sleeves, Invisible Zipper',
      imgs: ['./Products/Maternity/Maxi Dress/maxidress (6).jpeg']
    },
    {
      name: 'Pastel Swirl Maxi Dress', price: 30, sub: 'Maxi Dress', flag: '',
      desc: 'Maxi Dress – Soft lavender and purple swirl pattern on soft rayon cotton.',
      fabric: 'Rayon Cotton',
      fabricLabel: 'Fabric',
      sizeLabel: 'Free Size',
      length: '56 Inches',
      sleeves: '3/4 Sleeves',
      features: 'Feeding Friendly, 3/4 Sleeves, Invisible Zipper',
      imgs: ['./Products/Maternity/Maxi Dress/maxidress (5).jpeg']
    },
    /* --- AURA CROSS CUT CORD SETS · rayon-cotton two-piece edit, 9 prints ---
       AED 35 per set · free size · feeding-friendly invisible zipper,
       3/4th sleeves, elastic waist · 32 in top / 38-39 in bottom.
       Supplier-locked SKUs (AC series) with EXACT name-to-print
       mapping and FILE-INDEX SEQUENCE, 1:1 (AC001-AC009):
         AC001 Teal Floral          <- auracutcordset (1).jpeg
         AC002 Pistachio Daisy      <- auracutcordset (2).jpeg
         AC003 Pink Blossom         <- auracutcordset (3).jpeg
         AC004 Pink Diamond         <- auracutcordset (4).jpeg
         AC005 Autumn Leaf          <- auracutcordset (5).jpeg
         AC006 Leopard Print        <- auracutcordset (6).jpeg
         AC007 Vibrant Geometric    <- auracutcordset (7).jpeg
         AC008 Navy Blue Diamond    <- auracutcordset (8).jpeg
         AC009 Lilac Blossom        <- auracutcordset (9).jpeg
       Grid face = clean name + price only · SKU, specs and
       full-screen image zoom live in the modal. */
    {
      name: 'Teal Floral Aura Co-ord Set', price: 35, sub: 'Aura Cross Cut Cordset', flag: '',
      desc: 'Aura Cross Cut Cord Sets – Elegant and comfortable two-piece sets.',
      fabric: 'Rayon Cotton',
      fabricLabel: 'Fabric',
      sizeLabel: 'Free Size',
      features: 'Feeding Friendly with Invisible Zipper, 3/4th Sleeves, Elastic Waist',
      dimensions: '32 Inches Top Length, 38-39 Inches Bottom Length',
      imgs: ['./Products/Maternity/Aura Cut Cordset/auracutcordset (1).jpeg', './assets/hero/maternityhero1.jpg']
    },
    {
      name: 'Pistachio Daisy Aura Co-ord Set', price: 35, sub: 'Aura Cross Cut Cordset', flag: '',
      desc: 'Aura Cross Cut Cord Sets – Elegant and comfortable two-piece sets.',
      fabric: 'Rayon Cotton',
      fabricLabel: 'Fabric',
      sizeLabel: 'Free Size',
      features: 'Feeding Friendly with Invisible Zipper, 3/4th Sleeves, Elastic Waist',
      dimensions: '32 Inches Top Length, 38-39 Inches Bottom Length',
      imgs: ['./Products/Maternity/Aura Cut Cordset/auracutcordset (2).jpeg', './assets/hero/maternityhero1.jpg']
    },
    {
      name: 'Pink Blossom Aura Co-ord Set', price: 35, sub: 'Aura Cross Cut Cordset', flag: '',
      desc: 'Aura Cross Cut Cord Sets – Elegant and comfortable two-piece sets.',
      fabric: 'Rayon Cotton',
      fabricLabel: 'Fabric',
      sizeLabel: 'Free Size',
      features: 'Feeding Friendly with Invisible Zipper, 3/4th Sleeves, Elastic Waist',
      dimensions: '32 Inches Top Length, 38-39 Inches Bottom Length',
      imgs: ['./Products/Maternity/Aura Cut Cordset/auracutcordset (3).jpeg', './assets/hero/maternityhero1.jpg']
    },
    {
      name: 'Pink Diamond Aura Co-ord Set', price: 35, sub: 'Aura Cross Cut Cordset', flag: '',
      desc: 'Aura Cross Cut Cord Sets – Elegant and comfortable two-piece sets.',
      fabric: 'Rayon Cotton',
      fabricLabel: 'Fabric',
      sizeLabel: 'Free Size',
      features: 'Feeding Friendly with Invisible Zipper, 3/4th Sleeves, Elastic Waist',
      dimensions: '32 Inches Top Length, 38-39 Inches Bottom Length',
      imgs: ['./Products/Maternity/Aura Cut Cordset/auracutcordset (4).jpeg', './assets/hero/maternityhero1.jpg']
    },
    {
      name: 'Autumn Leaf Aura Co-ord Set', price: 35, sub: 'Aura Cross Cut Cordset', flag: '',
      desc: 'Aura Cross Cut Cord Sets – Elegant and comfortable two-piece sets.',
      fabric: 'Rayon Cotton',
      fabricLabel: 'Fabric',
      sizeLabel: 'Free Size',
      features: 'Feeding Friendly with Invisible Zipper, 3/4th Sleeves, Elastic Waist',
      dimensions: '32 Inches Top Length, 38-39 Inches Bottom Length',
      imgs: ['./Products/Maternity/Aura Cut Cordset/auracutcordset (5).jpeg', './assets/hero/maternityhero1.jpg']
    },
    {
      name: 'Leopard Print Aura Co-ord Set', price: 35, sub: 'Aura Cross Cut Cordset', flag: '',
      desc: 'Aura Cross Cut Cord Sets – Elegant and comfortable two-piece sets.',
      fabric: 'Rayon Cotton',
      fabricLabel: 'Fabric',
      sizeLabel: 'Free Size',
      features: 'Feeding Friendly with Invisible Zipper, 3/4th Sleeves, Elastic Waist',
      dimensions: '32 Inches Top Length, 38-39 Inches Bottom Length',
      imgs: ['./Products/Maternity/Aura Cut Cordset/auracutcordset (6).jpeg', './assets/hero/maternityhero1.jpg']
    },
    {
      name: 'Vibrant Geometric Aura Co-ord Set', price: 35, sub: 'Aura Cross Cut Cordset', flag: '',
      desc: 'Aura Cross Cut Cord Sets – Elegant and comfortable two-piece sets.',
      fabric: 'Rayon Cotton',
      fabricLabel: 'Fabric',
      sizeLabel: 'Free Size',
      features: 'Feeding Friendly with Invisible Zipper, 3/4th Sleeves, Elastic Waist',
      dimensions: '32 Inches Top Length, 38-39 Inches Bottom Length',
      imgs: ['./Products/Maternity/Aura Cut Cordset/auracutcordset (7).jpeg', './assets/hero/maternityhero1.jpg']
    },
    {
      name: 'Navy Blue Diamond Aura Co-ord Set', price: 35, sub: 'Aura Cross Cut Cordset', flag: '',
      desc: 'Aura Cross Cut Cord Sets – Elegant and comfortable two-piece sets.',
      fabric: 'Rayon Cotton',
      fabricLabel: 'Fabric',
      sizeLabel: 'Free Size',
      features: 'Feeding Friendly with Invisible Zipper, 3/4th Sleeves, Elastic Waist',
      dimensions: '32 Inches Top Length, 38-39 Inches Bottom Length',
      imgs: ['./Products/Maternity/Aura Cut Cordset/auracutcordset (8).jpeg', './assets/hero/maternityhero1.jpg']
    },
    {
      name: 'Lilac Blossom Aura Co-ord Set', price: 35, sub: 'Aura Cross Cut Cordset', flag: '',
      desc: 'Aura Cross Cut Cord Sets – Elegant and comfortable two-piece sets.',
      fabric: 'Rayon Cotton',
      fabricLabel: 'Fabric',
      sizeLabel: 'Free Size',
      features: 'Feeding Friendly with Invisible Zipper, 3/4th Sleeves, Elastic Waist',
      dimensions: '32 Inches Top Length, 38-39 Inches Bottom Length',
      imgs: ['./Products/Maternity/Aura Cut Cordset/auracutcordset (9).jpeg', './assets/hero/maternityhero1.jpg']
    },
    /* --- ZIPLESS FEEDING GOWN · 10-piece edit, sizes M-XXL ---
       Supplier-locked SKUs FA-MW-001 to FA-MW-010, EXACT sequence
       (never re-order). Sequential name-to-file mapping, 1:1:
         001 Beige Bow        <- ziplessmaternity (1).jpeg
         002 Blue Bloom       <- ziplessmaternity (2).jpeg
         ...
         010 Teal Daisy       <- ziplessmaternity (10).jpeg
       All AED 35 · grid face = clean name + price only · SKU, size
       options (M-XXL), specs and full-screen zoom live in the modal. */
    {
      name: 'Beige Bow Maternity Nighty', price: 35, sub: 'Zipless Feeding Gown', flag: '',
      sizes: ['M', 'L', 'XL', 'XXL'],
      desc: 'Stay comfortable in this maternity nighty, made from soft, stretchable fabric with a cotton-like feel. Features a layered front, puff sleeves and a relaxed fit.',
      fabric: 'Soft Stretchable Fabric',
      fabricLabel: 'Material',
      lengthLabel: 'Length', length: 'Approximately 52-53 inches',
      features: 'Layered front, puff sleeves, relaxed fit',
      imgs: ['./Products/Maternity/Zipless Maternity Gown/ziplessmaternity (1).jpeg', './assets/hero/maternityhero1.jpg']
    },
    {
      name: 'Blue Bloom Maternity Nighty', price: 35, sub: 'Zipless Feeding Gown', flag: '',
      sizes: ['M', 'L', 'XL', 'XXL'],
      desc: 'Stay comfortable in this maternity nighty, made from soft, stretchable fabric with a cotton-like feel. Features a layered front, puff sleeves and a relaxed fit.',
      fabric: 'Soft Stretchable Fabric',
      fabricLabel: 'Material',
      lengthLabel: 'Length', length: 'Approximately 52-53 inches',
      features: 'Layered front, puff sleeves, relaxed fit',
      imgs: ['./Products/Maternity/Zipless Maternity Gown/ziplessmaternity (2).jpeg', './assets/hero/maternityhero1.jpg']
    },
    {
      name: 'Slate Ribbon Maternity Nighty', price: 35, sub: 'Zipless Feeding Gown', flag: '',
      sizes: ['M', 'L', 'XL', 'XXL'],
      desc: 'Stay comfortable in this maternity nighty, made from soft, stretchable fabric with a cotton-like feel. Features a layered front, puff sleeves and a relaxed fit.',
      fabric: 'Soft Stretchable Fabric',
      fabricLabel: 'Material',
      lengthLabel: 'Length', length: 'Approximately 52-53 inches',
      features: 'Layered front, puff sleeves, relaxed fit',
      imgs: ['./Products/Maternity/Zipless Maternity Gown/ziplessmaternity (3).jpeg', './assets/hero/maternityhero1.jpg']
    },
    {
      name: 'Grey Bow Maternity Nighty', price: 35, sub: 'Zipless Feeding Gown', flag: '',
      sizes: ['M', 'L', 'XL', 'XXL'],
      desc: 'Stay comfortable in this maternity nighty, made from soft, stretchable fabric with a cotton-like feel. Features a layered front, puff sleeves and a relaxed fit.',
      fabric: 'Soft Stretchable Fabric',
      fabricLabel: 'Material',
      lengthLabel: 'Length', length: 'Approximately 52-53 inches',
      features: 'Layered front, puff sleeves, relaxed fit',
      imgs: ['./Products/Maternity/Zipless Maternity Gown/ziplessmaternity (4).jpeg', './assets/hero/maternityhero1.jpg']
    },
    {
      name: 'Pink Floral Maternity Nighty', price: 35, sub: 'Zipless Feeding Gown', flag: '',
      sizes: ['M', 'L', 'XL', 'XXL'],
      desc: 'Stay comfortable in this maternity nighty, made from soft, stretchable fabric with a cotton-like feel. Features a layered front, puff sleeves and a relaxed fit.',
      fabric: 'Soft Stretchable Fabric',
      fabricLabel: 'Material',
      lengthLabel: 'Length', length: 'Approximately 52-53 inches',
      features: 'Layered front, puff sleeves, relaxed fit',
      imgs: ['./Products/Maternity/Zipless Maternity Gown/ziplessmaternity (5).jpeg', './assets/hero/maternityhero1.jpg']
    },
    {
      name: 'Charcoal Daisy Maternity Nighty', price: 35, sub: 'Zipless Feeding Gown', flag: '',
      sizes: ['M', 'L', 'XL', 'XXL'],
      desc: 'Stay comfortable in this maternity nighty, made from soft, stretchable fabric with a cotton-like feel. Features a layered front, puff sleeves and a relaxed fit.',
      fabric: 'Soft Stretchable Fabric',
      fabricLabel: 'Material',
      lengthLabel: 'Length', length: 'Approximately 52-53 inches',
      features: 'Layered front, puff sleeves, relaxed fit',
      imgs: ['./Products/Maternity/Zipless Maternity Gown/ziplessmaternity (6).jpeg', './assets/hero/maternityhero1.jpg']
    },
    {
      name: 'Rose Tie-Dye Maternity Nighty', price: 35, sub: 'Zipless Feeding Gown', flag: '',
      sizes: ['M', 'L', 'XL', 'XXL'],
      desc: 'Stay comfortable in this maternity nighty, made from soft, stretchable fabric with a cotton-like feel. Features a layered front, puff sleeves and a relaxed fit.',
      fabric: 'Soft Stretchable Fabric',
      fabricLabel: 'Material',
      lengthLabel: 'Length', length: 'Approximately 52-53 inches',
      features: 'Layered front, puff sleeves, relaxed fit',
      imgs: ['./Products/Maternity/Zipless Maternity Gown/ziplessmaternity (7).jpeg', './assets/hero/maternityhero1.jpg']
    },
    {
      name: 'Black Starburst Maternity Nighty', price: 35, sub: 'Zipless Feeding Gown', flag: '',
      sizes: ['M', 'L', 'XL', 'XXL'],
      desc: 'Stay comfortable in this maternity nighty, made from soft, stretchable fabric with a cotton-like feel. Features a layered front, puff sleeves and a relaxed fit.',
      fabric: 'Soft Stretchable Fabric',
      fabricLabel: 'Material',
      lengthLabel: 'Length', length: 'Approximately 52-53 inches',
      features: 'Layered front, puff sleeves, relaxed fit',
      imgs: ['./Products/Maternity/Zipless Maternity Gown/ziplessmaternity (8).jpeg', './assets/hero/maternityhero1.jpg']
    },
    {
      name: 'Plum Star Maternity Nighty', price: 35, sub: 'Zipless Feeding Gown', flag: '',
      sizes: ['M', 'L', 'XL', 'XXL'],
      desc: 'Stay comfortable in this maternity nighty, made from soft, stretchable fabric with a cotton-like feel. Features a layered front, puff sleeves and a relaxed fit.',
      fabric: 'Soft Stretchable Fabric',
      fabricLabel: 'Material',
      lengthLabel: 'Length', length: 'Approximately 52-53 inches',
      features: 'Layered front, puff sleeves, relaxed fit',
      imgs: ['./Products/Maternity/Zipless Maternity Gown/ziplessmaternity (9).jpeg', './assets/hero/maternityhero1.jpg']
    },
    {
      name: 'Teal Daisy Maternity Nighty', price: 35, sub: 'Zipless Feeding Gown', flag: '',
      sizes: ['M', 'L', 'XL', 'XXL'],
      desc: 'Stay comfortable in this maternity nighty, made from soft, stretchable fabric with a cotton-like feel. Features a layered front, puff sleeves and a relaxed fit.',
      fabric: 'Soft Stretchable Fabric',
      fabricLabel: 'Material',
      lengthLabel: 'Length', length: 'Approximately 52-53 inches',
      features: 'Layered front, puff sleeves, relaxed fit',
      imgs: ['./Products/Maternity/Zipless Maternity Gown/ziplessmaternity (10).jpeg', './assets/hero/maternityhero1.jpg']
    },
    /* --- PREMIUM CORDSET · sole "Cordsets" sub-category, 4 luxury shades ---
       Price AED 55, soft & flowy poly linen,
       sizes M–XXL wired into both the size options and the size filter. */
    {
      name: 'Mauve Muse Cordset', price: 55, sub: 'Premium Short Cordset', flag: 'PREMIUM',
      sizes: ['M', 'L', 'XL', 'XXL'],
      desc: 'Soft and flowy poly linen for effortless everyday elegance.',
      fabric: 'Poly Linen',
      fabricLabel: 'Material',
      features: 'Two-piece co-ord, relaxed lapel shirt, matching trousers',
      imgs: ['./Products/Cordset/cordset (1).jpg', './Categories/cordset.jpg.jpeg']
    },
    {
      name: 'Ruby Regale Cordset', price: 55, sub: 'Premium Short Cordset', flag: 'BEST SELLER',
      sizes: ['M', 'L', 'XL', 'XXL'],
      desc: 'Soft and flowy poly linen for effortless everyday elegance.',
      fabric: 'Poly Linen',
      fabricLabel: 'Material',
      features: 'Two-piece co-ord, relaxed lapel shirt, matching trousers',
      imgs: ['./Products/Cordset/cordset (2).jpg', './Categories/cordset.jpg.jpeg']
    },
    {
      name: 'Lilac Velvet Cordset', price: 55, sub: 'Premium Short Cordset', flag: 'NEW',
      sizes: ['M', 'L', 'XL', 'XXL'],
      desc: 'Soft and flowy poly linen for effortless everyday elegance.',
      fabric: 'Poly Linen',
      fabricLabel: 'Material',
      features: 'Two-piece co-ord, relaxed lapel shirt, matching trousers',
      imgs: ['./Products/Cordset/cordset (3).jpg', './Categories/cordset.jpg.jpeg']
    },
    {
      name: 'Rose Poème Cordset', price: 55, sub: 'Premium Short Cordset', flag: 'LIMITED',
      sizes: ['M', 'L', 'XL', 'XXL'],
      desc: 'Soft and flowy poly linen for effortless everyday elegance.',
      fabric: 'Poly Linen',
      fabricLabel: 'Material',
      features: 'Two-piece co-ord, relaxed lapel shirt, matching trousers',
      imgs: ['./Products/Cordset/cordset (4).jpg', './Categories/cordset.jpg.jpeg']
    },
    /* --- LONG SLEEVE CORDSET · second Cordsets sub, 5 cuff-sleeve
       co-ord sets --- Supplier-locked SKUs CS001-CS005, EXACT
       name-to-file mapping (never re-order the array). NOTE: file
       order (5)=Blue before (4)=Pink is supplier-supplied and locked:
         CS001 Black   <- sleevecordset (1).jpeg
         CS002 Olive   <- sleevecordset (2).jpeg
         CS003 Brown   <- sleevecordset (3).jpeg
         CS004 Blue    <- sleevecordset (5).jpeg
         CS005 Pink    <- sleevecordset (4).jpeg
       CS001-CS004 AED 59 · CS005 AED 55 · grid face = clean name +
       price only · SKU, specs and full-screen zoom live in the modal. */
    {
      name: 'Black Cuff Sleeve Long Co-ord Set', price: 59, sub: 'Premium Long Cordset', flag: '',
      sizes: ['M', 'L', 'XL', 'XXL'],
      desc: 'Elegant long co-ord set with full-length cuff sleeves — a relaxed top cut to pair with its matching trousers.',
      features: 'Two-piece co-ord, full-length cuff sleeves, matching trousers',
      imgs: ['./Products/Cordset/Long Sleeve Cordset/sleevecordset (1).jpeg', './Categories/cordset.jpg.jpeg']
    },
    {
      name: 'Olive Cuff Sleeve Long Co-ord Set', price: 59, sub: 'Premium Long Cordset', flag: '',
      sizes: ['M', 'L', 'XL', 'XXL'],
      desc: 'Elegant long co-ord set with full-length cuff sleeves — a relaxed top cut to pair with its matching trousers.',
      features: 'Two-piece co-ord, full-length cuff sleeves, matching trousers',
      imgs: ['./Products/Cordset/Long Sleeve Cordset/sleevecordset (2).jpeg', './Categories/cordset.jpg.jpeg']
    },
    {
      name: 'Brown Cuff Sleeve Long Co-ord Set', price: 59, sub: 'Premium Long Cordset', flag: '',
      sizes: ['M', 'L', 'XL', 'XXL'],
      desc: 'Elegant long co-ord set with full-length cuff sleeves — a relaxed top cut to pair with its matching trousers.',
      features: 'Two-piece co-ord, full-length cuff sleeves, matching trousers',
      imgs: ['./Products/Cordset/Long Sleeve Cordset/sleevecordset (3).jpeg', './Categories/cordset.jpg.jpeg']
    },
    {
      name: 'Blue Cuff Sleeve Long Co-ord Set', price: 59, sub: 'Premium Long Cordset', flag: '',
      sizes: ['M', 'L', 'XL', 'XXL'],
      desc: 'Elegant long co-ord set with full-length cuff sleeves — a relaxed top cut to pair with its matching trousers.',
      features: 'Two-piece co-ord, full-length cuff sleeves, matching trousers',
      imgs: ['./Products/Cordset/Long Sleeve Cordset/sleevecordset (5).jpeg', './Categories/cordset.jpg.jpeg']
    },
    {
      name: 'Pink Cuff Sleeve Long Co-ord Set', price: 55, sub: 'Premium Long Cordset', flag: '',
      sizes: ['M', 'L', 'XL', 'XXL'],
      desc: 'Elegant long co-ord set with full-length cuff sleeves — a relaxed top cut to pair with its matching trousers.',
      features: 'Two-piece co-ord, full-length cuff sleeves, matching trousers',
      imgs: ['./Products/Cordset/Long Sleeve Cordset/sleevecordset (4).jpeg', './Categories/cordset.jpg.jpeg']
    },
    /* --- PAYJAMS / NIGHTY / ROBES PLACEHOLDERS RETIRED ---
       The unsplash mock listings (Cloud Cotton Payjams AED 2699,
       Moon Petal Nighty AED 2399, Velvet Dusk Robe AED 2999) are
       pulled from the catalogue entirely; the Nightwear parent now
       stocks the real Pyjama Set edit below. */
    /* --- PYJAMA SET · Nightwear edit, 3 colours ---
       Supplier-locked SKUs NW001-NW003, sequential name-to-file
       mapping 1:1 (never re-order the array):
         NW001 Pink Geometric Ribbed Nightwear Set <- nightdress (1).jpeg
         NW002 Green Maze Ribbed Nightwear Set     <- nightdress (2).jpeg
         NW003 Peach Maze Ribbed Nightwear Set     <- nightdress (3).jpeg
       All AED 25 · grid face = clean name + price only (SKU
       suppressed; codes, specs and full-screen zoom live in the
       detail modal). */
    {
      name: 'Pink Geometric Ribbed Nightwear Set', price: 25, sub: 'Pyjama Set', flag: '',
      desc: 'A ribbed two-piece nightwear set in a soft pink geometric print — relaxed top and matching bottoms designed for effortless, breathable comfort.',
      fabric: 'Ribbed Fabric',
      fabricLabel: 'Material',
      sizeLabel: 'Free Size',
      features: 'Two-piece set, relaxed fit, breathable rib knit',
      imgs: ['./Products/Nightwear/nightdress (1).jpeg', './Categories/nightwear.jpg']
    },
    {
      name: 'Green Maze Ribbed Nightwear Set', price: 25, sub: 'Pyjama Set', flag: '',
      desc: 'A ribbed two-piece nightwear set in a fresh green maze print — relaxed top and matching bottoms designed for effortless, breathable comfort.',
      fabric: 'Ribbed Fabric',
      fabricLabel: 'Material',
      sizeLabel: 'Free Size',
      features: 'Two-piece set, relaxed fit, breathable rib knit',
      imgs: ['./Products/Nightwear/nightdress (2).jpeg', './Categories/nightwear.jpg']
    },
    {
      name: 'Peach Maze Ribbed Nightwear Set', price: 25, sub: 'Pyjama Set', flag: '',
      desc: 'A ribbed two-piece nightwear set in a warm peach maze print — relaxed top and matching bottoms designed for effortless, breathable comfort.',
      fabric: 'Ribbed Fabric',
      fabricLabel: 'Material',
      sizeLabel: 'Free Size',
      features: 'Two-piece set, relaxed fit, breathable rib knit',
      imgs: ['./Products/Nightwear/nightdress (3).jpeg', './Categories/nightwear.jpg']
    },
    /* --- MOJA JERSEY HIJABS · 12-piece edit, one size ---
       Supplier-locked SKUs MJ01-MJ12 (WhatsApp reference), EXACT
       file-index sequence, 1:1 (never re-order the array):
         MJ01 Burgundy     <- hijab (1).jpeg
         MJ02 Pearl Grey   <- hijab (2).jpeg
         MJ03 Rust         <- hijab (3).jpeg
         MJ04 Nude Beige   <- hijab (4).jpeg
         MJ05 Olive Gold   <- hijab (5).jpeg
         MJ06 Blush Pink   <- hijab (6).jpeg
         MJ07 Dusty Rose   <- hijab (7).jpeg
         MJ08 Sage Green   <- hijab (8).jpeg
         MJ09 Powder Blue  <- hijab (9).jpeg
         MJ10 Mocha        <- hijab (10).jpeg
         MJ11 Deep Teal    <- hijab (11).jpeg
         MJ12 Deep Violet  <- hijab (12).jpeg
       All AED 15 · grid face = clean colour name + price only ·
       branded title (MOJA Jersey Hijab – ...), SKU and full-screen
       zoom live in the modal. */
    { name: 'Burgundy',   price: 15, sub: 'Jersey Hijabs', flag: '', sizeLabel: 'One Size', imgs: ['./Products/Hijabs/Jersey Hijabs/hijab (1).jpeg', './Categories/hijabs.jpg'], desc: 'Crafted from ultra-soft, breathable jersey fabric with a flawless drape for all-day comfort and effortless styling.' },
    { name: 'Pearl Grey',  price: 15, sub: 'Jersey Hijabs', flag: '', sizeLabel: 'One Size', imgs: ['./Products/Hijabs/Jersey Hijabs/hijab (2).jpeg', './Categories/hijabs.jpg'], desc: 'Crafted from ultra-soft, breathable jersey fabric with a flawless drape for all-day comfort and effortless styling.' },
    { name: 'Rust',        price: 15, sub: 'Jersey Hijabs', flag: '', sizeLabel: 'One Size', imgs: ['./Products/Hijabs/Jersey Hijabs/hijab (3).jpeg', './Categories/hijabs.jpg'], desc: 'Crafted from ultra-soft, breathable jersey fabric with a flawless drape for all-day comfort and effortless styling.' },
    { name: 'Nude Beige',  price: 15, sub: 'Jersey Hijabs', flag: '', sizeLabel: 'One Size', imgs: ['./Products/Hijabs/Jersey Hijabs/hijab (4).jpeg', './Categories/hijabs.jpg'], desc: 'Crafted from ultra-soft, breathable jersey fabric with a flawless drape for all-day comfort and effortless styling.' },
    { name: 'Olive Gold',  price: 15, sub: 'Jersey Hijabs', flag: '', sizeLabel: 'One Size', imgs: ['./Products/Hijabs/Jersey Hijabs/hijab (5).jpeg', './Categories/hijabs.jpg'], desc: 'Crafted from ultra-soft, breathable jersey fabric with a flawless drape for all-day comfort and effortless styling.' },
    { name: 'Blush Pink',  price: 15, sub: 'Jersey Hijabs', flag: '', sizeLabel: 'One Size', imgs: ['./Products/Hijabs/Jersey Hijabs/hijab (6).jpeg', './Categories/hijabs.jpg'], desc: 'Crafted from ultra-soft, breathable jersey fabric with a flawless drape for all-day comfort and effortless styling.' },
    { name: 'Dusty Rose',  price: 15, sub: 'Jersey Hijabs', flag: '', sizeLabel: 'One Size', imgs: ['./Products/Hijabs/Jersey Hijabs/hijab (7).jpeg', './Categories/hijabs.jpg'], desc: 'Crafted from ultra-soft, breathable jersey fabric with a flawless drape for all-day comfort and effortless styling.' },
    { name: 'Sage Green',  price: 15, sub: 'Jersey Hijabs', flag: '', sizeLabel: 'One Size', imgs: ['./Products/Hijabs/Jersey Hijabs/hijab (8).jpeg', './Categories/hijabs.jpg'], desc: 'Crafted from ultra-soft, breathable jersey fabric with a flawless drape for all-day comfort and effortless styling.' },
    { name: 'Powder Blue', price: 15, sub: 'Jersey Hijabs', flag: '', sizeLabel: 'One Size', imgs: ['./Products/Hijabs/Jersey Hijabs/hijab (9).jpeg', './Categories/hijabs.jpg'], desc: 'Crafted from ultra-soft, breathable jersey fabric with a flawless drape for all-day comfort and effortless styling.' },
    { name: 'Mocha',       price: 15, sub: 'Jersey Hijabs', flag: '', sizeLabel: 'One Size', imgs: ['./Products/Hijabs/Jersey Hijabs/hijab (10).jpeg', './Categories/hijabs.jpg'], desc: 'Crafted from ultra-soft, breathable jersey fabric with a flawless drape for all-day comfort and effortless styling.' },
    { name: 'Deep Teal',   price: 15, sub: 'Jersey Hijabs', flag: '', sizeLabel: 'One Size', imgs: ['./Products/Hijabs/Jersey Hijabs/hijab (11).jpeg', './Categories/hijabs.jpg'], desc: 'Crafted from ultra-soft, breathable jersey fabric with a flawless drape for all-day comfort and effortless styling.' },
    { name: 'Deep Violet', price: 15, sub: 'Jersey Hijabs', flag: '', sizeLabel: 'One Size', imgs: ['./Products/Hijabs/Jersey Hijabs/hijab (12).jpeg', './Categories/hijabs.jpg'], desc: 'Crafted from ultra-soft, breathable jersey fabric with a flawless drape for all-day comfort and effortless styling.' },
    /* --- MOJA CHIFFON HIJABS · 10-piece edit, one size ---
       Supplier-locked SKUs SH001-SH010, EXACT file-index sequence,
       1:1 (never re-order the array):
         SH001 Dusty Mauve Shw <- chiffonhijabs (1).jpeg
         SH002 Coral Rose Shw  <- chiffonhijabs (2).jpeg
         SH003 Classic Red Shw <- chiffonhijabs (3).jpeg
         SH004 Deep Plum Shw   <- chiffonhijabs (4).jpeg
         SH005 Peach Nude Shw  <- chiffonhijabs (5).jpeg
         SH006 Soft Lilac Shw  <- chiffonhijabs (6).jpeg
         SH007 Rust Brown Shw  <- chiffonhijabs (7).jpeg
         SH008 Baby Pink Shw   <- chiffonhijabs (8).jpeg
         SH009 Caramel Shw     <- chiffonhijabs (9).jpeg
         SH010 Blush Pink Shw  <- chiffonhijabs (10).jpeg
       All AED 15 · grid face = clean name + price only · SKU and
       full-screen image zoom live in the modal. */
    { name: 'MOJA Dusty Mauve Shawl', price: 15, sub: 'Chiffon Hijabs', flag: '', sizeLabel: 'One Size', fabric: 'Chiffon', fabricLabel: 'Fabric', imgs: ['./Products/Hijabs/Chiffon Hijabs/chiffonhijabs (1).jpeg', './Categories/hijabs.jpg'], desc: 'Crafted from soft-pleated airy chiffon with a gentle sheen and fluid drape — light, elegant and effortless to style all day.' },
    { name: 'MOJA Coral Rose Shawl', price: 15, sub: 'Chiffon Hijabs', flag: '', sizeLabel: 'One Size', fabric: 'Chiffon', fabricLabel: 'Fabric', imgs: ['./Products/Hijabs/Chiffon Hijabs/chiffonhijabs (2).jpeg', './Categories/hijabs.jpg'], desc: 'Crafted from soft-pleated airy chiffon with a gentle sheen and fluid drape — light, elegant and effortless to style all day.' },
    { name: 'MOJA Classic Red Shawl', price: 15, sub: 'Chiffon Hijabs', flag: '', sizeLabel: 'One Size', fabric: 'Chiffon', fabricLabel: 'Fabric', imgs: ['./Products/Hijabs/Chiffon Hijabs/chiffonhijabs (3).jpeg', './Categories/hijabs.jpg'], desc: 'Crafted from soft-pleated airy chiffon with a gentle sheen and fluid drape — light, elegant and effortless to style all day.' },
    { name: 'MOJA Deep Plum Shawl', price: 15, sub: 'Chiffon Hijabs', flag: '', sizeLabel: 'One Size', fabric: 'Chiffon', fabricLabel: 'Fabric', imgs: ['./Products/Hijabs/Chiffon Hijabs/chiffonhijabs (4).jpeg', './Categories/hijabs.jpg'], desc: 'Crafted from soft-pleated airy chiffon with a gentle sheen and fluid drape — light, elegant and effortless to style all day.' },
    { name: 'MOJA Peach Nude Shawl', price: 15, sub: 'Chiffon Hijabs', flag: '', sizeLabel: 'One Size', fabric: 'Chiffon', fabricLabel: 'Fabric', imgs: ['./Products/Hijabs/Chiffon Hijabs/chiffonhijabs (5).jpeg', './Categories/hijabs.jpg'], desc: 'Crafted from soft-pleated airy chiffon with a gentle sheen and fluid drape — light, elegant and effortless to style all day.' },
    { name: 'MOJA Soft Lilac Shawl', price: 15, sub: 'Chiffon Hijabs', flag: '', sizeLabel: 'One Size', fabric: 'Chiffon', fabricLabel: 'Fabric', imgs: ['./Products/Hijabs/Chiffon Hijabs/chiffonhijabs (6).jpeg', './Categories/hijabs.jpg'], desc: 'Crafted from soft-pleated airy chiffon with a gentle sheen and fluid drape — light, elegant and effortless to style all day.' },
    { name: 'MOJA Rust Brown Shawl', price: 15, sub: 'Chiffon Hijabs', flag: '', sizeLabel: 'One Size', fabric: 'Chiffon', fabricLabel: 'Fabric', imgs: ['./Products/Hijabs/Chiffon Hijabs/chiffonhijabs (7).jpeg', './Categories/hijabs.jpg'], desc: 'Crafted from soft-pleated airy chiffon with a gentle sheen and fluid drape — light, elegant and effortless to style all day.' },
    { name: 'MOJA Baby Pink Shawl', price: 15, sub: 'Chiffon Hijabs', flag: '', sizeLabel: 'One Size', fabric: 'Chiffon', fabricLabel: 'Fabric', imgs: ['./Products/Hijabs/Chiffon Hijabs/chiffonhijabs (8).jpeg', './Categories/hijabs.jpg'], desc: 'Crafted from soft-pleated airy chiffon with a gentle sheen and fluid drape — light, elegant and effortless to style all day.' },
    { name: 'MOJA Caramel Shawl', price: 15, sub: 'Chiffon Hijabs', flag: '', sizeLabel: 'One Size', fabric: 'Chiffon', fabricLabel: 'Fabric', imgs: ['./Products/Hijabs/Chiffon Hijabs/chiffonhijabs (9).jpeg', './Categories/hijabs.jpg'], desc: 'Crafted from soft-pleated airy chiffon with a gentle sheen and fluid drape — light, elegant and effortless to style all day.' },
    { name: 'MOJA Blush Pink Shawl', price: 15, sub: 'Chiffon Hijabs', flag: '', sizeLabel: 'One Size', fabric: 'Chiffon', fabricLabel: 'Fabric', imgs: ['./Products/Hijabs/Chiffon Hijabs/chiffonhijabs (10).jpeg', './Categories/hijabs.jpg'], desc: 'Crafted from soft-pleated airy chiffon with a gentle sheen and fluid drape — light, elegant and effortless to style all day.' },
    /* Moonlight Shimmer Hijab (AED 1350 unsplash mock) and Meadow Printed
       Hijab (AED 900) remain retired mock listings. The Shimmer Hijab and
       Printed Hijab sub-categories are active placeholders with no stocked
       pieces until real products are added in Admin. */
    /* --- WOMEN'S PRAYER DRESSES · lace-cuff edit, 7 colourways ---
       Supplier-locked SKUs, EXACT sequence (never re-order). Image
       files are NOT stored in SKU order — visually audited and
       colour-locked per SKU, so the photo always matches the name:
         A01 Navy Blue      <- prayerwear (6).jpeg
         A02 Dusty Lavender <- prayerwear (5).jpeg
         A03 Light Khaki    <- prayerwear (7).jpeg
         A04 Pure White     <- prayerwear (1).jpeg
         A05 Ivory Dawn     <- prayerwear (2).jpeg
         A06 Rose Petal     <- prayerwear (3).jpeg
         A07 Aqua Tranquil  <- prayerwear (4).jpeg
       All AED 45 · grid face = name + price only · SKU, material
       description and full-screen zoom live in the detail modal. */
    {
      name: "Women's Lace Cuff Prayer Dress – Navy Blue", price: 45, sub: "Adult Prayer Dress", flag: 'BEST SELLER',
      desc: 'Flowy and soft premium material designed for comfortable prayer wear.',
      fabric: 'Premium Soft Fabric',
      fabricLabel: 'Material',
      sizeLabel: 'Free Size',
      features: 'Elegant lace cuffs, breathable premium fabric',
      imgs: ['./Products/Prayer Wear/prayerwear (6).jpeg', './Categories/prayerwear.jpg']
    },
    {
      name: "Women's Lace Cuff Prayer Dress – Dusty Lavender", price: 45, sub: "Adult Prayer Dress", flag: '',
      desc: 'Flowy and soft premium material designed for comfortable prayer wear.',
      fabric: 'Premium Soft Fabric',
      fabricLabel: 'Material',
      sizeLabel: 'Free Size',
      features: 'Elegant lace cuffs, breathable premium fabric',
      imgs: ['./Products/Prayer Wear/prayerwear (5).jpeg', './Categories/prayerwear.jpg']
    },
    {
      name: "Women's Lace Cuff Prayer Dress – Light Khaki", price: 45, sub: "Adult Prayer Dress", flag: 'NEW',
      desc: 'Flowy and soft premium material designed for comfortable prayer wear.',
      fabric: 'Premium Soft Fabric',
      fabricLabel: 'Material',
      sizeLabel: 'Free Size',
      features: 'Elegant lace cuffs, breathable premium fabric',
      imgs: ['./Products/Prayer Wear/prayerwear (7).jpeg', './Categories/prayerwear.jpg']
    },
    {
      name: "Women's Lace Cuff Prayer Dress – Pure White", price: 45, sub: "Adult Prayer Dress", flag: '',
      desc: 'Flowy and soft premium material designed for comfortable prayer wear.',
      fabric: 'Premium Soft Fabric',
      fabricLabel: 'Material',
      sizeLabel: 'Free Size',
      features: 'Elegant lace cuffs, breathable premium fabric',
      imgs: ['./Products/Prayer Wear/prayerwear (1).jpeg', './Categories/prayerwear.jpg']
    },
    {
      name: "Women's Lace Cuff Prayer Dress – Ivory Dawn", price: 45, sub: "Adult Prayer Dress", flag: '',
      desc: 'Flowy and soft premium material designed for comfortable prayer wear.',
      fabric: 'Premium Soft Fabric',
      fabricLabel: 'Material',
      sizeLabel: 'Free Size',
      features: 'Elegant lace cuffs, breathable premium fabric',
      imgs: ['./Products/Prayer Wear/prayerwear (2).jpeg', './Categories/prayerwear.jpg']
    },
    {
      name: "Women's Lace Cuff Prayer Dress – Rose Petal", price: 45, sub: "Adult Prayer Dress", flag: '',
      desc: 'Flowy and soft premium material designed for comfortable prayer wear.',
      fabric: 'Premium Soft Fabric',
      fabricLabel: 'Material',
      sizeLabel: 'Free Size',
      features: 'Elegant lace cuffs, breathable premium fabric',
      imgs: ['./Products/Prayer Wear/prayerwear (3).jpeg', './Categories/prayerwear.jpg']
    },
    {
      name: "Women's Lace Cuff Prayer Dress – Aqua Tranquil", price: 45, sub: "Adult Prayer Dress", flag: '',
      desc: 'Flowy and soft premium material designed for comfortable prayer wear.',
      fabric: 'Premium Soft Fabric',
      fabricLabel: 'Material',
      sizeLabel: 'Free Size',
      features: 'Elegant lace cuffs, breathable premium fabric',
      imgs: ['./Products/Prayer Wear/prayerwear (4).jpeg', './Categories/prayerwear.jpg']
    },
    /* --- KIDS PRAYER WEAR · lace-cuff edit, ages 9-14, 3 colourways ---
       Supplier-locked SKUs, EXACT sequence (never re-order). Image
       files are NOT stored in SKU order — visually audited and
       colour-locked per SKU, same mixed order as the adult series:
         K01 Navy Blue      <- kidsprayerwear9to14 (1).jpeg
         K02 Dusty Lavender <- kidsprayerwear9to14 (3).jpeg
         K03 Light Khaki    <- kidsprayerwear9to14 (2).jpeg
       All AED 35 · grid face = name + price only · SKU, material
       description, age group and full-screen zoom live in the modal. */
    {
      name: "Girls' Lace Cuff Prayer Dress – Navy Blue", price: 35, sub: 'Kids Prayer Wear', flag: '',
      desc: 'Flowy and soft premium material designed for kids prayer wear.',
      fabric: 'Premium Soft Fabric',
      fabricLabel: 'Material',
      sizeLabel: 'Free Size',
      age: '9-14 years',
      ageGroup: '9-14',
      features: 'Elegant lace cuffs, breathable premium fabric',
      imgs: ['./Products/Prayer Wear/Kids Prayer wear/kids9to14/kidsprayerwear9to14 (1).jpeg', './Categories/prayerwear.jpg']
    },
    {
      name: "Girls' Lace Cuff Prayer Dress – Dusty Lavender", price: 35, sub: 'Kids Prayer Wear', flag: '',
      desc: 'Flowy and soft premium material designed for kids prayer wear.',
      fabric: 'Premium Soft Fabric',
      fabricLabel: 'Material',
      sizeLabel: 'Free Size',
      age: '9-14 years',
      ageGroup: '9-14',
      features: 'Elegant lace cuffs, breathable premium fabric',
      imgs: ['./Products/Prayer Wear/Kids Prayer wear/kids9to14/kidsprayerwear9to14 (3).jpeg', './Categories/prayerwear.jpg']
    },
    {
      name: "Girls' Lace Cuff Prayer Dress – Light Khaki", price: 35, sub: 'Kids Prayer Wear', flag: '',
      desc: 'Flowy and soft premium material designed for kids prayer wear.',
      fabric: 'Premium Soft Fabric',
      fabricLabel: 'Material',
      sizeLabel: 'Free Size',
      age: '9-14 years',
      ageGroup: '9-14',
      features: 'Elegant lace cuffs, breathable premium fabric',
      imgs: ['./Products/Prayer Wear/Kids Prayer wear/kids9to14/kidsprayerwear9to14 (2).jpeg', './Categories/prayerwear.jpg']
    },
    /* --- KIDS PRAYER WEAR · toddler edit, ages 3-4, 3 colourways ---
       Supplier-locked SKUs, EXACT sequence (never re-order). Image
       files are NOT stored in SKU order — visually audited and
       colour-locked per SKU:
         T01 Lime Green  <- kidsprayerwear3to4 (2).jpeg
         T02 Coral Pink  <- kidsprayerwear3to4 (3).jpeg
         T03 Beige       <- kidsprayerwear3to4 (1).jpeg
       All AED 35 · grid face = name + price only · SKU, design
       description, age group and full-screen zoom live in the modal. */
    {
      name: 'Toddler Lace Prayer Dress – Lime Green', price: 35, sub: 'Kids Prayer Wear', flag: '',
      desc: 'Full-length, straight-cut prayer dress with attached head covering, lace chest detail, and elasticated lace cuffs.',
      fabric: 'Premium Soft Fabric',
      fabricLabel: 'Material',
      sizeLabel: 'Free Size',
      age: '3-4 Years',
      ageGroup: '3-4',
      features: 'Elegant lace cuffs, breathable premium fabric',
      imgs: ['./Products/Prayer Wear/Kids Prayer wear/kids3to4/kidsprayerwear3to4 (2).jpeg', './Categories/prayerwear.jpg']
    },
    {
      name: 'Toddler Lace Prayer Dress – Coral Pink', price: 35, sub: 'Kids Prayer Wear', flag: '',
      desc: 'Full-length, straight-cut prayer dress with attached head covering, lace chest detail, and elasticated lace cuffs.',
      fabric: 'Premium Soft Fabric',
      fabricLabel: 'Material',
      sizeLabel: 'Free Size',
      age: '3-4 Years',
      ageGroup: '3-4',
      features: 'Elegant lace cuffs, breathable premium fabric',
      imgs: ['./Products/Prayer Wear/Kids Prayer wear/kids3to4/kidsprayerwear3to4 (3).jpeg', './Categories/prayerwear.jpg']
    },
    {
      name: 'Toddler Lace Prayer Dress – Beige', price: 35, sub: 'Kids Prayer Wear', flag: '',
      desc: 'Full-length, straight-cut prayer dress with attached head covering, lace chest detail, and elasticated lace cuffs.',
      fabric: 'Premium Soft Fabric',
      fabricLabel: 'Material',
      sizeLabel: 'Free Size',
      age: '3-4 Years',
      ageGroup: '3-4',
      features: 'Elegant lace cuffs, breathable premium fabric',
      imgs: ['./Products/Prayer Wear/Kids Prayer wear/kids3to4/kidsprayerwear3to4 (1).jpeg', './Categories/prayerwear.jpg']
    },
    /* --- KIDS PRAYER WEAR · lace-cuff edit, ages 5-6, 4 colourways ---
       Supplier-locked SKUs, EXACT sequence (never re-order). Image
       files are NOT stored in SKU order — visually audited and
       colour-locked per SKU against the kids5to6 folder contents:
          FAE-PD-56-01 Coral Pink   <- kidsprayerwear5to6 (2).jpeg
          FAE-PD-56-02 Lime Green   <- kidsprayerwear5to6 (4).jpeg
          FAE-PD-56-03 Light Grey   <- kidsprayerwear5to6 (1).jpeg
          FAE-PD-56-04 Slate Grey   <- kidsprayerwear5to6 (3).jpeg
       All AED 35 · grid face = name + price only · SKU, material
       description, age group and full-screen zoom live in the modal. */
    {
      name: "Girls' Lace Prayer Dress – Coral Pink", price: 35, sub: 'Kids Prayer Wear', flag: '',
      desc: 'Full-length, straight-cut prayer dress with attached head covering, lace chest detail, and elasticated lace cuffs.',
      fabric: 'Premium Soft Fabric',
      fabricLabel: 'Material',
      sizeLabel: 'Free Size',
      age: '5-6 Years',
      ageGroup: '5-6',
      features: 'Elegant lace cuffs, breathable premium fabric',
      imgs: ['./Products/Prayer Wear/Kids Prayer wear/kids5to6/kidsprayerwear5to6 (2).jpeg', './Categories/prayerwear.jpg']
    },
    {
      name: "Girls' Lace Prayer Dress – Lime Green", price: 35, sub: 'Kids Prayer Wear', flag: '',
      desc: 'Full-length, straight-cut prayer dress with attached head covering, lace chest detail, and elasticated lace cuffs.',
      fabric: 'Premium Soft Fabric',
      fabricLabel: 'Material',
      sizeLabel: 'Free Size',
      age: '5-6 Years',
      ageGroup: '5-6',
      features: 'Elegant lace cuffs, breathable premium fabric',
      imgs: ['./Products/Prayer Wear/Kids Prayer wear/kids5to6/kidsprayerwear5to6 (4).jpeg', './Categories/prayerwear.jpg']
    },
    {
      name: "Girls' Lace Prayer Dress – Light Grey", price: 35, sub: 'Kids Prayer Wear', flag: '',
      desc: 'Full-length, straight-cut prayer dress with attached head covering, lace chest detail, and elasticated lace cuffs.',
      fabric: 'Premium Soft Fabric',
      fabricLabel: 'Material',
      sizeLabel: 'Free Size',
      age: '5-6 Years',
      ageGroup: '5-6',
      features: 'Elegant lace cuffs, breathable premium fabric',
      imgs: ['./Products/Prayer Wear/Kids Prayer wear/kids5to6/kidsprayerwear5to6 (1).jpeg', './Categories/prayerwear.jpg']
    },
    {
      name: "Girls' Lace Prayer Dress – Slate Grey", price: 35, sub: 'Kids Prayer Wear', flag: '',
      desc: 'Full-length, straight-cut prayer dress with attached head covering, lace chest detail, and elasticated lace cuffs.',
      fabric: 'Premium Soft Fabric',
      fabricLabel: 'Material',
      sizeLabel: 'Free Size',
      age: '5-6 Years',
      ageGroup: '5-6',
      features: 'Elegant lace cuffs, breathable premium fabric',
      imgs: ['./Products/Prayer Wear/Kids Prayer wear/kids5to6/kidsprayerwear5to6 (3).jpeg', './Categories/prayerwear.jpg']
    },
    /* --- KIDS PRAYER WEAR · lace-cuff edit, ages 7-8, 3 colourways ---
       Supplier-locked SKUs, EXACT sequence (never re-order). Image
       files are NOT stored in SKU order — colour-locked per SKU:
          FAE-PD-78-01 Turquoise Blue <- kidsprayerwear7to8 (1).jpeg
          FAE-PD-78-02 Coral Pink     <- kidsprayerwear7to8 (3).jpeg
          FAE-PD-78-03 Olive Green    <- kidsprayerwear7to8 (2).jpeg
       All AED 35 · grid face = name + price only · SKU, material
       description, age group and full-screen zoom live in the modal.
       SKUs are declared on the product because "Coral Pink" also
       exists in the 5-6 bracket — name-keyed overrides would collide. */
    {
      name: "Girls' Lace Prayer Dress – Turquoise Blue", price: 35, sub: 'Kids Prayer Wear', flag: '',
      sku: 'FAE-PD-78-01',
      desc: 'Full-length, straight-cut prayer dress with attached head covering, lace chest detail, and elasticated lace cuffs.',
      fabric: 'Premium Soft Fabric',
      fabricLabel: 'Material',
      sizeLabel: 'Free Size',
      age: '7-8 Years',
      ageGroup: '7-8',
      features: 'Elegant lace cuffs, breathable premium fabric',
      imgs: ['./Products/Prayer Wear/Kids Prayer wear/kids7to8/kidsprayerwear7to8 (1).jpeg', './Categories/prayerwear.jpg']
    },
    {
      name: "Girls' Lace Prayer Dress – Coral Pink", price: 35, sub: 'Kids Prayer Wear', flag: '',
      sku: 'FAE-PD-78-02',
      desc: 'Full-length, straight-cut prayer dress with attached head covering, lace chest detail, and elasticated lace cuffs.',
      fabric: 'Premium Soft Fabric',
      fabricLabel: 'Material',
      sizeLabel: 'Free Size',
      age: '7-8 Years',
      ageGroup: '7-8',
      features: 'Elegant lace cuffs, breathable premium fabric',
      imgs: ['./Products/Prayer Wear/Kids Prayer wear/kids7to8/kidsprayerwear7to8 (3).jpeg', './Categories/prayerwear.jpg']
    },
    {
      name: "Girls' Lace Prayer Dress – Olive Green", price: 35, sub: 'Kids Prayer Wear', flag: '',
      sku: 'FAE-PD-78-03',
      desc: 'Full-length, straight-cut prayer dress with attached head covering, lace chest detail, and elasticated lace cuffs.',
      fabric: 'Premium Soft Fabric',
      fabricLabel: 'Material',
      sizeLabel: 'Free Size',
      age: '7-8 Years',
      ageGroup: '7-8',
      features: 'Elegant lace cuffs, breathable premium fabric',
      imgs: ['./Products/Prayer Wear/Kids Prayer wear/kids7to8/kidsprayerwear7to8 (2).jpeg', './Categories/prayerwear.jpg']
    },
    /* Silk Sleeve Covers (FA-SC) and Gilt Edge Handbag retirements —
       both pulled from the catalogue by supplier, entries deleted;
       the grid/count/write surfaces recompute automatically. */
    /* --- TIE BACK CAPS · 9-piece edit, free size, Jersey Cotton ---
       Supplier-locked SKUs TC001-TC009, EXACT file-index sequence,
       1:1 (never re-order the array). Previously mis-keyed TC006-
       TC009/TC011 — re-indexed cleanly to TC001-TC009:
         TC001 Mocha Brown    <- otheraccessories (1).jpeg
         TC002 Oak Brown      <- otheraccessories (2).jpeg
         TC003 Antique Brown  <- otheraccessories (3).jpeg
         TC004 Beige Cream    <- otheraccessories (4).jpeg
         TC005 Dusty Brown    <- otheraccessories (5).jpeg
         TC006 Opera Mauve    <- otheraccessories (6).jpeg
         TC007 Rouge Pink     <- otheraccessories (7).jpeg
         TC008 Baby Pink      <- otheraccessories (8).jpeg
         TC009 Peacock        <- otheraccessories (9).jpeg
       All AED 10, Jersey Cotton · grid face = name + material + price
       only · SKU and full-screen image zoom live in the modal. */
    { name: 'MOJA Mocha Brown Tie Back Cap', price: 10, sub: 'Other Accessories', flag: '', fabric: 'Jersey Cotton', fabricLabel: 'Material', imgs: ['./Products/Accessories/Other Accessories/otheraccessories (1).jpeg', './Categories/accessories.jpg.jpeg'], desc: 'Soft Jersey Cotton tie back cap with a snug, stretchable fit — breathable, secure and easy to tie for all-day comfort.' },
    { name: 'MOJA Oak Brown Tie Back Cap', price: 10, sub: 'Other Accessories', flag: '', fabric: 'Jersey Cotton', fabricLabel: 'Material', imgs: ['./Products/Accessories/Other Accessories/otheraccessories (2).jpeg', './Categories/accessories.jpg.jpeg'], desc: 'Soft Jersey Cotton tie back cap with a snug, stretchable fit — breathable, secure and easy to tie for all-day comfort.' },
    { name: 'MOJA Antique Brown Tie Back Cap', price: 10, sub: 'Other Accessories', flag: '', fabric: 'Jersey Cotton', fabricLabel: 'Material', imgs: ['./Products/Accessories/Other Accessories/otheraccessories (3).jpeg', './Categories/accessories.jpg.jpeg'], desc: 'Soft Jersey Cotton tie back cap with a snug, stretchable fit — breathable, secure and easy to tie for all-day comfort.' },
    { name: 'MOJA Beige Cream Tie Back Cap', price: 10, sub: 'Other Accessories', flag: '', fabric: 'Jersey Cotton', fabricLabel: 'Material', imgs: ['./Products/Accessories/Other Accessories/otheraccessories (4).jpeg', './Categories/accessories.jpg.jpeg'], desc: 'Soft Jersey Cotton tie back cap with a snug, stretchable fit — breathable, secure and easy to tie for all-day comfort.' },
    { name: 'MOJA Dusty Brown Tie Back Cap', price: 10, sub: 'Other Accessories', flag: '', fabric: 'Jersey Cotton', fabricLabel: 'Material', imgs: ['./Products/Accessories/Other Accessories/otheraccessories (5).jpeg', './Categories/accessories.jpg.jpeg'], desc: 'Soft Jersey Cotton tie back cap with a snug, stretchable fit — breathable, secure and easy to tie for all-day comfort.' },
    { name: 'MOJA Opera Mauve Tie Back Cap', price: 10, sub: 'Other Accessories', flag: '', fabric: 'Jersey Cotton', fabricLabel: 'Material', imgs: ['./Products/Accessories/Other Accessories/otheraccessories (6).jpeg', './Categories/accessories.jpg.jpeg'], desc: 'Soft Jersey Cotton tie back cap with a snug, stretchable fit — breathable, secure and easy to tie for all-day comfort.' },
    { name: 'MOJA Rouge Pink Tie Back Cap', price: 10, sub: 'Other Accessories', flag: '', fabric: 'Jersey Cotton', fabricLabel: 'Material', imgs: ['./Products/Accessories/Other Accessories/otheraccessories (7).jpeg', './Categories/accessories.jpg.jpeg'], desc: 'Soft Jersey Cotton tie back cap with a snug, stretchable fit — breathable, secure and easy to tie for all-day comfort.' },
    { name: 'MOJA Baby Pink Tie Back Cap', price: 10, sub: 'Other Accessories', flag: '', fabric: 'Jersey Cotton', fabricLabel: 'Material', imgs: ['./Products/Accessories/Other Accessories/otheraccessories (8).jpeg', './Categories/accessories.jpg.jpeg'], desc: 'Soft Jersey Cotton tie back cap with a snug, stretchable fit — breathable, secure and easy to tie for all-day comfort.' },
    { name: 'MOJA Peacock Tie Back Cap', price: 10, sub: 'Other Accessories', flag: '', fabric: 'Jersey Cotton', fabricLabel: 'Material', imgs: ['./Products/Accessories/Other Accessories/otheraccessories (9).jpeg', './Categories/accessories.jpg.jpeg'], desc: 'Soft Jersey Cotton tie back cap with a snug, stretchable fit — breathable, secure and easy to tie for all-day comfort.' },
    /* --- SLEEVE COVERS · rehired sub, 3-piece edit, free size ---
       Supplier-locked SKUs SS001-SS003, sequential name-to-file
       mapping 1:1 (never re-order the array):
         SS001 Cream Shoulder Sleeve Inner      <- sleevecovers (1).jpeg
         SS002 Pure White Shoulder Sleeve Inner <- sleevecovers (2).jpeg
         SS003 Nude Skin Shoulder Sleeve Inner  <- sleevecovers (3).jpeg
       All AED 10 · grid face = clean name + "Free Size" chip + price
       only · SKU and full-screen image zoom live in the modal.
       NOTE: the on-disk supplier files are "sleevecovers (n).jpeg"
       (without the "tc") — the exact disk names win over the sheet's
       "sleevetcovers" spelling. */
    { name: 'Cream Shoulder Sleeve Inner', price: 10, sub: 'Sleeve Covers', flag: '', sizeLabel: 'Free Size', showFaceSize: true, imgs: ['./Products/Accessories/Sleeve Covers/sleevecovers (1).jpeg', './Categories/accessories.jpg.jpeg'], desc: 'A discreet shoulder sleeve inner that keeps the silhouette smooth beneath any abaya or kaftan — soft on the skin, breathable through the day, and fully washable.' },
    { name: 'Pure White Shoulder Sleeve Inner', price: 10, sub: 'Sleeve Covers', flag: '', sizeLabel: 'Free Size', showFaceSize: true, imgs: ['./Products/Accessories/Sleeve Covers/sleevecovers (2).jpeg', './Categories/accessories.jpg.jpeg'], desc: 'A pure white shoulder sleeve inner that keeps the silhouette smooth beneath any abaya or kaftan — soft on the skin, breathable through the day, and fully washable.' },
    { name: 'Nude Skin Shoulder Sleeve Inner', price: 10, sub: 'Sleeve Covers', flag: '', sizeLabel: 'Free Size', showFaceSize: true, imgs: ['./Products/Accessories/Sleeve Covers/sleevecovers (3).jpeg', './Categories/accessories.jpg.jpeg'], desc: 'A nude skin-tone shoulder sleeve inner that keeps the silhouette smooth beneath any abaya or kaftan — soft on the skin, breathable through the day, and fully washable.' },
    /* Sunrise Pattupaavada (AED 2600 placeholder over the generic
       kidscollection image) retired — the real supplier-locked
       PP001-PP008 Pattu Pavada series below now stocks the sub. */
    /* --- PATTUPAVADA · 3-6 Years · supplier-locked PP001-PP004 series ---
       Exact name-to-file mapping, sequential 1:1 (never re-order the
       array). All AED 29 · grid face = clean name + price only ·
       SKU, age group, specs and full-screen zoom live in the modal. */
    {
      name: 'Royal Blue Kasavu Pattu Pavada', price: 29, sub: 'Pattupaavada', flag: '',
      desc: 'A traditional kasavu pattu pavada cut for little ones — soft cotton weave, an elasticated comfort waist and a gracefully flared skirt.',
      fabric: 'Kasavu Cotton',
      fabricLabel: 'Material',
      sizeLabel: 'Free Size',
      age: '3-6 Years',
      ageGroup: '3-6',
      features: 'Kasavu weave, elasticated comfort waist, easy movement',
      imgs: ['./Products/Kids/Pattupavada/pattupavada3to6/pattupavada3to6 (1).jpeg', './Categories/kids.jpg.jpeg']
    },
    {
      name: 'Rose Pink Kasavu Pattu Pavada', price: 29, sub: 'Pattupaavada', flag: '',
      desc: 'A traditional kasavu pattu pavada cut for little ones — soft cotton weave, an elasticated comfort waist and a gracefully flared skirt.',
      fabric: 'Kasavu Cotton',
      fabricLabel: 'Material',
      sizeLabel: 'Free Size',
      age: '3-6 Years',
      ageGroup: '3-6',
      features: 'Kasavu weave, elasticated comfort waist, easy movement',
      imgs: ['./Products/Kids/Pattupavada/pattupavada3to6/pattupavada3to6 (2).jpeg', './Categories/kids.jpg.jpeg']
    },
    {
      name: 'Emerald Checks Kasavu Pattu Pavada', price: 29, sub: 'Pattupaavada', flag: '',
      desc: 'A check-woven kasavu pattu pavada for little ones — a crisp emerald check pattern over soft cotton, with an elasticated comfort waist.',
      fabric: 'Kasavu Cotton with Checks',
      fabricLabel: 'Material',
      sizeLabel: 'Free Size',
      age: '3-6 Years',
      ageGroup: '3-6',
      features: 'Emerald check weave, elasticated comfort waist, easy movement',
      imgs: ['./Products/Kids/Pattupavada/pattupavada3to6/pattupavada3to6 (3).jpeg', './Categories/kids.jpg.jpeg']
    },
    {
      name: 'Emerald Motif Kasavu Pattu Pavada', price: 29, sub: 'Pattupaavada', flag: '',
      desc: 'A motif-woven kasavu pattu pavada for little ones — traditional emerald motifs over soft cotton, with an elasticated comfort waist.',
      fabric: 'Kasavu Cotton with Motif',
      fabricLabel: 'Material',
      sizeLabel: 'Free Size',
      age: '3-6 Years',
      ageGroup: '3-6',
      features: 'Woven emerald motifs, elasticated comfort waist, easy movement',
      imgs: ['./Products/Kids/Pattupavada/pattupavada3to6/pattupavada3to6 (4).jpeg', './Categories/kids.jpg.jpeg']
    },
    /* --- PATTUPAVADA · 2-3 Years · supplier-locked PP005-PP008 series ---
       Exact name-to-file mapping, sequential 1:1 (never re-order the
       array). All AED 29 · grid face = clean name + price only ·
       SKU, age group, specs and full-screen zoom live in the modal. */
    {
      name: 'Sky Blue Kasavu Pattu Pavada', price: 29, sub: 'Pattupaavada', flag: '',
      desc: 'A traditional kasavu pattu pavada cut for little ones — soft cotton weave, an elasticated comfort waist and a gracefully flared skirt.',
      fabric: 'Kasavu Cotton',
      fabricLabel: 'Material',
      sizeLabel: 'Free Size',
      age: '2-3 Years',
      ageGroup: '2-3',
      features: 'Kasavu weave, elasticated comfort waist, easy movement',
      imgs: ['./Products/Kids/Pattupavada/pattupavada2to3/pattupavada2to3 (1).jpeg', './Categories/kids.jpg.jpeg']
    },
    {
      name: 'Coral Kasavu Pattu Pavada', price: 29, sub: 'Pattupaavada', flag: '',
      desc: 'A traditional kasavu pattu pavada cut for little ones — soft cotton weave, an elasticated comfort waist and a gracefully flared skirt.',
      fabric: 'Kasavu Cotton',
      fabricLabel: 'Material',
      sizeLabel: 'Free Size',
      age: '2-3 Years',
      ageGroup: '2-3',
      features: 'Kasavu weave, elasticated comfort waist, easy movement',
      imgs: ['./Products/Kids/Pattupavada/pattupavada2to3/pattupavada2to3 (2).jpeg', './Categories/kids.jpg.jpeg']
    },
    {
      name: 'Aqua Brocade Pattu Pavada', price: 29, sub: 'Pattupaavada', flag: '',
      desc: 'A festive brocade-accented pattu pavada for little ones — rich woven detailing over soft cotton, with an elasticated comfort waist.',
      fabric: 'Kasavu Cotton with Brocade',
      fabricLabel: 'Material',
      sizeLabel: 'Free Size',
      age: '2-3 Years',
      ageGroup: '2-3',
      features: 'Brocade detailing, elasticated comfort waist, easy movement',
      imgs: ['./Products/Kids/Pattupavada/pattupavada2to3/pattupavada2to3 (3).jpeg', './Categories/kids.jpg.jpeg']
    },
    {
      name: 'Royal Blue Border Pattu Pavada', price: 29, sub: 'Pattupaavada', flag: '',
      desc: 'A border-trimmed kasavu pattu pavada for little ones — a contrast woven border over soft cotton, with an elasticated comfort waist.',
      fabric: 'Kasavu Cotton with Border',
      fabricLabel: 'Material',
      sizeLabel: 'Free Size',
      age: '2-3 Years',
      ageGroup: '2-3',
      features: 'Contrast woven border, elasticated comfort waist, easy movement',
      imgs: ['./Products/Kids/Pattupavada/pattupavada2to3/pattupavada2to3 (4).jpeg', './Categories/kids.jpg.jpeg']
    },
    /* --- KIDS FROCKS · supplier-locked KF001–KF004 series ---
       Exact name-to-file mapping. Price is fixed at AED 25 across the
       whole series (KF001–KF004); SKU, specs and full-screen zoom
       live in the detail modal. */
    {
      name: 'Colour Splash Kids Frock', price: 25, sub: 'Frocks', flag: 'NEW',
      desc: 'A playful, comfortable kids frock finished with a soft lining — exact design details to be confirmed.',
      fabric: 'Premium Soft Fabric',
      fabricLabel: 'Material',
      sizeLabel: 'Free Size',
      features: 'Comfort-fit silhouette, soft lining, easy movement',
      imgs: ['./Products/Kids/Frocks/kidsfrocks (1).jpeg', './Categories/kids.jpg.jpeg']
    },
    {
      name: 'Blush Stripe Kids Frock', price: 25, sub: 'Frocks', flag: 'NEW',
      desc: 'A playful, comfortable kids frock finished with a soft lining — exact design details to be confirmed.',
      fabric: 'Premium Soft Fabric',
      fabricLabel: 'Material',
      sizeLabel: 'Free Size',
      features: 'Comfort-fit silhouette, soft lining, easy movement',
      imgs: ['./Products/Kids/Frocks/kidsfrocks (2).jpeg', './Categories/kids.jpg.jpeg']
    },
    {
      name: 'Terracotta Stripe Kids Frock', price: 25, sub: 'Frocks', flag: 'NEW',
      desc: 'A playful, comfortable kids frock finished with a soft lining — exact design details to be confirmed.',
      fabric: 'Premium Soft Fabric',
      fabricLabel: 'Material',
      sizeLabel: 'Free Size',
      features: 'Comfort-fit silhouette, soft lining, easy movement',
      imgs: ['./Products/Kids/Frocks/kidsfrocks (3).jpeg', './Categories/kids.jpg.jpeg']
    },
    {
      name: 'Emerald Ikat Kids Frock', price: 25, sub: 'Frocks', flag: 'NEW',
      desc: 'A playful, comfortable kids frock finished with a soft lining — exact design details to be confirmed.',
      fabric: 'Premium Soft Fabric',
      fabricLabel: 'Material',
      sizeLabel: 'Free Size',
      features: 'Comfort-fit silhouette, soft lining, easy movement',
      imgs: ['./Products/Kids/Frocks/kidsfrocks (4).jpeg', './Categories/kids.jpg.jpeg']
    }
    /* Petit Prince Set (AED 2200 unsplash mock) retired — the 'Kids
       Sets' sub had no real stocked pieces and is retired with it. */
  ];

  /* Attach path-derived filter keys to every static entry before the
     grid renders; product names, prices, images and other metadata
     are left exactly as declared. */
  PRODUCT_SET.forEach((product) => applyPathDerivedFilterKeys(product));

  /* ============================================================
     SKU REGISTRY — internal codes, assigned by ONE writer pass so
     numbers are stable across sessions (array order + per-sub
     counters). The code travels on each card via data-sku but the
     card face NEVER prints it: only the product detail modal
     reveals it, cleanly beneath the price line.
     ============================================================ */
  const SKU_PREFIX_BY_SUB = {
    'Kaftan Tops': 'FA-KT', 'Kaftan Cordset': 'FA-KC', 'Maternity Kaftan': 'FA-KN',
    'Kaftan Shirt': 'FA-KX', 'Maternity Anarkali': 'FA-AN', 'Maxi Dress': 'FA-MD',
    'Aura Cross Cut Cordset': 'FA-AU', 'Premium Short Cordset': 'FA-PC', 'Premium Long Cordset': 'FA-SL',
    'Pyjama Set': 'NW', 'Night Gowns': 'NG',
    'Jersey Hijabs': 'FA-JH', 'Chiffon Hijabs': 'FA-CH',
    'Shimmer Hijab': 'FA-SM', 'Printed Hijab': 'FA-PR',
    'Adult Prayer Dress': 'FA-PD', 'Kids Prayer Wear': 'FA-KW',
    'Other Accessories': 'FA-OA', 'Pattupaavada': 'FA-PP',
    'Sleeve Covers': 'SS',
    'Frocks': 'KF'
  };
  (function assignSkus() {
    /* supplier-MAPPED codes win: MOJA Jersey Hijabs carry their own
       MJ01–MJ12 series (colour-locked, as supplied) and the Kaftan
       Tops edit its own KF001–KF005 series (WhatsApp reference) */
    const SKU_OVERRIDES = {
      'Burgundy': 'MJ01', 'Pearl Grey': 'MJ02', 'Rust': 'MJ03', 'Nude Beige': 'MJ04',
      'Olive Gold': 'MJ05', 'Blush Pink': 'MJ06', 'Dusty Rose': 'MJ07', 'Sage Green': 'MJ08',
      'Powder Blue': 'MJ09', 'Mocha': 'MJ10', 'Deep Teal': 'MJ11', 'Deep Violet': 'MJ12',
      /* supplier-locked MOJA Chiffon Hijabs series — EXACT codes,
         SH001-SH010, sequential name-to-file mapping (chiffonhijabs
         files 1-10, never re-order the array) */
      'MOJA Dusty Mauve Shawl': 'SH001',
      'MOJA Coral Rose Shawl': 'SH002',
      'MOJA Classic Red Shawl': 'SH003',
      'MOJA Deep Plum Shawl': 'SH004',
      'MOJA Peach Nude Shawl': 'SH005',
      'MOJA Soft Lilac Shawl': 'SH006',
      'MOJA Rust Brown Shawl': 'SH007',
      'MOJA Baby Pink Shawl': 'SH008',
      'MOJA Caramel Shawl': 'SH009',
      'MOJA Blush Pink Shawl': 'SH010',
      /* supplier-locked MOJA Tie Back Caps series — EXACT codes,
         TC001-TC009, sequential name-to-file mapping
         (otheraccessories files 1-9, never re-order the array) */
      'MOJA Mocha Brown Tie Back Cap': 'TC001',
      'MOJA Oak Brown Tie Back Cap': 'TC002',
      'MOJA Antique Brown Tie Back Cap': 'TC003',
      'MOJA Beige Cream Tie Back Cap': 'TC004',
      'MOJA Dusty Brown Tie Back Cap': 'TC005',
      'MOJA Opera Mauve Tie Back Cap': 'TC006',
      'MOJA Rouge Pink Tie Back Cap': 'TC007',
      'MOJA Baby Pink Tie Back Cap': 'TC008',
      'MOJA Peacock Tie Back Cap': 'TC009',
      /* supplier-locked Kaftan Tops series (WhatsApp reference) */
      'TAUPE LEAF PRINT KAFTAN': 'KF001', 'TEAL CHECK PRINT KAFTAN': 'KF002',
      'PASTEL GEOMETRIC PRINT KAFTAN': 'KF003', 'MULTICOLOUR FLORAL PAISLEY KAFTAN': 'KF004',
      'BLACK & ORANGE STRIPED KAFTAN': 'KF005',
      /* supplier-locked Kaftan Tops extension (indices 16-19) — EXACT
         codes, KF006-KF009, sequential name-to-file mapping
         (kaftantops files 16-19, never re-order the array) */
      'Off-White Linen Kaftan': 'KF006',
      'Mint Satin Kaftan': 'KF007',
      'Lilac Satin Kaftan': 'KF008',
      'Pink Satin Kaftan': 'KF009',
      /* supplier-locked Long Sleeve Cordset series — EXACT codes,
         CS001-CS005, name-to-file mapping per supplier sheet
         (sleevecordset files 1/2/3/5/4, never re-order the array) */
      'Black Cuff Sleeve Long Co-ord Set': 'CS001',
      'Olive Cuff Sleeve Long Co-ord Set': 'CS002',
      'Brown Cuff Sleeve Long Co-ord Set': 'CS003',
      'Blue Cuff Sleeve Long Co-ord Set': 'CS004',
      'Pink Cuff Sleeve Long Co-ord Set': 'CS005',
      /* supplier-locked Anarkali Nighties series (supplier sheet) —
         EXACT names, strictly ascending AN-001…AN-007, never
         re-order the array */
      'Golden Rose Anarkali Nighty': 'AN-001',
      'Lime Green Floral Anarkali Nighty': 'AN-002',
      'Orange Blossom Anarkali Nighty': 'AN-003',
      'Mocha Floral Anarkali Nighty': 'AN-004',
      'Monochrome Bloom Anarkali Nighty': 'AN-005',
      'Blue Ikat Anarkali Nighty': 'AN-006',
      'Crimson Bloom Anarkali Nighty': 'AN-007',
      /* supplier-locked Maxi Dress series (supplier sheet) — EXACT
         names, strictly ascending MX001…MX009, never re-order the
         array; item-to-file mapping is colour-locked, not sequential */
      'Golden Mosaic Maxi Dress': 'MX001',
      'Aqua Leaf Maxi Dress': 'MX002',
      'Olive Bloom Maxi Dress': 'MX003',
      'Ruby Palm Maxi Dress': 'MX004',
      'Red Fern Maxi Dress': 'MX005',
      'Lavender Mosaic Maxi Dress': 'MX006',
      'Pink wave Maxi Dress': 'MX007',
      'Olive damasak Maxi Dress': 'MX008',
      'Pastel Swirl Maxi Dress': 'MX009',
      /* supplier-locked Women's Prayer Dresses series — EXACT colour
         sequence, Navy Blue opens at A01 (never re-order the array) */
      "Women's Lace Cuff Prayer Dress – Navy Blue": 'FAE-PD-A01',
      "Women's Lace Cuff Prayer Dress – Dusty Lavender": 'FAE-PD-A02',
      "Women's Lace Cuff Prayer Dress – Light Khaki": 'FAE-PD-A03',
      "Women's Lace Cuff Prayer Dress – Pure White": 'FAE-PD-A04',
      "Women's Lace Cuff Prayer Dress – Ivory Dawn": 'FAE-PD-A05',
      "Women's Lace Cuff Prayer Dress – Rose Petal": 'FAE-PD-A06',
      "Women's Lace Cuff Prayer Dress – Aqua Tranquil": 'FAE-PD-A07',
      /* supplier-locked Kids Prayer Wear (ages 9-14) series — EXACT
         colour sequence, Navy Blue opens at K01 (never re-order) */
      "Girls' Lace Cuff Prayer Dress – Navy Blue": 'FAE-PD-K01',
      "Girls' Lace Cuff Prayer Dress – Dusty Lavender": 'FAE-PD-K02',
      "Girls' Lace Cuff Prayer Dress – Light Khaki": 'FAE-PD-K03',
      /* supplier-locked Kids Prayer Wear toddler (ages 3-4) series —
         EXACT colour sequence, Lime Green opens at T01 (never re-order) */
      'Toddler Lace Prayer Dress – Lime Green': 'FAE-PD-T01',
      'Toddler Lace Prayer Dress – Coral Pink': 'FAE-PD-T02',
      'Toddler Lace Prayer Dress – Beige': 'FAE-PD-T03',
      /* supplier-locked Kids Prayer Wear (ages 5-6) series — EXACT
         colour sequence, Coral Pink opens at 56-01 (never re-order) */
      "Girls' Lace Prayer Dress – Coral Pink": 'FAE-PD-56-01',
      "Girls' Lace Prayer Dress – Lime Green": 'FAE-PD-56-02',
      "Girls' Lace Prayer Dress – Light Grey": 'FAE-PD-56-03',
      "Girls' Lace Prayer Dress – Slate Grey": 'FAE-PD-56-04',
      /* Kids Prayer Wear (ages 7-8) SKUs are declared on the product
         entries themselves — "Coral Pink" repeats at 5-6, so a
         name-keyed override here would collide with FAE-PD-56-01. */
      /* supplier-locked Kids Frocks series — exact KF001–KF004 codes.
         NOTE: the Kaftan Tops edit also carries KF001–KF005; these
         Kids Frocks codes follow the supplied sheet exactly, so one
         series should be re-coded if globally unique SKUs are needed. */
      'Colour Splash Kids Frock': 'KF001',
      'Blush Stripe Kids Frock': 'KF002',
      'Terracotta Stripe Kids Frock': 'KF003',
      'Emerald Ikat Kids Frock': 'KF004',
      /* supplier-locked Pattupavada 3-6 Years series — exact PP001-PP004
         codes, sequential name-to-file mapping (never re-order the
         array) */
      'Royal Blue Kasavu Pattu Pavada': 'PP001',
      'Rose Pink Kasavu Pattu Pavada': 'PP002',
      'Emerald Checks Kasavu Pattu Pavada': 'PP003',
      'Emerald Motif Kasavu Pattu Pavada': 'PP004',
      /* supplier-locked Pattupavada 2-3 Years series — exact PP005-PP008
         codes, sequential name-to-file mapping (never re-order the
         array); the two brackets together complete the PP series */
      'Sky Blue Kasavu Pattu Pavada': 'PP005',
      'Coral Kasavu Pattu Pavada': 'PP006',
      'Aqua Brocade Pattu Pavada': 'PP007',
      'Royal Blue Border Pattu Pavada': 'PP008',
      /* supplier-locked Zipless Feeding Gown series (Maternity) —
         EXACT names, FA-MW-001…FA-MW-010 strictly ascending (never
         re-order the array); codes are 3-digit, so the generic 2-digit
         auto-counter must never mint them */
      'Beige Bow Maternity Nighty': 'FA-MW-001',
      'Blue Bloom Maternity Nighty': 'FA-MW-002',
      'Slate Ribbon Maternity Nighty': 'FA-MW-003',
      'Grey Bow Maternity Nighty': 'FA-MW-004',
      'Pink Floral Maternity Nighty': 'FA-MW-005',
      'Charcoal Daisy Maternity Nighty': 'FA-MW-006',
      'Rose Tie-Dye Maternity Nighty': 'FA-MW-007',
      'Black Starburst Maternity Nighty': 'FA-MW-008',
      'Plum Star Maternity Nighty': 'FA-MW-009',
      'Teal Daisy Maternity Nighty': 'FA-MW-010',
      /* supplier-locked Aura Cross Cut Cordset series — EXACT codes
         AC001-AC009, sequential name-to-file mapping (auracutcordset
         files 1-9, never re-order the array) */
      'Teal Floral Aura Co-ord Set': 'AC001',
      'Pistachio Daisy Aura Co-ord Set': 'AC002',
      'Pink Blossom Aura Co-ord Set': 'AC003',
      'Pink Diamond Aura Co-ord Set': 'AC004',
      'Autumn Leaf Aura Co-ord Set': 'AC005',
      'Leopard Print Aura Co-ord Set': 'AC006',
      'Vibrant Geometric Aura Co-ord Set': 'AC007',
      'Navy Blue Diamond Aura Co-ord Set': 'AC008',
      'Lilac Blossom Aura Co-ord Set': 'AC009',
      /* supplier-locked Sleeve Covers series — EXACT codes SS001-SS003,
         sequential name-to-file mapping (on-disk files are
         `sleevecovers (n).jpeg`; never re-order the array) */
      'Cream Shoulder Sleeve Inner': 'SS001',
      'Pure White Shoulder Sleeve Inner': 'SS002',
      'Nude Skin Shoulder Sleeve Inner': 'SS003',
      /* supplier-locked Pyjama Set series — EXACT codes
         NW001-NW003, sequential name-to-file mapping (nightdress
         files 1-3, never re-order the array) */
      'Pink Geometric Ribbed Nightwear Set': 'NW001',
      'Green Maze Ribbed Nightwear Set': 'NW002',
      'Peach Maze Ribbed Nightwear Set': 'NW003'
    };

    const counters = {};
    PRODUCT_SET.forEach((p) => {
      /* branded modal title — grid cards show ONLY the clean colour
         name; the full collection title is revealed in the drawer */
      if (p.sub === 'Jersey Hijabs') {
        p.displayTitle = 'MOJA Jersey Hijab – ' + p.name;
        /* fabric chip only if the entry lacks one */
        p.fabric = p.fabric || 'Jersey Knit';
        p.fabricLabel = p.fabricLabel || 'Fabric';
      }

      /* explicit per-product SKU wins — required where the same colour
         name repeats across age brackets (e.g. Coral Pink at 5-6 & 7-8) */
      if (p.sku) return;
      const override = SKU_OVERRIDES[p.name] || null;
      if (override) { p.sku = override; return; }

      /* nosku — collections whose supplier codes are suspended
         (Kaftan Shirt, Aura Cross Cut Cordset): no registry code is
         minted and the detail drawer hides its SKU line entirely */
      if (p.nosku) return;

      const prefix = SKU_PREFIX_BY_SUB[p.sub] || 'FA-GP'; /* GP = general piece fallback */
      counters[prefix] = (counters[prefix] || 0) + 1;
      p.sku = prefix + '-' + String(counters[prefix]).padStart(2, '0');
    });
  })();

  /* the homepage rail ("One Of The Most Loved Picks") resolves its
     four+four real catalogue payloads the moment SKUs exist */
  try {
    initBsRailData();
  } catch (err) {
    console.error('FAEE: best-sellers catalogue payload failed', err);
  }

  /* shared lazy-image mounter — walks a src chain so a broken or
     not-yet-dropped hero file can never leave a hole in the page */
  function dynLoadWithFallback(img, srcs) {
    if (!img) return;
    const list = Array.isArray(srcs) ? srcs.filter(Boolean) : [];
    if (!list.length) {
      img.removeAttribute('src');
      return;
    }
    let stage = 0;
    img.addEventListener('error', () => {
      stage += 1;
      if (stage < list.length) img.src = list[stage];
    });
    img.src = list[0];
  }

  /* showcase roots — the reconciled DOM lives inside these shells */
  const dynasty = document.getElementById('dynasty') || null;
  const plGrid = document.getElementById('plGrid');
  const productListingSection = document.getElementById('productListing');
  const plCount = document.getElementById('plCount');
  const plReset = document.getElementById('plReset');
  const breadcrumbs = document.getElementById('breadcrumbBar');
  const crumbCat = document.getElementById('crumbCategory');
  const crumbCatSep = document.getElementById('crumbCatSep');
  const crumbSubSep = document.getElementById('crumbSubSep');
  const crumbCurrent = document.getElementById('crumbCurrent');

  /* safe ID lookup — a missing node warns ONCE and degrades quietly */
  function byId(id) {
    const node = document.getElementById(id);
    if (!node && dynasty) console.warn('[dynasty] missing element #' + id + ' — feature degraded, not crashed');
    return node;
  }

  const fmtPrice = (n) => `AED ${wholeAed(n).toLocaleString('en-US')}`;
  let activeSub = null; /* a category crumb (cat mode) or a sub name (sub mode) */
  let activeCat = null; /* exact parent category crumb for the active filter */

  /* ============================================================
     AGE FILTER PILLS — age-bracket selector per kids sub-category
     Sleek pills styled after the top category chips, pinned above
     the grid when — and only when — an age-tagged sub is active:
       * Kids Prayer Wear → 9-14 / 3-4 / 5-6 / 7-8 brackets
       * Pattupavada      → 2-3 / 3-6 Years (the PP001-PP008 series)
     A pill click funnels back through the ONE writer (setSubFilter)
     with an activeAge bracket so grid, count and highlights stay in
     sync; tapping the active pill clears the bracket (full edit).
     ============================================================ */
  let activeAge = null;
  const AGE_FILTER_SUBS = {
    'Kids Prayer Wear': [
      { key: '9-14', label: 'Age 9\u201314 Years' },
      { key: '3-4', label: 'Age 3\u20134 Years' },
      { key: '5-6', label: 'Age 5\u20136 Years' },
      { key: '7-8', label: 'Age 7\u20138 Years' }
    ],
    /* Pattupavada · 2-3 & 3-6 Years brackets — supplier-locked
       PP001-PP008 (PP001-PP004 serve the 3-6 bracket) */
    'Pattupaavada': [
      { key: '2-3', label: 'Age 2\u20133 Years' },
      { key: '3-6', label: 'Age 3\u20136 Years' }
    ]
  };
  let ageBar = null;
  function renderAgeBar(resolved) {
    if (!plGrid) return;
    const brackets = (resolved.mode === 'sub' && AGE_FILTER_SUBS[resolved.value]) || null;
    if (!brackets) {
      activeAge = null; /* leaving an age-tagged sub always resets the bracket */
      if (ageBar) ageBar.hidden = true;
      return;
    }
    if (activeAge && !brackets.some((bracket) => bracket.key === activeAge)) {
      activeAge = null; /* a bracket from another sub never leaks across */
    }
    if (!ageBar) {
      ageBar = document.createElement('div');
      ageBar.className = 'age-bar';
      ageBar.id = 'ageBar';
      ageBar.setAttribute('role', 'tablist');
      ageBar.setAttribute('aria-label', 'Shop by age');
      ageBar.addEventListener('click', (e) => {
        const tab = e.target.closest('.age-tab');
        if (!tab) return;
        const nextAge = (activeAge === tab.dataset.age) ? null : tab.dataset.age;
        setSubFilter(ageBar.dataset.sub, { scroll: true, age: nextAge }); /* one writer repaints all */
      });
      plGrid.insertAdjacentElement('beforebegin', ageBar);
    }
    /* re-render the pill set for the active sub + remember its owner */
    ageBar.dataset.sub = resolved.value;
    ageBar.setAttribute('aria-label', `Shop ${resolved.value} by age`);
    ageBar.innerHTML = brackets.map((b) => `
      <button type="button" class="age-tab" role="tab" data-age="${escAttr(b.key)}"
              aria-label="${escAttr(b.label)}">${escAttr(b.label)}</button>`).join('');
    ageBar.querySelectorAll('.age-tab').forEach((tab) => {
      const on = !!activeAge && tab.dataset.age === activeAge;
      tab.classList.toggle('is-active', on);
      tab.setAttribute('aria-selected', String(on));
    });
    ageBar.hidden = false;
  }

  function dynParentCatForSub(sub) {
    if (!sub) return null;
    if (dynHasOwn(DYN_SUB_TO_CAT, sub)) return DYN_SUB_TO_CAT[sub];
    const hit = PRODUCT_SET.find((p) => p && p.sub === sub && p.cat);
    return hit ? hit.cat : null;
  }

  /* filter resolution: exact sub → owning category card → category
     crumb (Our Collections cards) → everything */
  function dynResolveFilter(value) {
    if (!value) return { mode: 'all' };
    /* a configured or stocked sub always resolves as a sub — even
       when its edit is temporarily empty, so the graceful empty
       state shows instead of silently widening to the whole shop */
    if (dynHasOwn(DYN_SUB_TO_CAT, value) || PRODUCT_SET.some((p) => p.sub === value)) {
      return { mode: 'sub', value, cat: dynParentCatForSub(value) };
    }
    if (dynHasOwn(DYN_CAT_BY_CRUMB, value)) return { mode: 'cat', value, cat: value }; /* category click */
    return { mode: 'all' };
  }

  function prefersReducedMotion() {
    return typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  function scrollToListing() {
    if (!productListingSection) return;
    const behavior = prefersReducedMotion() ? 'auto' : 'smooth';
    try {
      productListingSection.scrollIntoView({ behavior, block: 'start' });
    } catch {
      try { productListingSection.scrollIntoView(true); } catch { /* no scroll support */ }
    }
  }

  /* one writer for filter state → grid, count, reset, breadcrumbs,
     sub-bar and every category highlight surface */
  function setSubFilter(sub, opts = {}) {
    const { scroll = true, onResume, silent = false } = opts;
    if (sub && pendingCustomDeepLink) pendingCustomDeepLink = null;
    /* normalise every entry point (deep links, chips, cards) to one
       canonical value so highlights and URL state can never drift */
    const requested = dynNormalizeFilterToken(sub);
    activeSub = requested
      || (sub && PRODUCT_SET.some((p) => p.sub === sub) ? sub : null);
    const resolved = dynResolveFilter(activeSub);
    /* exact parent category — either the sub's true owner or the category
       crumb itself; an explicit opts.cat only fills a missing owner. */
    if (resolved.mode === 'sub' && !resolved.cat && opts.cat != null) {
      const parentToken = dynNormalizeFilterToken(opts.cat);
      if (parentToken && dynHasOwn(DYN_CAT_BY_CRUMB, parentToken)) resolved.cat = parentToken;
    }
    activeCat = resolved.mode === 'all' ? null : (resolved.cat || null);
    const ageBrackets = resolved.mode === 'sub' ? AGE_FILTER_SUBS[resolved.value] : null;
    const hasAgeOpt = Object.prototype.hasOwnProperty.call(opts, 'age');
    const requestedAge = hasAgeOpt ? normalizeAgeGroupKey(opts.age) : null;
    activeAge = ageBrackets && requestedAge
      && ageBrackets.some((bracket) => bracket.key === requestedAge)
      ? requestedAge
      : null;
    const filterState = Object.assign({}, resolved, { cat: activeCat, age: activeAge });

    /* one truth for every highlight: arch-cards, marquee cards,
       sub-category chip bar — plus the Kids Prayer Wear age cards */
    paintFilterChrome(filterState);
    renderAgeBar(filterState);

    /* carousel sync — one event, two consumers: the in-file listener
       hops the hero/banner to the selected category slide instantly;
       collections.js owns the timer policy (hold exactly 4s, then the
       natural loop resumes unless interacted with again) */
    if (dynasty && !silent) {
      const crumb = resolved.mode === 'all'
        ? null
        : (resolved.cat || (resolved.mode === 'sub' ? DYN_SUB_TO_CAT[resolved.value] : null));
      const catKey = crumb && DYN_CAT_BY_CRUMB[crumb] ? DYN_CAT_BY_CRUMB[crumb].key : null;
      dynasty.dispatchEvent(new CustomEvent('dyn-goto', { detail: { cat: catKey, pause: !!activeSub } }));
    }

    /* grid visibility + staggered rise-in.
       Resolution order: sub → card. Sub matches require the exact
       sub-category key AND the exact parent category so a stray or
       stale filter can never dump the full catalogue. */
    let shown = 0;
    if (plGrid) {
      plGrid.querySelectorAll('.pl-card').forEach((card) => {
        let pass = true;
        if (resolved.mode === 'sub') {
          pass = card.dataset.sub === resolved.value
            && (!activeCat || card.dataset.cat === activeCat);
          /* inside an age-tagged sub an active bracket narrows further */
          if (pass && AGE_FILTER_SUBS[resolved.value] && activeAge) {
            pass = card.dataset.ageGroup === activeAge;
          }
        }
        else if (resolved.mode === 'cat') pass = card.dataset.cat === resolved.value;
        card.classList.toggle('is-hidden', !pass);
        card.style.animationDelay = pass ? `${shown++ * 55}ms` : '';
      });
      plGrid.classList.remove('is-anim');
      void plGrid.offsetWidth; /* reflow — restart the entrance animation */
      plGrid.classList.add('is-anim');

      /* graceful empty state — a parent category with zero stocked
         pieces never renders a blank stage; the label mirrors the
         active edit and the VIEW ALL reset clears it */
      const empty = document.getElementById('plEmpty');
      if (empty) {
        /* Show the empty state when the active filter matches nothing, and
           also when the live catalog itself is completely empty (mode all). */
        empty.hidden = shown !== 0 || (resolved.mode === 'all' && PRODUCT_SET.length > 0);
        const label = document.getElementById('plEmptyLabel');
        if (label) {
          label.textContent = resolved.mode === 'sub'
            ? resolved.value
            : (resolved.mode === 'cat' && DYN_CAT_BY_CRUMB[resolved.value])
              ? `All ${DYN_CAT_BY_CRUMB[resolved.value].title}`
              : (PRODUCT_SET.length === 0 ? 'The Boutique' : 'This Edit');
        }
      }
    }

    if (plCount) plCount.textContent = `${shown} ${shown === 1 ? 'PIECE' : 'PIECES'}`;
    if (plReset) plReset.hidden = !activeSub;

    /* breadcrumbs: HOME  COLLECTIONS  CATEGORY  SUB */
    if (crumbCat && crumbCatSep && crumbSubSep && crumbCurrent) {
      const hasCat = resolved.mode !== 'all';
      const catLabel = resolved.mode === 'sub'
        ? (resolved.cat || DYN_SUB_TO_CAT[resolved.value] || '')
        : (resolved.mode === 'cat' ? resolved.value : '');
      crumbCat.textContent = catLabel;
      crumbCat.hidden = !hasCat;
      crumbCatSep.hidden = !hasCat;
      crumbSubSep.hidden = resolved.mode !== 'sub';
      crumbCurrent.textContent = resolved.mode === 'sub'
        ? resolved.value.toUpperCase()
        : (resolved.mode === 'cat' ? `ALL ${resolved.value}` : 'ALL PIECES');
    }

    /* settle the viewport on the product grid section */
    if (scroll && productListingSection) scrollToListing();

    /* resume the auto-loop after the scroll completes */
    if (typeof onResume === 'function') {
      onResume();
    }
  }

  /* ---- CLEAN CARD FACE ----
     Image · Name · Price · dual actions. Nothing else — full copy,
     fabric and size options live in the drawer. Reusable: the grid is
     re-rendered from the live backend catalog whenever it arrives. */
  function renderProductGrid() {
    if (!plGrid) return;
    const list = PRODUCT_SET.slice();
    plGrid.innerHTML = list.map((p) => {
      const cat = p.cat || DYN_SUB_TO_CAT[p.sub] || '';
      const sizes = Array.isArray(p.sizes) ? p.sizes : [];
      const id = p.id || '';
      const price = wholeAed(p.price);
      return `
      <article class="pl-card" data-product-id="${escAttr(id)}" data-id="${escAttr(id)}"
               data-sub="${escAttr(p.sub || '')}" data-cat="${escAttr(cat)}"
               data-name="${escAttr(p.name)}" data-title="${escAttr(p.displayTitle || p.name)}" data-price="${price}"
               data-sku="${escAttr(p.sku || '')}"
               data-flag="${escAttr(p.flag || '')}"
               data-sizes="${escAttr(sizes.join(' '))}"
               data-desc="${escAttr(p.desc || '')}"
               data-length="${escAttr(p.length || '')}"
               data-sleeves="${escAttr(p.sleeves || '')}"
               data-dimensions="${escAttr(p.dimensions || '')}"
               data-fabric="${escAttr(p.fabric || '')}"
               data-fabric-label="${escAttr(p.fabricLabel || 'Fabric')}"
               data-size-label="${escAttr(p.sizeLabel || 'Free Size')}"
               data-age="${escAttr(p.age || '')}"
               data-age-group="${escAttr(p.ageGroup || '')}"
               data-features="${escAttr(p.features || '')}"
               tabindex="0" role="button" aria-label="${escAttr(p.name)} — view details">
        <div class="pl-media">
          <img alt="${escAttr(p.name)}" loading="lazy" />
        </div>
        <div class="pl-body">
          <h3 class="pl-name">${escHtml(p.name)}</h3>
          ${p.fabric ? `<div class="pl-fabric">${escHtml(p.fabric)}</div>`
            : (p.showFaceSize ? `<div class="pl-fabric">${escHtml(p.sizeLabel || '')}</div>` : '')}
          <p class="pl-price">${fmtPrice(price)}</p>
          <div class="pl-actions">
            <button class="pl-cart" type="button" data-name="${escAttr(p.name)}" data-product-id="${escAttr(id)}">ADD TO CART</button>
            <button class="pl-buy" type="button" data-name="${escAttr(p.name)}" data-price="${price}" data-product-id="${escAttr(id)}">BUY NOW</button>
          </div>
        </div>
      </article>`;
    }).join('');

    plGrid.querySelectorAll('.pl-card .pl-media img').forEach((img, i) => {
      const product = list[i];
      dynLoadWithFallback(img, product ? product.imgs : []);
    });
  }

  /* board the grid once */
  if (plGrid) {
    renderProductGrid();

    /* delegated card interactions — the card face opens the detail
       view; ADD TO CART and BUY NOW act straight from the grid for
       free-size pieces, and through the drawer for sized pieces. */
    plGrid.addEventListener('click', (e) => {
      const card = e.target.closest('.pl-card');

      /* BUY NOW — sized pieces must pick a size in the detail view first */
      const buy = e.target.closest('.pl-buy');
      if (buy) {
        if (card && (card.dataset.sizes || '').trim() && !card.dataset.pickedSize) {
          showToast('SELECT YOUR SIZE');
          openDetailFromCard(card);
          return;
        }
        openCheckout(buy);
        return;
      }

      /* ADD TO CART — quick-add for free-size, drawer for sized pieces */
      const add = e.target.closest('.pl-cart');
      if (add) { quickAdd(card, add); return; }

      /* the untouched card face → luxury detail view */
      if (card && !e.target.closest('.pl-actions')) openDetailFromCard(card);
    });

    /* keyboard parity: Enter/Space on the focused card opens the detail */
    plGrid.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const card = e.target.closest('.pl-card');
      if (card && !e.target.closest('button')) {
        e.preventDefault();
        openDetailFromCard(card);
      }
    });

    /* header size strip retired — sizes no longer render anywhere on
       the grid; the drawer owns every size choice */

    /* deep-link boot — accepts ?cat= / ?category= / ?sub= in any
       casing or slug shape (KAFTAN, kaftan, prayer-wear,
       Kaftan%20Tops) and paints the grid before first scroll.
       A sub deep link wins over its parent category. */
    const urlParams = new URLSearchParams(window.location.search);
    const rawSub = urlParams.get('sub');
    const rawCat = urlParams.get('cat') || urlParams.get('category');
    const rawAge = urlParams.get('age');

    const urlSub = dynNormalizeFilterToken(rawSub)
      || (rawSub && PRODUCT_SET.some((p) => p.sub === rawSub) ? rawSub : null);
    const urlCat = dynNormalizeFilterToken(rawCat);
    if (!urlSub && !urlCat && (rawCat || rawSub)) {
      pendingCustomDeepLink = { cat: rawCat, sub: rawSub, age: rawAge };
    }

    /* both tokens are already canonical — a valid sub wins over cat */
    setSubFilter(urlSub || urlCat || null, { scroll: false, age: rawAge });
  }

  plReset && plReset.addEventListener('click', () => setSubFilter(null, { scroll: false }));
  crumbCat && crumbCat.addEventListener('click', (e) => {
    e.preventDefault();
    setSubFilter(null, { scroll: false });
  });

  /* ============================================================
     DIRECT CHECKOUT — BUY NOW → checkout → order confirmation
     Self-contained order flow shared by every grid card.
     All prices are AED. The LIVE backend places the order:
       COD      → POST /api/orders/cod (instant placement)
       Stripe   → POST /api/payments/create-checkout-session →
                  hosted Stripe Checkout page → success.html
     The order number (FAEE-MMYY-XXXXXXXX) is issued by the
     server and deep-links into track.html for live tracking.
     ============================================================ */
  const coModal = document.getElementById('checkoutModal');
  const coFormView = document.getElementById('coFormView');
  const coDoneView = document.getElementById('coDoneView');
  const coForm = document.getElementById('coForm');
  const coClose = document.getElementById('coClose');
  const coContinue = document.getElementById('coContinue');
  const coOrderId = document.getElementById('coOrderId');
  const coDoneSummary = document.getElementById('coDoneSummary');
  const coThumb = document.getElementById('coThumb');
  const coName = document.getElementById('coName');
  const coSub = document.getElementById('coSub');
  const coMeta = document.getElementById('coMeta');
  const coQtyValue = document.getElementById('coQtyValue');
  const coQtyMinus = document.getElementById('coQtyMinus');
  const coQtyPlus = document.getElementById('coQtyPlus');
  const coSubtotal = document.getElementById('coSubtotal');
  const coSubtotalRow = document.getElementById('coSubtotalRow');
  const coDelivery = document.getElementById('coDelivery');
  const coTotal = document.getElementById('coTotal');
  const coPayButton = document.getElementById('coPayButton');
  const coFieldName = document.getElementById('coFieldName');
  const coFieldEmail = document.getElementById('coFieldEmail');
  const coFieldPhone = document.getElementById('coFieldPhone');
  const coFieldAddress = document.getElementById('coFieldAddress');
  const coFieldCity = document.getElementById('coFieldCity');
  const coFieldCountry = document.getElementById('coFieldCountry');
  const coTrackLink = document.getElementById('coTrackLink');
  const coNote = document.getElementById('coNote');
  const coSpecs = document.getElementById('coSpecs');
  const coSpecFabric = document.getElementById('coSpecFabric');
  const coSpecFabricLabel = document.getElementById('coSpecFabricLabel');
  const coSpecSize = document.getElementById('coSpecSize');
  const coSpecFeatures = document.getElementById('coSpecFeatures');
  const coSpecFabricRow = document.getElementById('coSpecFabricRow');
  const coSpecSizeRow = document.getElementById('coSpecSizeRow');
  const coSpecFeaturesRow = document.getElementById('coSpecFeaturesRow');

  const co = {
    name: '',
    price: 0,
    sub: '',
    size: '',
    fabric: '',
    fabricLabel: '',
    sizeLabel: '',
    features: '',
    img: '',
    qty: 1,
    productId: '',
    lastTrigger: null
  };

  const coMoney = (n) => `AED ${wholeAed(n).toLocaleString('en-US')}`;

  /* keep product-detail / Buy Now WhatsApp buttons on the current piece */
  function setWhatsAppProduct(ctx) {
    if (window.FAEE_SOCIAL && typeof window.FAEE_SOCIAL.setProductContext === 'function') {
      window.FAEE_SOCIAL.setProductContext(ctx);
    }
  }

  function coSyncTotals() {
    const subtotal = wholeAed(co.price * co.qty);
    const fee = bagDeliveryFee(subtotal);
    const total = subtotal + fee;
    if (coQtyValue) coQtyValue.textContent = String(co.qty);
    if (coSubtotal) coSubtotal.textContent = coMoney(subtotal);
    if (coSubtotalRow) coSubtotalRow.textContent = coMoney(subtotal);
    if (coDelivery) {
      coDelivery.textContent = fee === 0 ? 'COMPLIMENTARY' : coMoney(fee);
      coDelivery.classList.toggle('co-free', fee === 0);
    }
    if (coTotal) coTotal.textContent = coMoney(total);
    if (coPayButton) coPayButton.textContent = `PLACE ORDER — ${coMoney(total)}`;
    if (co.name) setWhatsAppProduct({ name: co.name, size: co.size, qty: co.qty });
  }

  function coSetView(done) {
    if (coFormView) coFormView.hidden = !!done;
    if (coDoneView) coDoneView.hidden = !done;
  }

  function openCheckout(trigger) {
    if (!coModal || !coForm) return;
    /* works for grid cards AND best-sellers cards; the picked size
       rides on card.dataset.pickedSize, set in the detail drawer */
    const card = trigger.closest('.pl-card, .bs-card');
    const img = card ? card.querySelector('img') : null;

    co.name = trigger.dataset.name || 'FAEE Piece';
    co.price = wholeAed(trigger.dataset.price);
    co.sub = card?.dataset.sub || '';
    co.fabric = card?.dataset.fabric || '';
    co.fabricLabel = card?.dataset.fabricLabel || 'Fabric';
    co.sizeLabel = card?.dataset.sizeLabel || '';
    co.features = card?.dataset.features || '';
    co.img = img ? img.currentSrc || img.src : '';
    co.qty = 1;
    co.lastTrigger = trigger;
    /* the size picked in the detail drawer (stored on the card) */
    co.size = card?.dataset.pickedSize || '';
    /* the LIVE catalogue identity (uuid) resolved by the link layer */
    co.productId = (card && card.dataset.productId) || trigger.dataset.productId || '';

    if (coName) coName.textContent = co.name;
    if (coSub) coSub.textContent = co.sub;
    if (coMeta) {
      const metaSize = co.size
        ? `SIZE ${co.size}`
        : (co.sizeLabel ? 'FREE SIZE' : 'SIZE —');
      coMeta.textContent = [metaSize, co.sub.toUpperCase()]
        .filter(Boolean)
        .join('  ·  ');
    }

    /* piece specifications — only rendered for products that carry them */
    const hasSpecs = !!(co.fabric || co.sizeLabel || co.features);
    if (coSpecs) coSpecs.hidden = !hasSpecs;
    if (coSpecFabricRow) coSpecFabricRow.hidden = !co.fabric;
    if (coSpecSizeRow) coSpecSizeRow.hidden = !co.sizeLabel;
    if (coSpecFeaturesRow) coSpecFeaturesRow.hidden = !co.features;
    if (coSpecFabric) coSpecFabric.textContent = co.fabric || '—';
    if (coSpecFabricLabel) coSpecFabricLabel.textContent = co.fabricLabel || 'Fabric';
    if (coSpecSize) coSpecSize.textContent = co.size ? `Size ${co.size}` : (co.sizeLabel || '—');
    if (coSpecFeatures) coSpecFeatures.textContent = co.features || '—';
    if (coThumb && co.img) {
      coThumb.src = co.img;
      coThumb.alt = co.name;
    }
    coSetView(false);
    coSyncTotals();

    coModal.classList.add('is-open');
    coModal.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden'; /* lock the page behind the panel */
    window.setTimeout(() => { (coFieldName || coClose)?.focus(); }, 60);
  }

  function closeCheckout() {
    if (!coModal) return;
    coModal.classList.remove('is-open');
    coModal.setAttribute('aria-hidden', 'true');
    document.body.style.overflow = '';
    if (co.lastTrigger && typeof co.lastTrigger.focus === 'function') {
      co.lastTrigger.focus();
    }
  }

  const coFieldError = (field, bad) => {
    if (!field) return;
    field.classList.toggle('is-invalid', bad);
    field.setAttribute('aria-invalid', String(bad));
  };

  /* Dubai / UAE (+971) is the default phone market; other country codes typed
     manually in international form remain valid. */
  if (window.FAEE_PHONE && typeof window.FAEE_PHONE.bind === 'function') {
    window.FAEE_PHONE.bind(coFieldPhone);
  }

  if (coModal) {
    /* backdrop + ✕ + Escape all close the panel */
    coModal.addEventListener('click', (e) => {
      if (e.target.hasAttribute('data-co-close')) closeCheckout();
    });
    coClose && coClose.addEventListener('click', closeCheckout);
    coContinue && coContinue.addEventListener('click', closeCheckout);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && coModal.classList.contains('is-open')) closeCheckout();
    });

    /* quantity stepper — 1..9 */
    coQtyMinus && coQtyMinus.addEventListener('click', () => {
      co.qty = Math.max(1, co.qty - 1);
      coSyncTotals();
    });
    coQtyPlus && coQtyPlus.addEventListener('click', () => {
      co.qty = Math.min(20, co.qty + 1); /* the backend caps a line at 20 */
      coSyncTotals();
    });
    [coFieldName, coFieldEmail, coFieldPhone, coFieldAddress, coFieldCity, coFieldCountry].forEach((field) => {
      field && field.addEventListener('input', () => {
        coFieldError(field, false);
        coNote && coNote.classList.remove('is-visible');
      });
    });

    /* confirm order — validate, then place LIVE with the backend:
         COD    → instant placement
         Stripe → hosted secure checkout → redirect */
    coForm.addEventListener('submit', (e) => {
      e.preventDefault();
      if (window.FAEE_PHONE && coFieldPhone) {
        coFieldPhone.value = window.FAEE_PHONE.format(coFieldPhone.value);
      }
      const nameOk = !!coFieldName && coFieldName.value.trim().length >= 2;
      const emailOk = !!coFieldEmail
        && /^[^\s@]{1,64}@[^\s@]{1,253}\.[^\s@]{2,}$/.test(coFieldEmail.value.trim());
      const phoneOk = !!coFieldPhone && (window.FAEE_PHONE
        ? window.FAEE_PHONE.isValid(coFieldPhone.value)
        : /^[+()\-.\s\d]{7,20}$/.test(coFieldPhone.value.trim()));
      const addressOk = !!coFieldAddress && coFieldAddress.value.trim().length >= 5;
      const cityOk = !!coFieldCity && coFieldCity.value.trim().length >= 2;
      const countryOk = !!coFieldCountry && coFieldCountry.value.trim().length >= 2;
      coFieldError(coFieldName, !nameOk);
      coFieldError(coFieldEmail, !emailOk);
      coFieldError(coFieldPhone, !phoneOk);
      coFieldError(coFieldAddress, !addressOk);
      coFieldError(coFieldCity, !cityOk);
      coFieldError(coFieldCountry, !countryOk);
      if (!(nameOk && emailOk && phoneOk && addressOk && cityOk && countryOk)) {
        if (coNote) { coNote.textContent = 'Please complete the highlighted fields.'; coNote.classList.add('is-visible'); }
        showToast('PLEASE COMPLETE THE HIGHLIGHTED FIELDS');
        return;
      }

      if (!co.productId) {
        showToast('THIS PIECE IS STILL LOADING - PLEASE TRY AGAIN IN A MOMENT');
        return;
      }

      const methodEl = coModal.querySelector('input[name="coPayment"]:checked');
      const method = methodEl ? methodEl.value : 'cod';
      const payLabel = coPayButton ? coPayButton.textContent : '';
      if (coPayButton) coPayButton.disabled = true;

      if (!window.FAEE_API || typeof window.FAEE_API.placeOrder !== 'function') {
        if (coPayButton) coPayButton.disabled = false;
        showToast('THE STORE IS STILL LOADING — PLEASE TRY AGAIN IN A MOMENT');
        return;
      }

      window.FAEE_API.placeOrder({
        paymentMethod: method,
        items: [{ product_id: co.productId, quantity: co.qty }],
        customer: { full_name: coFieldName.value.trim(), email: coFieldEmail ? coFieldEmail.value.trim() : '' },
        shipping: {
          phone: coFieldPhone
            ? (window.FAEE_PHONE ? window.FAEE_PHONE.canonicalize(coFieldPhone.value) : coFieldPhone.value.trim())
            : '',
          address_line_1: coFieldAddress ? coFieldAddress.value.trim() : '',
          address_line_2: '',
          city: coFieldCity ? coFieldCity.value.trim() : '',
          country: coFieldCountry ? coFieldCountry.value.trim() : '',
          postal_code: '',
        },
      }, {
        onStage: (stage) => {
          if (!coPayButton) return;
          coPayButton.textContent = {
            redirect: 'OPENING SECURE STRIPE CHECKOUT…',
            placing: 'PLACING YOUR ORDER…',
            confirm: 'ORDER CONFIRMED',
          }[stage] || payLabel;
        },
      }).then((result) => {
        /* Stripe → leave for the hosted payment page; success.html
           finalizes the paid session when Stripe redirects back */
        if (result && result.redirect) {
          if (result.orderNumber) {
            const quoted = result.quoted || {};
            window.FAEE_API.bag.lastOrder.save({
              order_number: result.orderNumber,
              payment_method: 'STRIPE',
              payment_status: 'pending',
              order_status: 'processing',
              subtotal: quoted.subtotal,
              shipping_fee: quoted.shipping_fee,
              total_amount: quoted.total_amount
                || (Number.isFinite(Number(result.amount)) ? wholeAed(Number(result.amount) / 100) : undefined),
              currency: result.currency || 'AED',
              placed_at: new Date().toISOString(),
              items_count: co.qty,
              items: [{ name: co.name, sub: co.sub, size: co.size, price: co.price, qty: co.qty }],
            });
          }
          if (coPayButton) coPayButton.textContent = 'REDIRECTING TO STRIPE…';
          window.location.href = result.redirect;
          return;
        }
        const order = result && result.order;
        if (coPayButton) { coPayButton.disabled = false; coPayButton.textContent = payLabel; }
        const orderId = (order && order.order_number) || '';
        if (coOrderId) coOrderId.textContent = orderId;
        if (coDoneSummary) {
          const summarySize = co.size
            ? ` · SIZE ${co.size}`
            : (co.sizeLabel ? ' · FREE SIZE' : '');
          coDoneSummary.textContent =
            `${co.name}${summarySize} · QTY ${co.qty} · ${coMoney(co.price * co.qty)} — ${(order && order.payment_method) || 'COD'}`;
        }
        /* receipt for the tracking page */
        if (orderId) {
          window.FAEE_API.bag.lastOrder.save({
            order_number: orderId,
            payment_method: order && order.payment_method,
            payment_status: order && order.payment_status,
            order_status: order && order.order_status,
            total_amount: order && order.total_amount,
            currency: (order && order.currency) || 'AED',
            placed_at: order && order.placed_at,
            items_count: co.qty,
          });
          if (coTrackLink) coTrackLink.href = `track.html?order=${encodeURIComponent(orderId)}&auto=1`;
        }
        coSetView(true);
        showToast(`ORDER ${orderId} CONFIRMED`);
      }).catch((err) => {
        if (coPayButton) { coPayButton.disabled = false; coPayButton.textContent = payLabel; }
        /* signed-out visitor → carry the piece to the checkout page's
           sign-in gate, where the bag + resume flow are ready */
        if (err && (err.status === 401 || err.code === 'unauthorized')) {
          const triggerCard = co.lastTrigger && co.lastTrigger.closest('.pl-card, .bs-card');
          addToCart(`${co.name}${co.size ? ` · SIZE ${co.size}` : ''}`, triggerCard ? productMetaFromCard(triggerCard) : { product_id: co.productId, price: co.price, sub: co.sub, size: co.size, image: co.img });
          showToast('SIGN IN TO PLACE YOUR ORDER — YOUR PIECE IS SAVED TO THE BAG');
          window.location.href = 'checkout.html';
          return;
        }
        if (err && (err.code === 'api_unreachable' || err.code === 'api_timeout')) {
          const calm = 'We could not reach the store just now — please try again in a moment.';
          if (coNote) { coNote.textContent = calm; coNote.classList.add('is-visible'); }
          showToast('PLEASE TRY AGAIN IN A MOMENT');
          return;
        }
        showToast(
          err && err.message
            ? `${err.message}`.toUpperCase()
            : 'THE ORDER COULD NOT BE PLACED — PLEASE TRY AGAIN'
        );
      });
    });
  }

  /* ============================================================
     PRODUCT DETAIL VIEW — luxury slide-over drawer
     Tapping any product card (grid OR best-sellers rail) opens the
     full story: high-res image, title, price, complete description
     and specifications (Material · Fit · Features), size options,
     and prominent ADD TO CART / BUY NOW actions. BUY NOW hands off
     to the direct-checkout → order-confirmation flow above.
     ============================================================ */
  const pd = {
    modal: document.getElementById('productDetail'),
    close: document.getElementById('pdClose'),
    img: document.getElementById('pdImg'),
    flag: document.getElementById('pdFlag'),
    crumb: document.getElementById('pdCrumb'),
    name: document.getElementById('pdName'),
    price: document.getElementById('pdPrice'),
    sku: document.getElementById('pdSku'),
    desc: document.getElementById('pdDesc'),
    materialRow: document.getElementById('pdSpecMaterialRow'),
    materialLabel: document.getElementById('pdSpecMaterialLabel'),
    material: document.getElementById('pdSpecMaterial'),
    sizeRow: document.getElementById('pdSpecSizeRow'),
    sizeText: document.getElementById('pdSpecSize'),
    ageRow: document.getElementById('pdSpecAgeRow'),
    age: document.getElementById('pdSpecAge'),
    lengthRow: document.getElementById('pdSpecLengthRow'),
    lengthText: document.getElementById('pdSpecLength'),
    sleeveRow: document.getElementById('pdSpecSleeveRow'),
    sleeveText: document.getElementById('pdSpecSleeve'),
    dimsRow: document.getElementById('pdSpecDimsRow'),
    dimsText: document.getElementById('pdSpecDims'),
    featuresRow: document.getElementById('pdSpecFeaturesRow'),
    features: document.getElementById('pdSpecFeatures'),
    picker: document.getElementById('pdSizePicker'),
    options: document.getElementById('pdSizeOptions'),
    add: document.getElementById('pdAdd'),
    buy: document.getElementById('pdBuy'),
  };

  const pdState = { card: null, name: '', price: 0, sizes: [], picked: '' };

  /* bag name suffix — picked size wins, otherwise the card's fit label */
  function bagLabelFor(card) {
    if (!card) return '';
    const sizes = (card.dataset.sizes || '').trim().split(/\s+/).filter(Boolean);
    if (sizes.length) {
      return card.dataset.pickedSize ? ` · SIZE ${card.dataset.pickedSize}` : '';
    }
    const oneSize = (card.dataset.sizeLabel || '').toUpperCase().startsWith('ONE');
    return ` · ${oneSize ? 'ONE SIZE' : 'FREE SIZE'}`;
  }

  /* the shared-checkout meta a card carries: live uuid, price,
     image, sub-category and the picked size — resolved by the
     storefront link layer (store/link.js) from data-sku */
  function productMetaFromCard(card) {
    if (!card) return null;
    const img = card.querySelector('img');
    return {
      product_id: card.dataset.productId || card.getAttribute('data-product-id') || '',
      price: Number(card.dataset.price) || parseTextPrice(card),
      sub: card.dataset.sub || '',
      size: card.dataset.pickedSize || '',
      image: img ? (img.currentSrc || img.src) : '',
      display: card.dataset.title || card.dataset.name || '',
    };
  }

  /* quick action straight from the card — sized pieces detour through
     the drawer so the size choice is always deliberate */
  function quickAdd(card, btn) {
    const name = (btn && btn.dataset.name) || (card && card.dataset.name) || 'FAEE Piece';
    const sizes = card && (card.dataset.sizes || '').trim().split(/\s+/).filter(Boolean);
    if (card && sizes.length && !card.dataset.pickedSize) {
      showToast('SELECT YOUR SIZE');
      openDetailFromCard(card);
      return;
    }
    addToCart(name + bagLabelFor(card), productMetaFromCard(card));
  }

  function pdRenderSizes() {
    if (!pd.options) return;
    pd.options.innerHTML = pdState.sizes.map((s) => {
      const on = s === pdState.picked;
      return `<button class="pd-size${on ? ' is-selected' : ''}" type="button" data-size="${escAttr(s)}" aria-pressed="${on}">${escAttr(s)}</button>`;
    }).join('');
  }

  function openDetailFromCard(card) {
    if (!pd.modal || !card) return;
    pdState.card = card;
    pdState.name = card.dataset.name || card.querySelector('.pl-name, .bs-name')?.textContent.trim() || 'FAEE Piece';
    pdState.price = wholeAed(Number(card.dataset.price) || parseTextPrice(card));
    pdState.sizes = (card.dataset.sizes || '').trim().split(/\s+/).filter(Boolean);
    pdState.picked = card.dataset.pickedSize || '';

    /* the card crop is bumped to a high-resolution plate for the drawer */
    const img = card.querySelector('img');
    if (img && pd.img) {
      pd.img.src = (img.currentSrc || img.src || '')
        .replace(/([?&])w=(\d+)/, '$1w=1200')
        .replace(/([?&])q=(\d+)/, '$1q=88');
      pd.img.alt = pdState.name;
    }

    if (pd.flag) pd.flag.textContent = card.dataset.flag || '';
    /* Category crumb — owner-aware "Parent > Sub" (e.g. Prayer Wear
       > Kids Prayer Wear); parent-category surfaces keep their label */
    if (pd.crumb) {
      const subName = card.dataset.sub || '';
      const ownerDef = DYN_SUB_TO_CAT[subName] ? DYN_CAT_BY_CRUMB[DYN_SUB_TO_CAT[subName]] : null;
      pd.crumb.textContent = ownerDef
        ? `${ownerDef.title} > ${subName}`.toUpperCase()
        : (card.dataset.cat || 'The Boutique').toUpperCase();
    }
    if (pd.name) pd.name.textContent = pdState.name;
    if (pd.price) pd.price.textContent = wholeAed(pdState.price).toLocaleString('en-US');

    /* SKU — internal code revealed here and ONLY here: the grid card
       shows the clean name alone. Rail cards carry no data-sku, so
       fall back to a registry lookup by name. */
    const sku = card.dataset.sku || (PRODUCT_SET.find((p) => p.name === pdState.name) || {}).sku || '';
    if (pd.sku) {
      pd.sku.textContent = sku ? 'SKU: ' + sku : '';
      pd.sku.hidden = !sku;
    }

    /* full branded title in the drawer (e.g. "MOJA Jersey Hijab –
       Burgundy") — the grid card face keeps the clean colour name */
    if (pd.name) pd.name.textContent = card.dataset.title || pdState.name;

    if (pd.desc) pd.desc.textContent = card.dataset.desc || 'A FAEE signature piece — cut, finished and folded by hand for you.';

    const material = card.dataset.fabric || '';
    if (pd.materialRow) pd.materialRow.hidden = !material;
    if (pd.material) pd.material.textContent = material || '—';
    if (pd.materialLabel) pd.materialLabel.textContent = card.dataset.fabricLabel || 'Material';

    const fitText = pdState.sizes.length ? pdState.sizes.join(' \u00B7 ') : (card.dataset.sizeLabel || 'Free Size');
    if (pd.sizeRow) pd.sizeRow.hidden = !fitText;
    if (pd.sizeText) pd.sizeText.textContent = fitText;

    /* Age — a dedicated spec row (Kids Prayer Wear 9-14 yrs); hidden
       for every piece that carries no age data */
    const ageVal = card.dataset.age || '';
    if (pd.ageRow) pd.ageRow.hidden = !ageVal;
    if (pd.age) pd.age.textContent = ageVal || '—';

    /* Length — a dedicated spec row (Kaftan Tops' 54/55 in); hidden
       for every piece that carries no length data */
    const lengthVal = card.dataset.length || '';
    if (pd.lengthRow) pd.lengthRow.hidden = !lengthVal;
    if (pd.lengthText) pd.lengthText.textContent = lengthVal || '—';

    /* Sleeves — a dedicated spec row (Anarkali Nighties' 3/4th
       Sleeves); hidden for every piece that carries no sleeve data */
    const sleeveVal = card.dataset.sleeves || '';
    if (pd.sleeveRow) pd.sleeveRow.hidden = !sleeveVal;
    if (pd.sleeveText) pd.sleeveText.textContent = sleeveVal || '—';

    /* Dimensions — a dedicated spec row (Aura's 32 in top /
       38-39 in bottom); hidden for pieces without dimension data */
    const dimsVal = card.dataset.dimensions || '';
    if (pd.dimsRow) pd.dimsRow.hidden = !dimsVal;
    if (pd.dimsText) pd.dimsText.textContent = dimsVal || '—';

    const features = card.dataset.features || '';
    if (pd.featuresRow) pd.featuresRow.hidden = !features;
    if (pd.features) pd.features.textContent = features || '—';

    if (pd.picker) pd.picker.hidden = !pdState.sizes.length;
    pdRenderSizes();

    /* product-specific WhatsApp prefill for the "Ask about this piece" link */
    setWhatsAppProduct({ name: card.dataset.title || pdState.name, size: pdState.picked });

    pd.modal.classList.add('is-open');
    pd.modal.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';
    window.setTimeout(() => { if (pd.close) pd.close.focus(); }, 80);
  }

  function closeDetailView() {
    if (!pd.modal) return;
    pd.modal.classList.remove('is-open');
    pd.modal.setAttribute('aria-hidden', 'true');
    if (document.body.style.overflow !== '') document.body.style.overflow = '';
  }

  /* the drawer only fires when a size decision is legitimate */
  function pdReadyToAct() {
    if (!pdState.card) return false;
    if (pdState.sizes.length && !pdState.picked) {
      showToast('SELECT YOUR SIZE');
      return false;
    }
    return true;
  }

  if (pd.modal) {
    /* size chips + backdrop close, delegated on the drawer itself */
    pd.modal.addEventListener('click', (e) => {
      if (e.target.hasAttribute('data-pd-close')) { closeDetailView(); return; }
      const chip = e.target.closest('.pd-size');
      if (!chip || !pdState.card) return;
      pdState.picked = chip.dataset.size;
      pdState.card.dataset.pickedSize = pdState.picked;
      setWhatsAppProduct({ name: pdState.card.dataset.title || pdState.name, size: pdState.picked });
      pd.options.querySelectorAll('.pd-size').forEach((b) => {
        const on = b === chip;
        b.classList.toggle('is-selected', on);
        b.setAttribute('aria-pressed', String(on));
      });
      showToast(`SIZE ${pdState.picked} SELECTED`);
    });

    pd.close && pd.close.addEventListener('click', closeDetailView);

    /* ADD TO CART from the drawer — the picked size rides into the bag */
    pd.add && pd.add.addEventListener('click', () => {
      if (!pdReadyToAct()) return;
      addToCart(
        pdState.name + (pdState.sizes.length ? ` · SIZE ${pdState.picked}` : bagLabelFor(pdState.card)),
        productMetaFromCard(pdState.card),
      );
    });

    /* BUY NOW from the drawer — closes the story, opens the checkout */
    pd.buy && pd.buy.addEventListener('click', () => {
      if (!pdReadyToAct()) return;
      closeDetailView();
      /* the card carries data-name/data-price, so it doubles as the
         checkout trigger when it ships without a .pl-buy of its own */
      openCheckout(pdState.card.querySelector('.pl-buy') || pdState.card);
    });

    /* best-sellers rail: delegated actions (the home page cards carry
       no per-card listeners of their own) */
    document.addEventListener('click', (e) => {
      const bsCard = e.target.closest('.bs-card');
      if (!bsCard) return;
      const buy = e.target.closest('.pl-buy');
      if (buy) { openCheckout(buy); return; }
      const add = e.target.closest('.pl-cart');
      if (add) { quickAdd(bsCard, add); return; }
      if (e.target.closest('button')) return; /* tray handled above */
      openDetailFromCard(bsCard);
    });
  }

  /* ============================================================
     FILL-SCREEN IMAGE ZOOM — click the modal photo to inspect it
     at full size. One overlay, built by the engine so both pages
     get the feature without touching their markup:
       * click the media plate    → overlay opens, image inside
       * click the image          → zoom in 2.4× anchored at the
                                    exact tap point (inspect lace,
                                    stitching, true colour)
       * click the image again    → back to fit
       * close button / click the dark backdrop / Escape → dismiss
     ============================================================ */
  const pdZoomStage = document.createElement('div');
  pdZoomStage.className = 'pd-zoom';
  pdZoomStage.setAttribute('aria-hidden', 'true');
  pdZoomStage.innerHTML = [
    '<button class="pd-zoom-close" type="button" aria-label="Close zoom view">&#10005;</button>',
    '<img class="pd-zoom-img" alt="" />'
  ].join('');
  document.body.appendChild(pdZoomStage);

  const pdZoomImg = pdZoomStage.querySelector('.pd-zoom-img');

  function setPdZoomed(on, anchorX, anchorY) {
    if (anchorX != null) {
      const r = pdZoomImg.getBoundingClientRect();
      const ox = r.width ? Math.min(100, Math.max(0, (anchorX - r.left) / r.width * 100)) : 50;
      const oy = r.height ? Math.min(100, Math.max(0, (anchorY - r.top) / r.height * 100)) : 50;
      pdZoomImg.style.transformOrigin = ox.toFixed(1) + '% ' + oy.toFixed(1) + '%';
    }
    pdZoomImg.style.transform = on ? 'scale(2.4)' : 'scale(1)';
    pdZoomImg.classList.toggle('is-zoomed', on);
  }

  function openPdZoom() {
    if (!pd.img || !pd.img.currentSrc && !pd.img.src) return;
    pdZoomImg.src = pd.img.currentSrc || pd.img.src;
    pdZoomImg.alt = pdState.name;
    setPdZoomed(false);
    pdZoomStage.classList.add('is-open');
    pdZoomStage.setAttribute('aria-hidden', 'false');
  }

  function closePdZoom() {
    pdZoomStage.classList.remove('is-open');
    pdZoomStage.setAttribute('aria-hidden', 'true');
    setPdZoomed(false);
  }

  /* split: clicks on the photo toggle magnification anchored to the
     pointer; clicks anywhere else (backdrop, close button) dismiss */
  pdZoomStage.addEventListener('click', (e) => {
    if (e.target === pdZoomImg) {
      setPdZoomed(!pdZoomImg.classList.contains('is-zoomed'), e.clientX, e.clientY);
      return;
    }
    closePdZoom();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (pdZoomStage.classList.contains('is-open')) { closePdZoom(); return; }
    if (pd.modal && pd.modal.classList.contains('is-open')) closeDetailView();
  });

  /* entry point: the media plate inside the detail drawer */
  if (pd.modal) {
    pd.modal.querySelectorAll('.pd-media').forEach((plate) => {
      plate.classList.add('is-zoomable');
      plate.addEventListener('click', (e) => {
        if (e.target.closest('.pd-flag') || e.target.hasAttribute('data-pd-close')) return;
        openPdZoom();
      });
    });
  }

  /* ============================================================
     DYNASTY RENDERER + SET-INTERVAL HEARTBEAT
     Builds 8 hero slides, 8 title layers, 8 arch-card rows and 8
     progress dots from DYN_CATEGORIES, then runs ONE
     setInterval(4000) heartbeat that is bulletproof by design:
       * fires UNCONDITIONALLY — no hover / off-screen / hidden-tab
         pausing anywhere, so the loop can never appear frozen;
       * every tick is wrapped in try/catch — a transient DOM or
         paint hiccup logs once and the beat keeps marching;
       * ticks self-heal: if the stage shells are missing or wiped,
         they are re-built from DYN_CATEGORIES on the spot;
       * a fast boot poll handles the "DOM not rendered yet" case.
  ============================================================ */
  if (dynasty) {
    const DYN_PERIOD = 4000; /* ms — the 4-second spec interval */

    const dynStage = byId('dynastyStage');
    const dynTitlesWrap = byId('subCatTitles');
    const dynCardsWrap = byId('subCatCardsContainer');

    function dynBuildAll() {
      /* fragments + a LIVE dots-shell lookup happen inside this
         builder, never from cached references — a wiped or rebuilt
         stage leaves cached DOM detached, and insertBefore against a
         detached node is exactly what kills otherwise-good loops */
      const slidesFrag = document.createDocumentFragment();
      const titlesFrag = document.createDocumentFragment();
      const cardsFrag = document.createDocumentFragment();
      const initialResolved = dynResolveFilter(activeSub);
      const initialCat = activeCat
        || (initialResolved.mode === 'sub' ? initialResolved.cat : null);

      DYN_CATEGORIES.forEach((cat, i) => {
        const first = i === 0;

        /* hero slide — image + eyebrow/title/divider/subtitle/desc/CTA */
        const slide = document.createElement('div');
        slide.className = 'd-slide' + (first ? ' is-active' : '');
        slide.dataset.state = cat.key;
        slide.setAttribute('aria-hidden', String(!first));
        slide.innerHTML = `
          <div class="d-slide-veil" role="presentation"></div>
          <div class="d-slide-copy">
            <p class="d-eyebrow">THE SIGNATURE EDIT</p>
            <h2 class="d-heading">${escHtml(cat.title)}</h2>
            <div class="d-divider" role="presentation">
              <span class="d-divider-line"></span>
              <span class="d-divider-star"></span>
              <span class="d-divider-line"></span>
            </div>
            <p class="d-subtitle">${escHtml(cat.subtitle)}</p>
            <p class="d-desc">${escHtml(cat.desc)}</p>
            <a href="#productListing" class="d-cta" data-cat="${escAttr(cat.crumb)}" data-sub="">${escHtml(cat.cta)} <span class="d-cta-arrow">→</span></a>
          </div>`;
        const heroImg = document.createElement('img');
        heroImg.className = 'd-slide-img';
        heroImg.alt = cat.alt;
        slide.insertBefore(heroImg, slide.firstChild);
        dynLoadWithFallback(heroImg, cat.imgs);

        /* left hero CTA → exact parent category (sub/age cleared),
           URL synced via collections.js, smooth glide to #productListing */
        const heroCta = slide.querySelector('.d-cta');
        if (heroCta) {
          heroCta.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (dynHeartbeat !== null) {
              clearInterval(dynHeartbeat);
              dynHeartbeat = null;
            }
            setSubFilter(cat.crumb, { scroll: true, cat: cat.crumb, age: null });
          });
        }

        slidesFrag.appendChild(slide);

        /* right-panel dynamic title */
        const title = document.createElement('h2');
        title.className = 'd-panel-title' + (first ? ' is-active' : '');
        title.dataset.state = cat.key;
        title.textContent = `${cat.crumb} SUB\u2011CATEGORIES`;
        titlesFrag.appendChild(title);

        /* arch-card row for this category */
        const layer = document.createElement('div');
        layer.className = 'd-cards-layer' + (first ? ' is-active' : '');
        layer.dataset.state = cat.key;
        layer.setAttribute('aria-hidden', String(!first));
        cat.subs.forEach((sub) => {
          const card = document.createElement('a');
          const cardActive = initialResolved.mode === 'sub'
            ? (initialResolved.value === sub.name
              && (!initialCat || initialCat === cat.crumb))
            : (initialResolved.mode === 'cat' && initialResolved.value === cat.crumb);
          card.className = 'd-card' + (cardActive ? ' is-active' : '');
          card.dataset.sub = sub.name;
          card.dataset.cat = cat.crumb; /* category surface — gold ring via setSubFilter */
          card.href = '#productListing';
          card.innerHTML = `
            <span class="d-card-media"><img alt="${escAttr(sub.name)}" loading="lazy" /></span>
            <span class="d-card-label">${escHtml(sub.name)}</span>`;
          layer.appendChild(card);
          dynLoadWithFallback(card.querySelector('.d-card-media img'), sub.imgs);

          /* card click → instantly filter the product grid to this
             exact (parent category, sub-category) pair. Every click
             re-applies the filter — never toggles back to an unfiltered
             catalogue dump. ONE listener per card — click already covers
             touch, pen and keyboard activation, and never double-fires. */
          card.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            /* stop the 4s auto-loop slideshow interval immediately */
            if (dynHeartbeat !== null) {
              clearInterval(dynHeartbeat);
              dynHeartbeat = null;
            }
            setSubFilter(sub.name, { scroll: true, cat: cat.crumb, age: null });
          });
        });
        cardsFrag.appendChild(layer);
      });

      /* resolve or recreate the dots shell — a wiped stage takes the
         `.d-dots` bar with it, so the heartbeat must be able to
         stand the whole stage back up, dots included */
      let dotsWrap = dynStage ? dynStage.querySelector('.d-dots') : null;
      if (dynStage) {
        dynStage.insertBefore(slidesFrag, dotsWrap || null);
        if (!dotsWrap) {
          dotsWrap = document.createElement('div');
          dotsWrap.className = 'd-dots';
          dotsWrap.setAttribute('role', 'tablist');
          dotsWrap.setAttribute('aria-label', 'Collection slides');
          dynStage.appendChild(dotsWrap);
        }
      }
      if (dynTitlesWrap) dynTitlesWrap.appendChild(titlesFrag);
      if (dynCardsWrap) dynCardsWrap.appendChild(cardsFrag);

      /* progress dots — one thin gold bar per category; only filled
         when empty so a partial rebuild never duplicates them */
      if (dotsWrap && !dotsWrap.children.length) {
        DYN_CATEGORIES.forEach((cat, i) => {
          const dot = document.createElement('button');
          dot.type = 'button';
          dot.className = 'd-dot' + (i === 0 ? ' is-active' : '');
          dot.dataset.goto = cat.key;
          dot.setAttribute('aria-selected', String(i === 0));
          dot.setAttribute('aria-label', `${cat.title} slide`);
          dot.innerHTML = '<span class="d-dot-fill" aria-hidden="true"></span>';
          dot.addEventListener('click', () => {
            dynSetIndex(DYN_CATEGORIES.findIndex((c) => c.key === dot.dataset.goto));
          });
          dotsWrap.appendChild(dot);
        });
      }
    }

    /* ---- state ------------------------------------------------ */
    let currentIndex = 0;         /* global tracker — spec-exact */
    let dynDots = [];             /* dot buttons, refreshed post-build */
    let dynLastFlip = Date.now(); /* anchor for the gold fill paint */
    let dynHeartbeat = null;      /* the one interval — never cleared on failure */

    const dynWarnOnce = (() => {
      const seen = new Set();
      return (msg, err) => {
        if (seen.has(msg)) return;
        seen.add(msg);
        console.warn('[dynasty] ' + msg, err || '');
      };
    })();

    function dynRefreshDots() {
      dynDots = Array.prototype.slice.call(dynasty.querySelectorAll('.d-dot'));
    }

    /* state paint: is-active on the three mirrored layer families.
       Total failure containment — a broken node degrades one slide,
       it never breaks the heartbeat. */
    function dynSetIndex(idx) {
      if (idx < 0 || idx >= DYN_CATEGORIES.length) return;
      currentIndex = idx;
      dynLastFlip = Date.now(); /* every transition restarts the gold fill */

      try {
        const key = DYN_CATEGORIES[idx].key;
        dynasty.querySelectorAll('.d-slide, .d-cards-layer, .d-panel-title').forEach((layer) => {
          const on = layer.dataset.state === key;
          layer.classList.toggle('is-active', on);
          if (layer.hasAttribute('aria-hidden')) {
            layer.setAttribute('aria-hidden', String(!on));
          }
        });

        /* dots may have been (re)built — refresh, then mark selection */
        dynRefreshDots();
        dynDots.forEach((dot) => {
          const selected = dot.dataset.goto === key;
          dot.classList.toggle('is-active', selected);
          dot.setAttribute('aria-selected', String(selected));
          dot.setAttribute('aria-hidden', 'false');
        });
      } catch (err) {
        dynWarnOnce('state paint degraded — heartbeat continues', err);
      }
    }

    /* external sync — setSubFilter (category/sub clicks, the chip bar,
       deep ?cat= links) asks the showcase to hop to that category's
       slide. The timer policy (pause → hold → resume) is collections.js's job */
    dynasty.addEventListener('dyn-goto', (e) => {
      const catKey = (e.detail || {}).cat;
      if (!catKey) return;
      const idx = DYN_CATEGORIES.findIndex((c) => c.key === catKey);
      if (idx >= 0) dynSetIndex(idx);
    });

    /* gold fill paint — timestamps, so it re-syncs after any stall */
    function dynPaintDots() {
      try {
        const activeKey = DYN_CATEGORIES[currentIndex] ? DYN_CATEGORIES[currentIndex].key : null;
        const p = Math.min((Date.now() - dynLastFlip) / DYN_PERIOD, 1);
        for (const dot of dynDots) {
          const fill = dot.querySelector('.d-dot-fill');
          if (!fill) continue;
          fill.style.transform = 'scaleX(' + (dot.dataset.goto === activeKey ? p : 0).toFixed(4) + ')';
        }
      } catch (err) {
        dynWarnOnce('paint degraded — fill skipped this frame', err);
      }
    }

    /* fill paint on a 250ms interval — deliberately NOT rAF:
       some embedded/preview browsers suspend rAF while intervals
       keep firing, and the fill must never freeze. Paint-only and
       timestamp-driven, so it self-corrects after any throttle. */
    let dynFillTimer = null;
    function dynStartFillTimer() {
      if (dynFillTimer !== null) return; /* one painter, ever */
      dynFillTimer = setInterval(dynPaintDots, 250);
    }

    /* advance exactly one category, wrapping at the end */
    function dynAdvance() {
      currentIndex = (currentIndex + 1) % DYN_CATEGORIES.length;
      dynSetIndex(currentIndex);
    }

    /* rebuild every layer + dot from the current DYN_CATEGORIES list
       (used after live-sync appends custom categories) */
    function dynRebuild() {
      if (!dynStage || !dynTitlesWrap || !dynCardsWrap) return;
      try {
        dynStage.querySelectorAll('.d-slide, .d-dots').forEach((node) => node.remove());
        dynTitlesWrap.innerHTML = '';
        dynCardsWrap.innerHTML = '';
        dynBuildAll();
        dynRefreshDots();
        const resolved = dynResolveFilter(activeSub);
        const activeCrumb = activeCat
          || (resolved.mode === 'sub' ? resolved.cat : null)
          || (resolved.mode === 'cat' ? resolved.value : null);
        if (activeCrumb) {
          const activeIdx = DYN_CATEGORIES.findIndex((c) => c.crumb === activeCrumb);
          if (activeIdx >= 0) currentIndex = activeIdx;
        }
        if (currentIndex >= DYN_CATEGORIES.length) currentIndex = 0;
        dynSetIndex(currentIndex);
      } catch (err) {
        dynWarnOnce('rebuild failed', err);
      }
    }

    /* ---- the rock-solid heartbeat ------------------------------
       ONE setInterval(4000): fires unconditionally, try/catch on
       every beat, and self-heals by rebuilding the stage shells
       from DYN_CATEGORIES if the DOM was slow or wiped.          */
    function dynStartHeartbeat() {
      if (dynHeartbeat !== null) return; /* one beat, ever — no stacking */
      dynHeartbeat = setInterval(() => {
        try {
          const slides = dynasty.querySelectorAll('.d-slide');
          if (!slides.length) {
            /* stage slow/empty — rebuild from config on this beat */
            try { dynBuildAll(); } catch (err) { dynWarnOnce('rebuild failed — retrying next beat', err); return; }
            dynSetIndex(currentIndex);
            return;
          }
          dynAdvance();
        } catch (err) {
          dynWarnOnce('beat skipped — loop continues', err);
        }
      }, DYN_PERIOD);
    }

    /* ---- boot: build now, else poll until the shells exist ---- */
    let dynBootTries = 0;
    function dynBoot() {
      if (!dynStage || !dynTitlesWrap || !dynCardsWrap) {
        dynBootTries += 1;
        if (dynBootTries <= 12) setTimeout(dynBoot, 300); /* ~3.6s of patience */
        else dynWarnOnce('shells missing after retries — heartbeat will self-heal when they appear');
        return;
      }
      if (!dynStage.querySelector('.d-slide')) {
        try { dynBuildAll(); } catch (err) { dynWarnOnce('build error — heartbeat will rebuild it', err); }
      }
      dynSetIndex(currentIndex);
      /* honour a category chosen before the showcase booted (deep ?cat=
         link or an early grid selection): hop to that slide at once
         and hold it — the auto-rotation stays paused for user intent */
      const bootCrumb = activeSub ? (DYN_SUB_TO_CAT[activeSub] || activeSub) : null;
      const bootIdx = bootCrumb ? DYN_CATEGORIES.findIndex((c) => c.crumb === bootCrumb) : -1;
      if (bootIdx >= 0) { currentIndex = bootIdx; dynSetIndex(bootIdx); }
      if (bootIdx < 0) {
        dynStartHeartbeat();            /* the loop starts and never stops */
      }
      dynStartFillTimer();              /* gold fill paint — never pauses */

      /* public carousel API — collections.js (the collections-page
         controller) implements the hold policy on top of these hooks:
         pause now → hold the clicked category → free-run after 4s */
      window.FAEE_dynasty = {
        hopTo: (catKey) => {
          const idx = DYN_CATEGORIES.findIndex((c) => c.key === catKey);
          if (idx >= 0) dynSetIndex(idx);
        },
        pauseLoop: () => {
          if (dynHeartbeat !== null) { clearInterval(dynHeartbeat); dynHeartbeat = null; }
        },
        resumeLoop: () => { dynStartHeartbeat(); },
        rebuild: dynRebuild,
        period: DYN_PERIOD,
      };
    }
    dynBoot();
  }

  /* ============================================================
     FOOTER · FAEE CIRCLE NEWSLETTER
     Wired end-to-end: validates Name + Email, posts to
     POST /api/newsletter/subscribe (backend stores in Supabase and
     emails FAEE's main inbox), shows inline loading / success /
     error states on the card, blocks double-submits, and keeps a
     durable localStorage retry queue so a submission is never lost
     while the backend is temporarily unreachable.
     ============================================================ */
  const ftClubForm = document.getElementById('ftClubForm');
  const ftClubEmail = document.getElementById('ftClubEmail');
  const ftName = document.getElementById('ftName');
  const ftClubStatus = document.getElementById('ftClubStatus');
  const ftClubSend = ftClubForm ? ftClubForm.querySelector('.ft-send') : null;

  if (ftClubForm) {
    const CIRCLE_QUEUE_KEY = 'faee_circle_queue_v1';
    const CIRCLE_EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,253}\.[^\s@]{2,}$/;
    const CIRCLE_MAX_QUEUE = 50;
    const CIRCLE_RETRY_BASE_MS = 15000;
    const CIRCLE_RETRY_MAX_MS = 5 * 60 * 1000;

    let circleBusy = false;       /* a submit is in flight (blocks double-submit) */
    let circleFlushing = false;   /* queue retry pass running */
    let circleRetryTimer = null;

    /* ---- inline status line on the Circle card ---- */
    const setCircleStatus = (message, state) => {
      if (!ftClubStatus) return;
      ftClubStatus.textContent = message || '';
      ftClubStatus.className = 'ft-form-status' + (state ? ` is-${state}` : '');
      ftClubStatus.setAttribute('role', state === 'error' ? 'alert' : 'status');
    };

    const setCircleBusy = (busy) => {
      circleBusy = busy;
      ftClubForm.classList.toggle('is-loading', busy);
      if (ftClubSend) {
        ftClubSend.disabled = busy;
        ftClubSend.setAttribute('aria-busy', busy ? 'true' : 'false');
      }
      [ftName, ftClubEmail].forEach((input) => {
        if (input) input.readOnly = busy;
      });
    };

    const clearCircleInvalid = () => {
      [ftName, ftClubEmail].forEach((input) => {
        if (!input) return;
        input.classList.remove('is-invalid');
        input.removeAttribute('aria-invalid');
      });
    };

    const markCircleInvalid = (input, message) => {
      if (input) {
        input.classList.add('is-invalid');
        input.setAttribute('aria-invalid', 'true');
        input.focus();
      }
      setCircleStatus(message, 'error');
      showToast(String(message).toUpperCase());
    };

    /* ---- durable local retry queue (localStorage) ---- */
    const readCircleQueue = () => {
      try {
        const raw = JSON.parse(localStorage.getItem(CIRCLE_QUEUE_KEY) || '[]');
        return Array.isArray(raw) ? raw.filter((it) => it && it.email) : [];
      } catch { return []; }
    };

    const writeCircleQueue = (list) => {
      const clean = (Array.isArray(list) ? list : []).filter(Boolean).slice(-CIRCLE_MAX_QUEUE);
      try {
        if (clean.length) localStorage.setItem(CIRCLE_QUEUE_KEY, JSON.stringify(clean));
        else localStorage.removeItem(CIRCLE_QUEUE_KEY);
        return true;
      } catch { return false; }
    };

    const enqueueCircle = (name, email) => {
      const list = readCircleQueue();
      const now = Date.now();
      const key = email.toLowerCase();
      const existing = list.find((it) => String(it.email || '').toLowerCase() === key);
      if (existing) {
        existing.name = name;
        existing.email = email;
        existing.attempts = 0;
        existing.lastAttemptAt = 0;
        existing.nextAttemptAt = now + CIRCLE_RETRY_BASE_MS;
        existing.updatedAt = now;
      } else {
        list.push({
          id: `circle_${now}_${Math.random().toString(36).slice(2, 8)}`,
          name,
          email,
          createdAt: now,
          updatedAt: now,
          attempts: 0,
          lastAttemptAt: 0,
          nextAttemptAt: now + CIRCLE_RETRY_BASE_MS,
        });
      }
      return writeCircleQueue(list);
    };

    /* ---- transport: FAEE_API discovery when present, same-origin fallback ---- */
    const postCircle = async (name, email) => {
      const api = window.FAEE_API && window.FAEE_API.api;
      if (api && typeof api.subscribeCircle === 'function') {
        return api.subscribeCircle({ name, email });
      }
      let res;
      try {
        res = await fetch('/api/newsletter/subscribe', {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify({ name, email }),
        });
      } catch (err) {
        const failure = new Error('api_unreachable');
        failure.code = 'api_unreachable';
        failure.status = 0;
        throw failure;
      }
      let payload = null;
      try { payload = await res.json(); } catch { /* non-JSON response */ }
      if (!res.ok) {
        const failure = new Error((payload && payload.message) || `Request failed (${res.status})`);
        failure.code = (payload && payload.code) || `http_${res.status}`;
        failure.status = res.status;
        if (payload && Array.isArray(payload.errors)) failure.errors = payload.errors;
        throw failure;
      }
      return payload || { status: 'success' };
    };

    /* ---- queue retry scheduler ---- */
    const scheduleCircleFlush = (delayMs) => {
      if (circleRetryTimer) {
        clearTimeout(circleRetryTimer);
        circleRetryTimer = null;
      }
      const list = readCircleQueue();
      if (!list.length) return;
      const now = Date.now();
      const soonest = Math.min(...list.map((it) => Math.max(0, Number(it.nextAttemptAt) || 0)));
      const wait = typeof delayMs === 'number' ? delayMs : Math.max(0, soonest - now);
      const bounded = Math.max(2000, Math.min(wait, CIRCLE_RETRY_MAX_MS));
      circleRetryTimer = setTimeout(() => {
        circleRetryTimer = null;
        kickCircleFlush();
      }, bounded);
    };

    const flushCircleQueue = async () => {
      if (circleFlushing) return;
      const snapshot = readCircleQueue();
      if (!snapshot.length) return;
      if (circleBusy) {
        scheduleCircleFlush(3000);
        return;
      }
      circleFlushing = true;
      try {
        const now = Date.now();
        for (const item of snapshot) {
          if (Number(item.nextAttemptAt) > now) continue;
          if (circleBusy) break;
          try {
            /* eslint-disable-next-line no-await-in-loop */
            const result = await postCircle(item.name, item.email);
            writeCircleQueue(readCircleQueue().filter((x) => x.id !== item.id));
            const delivered = result && result.alreadySubscribed
              ? 'You are already part of the FAEE Circle \u2726'
              : 'Your Circle invitation has been delivered \u2726';
            const active = document.activeElement;
            const hasDraft = Boolean(
              (ftName && ftName.value.trim()) || (ftClubEmail && ftClubEmail.value.trim()),
            );
            const focusedInput = active === ftName || active === ftClubEmail;
            const showingQueued = Boolean(ftClubStatus && ftClubStatus.classList.contains('is-queued'));
            /* Never overwrite an error/status while the visitor is drafting a new signup;
               a pending "queued" notice with an empty form may upgrade to "delivered". */
            const typing = hasDraft || (focusedInput && !showingQueued);
            if (!typing && !circleBusy) setCircleStatus(delivered, 'success');
            showToast(delivered.toUpperCase());
          } catch (err) {
            const status = Number(err && err.status) || 0;
            const permanent = status >= 400 && status < 500 && status !== 408 && status !== 429;
            const list = readCircleQueue();
            if (permanent) {
              writeCircleQueue(list.filter((x) => x.id !== item.id));
              continue;
            }
            const hit = list.find((x) => x.id === item.id);
            if (hit) {
              const attempts = (Number(hit.attempts) || 0) + 1;
              const wait = Math.min(
                CIRCLE_RETRY_BASE_MS * Math.pow(2, Math.min(attempts - 1, 5)),
                CIRCLE_RETRY_MAX_MS,
              );
              hit.attempts = attempts;
              hit.lastAttemptAt = Date.now();
              hit.nextAttemptAt = Date.now() + wait;
              writeCircleQueue(list);
            }
            break;
          }
        }
      } finally {
        circleFlushing = false;
        scheduleCircleFlush();
      }
    };

    const kickCircleFlush = () => {
      flushCircleQueue().catch(() => { /* retry timer re-arms in finally */ });
    };

    /* Backend just came back (or browser came online): retry immediately. */
    const wakeCircleQueue = () => {
      const list = readCircleQueue();
      if (!list.length) return;
      let touched = false;
      list.forEach((it) => {
        if (Number(it.nextAttemptAt) > 0) {
          it.nextAttemptAt = 0;
          touched = true;
        }
      });
      if (touched) writeCircleQueue(list);
      kickCircleFlush();
    };

    /* ---- submit: validate → loading → success / queued / error ---- */
    ftClubForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (circleBusy) return;

      clearCircleInvalid();
      const name = ftName ? ftName.value.replace(/\s+/g, ' ').trim() : '';
      const email = ftClubEmail ? ftClubEmail.value.trim().toLowerCase() : '';

      if (!name) return markCircleInvalid(ftName, 'Please enter your name');
      if (name.length < 2) return markCircleInvalid(ftName, 'Your name must be at least 2 characters');
      if (name.length > 100) return markCircleInvalid(ftName, 'Your name must be 100 characters or fewer');
      if (!email) return markCircleInvalid(ftClubEmail, 'Please enter your email address');
      if (email.length > 254 || !CIRCLE_EMAIL_RE.test(email)) {
        return markCircleInvalid(ftClubEmail, 'Please enter a valid email address');
      }

      setCircleBusy(true);
      setCircleStatus('Joining the FAEE Circle\u2026', 'loading');

      try {
        const result = await postCircle(name, email);
        const already = Boolean(result && result.alreadySubscribed);
        const welcome = already
          ? 'You are already part of the FAEE Circle \u2726'
          : `Welcome to the FAEE Circle, ${name} \u2726`;
        setCircleStatus(welcome, 'success');
        showToast(((result && result.message) || welcome).toUpperCase());
        ftClubForm.reset();
      } catch (err) {
        const status = Number(err && err.status) || 0;
        const code = String((err && err.code) || '');
        const queueable = status === 0 || status >= 500
          || code === 'api_unreachable' || code === 'api_timeout';

        if (queueable) {
          const saved = enqueueCircle(name, email);
          if (saved) {
            setCircleStatus(
              'Saved \u2014 we\u2019ll deliver your Circle invitation automatically as soon as the boutique reconnects \u2726',
              'queued',
            );
            showToast('SAVED TO YOUR CIRCLE QUEUE \u2726');
            ftClubForm.reset();
            scheduleCircleFlush();
          } else {
            setCircleStatus('We could not reach the Circle just now \u2014 please try again in a moment.', 'error');
            showToast('PLEASE TRY AGAIN IN A MOMENT');
          }
        } else if (status === 422) {
          const msg = (err && err.message && err.message !== 'Some fields need attention')
            ? err.message
            : 'Please check your name and email address.';
          setCircleStatus(msg, 'error');
          showToast('PLEASE CHECK YOUR DETAILS');
        } else {
          setCircleStatus(
            (err && err.message) || 'Something went wrong \u2014 please try again in a moment.',
            'error',
          );
          showToast('PLEASE TRY AGAIN IN A MOMENT');
        }
      } finally {
        setCircleBusy(false);
      }
    });

    /* ---- automatic queue retries ---- */
    window.addEventListener('faee:api-online', wakeCircleQueue);
    window.addEventListener('online', wakeCircleQueue);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) kickCircleFlush();
    });
    if (readCircleQueue().length) scheduleCircleFlush(1200);
  }

  /* ============================================================
     FOOTER · FAQ MODAL
     Help-strip + footer links open it; backdrop/close button/
     Escape dismiss it. Body scroll locks behind the panel.
     ============================================================ */
  const faqModal = document.getElementById('faqModal');
  const openFaq = () => {
    if (!faqModal) return;
    faqModal.classList.add('is-open');
    faqModal.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';
    window.setTimeout(() => { const c = faqModal.querySelector('.faq-close'); c && c.focus(); }, 70);
  };
  const closeFaq = () => {
    if (!faqModal) return;
    faqModal.classList.remove('is-open');
    faqModal.setAttribute('aria-hidden', 'true');
    document.body.style.overflow = '';
  };
  document.querySelectorAll('[data-faq-open]').forEach((trigger) => {
    trigger.addEventListener('click', (e) => {
      e.preventDefault();
      openFaq();
    });
  });
  if (faqModal) {
    faqModal.addEventListener('click', (e) => {
      if (e.target.hasAttribute('data-faq-close')) closeFaq();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && faqModal.classList.contains('is-open')) closeFaq();
    });
  }

  /* ============================================================
     FOOTER · MOBILE ACCORDION COLUMNS
     \u2264 820px the grid stacks; the nav columns fold their lists
     behind their headings (a tap toggles .is-open, CSS owns the
     reveal). The newsletter and brand columns have no collapsing
     content, so they are exempt and stay permanently expanded.
     ============================================================ */
  const ftCols = document.querySelectorAll('.ft-col');
  ftCols.forEach((col) => {
    const head = col.querySelector('.ft-h');
    if (!head || col.classList.contains('ft-brand') || col.classList.contains('ft-news')) return;
    head.setAttribute('role', 'button');
    head.setAttribute('tabindex', '0');
    head.setAttribute('aria-expanded', 'false');
    const toggle = () => {
      const open = col.classList.toggle('is-open');
      head.setAttribute('aria-expanded', String(open));
    };
    head.addEventListener('click', toggle);
    head.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); }
    });
  });

  /* ============================================================
     PUBLIC FACADE — consumed by collections.js (collections-page
     controller) and available to any future integration layer.
     The main IIFE keeps a single writer (setSubFilter) internally;
     the facade only opens windows, never side doors.
     ============================================================ */
  window.FAEE = {
    categories: DYN_CATEGORIES,   /* 8 category definitions + subs */
    catByCrumb: DYN_CAT_BY_CRUMB, /* 'KAFTAN' → category object    */
    subToCat: DYN_SUB_TO_CAT,     /* sub → owning category crumb    */
    products: PRODUCT_SET,        /* stocked grid dataset           */
    resolve: (v) => dynResolveFilter(v),
    normalize: (v) => dynNormalizeFilterToken(v), /* URL token → canonical */
    setFilter: (v, opts) => setSubFilter(v, opts), /* one writer    */
    getActive: () => activeSub,
    getActiveCat: () => activeCat,
    getAge: () => activeAge,
    normalizeAge: (v) => normalizeAgeGroupKey(v),
    escAttr,
    escHtml,
    /* shared chrome contract for page controllers (collections,
       lookbook, …): the ONE bag drawer and the ONE toast renderer */
    openBag: () => openBagDrawer(),
    closeBag: () => closeBagDrawer(),
    toast: (message, opts) => showToast(message, opts),
  };

  /* ============================================================
     DISCOVER THE COLLECTION — 8-collection section cycler
     Any [data-discover-collections] trigger (the homepage hero CTA
     included) walks the 8 collections in order and wraps:
       Kaftan → Maternity → Cordsets → Nightwear → Hijabs →
       Prayer Wear → Accessories → Kids → Kaftan …
     The last visited section index is persisted in sessionStorage
     so repeated clicks across visits/pages keep advancing. On
     collections.html the page controller (collections.js) owns the
     in-place filter activation + smooth scroll via openCollection.
     ============================================================ */
  const DISCOVER_INDEX_KEY = 'faee.discover.collectionIndex';

  function readDiscoverIndex() {
    try {
      const raw = window.sessionStorage.getItem(DISCOVER_INDEX_KEY);
      if (raw === null || raw === '') return -1;
      const n = parseInt(raw, 10);
      return Number.isInteger(n) && n >= 0 && n < DYN_CATEGORIES.length ? n : -1;
    } catch {
      return -1;
    }
  }

  function writeDiscoverIndex(index) {
    try {
      window.sessionStorage.setItem(DISCOVER_INDEX_KEY, String(index));
    } catch {
      /* sessionStorage restricted — URL hash still carries the section */
    }
  }

  /* token (hash id / category crumb / key / sub) → 0..7, else -1 */
  function discoverSectionIndex(token) {
    const raw = String(token == null ? '' : token).replace(/^#/, '').trim();
    if (!raw) return -1;
    const norm = dynNormalizeFilterToken(raw) || raw;
    const crumb = DYN_SUB_TO_CAT[norm] || norm;
    const wanted = dynFilterSlug(crumb);
    for (let i = 0; i < DYN_CATEGORIES.length; i++) {
      const cat = DYN_CATEGORIES[i];
      if (cat.crumb === crumb || dynFilterSlug(cat.crumb) === wanted
          || dynFilterSlug(cat.key) === wanted || dynFilterSlug(cat.title) === wanted) {
        return i;
      }
    }
    return -1;
  }

  function isCollectionsPage() {
    return !!document.body && (
      document.body.classList.contains('ch-page')
      || /(?:^|\/)collections\.html$/i.test(window.location.pathname || '')
    );
  }

  /* current section guess: active filter → URL hash → stored index */
  function currentDiscoverIndex() {
    const activeIdx = discoverSectionIndex(activeSub || '');
    if (activeIdx >= 0) return activeIdx;
    if (isCollectionsPage()) {
      const rawHash = String(window.location.hash || '').replace(/^#/, '');
      let decoded = rawHash;
      try { decoded = decodeURIComponent(rawHash); } catch { /* keep raw */ }
      const hashIdx = discoverSectionIndex(decoded);
      if (hashIdx >= 0) return hashIdx;
    }
    return readDiscoverIndex();
  }

  function nextDiscoverSection() {
    const total = DYN_CATEGORIES.length;
    const base = currentDiscoverIndex();
    const index = ((base % total) + 1) % total; /* -1 → 0 (first collection) */
    const cat = DYN_CATEGORIES[index];
    return {
      index,
      key: cat.key,
      crumb: cat.crumb,
      title: cat.title,
      hash: '#' + cat.key,
      url: 'collections.html#' + encodeURIComponent(cat.key),
    };
  }

  function discoverLinkSelector() {
    return '[data-discover-collections], a.hero-cta';
  }

  function syncDiscoverLinkHref(link) {
    if (!link) return;
    const next = nextDiscoverSection();
    link.setAttribute('href', isCollectionsPage() ? next.hash : next.url);
  }

  function syncDiscoverLinks() {
    document.querySelectorAll(discoverLinkSelector()).forEach(syncDiscoverLinkHref);
  }

  document.addEventListener('click', (e) => {
    const target = e.target;
    const link = target && typeof target.closest === 'function'
      ? target.closest(discoverLinkSelector())
      : null;
    if (!link || e.defaultPrevented) return;

    const next = nextDiscoverSection();
    writeDiscoverIndex(next.index);

    /* already on collections.html → stay in-page, activate + glide smoothly */
    if (isCollectionsPage()) {
      e.preventDefault();
      const facade = window.FAEE;
      if (facade && typeof facade.openCollection === 'function') {
        try {
          facade.openCollection(next.key, {
            history: 'push',
            behavior: 'smooth',
            focus: true,
            source: 'discover',
          });
          return;
        } catch {
          /* fall through to the safe hash fallback */
        }
      }
      link.setAttribute('href', next.hash);
      try { window.location.hash = next.hash; }
      catch { window.location.href = next.url; }
      return;
    }

    /* another page (e.g. index.html) → navigate to collections.html#<section> */
    link.setAttribute('href', next.url);
    /* modified clicks (new tab/window) keep the freshly updated href */
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    if (link.target && link.target !== '_self') return;
    e.preventDefault();
    window.location.assign(next.url);
  });

  /* keep the href accurate before right-click "open in new tab" on restored pages */
  document.addEventListener('pointerdown', (e) => {
    const target = e.target;
    const link = target && typeof target.closest === 'function'
      ? target.closest(discoverLinkSelector())
      : null;
    if (link) syncDiscoverLinkHref(link);
  }, { passive: true });

  window.addEventListener('pageshow', syncDiscoverLinks);

  window.FAEE.sections = DYN_CATEGORIES.map((cat, i) => ({
    index: i,
    key: cat.key,
    crumb: cat.crumb,
    title: cat.title,
    hash: '#' + cat.key,
  }));
  window.FAEE.discoverIndexKey = DISCOVER_INDEX_KEY;
  window.FAEE.sectionIndexFromToken = discoverSectionIndex;
  window.FAEE.getDiscoverIndex = readDiscoverIndex;
  window.FAEE.setDiscoverIndex = writeDiscoverIndex;
  window.FAEE.nextDiscoverSection = nextDiscoverSection;
  window.FAEE.isCollectionsPage = isCollectionsPage;

  /* ============================================================
     LIVE CATALOG SYNC — storefront pages read the live backend
     catalog (GET /api/catalog) so admin-added pieces appear in
     their exact collection with live piece counts. Static markup
     is only kept as a fallback when the API cannot be reached.
     ============================================================ */
  const LIVE_CATEGORY_TO_CRUMB = {
    kaftan: 'KAFTAN', maternity: 'MATERNITY', cordset: 'CORDSETS',
    nightwear: 'NIGHTWEAR', hijabs: 'HIJABS', prayerwear: 'PRAYER WEAR',
    accessories: 'ACCESSORIES', kids: 'KIDS',
  };
  const LIVE_CATEGORY_ALIASES = {
    kaftans: 'kaftan', kaftancollection: 'kaftan', kaftancollections: 'kaftan',
    hijab: 'hijabs', hijabcollection: 'hijabs', hijabcollections: 'hijabs',
    cordsets: 'cordset', coord: 'cordset', coords: 'cordset', coordset: 'cordset', coordsets: 'cordset',
    cordsetcollection: 'cordset', cordsetcollections: 'cordset',
    prayer: 'prayerwear', prayers: 'prayerwear', prayerwearcollection: 'prayerwear',
    nightwears: 'nightwear',
    maternitycollection: 'maternity', maternitycollections: 'maternity',
    kid: 'kids', kidscollection: 'kids', kidscollections: 'kids',
    accessory: 'accessories',
  };

  function dynCategoryFromDefinition(def) {
    if (!def || typeof def !== 'object') return null;
    const title = String(def.title || def.name || '').trim().replace(/\s+/g, ' ');
    if (!title) return null;
    const key = String(def.key || title).trim().toLowerCase()
      .replace(/['\u2019`]/g, '')
      .replace(/&/g, ' and ')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
    if (!key) return null;
    const crumb = String(def.crumb || title).trim().toUpperCase();
    if (!crumb) return null;
    const headline = String(def.headline != null ? def.headline : (def.subtitle || '')).trim();
    const description = String(def.description != null ? def.description : (def.desc || '')).trim();
    const imageUrl = String(def.image_url || def.hero_image || def.image || '').trim();
    const heroImgs = imageUrl ? [imageUrl] : [];
    const rawSubs = Array.isArray(def.subcategories)
      ? def.subcategories
      : (Array.isArray(def.subs) ? def.subs : []);
    const seen = new Set();
    const subs = [];
    rawSubs.forEach((sub) => {
      const name = String(typeof sub === 'string'
        ? sub
        : ((sub && (sub.name || sub.title || sub.label)) || ''))
        .trim().replace(/\s+/g, ' ');
      if (!name) return;
      const lower = name.toLowerCase();
      if (seen.has(lower)) return;
      seen.add(lower);
      subs.push({ name, imgs: heroImgs });
    });
    return {
      key,
      title,
      crumb,
      subtitle: headline,
      desc: description,
      cta: `EXPLORE ${title.toUpperCase()}`,
      alt: `${title} collection`,
      imgs: heroImgs,
      subs,
      custom: true,
    };
  }

  function customCategorySignature(list) {
    return JSON.stringify((Array.isArray(list) ? list : []).map((cat) => ({
      key: cat.key,
      title: cat.title,
      crumb: cat.crumb,
      subtitle: cat.subtitle,
      desc: cat.desc,
      imgs: cat.imgs,
      subs: (cat.subs || []).map((sub) => sub.name),
    })));
  }

  /* merge saved custom category definitions into the storefront category
     lists; existing products, SKUs and fixed collections stay untouched */
  function applyCustomCategoryDefinitions(input) {
    const definitions = Array.isArray(input) ? input : [];
    const builtInKeys = new Set(DYN_CATEGORIES.filter((cat) => cat && !cat.custom).map((cat) => cat.key));
    const builtInCrumbs = new Set(DYN_CATEGORIES.filter((cat) => cat && !cat.custom).map((cat) => cat.crumb));
    const wanted = [];
    definitions.forEach((def) => {
      const cat = dynCategoryFromDefinition(def);
      if (!cat) return;
      if (builtInKeys.has(cat.key) || builtInCrumbs.has(cat.crumb)) return;
      if (wanted.some((item) => item.key === cat.key || item.crumb === cat.crumb)) return;
      wanted.push(cat);
    });

    const existing = DYN_CATEGORIES.filter((cat) => cat && cat.custom);
    if (customCategorySignature(existing) === customCategorySignature(wanted)) return false;

    for (let i = DYN_CATEGORIES.length - 1; i >= 0; i -= 1) {
      const cat = DYN_CATEGORIES[i];
      if (!cat || !cat.custom) continue;
      delete DYN_CAT_BY_CRUMB[cat.crumb];
      (cat.subs || []).forEach((sub) => {
        if (sub && dynHasOwn(DYN_SUB_TO_CAT, sub.name) && DYN_SUB_TO_CAT[sub.name] === cat.crumb) {
          delete DYN_SUB_TO_CAT[sub.name];
        }
      });
      Object.keys(LIVE_CATEGORY_TO_CRUMB).forEach((key) => {
        if (LIVE_CATEGORY_TO_CRUMB[key] === cat.crumb) delete LIVE_CATEGORY_TO_CRUMB[key];
      });
      DYN_CATEGORIES.splice(i, 1);
    }

    wanted.forEach((cat) => {
      DYN_CATEGORIES.push(cat);
      DYN_CAT_BY_CRUMB[cat.crumb] = cat;
      LIVE_CATEGORY_TO_CRUMB[cat.key] = cat.crumb;
      (cat.subs || []).forEach((sub) => {
        if (sub && sub.name && !dynHasOwn(DYN_SUB_TO_CAT, sub.name)) {
          DYN_SUB_TO_CAT[sub.name] = cat.crumb;
        }
      });
    });

    if (window.FAEE) {
      window.FAEE.sections = DYN_CATEGORIES.map((cat, i) => ({
        index: i,
        key: cat.key,
        crumb: cat.crumb,
        title: cat.title,
        hash: '#' + cat.key,
      }));
    }
    return true;
  }

  function liveCategoryKey(product) {
    const raw = String((product && product.category) || '').trim().toLowerCase();
    if (!raw) return 'accessories';
    if (LIVE_CATEGORY_TO_CRUMB[raw]) return raw;
    const compact = raw.replace(/[^a-z0-9]+/g, '');
    if (LIVE_CATEGORY_ALIASES[compact]) return LIVE_CATEGORY_ALIASES[compact];
    return 'accessories';
  }

  function liveImageList(product, catKey) {
    const out = [];
    const push = (value) => {
      if (typeof value !== 'string') return;
      const url = value.trim();
      if (url && !out.includes(url)) out.push(url);
    };
    push(product && product.image_url);
    const images = product && Array.isArray(product.images) ? product.images : [];
    images.forEach(push);
    if (!out.length) out.push(`./Categories/${catKey === 'cordset' ? 'cordset' : catKey}.jpg`);
    return out;
  }

  function liveProductsForGrid(rows) {
    const list = Array.isArray(rows) ? rows : [];
    return list.map((row) => {
      const fallbackCatKey = liveCategoryKey(row);
      const imgs = liveImageList(row, fallbackCatKey);
      const pathKeys = deriveFilterKeysFromPaths(imgs);
      const catKey = (pathKeys && pathKeys.categoryKey) || fallbackCatKey;
      const cat = (pathKeys && pathKeys.cat) || LIVE_CATEGORY_TO_CRUMB[catKey];
      const name = String((row && row.name) || '').trim() || 'Untitled piece';
      const metaSub = dynCanonicalSubLabel(row && row.subcategory);
      const sub = (pathKeys && pathKeys.sub) || metaSub;
      const ageGroup = (pathKeys && pathKeys.ageGroup) || '';
      const sizes = Array.isArray(row && row.sizes)
        ? row.sizes.map((s) => String(s == null ? '' : s).trim()).filter(Boolean)
        : [];
      return {
        id: String((row && row.id) || ''),
        sku: String((row && row.sku) || ''),
        name,
        displayTitle: name,
        price: wholeAed(row && row.price),
        compare_at_price: row && row.compare_at_price != null ? Number(row.compare_at_price) : null,
        category: catKey,
        sub,
        cat,
        age: ageGroup ? AGE_PATH_GROUPS[ageGroup] : '',
        ageGroup,
        flag: row && row.new_in ? 'NEW' : '',
        desc: String((row && row.description) || ''),
        sizes,
        imgs,
        new_in: Boolean(row && row.new_in),
        created_at: String((row && row.created_at) || ''),
      };
    });
  }

  function rebuildBsRailFromLive(liveList) {
    if (!bsTrack || !bsSection || !Array.isArray(liveList) || !liveList.length) return false;
    const picks = liveList.slice(0, 16);
    bsTrack.innerHTML = picks.map((p) => {
      const catKey = liveCategoryKey(p);
      const img = (Array.isArray(p.imgs) && p.imgs[0]) || `./Categories/${catKey}.jpg`;
      const fallback = `./Categories/${catKey === 'cordset' ? 'cordset' : catKey}.jpg`;
      const flag = p.new_in ? 'New' : '';
      return `
      <article class="bs-card" data-group="${escAttr(catKey)}" data-cat="${escAttr(LIVE_CATEGORY_TO_CRUMB[catKey])}">
        <div class="bs-media">
          <img src="${escAttr(img)}" alt="${escAttr(p.name)}" loading="lazy"
               onerror="this.onerror=null;this.src='${escAttr(fallback)}';" />
          ${flag ? `<span class="bs-flag">${flag}</span>` : ''}
        </div>
        <div class="bs-body">
          <h3 class="bs-name">${escHtml(p.name)}</h3>
          <p class="bs-price">${fmtPrice(Number(p.price) || 0)}</p>
        </div>
      </article>`;
    }).join('');

    const nextCards = Array.from(bsTrack.querySelectorAll('.bs-card'));
    bsCards.length = 0;
    bsCards.push(...nextCards);
    try {
      initBsRailData();
    } catch (err) {
      console.error('FAEE: best-sellers live payload failed', err);
    }
    if (bsResetRail) bsResetRail();
    bsSection.classList.add('is-lit');
    bsCards.forEach((card, i) => {
      card.style.animationDelay = `${i * 90}ms`;
      card.classList.add('is-pop');
    });
    return true;
  }

  const liveCatalogStatus = {
    live: false,
    source: 'static-fallback',
    count: PRODUCT_SET.length,
    lastSyncAt: null,
    error: null,
    degraded: false,
  };
  window.FAEE_CATALOG = liveCatalogStatus;

  let liveCatalogRequestId = 0;
  let liveSyncPromise = null;

  function showCatalogFallbackNotice() {
    const api = window.FAEE_API;
    if (!api || typeof api.liveNotice !== 'function') return;
    api.liveNotice(
      liveCatalogStatus.live
        ? 'Live catalog refresh paused — showing the latest loaded edit.'
        : '',
      { sticky: true },
    );
  }

  async function syncLiveCatalog() {
    const api = window.FAEE_API;
    if (!api || !api.api || typeof api.api.catalog !== 'function') return false;
    const requestId = ++liveCatalogRequestId;
    try {
      const result = await api.api.catalog({ limit: 500, sort: 'newest' });
      if (requestId !== liveCatalogRequestId) return false;
      const rows = Array.isArray(result && result.data) ? result.data : [];
      const live = liveProductsForGrid(rows);

      /* mutate in place so window.FAEE.products stays the same array */
      PRODUCT_SET.length = 0;
      PRODUCT_SET.push(...live);

      /* register live sub-categories with their owning category crumb */
      PRODUCT_SET.forEach((p) => {
        if (p.sub && p.cat && !dynHasOwn(DYN_SUB_TO_CAT, p.sub)) {
          DYN_SUB_TO_CAT[p.sub] = p.cat;
        }
      });

      /* merge saved custom categories so the showcase, marquee and filter
         chips render them through the existing engine */
      const categoriesChanged = applyCustomCategoryDefinitions(result && result.category_definitions);
      PRODUCT_SET.forEach((p) => {
        if (p.sub && p.cat && !dynHasOwn(DYN_SUB_TO_CAT, p.sub)) {
          DYN_SUB_TO_CAT[p.sub] = p.cat;
        }
      });
      if (categoriesChanged && window.FAEE_dynasty && typeof window.FAEE_dynasty.rebuild === 'function') {
        try { window.FAEE_dynasty.rebuild(); } catch { /* rebuild retries on next heartbeat */ }
      }

      liveCatalogStatus.live = true;
      liveCatalogStatus.source = (result.meta && result.meta.source) || 'database';
      liveCatalogStatus.count = PRODUCT_SET.length;
      liveCatalogStatus.lastSyncAt = Date.now();
      liveCatalogStatus.error = null;
      liveCatalogStatus.degraded = Boolean(result.meta && result.meta.degraded);

      if (typeof api.hideLiveNotice === 'function') api.hideLiveNotice();

      if (plGrid) {
        renderProductGrid();
        setSubFilter(activeSub, { scroll: false, silent: true, age: activeAge });
      }

      if (pendingCustomDeepLink) {
        const pending = pendingCustomDeepLink;
        pendingCustomDeepLink = null;
        if (!activeSub) {
          const retry = dynNormalizeFilterToken(pending.sub) || dynNormalizeFilterToken(pending.cat);
          if (retry) setSubFilter(retry, { scroll: false, age: pending.age || null });
        }
      }
      rebuildBsRailFromLive(live);

      window.dispatchEvent(new CustomEvent('faee:catalog-live', {
        detail: {
          count: PRODUCT_SET.length,
          source: liveCatalogStatus.source,
          meta: (result && result.meta) || {},
        },
      }));
      return true;
    } catch (err) {
      if (requestId !== liveCatalogRequestId) return false;
      liveCatalogStatus.error = String((err && (err.code || err.message)) || err || 'catalog_unavailable');
      liveCatalogStatus.degraded = true;
      showCatalogFallbackNotice();
      return false;
    }
  }

  function runLiveCatalogSync() {
    if (liveSyncPromise) return liveSyncPromise;
    liveSyncPromise = syncLiveCatalog().finally(() => { liveSyncPromise = null; });
    return liveSyncPromise;
  }

  function bootLiveCatalogSync() {
    const start = () => { runLiveCatalogSync(); };
    if (document.readyState === 'loading' || !window.FAEE_API) {
      document.addEventListener('DOMContentLoaded', start, { once: true });
    } else {
      start();
    }
    window.addEventListener('faee:api-online', start);
  }

  bootLiveCatalogSync();

  syncDiscoverLinks();

})();

