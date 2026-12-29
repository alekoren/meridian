// Collects licence texts of everything that ends up in the build into public/THIRD-PARTY.txt
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const root = join(import.meta.dirname, '..'); const nm = join(root, 'node_modules'); const seen = new Map();
const add = (name) => {
  if (seen.has(name)) return; const dir = join(nm, name); if (!existsSync(join(dir, 'package.json'))) return;
  const p = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')); const f = readdirSync(dir).find((x) => /^licen[sc]e/i.test(x));
  if (name.startsWith('@types/') || name === 'csstype') return;
  seen.set(name, `${p.name} ${p.version} (${p.license})\n${p.homepage ?? ''}\n\n${f ? readFileSync(join(dir, f), 'utf8').trim() : ''}`);
  Object.keys(p.dependencies ?? {}).forEach(add);
};
Object.keys(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).dependencies).forEach(add);
seen.set('twemoji', 'Twemoji flag glyphs, from country-flag-emoji-polyfill (font file TwemojiCountryFlags.woff2)\nGraphics copyright Twitter, Inc and other contributors, licensed under CC BY 4.0: https://creativecommons.org/licenses/by/4.0/\nhttps://github.com/jdecked/twemoji\n\n' + readFileSync(join(nm, 'country-flag-emoji-polyfill/LICENSE.md'), 'utf8').replaceAll('\r', '').trim());
writeFileSync(join(root, 'public/THIRD-PARTY.txt'), ['Meridian uses the following third-party work.', ...seen.values()].join(`\n\n${'-'.repeat(78)}\n\n`) + '\n');
console.log([...seen.keys()].join(', '));
