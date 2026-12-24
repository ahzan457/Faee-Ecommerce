/* ============================================================
   FAEE — Stripe Payment Controller (AED)
   ----------------------------------------------------------------------------
   POST /api/payments/create-checkout-session
        → re-prices the bag from the database (the browser total is
          ignored, always), writes a pending STRIPE order, then opens a
          Stripe Checkout Session in AED for exactly that amount.
          Returns { url, sessionId, orderId } for the storefront redirect.
   POST /api/payments/webhook
        → raw-body Stripe webhook. A valid Stripe signature is ALWAYS
          required: without STRIPE_WEBHOOK_SECRET the endpoint answers 503
          and never parses or trusts an unverified payload. A paid session
          is finalized idempotently: order → paid, stock −, cart cleared.
          Expired or failed async-payment sessions release the pending order.
   GET  /api/payments/session-status?session_id=cs_…
        → called when Stripe redirects back to success.html. Retrieves the
          session server-to-server, verifies it belongs to the signed-in
          buyer, and finalizes a paid order. This makes local testing work
          without the Stripe CLI forwarding webhooks.
   GET  /api/payments/config
        → public gateway capability for the storefront (no secret ever).
   ============================================================ */

const { admin } = require('../config/supabase');
const { env } = require('../config/env');
const { ApiError } = require('../middleware/errorHandler');
const stripeService = require('../services/stripeService');

/*---- helpers ----*/

function requireGateway() {
  if (!stripeService.configured()) {
    throw new ApiError(
      503,
      'Online card payment is not configured on the server yet — choose Cash on Delivery',
      'gateway_not_configured',
    );
  }
}

function normalizeItems(rawItems) {
  return (Array.isArray(rawItems) ? rawItems : [])
    .filter((it) => it && typeof it === 'object')
    .map((it) => ({
      product_id: String(it.product_id || '').trim().toLowerCase(),
      quantity: Number(it.quantity ?? it.qty) || 0,
      size: it.size ? String(it.size).trim().slice(0, 60) || null : null,
    }));
}

function buildCheckoutPayload(req) {
  const body = (req && req.body && typeof req.body === 'object') ? req.body : {};
  const items = normalizeItems(body.items);

  const rawCustomer = (body.customer && typeof body.customer === 'object') ? body.customer : {};
  const customer = {
    full_name: String(rawCustomer.full_name || '').trim().slice(0, 100),
    email: String(rawCustomer.email || '').trim().toLowerCase(),
  };

  const rawShipping = (body.shipping && typeof body.shipping === 'object') ? body.shipping : {};
  const shipping = {
    phone: String(rawShipping.phone || '').trim().slice(0, 32),
    address_line_1: String(rawShipping.address_line_1 || '').trim().slice(0, 200),
    address_line_2: rawShipping.address_line_2
      ? String(rawShipping.address_line_2).trim().slice(0, 200)
      : null,
    city: String(rawShipping.city || '').trim().slice(0, 100),
    country: String(rawShipping.country || '').trim().slice(0, 100),
    postal_code: rawShipping.postal_code
      ? String(rawShipping.postal_code).trim().slice(0, 20)
      : null,
  };

  return { items, customer, shipping };
}

/* Postgres-side business exceptions → clean HTTP responses */
function mapRpcError(err) {
  const msg = String((err && err.message) || '');

  if (msg.startsWith('insufficient_stock:')) {
    const [, name, stock] = msg.split(':');
    return ApiError.conflict(
      `Only ${stock} left of "${name}" — please adjust your bag`,
      'stock_shrunk',
    );
  }
  if (msg.startsWith('product_not_available:')) {
    return ApiError.conflict('One of the pieces in your bag is no longer available', 'product_unavailable');
  }
  if (msg.includes('customer_details_required')) {
    return ApiError.unprocessable('Full name and email are required for checkout', 'customer_details_required');
  }
  if (msg.includes('shipping_details_required')) {
    return ApiError.unprocessable('A phone number and full delivery address are required', 'shipping_details_required');
  }
  if (msg.includes('quantity_out_of_range')) {
    return ApiError.unprocessable('A bag line can carry between 1 and 20 pieces', 'quantity_out_of_range');
  }
  if (msg.includes('order_must_contain_1_to_30_items')) {
    return ApiError.unprocessable('A single order must contain between 1 and 30 pieces', 'bag_size_invalid');
  }
  if (msg.startsWith('order_missing')) {
    return ApiError.notFound('That order could not be found', 'order_missing');
  }
  if (msg.startsWith('order_not_stripe')) {
    return ApiError.conflict('That order is not an online card order', 'order_not_stripe');
  }
  if (msg.includes('stripe_pending_order_not_found')) {
    return ApiError.conflict('The payment order is no longer pending', 'stripe_order_not_pending');
  }
  if (msg.includes('order_number_generation_failed')) {
    return new ApiError(503, 'Orders are temporarily unavailable — please retry', 'order_number_failed');
  }
  return null;
}

