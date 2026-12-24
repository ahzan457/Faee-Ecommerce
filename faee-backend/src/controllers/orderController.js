/* ============================================================
   FAEE — Order Controller
   POST /api/orders/cod                    → Cash on Delivery (instant)
   POST /api/orders/checkout               → COD-only legacy alias
   GET  /api/orders                        → order history (owner only)
   GET  /api/orders/:id                    → single order detail (owner only)
   GET  /api/orders/track/:order_number    → live tracking (public / authed)

   Checkout security invariants:
   · The total the client sends is never read — money is computed by
     create_cod_order() inside Postgres from locked, authoritative
     public.products rows.
   · Online card payments never pass through this controller. They are
     created and finalized by the Stripe payment controller only, after
     the gateway confirms the exact AED amount.
   ============================================================ */

const { admin } = require('../config/supabase');
const { ApiError } = require('../middleware/errorHandler');

/* Postgres-side business exceptions → clean HTTP responses */
function mapOrderError(err) {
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
  if (msg.includes('order_number_generation_failed')) {
    return new ApiError(503, 'Orders are temporarily unavailable — please retry', 'order_number_failed');
  }
  return null; // fall through to generic mapping
}

/* normalized, tightly-typed RPC payload assembled from validated input.
   Defensive: malformed bodies can never throw a TypeError before the
   controller's own validation/response layer. */
function buildCheckoutPayload(req) {
  const body = (req && req.body && typeof req.body === 'object') ? req.body : {};
  const rawItems = Array.isArray(body.items) ? body.items : [];
  const items = rawItems
    .filter((it) => it && typeof it === 'object')
    .map((it) => ({
      product_id: String(it.product_id || '').trim().toLowerCase(),
      quantity: Number(it.quantity ?? it.qty) || 0,
      size: it.size ? String(it.size).trim().slice(0, 60) || null : null,
    }));

  const customer = (body.customer && typeof body.customer === 'object') ? body.customer : {};
  const rawShipping = (body.shipping && typeof body.shipping === 'object') ? body.shipping : {};

  const fullName = String(customer.full_name || '').trim().slice(0, 100);
  const email = String(customer.email || '').trim().toLowerCase();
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

  return { items, customer: { full_name: fullName, email }, shipping };
}

async function runOrderRpc(rpcName, payload) {
  const { data, error } = await admin.rpc(rpcName, payload);
  if (error) {
    const mapped = mapOrderError(error);
    if (mapped) throw mapped;
    throw error;
  }
  return data;
}

/*---- Cash on Delivery — the only order type this controller writes ----*/
async function placeCodOrder(req) {
  if (!req || !req.user || !req.user.id) {
    throw ApiError.unauthorized('Authentication required - please sign in again');
  }

  const { items, customer, shipping } = buildCheckoutPayload(req);

  const order = await runOrderRpc('create_cod_order', {
    p_user_id: req.user.id,
    p_items: items,
    p_customer: customer,
    p_shipping: shipping,
  });

  if (!order || typeof order !== 'object' || !order.order_id) {
    throw new ApiError(502, 'Your order could not be confirmed - please retry', 'order_confirmation_failed');
  }

  return order;
}

const cod = async (req, res) => {
  const order = await placeCodOrder(req);
  return res.status(201).json({
    status: 'success',
    message: 'Your FAEE order has been placed — pay on delivery',
    order,
  });
};

/* Legacy alias: /api/orders/checkout, COD only. Online payments must use
   POST /api/payments/create-checkout-session instead. */
const checkout = async (req, res) => {
  const body = (req && req.body && typeof req.body === 'object') ? req.body : {};
  const paymentMethod = String(body.payment_method || 'COD').trim().toUpperCase();
  if (paymentMethod !== 'COD') {
    throw ApiError.unprocessable(
      'Online card payments use POST /api/payments/create-checkout-session — this endpoint places Cash on Delivery orders only',
      'online_payment_required',
    );
  }

  const order = await placeCodOrder(req);
  return res.status(201).json({
    status: 'success',
    message: 'Your FAEE order has been placed — pay on delivery',
    order,
  });
};

/*---- Fulfilment pipeline shared with the Admin Dashboard ----
   confirmed → processing → shipped → out_for_delivery → delivered
   (cancelled overrides at any point). */
const FULFILMENT_STAGES = ['confirmed', 'processing', 'shipped', 'out_for_delivery', 'delivered'];
const STAGE_MESSAGES = {
  confirmed: 'Your order is confirmed and queued for packing',
  processing: 'Your order is being prepared',
  shipped: 'Your order is on its way',
  out_for_delivery: 'Your order is out for delivery today',
  delivered: 'Delivered — thank you for choosing FAEE',
  cancelled: 'This order has been cancelled',
};

