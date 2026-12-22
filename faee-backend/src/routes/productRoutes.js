/* ============================================================
   FAEE — Product Routes (public)
   GET /api/products      GET /api/products/:id
   ============================================================ */

const express = require('express');
const router = express.Router();
const { getProducts, getProductById } = require('../controllers/productController');
const { asyncWrap } = require('../middleware/errorHandler');
const { field, validate } = require('../middleware/validation');
const { env } = require('../config/env');
const { rateLimit } = require('../middleware/rateLimit');

const generalLimiter = rateLimit({
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  max: env.RATE_LIMIT_GENERAL_MAX,
  message: 'Too many requests — please slow down',
  keyPrefix: 'general',
});

router.get('/', generalLimiter, asyncWrap(getProducts));

router.get(
  '/:id',
  generalLimiter,
  validate(field('params', 'id', 'Product id').required().isUuid()),
  asyncWrap(getProductById),
);

module.exports = router;
