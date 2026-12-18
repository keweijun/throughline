// Course-owned presentation preferences, separate from learning evidence (throughline/preferences.py).

import type { Doc } from '../db/record';
import { OperationError, type Records } from '../course/records';
import { LANGUAGES } from '../course/operations';
import type { OpContext, Operations } from './registry';

export { LANGUAGES };
export const DEFAULTS: Doc = { language: 'en' };

const isDoc = (v: unknown): v is Doc => typeof v === 'object' && v !== null && !Array.isArray(v);

export function validateLanguage(value: unknown): string {
  if (typeof value !== 'string' || !(value in LANGUAGES)) throw new OperationError('invalid_language', 'Choose English or Simplified Chinese');
  return value;
}

export function preferencesView(r: Records): Doc {
  // A course saved while review had a daily limit may still store it (ADR 0014); it is no longer a preference.
  const raw = r.setting('preferences');
  const stored = isDoc(raw) ? Object.fromEntries(Object.entries(raw).filter(([k]) => k in DEFAULTS)) : {};
  return { preferences: { ...DEFAULTS, ...stored } };
}

/** Save the preferences given; the others keep their value. */
function save({ records: r }: OpContext, request: Doc): Doc {
  const changes: Doc = {};
  if ('language' in request) changes.language = validateLanguage(request.language);
  if (!Object.keys(changes).length) throw new OperationError('invalid_request', 'Give language');
  // Onto what is stored, not the view: a key this version does not know (a newer Throughline's) is kept.
  const stored = r.setting('preferences');
  r.putSetting('preferences', { ...DEFAULTS, ...(isDoc(stored) ? stored : {}), ...changes });
  return preferencesView(r);
}

export const OPERATIONS: Operations = {
  'preferences.view': { read: true, run: ({ records }) => preferencesView(records) },
  'preferences.save': { run: save },
};