function buildTimeline(order) {
  const status = String(order.order_status || 'processing').toLowerCase();
  if (status === 'cancelled') {
    return [
      ...FULFILMENT_STAGES.map((stage) => ({ stage, at: null, current: false })),
      { stage: 'cancelled', at: order.updated_at || order.placed_at || null, current: true },
    ];
  }
  const idx = Math.max(0, FULFILMENT_STAGES.indexOf(status));
  return FULFILMENT_STAGES.map((stage, i) => ({
    stage,
    at: i < idx ? (order.placed_at || null) : i === idx ? (order.updated_at || order.placed_at || null) : null,
    current: i === idx,
  }));
}

/*---- GET /api/orders/track/:order_number (public, enriched when authed) ----*/
const TRACKING_SELECT = `
  id, order_number, payment_method, payment_status, order_status,
  subtotal, shipping_fee, total_amount, currency,
  placed_at, updated_at, user_id,
  items: order_items (
    id, product_id, product_name, image_url, unit_price, quantity, line_total, size
  )
`;

const trackOrder = async (req, res) => {
  const orderNumber = String((req.params && req.params.order_number) || '').trim().toUpperCase();

  const { data: order, error } = await admin
    .from('orders')
    .select(TRACKING_SELECT)
    .eq('order_number', orderNumber)
    .maybeSingle();

  if (error) throw error;
  if (!order) throw ApiError.notFound('No FAEE order matches this number', 'order_missing');

  const items = Array.isArray(order.items) ? order.items.filter(Boolean) : [];
  const isOwner = Boolean(req.user && req.user.id === order.user_id);
  const isAdmin = Boolean(req.user && req.user.role === 'admin');

  /* Anonymous (or foreign) callers get the PUBLIC tracking view only:
     fulfilment state and no personal data. Owners (or an admin) get
     the same view the authenticated endpoints return. */
  const base = {
    order_number: order.order_number,
    order_status: order.order_status,
    payment_method: order.payment_method,
    payment_state: order.payment_status === 'pending' && order.payment_method === 'COD'
      ? 'collect_on_delivery'
      : order.payment_status,
    currency: order.currency,
    placed_at: order.placed_at,
  };

  const statusKey = String(order.order_status || 'processing').toLowerCase();
  const publicMessage = STAGE_MESSAGES[statusKey]
    || 'Your order is being prepared';
  const live = buildTimeline(order);

  if (isOwner || isAdmin) {
    return res.status(200).json({
      status: 'success',
      visibility: 'authenticated',
      data: {
        ...base,
        id: order.id,
        subtotal: order.subtotal,
        shipping_fee: order.shipping_fee,
        total_amount: order.total_amount,
        payment_status: order.payment_status,
        items,
        message: publicMessage,
        timeline: live,
      },
    });
  }

  return res.status(200).json({
    status: 'success',
    visibility: 'public',
    data: {
      ...base,
      timeline: live,
      message: publicMessage,
    },
  });
};

/*---- GET /api/orders — history ----*/
const ORDER_SUMMARY_SELECT = `
  id, order_number, payment_method, payment_status, order_status,
  subtotal, shipping_fee, total_amount, currency,
  customer_name, customer_email, shipping_address, placed_at, updated_at,
  items: order_items (
    id, product_id, product_name, image_url, unit_price, quantity, line_total, size
  )
`;

const getOrders = async (req, res) => {
  const { data, error } = await admin
    .from('orders')
    .select(ORDER_SUMMARY_SELECT)
    .eq('user_id', req.user.id)     // RLS-equivalent owner scoping, enforced in code
    .order('placed_at', { ascending: false });

  if (error) throw error;

  const rows = (Array.isArray(data) ? data : [])
    .filter((row) => row && typeof row === 'object')
    .map((row) => ({ ...row, items: Array.isArray(row.items) ? row.items.filter(Boolean) : [] }));

  return res.status(200).json({ status: 'success', data: rows });
};

/*---- GET /api/orders/:id — single order (owner only) ----*/
const getOrderById = async (req, res) => {
  const { data, error } = await admin
    .from('orders')
    .select(ORDER_SUMMARY_SELECT)
    .eq('id', req.params.id)
    .eq('user_id', req.user.id)     // ownership check — id alone is not an authority
    .maybeSingle();

  if (error) throw error;
  if (!data) throw ApiError.notFound('Order not found', 'order_missing');

  return res.status(200).json({
    status: 'success',
    data: { ...data, items: Array.isArray(data.items) ? data.items.filter(Boolean) : [] },
  });
};

module.exports = { cod, checkout, getOrders, getOrderById, trackOrder, FULFILMENT_STAGES, STAGE_MESSAGES };
