// Every operation module, registered once. Add a module with one import and one line.
import { register } from './registry';
import { OPERATIONS as sources } from './sources';

register(sources);
