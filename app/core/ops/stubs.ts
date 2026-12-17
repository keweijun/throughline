// Narrow stand-ins for operations of areas not ported yet, so the browser-test fixture hosts can build their courses.
// modules.ts registers them last with `stub()`: an operation a lane has registered keeps its real one. Delete a stub
// when its area lands.
//
//   curriculum.save  without the validation, chapter rules, coverage or placement checks the real one has (lane B's
//                    curriculum module).
//
// (source.register had a stub here until lane B's sources module landed with the real one.)

import type { Doc } from '../db/record';
import type { Operations } from './registry';

export const STUBS: Operations = {
  'curriculum.save': {
    run: ({ records, plan }, request) => {
      const model: Doc = {};
      for (const key of ['concepts', 'route', 'coverage']) model[key] = request[key] ?? [];
      model.chapters = 'chapters' in request ? request.chapters : plan.chapters;
      const route = model.route as string[];
      const chapters = model.chapters as Doc[];
      // A route without its own chapters is one chapter titled after the course (curriculum.whole_course_chapter).
      if (route.length && (!chapters.length || (!('chapters' in request) && chapters.map((c) => c.id).join() === 'course')))
        model.chapters = [{ id: 'course', title: (records.setting<Doc>('metadata') ?? {}).title || 'Course', concept_ids: [...route] }];
      records.put('curriculum', 'model', model);
      return model;
    },
  },
};
