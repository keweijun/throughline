// Every operation module, registered once (the Python app's api.MODULES). A lane adds its module with one import and
// one line; core/ops/registry.ts says how an operation is written.
import { register, stub } from './registry';
import { OPERATIONS as core } from './core';
import { OPERATIONS as lessonSkeleton } from './lesson-skeleton';
import { OPERATIONS as sources } from './sources';
import { OPERATIONS as memory } from './memory';
import { OPERATIONS as keyPoints } from './key-points';
import { OPERATIONS as annotations } from './annotations';
import { OPERATIONS as preferences } from './preferences';
import { OPERATIONS as widgets } from './widgets';
import { STUBS } from './stubs';

register(core);
register(lessonSkeleton);
register(sources);
register(memory);
register(keyPoints);
register(annotations);
register(preferences);
register(widgets);

// Stand-ins for operations no lane has ported yet; a real registration above replaces each one. Keep this last.
stub(STUBS);
