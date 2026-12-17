import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { convert } from '../core/convert/convert';
import { CourseServer } from '../core/server/server';
import { FolderCourses, localSeams } from '../local/seams';
import { fixtureCourse } from './fixtures';
import { runPort } from './ops';
import { Scripted } from './scripted';
import { writePdf } from './sample-pdf';

describe("the reader's routes", () => {
  test('serve a source location, a PDF page image, the PDF with ranges, figures and search', async () => {
    const folder = fixtureCourse(7);
    convert(folder);
    const pdf = join(folder, 'inputs/lecture.pdf');
    writePdf(pdf, [['Snell law'], ['Lens figure page']]);
    const [registered] = await runPort(folder, [{ op: 'source.register', path: pdf }]);
    const source = (registered as { ok: { source: { id: string; revision: string } } }).ok.source;
    await runPort(folder, [
      { op: 'source.readings.save', source_id: source.id, readings: [{ page: 2, text: 'Lens', figures: [{ label: 'Figure 1', description: 'A lens', box: [0.1, 0.1, 0.5, 0.5] }] }] },
    ]);
    const server = new CourseServer(localSeams(new FolderCourses([folder]), new Scripted()));
    const call = (path: string, init?: RequestInit) => server.app.fetch(new Request('http://127.0.0.1' + path, init));
    const key = ((await (await call('/api/session')).json()) as { courses: { key: string }[] }).courses[0].key;
    const base = `/api/courses/${key}`;

    const view = (await (await call(`${base}/sources/${source.id}/${source.revision}/page-2`)).json()) as Record<string, unknown>;
    expect(view.title).toBe('lecture.pdf');
    expect(view.kind).toBe('.pdf');
    expect(view.text).toBe('Lens');
    expect(view.pages).toBe(2);
    expect(view.pdf_url).toBe(`${base}/sources/${source.id}/${source.revision}/page-2?format=pdf#page=2`);

    const image = await call(view.image_url as string);
    expect(image.headers.get('content-type')).toBe('image/png');
    expect((await image.arrayBuffer()).byteLength).toBeGreaterThan(1000);

    const whole = await call(`${base}/sources/${source.id}/${source.revision}/page-2?format=pdf`);
    const size = (await whole.arrayBuffer()).byteLength;
    const part = await call(`${base}/sources/${source.id}/${source.revision}/page-2?format=pdf`, { headers: { range: 'bytes=0-9' } });
    expect(part.status).toBe(206);
    expect(part.headers.get('content-range')).toBe(`bytes 0-9/${size}`);
    expect(new TextDecoder().decode(await part.arrayBuffer())).toBe('%PDF-1.4\n1');

    const notes = (await (await call(`${base}/sources/src-346f29b1daedff63a34f40bb/363a18ff401bcf835bdf439f1d8372e9245ab8e8fcbec5a2f941d2a8789e7645/line-2`)).json()) as {
      document: { id: string }[];
      kind: string;
    };
    expect(notes.kind).toBe('.md');
    expect(notes.document.length).toBe(8);

    const figureId = ((view.figures as { id: string }[]) ?? [])[0].id;
    const figure = (await (await call(`${base}/figures/${figureId}`)).json()) as Record<string, unknown>;
    expect(figure.label).toBe('Figure 1');
    expect(figure.page).toBe(2);
    const crop = await call(figure.image_url as string);
    expect(crop.headers.get('content-type')).toBe('image/png');

    const found = (await (await call(`${base}/search/sources?q=amplitude`)).json()) as { units: unknown[] };
    expect(found.units.length).toBe(3);
    expect((await call(`${base}/figures/fig-0000000000`)).status).toBe(404);
    expect((await call(`${base}/sources/src-x/abc/page-1`)).status).toBe(409);
    await server.close();
  });
});
