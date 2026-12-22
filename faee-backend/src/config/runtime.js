/* ============================================================
   FAEE — Runtime Discovery
   The API never assumes it owns the canonical port forever. When
   PORT is busy the server falls back to the next free port and
   publishes the ACTIVE port here, so:

     · GET /faee-port.json          (served by this app)
     · faee-port.json at repo root  (readable by Live Server)
     · faee-backend/runtime.json    (tooling / scripts)

   all describe the same live process. The storefront probes the
   file first and falls back to a short local port scan, which
   removes every hard-coded "localhost:3001" assumption.
   ============================================================ */

const fs = require('fs');
const path = require('path');

const BACKEND_ROOT = path.resolve(__dirname, '..', '..');
const PROJECT_ROOT = path.resolve(BACKEND_ROOT, '..');

const state = {
  port: null,
  requestedPort: null,
  host: null,
  fallback: false,
  startedAt: null,
};

function discovery() {
  const port = state.port;
  return {
    success: true,
    ok: true,
    status: 'success',
    service: 'FAEE Luxury E-commerce API',
    port,
    requestedPort: state.requestedPort,
    fallback: state.fallback,
    host: state.host,
    pid: process.pid,
    origin: port ? `http://localhost:${port}` : null,
    health: port ? `http://localhost:${port}/api/health` : null,
    storefront: port ? `http://localhost:${port}/index.html` : null,
    startedAt: state.startedAt,
    updatedAt: new Date().toISOString(),
  };
}

/* Atomic write — a half-written JSON file must never teach the
   storefront a bogus port. Failures are non-fatal (read-only FS,
   CI sandbox, packaged build…). */
function writeJson(file, payload) {
  const body = `${JSON.stringify(payload, null, 2)}\n`;
  try {
    const tmp = `${file}.${process.pid}.tmp`;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(tmp, body, 'utf8');
    fs.renameSync(tmp, file);
  } catch {
    /* Windows can briefly lock the target during antivirus scans — fall
       back to a direct write; discovery files are never a boot dependency. */
    try { fs.writeFileSync(file, body, 'utf8'); } catch { /* non-fatal */ }
  }
}

function publish(port, host, requestedPort) {
  state.port = Number(port) || null;
  state.host = host || null;
  state.requestedPort = Number(requestedPort) || state.port;
  state.fallback = Boolean(state.requestedPort && state.port !== state.requestedPort);
  state.startedAt = new Date().toISOString();

  const payload = discovery();
  writeJson(path.join(BACKEND_ROOT, 'runtime.json'), payload);
  writeJson(path.join(PROJECT_ROOT, 'faee-port.json'), payload);
  return payload;
}

function markStopped() {
  if (!state.port) return;
  const payload = {
    ...discovery(),
    status: 'stopped',
    ok: false,
    success: false,
    stoppedAt: new Date().toISOString(),
  };
  writeJson(path.join(BACKEND_ROOT, 'runtime.json'), payload);
  writeJson(path.join(PROJECT_ROOT, 'faee-port.json'), payload);
}

module.exports = { state, publish, discovery, markStopped };
