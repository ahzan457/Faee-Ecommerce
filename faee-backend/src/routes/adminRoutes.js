/* ============================================================
   FAEE — Admin Dashboard Routes  (mounted at /api/admin)
   POST  /api/admin/login               → env-verified admin sign-in
   GET   /api/admin/me                  → current admin
   GET   /api/admin/overview            → KPIs + monthly analytics + insights
   GET   /api/admin/orders              → live orders + items (archived=1 → storage)
   GET   /api/admin/archive             → archived Monthly Storage orders
   GET   /api/admin/orders/:id          → single order
   PATCH /api/admin/orders/:id/status   → persist fulfilment stage
   PATCH /api/admin/orders/:id/archive  → move to History / restore (never deletes)
   DELETE /api/admin/orders/:id         → permanent delete (History only)
   PATCH /api/admin/orders/:id/eta      → editable Shipping ETA (1–60 days)
   GET   /api/admin/customers           → identity/contact only

   Sign-in is env-verified (ADMIN_EMAIL + ADMIN_PASSWORD or bcrypt
   ADMIN_PASSWORD_HASH) and guarded by a failed-attempt limiter
   (RATE_LIMIT_AUTH_MAX per IP per window, successful logins do not
   count). Every other endpoint requires a valid HS256 admin session:
   requireAuth verifies the token + live profiles.token_version, then
   requireRole('admin') rejects customer tokens with 403.
   ============================================================ */

const express = require('express');
const router = express.Router();
const { requireAuth, requireRole } = require('../middleware/requireAuth');
const { validate, field } = require('../middleware/validation');
const { asyncWrap } = require('../middleware/errorHandler');
const { rateLimit } = require('../middleware/rateLimit');
const { env } = require('../config/env');
const {
  ORDER_STATUSES,
  login,
  me,
  getOverview,
  getOrders,
  getArchive,
  getOrderById,
  updateOrderStatus,
  archiveOrder,
  deleteOrder,
  updateShippingEta,
  getCustomers,
} = require('../controllers/adminController');

/* Failed admin sign-ins are throttled; valid logins do not count. */
const adminLoginLimiter = rateLimit({
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  max: env.RATE_LIMIT_AUTH_MAX,
  message: 'Too many admin sign-in attempts — please wait a few minutes and try again',
  keyPrefix: 'admin_auth',
  skipSuccessfulRequests: true,
});

router.post('/login', adminLoginLimiter, asyncWrap(login));

/* Everything below is admin-only. */
router.use(requireAuth, requireRole('admin'));

router.get('/me', asyncWrap(me));
router.get('/overview', asyncWrap(getOverview));
router.get('/orders', asyncWrap(getOrders));
router.get('/archive', asyncWrap(getArchive));

router.patch(
  '/orders/:id/status',
  validate(
    field('params', 'id', 'Order id').required().isUuid(),
    field('body', 'status', 'Status').required().isInEnum(ORDER_STATUSES),
  ),
  asyncWrap(updateOrderStatus),
);

/* History / restore never deletes; permanent DELETE is gated to orders
   already in History (archived_at set) to enforce the two-step flow. */
router.patch(
  '/orders/:id/archive',
  validate(field('params', 'id', 'Order id').required().isUuid()),
  asyncWrap(archiveOrder),
);

router.delete(
  '/orders/:id',
  validate(field('params', 'id', 'Order id').required().isUuid()),
  asyncWrap(deleteOrder),
);

router.patch(
  '/orders/:id/eta',
  validate(field('params', 'id', 'Order id').required().isUuid()),
  asyncWrap(updateShippingEta),
);

router.get(
  '/orders/:id',
  validate(field('params', 'id', 'Order id').required().isUuid()),
  asyncWrap(getOrderById),
);

router.get('/customers', asyncWrap(getCustomers));

module.exports = router;
