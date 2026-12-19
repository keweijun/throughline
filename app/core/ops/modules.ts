// Every operation module, registered once (the Python app's api.MODULES). A lane adds its module with one import and
// one line; core/ops/registry.ts says how an operation is written.
import { register, stub } from './registry';
import { OPERATIONS as core } from './core';
import { OPERATIONS as teaching } from './teaching';
import { OPERATIONS as streaming } from './streaming';
import { OPERATIONS as lessons } from './lessons';
import { OPERATIONS as branches } from './branches';
import { OPERATIONS as preparation } from './preparation';
import { OPERATIONS as evidence } from './evidence';
import { OPERATIONS as sources } from './sources';
import { OPERATIONS as memory } from './memory';
import { OPERATIONS as keyPoints } from './key-points';
import { OPERATIONS as annotations } from './annotations';
import { OPERATIONS as preferences } from './preferences';
import { OPERATIONS as widgets } from './widgets';
import { OPERATIONS as curriculum } from './curriculum';
import { OPERATIONS as chapterBuilds } from './chapter_builds';
import { OPERATIONS as courseChanges } from './course_changes';
import { OPERATIONS as handoffs } from './handoffs';
import { OPERATIONS as covers } from './covers';
import { OPERATIONS as background } from './background';
import { OPERATIONS as review } from './review';
import { OPERATIONS as drills } from './drills';
import { OPERATIONS as sheets } from './sheets';
import { OPERATIONS as conceptGraph } from './concept-graph';
import { OPERATIONS as mistakes } from './mistakes';
import { OPERATIONS as practice } from './practice';
import { STUBS } from './stubs';

register(core);
register(teaching);
register(streaming);
register(lessons);
register(branches);
register(preparation);
register(evidence);
register(sources);
register(memory);
register(keyPoints);
register(annotations);
register(preferences);
register(widgets);
register(curriculum);
register(chapterBuilds);
register(courseChanges);
register(handoffs);
register(covers);
register(background);
register(review);
register(drills);
register(sheets);
register(conceptGraph);
register(mistakes);
register(practice);

// Stand-ins for operations no lane has ported yet; a real registration above replaces each one. Keep this last.
stub(STUBS);
