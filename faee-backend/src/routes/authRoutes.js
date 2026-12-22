/* ============================================================
   FAEE — Auth Routes
   POST /api/auth/register   POST /api/auth/login
   GET  /api/auth/me         POST /api/auth/logout
   Register + login are guarded by an auth-specific limiter
   (RATE_LIMIT_AUTH_MAX failures per IP per window). Only failed
   attempts count, so valid sign-ins are never locked out while
   password guessing is throttled. Auth never triggers any
   email/notification.
   ============================================================ */

const express = require('express');
const router = express.Router();
const { register, login, me, logout } = require('../controllers/authController');
const { requireAuth } = require('../middleware/requireAuth');
const { asyncWrap } = require('../middleware/errorHandler');
const { field, validate } = require('../middleware/validation');
const { rateLimit } = require('../middleware/rateLimit');
const { env } = require('../config/env');

const authLimiter = rateLimit({
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  max: env.RATE_LIMIT_AUTH_MAX,
  message: 'Too many sign-in attempts — please wait a few minutes and try again',
  keyPrefix: 'auth',
  skipSuccessfulRequests: true,
});

router.post(
  '/register',
  authLimiter,
  validate(
    field('body', 'email', 'Email').required().isEmail(),
    field('body', 'password', 'Password').required().isPassword(),
    field('body', 'full_name', 'Full name').optional().isString(2, 100).saneText(100),
  ),
  asyncWrap(register),
);

router.post(
  '/login',
  authLimiter,
  validate(
    field('body', 'email', 'Email').required().isEmail(),
    field('body', 'password', 'Password').required().isString(1, 128),
  ),
  asyncWrap(login),
);

router.get('/me', requireAuth, asyncWrap(me));
router.post('/logout', requireAuth, asyncWrap(logout));

module.exports = router;
