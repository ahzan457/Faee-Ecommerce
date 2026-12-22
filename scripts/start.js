/* ============================================================
   FAEE — Deterministic launcher (root `npm start`)
   Runs the backend entrypoint from ANY working directory, with a
   clear remediation message if the backend was not installed.
   Before booting, probes the published port(s): if a FAEE API is
   already alive it is reused instead of spawning a duplicate.
   Environment loading, 0.0.0.0 binding, port fallback, static
   serving and /api/health all live in faee-backend/src/server.js.
   ============================================================ */

const fs = require('fs');
const http = require('http');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const backendDir = path.join(ROOT, 'faee-backend');
const entry = path.join(backendDir, 'src', 'server.js');

process.title = 'FAEE API';

function readPorts() {
  const ports = [];
  for (const file of [path.join(ROOT, 'faee-port.json'), path.join(backendDir, 'runtime.json')]) {
    try {
      const body = JSON.parse(fs.readFileSync(file, 'utf8'));
      const port = Number(body && body.port);
      if (Number.isInteger(port) && port > 0 && port < 65536) ports.push(port);
    } catch { /* absent — fall through */ }
  }
  try {
    const text = fs.readFileSync(path.join(backendDir, '.env'), 'utf8');
    const match = /^\s*PORT\s*=\s*(\d+)\s*$/m.exec(text);
    if (match) ports.push(Number(match[1]));
  } catch { /* optional */ }
  ports.push(3001);
  return [...new Set(ports.filter((n) => Number.isInteger(n) && n > 0 && n < 65536))];
}

function probeHealth(port, timeoutMs = 900) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (value) => {
      if (settled) return;
      settled = true;
      try { req.destroy(); } catch { /* already closed */ }
      resolve(value);
    };
    const req = http.get(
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

async function findRunning() {
  for (const port of readPorts()) {
    // eslint-disable-next-line no-await-in-loop
    if (await probeHealth(port)) return port;
  }
  return null;
}

async function main() {
  try {
    require.resolve('express/package.json', { paths: [backendDir] });
    require.resolve('dotenv/package.json', { paths: [backendDir] });
  } catch {
    console.error('⌘ FAEE backend dependencies are missing.');
    console.error('⌘ Run:  npm install');
    console.error('⌘ (or:   npm run install:backend)');
    process.exit(1);
  }

  const running = await findRunning();
  if (running) {
    console.log(`✓ FAEE API is already running on http://localhost:${running}`);
    console.log(`  health     : http://localhost:${running}/api/health`);
    console.log(`  storefront : http://localhost:${running}/index.html`);
    return;
  }

  try {
    require(entry);
  } catch (err) {
    console.error('⌘ FAEE failed to boot:');
    console.error(err && err.stack ? err.stack : String(err));
    console.error('\n⌘ Check faee-backend/.env and run:  npm install');
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('⌘ FAEE launcher error:', err && err.stack ? err.stack : String(err));
  process.exit(1);
});
