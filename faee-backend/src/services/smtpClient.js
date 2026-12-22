/* ============================================================
   FAEE — Dependency-free SMTP client
   Sends a multipart (text + HTML) transactional email through a
   standard SMTP relay (Gmail, Resend SMTP, SendGrid, Mailgun,
   local test relays…). Supports:
     · implicit TLS (SMTP_SECURE=true, usually port 465)
     · STARTTLS upgrade on 587/25 (required for non-loopback hosts
       unless SMTP_ALLOW_INSECURE=true is explicitly set)
     · AUTH PLAIN / AUTH LOGIN
     · multiple recipients and Reply-To
   Built on Node's net/tls/crypto only — no extra npm packages.
   ============================================================ */

'use strict';

const net = require('net');
const tls = require('tls');
const os = require('os');
const crypto = require('crypto');

const CRLF = '\r\n';

function cleanHeaderLine(value) {
  return String(value == null ? '' : value).replace(/[\r\n]+/g, ' ').trim();
}

function extractAddress(value) {
  const raw = cleanHeaderLine(value);
  const match = /<([^<>]+)>/.exec(raw);
  const address = (match ? match[1] : raw).trim();
  if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]{2,}$/.test(address)) {
    throw new Error(`Invalid email address: "${raw}"`);
  }
  return address;
}

function encodeHeader(value) {
  const text = cleanHeaderLine(value);
  if (/^[\x20-\x7E]*$/.test(text)) return text;
  /* RFC 2047 encoded-words, chunked so each word stays under 75 chars. */
  const chunks = [];
  let buf = '';
  for (const ch of text) {
    if (Buffer.byteLength(buf + ch, 'utf8') > 30) {
      chunks.push(buf);
      buf = ch;
    } else {
      buf += ch;
    }
  }
  if (buf) chunks.push(buf);
  return chunks
    .map((chunk) => `=?UTF-8?B?${Buffer.from(chunk, 'utf8').toString('base64')}?=`)
    .join(`${CRLF} `);
}

function wrap76(base64) {
  return base64.replace(/.{1,76}/g, `$&${CRLF}`).replace(new RegExp(`${CRLF}$`), '');
}

function buildMimeMessage({ from, to, replyTo, subject, text, html, date, messageId }) {
  const boundary = `faee_${crypto.randomBytes(12).toString('hex')}`;
  const lines = [
    `From: ${cleanHeaderLine(from)}`,
    `To: ${cleanHeaderLine(to)}`,
    ...(replyTo ? [`Reply-To: ${cleanHeaderLine(replyTo)}`] : []),
    `Subject: ${encodeHeader(subject)}`,
    `Date: ${(date || new Date()).toUTCString()}`,
    `Message-ID: <${messageId || `${crypto.randomBytes(12).toString('hex')}@faee.local`}>`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    wrap76(Buffer.from(String(text || ''), 'utf8').toString('base64')),
    `--${boundary}`,
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    wrap76(Buffer.from(String(html || ''), 'utf8').toString('base64')),
    `--${boundary}--`,
    '',
  ];
  return lines.join(CRLF);
}

function isLoopbackHost(host) {
  return /^(localhost|127\.0\.0\.1|\[?::1\]?)$/i.test(String(host || '').trim());
}

/**
 * Send one email over SMTP.
 * Resolves { ok, response, messageId } or rejects with an Error.
 */
