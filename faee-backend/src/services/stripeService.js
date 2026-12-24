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

/* Live storefront — Stripe success/cancel returns always land on production. */
const LIVE_STOREFRONT_URL = 'https://faee.vercel.app';
const STRIPE_TEST_PREFIX = /^(?:sk_test_|pk_test_|rk_test_)/i;
const STRIPE_LIVE_SESSION_ID = /^cs_live_[A-Za-z0-9_]+$/;

let client = null;

function configured() {
  return Boolean(env.STRIPE_SECRET_KEY) && !STRIPE_TEST_PREFIX.test(env.STRIPE_SECRET_KEY);
}

function getClient() {
  if (env.STRIPE_SECRET_KEY && STRIPE_TEST_PREFIX.test(env.STRIPE_SECRET_KEY)) {
    const err = new Error('Stripe test keys are forbidden — live mode requires a live secret key');
    err.code = 'stripe_test_key_forbidden';
    throw err;
  }
  if (!configured()) {
    const err = new Error('Stripe live mode is not configured on the server');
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

/** Whole AED major units → fils (integer minor units). */
function toMinorUnits(amountMajor) {
  const n = Number(amountMajor);
  if (!Number.isFinite(n) || n < 0) return NaN;
  return Math.round(n) * 100;
}

const HTTPS_IMAGE = /^https:\/\/[^\s]+$/i;

/** Build the Stripe line items from the server-priced order quote. */
function buildLineItems(lines, shippingFee) {
  const items = (Array.isArray(lines) ? lines : []).map((line) => ({
    quantity: Math.max(1, Math.min(20, Math.round(Number(line.quantity) || 1))),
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

  /* TEMP WEBHOOK VERIFICATION TEST: DB sends shipping_fee = 1 below AED 500
     (100 fils, whole AED) and 0 at AED 500+ (original fee was AED 20).
     Complimentary orders (fee <= 0) must NOT carry a Delivery line item. */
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

/** Sum of Stripe line items in fils (unit amount × quantity). */
function lineItemsTotalMinor(items) {
  return (Array.isArray(items) ? items : []).reduce((sum, item) => {
    const unit = Number(item && item.price_data && item.price_data.unit_amount);
    const qty = Number(item && item.quantity);
    return sum + (unit * qty);
  }, 0);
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

  /* Refuse to open a session whose line items do not reconcile with the
     server-priced order total stored in Postgres. */
  const expectedMinor = toMinorUnits(order.total_amount);
  const itemsMinor = lineItemsTotalMinor(lineItems);
  if (!Number.isSafeInteger(expectedMinor) || !Number.isSafeInteger(itemsMinor)
      || itemsMinor !== expectedMinor) {
    const err = new Error(
      `Stripe line items (${String(itemsMinor)} fils) do not match order total `
      + `(${String(expectedMinor)} fils)`,
    );
    err.code = 'stripe_total_mismatch';
    throw err;
  }

  const orderNumber = String(order.order_number || '');
  const successUrl = `${LIVE_STOREFRONT_URL}/success.html?session_id={CHECKOUT_SESSION_ID}`
    + `&order=${encodeURIComponent(orderNumber)}`;
  const cancelUrl = `${LIVE_STOREFRONT_URL}/checkout.html?canceled=1`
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
  if (!STRIPE_LIVE_SESSION_ID.test(id)) {
    const err = new Error('Stripe session id is not a live Checkout Session');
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
  buildLineItems,
  createCheckoutSession,
  retrieveCheckoutSession,
  constructEvent,
  LIVE_STOREFRONT_URL,
};
