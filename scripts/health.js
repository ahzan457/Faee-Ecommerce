/* ============================================================
   FAEE — Health check (`npm run health`)
   Reads the published port (faee-port.json + faee-backend/runtime.json),
   probes the live API, then a short local fallback range. Exits 0 only
   when an authentic FAEE health payload answers.
   ============================================================ */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const TIMEOUT_MS = 2500;

function readPublishedPorts() {
  const out = [];
  for (const file of [path.join(ROOT, 'faee-port.json'), path.join(ROOT, 'faee-backend', 'runtime.json')]) {
    try {
      const body = JSON.parse(fs.readFileSync(file, 'utf8'));
      const port = Number(body && body.port);
      if (Number.isInteger(port) && port > 0 && port < 65536) out.push(port);
    } catch { /* file absent — scan below */ }
  }
  return out;
}

function readEnvPort() {
  try {
    const text = fs.readFileSync(path.join(ROOT, 'faee-backend', '.env'), 'utf8');
    const match = /^\s*PORT\s*=\s*(\d+)\s*$/m.exec(text);
    return match ? Number(match[1]) : null;
  } catch { return null; }
}

function candidates() {
  const ports = new Set([
    ...readPublishedPorts(),
    readEnvPort(),
    3001,
    ...Array.from({ length: 21 }, (_, i) => 3001 + i),
  ].filter((n) => Number.isInteger(n) && n > 0 && n < 65536));
  return [...ports];
}

async function probe(port) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`, {
      headers: { accept: 'application/json' },
      signal: ctrl.signal,
    });
    if (!res.ok) return null;
    const body = await res.json();
    const service = String((body && body.service) || '');
    if (!body || (body.status !== 'success' && body.ok !== true)) return null;
    if (!service.toUpperCase().includes('FAEE')) return null;
    return { port, body };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

(async () => {
  for (const port of candidates()) {
    const hit = await probe(port);
    if (hit) {
      console.log(`✓ FAEE API healthy on http://localhost:${hit.port}`);
      console.log(JSON.stringify(hit.body, null, 2));
      process.exit(0);
    }
  }
  console.error('✗ No FAEE API answered /api/health.');
  console.error('  Start it with:  npm start');
  console.error('  Then retry:     npm run health');
  process.exit(1);
})();
