// Narrow stand-ins for operations of areas not ported yet, so the browser-test fixture hosts can build their courses.
// modules.ts registers them last with `stub()`: an operation a lane has registered keeps its real one. Delete a stub
// when its area lands.
//
// (source.register and curriculum.save had stubs here until lane B's sources and curriculum modules landed.)

import type { Operations } from './registry';

export const STUBS: Operations = {};
