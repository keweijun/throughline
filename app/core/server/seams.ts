// The seams between the core and a deployment (spec: "One app, two deployments"). The core asks these four questions
// and never answers them itself; local/ answers them for a learner's own machine, and a host with many accounts
// answers them with its own implementations.

import type { ModelAccess } from '../model/runner';

/** Who is asking. */
export interface Identity {
  /** A stable id for the person (the one learner locally). */
  id: string;
  name: string;
}

export interface People {
  /** The person a request comes from, or null when it carries no valid identity (the server answers 401). */
  identify(request: Request): Promise<Identity | null>;
}

/** Which courses exist, and where each one's folder is. */
export interface CourseEntry {
  /** What URLs name the course by: stable for the course's life. */
  key: string;
  title: string;
  folder: string;
}

export interface Courses {
  list(who: Identity): Promise<CourseEntry[]>;
  /** The course `key` names, if `who` may open it. */
  find(who: Identity, key: string): Promise<CourseEntry | null>;
}

/** What the page offers to this person in this course. */
export interface Offer {
  /** Library, settings and course management. */
  library: boolean;
  /** Whether the person can learn here (start lessons, answer); false is read-only. */
  learn: boolean;
}

export interface Offers {
  offer(who: Identity, course: CourseEntry | null): Promise<Offer>;
}

/** Everything a deployment gives the core. */
export interface Seams {
  people: People;
  courses: Courses;
  /** How the model is reached: for one person in one course. */
  models(who: Identity, course: CourseEntry): ModelAccess;
  offers: Offers;
}
