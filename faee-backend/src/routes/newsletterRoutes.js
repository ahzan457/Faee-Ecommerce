/* ============================================================
   FAEE — Newsletter Routes ("Join the FAEE Circle", public, limited)
   POST /api/newsletter            → canonical endpoint
   POST /api/newsletter/subscribe  → legacy alias (identical behaviour)
   ============================================================ */

const express = require('express');
const router = express.Router();
const { subscribe } = require('../controllers/newsletterController');
const { asyncWrap } = require('../middleware/errorHandler');
const { field, validate } = require('../middleware/validation');
const { rateLimit } = require('../middleware/rateLimit');

const newsletterLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 5,
  message: 'Too many subscription attempts — please try again later',
  keyPrefix: 'newsletter',
});

const circleValidation = validate(
  field('body', 'name', 'Your Name').required().isString(2, 100).saneText(100),
  field('body', 'email', 'Your Email address').required().isString(6, 254).isEmail().saneText(254),
);

router.post('/', newsletterLimiter, circleValidation, asyncWrap(subscribe));
router.post('/subscribe', newsletterLimiter, circleValidation, asyncWrap(subscribe));

module.exports = router;
