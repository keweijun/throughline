// Adds to web/src/lib/i18n.svelte.ts the interface strings the page's components now use, with their Chinese from
// today's page (../web/src/lib/i18n.svelte.ts). Run after porting a component:  bun scripts/port-strings.ts
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const here = join(import.meta.dir, '../web/src');
const today = readFileSync(join(import.meta.dir, '../../web/src/lib/i18n.svelte.ts'), 'utf8');
const file = join(here, 'lib/i18n.svelte.ts');
const ours = readFileSync(file, 'utf8');

const entry = /^ {2}("(?:[^"\\]|\\.)*"): ("(?:[^"\\]|\\.)*"),?$/gm;
const known = new Map<string, string>();
for (const m of today.matchAll(entry)) known.set(JSON.parse(m[1]), m[0].replace(/,?$/, ','));
const have = new Set([...ours.matchAll(entry)].map((m) => JSON.parse(m[1]) as string));

const used = new Set<string>();
const walk = (dir: string) => {
  for (const name of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, name.name);
    if (name.isDirectory()) walk(path);
    else if (/\.(ts|svelte)$/.test(name.name) && !name.name.startsWith('i18n')) {
      const text = readFileSync(path, 'utf8');
      // t('…'), t("…"), and keys in label maps written as `label: '…'` with `as MessageKey` are found by the first two.
      for (const m of text.matchAll(/\bt\(\s*(['"])((?:\\.|(?!\1).)*)\1/g)) used.add(m[2].replace(/\\(['"\\])/g, '$1'));
      for (const m of text.matchAll(/(['"])((?:\\.|(?!\1).)*)\1\s+as\s+MessageKey/g)) used.add(m[2].replace(/\\(['"\\])/g, '$1'));
      for (const m of text.matchAll(/label:\s*(['"])((?:\\.|(?!\1).)*)\1/g)) used.add(m[2].replace(/\\(['"\\])/g, '$1'));
    }
  }
};
walk(here);

const missing = [...used].filter((k) => !have.has(k) && known.has(k)).sort();
const unknown = [...used].filter((k) => !have.has(k) && !known.has(k));
if (missing.length) {
  const at = ours.indexOf('} as const;');
  writeFileSync(file, ours.slice(0, at) + missing.map((k) => known.get(k)).join('\n') + '\n' + ours.slice(at));
}
console.log(`added ${missing.length} strings`);
if (unknown.length) console.log('not in today\'s strings (English only or a typo):', unknown);
