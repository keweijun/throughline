import { beforeEach, expect, test } from 'bun:test';

// A minimal Web Storage for Bun, which has none.
class Memory implements Storage {
  private data = new Map<string, string>();
  get length() { return this.data.size; }
  clear() { this.data.clear(); }
  getItem(key: string) { return this.data.get(key) ?? null; }
  key(i: number) { return [...this.data.keys()][i] ?? null; }
  removeItem(key: string) { this.data.delete(key); }
  setItem(key: string, value: string) { this.data.set(key, String(value)); }
}
const g = globalThis as unknown as { localStorage: Storage; sessionStorage: Storage };
g.localStorage = new Memory();
g.sessionStorage = new Memory();
const all = (s: Storage) => Array.from({ length: s.length }, (_, i) => s.key(i)!).sort();
const { PREFIX, clearAccount, mine, pref, resetForTests } = await import('../web/src/lib/storage');

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  resetForTests();
});

test('preferences and account data live under throughline:, in the storage asked for', () => {
  expect(PREFIX).toBe('throughline:');
  pref.set('theme', 'dark');
  mine.set('drafts:x', '{}', 'local');
  mine.set('studio-handoff', '{"course":"c"}', 'session');
  expect(localStorage.getItem('throughline:theme')).toBe('dark');
  expect(localStorage.getItem('throughline:account:drafts:x')).toBe('{}');
  expect(sessionStorage.getItem('throughline:account:studio-handoff')).toBe('{"course":"c"}');
  expect([pref.get('theme'), mine.get('drafts:x', 'local'), mine.get('studio-handoff', 'session')]).toEqual(['dark', '{}', '{"course":"c"}']);
  pref.set('theme', null);
  expect(localStorage.getItem('throughline:theme')).toBeNull();
});

test('clearAccount removes the account data from both storages and nothing else', () => {
  pref.set('theme', 'dark');
  mine.set('drafts:x', '{}', 'local');
  mine.set('updated-to', '1.1.3', 'session');
  localStorage.setItem('omnikg:token', 'theirs');
  localStorage.setItem('theme', 'light');
  clearAccount();
  expect(all(localStorage)).toEqual(['omnikg:token', 'theme', 'throughline:moved-core', 'throughline:theme']);
  expect(sessionStorage.length).toBe(0);
});

test('the move runs once: shared preferences copied and kept, own ones and account data moved', () => {
  localStorage.setItem('theme', 'dark');
  localStorage.setItem('sidebar-expanded', '1');
  localStorage.setItem('place:c', 'studio');
  sessionStorage.setItem('library-done', '{"kind":"archived"}');
  localStorage.setItem('drafts', 'not ours');
  expect(pref.get('theme')).toBe('dark');
  expect(localStorage.getItem('theme')).toBe('dark');
  expect([localStorage.getItem('sidebar-expanded'), pref.get('sidebar-expanded')]).toEqual([null, '1']);
  expect([localStorage.getItem('place:c'), mine.get('place:c', 'local')]).toEqual([null, 'studio']);
  expect([sessionStorage.getItem('library-done'), mine.get('library-done', 'session')]).toEqual([null, '{"kind":"archived"}']);
  // A key that merely starts like ours but has no colon is not ours.
  expect(localStorage.getItem('drafts')).toBe('not ours');
  // A value already under the new name wins over an old one.
  localStorage.setItem('sidebar-expanded', '0');
  resetForTests();
  expect(pref.get('sidebar-expanded')).toBe('1');
  expect(localStorage.getItem('sidebar-expanded')).toBe('0');
});

test("Online's own move flag does not stop the core's move", () => {
  // Throughline Online moves its keys first and sets throughline:moved; the core's keys must still move.
  localStorage.setItem('throughline:moved', '1');
  localStorage.setItem('drafts:c', '{"question":"why?"}');
  localStorage.setItem('panel-width', '420');
  expect(mine.get('drafts:c', 'local')).toBe('{"question":"why?"}');
  expect(pref.get('panel-width')).toBe('420');
  expect([localStorage.getItem('drafts:c'), localStorage.getItem('panel-width')]).toEqual([null, null]);
  expect(localStorage.getItem('throughline:moved-core')).toBe('1');
});
