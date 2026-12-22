/* ============================================================
   FAEE — Storefront social links
   Single source of truth for the Instagram + WhatsApp buttons.
   - Instagram: @_faee_fathima (new tab, noopener noreferrer)
   - WhatsApp:  +971 55 428 5498 with a default order question,
                or a product-specific prefill when opened from a
                product detail / Buy Now flow.
   ============================================================ */
(function (global) {
  'use strict';

  var INSTAGRAM_URL = 'https://www.instagram.com/_faee_fathima';
  var WHATSAPP_NUMBER = '971554285498';
  var DEFAULT_MESSAGE = 'Hi FAEE, I have a question about an order.';
  var productContext = null;

  function whatsappUrl(message) {
    var text = String(message == null || message === '' ? DEFAULT_MESSAGE : message);
    return 'https://wa.me/' + WHATSAPP_NUMBER + '?text=' + encodeURIComponent(text);
  }

  function productMessage(context) {
    if (!context || !context.name) return DEFAULT_MESSAGE;
    var bits = [];
    if (context.size) bits.push('Size ' + context.size);
    if (context.qty && Number(context.qty) > 1) bits.push('Qty ' + context.qty);
    var suffix = bits.length ? ' (' + bits.join(', ') + ')' : '';
    return 'Hi FAEE, I have a question about ' + context.name + suffix + '.';
  }

  function harden(link) {
    link.setAttribute('target', '_blank');
    link.setAttribute('rel', 'noopener noreferrer');
  }

  function apply(root) {
    var scope = root && typeof root.querySelectorAll === 'function' ? root : document;

    var ig = scope.querySelectorAll('[data-faee-social="instagram"], a[aria-label="Instagram"]');
    Array.prototype.forEach.call(ig, function (a) {
      a.setAttribute('href', INSTAGRAM_URL);
      harden(a);
    });

    var wa = scope.querySelectorAll('[data-faee-social="whatsapp"], a[aria-label="WhatsApp"], [data-faee-whatsapp]');
    Array.prototype.forEach.call(wa, function (a) {
      var kind = a.getAttribute('data-faee-whatsapp');
      var href = (kind === 'product' && productContext)
        ? whatsappUrl(productMessage(productContext))
        : whatsappUrl();
      a.setAttribute('href', href);
      harden(a);
    });
  }

  function setProductContext(context) {
    productContext = context && context.name ? context : null;
    apply(document);
  }

  global.FAEE_SOCIAL = {
    INSTAGRAM_URL: INSTAGRAM_URL,
    WHATSAPP_NUMBER: WHATSAPP_NUMBER,
    DEFAULT_MESSAGE: DEFAULT_MESSAGE,
    whatsappUrl: whatsappUrl,
    productMessage: productMessage,
    setProductContext: setProductContext,
    refresh: function () { apply(document); }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { apply(document); });
  } else {
    apply(document);
  }
})(window);
