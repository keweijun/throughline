import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fixtureCourse, tempDir } from './fixtures';
import { bothAt, hasPython, runPort } from './ops';
import { writePdf } from './sample-pdf';
import { loadPdfium, PdfDocument } from '../core/platform/pdf';

const LENS = { label: 'Figure 2.1', caption: 'A thin lens', description: 'Rays through a convex lens meet at the focus F.', box: [0.1, 0.2, 0.9, 0.6] };

/** A scenario over sources and readings, as Codex would run it: register, read, search, save readings (again, with a
 * figure moved and one left out), figures, renders, and the errors each refuses with. */
function scenario(folder: string, pdf: string, text: string) {
  return (ids: { source?: string; revision?: string }) => [
    { op: 'source.register', path: pdf },
    { op: 'source.register', path: text },
    { op: 'source.register', path: join(folder, 'missing.pdf') },
    { op: 'source.register', path: join(folder, 'inputs/deck.pptx') },
    { op: 'source.register', path: join(folder, 'missing.pdf'), converted_from: join(folder, 'nowhere.pptx') },
    { op: 'source.register', path: pdf, converted_from: join(folder, 'inputs/deck.pptx') },
    { op: 'source.read', source_id: ids.source },
    { op: 'source.read', source_id: 'src-000000000000000000000000' },
    { op: 'source.read', source_id: ids.source, revision: 'nope' },
    {
      op: 'source.readings.save',
      source_id: ids.source,
      readings: [
        { page: 1, text: 'Snell: $n_1 \\sin\\alpha = n_2 \\sin\\beta$' },
        { page: 2, text: '  Reading of page 2 ', figures: [LENS, { label: '', caption: '', description: 'An inset', box: [0.5, 0.5, 0.7, 0.7] }] },
        { page: 4, text: 'Problems page', problems: ['The last line is cut off'] },
      ],
    },
    { op: 'source.read', source_id: ids.source },
    { op: 'source.readings.save', source_id: ids.source, readings: [{ page: 2, text: 'Again', figures: [{ ...LENS, label: 'figure  2.1', box: [0.1, 0.2, 0.5, 0.6] }] }] },
    { op: 'source.readings.save', source_id: ids.source, readings: [{ page: 2, text: 'Third', figures: [{ ...LENS, label: '', box: [0.52, 0.52, 0.69, 0.7] }, LENS] }] },
    { op: 'source.read', source_id: ids.source },
    { op: 'source.readings.save', source_id: ids.source, readings: [{ page: 9, text: 'x' }] },
    { op: 'source.readings.save', source_id: ids.source, readings: [{ page: 1 }, { page: 1 }] },
    { op: 'source.readings.save', source_id: ids.source, readings: [{ page: 1, figures: [{ description: 'x', box: [0, 0, 0, 1] }] }] },
    { op: 'source.readings.save', source_id: ids.source, readings: [{ page: 1, problems: [' '] }] },
    { op: 'source.readings.save', source_id: ids.source, readings: [] },
    { op: 'source.units', refs: [{ source_id: ids.source, revision: ids.revision, unit_id: 'page-2' }] },
    { op: 'source.units', refs: [{ source_id: ids.source, revision: ids.revision, unit_id: 'page-99' }] },
    { op: 'source.search', query: 'snell LAW' },
    { op: 'source.search', query: 'amplitude', limit: 2 },
    { op: 'source.search', query: '' },
    { op: 'source.search', query: 'the', limit: 0 },
    { op: 'source.figure', id: 'fig-0000000000' },
    { op: 'source.render', source_id: ids.source, pages: [5] },
    { op: 'source.render', source_id: ids.source, page: 1, box: [0, 0, 0, 1] },
    { op: 'source.render', source_id: ids.source, page: 1, size: 50 },
    { op: 'source.render', figures: ['fig-0000000000'] },
  ];
}

/** Times differ between the two runs. */
function normalise(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value).replace(/"read_at":[0-9.e+-]+/g, '"read_at":0'));
}

