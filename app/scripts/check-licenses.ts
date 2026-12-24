// Fails when a package bundled in the shipped app has no license notice in THIRD_PARTY_LICENSES.md or licenses/.
//
//   bun scripts/check-licenses.ts           check (CI)
//   bun scripts/check-licenses.ts --write   collect the texts of packages without a table row into dependencies.LICENSE
//
// What is bundled is read from the two builds themselves: the page (Vite) and the executable (Bun, local/cli.ts). The
// builds are not written anywhere. Bun's own runtime, which each executable carries, is not covered.
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { build } from 'vite';

const APP = resolve(import.meta.dir, '..');
const ROOT = resolve(APP, '..');
const files = new Set<string>();

await build({
  configFile: join(APP, 'web/vite.config.ts'),
  logLevel: 'error',
  build: { write: false },
  plugins: [
    {
      name: 'bundled-files',
      generateBundle() {
        for (const id of this.getModuleIds()) files.add(id.replace(/^\0+/, '').replace(/\?.*$/, ''));
      },
    },
  ],
});
const executable = await Bun.build({ entrypoints: [join(APP, 'local/cli.ts')], target: 'bun', metafile: true });
for (const file of Object.keys(executable.metafile!.inputs)) files.add(resolve(APP, file));

type Package = { name: string; version: string; license?: string; folder: string };
/** The packages the files belong to, by folder: two versions of one package are two. */
const packages = new Map<string, Package>();
for (const file of files) {
  const at = file.lastIndexOf('/node_modules/');
  if (at < 0) continue;
  const parts = file.slice(at + '/node_modules/'.length).split('/');
  const folder = join(file.slice(0, at), 'node_modules', ...parts.slice(0, parts[0].startsWith('@') ? 2 : 1));
  const manifest = join(folder, 'package.json');
  if (packages.has(folder) || !existsSync(manifest)) continue;
  const { name, version, license } = JSON.parse(readFileSync(manifest, 'utf8'));
  packages.set(folder, { name, version, license, folder });
}

const COLLECTED = join(ROOT, 'licenses/dependencies.LICENSE');
const table = readFileSync(join(ROOT, 'THIRD_PARTY_LICENSES.md'), 'utf8');
// A table row names the package and the version its text was copied from; the rest are collected in one file.
const listed = (p: Package) => table.includes(`| \`${p.name}\` | ${p.version} |`);
const heading = (p: Package) => `${p.name}@${p.version} (${p.license ?? 'license in text'})`;
const rest = [...packages.values()].filter((p) => !listed(p)).sort((a, b) => (heading(a) < heading(b) ? -1 : 1));

if (process.argv.includes('--write')) {
  const rule = '='.repeat(78);
  const texts = rest.map((p) => {
    const names = readdirSync(p.folder).filter((f) => /^(licen[cs]e|copying|notice)/i.test(f)).sort();
    if (!names.length) throw new Error(`${heading(p)} ships no license file; add its text by hand as a table row`);
    return `${rule}\n${heading(p)}\n${rule}\n\n${names.map((f) => readFileSync(join(p.folder, f), 'utf8').trim()).join('\n\n')}\n`;
  });
  writeFileSync(COLLECTED, `License texts of the bundled packages THIRD_PARTY_LICENSES.md does not list by name. Written by app/scripts/check-licenses.ts --write.\n\n${texts.join('\n')}`);
}
const collected = existsSync(COLLECTED) ? readFileSync(COLLECTED, 'utf8') : '';
const missing = rest.filter((p) => !collected.includes(`\n${heading(p)}\n`));
if (missing.length) {
  console.error(`No license notice for:\n${missing.map((p) => `  ${heading(p)}`).join('\n')}\nUpdate the package's row and text, or run: bun scripts/check-licenses.ts --write`);
  process.exit(1);
}
console.log(`Each of the ${packages.size} bundled packages has a license notice.`);