async function runRpc(name, args) {
  const { data, error } = await admin.rpc(name, args);
  if (error) {
    const mapped = mapRpcError(error);
    if (mapped) throw mapped;
    throw error;
  }
  return data;
}

const ORDER_SELECT = `
  id, user_id, order_number, payment_method, payment_status, order_status,
  subtotal, shipping_fee, total_amount, currency,
  customer_name, customer_email, shipping_address,
  stripe_session_id, stripe_payment_intent_id,
  placed_at, updated_at,
  items: order_items (
    id, product_id, product_name, image_url, unit_price, quantity, line_total, size
  )
`;

function shapeOrder(row) {
  if (!row) return null;
  return {
    ...row,
    order_id: row.id,
    items: Array.isArray(row.items) ? row.items.filter(Boolean) : [],
  };
}

async function loadOrderById(orderId, userId = null) {
  let query = admin.from('orders').select(ORDER_SELECT).eq('id', orderId);
  if (userId) query = query.eq('user_id', userId);
  const { data, error } = await query.maybeSingle();
  if (error) throw error;
  return shapeOrder(data);
}

async function findOrderIdForSession(session) {
  const metaOrderId = session && session.metadata && session.metadata.order_id;
  if (metaOrderId) return String(metaOrderId);

  const sessionId = String((session && session.id) || '').trim();
  if (!sessionId) return null;

  const { data, error } = await admin
    .from('orders')
    .select('id')
    .eq('stripe_session_id', sessionId)
    .maybeSingle();
  if (error) throw error;
  return data ? data.id : null;
}

function paymentIntentId(session) {
  const intent = session && session.payment_intent;
  if (!intent) return null;
  return typeof intent === 'string' ? intent : (intent.id || null);
}

/** Refuse to finalize a session whose charged amount is not the DB total. */
function assertSessionAmount(order, session) {
  if (!order) {
    throw ApiError.notFound('The paid Stripe session is not linked to a FAEE order', 'stripe_order_missing');
  }
  const expected = stripeService.toMinorUnits(order.total_amount);
  const charged = Number(session && session.amount_total);
  const currency = String((session && session.currency) || '').toLowerCase();

  if (!Number.isSafeInteger(expected) || currency !== env.STRIPE_CURRENCY || charged !== expected) {
    console.error(
      `⌘ Stripe amount mismatch on order ${order.order_number}: `
      + `DB ${String(expected)} ${env.STRIPE_CURRENCY} vs session ${String(charged)} ${currency}`,
    );
    throw ApiError.conflict(
      'The paid amount does not match this order — support has been notified',
      'order_amount_mismatch',
    );
  }
}

