/* ============================================================
   FAEE — Rate Limiting (in-memory sliding window)
   Per-IP, dependency-free. Suitable for this single-node API;
   note: for horizontal scaling swap the Map for Redis.
   Standard-RateLimit headers are emitted for every guarded route.
   ============================================================ */

const { ApiError } = require('./errorHandler');

/* Sweep expired windows so memory cannot grow unbounded */
const REGISTRY = new Map();
const SWEEPER = setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of REGISTRY) {
    if (entry.resetAt <= now) REGISTRY.delete(key);
  }
}, 60 * 1000);
SWEEPER.unref(); // must not keep the process alive on shutdown

function rateLimit({ windowMs, max, message, keyPrefix, skipSuccessfulRequests = false }) {
  return function guard(req, res, next) {
    const now = Date.now();
    const identity = req.ip || req.socket.remoteAddress || 'unknown';
    const key = `${keyPrefix}:${identity}`;

    let entry = REGISTRY.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      REGISTRY.set(key, entry);
    }

    const remaining = Math.max(0, max - entry.count - 1);
    res.setHeader('RateLimit-Limit', max);
    res.setHeader('RateLimit-Remaining', remaining);
    res.setHeader('RateLimit-Reset', Math.ceil((entry.resetAt - now) / 1000));

    entry.count += 1;

    /* Sign-in / register guards count only failed attempts so legitimate
       users are never locked out by successful sessions, while brute-force
       guessing still trips the limiter after `max` failures. */
    if (skipSuccessfulRequests) {
      res.on('finish', () => {
        if (res.statusCode < 400) entry.count = Math.max(0, entry.count - 1);
      });
    }

    if (entry.count > max) {
      return next(ApiError.tooManyRequests(message));
    }
    return next();
  };
}

module.exports = { rateLimit };
