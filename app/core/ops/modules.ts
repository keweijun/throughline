// Every operation module, registered once (the Python app's api.MODULES). A lane adds its module with one import and
// one line; core/ops/registry.ts says how an operation is written.
import { register, stub } from './registry';
import { OPERATIONS as core } from './core';
import { OPERATIONS as lessonSkeleton } from './lesson-skeleton';
import { OPERATIONS as sources } from './sources';
import { STUBS } from './stubs';

register(core);
register(lessonSkeleton);
register(sources);

// Stand-ins for operations no lane has ported yet; a real registration above replaces each one. Keep this last.
stub(STUBS);
