// Narrow stand-ins for operations of areas not ported yet, so the browser-test fixture hosts can build their courses:
// `curriculum.save` (without the validation, chapter rules or coverage checks the real one has) and `source.register`
// for text files (no PDFs, no moved-file takeover, no conversions). Both are lane B's (sources, curriculum). A real
// registration replaces a stub whichever loads first (registry.registerStub); delete each stub when its area lands.

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import type { Doc } from '../db/record';
import { OperationError } from '../course/records';
import { registerStub } from './registry';

registerStub({
  'curriculum.save': (r, plan, request) => {
    const model: Doc = {};
    for (const key of ['concepts', 'route', 'coverage']) model[key] = request[key] ?? [];
    model.chapters = 'chapters' in request ? request.chapters : plan.chapters;
    const route = model.route as string[];
    const chapters = model.chapters as Doc[];
    if (route.length && (!chapters.length || (!('chapters' in request) && chapters.map((c) => c.id).join() === 'course')))
      model.chapters = [{ id: 'course', title: (r.setting<Doc>('metadata') ?? {}).title || 'Course', concept_ids: [...route] }];
    r.put('curriculum', 'model', model);
    return model;
  },
  'source.register': (r, _plan, request) => {
    const raw = request.path;
    if (typeof raw !== 'string' || !raw) throw new OperationError('invalid_request', 'path must be a nonempty string');
    const path = resolve(raw);
    const id = 'src-' + createHash('sha256').update(process.platform === 'win32' ? path.toLowerCase() : path).digest('hex').slice(0, 24);
    const data = readFileSync(path);
    const revision = createHash('sha256').update(data).digest('hex');
    const units = data
      .toString('utf8')
      .split(/\r\n|\r|\n/)
      .filter((_, i, all) => i < all.length - 1 || all[i] !== '')
      .map((line, i) => ({ id: `line-${i + 1}`, locator: { line: i + 1 }, text: line }));
    const status = units.length ? 'read' : 'needs_review';
    const source = { id, path, revision, status, verification: 'pending', errors: [] };
    const folder = join(r.db.raw.filename, '..', 'sources', id);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, `.${revision}.tmp`), data);
    renameSync(join(folder, `.${revision}.tmp`), join(folder, revision));
    r.put('source_revisions', `${id}:${revision}`, { source_id: id, revision, path, status, verification: 'pending', units, errors: [] });
    r.put('sources', id, source);
    return { source };
  },
});
