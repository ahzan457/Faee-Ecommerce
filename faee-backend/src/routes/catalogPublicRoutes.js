/* ============================================================
   FAEE — Public Catalog Routes (mounted at /api/catalog)
   GET /api/catalog   → live active storefront catalog (no-store)
   ============================================================ */

const express = require('express');
const router = express.Router();
const { getPublicCatalog } = require('../controllers/catalogPublicController');
const { asyncWrap } = require('../middleware/errorHandler');
const { env } = require('../config/env');
const { rateLimit } = require('../middleware/rateLimit');

const catalogPublicLimiter = rateLimit({
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  max: env.RATE_LIMIT_GENERAL_MAX,
  message: 'Too many catalog requests — please slow down',
  keyPrefix: 'catalog_public',
});

router.get('/', catalogPublicLimiter, asyncWrap(getPublicCatalog));

module.exports = router;
