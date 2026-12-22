/* ============================================================
   FAEE — Order Routes
   POST /api/orders/cod              → Cash on Delivery (authed)
   POST /api/orders/checkout         → COD-only legacy alias (authed)
   GET  /api/orders/track/:order_number → public/authed tracking
   GET  /api/orders                  → history (authed)
   GET  /api/orders/:id              → detail (authed, owner)
   Online card payments do NOT pass through here — they are created and
   finalized by /api/payments (Stripe Checkout).
   ============================================================ */

const express = require('express');
const router = express.Router();
const { cod, checkout, getOrders, getOrderById, trackOrder } = require('../controllers/orderController');
const { asyncWrap } = require('../middleware/errorHandler');
const { requireAuth, optionalAuth } = require('../middleware/requireAuth');
const { field, validate } = require('../middleware/validation');

const ORDER_NUMBER = /^FAEE-[0-9]{4}-[A-F0-9]{8}$/;

const COD_FIELDS = [
  field('body', 'items', 'Items').required().isArrayOfUuids(1, 30),
  field('body', 'customer.full_name', 'Full name').required().isString(2, 100),
  field('body', 'customer.email', 'Email').required().isEmail(),
  field('body', 'shipping.phone', 'Phone').required().isString(5, 32),
  field('body', 'shipping.address_line_1', 'Address line 1').required().isString(4, 200),
  field('body', 'shipping.address_line_2', 'Address line 2').optional().isString(0, 200),
  field('body', 'shipping.city', 'City').required().isString(2, 100),
  field('body', 'shipping.country', 'Country').required().isString(2, 100),
  field('body', 'shipping.postal_code', 'Postal code').optional().isString(3, 20),
];

/* Cash on Delivery — the canonical endpoint. */
router.post(
  '/cod',
  requireAuth,
  validate(...COD_FIELDS),
  asyncWrap(cod),
);

/* Backward-compatible alias. 'stripe' is accepted by validation so the
   controller can answer with a precise redirect-to-Stripe error rather
   than a generic schema failure. */
router.post(
  '/checkout',
  requireAuth,
  validate(
    field('body', 'payment_method', 'Payment method').required().isInEnum(['cod', 'stripe']),
    ...COD_FIELDS,
  ),
  asyncWrap(checkout),
);

/* — registered BEFORE /:id so "track" is never eaten by the id route — */
router.get(
  '/track/:order_number',
  optionalAuth,
  validate(
    field('params', 'order_number', 'Order number').required().matchesPattern(ORDER_NUMBER, 'must look like FAEE-MMYY-XXXXXXXX'),
  ),
  asyncWrap(trackOrder),
);

router.get('/', requireAuth, asyncWrap(getOrders));

router.get(
  '/:id',
  requireAuth,
  validate(field('params', 'id', 'Order id').required().isUuid()),
  asyncWrap(getOrderById),
);

module.exports = router;
