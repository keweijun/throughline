// PDFs: page count, text per page, and pages or boxes on them drawn as PNG, through PDFium compiled to WebAssembly
// (@embedpdf/pdfium), the engine the page's reader uses too. One of the platform modules: nothing else touches PDFium.
//
// PDFium is not re-entrant, even across documents, and every call here is synchronous, so calls never interleave in one
// process (pages.py held a lock for the same reason). A document is read through PDFium's file-access callback, a
// range at a time, so a large PDF never sits in memory (pages.py passed PDFium a path for the same reason).

import { init } from '@embedpdf/pdfium';
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { encode } from 'fast-png';
import wasmPath from '@embedpdf/pdfium/pdfium.wasm' with { type: 'file' };

type Pdfium = Awaited<ReturnType<typeof init>>;

let loading: Promise<Pdfium> | null = null;
let pdfium: Pdfium | null = null;

/** Loads PDFium once; every other function here needs it loaded. */
export function loadPdfium(): Promise<Pdfium> {
  loading ??= (async () => {
    const wasmBinary = await Bun.file(wasmPath).arrayBuffer();
    const p = await init({ wasmBinary });
    p.PDFiumExt_Init();
    pdfium = p;
    return p;
  })();
  return loading;
}

function ready(): Pdfium {
  if (!pdfium) throw new Error('PDFium is not loaded: await loadPdfium() first');
  return pdfium;
}

export class PdfError extends Error {}

/** An open PDF file. Close it when done. */
export class PdfDocument {
  private constructor(
    private p: Pdfium,
    readonly handle: number,
    private release: () => void,
  ) {}

  /** Opens a PDF file, read range by range from disk. */
  static open(path: string): PdfDocument {
    const p = ready();
    const m = p.pdfium;
    const fd = openSync(path, 'r');
    const size = fstatSync(fd).size;
    // FPDF_FILEACCESS: { unsigned long m_FileLen; int (*m_GetBlock)(void*, unsigned long, unsigned char*, unsigned long); void* m_Param; }
    const getBlock = m.addFunction((_param: number, position: number, buffer: number, length: number) => {
      try {
        const target = new Uint8Array((m as unknown as { HEAPU8: Uint8Array }).HEAPU8.buffer, buffer, length);
        let done = 0;
        while (done < length) {
          const n = readSync(fd, target, done, length - done, position + done);
          if (n <= 0) return 0;
          done += n;
        }
        return 1;
      } catch {
        return 0;
      }
    }, 'iiiii');
    const access = m.wasmExports.malloc(12);
    m.setValue(access, size, 'i32');
    m.setValue(access + 4, getBlock, 'i32');
    m.setValue(access + 8, 0, 'i32');
    const release = () => {
      m.wasmExports.free(access);
      m.removeFunction(getBlock);
      closeSync(fd);
    };
    const handle = p.FPDF_LoadCustomDocument(access, '');
    if (!handle) {
      const code = p.FPDF_GetLastError();
      release();
      throw new PdfError(`PDF could not be read (PDFium error ${code})`);
    }
    return new PdfDocument(p, handle, release);
  }

  /** Opens a PDF held in memory. */
  static fromBytes(bytes: Uint8Array): PdfDocument {
    const p = ready();
    const m = p.pdfium;
    const pointer = m.wasmExports.malloc(bytes.length);
    (m as unknown as { HEAPU8: Uint8Array }).HEAPU8.set(bytes, pointer);
    const handle = p.FPDF_LoadMemDocument(pointer, bytes.length, '');
    if (!handle) {
      const code = p.FPDF_GetLastError();
      m.wasmExports.free(pointer);
      throw new PdfError(`PDF could not be read (PDFium error ${code})`);
    }
    return new PdfDocument(p, handle, () => m.wasmExports.free(pointer));
  }

  get pageCount(): number {
    return this.p.FPDF_GetPageCount(this.handle);
  }

  /** The text of page `index` (from 0), one line per line of the page, with \n between lines. */
  text(index: number): string {
    const p = this.p;
    const page = p.FPDF_LoadPage(this.handle, index);
    if (!page) throw new PdfError(`Page ${index + 1} could not be read`);
    try {
      const textPage = p.FPDFText_LoadPage(page);
      if (!textPage) throw new PdfError(`The text of page ${index + 1} could not be read`);
      try {
        const count = p.FPDFText_CountChars(textPage);
        if (count <= 0) return '';
        const buffer = p.pdfium.wasmExports.malloc((count + 1) * 2);
        let raw: string;
        try {
          p.FPDFText_GetText(textPage, 0, count, buffer);
          raw = p.pdfium.UTF16ToString(buffer);
        } finally {
          p.pdfium.wasmExports.free(buffer);
        }
        return joinScripts(raw, this.lineBoxes(textPage, count));
      } finally {
        p.FPDFText_ClosePage(textPage);
      }
    } finally {
      p.FPDF_ClosePage(page);
    }
  }

  /** The vertical extent (bottom, top, in PDF points) of each of PDFium's lines on a text page, in order; null for a
   * line with no visible character. Lines are the runs between PDFium's \r\n breaks, as in FPDFText_GetText. */
  private lineBoxes(textPage: number, count: number): ({ bottom: number; top: number } | null)[] {
    const p = this.p;
    const m = p.pdfium;
    const box = m.wasmExports.malloc(32);
    const lines: ({ bottom: number; top: number } | null)[] = [null];
    try {
      for (let i = 0; i < count; i++) {
        const unicode = p.FPDFText_GetUnicode(textPage, i);
        if (unicode === 13) continue;
        if (unicode === 10) {
          lines.push(null);
          continue;
        }
        if (unicode === 32 || !p.FPDFText_GetCharBox(textPage, i, box, box + 8, box + 16, box + 24)) continue;
        const [, , bottom, top] = new Float64Array((m as unknown as { HEAPU8: Uint8Array }).HEAPU8.buffer, box, 4);
        if (!(top > bottom)) continue;
        const line = lines[lines.length - 1];
        lines[lines.length - 1] = line ? { bottom: Math.min(line.bottom, bottom), top: Math.max(line.top, top) } : { bottom, top };
      }
    } finally {
      m.wasmExports.free(box);
    }
    return lines;
  }

