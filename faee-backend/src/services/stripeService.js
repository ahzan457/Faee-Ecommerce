/* ============================================================
   FAEE — Stripe Gateway Service
   Server-side Stripe client for Checkout Sessions, session lookup
   and webhook signature verification.

   Security posture:
   · STRIPE_SECRET_KEY / STRIPE_WEBHOOK_SECRET never leave this
     process, never enter a response body and are never logged.
   · Every checkout amount is computed from the database quote —
     the browser never supplies a price.
   · Webhook events are accepted ONLY after the signing secret
     verifies the raw payload; anything else is rejected with 400.
   · Card Checkout supports Apple Pay and Google Pay automatically
     in the UAE (payment_method_types: ['card']).
   ============================================================ */

const Stripe = require('stripe');
const { env } = require('../config/env');

let client = null;

function configured() {
  return Boolean(env.STRIPE_SECRET_KEY);
}

function getClient() {
  if (!configured()) {
    const err = new Error('Stripe is not configured on the server');
    err.code = 'stripe_not_configured';
    throw err;
  }
  if (!client) {
    client = new Stripe(env.STRIPE_SECRET_KEY, {
      appInfo: { name: 'FAEE Luxury Store', version: '2.0' },
    });
  }
  return client;
}

/** AED major units → fils (integer minor units). */
function toMinorUnits(amountMajor) {
  const n = Number(amountMajor);
  if (!Number.isFinite(n) || n < 0) return NaN;
  return Math.round(n * 100);
}

const HTTPS_IMAGE = /^https:\/\/[^\s]+$/i;

/** Build the Stripe line items from the server-priced order quote. */
function buildLineItems(lines, shippingFee) {
  const items = (Array.isArray(lines) ? lines : []).map((line) => ({
    quantity: Math.max(1, Number(line.quantity) || 1),
    price_data: {
      currency: env.STRIPE_CURRENCY,
      unit_amount: toMinorUnits(line.unit_price),
      product_data: {
        name: String(line.product_name || 'FAEE Piece').slice(0, 250),
        ...(HTTPS_IMAGE.test(String(line.image_url || ''))
          ? { images: [String(line.image_url)] }
          : {}),
      },
    },
  }));

  const fee = toMinorUnits(shippingFee);
  if (Number.isSafeInteger(fee) && fee > 0) {
    items.push({
      quantity: 1,
      price_data: {
        currency: env.STRIPE_CURRENCY,
        unit_amount: fee,
        product_data: { name: 'Delivery — FAEE' },
      },
    });
  }

  return items;
}

/**
 * Creates a Stripe Checkout Session for a pending FAEE order.
 * @param {object} order   pending order row returned by create_stripe_pending_order
 * @param {object} user    { id, email }
 * @param {Array}  lines   server-priced line snapshots (product_name/unit_price/quantity/image_url)
 * @returns {Promise<object>} Stripe Checkout Session
 */
async function createCheckoutSession(order, user, lines) {
  const stripe = getClient();

  const lineItems = buildLineItems(lines, order.shipping_fee);
  if (!lineItems.length) {
    const err = new Error('The bag has no chargeable lines');
    err.code = 'stripe_empty_bag';
    throw err;
  }

  const orderNumber = String(order.order_number || '');
  const successUrl = `${env.FRONTEND_URL}/success.html?session_id={CHECKOUT_SESSION_ID}`
    + `&order=${encodeURIComponent(orderNumber)}`;
  const cancelUrl = `${env.FRONTEND_URL}/checkout.html?canceled=1`
    + `&order=${encodeURIComponent(orderNumber)}`;

  return stripe.checkout.sessions.create({
    mode: 'payment',
    /* 'card' also surfaces Apple Pay and Google Pay automatically
       for compatible wallets in the UAE. */
    allowed_payment_method_types: ['card'],
    currency: env.STRIPE_CURRENCY,
    line_items: lineItems,
    customer_email: String(order.customer_email || user.email || '') || undefined,
    client_reference_id: String(order.order_id || ''),
    metadata: {
      app: 'FAEE',
      order_id: String(order.order_id || ''),
      order_number: orderNumber,
      user_id: String(user.id || ''),
    },
    billing_address_collection: 'auto',
    success_url: successUrl,
    cancel_url: cancelUrl,
    locale: 'en',
  }, {
    /* One Checkout Session per pending FAEE order, even on network retries. */
    idempotencyKey: `faee-checkout-${order.order_id}`,
  });
}

/** Retrieve a Checkout Session server-to-server (amount/status authority). */
async function retrieveCheckoutSession(sessionId) {
  const id = String(sessionId || '').trim();
  if (!/^cs_(test|live)_[A-Za-z0-9_]+$/.test(id)) {
    const err = new Error('Stripe session id has an unexpected format');
    err.code = 'stripe_bad_session_id';
    throw err;
  }
  return getClient().checkout.sessions.retrieve(id, {
    expand: ['payment_intent'],
  });
}

/** Verify a webhook signature against the raw request body. */
function constructEvent(rawBody, signature) {
  if (!env.STRIPE_WEBHOOK_SECRET) {
    const err = new Error('Stripe webhook secret is not configured');
    err.code = 'stripe_webhook_secret_missing';
    throw err;
  }
  return getClient().webhooks.constructEvent(
    rawBody,
    String(signature || ''),
    env.STRIPE_WEBHOOK_SECRET,
  );
}

module.exports = {
  configured,
  toMinorUnits,
  createCheckoutSession,
  retrieveCheckoutSession,
  constructEvent,
};
