/* ============================================================
   FAEE — Auth Autofill Guard (store/auth-guard.js)
   Shared by admin.html (Admin Sign In) and checkout.html
   (Customer Sign In / Create Account).

   Goal: stop the browser / password managers from silently
   painting saved credentials into login fields while keeping
   manual typing (keyboard, paste, mobile IME, autofill chosen
   explicitly by the user) fully functional.

   Defenses layered together:
   · Inputs ship with readonly + autocomplete="new-password" +
     data-lpignore="true" + data-1p-ignore + data-bwignore.
   · readonly is removed only on a real pointerdown / touch /
     focus / key gesture; a short post-focus sweep clears any
     value the browser paints right after the field becomes
     editable.
   · Every mount, pageshow (including e.persisted), tab/modal
     open, focus and sign-out resets value = "" and rotates the
     input name to a unique random attribute so saved-form
     heuristics cannot map to it.
   · `:-webkit-autofill` triggers a CSS animation; animationstart
     is used as an extra signal to wipe an injected value.
   · Legacy/demo credential keys are purged from localStorage and
     sessionStorage on boot, pageshow and logout. Live non-secret
     keys (active JWT, bag, catalogue cache, API base) are kept.
   ============================================================ */

(() => {
  'use strict';
  if (window.FAEE_AUTH_GUARD) return;

  const FIELD_SELECTOR = '[data-faee-auth-field]';
  const STYLE_ID = 'faee-auth-guard-style';

  /* Live non-credential keys that must survive every purge. */
  const LIVE_KEYS = new Set([
    'faee_token', 'faee_user', 'faee_bag_v1', 'faee_cart', 'faee_last_order',
    'faee_orders_cache_v1', 'faee_catalogue_cache_v1', 'faee_order_actions_v1',
    'faee_circle_queue_v1', 'faee.discover.collectionIndex', 'faee_track_cache_v1',
    'faee_api_base', 'faee_admin_catalog_lkg_v1',
    /* Validated admin session keys: preserved so admin.html can restore and
       re-verify them with /api/admin/me; never treated as login autofill. */
    'faee_admin_token', 'faee_admin_session', 'faee_admin_autorefresh_v1',
  ]);

  /* Retired demo / remembered credential keys — never read, always purged. */
  const LEGACY_KEYS = [
    'faee_session', 'faee_auth', 'faee_credentials', 'faee_credential',
    'faee_remember', 'faee_remember_me', 'faee_customer', 'faee_customer_token',
    'faee_customer_user', 'faee_customer_session', 'faee_demo', 'faee_demo_email',
    'faee_demo_password', 'faee_demo_credentials', 'faee_demo_user',
    'faee_last_email', 'faee_saved_email', 'faee_default_email', 'faee_login_email',
    'faee_login_password', 'faee_saved_password', 'faee_default_password',
    'faee_last_password', 'faee_remember_email', 'faee_remember_password',
    'faee_signin_email', 'faee_signin_password', 'faee_auth_email', 'faee_auth_password',
    'faee_admin_session_v1',
    'faee_admin_email', 'faee_admin_password', 'faee_admin_pass', 'faee_admin_cred',
    'faee_admin_credential', 'faee_admin_credentials', 'faee_admin_remember',
    'faee_admin_remember_me', 'faee_admin_auth', 'faee_admin_user',
    'faee_admin_login', 'faee_admin_login_email', 'faee_admin_login_password',
    'faee_admin_last_email', 'faee_admin_default_email', 'faee_admin_saved_email',
    'admin_email', 'admin_password', 'adminEmail', 'adminPassword',
    'faee_last_admin_email', 'faee_remember_admin_email',
  ];

  const CRED_KEY_RE = /(?:^|[._-])(?:auth|token|jwt|cred|credential|credentials|remember|password|pass|login|signin|sign-in|demo|email|session)(?:[._-]|$)|^faee[._-]?(?:auth|token|session|cred|login|signin|remember|demo|user)/i;

  const fields = new Set();
  const userTyped = new WeakSet();
  const intentAt = new WeakMap();
  const focusTimers = new WeakMap();
  let sweepTimers = [];
  let mounted = false;

  /* ---------- storage helpers ---------- */
  function getStorage(kind) {
    try {
      return kind === 'session' ? window.sessionStorage : window.localStorage;
    } catch { return null; }
  }

  function purgeStorage() {
    [getStorage('local'), getStorage('session')].forEach((storage) => {
      if (!storage) return;
      try {
        const doomed = [];
        for (let i = 0; i < storage.length; i += 1) {
          const key = storage.key(i);
          if (!key || LIVE_KEYS.has(key)) continue;
          if (LEGACY_KEYS.indexOf(key) !== -1 || CRED_KEY_RE.test(key)) doomed.push(key);
        }
        doomed.forEach((key) => { try { storage.removeItem(key); } catch { /* ignore */ } });
      } catch { /* restricted storage */ }
    });
  }

  /* ---------- input hardening ---------- */
  function randomSuffix() {
    try {
      const buf = new Uint8Array(6);
      (window.crypto || window.msCrypto).getRandomValues(buf);
      return Array.from(buf, (b) => (b % 36).toString(36)).join('');
    } catch {
      return Math.random().toString(36).slice(2, 10);
    }
  }

  function baseNameFor(input) {
    const preset = String(input.getAttribute('data-faee-name-base') || '').trim();
    if (preset) return preset;
    const current = String(input.getAttribute('name') || input.id || 'faee_field');
    const base = current.replace(/_[a-z0-9]{6,12}$/i, '') || 'faee_field';
    input.setAttribute('data-faee-name-base', base);
    return base;
  }

  function rotateName(input) {
    const base = baseNameFor(input);
    input.setAttribute('name', `${base}_${randomSuffix()}`);
    input.setAttribute('autocomplete', 'new-password');
    input.setAttribute('data-lpignore', 'true');
    input.setAttribute('data-1p-ignore', 'true');
    input.setAttribute('data-bwignore', 'true');
    input.setAttribute('data-form-type', 'other');
    input.setAttribute('autocapitalize', 'off');
    input.setAttribute('autocorrect', 'off');
    input.setAttribute('spellcheck', 'false');
  }

  function arm(input) {
    if (!input) return;
    input.setAttribute('readonly', '');
  }

  function disarm(input) {
    if (!input) return;
    input.removeAttribute('readonly');
  }

  function wipeValue(input) {
    if (!input) return;
    try { input.value = ''; } catch { /* ignore */ }
    try { input.defaultValue = ''; } catch { /* ignore */ }
    input.removeAttribute('value');
  }

  function cancelFocusTimers(input) {
    const timers = focusTimers.get(input);
    if (!timers) return;
    timers.forEach((id) => clearTimeout(id));
    focusTimers.delete(input);
  }

  function resetField(input) {
    if (!input) return;
    cancelFocusTimers(input);
    wipeValue(input);
    userTyped.delete(input);
    intentAt.delete(input);
    rotateName(input);
    arm(input);
    /* A focused field must stay editable: focus already cleared the lock. */
    if (document.activeElement === input) disarm(input);
  }

  function markIntent(input) {
    if (input) intentAt.set(input, Date.now());
  }

  function hasIntent(input) {
    const at = intentAt.get(input) || 0;
    return at > 0 && (Date.now() - at) < 2000;
  }

  /* User gesture: release the readonly lock, wipe anything the browser
     painted before this interaction, and keep sweeping briefly after
     focus in case Chrome injects a saved credential right after it
     becomes editable. */
  function release(input) {
    if (!input) return;
    disarm(input);
    if (!userTyped.has(input)) wipeValue(input);
    cancelFocusTimers(input);
    const timers = [0, 60, 180, 420].map((ms) => setTimeout(() => {
      if (document.activeElement === input && !userTyped.has(input) && input.value) {
        wipeValue(input);
      }
    }, ms));
    focusTimers.set(input, timers);
  }

  function register(input) {
    if (!input || fields.has(input)) return;
    fields.add(input);
    baseNameFor(input);
    rotateName(input);
    arm(input);

    const gesture = () => {
      markIntent(input);
      release(input);
    };

    input.addEventListener('pointerdown', gesture);
    input.addEventListener('mousedown', gesture);
    input.addEventListener('touchstart', gesture, { passive: true });
    input.addEventListener('focus', () => release(input));
    input.addEventListener('keydown', (event) => {
      if (event && event.key === 'Tab') return;
      markIntent(input);
      release(input);
    });
    input.addEventListener('beforeinput', () => markIntent(input));
    input.addEventListener('paste', () => markIntent(input));
    input.addEventListener('drop', () => markIntent(input));
    input.addEventListener('compositionstart', () => markIntent(input));

    input.addEventListener('input', (event) => {
      const trusted = Boolean(event && event.isTrusted);
      if (trusted && hasIntent(input)) {
        userTyped.add(input);
        return;
      }
      /* No preceding user edit gesture: programmatic/browser autofill. */
      wipeValue(input);
      if (document.activeElement !== input) arm(input);
    });

    input.addEventListener('change', () => {
      if (!userTyped.has(input)) {
        wipeValue(input);
        if (document.activeElement !== input) arm(input);
      }
    });

    input.addEventListener('blur', () => {
      if (!userTyped.has(input)) wipeValue(input);
      /* Re-arm while blurred so the browser cannot paint into it later. */
      arm(input);
    });

    /* Chrome paints `:-webkit-autofill` and fires animationstart when it
       injects a saved credential — wipe it unless the user is typing. */
    input.addEventListener('animationstart', (event) => {
      const name = String((event && event.animationName) || '');
      if (name.indexOf('faee-autofill') !== 0) return;
      if (!userTyped.has(input)) {
        wipeValue(input);
        if (document.activeElement !== input) arm(input);
      }
    });
  }

  function injectAutofillStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = [
      'input[data-faee-auth-field]:-webkit-autofill,',
      'input[data-faee-auth-field]:-webkit-autofill:hover,',
      'input[data-faee-auth-field]:-webkit-autofill:focus {',
      '  animation-name: faee-autofill-wipe;',
      '  animation-duration: 0.001s;',
      '  animation-delay: 0s;',
      '}',
      '@keyframes faee-autofill-wipe { from { opacity: 0.999; } to { opacity: 1; } }',
    ].join('\n');
    (document.head || document.documentElement).appendChild(style);
  }

  /* ---------- sweeps ---------- */
  function clearSweepTimers() {
    sweepTimers.forEach((id) => clearTimeout(id));
    sweepTimers = [];
  }

  function sweepUntyped() {
    fields.forEach((input) => {
      if (userTyped.has(input)) return;
      if (input.value) wipeValue(input);
      if (document.activeElement !== input) arm(input);
    });
  }

  function scheduleSweeps() {
    clearSweepTimers();
    [0, 80, 250, 600, 1200, 2000].forEach((ms) => {
      sweepTimers.push(setTimeout(sweepUntyped, ms));
    });
  }

  /* ---------- public API ---------- */
  function scopeOf(root) {
    if (root && typeof root.querySelectorAll === 'function') return root;
    return document;
  }

  function registerWithin(root) {
    scopeOf(root).querySelectorAll(FIELD_SELECTOR).forEach(register);
  }

  function clearFields(root, options = {}) {
    scopeOf(root).querySelectorAll(FIELD_SELECTOR).forEach(resetField);
    if (options && options.purge) purgeStorage();
  }

  function hardReset(root) {
    const scope = scopeOf(root);
    scope.querySelectorAll(FIELD_SELECTOR).forEach(resetField);
    purgeStorage();
    scheduleSweeps();
  }

  function mount() {
    injectAutofillStyle();
    registerWithin(document);
    hardReset(document);
    mounted = true;
  }

  window.FAEE_AUTH_GUARD = {
    register,
    registerWithin,
    clearFields,
    hardReset,
    purgeStorage,
    sweepUntyped,
    get mounted() { return mounted; },
    fields: () => Array.from(fields),
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mount, { once: true });
  } else {
    mount();
  }

  window.addEventListener('load', () => {
    if (!mounted) mount();
    scheduleSweeps();
  }, { once: true });

  /* Back/forward cache restores (e.persisted) and fresh pageshow events
     always start from empty, readonly-armed fields. */
  window.addEventListener('pageshow', (event) => {
    const persisted = Boolean(event && event.persisted);
    if (persisted) registerWithin(document);
    hardReset(document);
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') scheduleSweeps();
  });
})();
