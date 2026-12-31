/* ============================================================
   FAEE — NEW IN page controller (new-in.js)
   ------------------------------------------------------------
   Owns only the NEW IN showcase:
     · renders the curated drop from window.FAEE_NEW_IN
     · filters the grid from the curated tabs
     · opens the size / quick-view panel
     · writes ADD TO CART + BUY NOW into the shared FAEE bag with
       the ACTIVE OFFER PRICE (not the compare-at price), so the
       bag drawer and checkout both receive AED 50 for offer pieces
     · resolves each piece to its live catalogue UUID for checkout
   ============================================================ */
(function () {
  'use strict';

  const DATA = window.FAEE_NEW_IN;
  const grid = document.getElementById('niGrid');
  if (!grid) return;

  /* Guaranteed render fallback — if new-in-data.js is missing,
     blocked or ever returns an empty list, the showcase still
     paints curated offer pieces instead of going blank. */
  const FALLBACK_PRODUCTS = [
    {
      id: 'fallback-lilac-velvet-cordset',
      title: 'Lilac Velvet Cordset',
      category: 'Premium Short Cordset',
      collection: 'co-ords',
      collectionLabel: 'Co-Ords',
      sizeLabel: 'M–XXL',
      desc: 'Soft, flowy poly-linen tailoring in a quiet lilac shade.',
      image: './Products/Cordset/cordset (3).jpg',
      alt: 'Lilac two-piece co-ord set with relaxed lapel shirt and trousers',
      offerPrice: 50,
      compareAt: 70,
      isOffer: true,
      sizes: ['M', 'L', 'XL', 'XXL'],
      catalogName: 'Lilac Velvet Cordset',
      catalogSub: 'Premium Short Cordset'
    },
    {
      id: 'fallback-mauve-muse-cordset',
      title: 'Mauve Muse Cordset',
      category: 'Premium Short Cordset',
      collection: 'co-ords',
      collectionLabel: 'Co-Ords',
      sizeLabel: 'M–XXL',
      desc: 'An effortless two-piece in soft mauve poly-linen.',
      image: './Products/Cordset/cordset (1).jpg',
      alt: 'Mauve two-piece co-ord set with relaxed lapel shirt and trousers',
      offerPrice: 50,
      compareAt: 70,
      isOffer: true,
      sizes: ['M', 'L', 'XL', 'XXL'],
      catalogName: 'Mauve Muse Cordset',
      catalogSub: 'Premium Short Cordset'
    },
    {
      id: 'fallback-ruby-regale-cordset',
      title: 'Ruby Regale Cordset',
      category: 'Premium Short Cordset',
      collection: 'co-ords',
      collectionLabel: 'Co-Ords',
      sizeLabel: 'M–XXL',
      desc: 'A regal two-piece in rich ruby poly-linen.',
      image: './Products/Cordset/cordset (2).jpg',
      alt: 'Ruby red two-piece co-ord set with relaxed lapel shirt and trousers',
      offerPrice: 50,
      compareAt: 70,
      isOffer: true,
      sizes: ['M', 'L', 'XL', 'XXL'],
      catalogName: 'Ruby Regale Cordset',
      catalogSub: 'Premium Short Cordset'
    },
    {
      id: 'fallback-lagoon-palm-kaftan',
      title: 'Lagoon Palm Kaftan Cordset',
      category: 'Kaftan Cordset',
      collection: 'kaftan',
      collectionLabel: 'Kaftan',
      sizeLabel: 'Free Size',
      desc: 'Feeding-friendly rayon cotton with an easy, breezy drape.',
      image: './Products/Kaftan/Kaftan Cordset/kaftancordset (2).jpg',
      alt: 'Lagoon palm print kaftan cordset in soft rayon cotton',
      offerPrice: 35,
      compareAt: 50,
      isOffer: false,
      sizes: [],
      catalogName: 'Lagoon Palm Kaftan Cordset',
      catalogSub: 'Kaftan Cordset'
    }
  ];

  const curated = DATA && Array.isArray(DATA.products) && DATA.products.length
    ? DATA.products
    : FALLBACK_PRODUCTS;
  const products = curated.slice();
  const tabsWrap = document.querySelector('.ni-tabs');
  const subTabsWrap = document.getElementById('niSubtabs');
  const resultCount = document.getElementById('niResultCount');
  const resultTotal = document.getElementById('niResultTotal');
  const empty = document.getElementById('niEmpty');
  const toastEl = document.getElementById('toast');
  const badgeEl = document.getElementById('cartBadge');

  const sizeModal = document.getElementById('niSizeModal');
  const sizeClose = sizeModal ? sizeModal.querySelector('.ni-size-close') : null;
  const sizeTitle = document.getElementById('niSizeTitle');
  const sizeSub = document.getElementById('niSizeSub');
  const sizePrice = document.getElementById('niSizePrice');
  const sizeOptions = document.getElementById('niSizeOptions');
  const sizeConfirm = document.getElementById('niSizeConfirm');
  const sizeError = document.getElementById('niSizeError');

  const state = {
    filter: 'all',
    subFilter: '',
    page: 0,          /* which 8-piece window of the 16 is on show */
    entry: null,
    mode: 'add',
    picked: '',
    lastFocus: null,
  };

  const resolved = new Map(); /* curated id → live catalogue product */
  let cataloguePromise = null;
  let catalogueList = null;   /* last indexed catalogue snapshot */

  /* ------------------------------------------------------------
     Small helpers
     ------------------------------------------------------------ */
  const esc = (value) => String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

  const amount = (n) => {
    const v = Number(n);
    return (Number.isFinite(v) ? Math.round(v) : 0).toLocaleString('en-US');
  };

  const money = (n) => `AED ${amount(n)}`;

  /* HOUSE PRICING RULE — an explicit live compare-at price wins when it is
     higher than the active offer price; otherwise the struck compare price
     is the active offer price + 20 (AED 50 → AED 70 · AED 35 → AED 55).
     Enforced here so every surface (cards, size panel, bag toast) shows the
     same pair regardless of the raw record. */
  const offerOf = (entry) => Number(entry && entry.offerPrice) || 0;
  const compareOf = (entry) => {
    const offer = offerOf(entry);
    const raw = Number(entry && entry.compareAt);
    return Number.isFinite(raw) && raw > offer ? raw : offer + 20;
  };

  const normalize = (value) => String(value || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

  const SUB_LABEL_ALIASES = {
    'Kaftan Nighties': 'Maternity Kaftan',
    'Anarkali Nighties': 'Maternity Anarkali',
    'Premium Cordset': 'Premium Short Cordset',
    'Long Sleeve Cordset': 'Premium Long Cordset',
    "Women's Prayer Dresses": 'Adult Prayer Dress',
    "Women's Prayer": 'Adult Prayer Dress',
    'Shimmer Hijabs': 'Shimmer Hijab',
    'Printed Hijabs': 'Printed Hijab',
    'Ribbed Nightwear Sets': 'Pyjama Set',
    'Ribbed Nightwear Set': 'Pyjama Set',
    'Ribbed Nightwear': 'Pyjama Set',
    'Pyjama Sets': 'Pyjama Set',
    'Night Gown': 'Night Gowns',
  };
  const canonicalSubLabel = (value) => {
    const label = String(value || '').trim();
    if (!label) return '';
    if (SUB_LABEL_ALIASES[label]) return SUB_LABEL_ALIASES[label];
    const wanted = normalize(label);
    if (!wanted) return label;
    for (const alias of Object.keys(SUB_LABEL_ALIASES)) {
      if (normalize(alias) === wanted) return SUB_LABEL_ALIASES[alias];
    }
    const cats = window.FAEE && Array.isArray(window.FAEE.categories) ? window.FAEE.categories : [];
    for (const cat of cats) {
      const subs = cat && Array.isArray(cat.subs) ? cat.subs : [];
      for (const sub of subs) {
        const name = typeof sub === 'string' ? sub : (sub && sub.name);
        if (name && normalize(name) === wanted) return name;
      }
    }
    for (const name of Object.keys(FALLBACK_SUB_COLLECTION)) {
      if (normalize(name) === wanted) return name;
    }
    return label;
  };

  const fallbackFor = (entry) => {
    const key = entry && entry.collection;
    if (key === 'kaftan') return './Categories/kaftan.jpg.jpeg';
    if (key === 'prayer') return './Categories/prayerwear.jpg';
    if (key === 'hijabs') return './Categories/hijabs.jpg';
    if (key === 'nightwear') return './Categories/nightwear.jpg';
    if (key === 'maternity') return './assets/hero/maternityhero1.jpg';
    if (key === 'kids') return './Categories/kids.jpg.jpeg';
    if (key === 'accessories') return './Categories/accessories.jpg.jpeg';
    return './Categories/cordset.jpg.jpeg';
  };

  let toastTimer = null;
  function showToast(message) {
    if (!toastEl) return;
    toastEl.textContent = message;
    toastEl.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('is-visible'), 2800);
  }

  function animateBadge() {
    if (!badgeEl || typeof badgeEl.animate !== 'function') return;
    badgeEl.animate(
      [{ transform: 'scale(1)' }, { transform: 'scale(1.45)' }, { transform: 'scale(1)' }],
      { duration: 340, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
    );
  }

  function syncBagChrome(count) {
    if (badgeEl) {
      const total = count == null
        ? (window.FAEE_API && window.FAEE_API.bag ? window.FAEE_API.bag.count() : null)
        : count;
      if (total != null) badgeEl.textContent = String(total);
      animateBadge();
    }
    /* the shared engine listens for this and refreshes its drawer/badge */
    try {
      window.dispatchEvent(new CustomEvent('faee:bag-relinked', { detail: { source: 'new-in' } }));
    } catch { /* non-fatal */ }
  }

  /* ------------------------------------------------------------
     Card rendering
     ------------------------------------------------------------ */
  function cardMarkup(entry, index) {
    const isOffer = Boolean(entry.isOffer);
    const badgeText = isOffer ? 'NEW DROP · OFFER' : 'NEW IN';
    const offer = offerOf(entry);
    const compare = compareOf(entry);
    const saving = compare - offer;
    const showSaving = isOffer && saving > 0;

    return `
      <article class="ni-card${isOffer ? ' is-offer' : ''}"
               data-id="${esc(entry.id)}"
               data-collection="${esc(entry.collection)}"
               style="--i:${index}">
        <div class="ni-card-media" data-open-piece>
          <img src="${esc(entry.image)}" alt="${esc(entry.alt || entry.title)}"
               loading="lazy" decoding="async"
               onerror="this.onerror=null;this.src='${fallbackFor(entry)}';" />
          <span class="ni-badge ${isOffer ? 'ni-badge--offer' : 'ni-badge--new'}">${badgeText}</span>
        </div>
        <div class="ni-card-body">
          <p class="ni-card-label">${esc(entry.collectionLabel)}<span aria-hidden="true">·</span>${esc(entry.category)}</p>
          <h3 class="ni-card-title">${esc(entry.title)}</h3>
          <div class="ni-card-pricing">
            <span class="ni-price-now"><span class="ni-price-cur">AED</span>${amount(offer)}</span>
            <s class="ni-price-was"><span class="ni-price-cur">AED</span>${amount(compare)}</s>
            ${showSaving ? `<span class="ni-save">SAVE ${money(saving)}</span>` : ''}
          </div>
          <div class="ni-card-actions">
            <button class="ni-add" type="button" data-act="add" data-id="${esc(entry.id)}">ADD TO CART</button>
            <button class="ni-buy" type="button" data-act="buy" data-id="${esc(entry.id)}">BUY NOW</button>
          </div>
        </div>
      </article>`;
  }

  const PAGE_SIZE = 8; /* pieces on screen at once (16 total → 2 sets) */

  function rotationPages() {
    return Math.max(1, Math.ceil(products.length / PAGE_SIZE));
  }

  function filteredProducts() {
    let visible;
    if (state.filter === 'all') {
      /* the full edit rotates 1–8 → 9–16 → 1–8; every other
         filter shows its whole category at once */
      const pages = rotationPages();
      const page = pages > 1 ? state.page % pages : 0;
      visible = products.slice(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE);
    } else {
      visible = products.filter((p) => p.collection === state.filter);
    }
    if (state.subFilter) {
      visible = visible.filter((p) => canonicalSubLabel(p.catalogSub || p.category) === state.subFilter);
    }
    return visible;
  }

  function renderGrid() {
    const visible = filteredProducts();
    grid.innerHTML = visible.map(cardMarkup).join('');
    grid.setAttribute('aria-busy', 'false');

    if (resultCount) resultCount.textContent = String(visible.length).padStart(2, '0');
    if (resultTotal) resultTotal.textContent = String(products.length).padStart(2, '0');
    if (empty) empty.hidden = visible.length > 0;

    /* cards rebuilt by a rotation still need their live UUID tags */
    if (catalogueList && catalogueList.length) catalogueIndex(catalogueList);
  }

  function syncTabs() {
    if (!tabsWrap) return;
    tabsWrap.querySelectorAll('.ni-tab').forEach((tab) => {
      const on = tab.dataset.filter === state.filter;
      tab.classList.toggle('is-active', on);
      tab.setAttribute('aria-selected', String(on));
      tab.tabIndex = on ? 0 : -1;
    });
  }

  /* Sub-category chips mirror the storefront category configs so newly
     added subs (Shimmer / Printed Hijab, Pyjama Set / Night Gowns) are
     selectable on New In too. */
  const FALLBACK_SUBS_BY_COLLECTION = {
    hijabs: ['Jersey Hijabs', 'Chiffon Hijabs', 'Shimmer Hijab', 'Printed Hijab'],
    nightwear: ['Pyjama Set', 'Night Gowns'],
  };
  const FALLBACK_SUB_COLLECTION = {};
  Object.keys(FALLBACK_SUBS_BY_COLLECTION).forEach((key) => {
    FALLBACK_SUBS_BY_COLLECTION[key].forEach((name) => { FALLBACK_SUB_COLLECTION[name] = key; });
  });

  function subOptionsForFilter(filterKey = state.filter) {
    const fallback = FALLBACK_SUBS_BY_COLLECTION[filterKey];
    if (!fallback) return [];
    const cats = window.FAEE && Array.isArray(window.FAEE.categories) ? window.FAEE.categories : [];
    const cat = cats.find((c) => c && c.key === filterKey);
    const names = [];
    (cat && Array.isArray(cat.subs) ? cat.subs : []).forEach((sub) => {
      const name = typeof sub === 'string' ? sub : (sub && sub.name);
      if (name && !names.includes(name)) names.push(name);
    });
    if (!names.length) {
      fallback.forEach((name) => names.push(name));
    }
    return names;
  }

  function syncSubTabs() {
    if (!subTabsWrap) return;
    const options = subOptionsForFilter();
    if (!options.length) {
      subTabsWrap.hidden = true;
      subTabsWrap.innerHTML = '';
      return;
    }
    if (state.subFilter && !options.includes(state.subFilter)) state.subFilter = '';
    const collectionTitle = COLLECTION_TITLES[state.filter] || COLLECTION_LABELS[state.filter] || 'Items';
    const chips = [{ label: `All ${collectionTitle}`, value: '' }]
      .concat(options.map((name) => ({ label: name, value: name })));
    subTabsWrap.innerHTML = chips.map((chip) => {
      const on = state.subFilter === chip.value;
      return `<button class="ni-tab ni-subtab${on ? ' is-active' : ''}" type="button" role="tab"
        aria-selected="${on}" tabindex="${on ? 0 : -1}" data-sub-filter="${esc(chip.value)}">${esc(chip.label)}</button>`;
    }).join('');
    subTabsWrap.hidden = false;
  }

  const COLLECTION_TO_CRUMB = {
    'co-ords': 'CORDSETS',
    kaftan: 'KAFTAN',
    prayer: 'PRAYER WEAR',
    hijabs: 'HIJABS',
    nightwear: 'NIGHTWEAR',
    maternity: 'MATERNITY',
    kids: 'KIDS',
    accessories: 'ACCESSORIES',
  };

  function syncFilterUrl() {
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete('category');
      if (state.filter === 'all') {
        url.searchParams.delete('cat');
      } else {
        url.searchParams.set('cat', COLLECTION_TO_CRUMB[state.filter] || state.filter.toUpperCase());
      }
      if (state.subFilter) url.searchParams.set('sub', state.subFilter);
      else url.searchParams.delete('sub');
      const next = url.pathname + url.search + url.hash;
      const current = window.location.pathname + window.location.search + window.location.hash;
      if (next !== current) window.history.replaceState(window.history.state, '', next);
    } catch { /* history restricted — filter state still applies */ }
  }

  function setFilter(filter) {
    state.filter = filter || 'all';
    state.subFilter = '';
    state.page = 0; /* a category pick always starts at the top set */
    syncTabs();
    syncSubTabs();
    syncFilterUrl();
    renderGrid();
  }

  function setSubFilter(sub) {
    const wanted = canonicalSubLabel(sub);
    const options = subOptionsForFilter();
    state.subFilter = options.includes(wanted) ? wanted : '';
    state.page = 0;
    syncSubTabs();
    syncFilterUrl();
    renderGrid();
  }

  function entryById(id) {
    return products.find((p) => p.id === id) || null;
  }

  function primeCounts() {
    document.querySelectorAll('[data-count]').forEach((el) => {
      const filter = el.dataset.count;
      const count = filter === 'all'
        ? products.length
        : products.filter((p) => p.collection === filter).length;
      el.textContent = String(count).padStart(2, '0');
    });
  }

  /* ------------------------------------------------------------
     Tabs
     ------------------------------------------------------------ */
  if (tabsWrap) {
    tabsWrap.addEventListener('click', (e) => {
      const tab = e.target.closest('.ni-tab');
      if (!tab) return;
      setFilter(tab.dataset.filter);
    });

    tabsWrap.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      const tabs = Array.from(tabsWrap.querySelectorAll('.ni-tab'));
      const current = tabs.indexOf(document.activeElement);
      if (current === -1) return;
      e.preventDefault();
      const nextIndex = e.key === 'ArrowRight'
        ? (current + 1) % tabs.length
        : (current - 1 + tabs.length) % tabs.length;
      tabs[nextIndex].focus();
      setFilter(tabs[nextIndex].dataset.filter);
    });
  }

  if (subTabsWrap) {
    subTabsWrap.addEventListener('click', (e) => {
      const tab = e.target.closest('.ni-subtab');
      if (!tab) return;
      setSubFilter(tab.dataset.subFilter);
    });

    subTabsWrap.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      const tabs = Array.from(subTabsWrap.querySelectorAll('.ni-subtab'));
      const current = tabs.indexOf(document.activeElement);
      if (current === -1) return;
      e.preventDefault();
      const nextIndex = e.key === 'ArrowRight'
        ? (current + 1) % tabs.length
        : (current - 1 + tabs.length) % tabs.length;
      tabs[nextIndex].focus();
      setSubFilter(tabs[nextIndex].dataset.subFilter);
    });
  }

  /* offer panel CTA → jump straight to the co-ords edit */
  document.querySelectorAll('[data-filter-jump]').forEach((trigger) => {
    trigger.addEventListener('click', () => setFilter(trigger.dataset.filterJump));
  });

  /* ------------------------------------------------------------
     GRID ROTATION — 16 pieces, 8 on show, sets swap 1–8 → 9–16 →
     1–8 every 5.5s. Holds still while a category filter is on,
     while the shopper hovers the grid, while the size panel is
     open, or while the tab is hidden.
     ------------------------------------------------------------ */
  const GRID_INTERVAL = 5500;
  const GRID_SWAP = 340;
  let gridTimer = null;
  let gridPaused = false;

  function rotateGrid() {
    if (state.filter !== 'all') return;
    if (rotationPages() < 2) return;
    if (gridPaused || document.hidden) return;
    if (sizeModal && sizeModal.classList.contains('is-open')) return;

    state.page = (state.page + 1) % rotationPages();
    grid.classList.add('is-swapping');
    window.setTimeout(() => {
      renderGrid();
      grid.classList.remove('is-swapping');
    }, GRID_SWAP);
  }

  function startGridRotation() {
    if (gridTimer || rotationPages() < 2) return;
    gridTimer = window.setInterval(rotateGrid, GRID_INTERVAL);
  }

  /* pause on hover so a card being read isn't moved mid-look */
  grid.addEventListener('pointerenter', () => { gridPaused = true; });
  grid.addEventListener('pointerleave', () => { gridPaused = false; });

  /* ------------------------------------------------------------
     Live catalogue linking (UUID for checkout)
     ------------------------------------------------------------ */
  function catalogueIndex(list) {
    const byId = new Map();
    const byName = new Map();
    const bySubName = new Map();

    for (const p of list) {
      if (!p || !p.id) continue;
      byId.set(String(p.id), p);
      const name = normalize(p.name);
      if (!name) continue;
      const sub = normalize(canonicalSubLabel(p.subcategory));

      if (!byName.has(name)) byName.set(name, []);
      byName.get(name).push(p);

      const key = `${sub}|${name}`;
      if (!bySubName.has(key)) bySubName.set(key, []);
      bySubName.get(key).push(p);
    }

    resolved.clear();
    for (const entry of products) {
      /* live entries carry their catalogue UUID directly — prefer it */
      const directKey = entry.productId || entry.id;
      if (directKey && byId.has(String(directKey))) {
        resolved.set(entry.id, byId.get(String(directKey)));
        continue;
      }
      const name = normalize(entry.catalogName || entry.title);
      const sub = normalize(canonicalSubLabel(entry.catalogSub || entry.category));
      let hit = null;

      const exact = bySubName.get(`${sub}|${name}`);
      if (exact && exact.length === 1) hit = exact[0];
      if (!hit) {
        const byNameHits = byName.get(name);
        if (byNameHits && byNameHits.length === 1) hit = byNameHits[0];
      }
      if (hit) resolved.set(entry.id, hit);
    }

    /* expose the resolution on the cards for inspection / debugging */
    grid.querySelectorAll('.ni-card').forEach((card) => {
      const hit = resolved.get(card.dataset.id);
      if (hit) card.dataset.productId = hit.id;
    });
  }

  const CATALOGUE_CACHE_KEY = 'faee_catalogue_cache_v1';

  function readCachedCatalogue() {
    try {
      const cached = JSON.parse(localStorage.getItem(CATALOGUE_CACHE_KEY) || 'null');
      const list = cached && Array.isArray(cached.catalogue) ? cached.catalogue : cached;
      return Array.isArray(list) ? list.filter((p) => p && p.is_active !== false && p.id) : [];
    } catch { return []; }
  }

  function writeCachedCatalogue(catalogue) {
    if (!Array.isArray(catalogue) || !catalogue.length) return;
    try {
      localStorage.setItem(CATALOGUE_CACHE_KEY, JSON.stringify({ savedAt: Date.now(), catalogue }));
    } catch { /* storage full / private mode — optional */ }
  }

  function loadCatalogue(force = false) {
    if (!force && cataloguePromise) return cataloguePromise;
    if (!(window.FAEE_API && window.FAEE_API.api && window.FAEE_API.api.products)) {
      return Promise.resolve(readCachedCatalogue());
    }

    const pending = (async () => {
      try {
        const out = [];
        let page = 1;
        for (let safety = 0; safety < 8; safety += 1) {
          const { data, meta } = await window.FAEE_API.api.products({ page, limit: 100 });
          out.push(...(data || []));
          const pages = Number(meta && meta.pages) || 1;
          if (page >= pages || !(data && data.length)) break;
          page += 1;
        }
        const live = out.filter((p) => p && p.is_active !== false && p.id);
        if (live.length) writeCachedCatalogue(live);
        return live;
      } catch (err) {
        if (cataloguePromise === pending) cataloguePromise = null;
        return readCachedCatalogue();
      }
    })();
    cataloguePromise = pending;
    return pending;
  }

  function applyCatalogue(list) {
    if (list && list.length) {
      catalogueList = list;
      catalogueIndex(list);
    }
  }

  function resolvedFor(entry) {
    return resolved.get(entry.id) || null;
  }

  /* ------------------------------------------------------------
     Bag — active offer price is the only price written in
     ------------------------------------------------------------ */
  function addToBag(entry, size) {
    if (!entry) return;
    const live = resolvedFor(entry);
    const line = {
      product_id: live ? live.id : '',
      name: entry.title,
      display: entry.title,
      sub: entry.catalogSub || entry.category,
      price: offerOf(entry),
      size: size || '',
      image: entry.image || fallbackFor(entry),
      qty: 1,
    };
    if (live && live.sku) line.sku = live.sku;

    let count = null;
    if (window.FAEE_API && window.FAEE_API.bag) {
      count = window.FAEE_API.bag.add(line);
    } else {
      /* last-resort local write — the shared API is normally present */
      const key = 'faee_bag_v1';
      let list = [];
      try { list = JSON.parse(localStorage.getItem(key) || '[]'); } catch { list = []; }
      if (!Array.isArray(list)) list = [];
      list.push(line);
      try { localStorage.setItem(key, JSON.stringify(list)); } catch { /* storage blocked */ }
      count = list.length;
    }

    syncBagChrome(count);
    showToast(`${entry.title.toUpperCase()}${size ? ` · SIZE ${size}` : ''} — ${money(offerOf(entry))} ADDED TO BAG`);
  }

  function buyNow(entry, size) {
    if (!entry) return;
    addToBag(entry, size);
    showToast(`OPENING SECURE CHECKOUT — ${money(offerOf(entry))}`);
    window.setTimeout(() => { window.location.href = 'checkout.html'; }, 420);
  }

  /* ------------------------------------------------------------
     Quick view / size panel
     ------------------------------------------------------------ */
  function renderSizeOptions(entry) {
    if (!sizeOptions) return;
    const sizes = entry.sizes && entry.sizes.length ? entry.sizes : ['FREE SIZE'];
    sizeOptions.innerHTML = sizes.map((size) => {
      const on = size === state.picked;
      return `<button class="ni-size-option${on ? ' is-selected' : ''}" type="button"
              data-size="${esc(size)}" aria-pressed="${on}">${esc(size)}</button>`;
    }).join('');
  }

  function openPanel(entry, mode) {
    if (!sizeModal || !entry) return;
    state.entry = entry;
    state.mode = mode === 'buy' ? 'buy' : 'add';
    state.picked = entry.sizes && entry.sizes.length ? '' : 'FREE SIZE';
    state.lastFocus = document.activeElement;

    if (sizeTitle) sizeTitle.textContent = entry.title;
    if (sizeSub) sizeSub.textContent = `${entry.category} · ${entry.sizeLabel}`;
    if (sizePrice) {
      sizePrice.innerHTML = `<strong>${money(offerOf(entry))}</strong> <s>${money(compareOf(entry))}</s>`;
    }
    if (sizeError) {
      sizeError.hidden = true;
      sizeError.textContent = '';
    }
    renderSizeOptions(entry);

    if (sizeConfirm) {
      sizeConfirm.disabled = Boolean(entry.sizes && entry.sizes.length);
      sizeConfirm.textContent = state.mode === 'buy' ? 'BUY NOW' : 'ADD TO BAG';
    }

    sizeModal.classList.add('is-open');
    sizeModal.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';

    window.setTimeout(() => {
      const first = sizeOptions && sizeOptions.querySelector('.ni-size-option');
      if (first) first.focus();
      else if (sizeConfirm) sizeConfirm.focus();
    }, 90);
  }

  function closePanel() {
    if (!sizeModal) return;
    sizeModal.classList.remove('is-open');
    sizeModal.setAttribute('aria-hidden', 'true');
    if (document.body.style.overflow === 'hidden') document.body.style.overflow = '';
    if (state.lastFocus && typeof state.lastFocus.focus === 'function') {
      state.lastFocus.focus();
    }
    state.entry = null;
    state.picked = '';
  }

  if (sizeModal) {
    sizeModal.addEventListener('click', (e) => {
      if (e.target.hasAttribute('data-size-close')) { closePanel(); return; }
      const chip = e.target.closest('.ni-size-option');
      if (!chip) return;
      state.picked = chip.dataset.size;
      sizeOptions.querySelectorAll('.ni-size-option').forEach((btn) => {
        const on = btn === chip;
        btn.classList.toggle('is-selected', on);
        btn.setAttribute('aria-pressed', String(on));
      });
      if (sizeConfirm) sizeConfirm.disabled = false;
      if (sizeError) { sizeError.hidden = true; sizeError.textContent = ''; }
    });
  }

  if (sizeClose) sizeClose.addEventListener('click', closePanel);

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (sizeModal && sizeModal.classList.contains('is-open')) closePanel();
  });

  if (sizeConfirm) {
    sizeConfirm.addEventListener('click', () => {
      const entry = state.entry;
      if (!entry) return;

      if (entry.sizes && entry.sizes.length && !state.picked) {
        if (sizeError) {
          sizeError.hidden = false;
          sizeError.textContent = 'Please select your size before continuing.';
        }
        return;
      }

      const size = state.picked === 'FREE SIZE' ? '' : state.picked;
      const mode = state.mode;

      if (mode === 'buy') {
        addToBag(entry, size);
        sizeConfirm.disabled = true;
        sizeConfirm.textContent = 'OPENING CHECKOUT…';
        closePanel();
        showToast(`OPENING SECURE CHECKOUT — ${money(offerOf(entry))}`);
        window.setTimeout(() => { window.location.href = 'checkout.html'; }, 420);
        return;
      }

      addToBag(entry, size);
      closePanel();
    });
  }

  /* ------------------------------------------------------------
     Grid interactions
     ------------------------------------------------------------ */
  grid.addEventListener('click', (e) => {
    const action = e.target.closest('[data-act]');
    if (action) {
      const entry = entryById(action.dataset.id);
      if (!entry) return;
      e.preventDefault();

      const sized = Boolean(entry.sizes && entry.sizes.length);
      if (sized) {
        openPanel(entry, action.dataset.act === 'buy' ? 'buy' : 'add');
        return;
      }

      if (action.dataset.act === 'buy') buyNow(entry, '');
      else {
        addToBag(entry, '');
        /* a free-size piece is a one-tap add — no panel detour */
      }
      return;
    }

    if (e.target.closest('[data-open-piece]')) {
      const card = e.target.closest('.ni-card');
      const entry = card ? entryById(card.dataset.id) : null;
      if (entry) openPanel(entry, 'add');
    }
  });

  /* ------------------------------------------------------------
     Accessible cart name
     ------------------------------------------------------------
     The shared navbar renders the bag count as visible text inside
     #cartBtn. Its static aria-label ("Shopping bag") then fails the
     label-content-name-mismatch audit because the number is not part
     of the name. Keep the accessible name in sync on this page only,
     without editing the shared navbar markup or script.
     ------------------------------------------------------------ */
  function syncCartLabel() {
    const cartBtn = document.getElementById('cartBtn');
    const badge = document.getElementById('cartBadge');
    if (!cartBtn || !badge) return;
    const count = Number(badge.textContent) || 0;
    cartBtn.setAttribute('aria-label', `Shopping bag, ${count} ${count === 1 ? 'item' : 'items'}`);
  }

  function watchCartLabel() {
    const badge = document.getElementById('cartBadge');
    if (!badge) return;
    syncCartLabel();
    if (typeof MutationObserver === 'function') {
      new MutationObserver(syncCartLabel).observe(badge, {
        childList: true,
        characterData: true,
        subtree: true,
      });
    }
  }

  /* ------------------------------------------------------------
     Live NEW IN sync (GET /api/catalog?new_in=true)
     The showcase reads live new-in products from the backend
     catalog, newest first. Curated data is only used when the
     backend catalog cannot be reached at all.
     ------------------------------------------------------------ */
  const COLLECTION_ORDER = ['co-ords', 'kaftan', 'prayer', 'hijabs', 'nightwear', 'maternity', 'kids', 'accessories'];
  const COLLECTION_LABELS = {
    'co-ords': 'CO-ORDS',
    kaftan: 'KAFTAN',
    prayer: 'PRAYER',
    hijabs: 'HIJABS',
    nightwear: 'NIGHTWEAR',
    maternity: 'MATERNITY',
    kids: 'KIDS',
    accessories: 'ACCESSORIES',
  };
  const COLLECTION_TITLES = {
    'co-ords': 'Co-Ords',
    kaftan: 'Kaftan',
    prayer: 'Prayer Wear',
    hijabs: 'Hijabs',
    nightwear: 'Nightwear',
    maternity: 'Maternity',
    kids: 'Kids',
    accessories: 'Accessories',
  };
  const CATEGORY_TO_COLLECTION = {
    cordset: 'co-ords', cordsets: 'co-ords', coord: 'co-ords', coords: 'co-ords',
    coordset: 'co-ords', coordsets: 'co-ords', cordsetcollection: 'co-ords', cordsetcollections: 'co-ords',
    kaftan: 'kaftan', kaftans: 'kaftan', kaftancollection: 'kaftan', kaftancollections: 'kaftan',
    prayerwear: 'prayer', prayer: 'prayer', prayers: 'prayer', prayerwearcollection: 'prayer',
    hijabs: 'hijabs', hijab: 'hijabs', hijabcollection: 'hijabs', hijabcollections: 'hijabs',
    shimmerhijab: 'hijabs', shimmerhijabs: 'hijabs', printedhijab: 'hijabs', printedhijabs: 'hijabs',
    nightwear: 'nightwear', nightwears: 'nightwear',
    maternity: 'maternity', maternitycollection: 'maternity', maternitycollections: 'maternity',
    kids: 'kids', kid: 'kids', kidscollection: 'kids', kidscollections: 'kids',
    accessories: 'accessories', accessory: 'accessories',
  };

  const liveState = {
    live: false,
    source: 'loading',
    count: 0,
    lastSyncAt: null,
    error: null,
    degraded: false,
  };
  window.FAEE_NEW_IN_LIVE = liveState;

  function collectionForCategory(raw) {
    const compact = String(raw || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '');
    if (!compact) return 'accessories';
    return CATEGORY_TO_COLLECTION[compact] || 'accessories';
  }

  function isConfiguredSubLabel(value) {
    const label = canonicalSubLabel(value);
    if (!label) return false;
    const cats = window.FAEE && Array.isArray(window.FAEE.categories) ? window.FAEE.categories : [];
    const configured = cats.some((cat) => (cat && Array.isArray(cat.subs) ? cat.subs : []).some((sub) => {
      const name = typeof sub === 'string' ? sub : (sub && sub.name);
      return canonicalSubLabel(name) === label;
    }));
    if (configured) return true;
    return Object.prototype.hasOwnProperty.call(FALLBACK_SUB_COLLECTION, label);
  }

  function subLabelForProduct(row) {
    const rawSub = canonicalSubLabel(row && row.subcategory);
    if (rawSub) return rawSub;
    const rawCat = canonicalSubLabel(row && row.category);
    return rawCat && isConfiguredSubLabel(rawCat) ? rawCat : '';
  }

  function liveEntryFromProduct(row) {
    const collection = collectionForCategory(row && row.category);
    const title = String((row && row.name) || '').trim() || 'Untitled piece';
    const offerPrice = Number(row && row.price) || 0;
    const rawCompare = row && row.compare_at_price != null && row.compare_at_price !== ''
      ? Number(row.compare_at_price)
      : NaN;
    const compareAt = Number.isFinite(rawCompare) && rawCompare > offerPrice ? rawCompare : null;
    const sizes = Array.isArray(row && row.sizes)
      ? row.sizes.map((s) => String(s == null ? '' : s).trim()).filter(Boolean)
      : [];
    const images = [];
    const pushImage = (value) => {
      if (typeof value !== 'string') return;
      const url = value.trim();
      if (url && !images.includes(url)) images.push(url);
    };
    pushImage(row && row.image_url);
    if (row && Array.isArray(row.images)) row.images.forEach(pushImage);
    const sub = subLabelForProduct(row);
    const sizeLabel = sizes.length
      ? (sizes.length > 1 ? `${sizes[0]}–${sizes[sizes.length - 1]}` : sizes[0])
      : 'Free Size';

    return {
      id: String((row && row.id) || ''),
      productId: String((row && row.id) || ''),
      sku: String((row && row.sku) || ''),
      title,
      category: sub || COLLECTION_TITLES[collection],
      collection,
      collectionLabel: COLLECTION_TITLES[collection],
      sizeLabel,
      desc: String((row && row.description) || ''),
      image: images[0] || fallbackFor({ collection }),
      alt: title,
      offerPrice,
      compareAt,
      isOffer: Boolean(compareAt && compareAt > offerPrice),
      sizes,
      catalogName: title,
      catalogSub: sub,
      new_in: Boolean(row && row.new_in),
      created_at: String((row && row.created_at) || ''),
    };
  }

  function ensureTabsForCollections(collections) {
    if (!tabsWrap) return;
    const order = ['all', ...COLLECTION_ORDER];
    collections.forEach((key) => {
      if (!COLLECTION_LABELS[key]) return;
      if (tabsWrap.querySelector(`.ni-tab[data-filter="${key}"]`)) return;
      const btn = document.createElement('button');
      btn.className = 'ni-tab';
      btn.type = 'button';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', 'false');
      btn.dataset.filter = key;
      btn.innerHTML = `${COLLECTION_LABELS[key]} <span data-count="${key}">00</span>`;
      const targetIndex = order.indexOf(key);
      let anchor = null;
      tabsWrap.querySelectorAll('.ni-tab').forEach((tab) => {
        const tabIndex = order.indexOf(tab.dataset.filter);
        if (tabIndex !== -1 && tabIndex < targetIndex) anchor = tab;
      });
      if (anchor && anchor.nextSibling) tabsWrap.insertBefore(btn, anchor.nextSibling);
      else tabsWrap.appendChild(btn);
    });
  }

  function applyLiveNewIn(rows, meta) {
    const sourceRows = Array.isArray(rows) ? rows : [];
    const list = sourceRows.map(liveEntryFromProduct);

    /* mutate in place so any references to `products` stay valid */
    products.length = 0;
    products.push(...list);

    catalogueList = sourceRows.slice();
    resolved.clear();
    sourceRows.forEach((row) => {
      if (row && row.id) resolved.set(String(row.id), row);
    });

    ensureTabsForCollections(COLLECTION_ORDER.filter((key) => list.some((p) => p.collection === key)));

    if (state.filter !== 'all' && !list.some((p) => p.collection === state.filter)) {
      state.filter = 'all';
      state.subFilter = '';
    }
    state.page = 0;

    liveState.live = true;
    liveState.source = (meta && meta.source) || 'database';
    liveState.count = list.length;
    liveState.lastSyncAt = Date.now();
    liveState.error = null;
    liveState.degraded = Boolean(meta && meta.degraded);

    const api = window.FAEE_API;
    if (api && typeof api.hideLiveNotice === 'function') api.hideLiveNotice();

    primeCounts();
    syncTabs();
    syncSubTabs();
    syncFilterUrl();
    renderGrid();
    if (state.filter === 'all') startGridRotation();
  }

  function showNewInFallback() {
    const api = window.FAEE_API;

    /* A refresh failure must never replace already-loaded live arrivals. */
    if (liveState.live) {
      if (api && typeof api.liveNotice === 'function') {
        api.liveNotice('Live arrivals refresh paused — showing the latest loaded edit.', { sticky: true });
      }
      return;
    }

    if (liveState.source !== 'curated-fallback') {
      products.length = 0;
      products.push(...curated);
      catalogueList = null;
      resolved.clear();
      state.page = 0;
      if (state.filter !== 'all' && !products.some((p) => p.collection === state.filter)) {
        state.filter = 'all';
        state.subFilter = '';
      }
      liveState.source = 'curated-fallback';
      liveState.count = products.length;
      liveState.degraded = true;
      primeCounts();
      syncTabs();
      syncSubTabs();
      renderGrid();
      if (state.filter === 'all') startGridRotation();
      loadCatalogue(true).then(applyCatalogue);
    }

    if (api && typeof api.liveNotice === 'function') {
      api.liveNotice('Live arrivals are catching up — showing the saved edit for now.', { sticky: true });
    }
  }

  let liveRequestId = 0;
  let livePromise = null;

  function loadLiveNewIn(force = false) {
    const api = window.FAEE_API;
    if (!api || !api.api || typeof api.api.catalog !== 'function') {
      liveState.error = 'api_unavailable';
      showNewInFallback();
      return Promise.resolve(false);
    }
    if (!force && livePromise) return livePromise;

    const requestId = ++liveRequestId;
    let pending;
    pending = (async () => {
      try {
        const result = await api.api.catalog({ new_in: 'true', limit: 500, sort: 'newest' });
        if (requestId !== liveRequestId) return false;
        applyLiveNewIn(result && result.data, result && result.meta);
        return true;
      } catch (err) {
        if (requestId !== liveRequestId) return false;
        liveState.error = String((err && (err.code || err.message)) || err || 'catalog_unavailable');
        showNewInFallback();
        return false;
      } finally {
        if (livePromise === pending) livePromise = null;
      }
    })();
    livePromise = pending;
    return pending;
  }

  function collectionFromToken(token) {
    const compact = String(token || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '');
    if (CATEGORY_TO_COLLECTION[compact]) return CATEGORY_TO_COLLECTION[compact];
    const subLabel = canonicalSubLabel(token);
    return (subLabel && FALLBACK_SUB_COLLECTION[subLabel]) || '';
  }

  function collectionForSubToken(token) {
    const label = canonicalSubLabel(token);
    if (!label) return '';
    const cats = window.FAEE && Array.isArray(window.FAEE.categories) ? window.FAEE.categories : [];
    for (const cat of cats) {
      if (!cat) continue;
      const owns = (cat.subs || []).some((sub) => {
        const name = typeof sub === 'string' ? sub : (sub && sub.name);
        return canonicalSubLabel(name) === label;
      });
      if (owns) {
        const compact = String(cat.key || cat.crumb || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
        return CATEGORY_TO_COLLECTION[compact] || '';
      }
    }
    if (FALLBACK_SUB_COLLECTION[label]) return FALLBACK_SUB_COLLECTION[label];
    return '';
  }

  function applyQueryFilter() {
    let params;
    try { params = new URLSearchParams(window.location.search); } catch { return; }
    const rawSub = params.get('sub') || '';
    const rawCat = params.get('cat') || params.get('category') || '';
    let filter = rawCat ? collectionFromToken(rawCat) : '';
    let sub = canonicalSubLabel(rawSub);

    if (sub) {
      const subCollection = collectionForSubToken(sub);
      if (subCollection) {
        filter = subCollection;
        if (!subOptionsForFilter(filter).includes(sub)) sub = '';
      } else {
        sub = '';
      }
    }

    if (filter) state.filter = filter;
    state.subFilter = filter && sub && subOptionsForFilter(filter).includes(sub) ? sub : '';
  }

  /* ------------------------------------------------------------
     Boot
     ------------------------------------------------------------ */
  function boot() {
    applyQueryFilter();
    syncTabs();
    syncSubTabs();
    watchCartLabel();
    grid.setAttribute('aria-busy', 'true');

    loadLiveNewIn();
    window.addEventListener('faee:api-online', () => {
      loadLiveNewIn(true);
    });
  }

  boot();
})();
