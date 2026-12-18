// The rewrite's page: built into app/dist/web, which the server serves. `bun run build:web` from app/.
import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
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

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  // A host serving the app under a path builds the page with it: VITE_BASE=/learn/ bun run build:web.
  base: process.env.VITE_BASE ?? '/',
  plugins: [woff2Only, svelte()],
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
