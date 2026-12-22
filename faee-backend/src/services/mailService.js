/* ============================================================
   FAEE — Circle notification mail service
   Delivers "Join the FAEE Circle" submissions straight to the
   brand's main inbox. Providers are configured purely through
   environment variables (zero hardcoded secrets):

     1 · Resend HTTP API     RESEND_API_KEY + MAIL_FROM
     2 · Google Apps Script / generic webhook   MAIL_WEBHOOK_URL
     3 · SMTP / Gmail        SMTP_HOST + SMTP_USER + SMTP_PASS (+ MAIL_FROM)

   Recipient: FAEE_MAIN_INBOX (fallbacks: CONTACT_EMAIL → MAIL_TO →
   mohamedahzan768@gmail.com when all three are unset).

   Methods never throw: when nothing is configured (or delivery
   fails) the subscription stays safely stored in Supabase and the
   exact status + setup instructions are logged for the operator.
   ============================================================ */

'use strict';

const { env } = require('../config/env');
const { sendSmtpMail } = require('./smtpClient');

const PROVIDER_NAMES = {
  resend: 'Resend',
  smtp: 'SMTP',
  webhook: 'Webhook',
};

/** Default FAEE main inbox used when FAEE_MAIN_INBOX / CONTACT_EMAIL / MAIL_TO are unset. */
const DEFAULT_FAEE_MAIN_INBOX = 'mohamedahzan768@gmail.com';

let setupInstructionsLogged = false;

const isLoopback = (host) => /^(localhost|127\.0\.0\.1|\[?::1\]?)$/i.test(String(host || '').trim());

function maskEmail(address) {
  const raw = String(address || '').trim();
  const at = raw.indexOf('@');
  if (at <= 0) return '***';
  const local = raw.slice(0, at);
  const domain = raw.slice(at + 1);
  return `${local.slice(0, 1)}***@${domain}`;
}

function maskInboxList(list) {
  return (Array.isArray(list) ? list : String(list || '').split(','))
    .map((v) => maskEmail(v))
    .filter(Boolean)
    .join(', ');
}

/** Pure resolution of provider + inbox + sender from environment variables. */
function resolveMailConfig() {
  const requested = String(env.MAIL_PROVIDER || 'auto').toLowerCase();
  const inboxes = String(env.FAEE_MAIN_INBOX || DEFAULT_FAEE_MAIN_INBOX)
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);
  const hasInbox = inboxes.length > 0;

  const available = {
    resend: Boolean(env.RESEND_API_KEY),
    webhook: Boolean(env.MAIL_WEBHOOK_URL),
    smtp: Boolean(env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS)
      || Boolean(env.SMTP_HOST && isLoopback(env.SMTP_HOST) && env.SMTP_ALLOW_INSECURE),
  };

  let provider = null;
  let reason = null;

  if (requested === 'none' || requested === 'off' || requested === 'disabled') {
    reason = 'email delivery disabled via MAIL_PROVIDER=' + requested;
  } else if (requested === 'resend') {
    if (available.resend) provider = 'resend';
    else reason = 'MAIL_PROVIDER=resend but RESEND_API_KEY is not set';
  } else if (['webhook', 'apps_script', 'appsscript', 'gas'].includes(requested)) {
    if (available.webhook) provider = 'webhook';
    else reason = `MAIL_PROVIDER=${requested} but MAIL_WEBHOOK_URL is not set`;
  } else if (['smtp', 'gmail'].includes(requested)) {
    if (available.smtp) provider = 'smtp';
    else reason = 'MAIL_PROVIDER=smtp but SMTP_HOST / SMTP_USER / SMTP_PASS are not all set';
  } else {
    /* auto (also unknown values): Resend → Webhook/Apps Script → SMTP */
    if (available.resend) provider = 'resend';
    else if (available.webhook) provider = 'webhook';
    else if (available.smtp) provider = 'smtp';
    else reason = 'none of RESEND_API_KEY, MAIL_WEBHOOK_URL or SMTP_HOST+SMTP_USER+SMTP_PASS is set';
  }

  if (provider && provider !== 'webhook' && !hasInbox) {
    reason = 'No recipient inbox could be resolved (FAEE_MAIN_INBOX / CONTACT_EMAIL / MAIL_TO / default all empty)';
    provider = null;
  }

  const from = env.MAIL_FROM
    || (provider === 'resend'
      ? 'FAEE Circle <onboarding@resend.dev>'
      : (provider === 'smtp' && env.SMTP_USER)
        ? env.SMTP_USER
        : 'FAEE Circle <no-reply@faee.local>');

  return {
    requested,
    provider,
    providerName: provider ? PROVIDER_NAMES[provider] : null,
    configured: Boolean(provider),
    inboxes,
    inboxListString: inboxes.join(', '),
    hasInbox,
    from,
    reason,
    available,
  };
}