describe('sources and readings', () => {
  test.skipIf(!hasPython)('give the same results as the Python app for the same requests', async () => {
    const original = fixtureCourse(7);
    const pdf = join(original, 'inputs/lecture.pdf');
    writePdf(pdf, [['Snell law n1 sin a = n2 sin b'], ['Lens figure page'], [], ['Problems']]);
    writeFileSync(join(original, 'inputs/deck.pptx'), 'slides');
    const ids = { source: '', revision: '' };
    const requests = (folder: string) => scenario(folder, join(folder, 'inputs/lecture.pdf'), join(folder, 'inputs/notes.md'))(ids);
    // The ids come from the path; learn them from a first registration at the same path.
    const [first] = await bothAt(original, (folder) => [{ op: 'source.register', path: join(folder, 'inputs/lecture.pdf') }]);
    const source = (first[0] as { ok: { source: { id: string; revision: string } } }).ok.source;
    Object.assign(ids, { source: source.id, revision: source.revision });
    const [expected, actual] = await bothAt(original, requests);
    expect(actual.length).toBe(expected.length);
    for (let i = 0; i < expected.length; i++) {
      // A PDF's unit texts come from pypdf there and PDFium here; compare them ignoring whitespace.
      expect([i, stripTexts(normalise(actual[i]))]).toEqual([i, stripTexts(normalise(expected[i]))]);
    }
  });

  test('render pages, boxes and figures to files of the expected size', async () => {
    await loadPdfium();
    const folder = fixtureCourse(7);
    const pdf = join(folder, 'inputs/lecture.pdf');
    writePdf(pdf, [['Snell law'], ['Lens figure page']]);
    const out = join(tempDir(), 'renders');
    const results = await runPort(folder, [
      { op: 'source.register', path: pdf },
    ]);
    const source = (results[0] as { ok: { source: { id: string } } }).ok.source;
    const [pages, box, saved] = await runPort(folder, [
      { op: 'source.render', source_id: source.id, pages: [1, 2], size: 600, out },
      { op: 'source.render', source_id: source.id, page: 2, box: [0, 0, 0.5, 0.25], size: 400, out },
      { op: 'source.readings.save', source_id: source.id, readings: [{ page: 2, text: 'x', figures: [LENS] }] },
    ]);
    const images = (pages as { ok: { images: { path: string; page: number }[] } }).ok.images;
    expect(images.map((i) => i.page)).toEqual([1, 2]);
    const size = (path: string) => {
      const png = readFileSync(path);
      return [png.readUInt32BE(16), png.readUInt32BE(20)];
    };
    const [w, h] = size(images[0].path);
    expect(Math.max(w, h)).toBe(600);
    expect(w / h).toBeCloseTo(612 / 792, 2);
    const [bw, bh] = size((box as { ok: { images: { path: string }[] } }).ok.images[0].path);
    expect(Math.max(bw, bh)).toBe(400);
    expect(bw / bh).toBeCloseTo((612 * 0.5) / (792 * 0.25), 1);
    expect(saved).toHaveProperty('ok');
    const [read] = await runPort(folder, [{ op: 'source.read', source_id: source.id }]);
    const fid = ((read as { ok: { units: { figures?: { id: string }[] }[] } }).ok.units[1].figures![0]).id;
    const [drawn] = await runPort(folder, [{ op: 'source.render', figures: [fid] }]);
    const image = (drawn as { ok: { images: { path: string; figure: string }[] } }).ok.images[0];
    expect(image.figure).toBe(fid);
    expect(image.path.startsWith(join(folder, 'page_images'))).toBe(true);
    expect(existsSync(image.path)).toBe(true);
    const [fw, fh] = size(image.path);
    expect(fw / fh).toBeCloseTo((612 * 0.8) / (792 * 0.4), 1);
  });

  test('read a PDF range by range from disk', async () => {
    await loadPdfium();
    const pdf = join(tempDir(), 'a.pdf');
    writePdf(pdf, [['One'], ['Two'], ['Three']]);
    const doc = PdfDocument.open(pdf);
    expect(doc.pageCount).toBe(3);
    expect(doc.text(1).trim()).toBe('Two');
    doc.close();
  });
});

/** An outcome with the extracted text of PDF units reduced to its characters without whitespace. */
function stripTexts(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripTexts);
  if (typeof value !== 'object' || value === null) return value;
  const out: Record<string, unknown> = {};
  const record = value as Record<string, unknown>;
  const pdfUnit = typeof record.id === 'string' && /^page-\d+$/.test(record.id) && !record.reading;
  for (const [k, v] of Object.entries(record)) out[k] = pdfUnit && k === 'text' && typeof v === 'string' ? v.replace(/\s+/g, '') : stripTexts(v);
  if (typeof out.excerpt === 'string') out.excerpt = (out.excerpt as string).replace(/\s+/g, '');
  return out;
}
