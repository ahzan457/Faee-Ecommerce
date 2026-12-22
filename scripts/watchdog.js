/* ============================================================
   FAEE — Self-healing backend watchdog (`npm run keepalive` / `dev:watch`)
   - Single instance on the machine (PID lock + heartbeat; stale locks
     from a crashed watchdog are reclaimed automatically).
   - Spawns `scripts/start.js` (which reuses an already-running FAEE
     instance instead of duplicating it).
   - Restarts the backend if it exits unexpectedly.
   - Also health-checks the live API periodically and recycles the child
     if it becomes unresponsive (3 failed probes in a row).
   - Exponential backoff + hard restart-rate cap so a broken environment
     can never spawn runaway loops.
   - Safe on Windows (no shell, windowsHide, clean SIGINT/SIGTERM exit).
   ============================================================ */

const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const BACKEND_DIR = path.join(ROOT, 'faee-backend');
const START_SCRIPT = path.join(__dirname, 'start.js');

/* Runtime artifacts (PID lock + log) MUST live outside the workspace.
   VS Code Live Server watches every file under the project root; keeping
   the 10s heartbeat lock and backend request log there made Live Server
   reload every storefront page right after each API request (a reload
   loop). Put them in the per-user runtime directory instead. */
const RUNTIME_DIR = process.env.FAEE_RUNTIME_DIR || (
  process.platform === 'win32'
    ? path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'FAEE', 'runtime')
    : path.join(os.tmpdir(), 'faee-runtime')
);
try { fs.mkdirSync(RUNTIME_DIR, { recursive: true }); } catch { /* logging/lock remain non-fatal */ }
const LOCK_FILE = path.join(RUNTIME_DIR, 'watchdog.lock.json');
const LOG_FILE = path.join(RUNTIME_DIR, 'watchdog.log');

const MONITOR_INTERVAL_MS = 10_000;
const PROBE_TIMEOUT_MS = 1_800;
const UNHEALTHY_LIMIT = 3;
const LOCK_STALE_MS = 3 * 60 * 1000;
const RESTART_WINDOW_MS = 60_000;
const MAX_RESTARTS_PER_WINDOW = 10;
const COOLDOWN_MS = 60_000;
const RESTART_BASE_MS = 1_200;
const RESTART_MAX_MS = 20_000;

let child = null;
let restartTimer = null;
let monitorTimer = null;
let stopping = false;
let restartHistory = [];
let lastHealthyAt = 0;
let consecutiveFailures = 0;
let childSpawnedAt = 0;
let lockOwned = false;

function log(message) {
  const line = `[${new Date().toISOString()}] ${message}`;
  try { fs.appendFileSync(LOG_FILE, `${line}\n`, 'utf8'); } catch { /* logging is optional */ }
  try {
    if (process.stdout && process.stdout.isTTY) process.stdout.write(`${line}\n`);
  } catch { /* detached process without stdio */ }
}

function trimLog() {
  try {
    const stat = fs.statSync(LOG_FILE);
    if (stat.size > 1024 * 1024) {
      /* Keep the last ~256 KB when the log grows past 1 MB. */
      const raw = fs.readFileSync(LOG_FILE, 'utf8');
      fs.writeFileSync(LOG_FILE, raw.slice(-256 * 1024), 'utf8');
    }
  } catch { /* no log yet */ }
}

function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return Boolean(err && err.code === 'EPERM');
  }
}

function acquireLock() {
  try {
    if (fs.existsSync(LOCK_FILE)) {
      const raw = fs.readFileSync(LOCK_FILE, 'utf8');
      const lock = JSON.parse(raw || '{}');
      const stat = fs.statSync(LOCK_FILE);
      const fresh = Date.now() - stat.mtimeMs < LOCK_STALE_MS;
      if (lock && lock.pid && lock.pid !== process.pid && pidAlive(lock.pid) && fresh) {
        return false;
      }
    }
  } catch { /* corrupt lock — overwrite below */ }

  writeLock();
  lockOwned = true;
  return true;
}

