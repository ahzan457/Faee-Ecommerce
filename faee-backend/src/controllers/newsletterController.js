/* ============================================================
   FAEE — Newsletter Controller ("Join the FAEE Circle")
   POST /api/newsletter (alias: /api/newsletter/subscribe)

   Flow for every submission:
     1. Validate Name + Email defensively (route middleware also
        validates field-level messages).
     2. Store the subscriber safely in Supabase `subscribers`
        (idempotent on duplicate email; falls back to email-only
        when migration 0008 `name` column has not been applied).
     3. Dispatch a burgundy/ivory/gold notification email with the
        member's Name + Email to FAEE's main inbox via mailService.
        Email problems never crash the request: the API answers with
        a clear `delivery` / `email.status` (`sent` | `not_configured`
        | `stored_only` | `skipped_duplicate`) and logs setup steps.
     4. Only when BOTH storage and email fail is an error returned,
        so the storefront keeps the submission in its local retry
        queue instead of silently losing it.
   ============================================================ */

const { admin } = require('../config/supabase');
const { ApiError } = require('../middleware/errorHandler');
const {
  resolveMailConfig,
  sendCircleNotification,
  logCircleMailPending,
  maskEmail,
} = require('../services/mailService');

const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,253}\.[^\s@]{2,}$/;
const CONTROL_CHARS_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

function normaliseName(value) {
  return String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
}

function normaliseEmail(value) {
  return String(value == null ? '' : value).trim().toLowerCase();
}

/** True when Supabase rejects the `name` column because migration 0008 is not applied yet. */
function isMissingNameColumn(error) {
  if (!error) return false;
  const code = String(error.code || '');
  const message = String(error.message || '');
  return (code === 'PGRST204' || code === '42703') && /name/i.test(message);
}

function isUniqueViolation(error) {
  return Boolean(error) && (error.code === '23505' || /duplicate key/i.test(String(error.message || '')));
}

async function storeSubscriber(name, email) {
  let { error } = await admin.from('subscribers').insert([{ email, name }]);
  if (error && isMissingNameColumn(error)) {
    /* Live database predates migration 0008 — keep the email stored and
       carry the name in the notification email + server log. */
    console.warn('⌘ FAEE Circle: subscribers.name column is missing — apply supabase/migrations/0008_subscribers_name.sql to persist names.');
    ({ error } = await admin.from('subscribers').insert([{ email }]));
  }
  return error || null;
}

const subscribe = async (req, res) => {
  const body = (req && req.body && typeof req.body === 'object') ? req.body : {};
  const name = normaliseName(body.name !== undefined ? body.name : (body.full_name !== undefined ? body.full_name : body.fullName));
  const email = normaliseEmail(body.email);

  /* Defensive server-side validation (beyond the route middleware). */
  if (!name) {
    throw ApiError.unprocessable('Please enter your name', 'validation_failed');
  }
  if (name.length < 2 || name.length > 100) {
    throw ApiError.unprocessable('Name must be between 2 and 100 characters', 'validation_failed');
  }
  if (CONTROL_CHARS_RE.test(name)) {
    throw ApiError.unprocessable('Name contains characters that are not allowed', 'validation_failed');
  }
  if (!email) {
    throw ApiError.unprocessable('Please enter your email address', 'validation_failed');
  }
  if (email.length > 254 || !EMAIL_RE.test(email)) {
    throw ApiError.unprocessable('Please enter a valid email address', 'validation_failed');
  }

  const mailConfig = resolveMailConfig();
  const submittedAt = new Date().toISOString();

  /* ---- 1 · Store in the FAEE backend (never crashes the request) ---- */
  let storeError = null;
  let duplicate = false;
  try {
    const error = await storeSubscriber(name, email);
    if (error) {
      if (isUniqueViolation(error)) duplicate = true;
      else storeError = error;
    }
  } catch (err) {
    storeError = err;
  }

  /* ---- 2 · Already subscribed: idempotent, no duplicate email ---- */
  if (duplicate) {
    console.log(`⌘ FAEE Circle: ${maskEmail(email)} is already subscribed — no duplicate row or email created.`);
    return res.status(200).json({
      status: 'success',
      message: 'You are already part of the FAEE Circle ✦',
      alreadySubscribed: true,
      subscriber: { name, email },
      stored: true,
      delivery: 'skipped_duplicate',
      email: {
        configured: mailConfig.configured,
        sent: false,
        provider: mailConfig.provider,
        status: 'skipped_duplicate',
        detail: 'This email is already on the FAEE Circle list.',
      },
    });
  }

  /* ---- 3 · Dispatch the notification email to FAEE's main inbox ---- */
  const mail = await sendCircleNotification({ name, email, submittedAt });
  const stored = !storeError;

  if (!stored && !mail.sent) {
    /* Neither the database nor the inbox captured this submission.
       Return the storage error so the client queues it for retry. */
    if (mail.status === 'not_configured') logCircleMailPending(email, mail.status);
    console.error(`⌘ FAEE Circle: submission for ${maskEmail(email)} was NOT stored (${(storeError && (storeError.code || storeError.message)) || 'unknown db error'}) and email status=${mail.status}.`);
    throw storeError;
  }

  if (storeError) {
    console.warn(`⌘ FAEE Circle: database store failed for ${maskEmail(email)} (${storeError.code || storeError.message || storeError}) — captured by ${mail.providerName || 'email'} notification instead.`);
  } else if (mail.sent) {
    console.log(`⌘ FAEE Circle: stored subscriber ${maskEmail(email)} ✓ · email sent via ${mail.providerName} ✓${mail.to ? ` → ${maskEmail(mail.to)}` : ''}`);
  } else {
    console.log(`⌘ FAEE Circle: stored subscriber ${maskEmail(email)} in backend ✓ · email ${mail.status}${mail.providerName ? ` via ${mail.providerName}` : ''}`);
  }
  if (mail.status === 'not_configured') logCircleMailPending(email, mail.reason || 'not configured');

  const delivery = mail.sent ? 'sent' : (mail.status === 'not_configured' ? 'not_configured' : 'stored_only');

  return res.status(201).json({
    status: 'success',
    message: 'Welcome to the FAEE Circle — first looks and private offers await ✦',
    alreadySubscribed: false,
    subscriber: { name, email },
    stored,
    delivery,
    email: mail,
  });
};

module.exports = { subscribe };
