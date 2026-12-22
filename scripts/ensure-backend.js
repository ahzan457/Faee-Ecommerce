/* ============================================================
   FAEE — ensure backend dependencies exist.

   Run from the repository root:
     node scripts/ensure-backend.js          (install only if missing)
     node scripts/ensure-backend.js --force  (always install)

   Used by root `npm install` (postinstall), `npm start` (prestart)
   and `npm run install:backend`. It spawns npm with the working
   directory set to faee-backend and strips the npm_config_* /
   npm_package_* variables npm injects into lifecycle scripts —
   otherwise those inherited values override the child's cwd and
   can re-trigger the root postinstall forever.
   ============================================================ */

const { spawnSync } = require('child_process');
const path = require('path');

const backendDir = path.resolve(__dirname, '..', 'faee-backend');
const force = process.argv.includes('--force');

function backendDepsPresent() {
  try {
    require.resolve('express/package.json', { paths: [backendDir] });
    require.resolve('dotenv/package.json', { paths: [backendDir] });
    require.resolve('@supabase/supabase-js/package.json', { paths: [backendDir] });
    return true;
  } catch {
    return false;
  }
}

if (force || !backendDepsPresent()) {
  console.log('FAEE: installing backend dependencies in faee-backend ...');

  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^(npm_config_|npm_package_|npm_lifecycle_|npm_execpath|npm_node_execpath)/i.test(key)) {
      delete env[key];
    }
  }

  const result = spawnSync('npm', ['install', '--no-audit', '--no-fund'], {
    cwd: backendDir,
    stdio: 'inherit',
    env,
    shell: process.platform === 'win32',
  });

  if (result.error || result.status !== 0) {
    if (result.error) console.error('FAEE: could not run npm —', result.error.message);
    console.error('FAEE: backend dependency install failed. Run manually:  cd faee-backend && npm install');
    process.exit(result.status || 1);
  }
  console.log('FAEE: backend dependencies are ready.');
}
