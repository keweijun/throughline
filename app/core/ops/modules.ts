// Every operation module, registered once (the Python app's api.MODULES). A lane adds its module with one import and
// one line; core/ops/registry.ts says how an operation is written.
import { register, stub } from './registry';
import { OPERATIONS as core } from './core';
import { OPERATIONS as lessonSkeleton } from './lesson-skeleton';
import { OPERATIONS as sources } from './sources';
import { OPERATIONS as curriculum } from './curriculum';
import { OPERATIONS as chapterBuilds } from './chapter_builds';
import { OPERATIONS as courseChanges } from './course_changes';
import { OPERATIONS as handoffs } from './handoffs';
import { OPERATIONS as covers } from './covers';
import { OPERATIONS as background } from './background';
import { STUBS } from './stubs';

register(core);
register(lessonSkeleton);
register(sources);
register(curriculum);
register(chapterBuilds);
register(courseChanges);
register(handoffs);
register(covers);
register(background);

// Stand-ins for operations no lane has ported yet; a real registration above replaces each one. Keep this last.
stub(STUBS);