function sendSmtpMail(options = {}) {
  const {
    host, port, secure = false, user, pass, allowInsecure = false,
    timeoutMs = 20000, authMethod = 'auto',
    from, to, replyTo, subject, text, html,
  } = options;

  return new Promise((resolve, reject) => {
    let recipients;
    let envelopeFrom;
    let message;
    const messageId = `${crypto.randomBytes(12).toString('hex')}@faee.local`;
    try {
      if (!host) throw new Error('SMTP host is not configured');
      const toList = Array.isArray(to) ? to : String(to || '').split(',');
      recipients = toList.map((v) => extractAddress(v)).filter(Boolean);
      if (!recipients.length) throw new Error('No recipient address configured');
      envelopeFrom = extractAddress(from);
      message = buildMimeMessage({
        from, to: recipients.join(', '), replyTo, subject, text, html, messageId,
      });
    } catch (err) {
      reject(err);
      return;
    }

    const targetPort = Number(port) || (secure ? 465 : 587);
    const loopback = isLoopbackHost(host);
    let socket = null;
    let settled = false;
    let rx = '';
    let replyBuf = [];
    const waiters = [];
    let timeout = null;

    function finish(err, value) {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      while (waiters.length) {
        const w = waiters.shift();
        try { w.reject(new Error('SMTP connection closed')); } catch { /* ignore */ }
      }
      try { if (socket && !socket.destroyed) socket.destroy(); } catch { /* ignore */ }
      if (err) reject(err);
      else resolve(value);
    }

    function armTimeout() {
      clearTimeout(timeout);
      timeout = setTimeout(() => {
        finish(new Error(`SMTP timeout after ${timeoutMs}ms (${host}:${targetPort})`));
      }, timeoutMs);
    }

    function onData(chunk) {
      rx += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
      let idx;
      while ((idx = rx.indexOf('\n')) !== -1) {
        const line = rx.slice(0, idx).replace(/\r$/, '');
        rx = rx.slice(idx + 1);
        replyBuf.push(line);
        /* A final SMTP reply line is "NNN " or "NNN" — continuation lines use "NNN-". */
        if (/^\d{3}(?: |$)/.test(line)) {
          const reply = {
            code: Number(line.slice(0, 3)),
            lines: replyBuf.slice(),
            text: replyBuf.join('\n'),
          };
          replyBuf = [];
          const waiter = waiters.shift();
          if (waiter) waiter.resolve(reply);
        }
      }
    }

    function attach(sock) {
      socket = sock;
      rx = '';
      replyBuf = [];
      sock.on('data', onData);
      sock.on('error', (err) => finish(err));
      sock.on('close', () => {
        if (!settled) finish(new Error('SMTP connection closed unexpectedly'));
      });
      sock.setTimeout(timeoutMs, () => {
        finish(new Error(`SMTP socket timeout after ${timeoutMs}ms (${host}:${targetPort})`));
      });
    }

    function readReply() {
      if (settled) return Promise.reject(new Error('SMTP connection already closed'));
      return new Promise((res, rej) => waiters.push({ resolve: res, reject: rej }));
    }

    function writeRaw(data) {
      if (!socket || socket.destroyed) throw new Error('SMTP connection is not open');
      socket.write(data);
    }

    async function cmd(line, expectCodes, label) {
      writeRaw(`${line}${CRLF}`);
      const reply = await readReply();
      if (Array.isArray(expectCodes) && !expectCodes.includes(reply.code)) {
        const safeLabel = label || String(line).split(' ')[0];
        throw new Error(`SMTP ${safeLabel} failed (${reply.code}): ${reply.text}`);
      }
      return reply;
    }

    function upgradeToTls() {
      return new Promise((resolveUpgrade, rejectUpgrade) => {
        const plain = socket;
        plain.removeAllListeners('data');
        plain.removeAllListeners('error');
        plain.removeAllListeners('close');
        plain.removeAllListeners('timeout');
        const tlsSocket = tls.connect({
          socket: plain,
          servername: host,
          rejectUnauthorized: true,
        });
        let upgraded = false;
        tlsSocket.once('error', (err) => {
          if (!upgraded) rejectUpgrade(err);
          finish(err);
        });
        tlsSocket.once('secureConnect', () => {
          upgraded = true;
          attach(tlsSocket);
          resolveUpgrade();
        });
      });
    }

    async function run() {
      const hostname = String(os.hostname() || 'localhost').replace(/[^A-Za-z0-9.-]/g, '') || 'localhost';

      const greeting = await readReply();
      if (greeting.code !== 220) throw new Error(`SMTP greeting rejected (${greeting.code}): ${greeting.text}`);

      let ehlo = await cmd(`EHLO ${hostname}`, [250], 'EHLO');
      let caps = ehlo.text.toUpperCase();

      if (!secure) {
        if (/\bSTARTTLS\b/.test(caps)) {
          await cmd('STARTTLS', [220], 'STARTTLS');
          await upgradeToTls();
          ehlo = await cmd(`EHLO ${hostname}`, [250], 'EHLO');
          caps = ehlo.text.toUpperCase();
        } else if (!(allowInsecure || loopback)) {
          throw new Error('SMTP server does not offer STARTTLS; refusing to continue without TLS. Use SMTP_SECURE=true on port 465 or set SMTP_ALLOW_INSECURE=true only for a local relay.');
        }
      }

      if (user && pass) {
        const supportsPlain = /\bAUTH\b[^\n]*\bPLAIN\b/.test(caps);
        const supportsLogin = /\bAUTH\b[^\n]*\bLOGIN\b/.test(caps);
        let method = String(authMethod || 'auto').toLowerCase();
        if (method !== 'plain' && method !== 'login') {
          method = supportsPlain || !supportsLogin ? 'plain' : 'login';
        }
        if (!supportsPlain && !supportsLogin && !(allowInsecure || loopback)) {
          throw new Error('SMTP server did not advertise AUTH; cannot authenticate');
        }
        if (method === 'plain') {
          const token = Buffer.from(`\u0000${user}\u0000${pass}`, 'utf8').toString('base64');
          await cmd(`AUTH PLAIN ${token}`, [235], 'AUTH PLAIN');
        } else {
          await cmd('AUTH LOGIN', [334], 'AUTH LOGIN');
          await cmd(Buffer.from(String(user), 'utf8').toString('base64'), [334], 'AUTH username');
          await cmd(Buffer.from(String(pass), 'utf8').toString('base64'), [235], 'AUTH password');
        }
      }

      await cmd(`MAIL FROM:<${envelopeFrom}>`, [250], 'MAIL FROM');
      for (const rcpt of recipients) {
        // eslint-disable-next-line no-await-in-loop
        await cmd(`RCPT TO:<${rcpt}>`, [250, 251], 'RCPT TO');
      }
      await cmd('DATA', [354], 'DATA');

      const dotStuffed = message
        .replace(/\r?\n/g, CRLF)
        .split(CRLF)
        .map((line) => (line.startsWith('.') ? `.${line}` : line))
        .join(CRLF);
      writeRaw(`${dotStuffed}${dotStuffed.endsWith(CRLF) ? '' : CRLF}.${CRLF}`);
      const done = await readReply();
      if (done.code !== 250) throw new Error(`SMTP message rejected (${done.code}): ${done.text}`);

      try {
        await cmd('QUIT', [221], 'QUIT');
      } catch { /* message already accepted */ }

      finish(null, { ok: true, response: done.text, messageId });
    }

    armTimeout();
    if (secure) {
      attach(tls.connect({ host, port: targetPort, servername: host, rejectUnauthorized: true }));
    } else {
      attach(net.connect({ host, port: targetPort }));
    }
    run().catch((err) => finish(err));
  });
}

module.exports = { sendSmtpMail, buildMimeMessage, extractAddress };
