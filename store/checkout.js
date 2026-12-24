/* ============================================================
   FAEE — Checkout Page Controller (store/checkout.js)
   Owns: auth gate · bag review · shipping form · payment choice
   Cash on Delivery → POST /api/orders/cod (instant placement)
   Pay Online      → POST /api/payments/create-checkout-session →
                     redirect to the hosted Stripe Checkout page.
                     success.html finalizes the paid session on return.
   The final order always comes back with the server-issued
   order_number (FAEE-MMYY-XXXXXXXX).
   ============================================================ */

(() => {
  'use strict';

  const API = window.FAEE_API;
  if (!API) return;

  /* ---------- dom ---------- */
  const $ = (id) => document.getElementById(id);

  const authGate = $('authGate');
  const checkoutZone = $('checkoutZone');

  const bagList = $('bagList');
  const summaryList = $('summaryList');
  const tSubtotal = $('tSubtotal'); const tDelivery = $('tDelivery'); const tTotal = $('tTotal');
  const sSubtotal = $('sSubtotal'); const sDelivery = $('sDelivery'); const sTotal = $('sTotal');
  const bagEmptyNote = $('bagEmptyNote');

  const placeBtn = $('placeOrderBtn');
  const placeNote = $('placeNote');
  const toast = $('stToast');

  /* ---------- helpers ---------- */
  const wholeAed = (n) => {
    const v = Number(n);
    return Number.isFinite(v) ? Math.round(v) : 0;
  };
  const money = (n) => `AED ${wholeAed(n).toLocaleString('en-US')}`;

  let toastTimer = null;
  function showToast(msg, ms = 3600) {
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

  const fieldError = (el, bad) => {
    if (!el) return;
    el.classList.toggle('is-invalid', bad);
    el.setAttribute('aria-invalid', String(bad));
  };

  /* ============================================================
     AUTH GATE
     ============================================================ */
  const tabs = { signIn: $('authTabSignIn'), register: $('authTabRegister') };
  const forms = { signIn: $('authFormSignIn'), register: $('authFormRegister') };
  const authNote = $('authNote');
  const inEmail = $('inEmail');
  const inPassword = $('inPassword');
  const regName = $('regName');
  const regEmail = $('regEmail');
  const regPassword = $('regPassword');
  const pwMeter = $('pwMeter');
  const pwBarFill = $('pwBarFill');
  const pwLabel = $('pwLabel');
  const pwRuleItems = Array.from(document.querySelectorAll('#pwRules [data-rule]'));

  const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,253}\.[^\s@]{2,}$/;

  function clearAuthErrors() {
    [inEmail, inPassword, regName, regEmail, regPassword].forEach((el) => fieldError(el, false));
  }

  function passwordChecks(value) {
    const pw = String(value || '');
    return {
      length: pw.length >= 8 && pw.length <= 128,
      upper: /[A-Z]/.test(pw),
      lower: /[a-z]/.test(pw),
      digit: /\d/.test(pw),
    };
  }
  function isStrongPassword(value) {
    const c = passwordChecks(value);
    return c.length && c.upper && c.lower && c.digit;
  }

  function updatePasswordFeedback(value) {
    const pw = String(value || '');
    const checks = passwordChecks(pw);
    let met = 0;
    pwRuleItems.forEach((item) => {
      const key = item.getAttribute('data-rule');
      const ok = Boolean(checks[key]);
      item.classList.toggle('is-met', ok);
      if (ok) met += 1;
    });
    const pct = pw.length ? Math.max(8, Math.round((met / 4) * 100)) : 0;
    if (pwBarFill) pwBarFill.style.width = `${pct}%`;
    let label = 'Password strength';
    let tone = '';
    if (pw.length) {
      if (met <= 1) { label = 'Weak'; tone = 'is-weak'; }
      else if (met === 2) { label = 'Fair'; tone = 'is-fair'; }
      else if (met === 3) { label = 'Good'; tone = 'is-good'; }
      else if (met === 4) {
        label = pw.length >= 12 ? 'Strong' : 'Good';
        tone = pw.length >= 12 ? 'is-strong' : 'is-good';
      }
    }
    if (pwLabel) pwLabel.textContent = label;
    if (pwMeter) {
      pwMeter.classList.toggle('is-weak', tone === 'is-weak');
      pwMeter.classList.toggle('is-fair', tone === 'is-fair');
      pwMeter.classList.toggle('is-good', tone === 'is-good');
      pwMeter.classList.toggle('is-strong', tone === 'is-strong');
      pwMeter.classList.toggle('is-ready', met === 4);
    }
    return checks;
  }

  /* Password visibility — eye / eye-off toggle inside each password field. */
  const pwToggles = Array.from(document.querySelectorAll('[data-pw-toggle]'));

  function setPasswordVisible(button, visible) {
    if (!button) return;
    const target = $(button.getAttribute('data-pw-toggle'));
    if (!target) return;
    const show = Boolean(visible);
    target.type = show ? 'text' : 'password';
    button.classList.toggle('is-visible', show);
    const label = show ? 'Hide password' : 'Show password';
    button.setAttribute('aria-label', label);
    button.setAttribute('aria-pressed', String(show));
    button.setAttribute('title', label);
  }

  function resetPasswordToggles() {
    pwToggles.forEach((button) => setPasswordVisible(button, false));
  }

  pwToggles.forEach((button) => {
    button.addEventListener('click', () => {
      const target = $(button.getAttribute('data-pw-toggle'));
      if (!target) return;
      setPasswordVisible(button, target.type === 'password');
    });
  });

  /* Every auth clear also hands the fields to store/auth-guard.js so they
     are emptied, re-armed readonly and given fresh rotating names. */
  function emptyAuthInputs(options = {}) {
    [inEmail, inPassword, regName, regEmail, regPassword].forEach((el) => {
      if (!el) return;
      el.value = '';
      try { el.defaultValue = ''; } catch { /* readonly */ }
      el.removeAttribute('value');
    });
    const guard = window.FAEE_AUTH_GUARD;
    if (guard && typeof guard.clearFields === 'function') {
      guard.clearFields(authGate || document, options);
    }
  }

  function showAuthTab(which, options = {}) {
    const target = which === 'register' ? 'register' : 'signIn';
    Object.keys(tabs).forEach((key) => {
      if (!tabs[key]) return;
      const active = key === target;
      tabs[key].classList.toggle('is-active', active);
      tabs[key].setAttribute('aria-selected', String(active));
      tabs[key].tabIndex = active ? 0 : -1;
    });
    if (forms.signIn) forms.signIn.hidden = target !== 'signIn';
    if (forms.register) forms.register.hidden = target !== 'register';
    /* Opening either auth tab always starts from empty fields — JS never
       pre-populates or auto-types email/password values. */
    emptyAuthInputs();
    if (!options.keepErrors) clearAuthErrors();
    if (!options.keepNote) note(authNote, '');
    updatePasswordFeedback('');
    resetPasswordToggles();
    if (options.focus) {
      const field = target === 'register' ? (regName || regEmail) : inEmail;
      if (field && typeof field.focus === 'function') field.focus();
    }
  }

  function resetAuthForms() {
    if (forms.signIn) forms.signIn.reset();
    if (forms.register) forms.register.reset();
    emptyAuthInputs();
    clearAuthErrors();
    updatePasswordFeedback('');
    resetPasswordToggles();
  }

  function authBusy(busy) {
    [forms.signIn, forms.register].forEach((form) => {
      if (!form) return;
      const cta = form.querySelector('.st-cta');
      if (!cta) return;
      if (!cta.dataset.label) cta.dataset.label = cta.textContent.trim();
      cta.disabled = busy;
      cta.textContent = busy ? 'PLEASE WAIT…' : cta.dataset.label;
    });
  }

  if (tabs.signIn) tabs.signIn.addEventListener('click', () => showAuthTab('signIn', { focus: true }));
  if (tabs.register) tabs.register.addEventListener('click', () => showAuthTab('register', { focus: true }));

  [inEmail, inPassword, regName, regEmail, regPassword].forEach((el) => {
    if (!el) return;
    el.addEventListener('input', () => fieldError(el, false));
  });
  if (regPassword) {
    regPassword.addEventListener('input', () => {
      fieldError(regPassword, false);
      updatePasswordFeedback(regPassword.value);
    });
  }

  function renderSession() {
    const signed = API.session.isSignedIn();
    if (API.session.renderHeader) API.session.renderHeader();
    if (authGate) authGate.hidden = signed;
    if (checkoutZone) checkoutZone.hidden = !signed;
    /* Signed-out surfaces always show the auth gate with empty inputs;
       delivery fields are never auto-filled with account credentials. */
    if (!signed) resetAuthForms();
  }

  if (forms.signIn) forms.signIn.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!inEmail || !inPassword) return;
    clearAuthErrors();
    note(authNote, '');
    const email = inEmail.value.trim();
    const password = inPassword.value;
    const emailOk = EMAIL_RE.test(email);
    const passwordOk = password.length > 0;
    fieldError(inEmail, !emailOk);
    fieldError(inPassword, !passwordOk);
    if (!emailOk || !passwordOk) {
      let msg = 'Enter a valid email address and your password.';
      if (!emailOk && passwordOk) msg = 'Enter a valid email address (for example, you@example.com).';
      else if (emailOk && !passwordOk) msg = 'Enter your password to sign in.';
      note(authNote, msg, true);
      (!emailOk ? inEmail : inPassword).focus();
      return;
    }
    authBusy(true);
    try {
      await API.api.login(email, password);
      resetAuthForms();
      showAuthTab('signIn');
      renderSession();
      note(authNote, '');
      showToast('SIGNED IN — WELCOME BACK TO FAEE');
    } catch (err) {
      const code = err && err.code;
      if (code === 'account_not_found') {
        fieldError(inEmail, true);
        note(authNote, (err && err.message) || 'No account exists for this email — please create an account first.', true);
        if (inEmail && typeof inEmail.focus === 'function') inEmail.focus();
      } else if (code === 'invalid_password') {
        fieldError(inPassword, true);
        note(authNote, (err && err.message) || 'Incorrect password — please check your password and try again.', true);
        if (inPassword && typeof inPassword.focus === 'function') inPassword.focus();
      } else {
        note(authNote, (err && err.message) || 'Could not sign in. Please try again.', true);
      }
    } finally {
      authBusy(false);
    }
  });

  if (forms.register) forms.register.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!regName || !regEmail || !regPassword) return;
    clearAuthErrors();
    note(authNote, '');
    const name = regName.value.trim();
    const email = regEmail.value.trim();
    const password = regPassword.value;
    const checks = updatePasswordFeedback(password);
    const nameOk = !name || (name.length >= 2 && name.length <= 100);
    const emailOk = EMAIL_RE.test(email);
    const pwOk = checks.length && checks.upper && checks.lower && checks.digit;
    fieldError(regName, !nameOk);
    fieldError(regEmail, !emailOk);
    fieldError(regPassword, !pwOk);
    if (!nameOk || !emailOk || !pwOk) {
      let msg = 'Please complete the highlighted fields.';
      if (!nameOk) msg = 'Enter your full name (2–100 characters) or leave it blank.';
      else if (!emailOk && !pwOk) msg = 'Enter a valid email address and a password that meets all four requirements.';
      else if (!emailOk) msg = 'Enter a valid email address (for example, you@example.com).';
      else if (!pwOk) msg = 'Choose a password with at least 8 characters, one uppercase letter, one lowercase letter and one number.';
      note(authNote, msg, true);
      if (!nameOk) regName.focus();
      else if (!emailOk) regEmail.focus();
      else regPassword.focus();
      return;
    }
    authBusy(true);
    try {
      const result = await API.api.register(name, email, password);
      const updated = Boolean(result && result.updated);
      /* Account created or refreshed only — never auto-login. Return to a
         clean Sign In tab with every field empty; the customer must enter
         both the email and password to start a session. */
      resetAuthForms();
      showAuthTab('signIn', { keepNote: true });
      note(
        authNote,
        (result && result.message)
          || (updated
            ? 'Account updated — sign in with your email and new password.'
            : 'Account created — sign in with your email and password.'),
        false,
      );
      if (inEmail && typeof inEmail.focus === 'function') inEmail.focus();
      showToast(updated ? 'ACCOUNT UPDATED — SIGN IN WITH YOUR NEW PASSWORD' : 'ACCOUNT CREATED — PLEASE SIGN IN');
    } catch (err) {
      const code = err && err.code;
      if (code === 'email_taken' || (err && err.status === 409)) {
        resetAuthForms();
        showAuthTab('signIn', { keepNote: true });
        note(authNote, (err && err.message) || 'An account with this email already exists — please sign in with that email and your password.', true);
        if (inEmail && typeof inEmail.focus === 'function') inEmail.focus();
        showToast('EMAIL ALREADY REGISTERED — PLEASE SIGN IN');
        return;
      }
      const msg = (err && err.message) || 'Could not create the account. Please try again.';
      if (err && err.status === 422) {
        if (/email/i.test(msg)) {
          fieldError(regEmail, true);
          if (typeof regEmail.focus === 'function') regEmail.focus();
        } else if (/password/i.test(msg)) {
          fieldError(regPassword, true);
          if (typeof regPassword.focus === 'function') regPassword.focus();
        } else if (/name/i.test(msg)) {
          fieldError(regName, true);
          if (typeof regName.focus === 'function') regName.focus();
        }
      }
      note(authNote, msg, true);
    } finally {
      authBusy(false);
    }
  });

  /* Sign-out is handled centrally by store/api.js (local clear + server
     revocation). React to the session event on every surface, keep the
     bag untouched and return to a clean Sign In tab. */
  window.addEventListener('faee:session-change', (event) => {
    const detail = (event && event.detail) || {};
    const signed = Boolean(detail.signedIn);
    renderSession();
    if (signed) return;
    resetAuthForms();
    showAuthTab('signIn');
    const guard = window.FAEE_AUTH_GUARD;
    if (guard && typeof guard.hardReset === 'function') guard.hardReset(authGate || document);
    note(authNote, '');
    showToast('SIGNED OUT — YOUR BAG IS SAFE');
  });

  /* Back/forward cache restores (including e.persisted) and fresh pageshow
     events re-check the session, purge cached login keys and always return
     auth inputs to empty, readonly-armed fields. */
  window.addEventListener('pageshow', (event) => {
    const persisted = Boolean(event && event.persisted);
    const guard = window.FAEE_AUTH_GUARD;
    if (guard && typeof guard.hardReset === 'function') guard.hardReset(document);
    else if (persisted) resetAuthForms();
    showAuthTab('signIn');
    renderSession();
  });

  /* Explicit DOMContentLoaded hard clear in addition to the guard's own
     mount hook, so cached values are wiped even if this script is loaded
     after the document has already become interactive. */
  function hardClearAuthOnMount() {
    const guard = window.FAEE_AUTH_GUARD;
    if (guard && typeof guard.hardReset === 'function') guard.hardReset(document);
    resetAuthForms();
    showAuthTab('signIn');
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', hardClearAuthOnMount, { once: true });
  } else {
    hardClearAuthOnMount();
  }

  /* ============================================================
     BAG RENDERING
     ============================================================ */
  const CATALOGUE_CACHE_KEY = 'faee_catalogue_cache_v1';
  let _cataloguePromise = null;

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

  function publishCatalogue(catalogue) {
    window.FAEE_LINK = window.FAEE_LINK || {};
    window.FAEE_LINK.catalogue = catalogue;
    return catalogue;
  }

  function loadCatalogueOnce(force = false) {
    if (!force && window.FAEE_LINK && Array.isArray(window.FAEE_LINK.catalogue) && window.FAEE_LINK.catalogue.length) {
      return Promise.resolve(window.FAEE_LINK.catalogue);
    }
    const existing = (window.FAEE_LINK && Array.isArray(window.FAEE_LINK.catalogue))
      ? window.FAEE_LINK.catalogue : [];
    const cached = readCachedCatalogue();
    const fallback = cached.length ? cached : existing;
    if (fallback.length) publishCatalogue(fallback);
    if (force) _cataloguePromise = null;
    if (!_cataloguePromise) {
      _cataloguePromise = (async () => {
        let page = 1; const out = [];
        for (let safety = 0; safety < 8; safety++) {
          const { data, meta } = await API.api.products({ page, limit: 100 });
          out.push(...(data || []));
          const pages = Number(meta && meta.pages) || 1;
          if (page >= pages || !data.length) break;
          page += 1;
        }
        const catalogue = out.filter((p) => p && p.is_active !== false && p.id);
        if (catalogue.length) {
          writeCachedCatalogue(catalogue);
          publishCatalogue(catalogue);
          return catalogue;
        }
        /* empty catalogue response — keep any cached copy available */
        return fallback.length ? publishCatalogue(fallback) : [];
      })().catch(() => {
        _cataloguePromise = null; /* allow a retry when connectivity returns */
        return fallback.length ? publishCatalogue(fallback) : [];
      });
    }
    return _cataloguePromise;
  }

  function catalogueNow() {
    return (window.FAEE_LINK && Array.isArray(window.FAEE_LINK.catalogue))
      ? window.FAEE_LINK.catalogue
      : [];
  }

  function autoRelinkBagIfNeeded() {
    try {
      if (!API.bag.hasUnlinked()) return false;
      const catalogue = catalogueNow();
      if (!catalogue.length) return false;
      return API.bag.relinkFromCatalogue(catalogue) > 0;
    } catch { return false; }
  }

  function renderBag() {
    if (!bagList || !summaryList) return;
    autoRelinkBagIfNeeded();
    const items = API.bag.list();
    bagList.innerHTML = '';
    summaryList.innerHTML = '';

    const subtotal = API.bag.subtotal();
    const fee = API.bag.shippingFee(subtotal);
    const total = subtotal + fee;

    if (tSubtotal) tSubtotal.textContent = money(subtotal);
    if (sSubtotal) sSubtotal.textContent = money(subtotal);
    if (tDelivery) tDelivery.textContent = fee === 0 ? 'COMPLIMENTARY' : money(fee);
    if (sDelivery) sDelivery.textContent = fee === 0 ? 'COMPLIMENTARY' : money(fee);
    if (tTotal) tTotal.textContent = money(total);
    if (sTotal) sTotal.textContent = money(total);
    if (bagEmptyNote) bagEmptyNote.classList.toggle('is-visible', items.length === 0);

    if (!items.length) {
      bagList.innerHTML = '<div class="st-empty"><div class="st-empty-title">Your bag awaits</div>Pieces you add from the collection gather here.</div>';
    }

    items.forEach((item, i) => {
      const unlinked = !item.product_id;
      if (unlinked) bagList.insertAdjacentHTML('beforeend', `
        <div class="bag-line is-unlinked">
          <div class="bag-thumb" aria-hidden="true"><img src="${item.image || './Categories/kaftan.jpg'}" alt="" onerror="this.style.visibility='hidden'"/></div>
          <div>
            <h3 class="bag-name">${esc(item.name)}</h3>
            <p class="bag-sub">${esc(item.sub || 'FAEE')}</p>
            <label class="bag-relink">
              <span class="bag-relink-label">Select the matching piece</span>
              <select class="bag-relink-select" data-relink="${i}" aria-label="Choose the matching piece">
                <option value="">Choose the matching piece…</option>
                ${catalogueNow().map((p) => {
                  const label = p.subcategory ? `${p.name} · ${p.subcategory}` : p.name;
                  return `<option value="${esc(p.id)}">${esc(label)}</option>`;
                }).join('')}
              </select>
              ${catalogueNow().length ? '' : '<span class="bag-relink-loading">Loading the collection…</span>'}
            </label>
          </div>
          <div class="bag-right">
            <button class="bag-remove" data-remove="${i}" type="button">Remove</button>
          </div>
        </div>`);
      else bagList.insertAdjacentHTML('beforeend', `
        <div class="bag-line">
          <img class="bag-thumb" src="${item.image || './Categories/kaftan.jpg'}" alt="${esc(item.name)}" onerror="this.style.visibility='hidden'"/>
          <div>
            <h3 class="bag-name">${esc(item.display || item.name)}</h3>
            ${item.sub ? `<p class="bag-sub">${esc(item.sub)}</p>` : ''}
            ${item.size ? `<p class="bag-size">SIZE ${esc(item.size)}</p>` : ''}
            <div class="bag-qty">
              <button type="button" data-dec="${i}" aria-label="Decrease quantity">−</button>
              <span class="bag-qty-value">${item.qty}</span>
              <button type="button" data-inc="${i}" aria-label="Increase quantity">+</button>
            </div>
          </div>
          <div class="bag-right">
            <span class="bag-price">${money(API.bag.lineTotal(item))}</span>
            <span class="bag-unit">${money(API.bag.unitPrice(item.price))} each</span>
            <button class="bag-remove" data-remove="${i}" type="button">Remove</button>
          </div>
        </div>`);

      summaryList.insertAdjacentHTML('beforeend', `
        <div class="bag-line" style="grid-template-columns: 1fr auto; padding: 8px 0;">
          <div>
            <span class="bag-name" style="font-size: 0.86rem;">${esc(item.display || item.name)}${item.size ? ` · ${esc(item.size)}` : ''}</span>
            <p class="bag-sub">QTY ${item.qty}</p>
          </div>
          <strong style="font-size: 0.85rem;">${money(API.bag.lineTotal(item))}</strong>
        </div>`);
      if (!items[i + 1] && summaryList.children.length) {
        summaryList.lastElementChild.style.borderBottom = 'none';
      }
    });

    updatePlaceButton();
  }

  function esc(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  /* delegated bag interactions */
  if (bagList) bagList.addEventListener('click', (e) => {
    const dec = e.target.getAttribute('data-dec');
    const inc = e.target.getAttribute('data-inc');
    const rem = e.target.getAttribute('data-remove');
    const list = API.bag.list();
    if (dec !== null && list[Number(dec)]) { API.bag.setQty(dec, list[Number(dec)].qty - 1); }
    if (inc !== null && list[Number(inc)]) { API.bag.setQty(inc, list[Number(inc)].qty + 1); }
    if (rem !== null) { API.bag.remove(rem); }
    if (dec !== null || inc !== null || rem !== null) renderBag();
  });

  /* inline re-selection: link an unlinked bag line to a live piece */
  if (bagList) bagList.addEventListener('change', (e) => {
    const relink = e.target.getAttribute('data-relink');
    if (relink === null) return;
    const productId = String(e.target.value || '').trim();
    if (!productId) return;
    const product = catalogueNow().find((p) => String(p.id) === productId);
    if (!product) return;
    const list = API.bag.list();
    const line = list[Number(relink)];
    if (!line) return;
    line.product_id = product.id;
    line.name = product.name || line.name;
    line.display = product.name || line.display;
    line.sub = product.subcategory || line.sub;
    line.price = API.bag.unitPrice(product.price) || line.price;
    line.image = product.image_url || line.image;
    if (product.sku) line.sku = product.sku;
    API.bag.save(list);
    renderBag();
    note(placeNote, '');
    showToast('PIECE LINKED — READY FOR CHECKOUT');
  });

  /* ============================================================
     PAYMENT CHOICE
     ============================================================ */
  const codOption = $('payCodOption');
  const stripeOption = $('payStripeOption');
  function paymentMethod() {
    const el = document.querySelector('input[name="stPayment"]:checked');
    return el ? el.value : 'cod';
  }
  function syncPayOption() {
    if (codOption) codOption.classList.toggle('is-active', paymentMethod() === 'cod');
    if (stripeOption) stripeOption.classList.toggle('is-active', paymentMethod() === 'stripe');
  }
  if (codOption) codOption.addEventListener('change', syncPayOption);
  if (stripeOption) stripeOption.addEventListener('change', syncPayOption);

  /* ============================================================
     FORM VALIDATION — mirrors the backend's own rules exactly
     ============================================================ */
  const F = {
    name: $('fName'), email: $('fEmail'), phone: $('fPhone'),
    address1: $('fAddress1'), address2: $('fAddress2'),
    city: $('fCity'), country: $('fCountry'), postal: $('fPostal'),
  };

  function validateForm() {
    if (!F.name || !F.email || !F.phone || !F.address1 || !F.city || !F.country
      || !F.address2 || !F.postal) return false;
    /* normalise UAE local input (05x / 5x) to +971 5x xxx xxxx on submit */
    if (window.FAEE_PHONE && typeof window.FAEE_PHONE.format === 'function') {
      F.phone.value = window.FAEE_PHONE.format(F.phone.value);
    }
    const a = F.address1.value.trim();
    const phoneOk = window.FAEE_PHONE && typeof window.FAEE_PHONE.isValid === 'function'
      ? window.FAEE_PHONE.isValid(F.phone.value)
      : (F.phone.value.trim().length >= 5 && F.phone.value.trim().length <= 32);
    const checks = [
      [F.name, F.name.value.trim().length >= 2 && F.name.value.trim().length <= 100],
      [F.email, /^[^\s@]{1,64}@[^\s@]{1,253}\.[^\s@]{2,}$/.test(F.email.value.trim())],
      [F.phone, phoneOk],
      [F.address1, a.length >= 4 && a.length <= 200],
      [F.city, F.city.value.trim().length >= 2 && F.city.value.trim().length <= 100],
      [F.country, F.country.value.trim().length >= 2 && F.country.value.trim().length <= 100],
      [F.address2, !F.address2.value.trim() || F.address2.value.trim().length <= 200],
      [F.postal, !F.postal.value.trim() || F.postal.value.trim().length >= 3],
    ];
    let ok = true;
    checks.forEach(([el, good]) => { fieldError(el, !good); if (!good) ok = false; });
    return ok;
  }

  Object.values(F).forEach((el) => { if (el) el.addEventListener('input', () => fieldError(el, false)); });

  /* Dubai / UAE (+971) is the default phone market; other country codes typed
     manually in international form remain valid. */
  if (window.FAEE_PHONE && typeof window.FAEE_PHONE.bind === 'function') {
    window.FAEE_PHONE.bind(F.phone);
  }

  function customer() {
    return { full_name: F.name.value.trim(), email: F.email.value.trim() };
  }
  function shipping() {
    return {
      phone: window.FAEE_PHONE && typeof window.FAEE_PHONE.canonicalize === 'function'
        ? window.FAEE_PHONE.canonicalize(F.phone.value)
        : F.phone.value.trim(),
      address_line_1: F.address1.value.trim(),
      address_line_2: F.address2.value.trim(),
      city: F.city.value.trim(),
      country: F.country.value.trim(),
      postal_code: F.postal.value.trim(),
    };
  }

  /* ============================================================
     PLACE ORDER
     ============================================================ */
  const STAGES = {
    redirect: 'OPENING SECURE STRIPE CHECKOUT…',
    placing: 'PLACING YOUR ORDER…',
    confirm: 'ORDER CONFIRMED',
  };

  /* the shared live cart key plus the legacy faee_cart key — cleared only
     after an order is fully confirmed (COD) or paid (success.html). */
  function clearBagNow() {
    API.bag.clear();
    try { localStorage.removeItem('faee_cart'); } catch { /* optional key */ }
  }

  function updatePlaceButton(stageLabel) {
    if (!placeBtn) return;
    const total = API.bag.subtotal() + API.bag.shippingFee(API.bag.subtotal());
    const method = paymentMethod();
    const verb = method === 'stripe' ? 'PAY SECURELY' : 'PLACE ORDER';
    placeBtn.innerHTML = stageLabel
      ? esc(stageLabel)
      : `${verb} · ${money(total)}`;
    placeBtn.disabled = Boolean(stageLabel);
  }

  /* live total on the button as the payment method flips */
  if (codOption) codOption.addEventListener('change', () => { if (placeBtn && !placeBtn.disabled) updatePlaceButton(); });
  if (stripeOption) stripeOption.addEventListener('change', () => { if (placeBtn && !placeBtn.disabled) updatePlaceButton(); });

  if (placeBtn) placeBtn.addEventListener('click', async () => {
    note(placeNote, '');
    if (placeNote && placeNote.dataset) placeNote.dataset.transient = '';

    if (!API.bag.list().length) { showToast('YOUR BAG IS EMPTY — EXPLORE THE EDIT'); return; }
    if (API.bag.hasUnlinked()) {
      renderBag();
      note(placeNote, 'Choose the matching collection piece for the highlighted item, then try again.');
      return;
    }
    if (!validateForm()) { note(placeNote, 'Complete the highlighted delivery details.'); return; }

    const method = paymentMethod();

    /* the FULL bag is deep-copied BEFORE the flow opens — the COD receipt
       is drawn from it even after the bag is cleared */
    const bagSnapshot = JSON.parse(JSON.stringify(API.bag.list()));
    /* Keep the exact catalogue identity + image on every line so the
       success receipt and the downloaded PDF bill can always resolve the
       real product photo (fallback chain lives in store/success.js).
       This only shapes the receipt snapshot — pricing/placement is
       untouched (the server re-prices from product_id). */
    const itemsSnapshot = bagSnapshot.map((it) => ({
      product_id: it.product_id || '',
      sku: it.sku || '',
      name: it.display || it.name || 'FAEE Piece',
      display: it.display || it.name || 'FAEE Piece',
      sub: it.sub || '',
      size: it.size || '',
      price: API.bag.unitPrice(it.price),
      qty: Number(it.qty) || 1,
      image: it.image || it.image_url || it.img || '',
      image_url: it.image_url || it.image || it.img || '',
    }));
    const itemsCount = API.bag.count();

    try {
      const result = await API.placeOrder(
        {
          paymentMethod: method,
          items: API.bag.list(),
          customer: customer(),
          shipping: shipping(),
        },
        {
          onStage: (stage) => updatePlaceButton(STAGES[stage] || 'WORKING…'),
        },
      );

      /* ---- Stripe: leave for the hosted payment page ----
         The bag is intentionally kept until success.html confirms the
         payment, so a cancelled or failed payment never loses the cart.
         A pending receipt is stored so the return page has a fallback. */
      if (result && result.redirect) {
        if (result.orderNumber) {
          const quoted = result.quoted || {};
          API.bag.lastOrder.save({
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
            items_count: itemsCount,
            items: itemsSnapshot,
          });
        }
        updatePlaceButton('REDIRECTING TO STRIPE…');
        window.location.href = result.redirect;
        return;
      }

      /* ---- Cash on Delivery: order is already placed ---- */
      const order = result && result.order;
      const last = {
        order_number: order && order.order_number,
        payment_method: order && order.payment_method,
        payment_status: order && order.payment_status,
        order_status: order && order.order_status,
        subtotal: order && order.subtotal,
        shipping_fee: order && order.shipping_fee,
        total_amount: order && order.total_amount,
        currency: (order && order.currency) || 'AED',
        placed_at: order && order.placed_at,
        items_count: itemsCount,
        items: itemsSnapshot,
      };
      if (last.order_number) {
        API.bag.lastOrder.save(last);
        clearBagNow();
        window.location.href = 'success.html?'
          + `order=${encodeURIComponent(last.order_number)}`
          + `&orderId=${encodeURIComponent(last.order_number)}`
          + `&order_id=${encodeURIComponent(last.order_number)}`;
        return;
      }
      /* a confirmation with no order number is treated as a failure —
         the bag is intentionally NOT cleared so nothing is lost */
      throw API.ApiError('order_number_missing', 'The order was placed, but its number did not arrive — check Track Order before retrying', 500);
    } catch (err) {
      updatePlaceButton();
      /* COD failures keep the bag exactly as it was */
      if (method === 'cod' && err && (err.code === 'api_unreachable' || err.code === 'api_timeout')) {
        API.bag.save(bagSnapshot);
      }
      const transient = Boolean(err && (err.code === 'api_unreachable' || err.code === 'api_timeout'));
      const friendly = transient
        ? 'We could not reach the store just now — please try again in a moment.'
        : ((err && err.message) || 'Could not place the order.');
      if (placeNote && placeNote.dataset) placeNote.dataset.transient = transient ? '1' : '';
      note(placeNote, friendly, !transient);
      showToast(friendly);
    }
  });

  /* ============================================================
     BOOT
     ============================================================ */
  async function boot() {
    resetAuthForms();
    showAuthTab('signIn');
    renderSession();
    renderBag();
    syncPayOption();
    updatePlaceButton();

    /* a cancelled Stripe checkout returns here with ?canceled=1 */
    const params = new URLSearchParams(window.location.search);
    if (params.get('canceled') === '1' || params.get('cancelled') === '1') {
      note(placeNote, 'Payment was cancelled — nothing was charged and your bag is still here.', false);
    }

    /* Try to auto-resolve any unlinked bag lines from the live catalogue. */
    try {
      const catalogue = await loadCatalogueOnce();
      if (catalogue.length) renderBag();
    } catch { /* non-fatal */ }

    /* a signed-in visitor's token is confirmed against the live account.
       A 401/revoked token clears the local session automatically (showing
       the auth gate); a restarting backend stays quiet — the API monitor
       reconnects and the catalogue + bag refresh on `faee:api-online`. */
    if (API.session.isSignedIn()) {
      try {
        await API.api.me();
        renderSession();
      } catch {
        renderSession(); /* recoverable — connectivity monitor owns retries */
      }
    }
  }

  /* Recover quietly: refresh the catalogue, relink bag lines, clear any
     transient retry notice and restore the CTA. */
  window.addEventListener('faee:api-online', () => {
    if (placeNote && placeNote.dataset && placeNote.dataset.transient === '1') {
      note(placeNote, '');
      placeNote.dataset.transient = '';
    }
    if (placeBtn) {
      placeBtn.disabled = false;
      updatePlaceButton();
    }
    loadCatalogueOnce(true).then((catalogue) => {
      if (Array.isArray(catalogue) && catalogue.length) renderBag();
    }).catch(() => { /* keep the current bag view */ });
  });

  boot();
})();
