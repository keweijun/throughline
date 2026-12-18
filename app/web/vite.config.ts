// The rewrite's page: built into app/dist/web, which the server serves. `bun run build:web` from app/.
import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const host = process.env.GL_HOST ?? 'http://127.0.0.1:8645';

// Every supported browser loads WOFF2, so legacy font formats only bloat the package.
const woff2Only = {
  name: 'woff2-only',
  enforce: 'pre' as const,
  transform(code: string, id: string) {
    if (!/katex|@fontsource/.test(id) || !id.endsWith('.css')) return;
    return code.replace(/,\s*url\([^)]+\.woff\)\s*format\(["']woff["']\)|,\s*url\([^)]+\.ttf\)\s*format\(["']truetype["']\)/g, '');
  },
};

// Today's page (web/vite.config.ts): Mermaid's ELK layout is 1.45 MB and lessons never ask for it, so its chunk resolves
// to the dagre layout Mermaid ships beside it.
const dagreForElk = {
  name: 'dagre-for-elk',
  enforce: 'pre' as const,
  resolveId(source: string, importer?: string) {
    if (!importer?.includes('/node_modules/mermaid/') || !/^\.\/elk-[A-Z0-9]+\.mjs$/.test(source)) return;
    const dagre = readdirSync(path.dirname(importer)).find((name) => /^dagre-[A-Z0-9]+\.mjs$/.test(name));
    if (!dagre) throw new Error('Mermaid no longer has a dagre layout chunk next to its ELK chunk; update vite.config.ts');
    return path.join(path.dirname(importer), dagre);
  },
};

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  // A host serving the app under a path builds the page with it: VITE_BASE=/learn/ bun run build:web.
  base: process.env.VITE_BASE ?? '/',
  plugins: [woff2Only, dagreForElk, svelte()],
  build: {
    outDir: '../dist/web',
    emptyOutDir: true,
    chunkSizeWarningLimit: 900,
  },
  server: {
    proxy: {
      '/api': { target: host, changeOrigin: true },
    },
  },
});