function writeLock() {
  const payload = {
    pid: process.pid,
    role: 'faee-watchdog',
    startedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    childPid: child ? child.pid : null,
  };
  try {
    fs.writeFileSync(LOCK_FILE, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  } catch { /* non-fatal */ }
}

function releaseLock() {
  if (!lockOwned) return;
  try {
    const raw = JSON.parse(fs.readFileSync(LOCK_FILE, 'utf8') || '{}');
    if (raw.pid === process.pid) fs.unlinkSync(LOCK_FILE);
  } catch { /* already gone */ }
  lockOwned = false;
}

function readPorts() {
  const ports = [];
  for (const file of [path.join(ROOT, 'faee-port.json'), path.join(BACKEND_DIR, 'runtime.json')]) {
    try {
      const body = JSON.parse(fs.readFileSync(file, 'utf8'));
      const port = Number(body && body.port);
      if (Number.isInteger(port) && port > 0 && port < 65536) ports.push(port);
    } catch { /* absent */ }
  }
  try {
    const text = fs.readFileSync(path.join(BACKEND_DIR, '.env'), 'utf8');
    const match = /^\s*PORT\s*=\s*(\d+)\s*$/m.exec(text);
    if (match) ports.push(Number(match[1]));
  } catch { /* optional */ }
  ports.push(3001);
  return [...new Set(ports.filter((n) => Number.isInteger(n) && n > 0 && n < 65536))];
}

function probeHealth(port, timeoutMs = PROBE_TIMEOUT_MS) {
  return new Promise((resolve) => {
    let settled = false;
    let req;
    const done = (value) => {
      if (settled) return;
      settled = true;
      try { if (req) req.destroy(); } catch { /* closed */ }
      resolve(value);
    };
    req = http.get(
      { host: '127.0.0.1', port, path: '/api/health', timeout: timeoutMs, headers: { accept: 'application/json' } },
      (res) => {
        if (res.statusCode !== 200) return done(false);
        let raw = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => { raw += chunk; if (raw.length > 4096) raw = raw.slice(0, 4096); });
        res.on('end', () => {
          try {
            const body = JSON.parse(raw);
            const service = String((body && body.service) || '');
            const healthy = body && (body.status === 'success' || body.ok === true)
              && service.toUpperCase().includes('FAEE');
            return done(Boolean(healthy));
          } catch { return done(false); }
        });
      },
    );
    req.on('timeout', () => done(false));
    req.on('error', () => done(false));
    setTimeout(() => done(false), timeoutMs + 200).unref();
  });
}

async function checkHealthy() {
  for (const port of readPorts()) {
    // eslint-disable-next-line no-await-in-loop
    if (await probeHealth(port)) return port;
  }
  return null;
}

function scheduleRestart() {
  if (stopping || restartTimer) return;
  const now = Date.now();
  restartHistory = restartHistory.filter((t) => now - t < RESTART_WINDOW_MS);

  let delay;
  if (restartHistory.length >= MAX_RESTARTS_PER_WINDOW) {
    delay = COOLDOWN_MS;
    log(`restart limit reached (${MAX_RESTARTS_PER_WINDOW}/${Math.round(RESTART_WINDOW_MS / 1000)}s) — cooling down ${Math.round(delay / 1000)}s`);
  } else {
    const exponent = Math.min(restartHistory.length, 4);
    delay = Math.min(RESTART_MAX_MS, RESTART_BASE_MS * (2 ** exponent));
  }
  restartHistory.push(now);

  restartTimer = setTimeout(async () => {
    restartTimer = null;
    if (stopping) return;
    try {
      if (await checkHealthy()) {
        log('external FAEE instance is healthy — no restart needed');
        return;
      }
    } catch { /* ignore and spawn */ }
    startChild();
  }, delay);
  if (typeof restartTimer.unref === 'function') {
    /* keep the watchdog alive through the monitor interval; unref the
       countdown itself only if the monitor is not running */
    if (!monitorTimer) restartTimer.ref();
  }
}

