// Shared types for the library, settings, packages, launcher, checks and updates (ported from web/src/lib/types.ts).

export type Effort = 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export type Settings = {
  model: string;
  small_model: string;
  effort: Effort;
  small_effort: '' | Effort;
  service_tier: string;
  overridden: boolean;
  path: string;
};

export type UpdateCheck = { version: string; latest: string; available: boolean };
export type UpdateInstall = { state: 'running' | 'failed'; from: string; to: string; started: number; log: string; message?: string };
export type UpdateProgress = { to: string; step: 'starting' | 'installing' | 'restarting' | 'done'; progress: number; failed: string | null };

export type ServiceTier = { id: string; name: string; description: string };

export type CodexModel = {
  id: string;
  name: string;
  description: string;
  default: boolean;
  efforts: string[];
  tiers: ServiceTier[];
};

export type CourseConversion = 'needed' | { phase: 'converting' | 'failed'; step: string; error?: string };

export type LibraryCourse = {
  name: string;
  path: string;
  key?: string;
  title?: string;
  sources?: number;
  concepts?: number;
  needs_review?: number;
  current?: string | null;
  position?: number | null;
  goal?: string | null;
  updated?: number;
  error?: string;
  archived?: boolean;
  cover?: { name: string; pattern: string } | null;
  /** The course's colour, one of courseColour's inks, given by the library so its courses tell apart. */
  ink?: number;
  studio?: 'working' | 'waiting' | null;
  /** The chats begun on the library page that may be making it or have made it; more than one when unclear. */
  makers?: string[];
  convert?: CourseConversion;
};

export type DeletedCourse = { id: string; name: string; title: string | null; deleted: number | null };

export type BuiltFor = { goal: string; depth?: string; focus?: string };
export type ShareLevel = 'route' | 'lessons' | 'everything';
export type ImportMode = 'continue' | 'fresh' | 'fresh-with-notes';
export type PackageContents = { lessons: number; exercises: number; notes: number; questions: number; evidence: number };

export type WaitingPackage = {
  token: string;
  level: ShareLevel;
  title: string;
  name: string;
  language?: string;
  contents?: PackageContents;
  built_for?: BuiltFor;
  sources: number;
  modes: ImportMode[];
};

export type Library = {
  root: string | null;
  active: string | null;
  courses: LibraryCourse[];
  /** The library page's chats Codex works in or waits in. */
  making?: { thread: string; state: 'working' | 'waiting' }[];
  trash?: DeletedCourse[];
  trash_folder?: string | null;
};

export type LauncherStatus = {
  platform: 'nt' | 'darwin' | 'darwin-home' | 'linux';
  path: string;
  exists: boolean;
  dock?: boolean;
  docked?: boolean;
  dismissed: boolean;
};

export type CodexCheck = { id: string; ok: boolean; label: string; detail: string; fix: string };
export type CodexChecks = { checks: CodexCheck[]; checking: boolean };
