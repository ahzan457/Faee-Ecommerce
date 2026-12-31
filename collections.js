/* ============================================================
   FAEE — COLLECTIONS PAGE CONTROLLER (collections.js)
   Loaded by collections.html, after script.js.

   Owns every interaction visible only on the collections page:
     1 · Category carousel click + the 4-SECOND HOLD timer policy:
         a click transitions the hero/banner at once, pauses the
         auto-rotation, holds the clicked category for exactly 4s,
         then the natural carousel loop resumes free-running unless
         the visitor interacts again (each interaction re-arms).
     2 · "Our Collections" marquee cards → instant category filter.
     3 · Sub-category chip bar (ALL <CATEGORY> · one tab per sub)
         → instant grid narrowing, no page movement.

   Filtering itself always funnels through script.js's ONE writer
   (FAEE.setFilter → setSubFilter), so the grid, breadcrumbs, card
   highlights, piece count and chip bar can never drift apart.
   ============================================================ */
(function () {
  'use strict';

  const FA = window.FAEE || null;
  const dyn = window.FAEE_dynasty || null;
  if (!FA) {
    console.warn('[collections.js] script.js facade missing — collections page degraded');
    return;
  }

  /* ================================================================
     1 · CAROUSEL CLICK & 4-SECOND HOLD POLICY
     Every interaction (category card, sub-category tab, chip, deep
     ?cat= link) re-arms the SAME single timer — never stacked:
       * t = 0ms  → auto-rotation paused immediately
       * 0–4000ms → the selected category holds the hero/banner
       * t = 4000ms → the natural carousel rotation loop resumes
     Clearing the filter (VIEW ALL, re-click active card, breadcrumb)
     hands the carousel straight back to free-running rotation.
     ================================================================ */
  const HOLD_MS = (dyn && dyn.period) || 4000; /* exactly the 4s spec interval */
  let holdTimer = null;

  function holdCarousel4s() {
    if (!dyn) return;
    if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; } /* re-arm only */
    dyn.pauseLoop();
    holdTimer = setTimeout(() => {
      holdTimer = null;
      dyn.resumeLoop(); /* the natural rotation loop picks up here */
    }, HOLD_MS);
  }

  function releaseCarousel() {
    if (!dyn) return;
    if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
    dyn.resumeLoop();
  }

  /* arming point — script.js dispatches 'dyn-goto' on every filter
     change: pause=true (a selection) holds the carousel 4s,
     pause=false (fully cleared) returns it to natural rotation at once */
  const dynastyEl = document.getElementById('dynasty');
  if (dynastyEl) {
    dynastyEl.addEventListener('dyn-goto', (e) => {
      const detail = e.detail || {};
      if (detail.pause) holdCarousel4s();
      else releaseCarousel();
    });
  }

  /* ================================================================
     2 · "OUR COLLECTIONS" MARQUEE — category click → filter + hold
     Delegated because the marquee script duplicates its markup —
     every copy of a category card must react identically. Clicking
     a card: gold-rings it in all copies, filters the grid to that
     parent category (default view = ALL <CATEGORY>), scrolls to the
     grid, and holds the hero 4s on the matching slide.
     ================================================================ */
  const ourCollections = document.getElementById('our-collections');
  const ocActivate = (card) => {
    const cat = card.dataset.cat;
    if (!cat) return;
    /* every click applies this exact parent category and clears any
       stale sub-category / age filter — never falls back to all pieces */
    FA.setFilter(cat, { age: null }); /* one writer → paint + scroll + hold */
  };
  if (ourCollections) {
    ourCollections.addEventListener('click', (e) => {
      const card = e.target.closest('.oc-card');
      if (!card) return;
      e.preventDefault();
      ocActivate(card);
    });
    /* keyboard parity — Enter / Space activate the focused card */
    ourCollections.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const card = e.target.closest('.oc-card');
      if (!card) return;
      e.preventDefault();
      ocActivate(card);
    });
  }

  const marqueeTrack = document.getElementById('collectionsMarquee');
  const marqueeEscHtml = typeof FA.escHtml === 'function'
    ? FA.escHtml
    : (v) => String(v == null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  function customMarqueeCardHtml(cat) {
    const title = cat.title || cat.crumb || '';
    const crumb = cat.crumb || String(title).toUpperCase();
    const img = Array.isArray(cat.imgs) && cat.imgs[0] ? cat.imgs[0] : '';
    return `<div class="oc-card" data-cat="${FA.escAttr(crumb)}" data-custom-card="1" role="button" tabindex="0" aria-label="Shop the ${FA.escAttr(title)} collection" style="min-width: 180px; height: 280px; border-radius: 90px 90px 0 0; border: 1.5px solid #D4AF37; overflow: hidden; display: flex; flex-direction: column; background: #fff; flex-shrink: 0;">
      <img src="${FA.escAttr(img)}" style="width: 100%; height: 210px; object-fit: cover; object-position: center top;" alt="${FA.escAttr(title)}">
      <div style="background: #2B070B; height: 70px; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 6px;">
        <span style="color: #D4AF37; font-size: 9px; margin-bottom: 3px;"></span>
        <span style="color: #FAF6F0; font-family: 'Playfair Display', serif; font-size: 11px; letter-spacing: 1px; font-weight: bold; text-align: center;">${marqueeEscHtml(crumb)}</span>
      </div>
    </div>`;
  }

  /* Append saved custom categories to both halves of the duplicated
     marquee track so the existing seamless loop keeps its period. */
  function renderCustomMarqueeCards() {
    if (!marqueeTrack) return;
    marqueeTrack.querySelectorAll('.oc-card[data-custom-card]').forEach((card) => card.remove());
    const customCats = (FA.categories || []).filter((cat) => cat && cat.custom === true);
    if (!customCats.length) return;
    const baseCount = Math.floor(marqueeTrack.children.length / 2);
    const html = customCats.map(customMarqueeCardHtml).join('');
    const firstHalf = document.createElement('template');
    firstHalf.innerHTML = html;
    if (marqueeTrack.children[baseCount]) {
      marqueeTrack.insertBefore(firstHalf.content, marqueeTrack.children[baseCount]);
    } else {
      marqueeTrack.appendChild(firstHalf.content);
    }
    const secondHalf = document.createElement('template');
    secondHalf.innerHTML = html;
    marqueeTrack.appendChild(secondHalf.content);
  }

  /* ================================================================
     3 · SUB-CATEGORY CHIP BAR — dynamic, per-collection, zero page
     movement. script.js (the engine) dispatches the 'fa-filter'
     contract with the resolved filter state on EVERY selection:
       * the bar re-renders itself from the ACTIVE CATEGORY's own
         config — "All <Category>" + every configured sub tab, so
         newly added sub-categories stay selectable before their
         first product lands, plus any extra stocked subs;
       * a sub tab click narrows the grid to exactly that sub, across
         whichever parent collection is active — Kaftan, Hijabs,
         Prayer Wear, Nightwear, Accessories, Kids, Maternity,
         Cordsets — all driven by data, nothing hard-coded;
       * the bar hides when the whole boutique is un-filtered.
     ================================================================ */
  /* Derive the active category's sub list from its configured order
     (kept selectable even before a sub has stocked pieces), then
     append any extra stocked subs found in the live product dataset.
     Config order stays authoritative so Shimmer / Printed Hijab and
     Pyjama Set / Night Gowns chips render alongside stocked edits. */
  function subsForCategory(cat) {
    const owned = new Set();
    (FA.products || []).forEach((p) => {
      if (p && p.sub && FA.subToCat[p.sub] === cat.crumb) owned.add(p.sub);
    });

    const ordered = [];
    (cat.subs || []).forEach((sub) => {
      if (!sub || !sub.name) return;
      if (!ordered.includes(sub.name)) ordered.push(sub.name);
    });
    (FA.products || []).forEach((p) => {
      if (p && p.sub && owned.has(p.sub) && !ordered.includes(p.sub)) ordered.push(p.sub);
    });
    return ordered;
  }

  function renderSubBar(resolved) {
    const bar = document.getElementById('plSubBar');
    if (!bar) return;
    const crumb = resolved.mode === 'cat'
      ? resolved.value
      : (resolved.mode === 'sub' ? (resolved.cat || FA.subToCat[resolved.value]) : null);
    const cat = crumb ? FA.catByCrumb[crumb] : null;
    if (!cat) { bar.hidden = true; bar.innerHTML = ''; return; }

    const subs = subsForCategory(cat);
    const chips = [
      `<button type="button" class="pl-chip${resolved.mode === 'cat' ? ' is-active' : ''}"
               data-cat="${FA.escAttr(cat.crumb)}">All ${FA.escAttr(cat.title)}</button>`
    ].concat(subs.map((name) => `
      <button type="button" class="pl-chip${resolved.mode === 'sub' && resolved.value === name ? ' is-active' : ''}"
              data-sub="${FA.escAttr(name)}">${FA.escAttr(name)}</button>`));

    bar.innerHTML = chips.join('').replace(/\n\s+/g, ' ');
    bar.hidden = false;
  }

  /* ================================================================
     4 · URL STATE — every user selection writes ?cat= / ?sub= and
     browser back/forward re-applies it through the same writer.
     Boot and history application suppress writes so the address bar
     never gains duplicate entries. The URL hash mirrors the active
     collection section when one of the 8 collection anchors is in use.
     ================================================================ */
  let applyingHistory = false;

  function isSectionKey(token) {
    return (FA.categories || []).some((cat) => cat && cat.key === token);
  }

  function decodeHash() {
    const raw = String(window.location.hash || '').replace(/^#/, '');
    if (!raw) return '';
    try { return decodeURIComponent(raw); } catch { return raw; }
  }

  /* any section token (hash id, crumb, key, sub) → descriptor or null */
  function sectionByKey(value) {
    const token = String(value == null ? '' : value).replace(/^#/, '').trim();
    if (!token) return null;
    const cats = FA.categories || [];
    let idx = typeof FA.sectionIndexFromToken === 'function'
      ? FA.sectionIndexFromToken(token)
      : -1;
    if (idx < 0) {
      const norm = FA.normalize(token);
      if (norm) {
        const crumb = FA.subToCat[norm] || norm;
        idx = cats.findIndex((c) => c.crumb === crumb || c.key === token.toLowerCase());
      }
    }
    if (idx < 0 || !cats[idx]) return null;
    return { index: idx, key: cats[idx].key, crumb: cats[idx].crumb, title: cats[idx].title };
  }

  function categoryKeyForResolved(resolved) {
    if (!resolved || resolved.mode === 'all') return null;
    const crumb = resolved.mode === 'sub'
      ? (resolved.cat || FA.subToCat[resolved.value] || null)
      : resolved.value;
    if (!crumb || !FA.catByCrumb || !FA.catByCrumb[crumb]) return null;
    return FA.catByCrumb[crumb].key;
  }

  /* remember the active section so the next Discover click advances from it */
  function recordSectionIndex(resolved) {
    const key = categoryKeyForResolved(resolved);
    if (!key) return;
    const section = sectionByKey(key);
    if (!section) return;
    if (typeof FA.setDiscoverIndex === 'function') {
      FA.setDiscoverIndex(section.index);
    } else {
      try { window.sessionStorage.setItem('faee.discover.collectionIndex', String(section.index)); } catch { /* restricted */ }
    }
  }

  function activeAgeKey(resolved) {
    if (resolved && resolved.age) return resolved.age;
    if (typeof FA.getAge === 'function') return FA.getAge() || null;
    return null;
  }

  function urlForFilter(resolved) {
    const url = new URL(window.location.href);
    url.searchParams.delete('category'); /* legacy alias folds into ?cat= */
    if (resolved && resolved.mode === 'sub') {
      const crumb = resolved.cat || FA.subToCat[resolved.value] || null;
      if (crumb) url.searchParams.set('cat', crumb);
      else url.searchParams.delete('cat');
      url.searchParams.set('sub', resolved.value);
      const age = activeAgeKey(resolved);
      if (age) url.searchParams.set('age', age);
      else url.searchParams.delete('age');
    } else if (resolved && resolved.mode === 'cat') {
      url.searchParams.set('cat', resolved.value);
      url.searchParams.delete('sub');
      url.searchParams.delete('age');
    } else {
      url.searchParams.delete('cat');
      url.searchParams.delete('sub');
      url.searchParams.delete('age');
    }
    return url;
  }

  function applyUrlForSection(resolved, sectionKey, mode) {
    const url = urlForFilter(resolved);
    if (sectionKey) url.hash = '#' + sectionKey;
    const next = url.pathname + url.search + url.hash;
    const current = window.location.pathname + window.location.search + window.location.hash;
    if (next === current) return;
    const state = {
      faFilter: resolved && resolved.mode !== 'all' ? resolved.value : null,
      faAge: activeAgeKey(resolved),
      faSection: sectionKey || null,
    };
    try {
      if (mode === 'replace') window.history.replaceState(state, '', next);
      else if (mode === 'push') window.history.pushState(state, '', next);
    } catch {
      /* restricted history (file://, sandbox) — filtering still works */
    }
  }

  function syncFilterUrl(resolved, options = {}) {
    if (applyingHistory) return;
    const url = urlForFilter(resolved);
    const activeKey = categoryKeyForResolved(resolved);
    const activeHash = decodeHash();
    /* keep a discovered section hash aligned with the active category */
    if (activeKey) {
      if (isSectionKey(activeHash) && activeHash !== activeKey) url.hash = '#' + activeKey;
    } else if (isSectionKey(activeHash)) {
      url.hash = '';
    }
    const next = url.pathname + url.search + url.hash;
    const current = window.location.pathname + window.location.search + window.location.hash;
    if (next === current) return;

    const state = {
      faFilter: resolved && resolved.mode !== 'all' ? resolved.value : null,
      faAge: activeAgeKey(resolved),
    };
    try {
      if (options.replace) window.history.replaceState(state, '', next);
      else window.history.pushState(state, '', next);
    } catch {
      /* restricted history (file://, sandbox) — filtering still works */
    }
  }

  /* Read the canonical filter + age bracket from the address bar,
     tolerant of the ?category= alias, slug casing and ?sub= links. */
  function filterStateFromUrl() {
    const params = new URLSearchParams(window.location.search);
    const rawSub = params.get('sub');
    const sub = FA.normalize(rawSub)
      || (rawSub && (FA.products || []).some((p) => p.sub === rawSub) ? rawSub : null);
    const age = typeof FA.normalizeAge === 'function'
      ? FA.normalizeAge(params.get('age'))
      : null;
    if (sub && (FA.subToCat[sub] || (FA.products || []).some((p) => p.sub === sub))) {
      return { value: sub, age };
    }

    const cat = FA.normalize(params.get('cat') || params.get('category'));
    return { value: cat || null, age: null };
  }

  /* the engine contract: re-render the bar and mirror state to the URL */
  window.addEventListener('fa-filter', (e) => {
    renderSubBar(e.detail);
    recordSectionIndex(e.detail);
    syncFilterUrl(e.detail);
  });

  /* back / forward — re-apply the historical filter without scrolling */
  window.addEventListener('popstate', () => {
    const state = filterStateFromUrl();
    applyingHistory = true;
    try {
      FA.setFilter(state.value, { scroll: false, age: state.age });
    } finally {
      applyingHistory = false;
    }
  });

  /* instant re-filter on chip click — the chip carries its slot on
     data-sub (exact sub) or data-cat (parent reset) */
  const plSubBar = document.getElementById('plSubBar');
  if (plSubBar) {
    plSubBar.addEventListener('click', (e) => {
      const chip = e.target.closest('.pl-chip');
      if (!chip) return;
      FA.setFilter(chip.dataset.sub || chip.dataset.cat || null, { scroll: true, age: null });
    });
  }

  /* ---- deep-link boot — collections.html?cat=HIJABS opens with the
     chosen category already filtered; its slide is held for the 4s
     window, then the carousel resumes natural rotation ------------ */
  /* Render the filter bar + grid first, then glide down to the listing
     so a category link from the homepage lands on the products instead
     of the top hero. Only fires when the URL carries a filter; a plain
     collections.html visit stays at the top. */
  function prefersReducedMotion() {
    return typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  function autoScrollToListing() {
    const target = document.getElementById('productListing');
    if (!target) return;
    const behavior = prefersReducedMotion() ? 'auto' : 'smooth';
    const glide = () => {
      try {
        target.scrollIntoView({ behavior, block: 'start' });
      } catch {
        try { target.scrollIntoView(true); } catch { /* no scroll support */ }
      }
    };
    /* two frames let the chips, count and grid classes paint first */
    requestAnimationFrame(() => requestAnimationFrame(glide));
  }

  /* Homepage campaign deep link — glide to the looping "OUR COLLECTIONS"
     marquee itself. The tiny head guard in collections.html has already
     removed an arriving #our-collections fragment, so this is the only
     scroll the visitor sees; the shareable hash is restored afterwards
     without triggering a second jump. */
  function autoScrollToCollections() {
    const target = document.getElementById('our-collections');
    if (!target) return;
    const glide = () => {
      target.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
      if (window.__faDeepLinkSection === 'our-collections'
          && window.location.hash !== '#our-collections') {
        try {
          const url = new URL(window.location.href);
          url.hash = '#our-collections';
          window.history.replaceState(
            window.history.state,
            '',
            url.pathname + url.search + url.hash
          );
        } catch {
          /* restricted history — the smooth scroll already happened */
        }
      }
    };
    /* two frames let fonts, chips and marquee cards settle first */
    requestAnimationFrame(() => requestAnimationFrame(glide));
  }

  /* ---- section activation + smooth glide (Discover cycling) ---- */
  let sectionScrollRaf = 0;

  function sectionTargetFor(section) {
    if (!section) return null;
    return document.getElementById(section.key)
      || document.querySelector('[data-collection-anchor="' + section.key + '"]')
      || document.getElementById('dynasty')
      || document.getElementById('our-collections')
      || document.getElementById('productListing')
      || null;
  }

  function focusSectionSafely(node) {
    if (!node) return;
    const active = document.activeElement;
    if (active && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName || '')) return;
    if (document.querySelector('.co-modal.is-open, .pd-modal.is-open, .faq-modal.is-open, .bag-drawer.is-open')) return;
    const hadTabindex = node.hasAttribute('tabindex');
    if (!hadTabindex) node.setAttribute('tabindex', '-1');
    try {
      node.focus({ preventScroll: true });
    } catch {
      /* older browsers without preventScroll — skip focus to avoid a jump */
      if (!hadTabindex) node.removeAttribute('tabindex');
      return;
    }
    if (!hadTabindex) {
      node.addEventListener('blur', () => node.removeAttribute('tabindex'), { once: true });
    }
  }

  function paintActiveAnchor(section) {
    document.querySelectorAll('[data-collection-anchor]').forEach((anchor) => {
      const on = !!section && anchor.getAttribute('data-collection-anchor') === section.key;
      anchor.classList.toggle('is-active', on);
      if (on) anchor.setAttribute('aria-current', 'true');
      else anchor.removeAttribute('aria-current');
    });
  }

  function glideToSection(section, opts = {}) {
    const behavior = opts.behavior === 'auto' || prefersReducedMotion() ? 'auto' : 'smooth';
    const target = sectionTargetFor(section);
    paintActiveAnchor(section);
    if (!target) return false;
    const run = () => {
      try {
        target.scrollIntoView({ behavior, block: 'start' });
      } catch {
        try { target.scrollIntoView(true); } catch { /* no scroll support */ }
      }
      if (opts.focus !== false) {
        focusSectionSafely(document.getElementById('dynasty') || target);
      }
    };
    if (behavior === 'smooth') {
      if (sectionScrollRaf) cancelAnimationFrame(sectionScrollRaf);
      sectionScrollRaf = requestAnimationFrame(() => {
        sectionScrollRaf = requestAnimationFrame(() => {
          sectionScrollRaf = 0;
          run();
        });
      });
    } else {
      run();
    }
    return true;
  }

  function openCollection(value, options = {}) {
    const section = sectionByKey(value);
    const behavior = options.behavior === 'auto' || prefersReducedMotion() ? 'auto' : 'smooth';

    /* unknown token → safe fallback: scroll to a real element if present,
       otherwise leave the page untouched (never throw / never hard jump) */
    if (!section) {
      const raw = String(value == null ? '' : value).replace(/^#/, '').trim();
      const fallback = (raw && document.getElementById(raw))
        || document.getElementById('dynasty')
        || document.getElementById('our-collections')
        || document.getElementById('productListing')
        || null;
      if (fallback) {
        try { fallback.scrollIntoView({ behavior, block: 'start' }); } catch { /* no scroll */ }
      }
      return false;
    }

    const historyMode = options.history === 'replace'
      ? 'replace'
      : (options.history === 'none' ? 'none' : 'push');

    /* 1 · activate / filter through the single writer, without its
       built-in jump to the listing (we own the smooth section glide) */
    applyingHistory = true;
    try {
      FA.setFilter(section.crumb, { scroll: false });
    } finally {
      applyingHistory = false;
    }

    /* 2 · mirror filter + section hash into the address bar via the
       history API (never location.hash = … so no native anchor jump) */
    if (historyMode !== 'none') {
      applyUrlForSection(FA.resolve(FA.getActive()), section.key, historyMode);
    }

    /* 3 · persist the visited index for the next Discover click */
    if (typeof FA.setDiscoverIndex === 'function') {
      FA.setDiscoverIndex(section.index);
    }

    /* 4 · gentle glide after grid/chips/crossfade paint */
    return glideToSection(section, {
      behavior,
      focus: options.focus !== false,
    });
  }

  FA.openCollection = openCollection;

  /* hash navigation on this page (manual hash edit, native #anchor click,
     back/forward) re-activates the matching collection cleanly */
  window.addEventListener('hashchange', () => {
    const token = decodeHash();
    if (!token) return;
    if (token === 'our-collections') {
      const target = document.getElementById('our-collections');
      if (target) {
        try { target.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch { /* no scroll */ }
      }
      return;
    }
    const section = sectionByKey(token);
    if (section) {
      openCollection(section.key, {
        history: 'replace',
        behavior: 'smooth',
        focus: true,
        source: 'hash',
      });
      return;
    }
    /* unknown / missing anchor → glide only if a real element exists */
    const target = document.getElementById(token);
    if (target) {
      try { target.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch { /* no scroll */ }
    }
  });

  /* boot paint — the engine's fa-filter dispatches fired before this
     controller existed, so paint once from the live filter state */
  const bootFilter = FA.getActive();
  const bootResolved = Object.assign({}, FA.resolve(bootFilter), {
    age: typeof FA.getAge === 'function' ? FA.getAge() : null,
  });
  const bootParams = new URLSearchParams(window.location.search);
  const bootHasFilterQuery = bootParams.has('cat')
    || bootParams.has('category')
    || bootParams.has('sub')
    || bootParams.has('age');
  const bootHashRaw = window.__faDeepLinkSection || decodeHash();
  const bootHashToken = String(bootHashRaw || '').replace(/^#/, '');
  const bootSectionHash = bootHashToken === 'our-collections';
  const bootHashSection = bootHashToken && !bootSectionHash
    ? sectionByKey(bootHashToken)
    : null;
  const bootSectionQuery = bootParams.get('section') === 'collections';

  renderSubBar(bootResolved);
  recordSectionIndex(bootResolved);

  /* Consume ?section=collections after it has done its job so a later
     filter selection (or reload) doesn't keep re-triggering the marquee. */
  if (bootSectionQuery) {
    const clean = new URL(window.location.href);
    clean.searchParams.delete('section');
    try {
      window.history.replaceState(
        window.history.state,
        '',
        clean.pathname + clean.search + clean.hash
      );
    } catch {
      /* restricted history — the scroll prefix still ran */
    }
  }

  const bootQueryActive = bootHasFilterQuery && bootResolved.mode !== 'all';

  if (bootQueryActive) {
    const activeKey = categoryKeyForResolved(bootResolved);
    if (bootHashSection && activeKey && bootHashSection.key === activeKey) {
      /* reloaded/opened a Discover deep link whose filter matches the
         section hash — keep the chosen category/sub filter aligned with
         the section hash and still land on the filtered product listing */
      applyUrlForSection(bootResolved, bootHashSection.key, 'replace');
      if (typeof FA.setDiscoverIndex === 'function') FA.setDiscoverIndex(bootHashSection.index);
      paintActiveAnchor(bootHashSection);
      autoScrollToListing();
      if (dyn) holdCarousel4s();
    } else {
      /* An explicit filter query is the more specific intent (and can coexist
         with a leftover #our-collections hash after filtering); it wins so a
         reload of ?cat=… still lands on the products. */
      syncFilterUrl(bootResolved, { replace: true });
      autoScrollToListing();
      if (dyn) holdCarousel4s();
    }
  } else if (bootHashSection) {
    /* Discover deep link (#kaftan …): activate the matching category and
       glide to its section; safe fallback runs inside openCollection */
    openCollection(bootHashSection.key, {
      history: 'replace',
      behavior: 'smooth',
      focus: true,
      source: 'boot',
    });
  } else {
    /* no active filter: canonicalize any leftover query quietly */
    syncFilterUrl(bootResolved, { replace: true });
    if (bootSectionHash || bootSectionQuery) {
      autoScrollToCollections();
    }
  }

  renderCustomMarqueeCards();

  /* custom categories arrive with the live catalog sync — append their
     marquee cards and refresh the sub-category bar from the new list */
  window.addEventListener('faee:catalog-live', () => {
    renderCustomMarqueeCards();
    const resolved = Object.assign({}, FA.resolve(FA.getActive()), {
      age: typeof FA.getAge === 'function' ? FA.getAge() : null,
    });
    renderSubBar(resolved);
    if (!FA.getActive()) {
      const hashSection = sectionByKey(decodeHash());
      const customHash = hashSection
        && (FA.categories || []).some((cat) => cat && cat.key === hashSection.key && cat.custom);
      if (customHash) {
        openCollection(hashSection.key, {
          history: 'replace',
          behavior: 'smooth',
          focus: false,
          source: 'custom-live',
        });
      }
    }
  });
})();