function forwardChildOutput(stream) {
  if (!stream) return;
  stream.setEncoding('utf8');
  stream.on('data', (chunk) => {
    const text = String(chunk || '').trim();
    if (!text) return;
    try { fs.appendFileSync(LOG_FILE, `${text}\n`, 'utf8'); } catch { /* optional */ }
    try {
      if (process.stdout && process.stdout.isTTY) process.stdout.write(text.endsWith('\n') ? text : `${text}\n`);
    } catch { /* detached */ }
  });
  stream.on('error', () => { /* pipe closed */ });
}

function startChild() {
  if (stopping || child) return;
  childSpawnedAt = Date.now();
  let proc;
  try {
    proc = spawn(process.execPath, [START_SCRIPT], {
      cwd: ROOT,
      env: { ...process.env, FAEE_WATCHDOG: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      shell: false,
    });
  } catch (err) {
    log(`spawn failed: ${err && err.message ? err.message : err}`);
    scheduleRestart();
    return;
  }
  child = proc;
  writeLock();
  log(`backend starting (pid ${proc.pid})`);
  forwardChildOutput(proc.stdout);
  forwardChildOutput(proc.stderr);

  proc.on('error', (err) => {
    log(`backend process error: ${err && err.message ? err.message : err}`);
  });

  proc.on('exit', async (code, signal) => {
    const lived = Date.now() - childSpawnedAt;
    if (child === proc) child = null;
    writeLock();
    if (stopping) return;
    log(`backend exited code=${code} signal=${signal || 'none'} lived=${Math.round(lived / 1000)}s`);
    if (lived > 60_000) restartHistory = [];
    if (code === 0) {
      /* start.js exits 0 when another FAEE instance is already healthy.
         Confirm health before deciding whether a restart is needed. */
      try {
        if (await checkHealthy()) {
          log('another healthy FAEE instance is serving — standing by');
          return;
        }
      } catch { /* fall through */ }
    }
    scheduleRestart();
  });
}

function killChild(reason) {
  if (!child) return;
  log(`restarting backend (${reason})`);
  try { child.kill('SIGTERM'); } catch { /* already gone */ }
  const proc = child;
  setTimeout(() => {
    if (proc && !proc.killed) {
      try { proc.kill('SIGKILL'); } catch { /* already gone */ }
    }
  }, 4_000).unref();
}

async function monitorTick() {
  if (stopping) return;
  try {
    trimLog();
    writeLock();
    const healthyPort = await checkHealthy();
    if (healthyPort) {
      lastHealthyAt = Date.now();
      consecutiveFailures = 0;
      return;
    }
    consecutiveFailures += 1;
    if (child) {
      if (consecutiveFailures >= UNHEALTHY_LIMIT) {
        consecutiveFailures = 0;
        killChild(`${UNHEALTHY_LIMIT} consecutive failed health probes`);
      }
    } else if (!restartTimer) {
      startChild();
    }
  } catch (err) {
    log(`monitor error: ${err && err.message ? err.message : err}`);
  }
}

function stop(signal) {
  if (stopping) return;
  stopping = true;
  log(`${signal} received — stopping watchdog`);
  if (restartTimer) clearTimeout(restartTimer);
  if (monitorTimer) clearInterval(monitorTimer);
  const proc = child;
  child = null;
  if (proc) {
    try { proc.kill('SIGTERM'); } catch { /* already gone */ }
    setTimeout(() => {
      try { if (!proc.killed) proc.kill('SIGKILL'); } catch { /* gone */ }
      releaseLock();
      process.exit(0);
    }, 3_000).unref();
  } else {
    releaseLock();
    process.exit(0);
  }
}

process.on('SIGINT', () => stop('SIGINT'));
process.on('SIGTERM', () => stop('SIGTERM'));
process.on('SIGHUP', () => stop('SIGHUP'));
process.on('exit', releaseLock);
process.on('uncaughtException', (err) => log(`watchdog uncaughtException: ${err && err.stack ? err.stack : err}`));
process.on('unhandledRejection', (reason) => log(`watchdog unhandledRejection: ${reason && reason.message ? reason.message : reason}`));

if (!acquireLock()) {
  log('another FAEE watchdog is already running — exiting cleanly');
  process.exit(0);
}

log('FAEE watchdog started');
startChild();
monitorTimer = setInterval(monitorTick, MONITOR_INTERVAL_MS);
monitorTick();
