// Every operation module, registered once. Add a module with one import and one line.
import { register } from './registry';
import { OPERATIONS as sources } from './sources';
import { OPERATIONS as curriculum } from './curriculum';
import { OPERATIONS as chapterBuilds } from './chapter_builds';
import { OPERATIONS as courseChanges } from './course_changes';
import { OPERATIONS as handoffs } from './handoffs';
import { OPERATIONS as covers } from './covers';
import { OPERATIONS as background } from './background';

register(sources);
register(curriculum);
register(chapterBuilds);
register(courseChanges);
register(handoffs);
register(covers);
register(background);
