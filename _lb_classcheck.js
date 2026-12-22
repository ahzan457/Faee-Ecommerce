/* temporary static check: every class token used by lookbook.js must be styled */
const fs = require('fs');
const path = require('path');
const root = __dirname;
const js = fs.readFileSync(path.join(root, 'lookbook.js'), 'utf8');
const css =
  fs.readFileSync(path.join(root, 'lookbook.css'), 'utf8') + '\n' +
  fs.readFileSync(path.join(root, 'style.css'), 'utf8');

const tokens = new Set();
for (const m of js.matchAll(/class(?:Name)?\s*=\s*'([^']+)'/g)) {
  m[1].split(/\s+/).filter(Boolean).forEach((t) => tokens.add(t));
}
for (const m of js.matchAll(/classList\.(?:add|toggle|remove)\('([^']+)'/g)) tokens.add(m[1]);
for (const m of js.matchAll(/class="([^"]+)"/g)) {
  m[1].split(/\s+/).filter(Boolean).forEach((t) => tokens.add(t));
}
for (const m of js.matchAll(/classList\.add\(([^;]+)\)/g)) {
  for (const p of m[1].split(',')) {
    const q = p.trim().match(/^['"]([^'"]+)['"]$/);
    if (q) tokens.add(q[1]);
  }
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const missing = [...tokens].filter(
  (t) => !new RegExp('\\.' + esc(t) + '(?![\\w-])').test(css)
);

console.log('class tokens found:', tokens.size);
console.log(missing.length ? 'NOT STYLED: ' + missing.join(', ') : 'All styled');
