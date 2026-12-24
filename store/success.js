/* ============================================================
   FAEE — Order Success Controller (store/success.js)
   Two ways in:
     · Stripe return — ?session_id=cs_… → GET /api/payments/session-status
       verifies the payment server-to-server, finalizes the order and
       returns the real receipt. No webhook forwarding needed locally.
     · Cash on Delivery — ?order=FAEE-… (receipt saved by checkout.js).
   On a paid (or COD-confirmed) order the local bag is cleared so YOUR
   BAG resets to 0, then the receipt, tracking link and AED total render.
   PDF bill download via jspdf (cdn).
   ============================================================ */

(() => {
  'use strict';

  const API = window.FAEE_API;
  if (!API) return;

  const $ = (id) => document.getElementById(id);

  // DOM elements
  const orderNumberDisplay = $('orderNumberDisplay');       // shown at top + copy target
  const invoiceOrderNumber = $('invoiceOrderNumber');      // shown in invoice header
  const copyOrderNo = $('copyOrderNo');                    // COPY button
  const trackCta = $('trackCta');                          // TRACK ORDER link
  const pdfBillBtn = $('pdfBillBtn');                      // DOWNLOAD PDF BILL
  const receiptItems = $('receiptItems');                  // itemized rows container
  const subtotalEl = $('receiptSubtotal');                 // subtotal value
  const deliveryEl = $('receiptDelivery');                 // delivery value
  const totalEl = $('receiptTotal');                       // total value
  const confirmationText = $('confirmationText');        // confirmation copy

  const params = new URLSearchParams(window.location.search);
  const sessionId = String(params.get('session_id') || params.get('sessionId') || '').trim();
  const orderFromQuery = String(params.get('order') || params.get('orderId') || params.get('order_id') || '').trim().toUpperCase();

  const ORDER_NUMBER_RE = /^FAEE-[0-9]{4}-[A-F0-9]{8}$/;

  function normaliseOrderNumber(value) {
    const v = String(value || '').trim().toUpperCase();
    return ORDER_NUMBER_RE.test(v) ? v : '';
  }

  // Use the order from query string if valid; otherwise fall back to stored receipt
  let orderNumberValue = orderFromQuery;  // PRIMARY: use ?order=... first

  let receipt = API.bag.lastOrder.read() || {};

  if (!normaliseOrderNumber(orderNumberValue)) {
    orderNumberValue = normaliseOrderNumber(receipt.order_number);
  }

  // Fallback: try stored last order
  if (!normaliseOrderNumber(orderNumberValue)) {
    const last = API.bag.lastOrder.read();
    if (last && last.order_number) {
      orderNumberValue = String(last.order_number).trim().toUpperCase();
    }
  }

  /* PDF-only: remember bag thumbnails before the confirmation boot clears
     the bag, so the downloaded invoice can still show product images.
     This only reads the bag — the reset/checkout logic is untouched. */
  const pdfBagImageMap = new Map();
  try {
    const bagNow = (API.bag && API.bag.list) ? API.bag.list() : [];
    bagNow.forEach((it) => {
      const src = it && (it.image || it.image_url);
      if (!src) return;
      [it.name, it.display].forEach((name) => {
        const key = String(name || '').trim().toLowerCase();
        if (key && !pdfBagImageMap.has(key)) pdfBagImageMap.set(key, src);
      });
    });
  } catch { /* thumbnails are optional */ }

  const esc = (v) => String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&quot;');
  const wholeAed = (n) => {
    const v = Number(n);
    return Number.isFinite(v) ? Math.round(v) : 0;
  };
  const money = (n, currency = 'AED') =>
    `${currency} ${wholeAed(n).toLocaleString('en-US')}`;

  /* ----------------------------------------------------------------------
     Render the order confirmation section (order number, COPY button,
     status pills, confirmation text). Status pills and confirmation are
     hardcoded in HTML since they're always the same for a confirmed order.
     ---------------------------------------------------------------------- */
  function renderOrderConfirm() {
    // Display the real order number — never XXXXXX placeholders
    const realOrderNumber = normaliseOrderNumber(orderNumberValue);
    const displayNumber = realOrderNumber || 'FAEE-ORDER';

    if (orderNumberDisplay) orderNumberDisplay.textContent = displayNumber;
    if (invoiceOrderNumber) invoiceOrderNumber.textContent = displayNumber;

    // Set tracking CTA href with the real order number
    if (trackCta) {
      trackCta.setAttribute('href', `track.html?order=${encodeURIComponent(displayNumber)}&auto=1`);
    }
  }

  /* ----------------------------------------------------------------------
     Render the receipt/items inside the white invoice card
     ---------------------------------------------------------------------- */
  function renderReceipt() {
    if (!receiptItems || !subtotalEl || !deliveryEl || !totalEl) return;

    const itemsList = Array.isArray(receipt.items) ? receipt.items : [];
    const hasMoney = Number.isFinite(Number(receipt.total_amount));
    const currency = receipt.currency || 'AED';

    if (!itemsList.length && !hasMoney) {
      // Hide the receipt section if there's nothing to show
      // (the card remains visible with just header/summary)
      return;
    }

    // Render itemized rows (whole-AED line totals equal to unit × qty)
    if (receiptItems) {
      receiptItems.innerHTML = itemsList.map((it) => {
        const qty = Math.max(1, Number(it.quantity ?? it.qty) || 1);
        const unit = wholeAed(it.unit_price != null ? it.unit_price : it.price);
        const lineTotal = it.line_total != null
          ? wholeAed(it.line_total)
          : unit * qty;
        return `
        <div style="display: flex; justify-content: space-between; align-items: baseline; padding: 8px 0; border-bottom: 1px solid #F0E5D8; font-family: 'Jost', sans-serif;;">
          <span style="font-size: 0.85rem; color: #2B070B; font-family: 'Jost', sans-serif; flex: 1;">
            ${esc(it.name || it.product_name || 'FAEE Piece')}${it.size ? ` · ${esc(it.size)}` : ''}${qty > 1 ? ` × ${qty}` : ''}
          </span>
          <span style="font-size: 0.85rem; color: #2B070B; font-family: 'Jost', sans-serif; font-feature-settings: 'tnum';">
            ${money(lineTotal, currency)}
          </span>
        </div>
      `;
      }).join('');
    }

    /* Crisp totals using tabular-nums (tabular-nums font-feature for
       right-aligned price appearance) */
    const subtotal = wholeAed(receipt.subtotal);
    const fee = wholeAed(receipt.shipping_fee);
    const total = wholeAed(receipt.total_amount);

    if (subtotalEl) {
      subtotalEl.textContent = hasMoney ? money(subtotal, currency) : 'AED 0';
    }
    if (deliveryEl) {
      deliveryEl.textContent = fee === 0 ? 'COMPLIMENTARY' : money(fee, currency);
    }
    if (totalEl) {
      totalEl.textContent = hasMoney ? money(total, currency) : 'AED 0';
    }
  }

  /* ----------------------------------------------------------------------
     PDF BILL — formal FAEE luxury invoice (A4)
     Everything below is used only by the DOWNLOAD PDF BILL action.
     Order/payment/bag logic is intentionally untouched.
     ---------------------------------------------------------------------- */
  const PDF_COLORS = {
    burgundy: [43, 7, 11],   /* #2B070B */
    ivory: [250, 246, 240],  /* #FAF6F0 */
    ink: [31, 26, 23],       /* #1F1A17 */
  };
  const PDF_MARGIN = 16;
  const pdfImageCache = new Map();

  /* ---- Exact product-image resolution -----------------------------------
     A saved image is preferred. If a line lost its image (older receipts,
     COD snapshots, Stripe fallbacks), we deterministically recover it from
     the live catalogue by product id → sku → slug → normalised title, then
     embed it as a Data URL before jsPDF ever draws it. Catalogue loading is
     lazy, cached and time-boxed so a slow/offline API can never stall the
     bill — the row simply falls back to the burgundy monogram. */
  const PDF_EMPTY_MAPS = {
    byId: new Map(), bySku: new Map(), bySlug: new Map(), byName: new Map(),
  };
  let pdfCataloguePromise = null;

  function pdfNormaliseTitle(value) {
    return String(value || '')
      .toLowerCase()
      .replace(/[·•].*$/, '')          /* strip trailing "· SIZE …" labels */
      .replace(/[^a-z0-9]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function pdfProductImages(product) {
    if (!product) return [];
    const out = [];
    const push = (v) => {
      const s = String(v || '').trim();
      if (s && !out.includes(s)) out.push(s);
    };
    push(product.image_url);
    push(product.imageUrl);
    push(product.image);
    const gallery = Array.isArray(product.images) ? product.images : [];
    for (const entry of gallery) {
      if (typeof entry === 'string') { push(entry); continue; }
      if (entry && typeof entry === 'object') {
        push(entry.url || entry.image_url || entry.src || entry.path);
      }
    }
    return out;
  }

  function pdfBuildCatalogueMaps(catalogue) {
    const maps = {
      byId: new Map(), bySku: new Map(), bySlug: new Map(), byName: new Map(),
    };
    const put = (map, key, product) => {
      if (key && !map.has(key)) map.set(key, product);
    };
    (Array.isArray(catalogue) ? catalogue : []).forEach((product) => {
      if (!product) return;
      put(maps.byId, String(product.id || '').trim().toLowerCase(), product);
      put(maps.bySku, String(product.sku || '').trim().toUpperCase(), product);
      put(maps.bySlug, String(product.slug || '').trim().toLowerCase(), product);
      put(maps.byName, pdfNormaliseTitle(product.name), product);
    });
    return maps;
  }

  function pdfLoadCatalogue() {
    if (pdfCataloguePromise) return pdfCataloguePromise;
    const apiFn = API && API.api && API.api.products;

    const build = (async () => {
      if (typeof apiFn !== 'function') return PDF_EMPTY_MAPS;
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
      } catch { /* best-effort: keep whatever loaded */ }
      if (!all.length) {
        try {
          const cached = JSON.parse(localStorage.getItem('faee_catalogue_cache_v1') || 'null');
          const list = cached && Array.isArray(cached.catalogue) ? cached.catalogue : cached;
          if (Array.isArray(list) && list.length) all.push(...list);
        } catch { /* cached catalogue is optional */ }
      }
      return all.length ? pdfBuildCatalogueMaps(all) : PDF_EMPTY_MAPS;
    })();

    /* Never let catalogue retrieval delay a bill by more than ~6s. */
    const timed = Promise.race([
      build,
      new Promise((resolve) => setTimeout(() => resolve(PDF_EMPTY_MAPS), 6000)),
    ]);
    pdfCataloguePromise = timed;
    /* If the race timed out, adopt the real maps once they arrive so a
       later download still benefits from them. */
    build.then((maps) => { if (maps && maps !== PDF_EMPTY_MAPS) pdfCataloguePromise = Promise.resolve(maps); })
      .catch(() => {});
    return timed;
  }

  function pdfCatalogImages(item, maps) {
    if (!item || !maps) return [];
    const id = String(item.product_id || item.productId || item.id || '').trim().toLowerCase();
    if (id && maps.byId.has(id)) {
      const imgs = pdfProductImages(maps.byId.get(id));
      if (imgs.length) return imgs;
    }
    const sku = String(item.sku || '').trim().toUpperCase();
    if (sku && maps.bySku.has(sku)) {
      const imgs = pdfProductImages(maps.bySku.get(sku));
      if (imgs.length) return imgs;
    }
    const slug = String(item.slug || '').trim().toLowerCase();
    if (slug && maps.bySlug.has(slug)) {
      const imgs = pdfProductImages(maps.bySlug.get(slug));
      if (imgs.length) return imgs;
    }
    for (const key of [item.product_name, item.name, item.display, item.title]) {
      const norm = pdfNormaliseTitle(key);
      if (norm && maps.byName.has(norm)) {
        const imgs = pdfProductImages(maps.byName.get(norm));
        if (imgs.length) return imgs;
      }
    }
    return [];
  }

  /* Ordered, de-duplicated list of every plausible source for one line:
     (a) the exact saved image fields, (b) the live catalogue match by
     id/sku/slug/normalised title, (c) the pre-reset bag capture. The caller
     tries each in turn until one embeds successfully — so a stale or
     cross-origin saved URL can never hide a resolvable catalogue photo. */
  function pdfImageCandidates(item, maps) {
    const out = [];
    const push = (v) => {
      const s = String(v || '').trim();
      if (s && !out.includes(s)) out.push(s);
    };
    if (!item) return out;
    push(item.image_url);
    push(item.imageUrl);
    push(item.image);
    push(item.product_image);
    push(item.thumbnail);
    push(item.thumb);
    push(item.img);
    pdfCatalogImages(item, maps).forEach(push);
    for (const key of [item.product_name, item.name, item.display]) {
      push(pdfBagImageMap.get(String(key || '').trim().toLowerCase()));
    }
    return out;
  }

  function pdfMoney(value) {
    return `AED ${wholeAed(value).toLocaleString('en-US')}`;
  }

  function pdfImageFormat(dataUrl) {
    const match = /^data:image\/(png|jpe?g|webp|gif)/i.exec(String(dataUrl || ''));
    if (!match) return 'PNG';
    const ext = match[1].toLowerCase();
    return ext === 'jpg' ? 'JPEG' : ext.toUpperCase();
  }

  function pdfImageSize(dataUrl) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve({ width: img.naturalWidth || 0, height: img.naturalHeight || 0 });
      img.onerror = () => resolve({ width: 0, height: 0 });
      img.src = dataUrl;
    });
  }

  function pdfLoadImageViaCanvas(absUrl) {
    return new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          canvas.width = img.naturalWidth || 1;
          canvas.height = img.naturalHeight || 1;
          canvas.getContext('2d').drawImage(img, 0, 0);
          resolve({
            dataUrl: canvas.toDataURL('image/png'),
            width: img.naturalWidth || 0,
            height: img.naturalHeight || 0,
          });
        } catch {
          resolve(null);
        }
      };
      img.onerror = () => resolve(null);
      img.src = absUrl;
    });
  }

  function pdfLoadImage(src) {
    const raw = String(src || '').trim();
    if (!raw) return Promise.resolve(null);

    /* Already embedded — use directly (still resolve real dimensions). */
    if (/^data:image\//i.test(raw)) {
      if (pdfImageCache.has(raw)) return pdfImageCache.get(raw);
      const direct = pdfImageSize(raw).then((size) =>
        (size.width && size.height) ? { dataUrl: raw, width: size.width, height: size.height } : null);
      pdfImageCache.set(raw, direct);
      return direct;
    }

    /* Resolve relative / same-origin / protocol-relative paths against the
       document so "assets/x.jpg", "./x.jpg", "/x.jpg" and "//host/x.jpg"
       all become fetchable absolute URLs. */
    let absUrl;
    try {
      absUrl = new URL(raw, window.location.href).href;
    } catch {
      return Promise.resolve(null);
    }
    if (pdfImageCache.has(absUrl)) return pdfImageCache.get(absUrl);

    const task = (async () => {
      /* Preferred route: fetch → Data URL, so the PDF is fully self-contained
         (no async image loads, no CORS/relative-path gaps at render time). */
      try {
        const response = await fetch(absUrl, { mode: 'cors', credentials: 'omit' });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const blob = await response.blob();
        if (!blob || !/^image\//i.test(blob.type || '')) throw new Error('not an image');
        const dataUrl = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ''));
          reader.onerror = () => reject(reader.error || new Error('read failed'));
          reader.readAsDataURL(blob);
        });
        if (!dataUrl) throw new Error('empty image');
        const size = await pdfImageSize(dataUrl);
        if (!size.width || !size.height) throw new Error('undecodable image');
        return { dataUrl, width: size.width, height: size.height };
      } catch {
        /* Cross-origin fallback: draw through a canvas when permitted. */
        return pdfLoadImageViaCanvas(absUrl);
      }
    })();

    pdfImageCache.set(absUrl, task);
    return task;
  }

  function pdfEllipsis(doc, text, maxWidth) {
    let value = String(text || '');
    if (doc.getTextWidth(value) <= maxWidth) return value;
    while (value.length > 1 && doc.getTextWidth(`${value}…`) > maxWidth) {
      value = value.slice(0, -1);
    }
    return `${value}…`;
  }

  function pdfWrap(doc, text, maxWidth, maxLines) {
    const raw = doc.splitTextToSize(String(text || ''), maxWidth);
    const lines = Array.isArray(raw) ? raw : [String(raw || '')];
    const limit = Math.max(1, Number(maxLines) || 1);
    if (lines.length <= limit) return lines;
    const out = lines.slice(0, limit);
    out[limit - 1] = pdfEllipsis(doc, out[limit - 1].replace(/…$/, ''), maxWidth);
    return out;
  }

  function pdfDrawThumb(doc, image, x, y, w, h) {
    doc.setFillColor(...PDF_COLORS.ivory);
    doc.setDrawColor(...PDF_COLORS.burgundy);
    doc.setLineWidth(0.25);
    doc.roundedRect(x, y, w, h, 1.2, 1.2, 'FD');

    if (image && image.dataUrl) {
      try {
        const pad = 0.9;
        const boxW = w - pad * 2;
        const boxH = h - pad * 2;
        const ratio = (image.width && image.height) ? image.width / image.height : boxW / boxH;
        let drawW = boxW;
        let drawH = boxH;
        if (ratio > boxW / boxH) drawH = boxW / ratio;
        else drawW = boxH * ratio;
        doc.addImage(
          image.dataUrl,
          pdfImageFormat(image.dataUrl),
          x + (w - drawW) / 2,
          y + (h - drawH) / 2,
          drawW,
          drawH
        );
        return;
      } catch { /* fall through to the monogram */ }
    }

    /* Safe fallback — a refined monogram, never a broken-image box. */
    doc.setFont('times', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(...PDF_COLORS.burgundy);
    doc.text('F', x + w / 2, y + h / 2 + 1.1, { align: 'center' });
  }

  function pdfHeader(doc, orderNumber) {
    const pageWidth = doc.internal.pageSize.getWidth();
    const m = PDF_MARGIN;

    doc.setFillColor(...PDF_COLORS.burgundy);
    doc.rect(0, 0, pageWidth, 38, 'F');

    doc.setTextColor(...PDF_COLORS.ivory);
    doc.setFont('times', 'bold');
    doc.setFontSize(27);
    doc.text('FAEE', m, 21);

    doc.setFont('times', 'normal');
    doc.setFontSize(7.5);
    try { doc.setCharSpace(2.2); } catch { /* older jsPDF */ }
    doc.text('DRESS YOUR MOMENT', m, 28.5);
    try { doc.setCharSpace(0); } catch { /* older jsPDF */ }

    doc.setFont('times', 'bold');
    doc.setFontSize(14);
    doc.text('INVOICE', pageWidth - m, 20, { align: 'right' });

    doc.setFont('times', 'normal');
    doc.setFontSize(8.5);
    doc.text(String(orderNumber || ''), pageWidth - m, 27, { align: 'right' });

    return 38;
  }

  function pdfContinuationHeader(doc, orderNumber) {
    const pageWidth = doc.internal.pageSize.getWidth();
    const m = PDF_MARGIN;

    doc.setFillColor(...PDF_COLORS.burgundy);
    doc.rect(0, 0, pageWidth, 16, 'F');

    doc.setTextColor(...PDF_COLORS.ivory);
    doc.setFont('times', 'bold');
    doc.setFontSize(12);
    doc.text('FAEE', m, 10.5);

    doc.setFont('times', 'normal');
    doc.setFontSize(7.5);
    doc.text(`INVOICE · ${String(orderNumber || '')}`, pageWidth - m, 10.5, { align: 'right' });

    return 24;
  }

  function pdfMetaCard(doc, y, fields) {
    const pageWidth = doc.internal.pageSize.getWidth();
    const m = PDF_MARGIN;
    const width = pageWidth - m * 2;
    const height = 31;

    doc.setFillColor(...PDF_COLORS.ivory);
    doc.setDrawColor(...PDF_COLORS.burgundy);
    doc.setLineWidth(0.35);
    doc.roundedRect(m, y, width, height, 1.6, 1.6, 'FD');

    const colWidth = width / 2;
    fields.forEach((field, i) => {
      const cx = m + 6 + (i % 2) * colWidth;
      const row = Math.floor(i / 2);
      const labelY = y + 8 + row * 12.5;

      doc.setFont('times', 'bold');
      doc.setFontSize(6.8);
      doc.setTextColor(...PDF_COLORS.burgundy);
      try { doc.setCharSpace(1.1); } catch { /* older jsPDF */ }
      doc.text(String(field.label || '').toUpperCase(), cx, labelY);
      try { doc.setCharSpace(0); } catch { /* older jsPDF */ }

      doc.setFont('times', 'normal');
      doc.setFontSize(10);
      doc.setTextColor(...PDF_COLORS.ink);
      doc.text(String(field.value || '—'), cx, labelY + 5.2);
    });

    return y + height;
  }

  function pdfSectionTitle(doc, text, y) {
    const pageWidth = doc.internal.pageSize.getWidth();
    const m = PDF_MARGIN;
    doc.setFont('times', 'bold');
    doc.setFontSize(12.5);
    doc.setTextColor(...PDF_COLORS.burgundy);
    doc.text(String(text || ''), m, y);
    doc.setDrawColor(...PDF_COLORS.burgundy);
    doc.setLineWidth(0.5);
    doc.line(m, y + 2.4, pageWidth - m, y + 2.4);
    return y + 9;
  }

  function pdfTableHeader(doc, y, cols) {
    const pageWidth = doc.internal.pageSize.getWidth();
    const m = PDF_MARGIN;
    const height = 8.5;

    doc.setFillColor(...PDF_COLORS.burgundy);
    doc.rect(m, y, pageWidth - m * 2, height, 'F');

    doc.setTextColor(...PDF_COLORS.ivory);
    doc.setFont('times', 'bold');
    doc.setFontSize(7.5);
    try { doc.setCharSpace(1.2); } catch { /* older jsPDF */ }
    doc.text('ITEM', cols.itemX, y + 5.6);
    doc.text('QTY', cols.qtyRight, y + 5.6, { align: 'right' });
    doc.text('UNIT PRICE', cols.unitRight, y + 5.6, { align: 'right' });
    doc.text('AMOUNT', cols.amountRight, y + 5.6, { align: 'right' });
    try { doc.setCharSpace(0); } catch { /* older jsPDF */ }

    return y + height;
  }

  function pdfItemRow(doc, item, image, y, cols, index) {
    const pageWidth = doc.internal.pageSize.getWidth();
    const m = PDF_MARGIN;
    const rowHeight = 24;

    if (index % 2 === 1) {
      doc.setFillColor(...PDF_COLORS.ivory);
      doc.rect(m, y, pageWidth - m * 2, rowHeight, 'F');
    }

    pdfDrawThumb(doc, image, cols.thumbX, y + 2.5, 16, 19);

    const name = item.product_name || item.name || item.display || 'FAEE Piece';
    const nameMax = cols.qtyRight - cols.itemX - 10;
    const nameLines = pdfWrap(doc, name, nameMax, 2);
    doc.setFont('times', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(...PDF_COLORS.ink);
    nameLines.forEach((line, i) => doc.text(line, cols.itemX, y + 6.8 + i * 4.4));

    const metaBits = [];
    if (item.sub) metaBits.push(item.sub);
    if (item.size) metaBits.push(item.size);
    if (item.sku) metaBits.push(item.sku);
    const meta = metaBits.join(' · ');
    if (meta) {
      doc.setFont('times', 'normal');
      doc.setFontSize(6.8);
      doc.setTextColor(...PDF_COLORS.ink);
      doc.text(pdfEllipsis(doc, meta, nameMax), cols.itemX, y + 6.8 + nameLines.length * 4.4 + 1.4);
    }

    const qty = item._qty;
    doc.setFont('times', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(...PDF_COLORS.ink);
    doc.text(String(qty), cols.qtyRight, y + 9, { align: 'right' });
    doc.text(pdfMoney(item._unit), cols.unitRight, y + 9, { align: 'right' });

    doc.setFont('times', 'bold');
    doc.setFontSize(9.5);
    doc.text(pdfMoney(item._line), cols.amountRight, y + 9, { align: 'right' });

    doc.setDrawColor(...PDF_COLORS.burgundy);
    doc.setLineWidth(0.12);
    doc.line(m, y + rowHeight, pageWidth - m, y + rowHeight);

    return y + rowHeight;
  }

  function pdfTotals(doc, y, subtotal, fee, total) {
    const pageWidth = doc.internal.pageSize.getWidth();
    const m = PDF_MARGIN;
    const boxWidth = 78;
    const boxHeight = 39;
    const x = pageWidth - m - boxWidth;

    doc.setFillColor(...PDF_COLORS.ivory);
    doc.setDrawColor(...PDF_COLORS.burgundy);
    doc.setLineWidth(0.35);
    doc.roundedRect(x, y, boxWidth, boxHeight, 1.6, 1.6, 'FD');

    const labelX = x + 7;
    const valueRight = x + boxWidth - 7;

    doc.setFont('times', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(...PDF_COLORS.burgundy);
    doc.text('Subtotal', labelX, y + 9);
    doc.setTextColor(...PDF_COLORS.ink);
    doc.text(pdfMoney(subtotal), valueRight, y + 9, { align: 'right' });

    doc.setTextColor(...PDF_COLORS.burgundy);
    doc.text('Delivery', labelX, y + 16);
    doc.setTextColor(...PDF_COLORS.ink);
    doc.text(fee === 0 ? 'COMPLIMENTARY' : pdfMoney(fee), valueRight, y + 16, { align: 'right' });

    doc.setDrawColor(...PDF_COLORS.burgundy);
    doc.setLineWidth(0.4);
    doc.line(labelX, y + 21, valueRight, y + 21);

    doc.setFont('times', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(...PDF_COLORS.burgundy);
    doc.text('TOTAL', labelX, y + 30);
    doc.setFontSize(15);
    doc.text(pdfMoney(total), valueRight, y + 30.5, { align: 'right' });

    return y + boxHeight;
  }

  function pdfQuote(doc, y) {
    const pageWidth = doc.internal.pageSize.getWidth();
    const m = PDF_MARGIN;
    const width = pageWidth - m * 2;

    doc.setDrawColor(...PDF_COLORS.burgundy);
    doc.setLineWidth(0.5);
    doc.line(m, y, m + 18, y);

    doc.setFont('times', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(...PDF_COLORS.ink);
    const quote = 'Crafted to linger beyond the moment — thank you for making FAEE part of your occasion.';
    const lines = pdfWrap(doc, quote, width - 24, 3);
    lines.forEach((line, i) => doc.text(line, m + 4, y + 7 + i * 5.2));

    y += 7 + lines.length * 5.2 + 7;

    doc.setFont('times', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(...PDF_COLORS.burgundy);
    try { doc.setCharSpace(2.1); } catch { /* older jsPDF */ }
    doc.text('FAEE LUXURY · DRESS YOUR MOMENT', pageWidth / 2, y, { align: 'center' });
    try { doc.setCharSpace(0); } catch { /* older jsPDF */ }

    return y;
  }

  function pdfPageFooters(doc) {
    const total = doc.getNumberOfPages();
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const m = PDF_MARGIN;

    for (let page = 1; page <= total; page++) {
      doc.setPage(page);
      doc.setFont('times', 'normal');
      doc.setFontSize(7);
      doc.setTextColor(...PDF_COLORS.burgundy);
      doc.text('FAEE · INVOICE', m, pageHeight - 10);
      doc.text(`Page ${page} of ${total}`, pageWidth - m, pageHeight - 10, { align: 'right' });
    }
  }

  async function generatePdfBill() {
    if (!receipt || !receipt.order_number) {
      alert('No order data available for PDF generation.');
      return;
    }

    const jsPDFCtor = window.jspdf && window.jspdf.jsPDF;
    if (!jsPDFCtor) {
      alert('PDF generation is unavailable at this time.');
      return;
    }

    const items = (Array.isArray(receipt.items) ? receipt.items : []).map((item) => {
      const qty = Math.max(1, Number(item.quantity || item.qty || 1) || 1);
      const unit = wholeAed(item.unit_price != null ? item.unit_price : item.price);
      const line = item.line_total != null
        ? wholeAed(item.line_total)
        : unit * qty;
      return {
        ...item,
        _qty: qty,
        _unit: unit,
        _line: line,
      };
    });

    /* Resolve the best possible source for every line (saved image → live
       catalogue by id/sku/slug/title → bag capture), then embed each as a
       Data URL BEFORE drawing. Candidates are tried in priority order, so a
       dead/stale URL still falls through to the catalogue photo. Only when
       every candidate fails does the row degrade to a monogram — never a
       broken or absent image. */
    const catalogMaps = await pdfLoadCatalogue();
    const images = await Promise.all(items.map(async (item) => {
      const candidates = pdfImageCandidates(item, catalogMaps);
      for (const src of candidates) {
        const image = await pdfLoadImage(src).catch(() => null);
        if (image && image.dataUrl) return image;
      }
      return null;
    }));

    const rawSubtotal = Number(receipt.subtotal);
    const rawFee = Number(receipt.shipping_fee);
    const rawTotal = Number(receipt.total_amount);
    const itemsSubtotal = items.reduce((sum, item) => sum + item._line, 0);
    const subtotal = (Number.isFinite(rawSubtotal) && rawSubtotal > 0)
      ? wholeAed(rawSubtotal)
      : itemsSubtotal;
    const fee = Number.isFinite(rawFee) ? wholeAed(rawFee) : 0;
    const total = (Number.isFinite(rawTotal) && rawTotal > 0)
      ? wholeAed(rawTotal)
      : subtotal + fee;

    const doc = new jsPDFCtor({ unit: 'mm', format: 'a4', orientation: 'portrait' });
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const m = PDF_MARGIN;

    pdfHeader(doc, receipt.order_number);

    const placedAt = receipt.placed_at ? new Date(receipt.placed_at) : new Date();
    const placedDate = Number.isNaN(placedAt.getTime())
      ? '—'
      : placedAt.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });

    let y = pdfMetaCard(doc, 46, [
      { label: 'Order Reference', value: receipt.order_number },
      { label: 'Invoice Date', value: placedDate },
      { label: 'Payment Method', value: String(receipt.payment_method || '—').toUpperCase() },
      { label: 'Payment Status', value: String(receipt.payment_status || '—').toUpperCase() },
    ]) + 13;

    y = pdfSectionTitle(doc, 'ORDER SUMMARY', y);

    const cols = {
      thumbX: m + 2,
      itemX: m + 23,
      qtyRight: pageWidth - m - 58,
      unitRight: pageWidth - m - 32,
      amountRight: pageWidth - m - 4,
    };

    y = pdfTableHeader(doc, y, cols);

    if (!items.length) {
      doc.setFillColor(...PDF_COLORS.ivory);
      doc.rect(m, y, pageWidth - m * 2, 18, 'F');
      doc.setFont('times', 'normal');
      doc.setFontSize(9);
      doc.setTextColor(...PDF_COLORS.ink);
      doc.text('No itemized lines are available for this order.', m + 5, y + 11);
      y += 18;
    } else {
      items.forEach((item, index) => {
        if (y + 26 > pageHeight - 62) {
          doc.addPage();
          y = pdfContinuationHeader(doc, receipt.order_number) + 6;
          y = pdfTableHeader(doc, y, cols);
        }
        y = pdfItemRow(doc, item, images[index], y, cols, index);
      });
    }

    if (y + 70 > pageHeight - 14) {
      doc.addPage();
      y = pdfContinuationHeader(doc, receipt.order_number) + 8;
    } else {
      y += 8;
    }

    y = pdfTotals(doc, y, subtotal, fee, total) + 14;

    if (y + 38 > pageHeight - 14) {
      doc.addPage();
      y = pdfContinuationHeader(doc, receipt.order_number) + 14;
    }

    pdfQuote(doc, y);
    pdfPageFooters(doc);

    /* Keep the filename tidy: don't double the FAEE prefix if the order
       reference already carries it (e.g. FAEE-1225-ABCDEF12). */
    const orderRef = String(receipt.order_number || '').trim().replace(/^FAEE[-\s]*/i, '');
    doc.save(`FAEE-${orderRef || 'INVOICE'}-Bill.pdf`);
  }

  /* ----------------------------------------------------------------------
     Event listeners
     ---------------------------------------------------------------------- */
  // Copy order number button
  if (copyOrderNo) {
    const btn = copyOrderNo;
    btn.addEventListener('click', async () => {
      const value = btn.getAttribute('data-value') || (orderNumberDisplay ? orderNumberDisplay.textContent : '') || '';
      try {
        await navigator.clipboard.writeText(value);
        btn.textContent = 'COPIED';
      } catch {
        try {
          const range = document.createRange();
          if (orderNumberDisplay) range.selectNodeContents(orderNumberDisplay);
          const selection = window.getSelection();
          if (selection) {
            selection.removeAllRanges();
            selection.addRange(range);
          }
          btn.textContent = 'SELECTED';
        } catch {
          btn.textContent = 'COPY';
        }
      }
      setTimeout(() => { btn.textContent = 'COPY'; }, 1800);
    });
  }

  if (pdfBillBtn) {
    const pdfLabel = pdfBillBtn.textContent;
    pdfBillBtn.addEventListener('click', async () => {
      if (pdfBillBtn.disabled) return;
      pdfBillBtn.disabled = true;
      pdfBillBtn.textContent = 'PREPARING PDF…';
      try {
        await generatePdfBill();
      } catch (err) {
        console.error('FAEE: PDF bill generation failed', err);
        alert('Sorry — the PDF bill could not be generated. Please try again.');
      } finally {
        pdfBillBtn.disabled = false;
        pdfBillBtn.textContent = pdfLabel;
      }
    });
  }

  // Track order CTA
  if (trackCta) {
    trackCta.addEventListener('click', (e) => {
      const displayNumber = orderNumberDisplay ? orderNumberDisplay.textContent || '' : '';
      if (!displayNumber) {
        e.preventDefault();
        alert('No order number available for tracking.');
      }
    });
  }

  /* ----------------------------------------------------------------------
     BOOT — finalize a Stripe return before drawing the receipt
     ---------------------------------------------------------------------- */
  let sessionVerified = false;
  let verifyingSession = false;

  async function verifySession() {
    if (!sessionId || !API.session.isSignedIn() || sessionVerified || verifyingSession) return false;
    verifyingSession = true;
    try {
      const body = await API.api.sessionStatus(sessionId);
      const order = body && body.data && body.data.order;
      if (order) {
        receipt = {
          order_number: order.order_number,
          payment_method: order.payment_method,
          payment_status: order.payment_status,
          order_status: order.order_status,
          subtotal: order.subtotal,
          shipping_fee: order.shipping_fee,
          total_amount: order.total_amount,
          currency: order.currency || 'AED',
          placed_at: order.placed_at,
          items_count: (Array.isArray(order.items) ? order.items : []).reduce((n, it) => n + (Number(it.quantity) || 1), 0),
          items: (Array.isArray(order.items) ? order.items : []).map((it) => {
            const qty = Math.max(1, Number(it.quantity || it.qty) || 1);
            const unit = wholeAed(it.unit_price != null ? it.unit_price : it.price);
            return {
              product_id: it.product_id || it.productId || '',
              sku: it.sku || '',
              product_name: it.product_name || it.name || 'FAEE Piece',
              image_url: it.image_url || it.image || it.thumbnail || '',
              unit_price: unit,
              price: unit,
              quantity: qty,
              qty,
              line_total: it.line_total != null ? wholeAed(it.line_total) : unit * qty,
              size: it.size || '',
            };
          }),
        };
        orderNumberValue = normaliseOrderNumber(receipt.order_number) || orderNumberValue;
        API.bag.lastOrder.save(receipt);
        sessionVerified = true;
        return true;
      }
    } catch (err) {
      /* verification will retry quietly when connectivity returns */
    } finally {
      verifyingSession = false;
    }
    return false;
  }

  window.addEventListener('faee:api-online', async () => {
    if (!sessionId || sessionVerified || verifyingSession) return;
    if (await verifySession()) {
      renderOrderConfirm();
      renderReceipt();
    }
  });

  (async function boot() {
    // Clear the bag on order confirmation (YOUR BAG resets to 0)
    try {
      API.bag.clear();
      localStorage.removeItem('faee_cart');
    } catch { /* optional legacy key */ }

    // Render the order confirmation (order number, copy button)
    renderOrderConfirm();

    // Render the receipt/items
    renderReceipt();

    // If there's a session_id, verify the Stripe payment server-side
    await verifySession();

    // If we have a valid order number from query but no session receipt, use it
    if (normaliseOrderNumber(orderNumberValue) && !receipt.order_number) {
      receipt = {
        order_number: orderNumberValue,
        payment_method: 'STRIPE',
        payment_status: 'paid',
        order_status: 'processing',
        subtotal: 0,
        shipping_fee: 0,
        total_amount: 0,
        currency: 'AED',
        placed_at: new Date().toISOString(),
        items_count: 0,
        items: [],
      };
    }

    // Re-render after data is finalized
    renderOrderConfirm();
    renderReceipt();
  })();
})();