/** Finalize a paid Checkout Session exactly once (idempotent in SQL). */
async function finalizePaidSession(session, expectedUserId = null) {
  /* Never move an order to paid unless Stripe confirms the session is paid. */
  if (!session || String(session.payment_status || '') !== 'paid') {
    throw ApiError.conflict('The Stripe payment has not completed yet', 'payment_not_paid');
  }

  const orderId = await findOrderIdForSession(session);
  if (!orderId) {
    throw ApiError.notFound('The paid Stripe session is not linked to a FAEE order', 'stripe_order_missing');
  }

  const order = await loadOrderById(orderId);
  if (!order) {
    throw ApiError.notFound('The paid Stripe session is not linked to a FAEE order', 'stripe_order_missing');
  }

  /* The session bound to the order at creation must be the one being paid. */
  if (order.stripe_session_id && String(session.id || '') !== String(order.stripe_session_id)) {
    throw ApiError.conflict('The Stripe session does not match this order', 'stripe_session_mismatch');
  }

  if (expectedUserId && order.user_id !== expectedUserId) {
    throw ApiError.forbidden('This payment belongs to a different account');
  }

  const metaUser = session && session.metadata && session.metadata.user_id;
  if (expectedUserId && metaUser && metaUser !== expectedUserId) {
    throw ApiError.forbidden('This payment belongs to a different account');
  }

  assertSessionAmount(order, session);

  await runRpc('finalize_stripe_order', {
    p_order_id: order.id,
    p_session_id: String(session.id || order.stripe_session_id || ''),
    p_payment_intent_id: paymentIntentId(session),
  });

  return loadOrderById(order.id);
}

function mapStripeError(err) {
  const code = String((err && err.code) || '');
  if (code === 'stripe_not_configured' || code === 'stripe_test_key_forbidden') {
    return new ApiError(503, 'Online card payment is not configured in live mode on the server', 'gateway_not_configured');
  }
  if (code === 'stripe_bad_session_id') {
    return ApiError.badRequest('The live Stripe session id is not valid', 'stripe_bad_session_id');
  }
  if (code === 'stripe_empty_bag') {
    return ApiError.unprocessable('The bag has no chargeable lines', 'bag_invalid');
  }
  if (code === 'stripe_total_mismatch') {
    return ApiError.conflict(
      'The bag total could not be reconciled with the payment amount — please retry',
      'order_amount_mismatch',
    );
  }
  if (err && (err.type === 'StripeInvalidRequestError' || err.statusCode === 404)) {
    return ApiError.notFound('The Stripe payment session could not be found', 'stripe_session_missing');
  }
  return new ApiError(502, 'The payment gateway is temporarily unavailable — please retry', 'gateway_unavailable');
}

/*---- POST /api/payments/create-checkout-session ----*/
const createCheckoutSession = async (req, res) => {
  if (!req || !req.user || !req.user.id) {
    throw ApiError.unauthorized('Authentication required - please sign in again');
  }

  requireGateway();

  const { items, customer, shipping } = buildCheckoutPayload(req);

  /* 1 · authoritative server-side pricing + pending order snapshot */
  const pending = await runRpc('create_stripe_pending_order', {
    p_user_id: req.user.id,
    p_items: items,
    p_customer: customer,
    p_shipping: shipping,
  });

  if (!pending || typeof pending !== 'object' || !pending.order_id) {
    throw new ApiError(502, 'The payment order could not be prepared — please retry', 'gateway_unavailable');
  }

  /* 2 · Stripe Checkout Session in AED for exactly the DB amount */
  let session;
  try {
    session = await stripeService.createCheckoutSession(pending, req.user, pending.lines || []);
  } catch (err) {
    console.error(`⌘ Stripe create-session failed: ${err.code || 'error'} — ${err.message}`);
    await runRpc('cancel_stripe_pending_order', { p_order_id: pending.order_id })
      .catch((cancelErr) => console.error(`⌘ Could not cancel pending order: ${cancelErr.message}`));
    throw mapStripeError(err);
  }

  /* 3 · bind the gateway session to the order (metadata already carries it) */
  await runRpc('attach_stripe_session_id', {
    p_order_id: pending.order_id,
    p_session_id: session.id,
  }).catch((err) => {
    /* the shopper must not be stranded: the session metadata still links it */
    console.error(`⌘ Could not attach Stripe session ${session.id} to order ${pending.order_number}: ${err.message}`);
  });

  return res.status(201).json({
    status: 'success',
    message: 'Stripe Checkout session created in AED — redirecting to the secure payment page',
    url: session.url,
    sessionId: session.id,
    orderId: pending.order_id,
    orderNumber: pending.order_number,
    amount: session.amount_total,
    currency: String(session.currency || env.STRIPE_CURRENCY).toUpperCase(),
    quoted: {
      subtotal: Number(pending.subtotal),
      shipping_fee: Number(pending.shipping_fee),
      total_amount: Number(pending.total_amount),
      currency: pending.currency || 'AED',
    },
  });
};

