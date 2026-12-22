/* ============================================================
   FAEE — Process Guards
   Installed BEFORE any application module so a stray rejection
   can never take the API down mid-request.

   Design contract:
     · Before the HTTP listener is armed, a fatal boot exception
       exits with a precise message (no silent zombie process).
     · After arm(), uncaught exceptions and unhandled rejections
       are logged and swallowed — one bad request, one missing
       optional key or one upstream hiccup must never kill the
       process. Express error middleware still answers the client.
   ============================================================ */

let armed = false;
let lastFingerprint = '';
let repeatCount = 0;
let lastLoggedAt = 0;

const REPEAT_LOG_WINDOW_MS = 30_000;

function fingerprint(kind, err) {
  const message = String((err && err.message) || err || 'unknown').slice(0, 200);
  const code = String((err && (err.code || err.name)) || '');
  return `${kind}:${code}:${message}`;
}

function describe(err) {
  if (!err) return 'unknown error';
  if (err.stack) return String(err.stack);
  if (typeof err === 'object') {
    try { return JSON.stringify(err); } catch { return String(err); }
  }
  return String(err);
}

function report(kind, err) {
  const fp = fingerprint(kind, err);
  const now = Date.now();

  if (fp === lastFingerprint && now - lastLoggedAt < REPEAT_LOG_WINDOW_MS) {
    repeatCount += 1;
    if (repeatCount % 25 !== 0) return;
    process.stderr.write(`⌘ [${kind}] repeated ${repeatCount}× — ${describe(err)}\n`);
    return;
  }

  lastFingerprint = fp;
  lastLoggedAt = now;
  repeatCount = 0;

  process.stderr.write(`⌘ [${kind}] ${describe(err)}\n`);
  if (armed) {
    process.stderr.write('⌘ Process kept alive — the API is still serving requests.\n');
  }
}

function install() {
  process.on('unhandledRejection', (reason) => {
    report('unhandledRejection', reason);
    /* Never exit: a request-level rejection is not a process-level fault. */
  });

  process.on('uncaughtException', (err) => {
    report('uncaughtException', err);
    if (!armed) {
      /* Boot failed before the listener existed — exiting is honest. */
      setImmediate(() => process.exit(1));
    }
    /* Once armed, keep draining in-flight work. */
  });

  /* Node's default warning stream is noisy but harmless. */
  process.on('warning', (warning) => {
    if (!warning) return;
    process.stderr.write(`⌘ [warning] ${warning.name}: ${warning.message}\n`);
  });
}

function arm() {
  armed = true;
}

function isArmed() {
  return armed;
}

module.exports = { install, arm, isArmed };
