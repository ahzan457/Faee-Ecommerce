/* ============================================================
   FAEE — Input Validation (declarative, dependency-free)
   Composable chains gather every issue in one pass and return
   HTTP 422 with field-level messages.
   Usage:
     router.post('/x',
       validate(field('body', 'email', 'Email').required().isEmail()),
       controller)
   ============================================================ */

const { ApiError } = require('./errorHandler');

function makeChain(source, fieldName, label) {
  const chain = {
    source,                       // 'body' | 'params' | 'query'
    field: fieldName,
    label: label || fieldName,
    isHard: false,
    checks: [],
  };

  chain.run = (scope) => {
    const collected = [];
    /* dotted field names (e.g. 'customer.full_name') resolve as nested
       object paths — flat names behave exactly as before */
    const raw = scope ? String(chain.field).split('.').reduce(
      (object, key) => (object === undefined || object === null ? undefined : object[key]),
      scope,
    ) : undefined;
    const error = (msg) => collected.push(`"${chain.label}": ${msg}`);

    const isBlank =
      raw === undefined || raw === null ||
      (typeof raw === 'string' && raw.trim() === '');


    if (isBlank) {
      if (chain.isHard) collected.push(`"${chain.label}" is required`);
      return collected;
    }

    for (const check of chain.checks) check(raw, error);
    return collected;
  };

  chain.required = () => { chain.isHard = true; return chain; };
  chain.optional = () => { chain.isHard = false; return chain; };

  chain.isString = (min = 1, max = 255) => { chain.checks.push((raw, error) => {
    if (typeof raw !== 'string') { error('must be text'); return; }
    if (raw.trim().length < min) error(`must be at least ${min} characters`);
    if (raw.length > max) error(`must not exceed ${max} characters`);
  }); return chain; };

  chain.isEmail = () => { chain.checks.push((raw, error) => {
    if (typeof raw !== 'string' || !/^[^\s@]{1,64}@[^\s@]{1,253}\.[^\s@]{2,}$/.test(raw.trim())) {
      error('must be a valid email address');
    }
  }); return chain; };

  chain.isPassword = () => { chain.checks.push((raw, error) => {
    if (typeof raw !== 'string') { error('must be text'); return; }
    if (raw.length < 8) error('must be at least 8 characters');
    if (raw.length > 128) error('must not exceed 128 characters');
    if (!/[A-Z]/.test(raw)) error('must include at least one uppercase letter');
    if (!/[a-z]/.test(raw)) error('must include at least one lowercase letter');
    if (!/\d/.test(raw)) error('must include at least one number');
  }); return chain; };

  chain.isUuid = () => { chain.checks.push((raw, error) => {
    if (typeof raw !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw.trim())) {
      error('is not a valid identifier');
    }
  }); return chain; };

  chain.isQuantity = () => { chain.checks.push((raw, error) => {
    const n = typeof raw === 'string' ? Number(raw) : raw;
    if (!Number.isInteger(n) || n < 1 || n > 99) error('must be a whole number between 1 and 99');
  }); return chain; };

  chain.isInEnum = (list) => { chain.checks.push((raw, error) => {
    if (typeof raw !== 'string' || !list.includes(raw.trim().toLowerCase())) {
      error(`must be one of: ${list.join(', ')}`);
    }
  }); return chain; };

  chain.matchesPattern = (regex, hint) => { chain.checks.push((raw, error) => {
    if (typeof raw !== 'string' || !regex.test(raw.trim())) {
      error(hint || 'is not in the expected format');
    }
  }); return chain; };

  chain.isArrayOfUuids = (min = 1, max = 50) => { chain.checks.push((raw, error) => {
    if (!Array.isArray(raw)) { error('must be a list'); return; }
    if (raw.length < min || raw.length > max) error(`must contain between ${min} and ${max} entries`);
    const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    for (const entry of raw) {
      if (typeof entry !== 'object' || entry === null ||
          !uuidPattern.test(String(entry.product_id || ''))) {
        error('every entry must be an object with a valid "product_id"');
        return;
      }
    }
  }); return chain; };

  chain.saneText = (maxLen = 250) => { chain.checks.push((raw, error) => {
    if (typeof raw !== 'string') { error('must be text'); return; }
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(raw)) error('contains characters that are not allowed');
    if (raw.length > maxLen) error(`must not exceed ${maxLen} characters`);
  }); return chain; };

  return chain;
}

/** Build middleware from a list of chains; collects all problems at once. */
function validate(...chains) {
  return (req, res, next) => {
    const fieldErrors = [];
    for (const chain of chains) {
      fieldErrors.push(...chain.run(req[chain.source]));
    }
    if (fieldErrors.length > 0) {
      const err = ApiError.unprocessable('Some fields need attention', 'validation_failed');
      err.errors = fieldErrors;
      return next(err);
    }
    return next();
  };
}

module.exports = { field: makeChain, validate };
