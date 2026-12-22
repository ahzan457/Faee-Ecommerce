/* ============================================================
   FAEE — THE JOURNAL
   Renders the story grid + collection rail, handles category
   filters, and powers the full-article reader with hash routing,
   keyboard navigation, focus trapping and scroll progress.
   ============================================================ */

(() => {
  'use strict';

  const DATA = window.FAEE_JOURNAL;
  if (!DATA || !Array.isArray(DATA.articles) || !DATA.articles.length) return;

  const articles = DATA.articles;
  const total = articles.length;
  const HASH_PREFIX = '#read/';
  const pad2 = (n) => String(n).padStart(2, '0');

  /* ---------- DOM ---------- */
  const grid = document.getElementById('jrGrid');
  const shopGrid = document.getElementById('jrShopGrid');
  const resultEl = document.getElementById('jrResult');
  const filterBtns = Array.from(document.querySelectorAll('.jr-chip[data-filter]'));

  const reader = document.getElementById('jrReader');
  const panel = document.getElementById('jrReaderPanel');
  const progressEl = document.getElementById('jrReaderProgress');
  const countEl = document.getElementById('jrReaderCount');
  const prevBtn = document.getElementById('jrReaderPrev');
  const nextBtn = document.getElementById('jrReaderNext');
  const closeBtn = document.getElementById('jrReaderClose');
  const backBtn = document.getElementById('jrReaderBack');
  const scrollEl = document.getElementById('jrReaderScroll');
  const articleEl = document.getElementById('jrArticle');
  const pagerEl = document.getElementById('jrReaderPager');
  const liveEl = document.getElementById('jrReaderLive');
  const readerFoot = document.querySelector('.jr-reader-foot');

  const navbar = document.getElementById('navbar');
  const mainEl = document.getElementById('jrMain');
  const footerEl = document.getElementById('jrFooter');
  const skipLink = document.getElementById('jrSkip');

  if (!grid || !shopGrid || !reader || !panel || !scrollEl || !articleEl || !pagerEl) return;

  /* ---------- Helpers ---------- */
  const escHtml = (v) => String(v == null ? '' : v)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

  const escAttr = escHtml;

  const baseUrl = window.location.pathname + window.location.search;
  const baseTitle = document.title;

  if (readerFoot && DATA.issue) {
    readerFoot.textContent = `FAEE JOURNAL · ${DATA.issue.toUpperCase()} · CRAFTED IN THE NAME OF STYLE`;
  }

  /* ============================================================
     STORY GRID
     ============================================================ */
  function cardHtml(article, index) {
    const first = index === 0;
    const num = pad2(index + 1);
    return `
      <article
        class="jr-card"
        data-index="${index}"
        data-category="${escAttr(article.chip)}"
        style="--jr-i:${index}"
      >
        <button
          type="button"
          class="jr-card-media"
          data-jr-open="${index}"
          tabindex="-1"
          aria-hidden="true"
        >
          <img
            src="${escAttr(article.cover.src)}"
            alt="${escAttr(article.cover.alt)}"
            loading="${first ? 'eager' : 'lazy'}"
            decoding="async"
            ${first ? 'fetchpriority="high"' : ''}
          />
          <span class="jr-card-badge">${escHtml(article.badge)}</span>
          <span class="jr-card-index" aria-hidden="true">${num}</span>
        </button>

        <div class="jr-card-body">
          <div class="jr-card-meta">
            <span class="jr-card-chip">${escHtml(article.category)}</span>
            <span class="jr-card-date">${escHtml(article.dateShort)}</span>
          </div>

          <h3 class="jr-card-title">${escHtml(article.title)}</h3>
          <p class="jr-card-excerpt">${escHtml(article.excerpt)}</p>

          <div class="jr-card-foot">
            <span class="jr-card-read">${escHtml(article.readTime)}</span>
            <button
              type="button"
              class="jr-card-more"
              data-jr-open="${index}"
              aria-haspopup="dialog"
              aria-label="Read more: ${escAttr(article.title)}"
            >
              <span>Read More</span>
              <span class="jr-card-arrow" aria-hidden="true">→</span>
            </button>
          </div>
        </div>
      </article>`;
  }

  function renderGrid() {
    grid.innerHTML = articles.map(cardHtml).join('');
  }

  function renderShopRail() {
    const collections = Array.isArray(DATA.collections) ? DATA.collections : [];
    shopGrid.innerHTML = collections.map((c) => `
      <a class="jr-shop-card" href="${escAttr(c.href)}" aria-label="Shop the ${escAttr(c.name)} collection">
        <span class="jr-shop-media">
          <img src="${escAttr(c.image)}" alt="${escAttr(c.alt)}" loading="lazy" decoding="async" />
        </span>
        <span class="jr-shop-info">
          <span class="jr-shop-name">${escHtml(c.name)}</span>
          <span class="jr-shop-arrow" aria-hidden="true">Explore <span>→</span></span>
        </span>
      </a>`).join('');
  }

  /* ============================================================
     FILTERS
     ============================================================ */
  let activeFilter = 'all';

  function describeResult(count, filter) {
    if (filter === 'all') return `Showing ${count} of ${total} stories`;
    const btn = filterBtns.find((b) => b.dataset.filter === filter);
    const label = btn ? btn.textContent.trim() : filter;
    return count === 1
      ? `Showing 1 story in ${label}`
      : `Showing ${count} stories in ${label}`;
  }

  function applyFilter(filter) {
    activeFilter = filter;
    let visible = 0;

    filterBtns.forEach((btn) => {
      btn.setAttribute('aria-pressed', btn.dataset.filter === filter ? 'true' : 'false');
    });

    grid.classList.toggle('is-filtered', filter !== 'all');

    grid.querySelectorAll('.jr-card').forEach((card) => {
      const show = filter === 'all' || card.dataset.category === filter;
      card.hidden = !show;
      if (show) visible += 1;
    });

    if (resultEl) resultEl.textContent = describeResult(visible, filter);
  }

  filterBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const filter = btn.dataset.filter || 'all';
      if (filter === activeFilter) return;
      applyFilter(filter);
    });
  });

  /* ============================================================
     ARTICLE RENDERER
     ============================================================ */
  function renderBlock(block) {
    if (!block || !block.type) return '';

    switch (block.type) {
      case 'p':
        return `<p>${block.text}</p>`;

      case 'h2':
        return `<h2>${escHtml(block.text)}</h2>`;

      case 'quote':
        return `
          <blockquote class="jr-pullquote">
            <p>${escHtml(block.text)}</p>
            ${block.cite ? `<cite>${escHtml(block.cite)}</cite>` : ''}
          </blockquote>`;

      case 'list': {
        const tag = block.ordered ? 'ol' : 'ul';
        const cls = block.ordered ? 'jr-list jr-list--ordered' : 'jr-list jr-list--bullet';
        const items = (block.items || []).map((item) => {
          if (typeof item === 'string') return `<li>${item}</li>`;
          const label = item.label ? `<strong>${escHtml(item.label)}.</strong> ` : '';
          return `<li>${label}${item.text || ''}</li>`;
        }).join('');
        return `
          <div class="jr-list-wrap">
            ${block.title ? `<h3 class="jr-list-title">${escHtml(block.title)}</h3>` : ''}
            <${tag} class="${cls}" role="list">${items}</${tag}>
          </div>`;
      }

      case 'figure':
        return `
          <figure class="jr-figure">
            <img src="${escAttr(block.src)}" alt="${escAttr(block.alt)}" />
            ${block.caption ? `<figcaption>${escHtml(block.caption)}</figcaption>` : ''}
          </figure>`;

      case 'gallery': {
        const figures = (block.items || []).map((item) => `
          <figure>
            <img src="${escAttr(item.src)}" alt="${escAttr(item.alt)}" />
            ${item.caption ? `<figcaption>${escHtml(item.caption)}</figcaption>` : ''}
          </figure>`).join('');
        return `<div class="jr-gallery">${figures}</div>`;
      }

      case 'callout':
        return `
          <aside class="jr-callout">
            ${block.title ? `<p class="jr-callout-title">${escHtml(block.title)}</p>` : ''}
            <p>${escHtml(block.text || '')}</p>
          </aside>`;

      case 'takeaways':
        return `
          <section class="jr-takeaways" aria-label="${escAttr(block.title || 'Takeaways')}">
            <p class="jr-takeaways-title">${escHtml(block.title || 'Takeaways')}</p>
            <ul role="list">
              ${(block.items || []).map((item) => `<li>${escHtml(item)}</li>`).join('')}
            </ul>
          </section>`;

      case 'cta': {
        const links = (block.links || []).map((link, i) => `
          <a class="jr-cta-link jr-cta-link--${i === 0 ? 'solid' : 'ghost'}" href="${escAttr(link.href)}">
            <span>${escHtml(link.label)}</span>
            <span aria-hidden="true">→</span>
          </a>`).join('');
        return `
          <aside class="jr-cta">
            <div class="jr-cta-copy">
              ${block.title ? `<p class="jr-cta-title">${escHtml(block.title)}</p>` : ''}
              ${block.text ? `<p class="jr-cta-text">${escHtml(block.text)}</p>` : ''}
            </div>
            <div class="jr-cta-links">${links}</div>
          </aside>`;
      }

      default:
        return '';
    }
  }

  function pagerHtml(index) {
    const prevIndex = (index - 1 + total) % total;
    const nextIndex = (index + 1) % total;
    const prev = articles[prevIndex];
    const next = articles[nextIndex];
    return `
      <button type="button" class="jr-pager-card jr-pager-card--prev" data-jr-goto="${prevIndex}">
        <span class="jr-pager-label"><span aria-hidden="true">←</span> Previous Story</span>
        <span class="jr-pager-title">${escHtml(prev.title)}</span>
      </button>
      <button type="button" class="jr-pager-card jr-pager-card--next" data-jr-goto="${nextIndex}">
        <span class="jr-pager-label">Next Story <span aria-hidden="true">→</span></span>
        <span class="jr-pager-title">${escHtml(next.title)}</span>
      </button>
      <button type="button" class="jr-pager-back" data-jr-close>Back to all stories</button>`;
  }

  function renderArticle(index) {
    const a = articles[index];
    if (!a) return;

    currentIndex = index;
    const issue = DATA.issue || 'Issue 01';
    const coverPos = a.cover && a.cover.position ? a.cover.position : 'center 26%';

    const kicker = `
      <span>${escHtml(a.category)}</span>
      <i class="jr-kicker-dot" aria-hidden="true">◆</i>
      <span>${escHtml(a.badge)}</span>
      <i class="jr-kicker-dot" aria-hidden="true">◆</i>
      <span class="jr-kicker-soft">${escHtml(issue)}</span>`;

    const meta = `
      <span>By ${escHtml(a.author)}</span>
      <i aria-hidden="true">◆</i>
      <span>${escHtml(a.date)}</span>
      <i aria-hidden="true">◆</i>
      <span>${escHtml(a.readTime)}</span>`;

    articleEl.innerHTML = `
      <figure class="jr-reader-cover">
        <img
          src="${escAttr(a.cover.src)}"
          alt="${escAttr(a.cover.alt)}"
          decoding="async"
          style="object-position:${escAttr(coverPos)}"
        />
        <figcaption class="jr-reader-cover-tag">
          <span>${escHtml(a.category)}</span>
          <i aria-hidden="true">◆</i>
          <span>${escHtml(issue)}</span>
          <i aria-hidden="true">◆</i>
          <span>${escHtml(a.readTime)}</span>
        </figcaption>
      </figure>

      <header class="jr-reader-head">
        <p class="jr-reader-kicker">${kicker}</p>
        <h2 class="jr-reader-title" id="jrReaderTitle">${escHtml(a.title)}</h2>
        <p class="jr-reader-standfirst">${escHtml(a.standfirst)}</p>
        <p class="jr-reader-meta">${meta}</p>
      </header>

      <div class="jr-article-body">
        ${(a.body || []).map(renderBlock).join('')}
      </div>`;

    pagerEl.innerHTML = pagerHtml(index);

    if (countEl) countEl.textContent = `${pad2(index + 1)} / ${pad2(total)}`;
    document.title = `${a.title} — FAEE Journal`;
    if (liveEl) liveEl.textContent = `Now reading: ${a.title}. Story ${index + 1} of ${total}.`;

    scrollEl.scrollTop = 0;
    updateProgress();
  }

  /* ============================================================
     READER STATE + HISTORY ROUTING
     ============================================================ */
  let currentIndex = -1;
  let isOpen = false;
  let pushedByUs = false;
  let lastFocus = null;
  let scrollRaf = 0;

  function slugFromHash() {
    const hash = window.location.hash || '';
    if (hash.indexOf(HASH_PREFIX) !== 0) return null;
    let slug = hash.slice(HASH_PREFIX.length);
    try { slug = decodeURIComponent(slug); } catch (err) { return null; }
    return slug;
  }

  function indexFromHash() {
    const slug = slugFromHash();
    if (!slug) return -1;
    return articles.findIndex((a) => a.slug === slug);
  }

  function articleUrl(index) {
    return HASH_PREFIX + encodeURIComponent(articles[index].slug);
  }

  function setBackgroundInert(on) {
    [navbar, mainEl, footerEl, skipLink].forEach((el) => {
      if (!el) return;
      if (on) el.setAttribute('inert', '');
      else el.removeAttribute('inert');
    });
  }

  function focusPanel() {
    if (!isOpen) return;
    panel.focus({ preventScroll: true });
    requestAnimationFrame(() => {
      if (isOpen && !panel.contains(document.activeElement)) {
        panel.focus({ preventScroll: true });
      }
    });
  }

  function openReader(index, opts) {
    opts = opts || {};
    if (index < 0 || index >= total) return;

    const wasOpen = isOpen;

    if (!wasOpen) {
      const active = document.activeElement;
      lastFocus = opts.trigger || (active && active !== document.body ? active : null);

      /* Scrollbar compensation so the locked page behind does not jump */
      const scrollbar = Math.max(0, window.innerWidth - document.documentElement.clientWidth);
      document.documentElement.style.setProperty('--jr-scrollbar', `${scrollbar}px`);
      document.documentElement.classList.add('jr-lock');

      setBackgroundInert(true);
      reader.classList.add('is-open');
      reader.setAttribute('aria-hidden', 'false');
      isOpen = true;
    }

    renderArticle(index);

    if (!wasOpen || !panel.contains(document.activeElement)) {
      focusPanel();
    }
  }

  function closeReader(opts) {
    opts = opts || {};
    if (!isOpen) return;

    reader.classList.remove('is-open');
    isOpen = false;

    setBackgroundInert(false);
    document.documentElement.classList.remove('jr-lock');
    document.documentElement.style.removeProperty('--jr-scrollbar');
    document.title = baseTitle;
    if (progressEl) progressEl.style.transform = 'scaleX(0)';
    if (liveEl) liveEl.textContent = '';

    /* Return focus to the trigger BEFORE hiding the dialog from assistive tech */
    if (lastFocus && typeof lastFocus.focus === 'function' && document.contains(lastFocus)) {
      lastFocus.focus({ preventScroll: true });
    } else if (panel.contains(document.activeElement) && document.activeElement.blur) {
      document.activeElement.blur();
    }

    reader.setAttribute('aria-hidden', 'true');

    if (!opts.fromHistory) {
      if (pushedByUs && window.history.state && window.history.state.jr) {
        pushedByUs = false;
        try {
          window.history.back();
        } catch (err) {
          try { window.history.replaceState(null, '', baseUrl); } catch (err2) { /* ignore */ }
        }
      } else {
        pushedByUs = false;
        try { window.history.replaceState(null, '', baseUrl); } catch (err) { /* ignore */ }
      }
    } else {
      pushedByUs = false;
    }

    currentIndex = -1;
    lastFocus = null;
  }

  function switchArticle(index) {
    if (!isOpen) return;
    const next = ((index % total) + total) % total;
    if (next === currentIndex) return;

    renderArticle(next);

    try {
      window.history.replaceState(
        window.history.state && window.history.state.jr ? window.history.state : { jr: true },
        '',
        articleUrl(next)
      );
    } catch (err) { /* ignore */ }

    /* Pager buttons are re-rendered, so return focus to the dialog if it was lost */
    if (!panel.contains(document.activeElement)) {
      focusPanel();
    }
  }

  function syncFromLocation() {
    const idx = indexFromHash();
    if (idx >= 0) {
      if (!isOpen) {
        openReader(idx, { trigger: null });
        pushedByUs = false;
      } else if (idx !== currentIndex) {
        renderArticle(idx);
      }
    } else if (isOpen) {
      closeReader({ fromHistory: true });
    }
  }

  /* ============================================================
     READING PROGRESS
     ============================================================ */
  function updateProgress() {
    if (!progressEl) return;
    const max = scrollEl.scrollHeight - scrollEl.clientHeight;
    const ratio = max > 0 ? Math.min(1, Math.max(0, scrollEl.scrollTop / max)) : 0;
    progressEl.style.transform = `scaleX(${ratio.toFixed(4)})`;
  }

  function scheduleProgress() {
    if (scrollRaf) return;
    scrollRaf = requestAnimationFrame(() => {
      scrollRaf = 0;
      updateProgress();
    });
  }

  /* ============================================================
     EVENTS
     ============================================================ */
  /* Open a story from the grid */
  grid.addEventListener('click', (e) => {
    const opener = e.target.closest('[data-jr-open]');
    if (!opener) return;
    const index = Number(opener.dataset.jrOpen);
    if (!Number.isInteger(index) || !articles[index]) return;

    const card = opener.closest('.jr-card');
    const focusTarget = card ? (card.querySelector('.jr-card-more') || opener) : opener;

    let pushed = false;
    try {
      window.history.pushState({ jr: true }, '', articleUrl(index));
      pushed = true;
    } catch (err) {
      pushed = false;
    }
    pushedByUs = pushed;
    openReader(index, { trigger: focusTarget });
  });

  /* Reader controls + pager + backdrop */
  reader.addEventListener('click', (e) => {
    const goto = e.target.closest('[data-jr-goto]');
    if (goto) {
      switchArticle(Number(goto.dataset.jrGoto));
      return;
    }
    if (e.target.closest('[data-jr-close]')) {
      closeReader();
    }
  });

  if (prevBtn) prevBtn.addEventListener('click', () => switchArticle(currentIndex - 1));
  if (nextBtn) nextBtn.addEventListener('click', () => switchArticle(currentIndex + 1));
  if (closeBtn) closeBtn.addEventListener('click', () => closeReader());
  if (backBtn) backBtn.addEventListener('click', () => closeReader());

  scrollEl.addEventListener('scroll', scheduleProgress, { passive: true });
  scrollEl.addEventListener('load', (e) => {
    if (e.target && e.target.tagName === 'IMG') scheduleProgress();
  }, true);

  window.addEventListener('resize', () => {
    if (isOpen) scheduleProgress();
  }, { passive: true });

  window.addEventListener('popstate', syncFromLocation);
  window.addEventListener('hashchange', syncFromLocation);

  /* Keyboard: Escape closes, arrows change story, Tab stays inside the reader */
  function focusableInPanel() {
    return Array.from(panel.querySelectorAll('a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])'))
      .filter((el) => {
        if (el.hidden) return false;
        const style = window.getComputedStyle(el);
        return style.display !== 'none' && style.visibility !== 'hidden' && el.getClientRects().length > 0;
      });
  }

  document.addEventListener('keydown', (e) => {
    if (!isOpen) return;
    const key = e.key || '';

    if (key === 'Escape') {
      e.preventDefault();
      closeReader();
      return;
    }

    const target = e.target;
    const tag = target && target.tagName ? target.tagName.toLowerCase() : '';
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || (target && target.isContentEditable)) return;

    if (key === 'Tab') {
      const focusables = focusableInPanel();
      if (!focusables.length) {
        e.preventDefault();
        panel.focus({ preventScroll: true });
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;

      if (e.shiftKey) {
        if (!panel.contains(active) || active === first || active === panel) {
          e.preventDefault();
          last.focus({ preventScroll: true });
        }
      } else if (!panel.contains(active) || active === last) {
        e.preventDefault();
        first.focus({ preventScroll: true });
      }
      return;
    }

    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;

    if (key === 'ArrowLeft') {
      e.preventDefault();
      switchArticle(currentIndex - 1);
    } else if (key === 'ArrowRight') {
      e.preventDefault();
      switchArticle(currentIndex + 1);
    }
  }, true);

  /* ============================================================
     BOOT
     ============================================================ */
  renderGrid();
  renderShopRail();
  applyFilter('all');

  syncFromLocation();
  if (!isOpen && slugFromHash() !== null) {
    /* Unknown #read/… slug on first load — leave the URL clean */
    try { window.history.replaceState(null, '', baseUrl); } catch (err) { /* ignore */ }
  }
})();
