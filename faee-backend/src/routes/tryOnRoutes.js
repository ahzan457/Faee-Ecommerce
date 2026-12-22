/* ============================================================
   FAEE — Try-On Routes (public)
   POST /api/try-on   virtual try-on (base64 data URI or URL inputs)
   GET  /api/try-on   public configuration status
   ============================================================ */

const express = require('express');
const router = express.Router();
const { tryOn, tryOnStatus } = require('../controllers/tryOnController');
const { asyncWrap } = require('../middleware/errorHandler');
const { env } = require('../config/env');
const { rateLimit } = require('../middleware/rateLimit');

/* Generative endpoint — tighter per-IP limit than the general one. */
const tryOnLimiter = rateLimit({
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  max: 20,
  message: 'Too many try-on requests — please slow down',
  keyPrefix: 'tryon',
});

router.use(express.json({ limit: '24mb' })); /* base64 photo payloads */

router.post('/', tryOnLimiter, asyncWrap(tryOn));
router.get('/', asyncWrap(tryOnStatus));

module.exports = router;