/** Public-safe status for /api/health (no raw addresses or secrets). */
function describeMailConfig() {
  const config = resolveMailConfig();
  return {
    configured: config.configured,
    provider: config.providerName,
    inboxConfigured: config.hasInbox,
    inboxMasked: config.hasInbox ? maskInboxList(config.inboxes) : null,
    reason: config.configured ? null : config.reason,
  };
}

function mailSetupInstructions() {
  return [
    '┌──────────────────────────────────────────────────────────────────────',
    '│ FAEE Circle email delivery is not configured yet.',
    '│ Subscriptions are still stored in Supabase, but no email is sent.',
    '│',
    '│ Open faee-backend/.env and choose ONE provider, then restart the API:',
    '│',
    '│  [1] Resend (recommended — https://resend.com → API Keys)',
    '│      FAEE_MAIN_INBOX=mohamedahzan768@gmail.com   (default if omitted)',
    '│      RESEND_API_KEY=re_xxxxxxxxxxxxxxxxxxxxxxxx',
    '│      MAIL_FROM=FAEE Circle <circle@your-verified-domain.com>',
    '│',
    '│  [2] Gmail / Google Workspace SMTP (needs a 16-char App Password)',
    '│      FAEE_MAIN_INBOX=mohamedahzan768@gmail.com   (default if omitted)',
    '│      SMTP_HOST=smtp.gmail.com',
    '│      SMTP_PORT=587',
    '│      SMTP_SECURE=false',
    '│      SMTP_USER=mohamedahzan768@gmail.com',
    '│      SMTP_PASS=xxxxxxxxxxxxxxxx   (Google App Password, not login password)',
    '│      MAIL_FROM=FAEE Circle <mohamedahzan768@gmail.com>',
    '│',
    '│  [3] Google Apps Script / Webhook relay (no SMTP password needed)',
    '│      FAEE_MAIN_INBOX=mohamedahzan768@gmail.com   (default if omitted)',
    '│      MAIL_WEBHOOK_URL=https://script.google.com/macros/s/XXXX/exec',
    '│      MAIL_WEBHOOK_SECRET=optional_shared_secret',
    '│',
    '│ Optional: MAIL_PROVIDER=auto|resend|smtp|webhook|none (default: auto)',
    '│ Recipient fallbacks: FAEE_MAIN_INBOX → CONTACT_EMAIL → MAIL_TO →',
    '│   mohamedahzan768@gmail.com',
    '│ Verify with:  curl http://localhost:3001/api/health  → circleMail',
    '└──────────────────────────────────────────────────────────────────────',
  ].join('\n');
}

/** Logs the full setup guide once per server process. */
function logMailSetupInstructionsOnce(reason) {
  if (setupInstructionsLogged) return;
  setupInstructionsLogged = true;
  if (reason) console.warn(`⌘ Circle mail: ${reason}`);
  console.warn(mailSetupInstructions());
}

