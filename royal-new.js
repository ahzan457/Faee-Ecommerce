/* ============================================================
   FAEE — ROYAL SHOWCASE · NEW IN GRID CONTROLLER
   ------------------------------------------------------------
   Loaded ONLY by index.html. Renders the new-arrival cards that
   sit beneath "The Royal Showcase" banner, using the same curated
   DROP 01 data as new-in.html. If that data is ever missing or
   empty, a guaranteed store fallback is rendered instead, so the
   grid is never blank.

   The active offer price (AED 50) — not the compare-at price — is
   what gets written into the shared FAEE bag for checkout.
   ============================================================ */
(function () {
  'use strict';

  const grid = document.getElementById('royalNewGrid');
  const empty = document.getElementById('royalNewEmpty');
  if (!grid) return;

  const FALLBACK = [
    {
      id: 'rn-lilac-velvet-cordset',
      title: 'Lilac Velvet Cordset',
      category: 'Premium Short Cordset',
      collection: 'co-ords',
      collectionLabel: 'Co-Ords',
      image: './Products/Cordset/cordset (3).jpg',
      alt: 'Lilac two-piece co-ord set with relaxed lapel shirt and trousers',
      offerPrice: 50,
      compareAt: 70,
      isOffer: true,
      sizes: ['M', 'L', 'XL', 'XXL'],
      catalogName: 'Lilac Velvet Cordset',
      catalogSub: 'Premium Short Cordset',
    },
    {
      id: 'rn-mauve-muse-cordset',
      title: 'Mauve Muse Cordset',
      category: 'Premium Short Cordset',
      collection: 'co-ords',
      collectionLabel: 'Co-Ords',
      image: './Products/Cordset/cordset (1).jpg',
      alt: 'Mauve two-piece co-ord set with relaxed lapel shirt and trousers',
      offerPrice: 50,
      compareAt: 70,
      isOffer: true,
      sizes: ['M', 'L', 'XL', 'XXL'],
      catalogName: 'Mauve Muse Cordset',
      catalogSub: 'Premium Short Cordset',
    },
    {
      id: 'rn-ruby-regale-cordset',
      title: 'Ruby Regale Cordset',
      category: 'Premium Short Cordset',
      collection: 'co-ords',
      collectionLabel: 'Co-Ords',
      image: './Products/Cordset/cordset (2).jpg',
      alt: 'Ruby red two-piece co-ord set with relaxed lapel shirt and trousers',
      offerPrice: 50,
      compareAt: 70,
      isOffer: true,
      sizes: ['M', 'L', 'XL', 'XXL'],
      catalogName: 'Ruby Regale Cordset',
      catalogSub: 'Premium Short Cordset',
    },
    {
      id: 'rn-lagoon-palm-kaftan',
      title: 'Lagoon Palm Kaftan Cordset',
      category: 'Kaftan Cordset',
      collection: 'kaftan',
      collectionLabel: 'Kaftan',
      image: './Products/Kaftan/Kaftan Cordset/kaftancordset (2).jpg',
      alt: 'Lagoon palm print kaftan cordset in soft rayon cotton',
      offerPrice: 35,
      compareAt: 50,
      isOffer: false,
      sizes: [],
      catalogName: 'Lagoon Palm Kaftan Cordset',
      catalogSub: 'Kaftan Cordset',
    },
  ];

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
    return SUB_LABEL_ALIASES[label] || label;
  };

  const sizesOf = (entry) => {
    if (Array.isArray(entry.sizes)) return entry.sizes.filter(Boolean);
    if (typeof entry.sizes === 'string') {
      return entry.sizes.split(/[,/|]/).map((s) => s.trim()).filter(Boolean);
    }
    return [];
  };

  /* ------------------------------------------------------------
     Data · curated first, guaranteed fallback second
     ------------------------------------------------------------ */
  function curatedProducts() {
    const data = window.FAEE_NEW_IN;
    if (!data || !Array.isArray(data.products) || !data.products.length) return null;
    const all = data.products.filter(Boolean);
    /* Every curated DROP 01 record is a new arrival; offer pieces are
       surfaced first so the AED 50 story leads the row. */
    const chosen = all.slice()
      .sort((a, b) => Number(Boolean(b.isOffer)) - Number(Boolean(a.isOffer)))
      .slice(0, 8);
    return chosen.length ? chosen : null;
  }

  const curated = curatedProducts();
  let products = curated || FALLBACK.slice();
  let usingFallback = !curated;

  const byId = new Map(products.map((p) => [p.id, p]));
  const pickedSizes = new Map();
  const resolved = new Map();

  /* ------------------------------------------------------------
     Live catalogue linking (optional — bag/checkout still work)
     ------------------------------------------------------------ */
  function indexCatalogue(list) {
    if (!Array.isArray(list) || !list.length) return;
    const byName = new Map();
    const bySubName = new Map();

    for (const p of list) {
      if (!p || !p.id) continue;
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
      const name = normalize(entry.catalogName || entry.title);
      const sub = normalize(canonicalSubLabel(entry.catalogSub || entry.category));
      let hit = null;
      const exact = bySubName.get(`${sub}|${name}`);
      if (exact && exact.length === 1) hit = exact[0];
      if (!hit) {
        const hits = byName.get(name);
        if (hits && hits.length === 1) hit = hits[0];
      }
      if (hit) resolved.set(entry.id, hit);
    }
  }

  function mapLive(p) {
    const price = Number(p.price) || 0;
    const compare = Number(p.compare_at || p.compareAt) || price;
    const sub = canonicalSubLabel(p.subcategory);
    return {
      id: p.id || p.slug || p.name,
      title: p.name || 'FAEE Piece',
      category: sub || p.category || 'FAEE',
      collection: p.category || 'new',
      collectionLabel: p.category || 'New In',
      image: p.image_url || p.image || './Categories/cordset.jpg.jpeg',
      alt: p.name || 'FAEE new arrival',
      offerPrice: price,
      compareAt: compare > price ? compare : price,
      isOffer: compare > price,
      sizes: sizesOf(p),
      catalogName: p.name || '',
      catalogSub: sub || '',
    };
  }

  function upgradeFromCatalogue(list) {
    if (!usingFallback || !Array.isArray(list) || !list.length) return;
    const flagged = list.filter((p) => p && (p.is_new || p.isNew || p.newIn
      || p.is_offer || p.isOffer || p.compare_at || p.compareAt));
    const chosen = (flagged.length ? flagged : list)
      .filter((p) => p && p.id && p.name)
      .slice(0, 8)
      .map(mapLive);
    if (!chosen.length) return;

    products = chosen;
    usingFallback = false;
    byId.clear();
    products.forEach((p) => byId.set(p.id, p));
    pickedSizes.clear();
    render();
    indexCatalogue(list);
  }

  function readLink() {
    const catalogue = window.FAEE_LINK && window.FAEE_LINK.catalogue;
    if (Array.isArray(catalogue) && catalogue.length) {
      upgradeFromCatalogue(catalogue);
      indexCatalogue(catalogue);
    }
  }

  /* link.js boots before this file; hook its completion callback */
  const previousReady = window.__faeeLinkReady;
  window.__faeeLinkReady = function () {
    if (typeof previousReady === 'function') {
      try { previousReady.apply(this, arguments); } catch { /* non-fatal */ }
    }
    readLink();
  };
  readLink();
  window.setTimeout(readLink, 1600);

  /* ------------------------------------------------------------
     Rendering
     ------------------------------------------------------------ */
  function cardMarkup(entry, index) {
    const sizes = sizesOf(entry);
    const isOffer = Boolean(entry.isOffer) || Number(entry.compareAt) > Number(entry.offerPrice);
    const saving = Number(entry.compareAt) - Number(entry.offerPrice);
    const showSaving = isOffer && saving > 0;
    const was = Number(entry.compareAt) > 0 ? entry.compareAt : entry.offerPrice;
    const label = [entry.collectionLabel || entry.collection, entry.category]
      .filter(Boolean)
      .join(' · ');

    const sizeRow = sizes.length
      ? sizes.map((size) => `<button class="rn-size" type="button"
             data-rn-size="${esc(entry.id)}" data-size="${esc(size)}"
             aria-pressed="false">${esc(size)}</button>`).join('')
      : '<span class="rn-size is-static">FREE SIZE</span>';

    return `
      <article class="rn-card" data-rn-id="${esc(entry.id)}" style="--i:${index}">
        <div class="rn-media">
          <img src="${esc(entry.image)}" alt="${esc(entry.alt || entry.title)}"
               loading="lazy" decoding="async"
               onerror="this.onerror=null;this.src='./Categories/cordset.jpg.jpeg';" />
          <span class="rn-badge${isOffer ? '' : ' is-new'}">${isOffer ? 'NEW DROP · OFFER' : 'NEW IN'}</span>
        </div>
        <div class="rn-body">
          <p class="rn-label">${esc(label)}</p>
          <h3 class="rn-title">${esc(entry.title)}</h3>
          <div class="rn-pricing">
            <span class="rn-now"><span class="rn-cur">AED</span>${amount(entry.offerPrice)}</span>
            <s class="rn-was"><span class="rn-cur">AED</span>${amount(was)}</s>
            ${showSaving ? `<span class="rn-save">SAVE ${money(saving)}</span>` : ''}
          </div>
          <div class="rn-sizes" role="group" aria-label="Select a size for ${esc(entry.title)}">
            ${sizeRow}
          </div>
          <div class="rn-actions">
            <button class="rn-add" type="button" data-rn-act="add" data-rn-id="${esc(entry.id)}">ADD TO CART</button>
            <button class="rn-buy" type="button" data-rn-act="buy" data-rn-id="${esc(entry.id)}">BUY NOW</button>
          </div>
        </div>
      </article>`;
  }

  function render() {
    /* The grid must never be hidden: explicit grid display is set in
       royal-new.css; no opacity toggles happen here. */
    grid.innerHTML = products.map(cardMarkup).join('');
    grid.setAttribute('aria-busy', 'false');
    if (empty) empty.hidden = products.length > 0;
  }

  /* ------------------------------------------------------------
     Toast + shared bag
     ------------------------------------------------------------ */
  const toastEl = document.getElementById('toast');
  let toastTimer = null;

  function showToast(message) {
    if (!toastEl) return;
    toastEl.textContent = message;
    toastEl.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      toastEl.classList.remove('is-visible');
    }, 2400);
  }

  function animateBadge(badge) {
    if (!badge || typeof badge.animate !== 'function') return;
    badge.animate(
      [{ transform: 'scale(1)' }, { transform: 'scale(1.45)' }, { transform: 'scale(1)' }],
      { duration: 340, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    );
  }

  function syncBagChrome(count) {
    const badge = document.getElementById('cartBadge');
    if (badge) {
      const total = count == null
        ? (window.FAEE_API && window.FAEE_API.bag ? window.FAEE_API.bag.count() : null)
        : count;
      if (total != null) badge.textContent = String(total);
      animateBadge(badge);
      const cartBtn = document.getElementById('cartBtn');
      if (cartBtn && total != null) {
        cartBtn.setAttribute('aria-label', `Shopping bag, ${total} ${total === 1 ? 'item' : 'items'}`);
      }
    }
    try {
      window.dispatchEvent(new CustomEvent('faee:bag-relinked', { detail: { source: 'royal-showcase' } }));
    } catch { /* non-fatal */ }
  }

  function addToBag(entry, size) {
    if (!entry) return;
    const live = resolved.get(entry.id);
    const line = {
      product_id: live ? live.id : '',
      name: entry.title,
      display: entry.title,
      sub: entry.catalogSub || entry.category || '',
      price: Number(entry.offerPrice) || 0,
      size: size || '',
      image: entry.image || './Categories/cordset.jpg.jpeg',
      qty: 1,
    };
    if (live && live.sku) line.sku = live.sku;

    let count = null;
    if (window.FAEE_API && window.FAEE_API.bag) {
      count = window.FAEE_API.bag.add(line);
    } else {
      const key = 'faee_bag_v1';
      let list = [];
      try { list = JSON.parse(localStorage.getItem(key) || '[]'); } catch { list = []; }
      if (!Array.isArray(list)) list = [];
      list.push(line);
      try { localStorage.setItem(key, JSON.stringify(list)); } catch { /* storage blocked */ }
      count = list.length;
    }

    syncBagChrome(count);
    showToast(`${entry.title.toUpperCase()}${size ? ` · SIZE ${size}` : ''} — ${money(entry.offerPrice)} ADDED TO BAG`);
  }

  /* ------------------------------------------------------------
     Interactions
     ------------------------------------------------------------ */
  grid.addEventListener('click', (e) => {
    const sizeBtn = e.target.closest('[data-rn-size]');
    if (sizeBtn) {
      const id = sizeBtn.dataset.rnSize;
      const size = sizeBtn.dataset.size || '';
      pickedSizes.set(id, size);
      const card = sizeBtn.closest('.rn-card');
      if (card) {
        card.querySelectorAll('.rn-size[data-size]').forEach((btn) => {
          const on = btn === sizeBtn;
          btn.classList.toggle('is-selected', on);
          btn.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
      }
      return;
    }

    const action = e.target.closest('[data-rn-act]');
    if (!action) return;
    e.preventDefault();

    const entry = byId.get(action.dataset.rnId);
    if (!entry) return;

    const sizes = sizesOf(entry);
    let size = pickedSizes.get(entry.id) || '';
    if (sizes.length && !size) {
      showToast('SELECT YOUR SIZE');
      const chip = action.closest('.rn-card')?.querySelector('.rn-size[data-size]');
      if (chip) chip.focus();
      return;
    }
    if (!sizes.length) size = '';

    addToBag(entry, size);

    if (action.dataset.rnAct === 'buy') {
      showToast(`OPENING SECURE CHECKOUT — ${money(entry.offerPrice)}`);
      window.setTimeout(() => { window.location.href = 'checkout.html'; }, 520);
    }
  });

  /* ------------------------------------------------------------
     Boot
     ------------------------------------------------------------ */
  render();
})();
