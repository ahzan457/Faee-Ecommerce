/* ============================================================
   FAEE — Remove logon auto-start (Windows Startup folder)
   Usage: npm run autostart:uninstall
   ============================================================ */

const fs = require('fs');
const os = require('os');
const path = require('path');

function startupDir() {
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  return path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
}

if (process.platform !== 'win32') {
  console.log('Nothing to remove on this platform.');
  process.exit(0);
}

const target = path.join(startupDir(), 'FAEE-KeepAlive.vbs');
if (fs.existsSync(target)) {
  fs.unlinkSync(target);
  console.log(`✓ Removed FAEE auto-start launcher: ${target}`);
} else {
  console.log('FAEE auto-start launcher is not installed.');
}