/** Short single-line reminder emitted for every stored-only submission. */
function logCircleMailPending(email, reason) {
  console.warn(
    `⌘ Circle mail NOT sent for ${maskEmail(email)}`
    + `${reason ? ` (${reason})` : ''} — stored in Supabase only. `
    + `Set RESEND_API_KEY (or SMTP_HOST/SMTP_USER/SMTP_PASS / MAIL_WEBHOOK_URL) in faee-backend/.env; `
    + `recipient defaults to ${DEFAULT_FAEE_MAIN_INBOX}. Restart the API to apply.`,
  );
}

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function oneLine(value, max = 120) {
  return String(value == null ? '' : value).replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

/** Builds the branded notification email (burgundy · ivory · gold). */
function buildCircleNotification({ name, email, submittedAt = new Date() }) {
  const safeName = oneLine(name, 100) || 'Circle Member';
  const safeEmail = oneLine(email, 254);
  const date = submittedAt instanceof Date ? submittedAt : new Date(submittedAt);
  const joinedIso = Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString();
  const joinedLabel = `${joinedIso.slice(0, 10)} ${joinedIso.slice(11, 16)} UTC`;

  const subject = `✦ New FAEE Circle member — ${safeName}`;

  const text = [
    'FAEE — Join the FAEE Circle',
    '────────────────────────────',
    `New Circle member: ${safeName}`,
    `Email: ${safeEmail}`,
    `Joined: ${joinedLabel}`,
    'Source: Storefront footer — Join the FAEE Circle',
    '',
    'Reply directly to this email to welcome the new member.',
  ].join('\n');

  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(subject)}</title>
  </head>
  <body style="margin:0;padding:0;background-color:#2B070B;font-family:Georgia,'Times New Roman',serif;color:#2B070B;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#2B070B;padding:32px 12px;">
      <tr>
        <td align="center">
          <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;width:100%;background-color:#F0E5D8;border:1px solid #D4AF37;border-radius:16px;overflow:hidden;">
            <tr>
              <td style="padding:34px 36px 22px 36px;text-align:center;border-bottom:1px solid rgba(212,175,55,0.45);">
                <div style="font-size:12px;letter-spacing:5px;color:#D4AF37;text-transform:uppercase;">FAEE · Dubai</div>
                <div style="margin-top:14px;font-size:28px;letter-spacing:3px;font-weight:bold;color:#2B070B;">Join the <span style="color:#D4AF37;">FAEE</span> Circle</div>
                <div style="margin-top:8px;font-size:13px;letter-spacing:2px;color:rgba(43,7,11,0.65);text-transform:uppercase;">New member notification</div>
              </td>
            </tr>
            <tr>
              <td style="padding:28px 36px 8px 36px;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#FFFFFF;border:1px solid rgba(43,7,11,0.14);border-radius:14px;">
                  <tr>
                    <td style="padding:22px 24px 8px 24px;font-size:11px;letter-spacing:2px;color:#D4AF37;text-transform:uppercase;">Name</td>
                  </tr>
                  <tr>
                    <td style="padding:0 24px 18px 24px;font-size:20px;color:#2B070B;">${escapeHtml(safeName)}</td>
                  </tr>
                  <tr>
                    <td style="padding:0 24px 8px 24px;border-top:1px solid rgba(43,7,11,0.08);font-size:11px;letter-spacing:2px;color:#D4AF37;text-transform:uppercase;">Email</td>
                  </tr>
                  <tr>
                    <td style="padding:0 24px 18px 24px;font-size:18px;color:#2B070B;">
                      <a href="mailto:${escapeHtml(safeEmail)}" style="color:#2B070B;text-decoration:underline;">${escapeHtml(safeEmail)}</a>
                    </td>
                  </tr>
                  <tr>
                    <td style="padding:0 24px 8px 24px;border-top:1px solid rgba(43,7,11,0.08);font-size:11px;letter-spacing:2px;color:#D4AF37;text-transform:uppercase;">Joined</td>
                  </tr>
                  <tr>
                    <td style="padding:0 24px 22px 24px;font-size:15px;color:rgba(43,7,11,0.8);">${escapeHtml(joinedLabel)}</td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding:16px 36px 30px 36px;text-align:center;font-size:13px;line-height:1.7;color:rgba(43,7,11,0.7);">
                Source: storefront footer — <strong style="color:#2B070B;">Join the FAEE Circle</strong>.<br />
                Reply to this email to welcome the new member directly.
              </td>
            </tr>
            <tr>
              <td style="padding:16px 36px;background-color:#2B070B;text-align:center;font-size:11px;letter-spacing:3px;color:#D4AF37;text-transform:uppercase;">
                Crafted in the name of style
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  return { subject, text, html, replyTo: safeEmail };
}

async function fetchWithTimeout(url, options, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function sendViaResend(config, content) {
  const response = await fetchWithTimeout(env.RESEND_API_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      from: config.from,
      to: config.inboxes,
      reply_to: content.replyTo,
      subject: content.subject,
      text: content.text,
      html: content.html,
    }),
  }, env.MAIL_HTTP_TIMEOUT_MS);
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const detail = (payload && (payload.message || payload.error)) || `HTTP ${response.status}`;
    throw new Error(`Resend API ${response.status}: ${detail}`);
  }
  return { id: (payload && payload.id) || null };
}

