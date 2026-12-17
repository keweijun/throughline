import { CalendarCheck, BookOpen, Pencil, FileText, FilePlus, FileCheck, SlidersHorizontal, SquarePlus, Sigma, Code, Copy, Globe, type IconNode } from 'lucide';
import type { MessageKey } from './i18n.svelte';

/** One thing Studio suggests in an empty chat: its label, the request it starts, and its icon. */
export type Suggestion = { label: MessageKey; request: MessageKey; icon: IconNode };

/**
 * The ways a new course is suggested to begin, on the page it begins on (ADR 0027). Each is something a learner
 * wants to do, so they stand at one level: where the files come from is not a way to begin, since files are dropped
 * whatever the aim. `request` starts the message and leaves the learner to finish it.
 */
export const COURSE_STARTS: Suggestion[] = [
  { label: 'Prepare for an exam', request: 'Make a course for my exam on', icon: CalendarCheck },
  { label: 'Learn a subject', request: 'Make a course from these files. I want to learn', icon: BookOpen },
  { label: 'Practise problems', request: 'Make a course around these problem sets. I want to be able to solve', icon: Pencil },
  { label: 'Read a paper', request: 'Make a course that takes me through this paper. I want to understand', icon: FileText },
];

/** Adding files is always suggested in a course's Studio. */
export const ADD_FILES: Suggestion = { label: 'Add files to this course', request: 'Add these files to {course}:', icon: FilePlus };

/** Course work Studio can do; a few are drawn each time it opens, so the learner sees its range over time. */
export const COURSE_IDEAS: Suggestion[] = [
  { label: 'Check the pages that still need review', request: 'Review the pages of {course} that still need checking.', icon: FileCheck },
  { label: 'Change how this course is taught', request: 'In {course},', icon: SlidersHorizontal },
  { label: 'Turn a past exam into practice', request: 'In {course}, turn this past exam into practice in its style:', icon: CalendarCheck },
  { label: 'Add a section the course is missing', request: 'In {course}, add a section on', icon: SquarePlus },
  { label: 'Fill in derivations the notes skip', request: 'In {course}, fill in the derivations my materials skip in chapter', icon: Sigma },
  { label: 'Add Python exercises to a chapter', request: 'In {course}, add Python exercises I can run to chapter', icon: Code },
  { label: 'Make a one-page cheat sheet', request: 'Make a one-page cheat sheet of {course} as a PDF, covering', icon: FileText },
  { label: 'Make Anki cards of what I find hard', request: 'Make Anki cards from the difficulties in {course}.', icon: Copy },
  { label: 'Teach this course in another language', request: 'From now on, teach {course} in', icon: Globe },
];
