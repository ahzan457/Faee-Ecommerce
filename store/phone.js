/* ============================================================
   FAEE — Storefront phone helper
   Default market: United Arab Emirates / Dubai (+971).
   - Accepts UAE mobile numbers in local (05x / 5x) or
     international (+971 / 00971) form and canonicalises them
     to E.164 for the API.
   - Still allows a customer to manually type any other
     country code in international form (e.g. +91 98765 43210).
   ============================================================ */
(function (global) {
  'use strict';

  var DEFAULT_DIAL = '+971';
  var DEFAULT_COUNTRY = 'United Arab Emirates';
  var DEFAULT_CITY = 'Dubai';

  /* UAE mobile: 05x + 7 digits = 9 digits after +971 (e.g. +971 55 428 5498)
     UAE landline: area code 2/3/4/6/7/9 + 7 digits = 8 digits after +971 */
  var UAE_E164 = /^\+971(?:5\d{8}|[234679]\d{7})$/;
  /* Generic E.164 for any other manually typed country code */
  var INTL_E164 = /^\+[1-9]\d{6,14}$/;

  function normalize(raw) {
    var s = String(raw == null ? '' : raw).trim().replace(/[\s\u00a0\-().]/g, '');
    if (!s) return '';
    if (s.indexOf('00') === 0) s = '+' + s.slice(2);
    return s;
  }

  /* Local UAE shapes → full +971 E.164. Other country codes pass through. */
  function canonicalize(raw) {
    var s = normalize(raw);
    if (!s) return '';
    if (/^05\d{8}$/.test(s)) return '+971' + s.slice(1);
    if (/^5\d{8}$/.test(s)) return '+971' + s;
    if (/^971(?:5\d{8}|[234679]\d{7})$/.test(s)) return '+' + s;
    return s;
  }

  function isUAE(raw) {
    return UAE_E164.test(canonicalize(raw));
  }

  function isValid(raw) {
    var s = canonicalize(raw);
    if (!s) return false;
    if (UAE_E164.test(s)) return true;
    return INTL_E164.test(s);
  }

  /* Display formatting: +971 55 428 5498 (mobile) / +971 4 123 4567 (landline) */
  function format(raw) {
    var s = canonicalize(raw);
    if (!UAE_E164.test(s)) return String(raw == null ? '' : raw).trim();
    var m = /^\+971(\d{2})(\d{3})(\d{4})$/.exec(s)
      || /^\+971(\d)(\d{3})(\d{4})$/.exec(s);
    return m ? '+971 ' + m[1] + ' ' + m[2] + ' ' + m[3] : s;
  }

  function bind(input) {
    if (!input) return;
    input.setAttribute('data-default-dial', DEFAULT_DIAL);
    input.setAttribute('data-default-country', DEFAULT_COUNTRY);
    if (!input.getAttribute('placeholder')) input.setAttribute('placeholder', '+971 55 428 5498');
    input.addEventListener('blur', function () {
      var raw = input.value.trim();
      if (!raw) return;
      var next = format(raw);
      if (next && next !== input.value) input.value = next;
    });
  }

  global.FAEE_PHONE = {
    DEFAULT_DIAL: DEFAULT_DIAL,
    DEFAULT_COUNTRY: DEFAULT_COUNTRY,
    DEFAULT_CITY: DEFAULT_CITY,
    normalize: normalize,
    canonicalize: canonicalize,
    isUAE: isUAE,
    isValid: isValid,
    format: format,
    bind: bind
  };
})(typeof window !== 'undefined' ? window : globalThis);
