/* ============================================================
   FAEE — Boutique ⇄ API link layer (store/link.js)
   Loaded AFTER script.js on the boutique pages. It:

     1 · Loads the live catalogue from GET /api/products
         (paginated, 2 pages of 100 = the full 142-piece edit).
     2 · Resolves every .pl-card / .bs-card to its live
         product_id (uuid) — the card's data-sku is the seed's
         verbatim SKU, the exact key the database carries.
         (nosku pieces carry no supplier code → fall back to
         unique sub+name matching.)
     3 · Stamps product_id onto the card and every action button,
         so addToCart / BUY NOW / the checkout modal all speak
         UUIDs, and mirrors ids into window.FAEE.products.
     4 · Patches the header bag button → GOES TO CHECKOUT.

   If the API cannot be reached, the last cached catalogue still
   links the cards; the boutique keeps working exactly as before
   and the link layer refreshes itself when connectivity returns.
   ============================================================ */

(() => {
  'use strict';

  if (!window.FAEE_API) return; /* core must load first */

  const API = window.FAEE_API;
  const cartBtn = document.getElementById('cartBtn');
  const badge = document.getElementById('cartBadge');

  /* ------------------------------------------------------------
     1 · Load the live catalogue
     ------------------------------------------------------------ */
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

  async function loadCatalogue() {
    let page = 1;
    const out = [];

    try {
      for (let safety = 0; safety < 8; safety++) {
        const { data, meta } = await API.api.products({ page, limit: 100 });
        out.push(...(Array.isArray(data) ? data : []));
        const pages = Number(meta && meta.pages) || 1;
        if (page >= pages || !(Array.isArray(data) && data.length)) break;
        page += 1;
      }
      const live = out.filter((p) => p && p.is_active !== false && p.id);
      if (live.length) writeCachedCatalogue(live);
      return { catalogue: live, live: true, error: null };
    } catch (err) {
      const cached = readCachedCatalogue();
      if (cached.length) return { catalogue: cached, live: false, error: null };
      return { catalogue: [], live: false, error: err };
    }
  }

  /* ------------------------------------------------------------
     2 + 3 · Resolution maps & stamping
     ------------------------------------------------------------ */
  function buildMaps(catalogue) {
    const bySku = new Map();        /* sku → [products] (cross-series legal) */
    const bySkuCategory = new Map();/* sku|category → product (exact series) */
    const bySubName = new Map();    /* sub|name → [products]    */
    const byName = new Map();       /* name → [products]        */

    for (const p of catalogue) {
      if (p.sku) {
        const skuKey = String(p.sku).trim().toUpperCase();
        if (!bySku.has(skuKey)) bySku.set(skuKey, []);
        bySku.get(skuKey).push(p);
        bySkuCategory.set(`${skuKey}|${String(p.category || '').trim().toLowerCase()}`, p);
      }
      const nameKey = String(p.name || '').trim().toLowerCase();
      if (nameKey) {
        if (!byName.has(nameKey)) byName.set(nameKey, []);
        byName.get(nameKey).push(p);
      }
      const subKey = `${String(p.subcategory || '').trim().toLowerCase()}|${nameKey}`;
      if (!bySubName.has(subKey)) bySubName.set(subKey, []);
      bySubName.get(subKey).push(p);
    }
    return { bySku, bySkuCategory, bySubName, byName };
  }

  function resolveProduct(card, maps) {
    if (!card) return null;
    const sku = (card.dataset.sku || '').trim().toUpperCase();
    if (sku) {
      /* supplier codes legitimately repeat across series (KF001…) —
         the card's own sub/category disambiguates which series it is */
      const candidates = maps.bySku.get(sku) || [];
      if (candidates.length === 1) return candidates[0];
      if (candidates.length > 1) {
        const sub = (card.dataset.sub || '').trim().toLowerCase();
        const cat = (card.dataset.cat || '').trim().toLowerCase();
        const match = candidates.find((p) => {
          const pSub = String(p.subcategory || '').trim().toLowerCase();
          const pCat = String(p.category || '').trim().toLowerCase();
          return (sub && pSub === sub) || (cat && pCat === cat);
        });
        if (match) return match;
      }
    }

    const name = (card.dataset.name || '').trim().toLowerCase();
    const sub = (card.dataset.sub || '').trim().toLowerCase();
    if (sub && name) {
      const subHit = maps.bySubName.get(`${sub}|${name}`);
      if (subHit && subHit.length === 1) return subHit[0];
    }
    if (name) {
      const hit = maps.byName.get(name);
      if (hit && hit.length === 1) return hit[0];
    }
    return null; /* stay unlinked — never guess a uuid */
  }

  function stampCards(maps) {
    let stamped = 0;
    const cards = document.querySelectorAll('.pl-card, .bs-card');
    cards.forEach((card) => {
      const p = resolveProduct(card, maps);
      if (!p) {
        card.dataset.productId = card.dataset.productId || '';
        return;
      }
      stamped += 1;
      card.dataset.productId = p.id;
      card.querySelectorAll('.pl-cart, .pl-buy').forEach((btn) => {
        btn.dataset.productId = p.id;
      });
    });
    return stamped;
  }

  function stampFacade(catalogue) {
    const facade = window.FAEE;
    if (!facade || !Array.isArray(facade.products)) return;
    const byNameKey = new Map();
    for (const live of catalogue) {
      if (live.sku) byNameKey.set(String(live.sku).trim().toUpperCase(), live);
    }
    facade.products.forEach((p) => {
      const hit = p.sku ? byNameKey.get(String(p.sku).trim().toUpperCase()) : null;
      if (hit) p.product_id = hit.id;
    });
  }

  /* ------------------------------------------------------------
     4 · Bag button → the shared bag drawer  (the click handler in
     script.js owns the ONLY bag click: it toggles the FAEE bag
     drawer; the drawer's CHECKOUT button is what reaches the
     checkout page. This layer just stamps the live shared state.)
     ------------------------------------------------------------ */
  function patchCartButton() {
    if (!cartBtn) return;
    cartBtn.classList.add('is-store-linked');
  }

  /* ------------------------------------------------------------
     BOOT + RECOVERY
     ------------------------------------------------------------ */
  let linking = false;

  async function linkBoutique() {
    if (linking) return;
    linking = true;
    try {
      const result = await loadCatalogue();
      const catalogue = result.catalogue;
      const maps = catalogue.length ? buildMaps(catalogue) : null;
      const stamped = maps ? stampCards(maps) : 0;

      if (catalogue.length) {
        /* Mirror live ids into the boutique facade, so collections.js
           and any future integration speak the same uuids. */
        stampFacade(catalogue);

        /* Re-link any previously saved bag lines that were missing a
           live product_id (e.g. added before the API was reachable). */
        let relinked = 0;
        try { relinked = API.bag.relinkFromCatalogue(catalogue) || 0; } catch { /* non-fatal */ }
        if (relinked > 0) {
          try { if (badge) badge.textContent = String(API.bag.count()); } catch {}
          try { window.dispatchEvent(new CustomEvent('faee:bag-relinked', { detail: { relinked } })); } catch {}
        }

        window.FAEE_LINK_STATUS = {
          ok: true,
          live: Boolean(result.live),
          catalogueSize: catalogue.length,
          stamped,
          relinked,
        };
        window.FAEE_LINK = { resolveNow: true, catalogue, maps };
        if (window.__faeeLinkReady) window.__faeeLinkReady(catalogue.length, stamped);
      } else {
        window.FAEE_LINK_STATUS = {
          ok: Boolean(result.live),
          live: Boolean(result.live),
          catalog: false,
          reason: result.error && result.error.code ? result.error.code : 'no_catalogue',
        };
        window.FAEE_LINK = { resolveNow: true, catalogue: [], maps: null };
        if (window.__faeeLinkReady) window.__faeeLinkReady(0, 0, result.error);
        /* stay silent in the boutique -- ADD TO CART still logs locally;
           checkout will explain what to do about unlinked entries */
      }
    } finally {
      linking = false;
    }
  }

  /* the badge reflects the real shared bag on every boutique visit */
  if (badge) badge.textContent = String(API.bag.count());
  patchCartButton();

  linkBoutique();

  /* Refresh ids + cached catalogue automatically once the API answers. */
  window.addEventListener('faee:api-online', () => { linkBoutique(); });

  window.FAEE_LINK = window.FAEE_LINK || { resolveNow: true, catalogue: [], maps: null };
})();