/*---- POST /api/payments/webhook ----*/
const stripeWebhook = async (req, res) => {
  const signature = req.headers['stripe-signature'];
  const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || '');

  /* Signed payloads only. Without the signing secret there is no way to
     authenticate an event, so refuse instead of trusting unverified JSON. */
  if (!env.STRIPE_WEBHOOK_SECRET) {
    return res.status(503).json({
      status: 'error',
      code: 'webhook_secret_missing',
      message: 'Stripe webhook signing secret is not configured',
    });
  }

  let event;
  try {
    event = stripeService.constructEvent(raw, signature);
  } catch (err) {
    console.error(`⌘ Stripe webhook signature rejected: ${err.message}`);
    return res.status(400).json({
      status: 'error',
      code: 'webhook_signature_invalid',
      message: 'Invalid Stripe webhook signature',
    });
  }

  const type = String((event && event.type) || '');
  const session = event && event.data && event.data.object;

  try {
    if ((type === 'checkout.session.completed' || type === 'checkout.session.async_payment_succeeded')
        && session && session.payment_status === 'paid') {
      const order = await finalizePaidSession(session);
      console.log(`⌘ Stripe webhook: ${type} → order ${order && order.order_number} paid`);
    } else if ((type === 'checkout.session.expired' || type === 'checkout.session.async_payment_failed') && session) {
      const orderId = await findOrderIdForSession(session);
      if (orderId) {
        await runRpc('cancel_stripe_pending_order', { p_order_id: orderId });
        console.log(`⌘ Stripe webhook: ${type} for session ${session.id} — pending order released`);
      }
    }
  } catch (err) {
    console.error(`⌘ Stripe webhook handling failed (${type || 'unknown'}): ${err.code || 'error'} — ${err.message}`);
    /* 500 asks Stripe to retry; the SQL finalizer is idempotent. */
    return res.status(500).json({
      status: 'error',
      code: 'webhook_processing_failed',
      message: 'The payment event could not be processed yet',
    });
  }

  return res.status(200).json({ received: true });
};

/*---- GET /api/payments/session-status?session_id=cs_… ----*/
const sessionStatus = async (req, res) => {
  if (!req || !req.user || !req.user.id) {
    throw ApiError.unauthorized('Authentication required - please sign in again');
  }

  requireGateway();

  const sessionId = String(req.query.session_id || req.query.sessionId || '').trim();
  if (!sessionId) {
    throw ApiError.badRequest('A Stripe session id is required', 'stripe_session_id_required');
  }

  let session;
  try {
    session = await stripeService.retrieveCheckoutSession(sessionId);
  } catch (err) {
    throw mapStripeError(err);
  }

  const metaUserId = session && session.metadata && session.metadata.user_id;
  if (metaUserId && metaUserId !== req.user.id) {
    throw ApiError.forbidden('This payment belongs to a different account');
  }

  let order;
  if (session.payment_status === 'paid') {
    order = await finalizePaidSession(session, req.user.id);
  } else {
    const orderId = await findOrderIdForSession(session);
    order = orderId ? await loadOrderById(orderId, req.user.id) : null;
    if (!order) {
      throw ApiError.notFound('The Stripe session is not linked to one of your orders', 'stripe_order_missing');
    }
  }

  return res.status(200).json({
    status: 'success',
    data: {
      session_id: session.id,
      payment_status: session.payment_status,
      amount_total: session.amount_total,
      currency: String(session.currency || env.STRIPE_CURRENCY).toUpperCase(),
      order,
    },
  });
};

/*---- GET /api/payments/config ----*/
const getConfig = async (req, res) => {
  return res.status(200).json({
    status: 'success',
    provider: 'stripe',
    online: stripeService.configured(),
    publishableKey: env.STRIPE_PUBLISHABLE_KEY || null,
    currency: 'AED',
  });
};

module.exports = {
  createCheckoutSession,
  stripeWebhook,
  sessionStatus,
  getConfig,
};