  /** The size of page `number` (from 1) in PDF points. */
  pageSize(number: number): { width: number; height: number } {
    const p = this.p;
    if (!Number.isInteger(number) || number < 1 || number > this.pageCount) throw new PdfError('Invalid PDF page');
    const page = p.FPDF_LoadPage(this.handle, number - 1);
    if (!page) throw new PdfError(`Page ${number} could not be read`);
    try {
      return { width: p.FPDF_GetPageWidthF(page), height: p.FPDF_GetPageHeightF(page) };
    } finally {
      p.FPDF_ClosePage(page);
    }
  }

  /** PNG of page `number` (from 1), or of `box` on it ([left, top, right, bottom], fractions of the page from its top
   * left), drawn so its long side is about `size` pixels, never beyond `maxScale` pixels per PDF point (pages.render). */
  render(number: number, box: number[] | null = null, size = 1800, maxScale = 6): Uint8Array {
    const p = this.p;
    const m = p.pdfium;
    if (!Number.isInteger(number) || number < 1 || number > this.pageCount) throw new PdfError('Invalid PDF page');
    const page = p.FPDF_LoadPage(this.handle, number - 1);
    if (!page) throw new PdfError(`Page ${number} could not be read`);
    try {
      const width = p.FPDF_GetPageWidthF(page);
      const height = p.FPDF_GetPageHeightF(page);
      const [left, top, right, bottom] = box ?? [0, 0, 1, 1];
      const scale = Math.min(maxScale, size / Math.max(width * (right - left), height * (bottom - top)));
      // As pypdfium2's PdfPage.render: the whole page in pixels, less the cropped margins (left, bottom, right, top in
      // PDF units), each rounded up; the page is drawn at an offset so only the box lands on the bitmap.
      const pageW = Math.ceil(width * scale);
      const pageH = Math.ceil(height * scale);
      const crop = [left * width, (1 - bottom) * height, (1 - right) * width, top * height].map((c) => Math.ceil(c * scale));
      const w = pageW - crop[0] - crop[2];
      const h = pageH - crop[1] - crop[3];
      if (w < 1 || h < 1) throw new PdfError('Crop exceeds page dimensions');
      const bitmap = p.FPDFBitmap_CreateEx(w, h, 4 /* FPDFBitmap_BGRA */, 0, 0);
      if (!bitmap) throw new PdfError('Page too large to draw');
      try {
        p.FPDFBitmap_FillRect(bitmap, 0, 0, w, h, 0xffffffff);
        p.FPDF_RenderPageBitmap(bitmap, page, -crop[0], -crop[3], pageW, pageH, 0, 0x01 /* FPDF_ANNOT */);
        const start = p.FPDFBitmap_GetBuffer(bitmap);
        const stride = p.FPDFBitmap_GetStride(bitmap);
        const heap = (m as unknown as { HEAPU8: Uint8Array }).HEAPU8;
        const rgb = new Uint8Array(w * h * 3);
        for (let y = 0; y < h; y++) {
          let from = start + y * stride;
          let to = y * w * 3;
          for (let x = 0; x < w; x++, from += 4, to += 3) {
            rgb[to] = heap[from + 2];
            rgb[to + 1] = heap[from + 1];
            rgb[to + 2] = heap[from];
          }
        }
        return encode({ width: w, height: h, data: rgb, channels: 3 });
      } finally {
        p.FPDFBitmap_Destroy(bitmap);
      }
    } finally {
      p.FPDF_ClosePage(page);
    }
  }

  close(): void {
    this.p.FPDF_CloseDocument(this.handle);
    this.release();
  }
}

/** Runs `use` on an open document and closes it after. */
/**
 * PDFium's text with its line breaks, except where a line is a sub- or superscript of the line before or after it.
 * Slides typeset math with raised and lowered glyphs, and PDFium starts a new line at each: "N c_i" then "2" on its own
 * line, where pypdf (the 0.x app) kept "N c_i 2" together. A line whose height overlaps the previous line's by more
 * than a third of the shorter one sits on the same baseline band, so it joins that line without a break. The text and
 * its order are PDFium's; only those breaks go.
 */
export function joinScripts(raw: string, boxes: ({ bottom: number; top: number } | null)[]): string {
  const lines = raw.replace(/\r\n?/g, '\n').split('\n');
  if (boxes.length !== lines.length) return lines.join('\n');
  let out = lines[0];
  let last = boxes[0];
  for (let i = 1; i < lines.length; i++) {
    const box = boxes[i];
    if (last && box) {
      const overlap = Math.min(last.top, box.top) - Math.max(last.bottom, box.bottom);
      const shorter = Math.min(last.top - last.bottom, box.top - box.bottom);
      if (overlap > shorter / 3) {
        out += lines[i];
        last = { bottom: Math.min(last.bottom, box.bottom), top: Math.max(last.top, box.top) };
        continue;
      }
    }
    out += '\n' + lines[i];
    last = box ?? last;
  }
  return out;
}

export function withPdf<T>(path: string, use: (doc: PdfDocument) => T): T {
  const doc = PdfDocument.open(path);
  try {
    return use(doc);
  } finally {
    doc.close();
  }
}