async function sendViaWebhook(config, content, subscriber) {
  const sub = subscriber && typeof subscriber === 'object' ? subscriber : {};
  const body = {
    event: 'faee.circle.subscribed',
    name: sub.name == null ? '' : String(sub.name),
    email: sub.email == null ? '' : String(sub.email),
    to: config.inboxListString,
    from: config.from,
    replyTo: content.replyTo,
    subject: content.subject,
    text: content.text,
    html: content.html,
    secret: env.MAIL_WEBHOOK_SECRET || '',
    submittedAt: sub.submittedAt,
  };

  const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
  if (env.MAIL_WEBHOOK_SECRET) headers['X-FAEE-Webhook-Secret'] = env.MAIL_WEBHOOK_SECRET;

  const response = await fetchWithTimeout(env.MAIL_WEBHOOK_URL, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    redirect: 'follow',
  }, env.MAIL_HTTP_TIMEOUT_MS);
  const raw = await response.text().catch(() => '');
  if (!response.ok) {
    throw new Error(`Webhook responded HTTP ${response.status}${raw ? `: ${raw.slice(0, 160)}` : ''}`);
  }
  /* Apps Script ContentService always answers HTTP 200 — honour an explicit
     `{ ok: false }` JSON rejection so a misconfigured secret is not reported
     as a successful delivery. Non-JSON 2xx responses are treated as success. */
  if (raw) {
    let payload = null;
    try { payload = JSON.parse(raw); } catch { /* generic 2xx webhook body */ }
    if (payload && typeof payload === 'object' && payload.ok === false) {
      throw new Error(`Webhook rejected request: ${payload.error || payload.message || 'ok=false'}`);
    }
    if (payload && typeof payload === 'object' && payload.id) return { id: payload.id };
  }
  return { id: null };
}

async function sendViaSmtp(config, content) {
  return sendSmtpMail({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_SECURE,
    user: env.SMTP_USER,
    pass: env.SMTP_PASS,
    allowInsecure: env.SMTP_ALLOW_INSECURE,
    timeoutMs: env.SMTP_CONNECTION_TIMEOUT_MS,
    authMethod: env.SMTP_AUTH_METHOD,
    from: config.from,
    to: config.inboxes,
    replyTo: content.replyTo,
    subject: content.subject,
    text: content.text,
    html: content.html,
  });
}

/**
 * Sends the new-member notification to the main inbox.
 * NEVER throws — returns a safe status object for the API response.
 *
 * { configured, sent, provider, status: 'sent'|'not_configured'|'failed', detail?, id? }
 */
async function sendCircleNotification({ name, email, submittedAt } = {}) {
  const config = resolveMailConfig();

  if (!config.configured) {
    logMailSetupInstructionsOnce(config.reason);
    return {
      configured: false,
      sent: false,
      provider: null,
      status: 'not_configured',
      detail: 'Subscription stored in the FAEE backend; notification email is not configured yet.',
      setup: 'Set FAEE_MAIN_INBOX and one provider (RESEND_API_KEY + MAIL_FROM, SMTP_HOST/SMTP_USER/SMTP_PASS + MAIL_FROM, or MAIL_WEBHOOK_URL) in faee-backend/.env, then restart the API.',
    };
  }

  const content = buildCircleNotification({ name, email, submittedAt });
  const inboxLabel = config.hasInbox ? maskInboxList(config.inboxes) : 'webhook recipient';

  try {
    let result;
    if (config.provider === 'resend') {
      result = await sendViaResend(config, content);
    } else if (config.provider === 'webhook') {
      result = await sendViaWebhook(config, content, { name, email, submittedAt });
    } else {
      result = await sendViaSmtp(config, content);
    }

    console.log(`⌘ Circle mail sent via ${config.providerName} → ${inboxLabel}${result && result.id ? ` (id ${result.id})` : ''} ✓`);
    return {
      configured: true,
      sent: true,
      provider: config.provider,
      providerName: config.providerName,
      status: 'sent',
      to: inboxLabel,
      ...(result && result.id ? { id: result.id } : {}),
    };
  } catch (err) {
    const message = String((err && err.message) || err || 'unknown error');
    console.error(`⌘ Circle mail FAILED via ${config.providerName}: ${message}`);
    if (config.provider === 'smtp') {
      console.error('  Check SMTP_HOST / SMTP_PORT / SMTP_SECURE / SMTP_USER / SMTP_PASS (Gmail requires a 16-character App Password) and MAIL_FROM in faee-backend/.env.');
    } else if (config.provider === 'resend') {
      console.error('  Check RESEND_API_KEY, MAIL_FROM (verified domain or onboarding@resend.dev) and FAEE_MAIN_INBOX in faee-backend/.env.');
    } else {
      console.error('  Check MAIL_WEBHOOK_URL / MAIL_WEBHOOK_SECRET and that the Apps Script web app is deployed with access "Anyone".');
    }
    return {
      configured: true,
      sent: false,
      provider: config.provider,
      providerName: config.providerName,
      status: 'failed',
      to: inboxLabel,
      detail: 'Subscription stored in the FAEE backend, but the notification email could not be delivered. The failure has been logged for follow-up.',
    };
  }
}

module.exports = {
  resolveMailConfig,
  describeMailConfig,
  sendCircleNotification,
  logMailSetupInstructionsOnce,
  logCircleMailPending,
  mailSetupInstructions,
  buildCircleNotification,
  maskEmail,
};
