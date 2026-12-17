// Every area's operations, registered with core/ops/registry.ts by importing its module. A lane adds one line here for
// each module it ports (the Python app's api.MODULES).
import './core';
import './lesson-skeleton';
// Stand-ins for operations no lane has ported yet; real registrations replace them.
import './stubs';

export { execute, registered, isRegistered, register, stubbed, type Operation, type ExecuteOptions } from './registry';
