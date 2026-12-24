# Bundled frontend dependencies

The MIT license at the repository root covers this project's own code. The app includes code and fonts from the packages below, which retain their respective licenses. These license texts are copied from the versions pinned in `app/bun.lock`:

| Package | Version checked | License | Included text |
| --- | --- | --- | --- |
| `@fontsource-variable/dm-sans` | 5.3.1 | OFL-1.1 | [`licenses/dm-sans.LICENSE`](licenses/dm-sans.LICENSE) |
| `@fontsource-variable/source-serif-4` | 5.3.1 | OFL-1.1 | [`licenses/source-serif-4.LICENSE`](licenses/source-serif-4.LICENSE) |
| `dompurify` | 3.5.1 | MPL-2.0 OR Apache-2.0 | [`licenses/dompurify.LICENSE`](licenses/dompurify.LICENSE), [`LICENSE-MPL`](licenses/dompurify.LICENSE-MPL) |
| `highlight.js` | 11.12.0 | BSD-3-Clause | [`licenses/highlight.js.LICENSE`](licenses/highlight.js.LICENSE) |
| `katex` | 0.19.1 | MIT | [`licenses/katex.LICENSE`](licenses/katex.LICENSE) |
| `lucide` | 1.84.0 | ISC | [`licenses/lucide.LICENSE`](licenses/lucide.LICENSE) |
| `marked` | 18.4.2 | MIT | [`licenses/marked.LICENSE`](licenses/marked.LICENSE) |
| `mermaid` | 12.2.0 | MIT | [`licenses/mermaid.LICENSE`](licenses/mermaid.LICENSE) |
| `pdfjs-dist` | 6.4.299 | Apache-2.0 | [`licenses/pdfjs-dist.LICENSE`](licenses/pdfjs-dist.LICENSE) |
| Every other bundled package: Svelte, Hono, CodeMirror, PDFium, Mermaid's dependencies and others | as headed in the file | MIT, ISC, BSD-3-Clause, Apache-2.0, Unlicense | [`licenses/dependencies.LICENSE`](licenses/dependencies.LICENSE) |

Mermaid's optional ELK layout (`elkjs`, EPL-2.0) is not shipped: the build replaces it with Mermaid's default layout (`app/web/vite.config.ts`).

CI fails while a bundled package has no notice for its version (`bun scripts/check-licenses.ts` in `app/`). When a package in the table changes, update its version and copied text; for the others, run the script with `--write`.
