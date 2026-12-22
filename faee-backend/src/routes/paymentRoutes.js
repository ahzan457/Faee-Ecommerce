/* ============================================================
   FAEE — Payment Routes (Stripe Checkout in AED)
   POST /api/payments/create-checkout-session  (JWT session)
   GET  /api/payments/session-status           (JWT session)
   GET  /api/payments/config                   (public capability)
   POST /api/payments/webhook is mounted in server.js with a raw body
   parser BEFORE express.json(), because signature verification needs
   the exact bytes Stripe signed.
   Guarded by a strict per-IP limiter: money endpoints attract abuse.
   ============================================================ */

const express = require('express');
const router = express.Router();
const {
  createCheckoutSession,
  sessionStatus,
  getConfig,
} = require('../controllers/paymentController');
const { asyncWrap } = require('../middleware/errorHandler');
const { requireAuth } = require('../middleware/requireAuth');
const { field, validate } = require('../middleware/validation');
const { env } = require('../config/env');
const { rateLimit } = require('../middleware/rateLimit');

const paymentLimiter = rateLimit({
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  max: 30,
  message: 'Too many payment attempts — please try again shortly',
  keyPrefix: 'payments',
});

/* Same bag/customer shape the order checkout validates — the Stripe
   session is priced from exactly the same server-side authority. */
router.post(
  '/create-checkout-session',
  paymentLimiter,
  requireAuth,
  validate(
    field('body', 'items', 'Items').required().isArrayOfUuids(1, 30),
    field('body', 'customer.full_name', 'Full name').required().isString(2, 100),
    field('body', 'customer.email', 'Email').required().isEmail(),
    field('body', 'shipping.phone', 'Phone').required().isString(5, 32),
    field('body', 'shipping.address_line_1', 'Address line 1').required().isString(4, 200),
    field('body', 'shipping.address_line_2', 'Address line 2').optional().isString(0, 200),
    field('body', 'shipping.city', 'City').required().isString(2, 100),
    field('body', 'shipping.country', 'Country').required().isString(2, 100),
    field('body', 'shipping.postal_code', 'Postal code').optional().isString(3, 20),
  ),
  asyncWrap(createCheckoutSession),
);

router.get('/session-status', requireAuth, asyncWrap(sessionStatus));

router.get('/config', asyncWrap(getConfig));

module.exports = router;
