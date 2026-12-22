/* ============================================================
   FAEE — Install logon auto-start (Windows Startup folder)
   Creates a hidden VBScript launcher that starts the watchdog at
   every sign-in, so the API self-heals after reboots / weeks of
   inactivity without anyone running `npm start` manually.
   Safe & idempotent: overwrites the same single launcher file.
   Usage: npm run autostart:install
   ============================================================ */

const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const WATCHDOG = path.join(__dirname, 'watchdog.js');
const NODE_EXE = process.execPath;

function vbsEscape(value) {
  return String(value).replace(/"/g, '""');
}

function startupDir() {
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  return path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
}

if (process.platform !== 'win32') {
  console.log('FAEE autostart installer currently targets Windows.');
  console.log(`Run the watchdog yourself:  node "${WATCHDOG}"`);
  console.log('Or create a systemd user service:');
  console.log(`  ExecStart=${NODE_EXE} ${WATCHDOG}`);
  process.exit(0);
}

const dir = startupDir();
fs.mkdirSync(dir, { recursive: true });
const target = path.join(dir, 'FAEE-KeepAlive.vbs');
const command = `"${NODE_EXE}" "${WATCHDOG}"`;
const vbs = [
  'Option Explicit',
  'Dim sh',
  'Set sh = CreateObject("WScript.Shell")',
  `sh.CurrentDirectory = "${vbsEscape(ROOT)}"`,
  `sh.Run "${vbsEscape(command)}", 0, False`,
  '',
].join('\r\n');

fs.writeFileSync(target, vbs, 'utf8');

/* Also make sure the watchdog is running right now (idempotent: the
   watchdog's own PID lock makes a second instance exit immediately). */
const { spawn } = require('child_process');
try {
  const proc = spawn(NODE_EXE, [WATCHDOG], {
    cwd: ROOT,
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  proc.unref();
} catch { /* launcher will start it at next sign-in */ }

console.log('✓ FAEE auto-start installed.');
console.log(`  Launcher : ${target}`);
console.log(`  Command  : ${command}`);
console.log('  The watchdog starts hidden at every Windows sign-in and keeps the API alive.');
console.log('  Remove it any time with:  npm run autostart:uninstall');
